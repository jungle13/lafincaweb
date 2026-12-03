import type { OperarioPos } from '@/components/pos/types';

function normCargo(val?: string | null): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * Para asignar mesero a una mesa (Alt+M), únicamente el personal activo
 * cuyo cargo sea "Servicio" puede atender mesas.
 * Excluye Cocineros, Bodega, Vigilantes, Domiciliarios y Administración.
 */
export function getTableWaiters(operarios: OperarioPos[]): OperarioPos[] {
  return (operarios || []).filter((op) => normCargo(op.cargo_area) === 'servicio');
}

/**
 * Para asignar domiciliario a un pedido de domicilio, únicamente el personal
 * con cargo "Domiciliario" (o bandera es_domiciliario).
 */
export function getDeliveryDrivers(operarios: OperarioPos[]): OperarioPos[] {
  return (operarios || []).filter(
    (op) => normCargo(op.cargo_area) === 'domiciliario' || Boolean(op.es_domiciliario)
  );
}
