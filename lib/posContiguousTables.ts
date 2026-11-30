import type { PosMesa, PosOrden } from '@/components/pos/types';

export interface ContiguousCandidate {
  mesa: PosMesa;
  side: 'PREV' | 'NEXT';
  occupiedByOtherOrder: boolean;
}

export interface ContiguousTableAnalysis {
  currentZone: string | null;
  occupiedMesas: PosMesa[];
  contiguousCandidates: ContiguousCandidate[];
  detachableEdgeMesas: PosMesa[];
  nonContiguousInZone: PosMesa[];
}

/**
 * Retorna la lista ordenada y única de números de mesa ocupados por una orden.
 * Incluye `mesa_numero` principal más cualquier mesa en `mesas_unidas` o vinculada por `orden_activa_id`.
 */
export function getOrdenMesaNumeros(orden: PosOrden, mesas: PosMesa[] = []): number[] {
  const nums = new Set<number>();
  if (typeof orden.mesa_numero === 'number' && orden.mesa_numero > 0) {
    nums.add(orden.mesa_numero);
  }
  if (Array.isArray(orden.mesas_unidas)) {
    for (const n of orden.mesas_unidas) {
      if (typeof n === 'number' && n > 0) nums.add(n);
    }
  }
  for (const m of mesas) {
    if (m.orden_activa_id === orden.id && typeof m.numero === 'number' && m.numero > 0) {
      nums.add(m.numero);
    }
  }
  return Array.from(nums).sort((a, b) => a - b);
}

/**
 * Formatea etiqueta legible para tickets en mesa única o mesas contiguas unidas (ej. "Mesa 9" o "Mesa 9 + 10").
 */
export function formatOrdenMesasLabel(orden: PosOrden, mesas: PosMesa[] = []): string {
  const nums = getOrdenMesaNumeros(orden, mesas);
  if (nums.length === 0) return 'Mostrador';
  if (nums.length === 1) return `Mesa ${nums[0]}`;
  return `Mesa ${nums.join(' + ')}`;
}

/**
 * Analiza qué mesas son estrictamente contiguas (adyacentes en la misma zona, sin mesas en medio)
 * respecto a las mesas actualmente ocupadas por `orden`.
 */
export function getContiguousTableAnalysis(
  orden: PosOrden,
  mesas: PosMesa[]
): ContiguousTableAnalysis {
  const occupiedNums = getOrdenMesaNumeros(orden, mesas);
  if (occupiedNums.length === 0) {
    return {
      currentZone: null,
      occupiedMesas: [],
      contiguousCandidates: [],
      detachableEdgeMesas: [],
      nonContiguousInZone: [],
    };
  }

  const primaryMesa = mesas.find((m) => m.numero === occupiedNums[0]);
  const currentZone = primaryMesa?.zona || null;
  if (!currentZone) {
    return {
      currentZone: null,
      occupiedMesas: [],
      contiguousCandidates: [],
      detachableEdgeMesas: [],
      nonContiguousInZone: [],
    };
  }

  const zoneTables = mesas
    .filter((m) => m.zona === currentZone)
    .sort((a, b) => a.numero - b.numero);

  const occupiedSet = new Set<number>(occupiedNums);
  const occupiedIndices: number[] = [];
  zoneTables.forEach((m, idx) => {
    if (occupiedSet.has(m.numero)) occupiedIndices.push(idx);
  });

  if (occupiedIndices.length === 0) {
    return {
      currentZone,
      occupiedMesas: [],
      contiguousCandidates: [],
      detachableEdgeMesas: [],
      nonContiguousInZone: [],
    };
  }

  const minIdx = Math.min(...occupiedIndices);
  const maxIdx = Math.max(...occupiedIndices);
  const occupiedMesas = occupiedIndices.map((i) => zoneTables[i]);

  const contiguousCandidates: ContiguousCandidate[] = [];
  if (minIdx - 1 >= 0) {
    const prevMesa = zoneTables[minIdx - 1];
    contiguousCandidates.push({
      mesa: prevMesa,
      side: 'PREV',
      occupiedByOtherOrder: prevMesa.estado !== 'LIBRE' && prevMesa.orden_activa_id !== orden.id,
    });
  }
  if (maxIdx + 1 < zoneTables.length) {
    const nextMesa = zoneTables[maxIdx + 1];
    contiguousCandidates.push({
      mesa: nextMesa,
      side: 'NEXT',
      occupiedByOtherOrder: nextMesa.estado !== 'LIBRE' && nextMesa.orden_activa_id !== orden.id,
    });
  }

  const candidateNums = new Set(contiguousCandidates.map((c) => c.mesa.numero));
  const nonContiguousInZone = zoneTables.filter(
    (m) => !occupiedSet.has(m.numero) && !candidateNums.has(m.numero)
  );

  // Solo se pueden separar los extremos si hay más de 1 mesa unida, para no dejar huecos intermedios
  const detachableEdgeMesas: PosMesa[] =
    occupiedMesas.length > 1
      ? [occupiedMesas[0], occupiedMesas[occupiedMesas.length - 1]]
      : [];

  return {
    currentZone,
    occupiedMesas,
    contiguousCandidates,
    detachableEdgeMesas,
    nonContiguousInZone,
  };
}
