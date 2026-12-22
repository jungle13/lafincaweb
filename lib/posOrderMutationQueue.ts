export interface QueuedMutationDescriptor<TResult = unknown> {
  orderKey: string;
  tableLocks?: number[];
  coalesceKey?: string;
  actionName: string;
  execute: (ctx: { resolvedOrderId: string; signal: AbortSignal }) => Promise<TResult>;
  onDefinitive4xxRollback?: (err: Error & { status?: number }) => void;
}

export interface PosOrderMutationQueue {
  enqueue<TResult>(descriptor: QueuedMutationDescriptor<TResult>): Promise<TResult>;
  getPendingCount(orderKey?: string): number;
  hasInFlightMutations(): boolean;
  registerAliasResolver(fn: (orderKey: string) => string): void;
}

interface InternalTask<TResult = unknown> {
  descriptor: QueuedMutationDescriptor<TResult>;
  waiters: Array<{
    resolve: (value: TResult) => void;
    reject: (reason: unknown) => void;
  }>;
}

function isDefinitiveBusiness4xxError(err: unknown): err is Error & { status: number } {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    status?: unknown;
    name?: unknown;
    code?: unknown;
    isOffline?: unknown;
    isNetworkError?: unknown;
  };
  if (candidate.name === 'AbortError') return false;
  if (candidate.isOffline === true || candidate.isNetworkError === true) return false;
  const code = typeof candidate.code === 'string' ? candidate.code.toUpperCase() : '';
  if (code === 'NETWORK_ERROR' || code === 'TIMEOUT' || code === 'OFFLINE' || code === 'ABORT_ERR') {
    return false;
  }
  const status = typeof candidate.status === 'number' ? candidate.status : NaN;
  return Number.isFinite(status) && status >= 400 && status < 500;
}

function normalizeTableLocks(locks?: number[]): number[] {
  if (!locks || locks.length === 0) return [];
  const unique = new Set<number>();
  for (const n of locks) {
    if (typeof n === 'number' && Number.isFinite(n)) {
      unique.add(n);
    }
  }
  return Array.from(unique).sort((a, b) => a - b);
}

export function createPosOrderMutationQueue(): PosOrderMutationQueue {
  let aliasResolver: (orderKey: string) => string = (k) => k;
  let inFlightCount = 0;

  // Per-resource FIFO tail promises (order:<canonicalKey> and mesa:<n>)
  const resourceTails = new Map<string, Promise<void>>();
  // Pending (not-yet-started) tasks per canonical orderKey, enabling safe coalescing
  const pendingTasksByOrder = new Map<string, InternalTask<unknown>[]>();

  const resolveOrderKey = (rawKey: string): string => {
    const resolved = aliasResolver(rawKey);
    return resolved && resolved.trim().length > 0 ? resolved.trim() : rawKey.trim();
  };

  const countPendingForOrder = (canonicalKey: string): number => {
    return pendingTasksByOrder.get(canonicalKey)?.length ?? 0;
  };

  function acquireLocksAndRun(
    orderKeySnapshot: string,
    tableLocks: number[],
    runBody: () => Promise<void>
  ): Promise<void> {
    const lockKeys = new Set<string>();
    const initialCanon = resolveOrderKey(orderKeySnapshot);
    if (initialCanon) lockKeys.add(`order:${initialCanon}`);
    for (const m of tableLocks) {
      lockKeys.add(`mesa:${String(m).padStart(6, '0')}`);
    }
    const sortedLockKeys = Array.from(lockKeys).sort();

    const releaseFns: Array<() => void> = [];
    const pendingWaits: Promise<void>[] = [];

    for (const lk of sortedLockKeys) {
      const prev = resourceTails.get(lk);
      let releaseCurrent!: () => void;
      const next = new Promise<void>((res) => {
        releaseCurrent = res;
      });
      resourceTails.set(lk, next);
      releaseFns.push(() => {
        if (resourceTails.get(lk) === next) {
          resourceTails.delete(lk);
        }
        releaseCurrent();
      });
      if (prev) {
        pendingWaits.push(prev);
      }
    }

    const startTask = async () => {
      try {
        await runBody();
      } finally {
        for (const rel of releaseFns) {
          rel();
        }
      }
    };

    if (pendingWaits.length === 0) {
      return startTask();
    }
    return Promise.all(pendingWaits).then(startTask);
  }

  return {
    registerAliasResolver(fn) {
      aliasResolver = fn;
    },

    getPendingCount(orderKey) {
      if (orderKey !== undefined) {
        const target = resolveOrderKey(orderKey);
        let count = countPendingForOrder(target);
        if (orderKey !== target) {
          count += countPendingForOrder(orderKey);
        }
        return count;
      }
      let total = 0;
      pendingTasksByOrder.forEach((list) => {
        total += list.length;
      });
      return total;
    },

    hasInFlightMutations() {
      return inFlightCount > 0;
    },

    enqueue<TResult>(descriptor: QueuedMutationDescriptor<TResult>): Promise<TResult> {
      const canonKey = resolveOrderKey(descriptor.orderKey);
      const sortedTables = normalizeTableLocks(descriptor.tableLocks);

      return new Promise<TResult>((resolve, reject) => {
        let queue = pendingTasksByOrder.get(canonKey);
        if (!queue) {
          queue = [];
          pendingTasksByOrder.set(canonKey, queue);
        }

        // Safe coalescing: if a pending (not-yet-started) task has the same coalesceKey,
        // replace its descriptor with the newer one and share the promise waiters!
        if (descriptor.coalesceKey) {
          const existingIdx = queue.findIndex(
            (t) => t.descriptor.coalesceKey === descriptor.coalesceKey
          );
          if (existingIdx >= 0) {
            const existingTask = queue[existingIdx] as InternalTask<TResult>;
            existingTask.descriptor = descriptor;
            existingTask.waiters.push({ resolve, reject });
            return;
          }
        }

        const task: InternalTask<TResult> = {
          descriptor,
          waiters: [{ resolve, reject }],
        };
        queue.push(task as InternalTask<unknown>);

        void acquireLocksAndRun(descriptor.orderKey, sortedTables, async () => {
          // Remove this task from pendingTasksByOrder when it actually starts executing.
          // Note: the task may have been coalesced in place (its descriptor updated).
          const currentCanon = resolveOrderKey(task.descriptor.orderKey);
          for (const keyToCheck of [canonKey, currentCanon]) {
            const list = pendingTasksByOrder.get(keyToCheck);
            if (list) {
              const idx = list.indexOf(task as InternalTask<unknown>);
              if (idx >= 0) {
                list.splice(idx, 1);
                if (list.length === 0) pendingTasksByOrder.delete(keyToCheck);
                break;
              }
            }
          }

          const resolvedOrderId = resolveOrderKey(task.descriptor.orderKey);
          const controller = new AbortController();
          inFlightCount += 1;
          try {
            const result = await task.descriptor.execute({
              resolvedOrderId,
              signal: controller.signal,
            });
            for (const w of task.waiters) {
              w.resolve(result);
            }
          } catch (err) {
            if (isDefinitiveBusiness4xxError(err)) {
              try {
                task.descriptor.onDefinitive4xxRollback?.(err);
              } catch {
                // Never let rollback handler swallow original error propagation
              }
            }
            for (const w of task.waiters) {
              w.reject(err);
            }
          } finally {
            inFlightCount = Math.max(0, inFlightCount - 1);
          }
        });
      });
    },
  };
}
