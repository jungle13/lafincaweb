import { describe, expect, it, vi } from 'vitest';
import { createPosOrderMutationQueue } from '@/lib/posOrderMutationQueue';

function delay(ms: number): Promise<void> {
  return new Promise((res) => setTimeout(res, ms));
}

describe('lib/posOrderMutationQueue', () => {
  it('1. ejecuta en FIFO estricto por orderKey y resuelve dinámicamente alias (temp-1 -> uuid-99)', async () => {
    const queue = createPosOrderMutationQueue();
    let canonical = 'temp-1';
    queue.registerAliasResolver((k) => (k === 'temp-1' ? canonical : k));

    const trace: string[] = [];

    const p1 = queue.enqueue({
      orderKey: 'temp-1',
      actionName: 'ABRIR_O_AGREGAR_ORDEN',
      execute: async ({ resolvedOrderId }) => {
        trace.push(`1:start:${resolvedOrderId}`);
        await delay(25);
        canonical = 'uuid-99';
        trace.push(`1:end:${resolvedOrderId}`);
        return 'ok-1';
      },
    });

    const p2 = queue.enqueue({
      orderKey: 'temp-1',
      actionName: 'ACTUALIZAR_NOTA_ORDEN',
      execute: async ({ resolvedOrderId }) => {
        trace.push(`2:${resolvedOrderId}`);
        return resolvedOrderId;
      },
    });

    const p3 = queue.enqueue({
      orderKey: 'temp-1',
      actionName: 'ASIGNAR_MESERO_ORDEN',
      execute: async ({ resolvedOrderId }) => {
        trace.push(`3:${resolvedOrderId}`);
        return resolvedOrderId;
      },
    });

    const [r1, r2, r3] = await Promise.all([p1, p2, p3]);
    expect(r1).toBe('ok-1');
    expect(r2).toBe('uuid-99');
    expect(r3).toBe('uuid-99');
    expect(trace).toEqual(['1:start:temp-1', '1:end:temp-1', '2:uuid-99', '3:uuid-99']);
  });

  it('2. tableLocks serializa operaciones sobre las mismas mesas sin deadlock aunque lleguen invertidas ([10,4] vs [4,10])', async () => {
    const queue = createPosOrderMutationQueue();
    const events: string[] = [];

    const t1 = queue.enqueue({
      orderKey: 'ord-A',
      tableLocks: [10, 4],
      actionName: 'UNIR_MESA_CONTIGUA',
      execute: async () => {
        events.push('A:start');
        await delay(20);
        events.push('A:end');
        return 'A';
      },
    });

    const t2 = queue.enqueue({
      orderKey: 'ord-B',
      tableLocks: [4, 10],
      actionName: 'CAMBIAR_CANAL_ORDEN',
      execute: async () => {
        events.push('B:start');
        await delay(10);
        events.push('B:end');
        return 'B';
      },
    });

    await Promise.all([t1, t2]);
    expect(events).toEqual(['A:start', 'A:end', 'B:start', 'B:end']);
  });

  it('3. coalescencia en ráfaga rápida +, +, +, - ejecuta la primera y consolida las pendientes en un único request final', async () => {
    const queue = createPosOrderMutationQueue();
    const executedQtys: number[] = [];

    const p1 = queue.enqueue({
      orderKey: 'ord-1',
      coalesceKey: 'QTY:item-1',
      actionName: 'ACTUALIZAR_CANTIDAD',
      execute: async () => {
        await delay(30);
        executedQtys.push(2);
        return 2;
      },
    });

    // Mientras p1 está en vuelo, llegan 3 clics rápidos (+, +, -)
    const p2 = queue.enqueue({
      orderKey: 'ord-1',
      coalesceKey: 'QTY:item-1',
      actionName: 'ACTUALIZAR_CANTIDAD',
      execute: async () => {
        executedQtys.push(3);
        return 3;
      },
    });
    const p3 = queue.enqueue({
      orderKey: 'ord-1',
      coalesceKey: 'QTY:item-1',
      actionName: 'ACTUALIZAR_CANTIDAD',
      execute: async () => {
        executedQtys.push(4);
        return 4;
      },
    });
    const p4 = queue.enqueue({
      orderKey: 'ord-1',
      coalesceKey: 'QTY:item-1',
      actionName: 'ACTUALIZAR_CANTIDAD',
      execute: async () => {
        executedQtys.push(3);
        return 3;
      },
    });

    const results = await Promise.all([p1, p2, p3, p4]);
    expect(executedQtys).toEqual([2, 3]);
    expect(results).toEqual([2, 3, 3, 3]);
  });

  it('4. onDefinitive4xxRollback dispara en HTTP 409/400 y NO dispara en error de red ni 503', async () => {
    const queue = createPosOrderMutationQueue();

    const rb409 = vi.fn();
    await expect(
      queue.enqueue({
        orderKey: 'ord-err',
        actionName: 'FACTURAR_ORDEN',
        execute: async () => {
          throw Object.assign(new Error('Conflict'), { status: 409 });
        },
        onDefinitive4xxRollback: rb409,
      })
    ).rejects.toThrow('Conflict');
    expect(rb409).toHaveBeenCalledTimes(1);

    const rb400 = vi.fn();
    await expect(
      queue.enqueue({
        orderKey: 'ord-err',
        actionName: 'FACTURAR_ORDEN',
        execute: async () => {
          throw Object.assign(new Error('Bad Request'), { status: 400 });
        },
        onDefinitive4xxRollback: rb400,
      })
    ).rejects.toThrow('Bad Request');
    expect(rb400).toHaveBeenCalledTimes(1);

    const rb503 = vi.fn();
    await expect(
      queue.enqueue({
        orderKey: 'ord-err',
        actionName: 'FACTURAR_ORDEN',
        execute: async () => {
          throw Object.assign(new Error('Service Unavailable'), { status: 503 });
        },
        onDefinitive4xxRollback: rb503,
      })
    ).rejects.toThrow('Service Unavailable');
    expect(rb503).not.toHaveBeenCalled();

    const rbNet = vi.fn();
    await expect(
      queue.enqueue({
        orderKey: 'ord-err',
        actionName: 'FACTURAR_ORDEN',
        execute: async () => {
          throw Object.assign(new Error('Failed to fetch'), { isNetworkError: true });
        },
        onDefinitive4xxRollback: rbNet,
      })
    ).rejects.toThrow('Failed to fetch');
    expect(rbNet).not.toHaveBeenCalled();
  });
});
