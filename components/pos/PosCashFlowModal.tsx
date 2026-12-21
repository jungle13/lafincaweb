'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Plus, Printer, Receipt, Search, Trash2, X } from 'lucide-react';
import {
  openCashDrawer,
  printReciboCaja,
  printSalidaEfectivoTicket,
  type ReciboCajaTicketData,
} from '@/lib/posHardwareBridge';
import { posFetch } from '@/lib/posApiClient';
import { generatePosUuid } from '@/lib/posOptimisticEngine';
import { CurrencyInput } from '@/components/ui/CurrencyInput';
import { useElianaNavLayer } from '@/components/ui/ElianaModalScope';
import type { SalidaCajaItemDetalle } from './types';

export type SalidaClasificacion =
  | 'Gasto Operativo'
  | 'Costo / Insumo'
  | 'Turno / Nómina'
  | 'Préstamo / Anticipo';

export interface InsumoCatalogItem {
  id: string;
  codigo?: string | null;
  nombre: string;
  categoria: string;
  subcategoria_id?: string | null;
  subcategoria_concepto?: string | null;
  unidad_medida?: string | null;
  presentacion_compra?: string | null;
  unidades_por_presentacion?: number | null;
  tipo_control_inventario?: string | null;
  costo_unitario_base?: number | null;
  costo_unitario_kg?: number | null;
}

export interface EmpleadoPosItem {
  id: string;
  nombre_cajero: string;
  username: string;
  cargo_area?: string | null;
}

interface PosCashFlowModalProps {
  mode: 'ENTRADA' | 'SALIDA';
  sesionId: string | null;
  busyAction: boolean;
  executePosAction: (action: string, payload: Record<string, unknown>) => Promise<any>;
  onCompleted: () => Promise<void>;
  onClose: () => void;
  notify: (type: 'ok' | 'err', text: string) => void;
  initialInsumos?: InsumoCatalogItem[];
  operarios?: EmpleadoPosItem[];
  initialSubcategoriasPos?: SubcategoriaPosOption[];
  initialCategoriasContables?: CategoriaContablePos[];
  initialConceptosRecientes?: string[];
  initialCategoriasExtra?: string[];
  isOnline?: boolean;
  onInsumoCreated?: (insumo: InsumoCatalogItem) => void;
}

const CLASIFICACIONES: Array<{ id: SalidaClasificacion; label: string; sub: string }> = [
  { id: 'Gasto Operativo', label: 'Gasto Operativo', sub: 'Servicios, Arriendo, Varios' },
  { id: 'Costo / Insumo', label: 'Costo / Insumo', sub: 'Compra de insumos' },
  { id: 'Turno / Nómina', label: 'Turno / Nómina', sub: 'Pago a personal' },
  { id: 'Préstamo / Anticipo', label: 'Préstamo / Anticipo', sub: 'Soporte empleado (no P&G)' },
];

const UNIDADES_INSUMO = ['Kg', 'Und', 'Paquete', 'Caja', 'Paca', 'Bulto'];

export interface SubcategoriaPosOption {
  subcategoria_id: string;
  subcategoria_nombre: string;
  categoria_principal_id: string;
  categoria_principal_nombre: string;
  visible_en_pos: boolean;
  grupo_pos: 'INSUMOS_COSTOS' | 'GASTOS' | 'PAGO_TURNO' | 'PRESTAMOS_VALES' | null;
}

const SALIDAS_CACHE_KEY = 'eliana_pos_salidas_catalog_v1';
const DEFAULT_GASTOS_POS_6 = [
  'Gastos Servicios Públicos',
  'Gastos Telefonía',
  'Gastos Limpieza y Aseo',
  'Gastos Transporte',
  'Gastos Mantenimiento',
  'Gastos Generales',
] as const;

export interface CategoriaContablePos {
  id: string;
  codigo_slug: string;
  nombre: string;
  grupo_contable: 'COSTO_DIRECTO' | 'GASTO_OPERATIVO' | 'GASTO_ADMINISTRATIVO' | 'CUENTA_POR_COBRAR';
  cuenta_puc_codigo: string;
  es_gasto_fijo: boolean;
  aplica_pos_caja_menor: boolean;
}

/**
 * Helper puro compartido para calcular la conversión de presentación de compra
 * de un insumo (usado de forma idéntica por "+ Otro" y por el submit con Enter).
 */
export function calculateInsumoLineItem(params: {
  nombre: string;
  cantidad: number;
  montoTotal: number;
  unidadMedida: string;
  selectedInsumo?: InsumoCatalogItem | null;
}): SalidaCajaItemDetalle {
  const { nombre, cantidad, montoTotal, unidadMedida, selectedInsumo } = params;
  const isPresentation =
    unidadMedida === 'Caja' ||
    unidadMedida === 'Paca' ||
    unidadMedida === 'Bulto' ||
    unidadMedida === 'Paquete';
  const factorPres = isPresentation
    ? Math.max(1, Number(selectedInsumo?.unidades_por_presentacion || 1))
    : 1;
  const baseQty = cantidad * factorPres;
  return {
    concepto: nombre,
    insumo_id: selectedInsumo?.id || null,
    cantidad: baseQty,
    unidad_medida: selectedInsumo?.unidad_medida || unidadMedida,
    valor_unitario: baseQty > 0 ? Math.round(montoTotal / baseQty) : montoTotal,
    subtotal: montoTotal,
    presentacion_compra: factorPres > 1 ? unidadMedida.toUpperCase() : 'UNIDAD',
    unidades_por_presentacion: factorPres,
  };
}

/**
 * Auto-selecciona el primer cargo real disponible si el cargo actual no existe
 * (evita quedar bloqueado en un cargo hardcoded inexistente como 'Personal Cocina').
 */
export function resolveActiveCargo(
  cargoActual: string,
  cargosDisponibles: Array<{ id: string }>
): string {
  if (cargosDisponibles.length === 0) return '';
  if (cargosDisponibles.some((c) => c.id === cargoActual)) return cargoActual;
  return cargosDisponibles[0].id;
}

function readSalidasCatalogCache(): {
  insumos?: InsumoCatalogItem[];
  empleados?: EmpleadoPosItem[];
  subcategoriasPos?: SubcategoriaPosOption[];
  categoriasContables?: CategoriaContablePos[];
  conceptosGastoRecientes?: string[];
  categoriasGastoRecientes?: string[];
} | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(SALIDAS_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

const cop = (n: number) => `$${Math.round(n || 0).toLocaleString('es-CO')}`;

function createIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export default function PosCashFlowModal({
  mode,
  sesionId,
  busyAction,
  executePosAction,
  onCompleted,
  onClose,
  notify,
  initialInsumos,
  operarios,
  initialSubcategoriasPos,
  initialCategoriasContables,
  initialConceptosRecientes,
  initialCategoriasExtra,
  isOnline = true,
  onInsumoCreated,
}: PosCashFlowModalProps) {
  const [clasif, setClasif] = useState<SalidaClasificacion>('Gasto Operativo');
  const [montoNum, setMontoNum] = useState(0);
  const [concepto, setConcepto] = useState('');
  const [beneficiario, setBeneficiario] = useState('');
  const [localSubmitting, setLocalSubmitting] = useState(false);

  // Lista multi-ítem para Gasto Operativo y Costo / Insumo
  const [itemsAgregados, setItemsAgregados] = useState<SalidaCajaItemDetalle[]>([]);

  // Catálogos para F8 — inicializados en 0ms desde props hidratados (respaldo terciario: localStorage)
  const [insumos, setInsumos] = useState<InsumoCatalogItem[]>(() => {
    if (Array.isArray(initialInsumos) && initialInsumos.length > 0) return initialInsumos;
    const cached = readSalidasCatalogCache();
    return Array.isArray(cached?.insumos) ? cached.insumos : [];
  });
  const [empleados, setEmpleados] = useState<EmpleadoPosItem[]>(() => {
    if (Array.isArray(operarios) && operarios.length > 0) return operarios;
    const cached = readSalidasCatalogCache();
    return Array.isArray(cached?.empleados) ? cached.empleados : [];
  });
  const [conceptosRecientes, setConceptosRecientes] = useState<string[]>(() => {
    if (Array.isArray(initialConceptosRecientes) && initialConceptosRecientes.length > 0) {
      return initialConceptosRecientes;
    }
    const cached = readSalidasCatalogCache();
    return Array.isArray(cached?.conceptosGastoRecientes) ? cached.conceptosGastoRecientes : [];
  });
  const [categoriasExtra, setCategoriasExtra] = useState<string[]>(() => {
    if (Array.isArray(initialCategoriasExtra) && initialCategoriasExtra.length > 0) {
      return initialCategoriasExtra;
    }
    const cached = readSalidasCatalogCache();
    return Array.isArray(cached?.categoriasGastoRecientes) ? cached.categoriasGastoRecientes : [];
  });
  const [categoriasContables, setCategoriasContables] = useState<CategoriaContablePos[]>(() => {
    if (Array.isArray(initialCategoriasContables) && initialCategoriasContables.length > 0) {
      return initialCategoriasContables;
    }
    const cached = readSalidasCatalogCache();
    return Array.isArray(cached?.categoriasContables) ? cached.categoriasContables : [];
  });
  const [subcategoriasPos, setSubcategoriasPos] = useState<SubcategoriaPosOption[]>(() => {
    if (Array.isArray(initialSubcategoriasPos) && initialSubcategoriasPos.length > 0) {
      return initialSubcategoriasPos;
    }
    const cached = readSalidasCatalogCache();
    return Array.isArray(cached?.subcategoriasPos) ? cached.subcategoriasPos : [];
  });

  // Gasto Operativo / Administrativo
  const [categoriaGasto, setCategoriaGasto] = useState('Gastos Generales');
  const [nuevaCatGasto, setNuevaCatGasto] = useState('');
  const [showNuevaCatGasto, setShowNuevaCatGasto] = useState(false);

  // Costo / Insumo
  const [insumoQuery, setInsumoQuery] = useState('');
  const [selectedInsumo, setSelectedInsumo] = useState<InsumoCatalogItem | null>(null);
  const [showInsumoDrop, setShowInsumoDrop] = useState(false);
  const [insumoHighlight, setInsumoHighlight] = useState(0);
  const [unidadMedida, setUnidadMedida] = useState('Kg');
  const [cantidadInsumo, setCantidadInsumo] = useState('1');
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [quickUnidad, setQuickUnidad] = useState('Und');
  const [quickCategoria, setQuickCategoria] = useState('Otros Insumos');
  const [creatingInsumo, setCreatingInsumo] = useState(false);
  const [categoriaCxC, setCategoriaCxC] = useState('CxC Empleados (Créditos y Préstamos)');

  // Turno / Préstamo: Cargos y Usuarios del sistema (auto-seleccionado al primer cargo real disponible)
  const [cargoSeleccionado, setCargoSeleccionado] = useState<string>('');
  const [showOtroBeneficiario, setShowOtroBeneficiario] = useState(false);

  // Recibo generado post-registro
  const [reciboGenerado, setReciboGenerado] = useState<ReciboCajaTicketData | null>(null);
  const [postActionFocus, setPostActionFocus] = useState<'PRINT' | 'CLOSE'>('PRINT');
  const [printStatusMsg, setPrintStatusMsg] = useState<string | null>(null);

  // Refs anti-duplicado y navegación teclado
  const submittingRef = useRef(false);
  const idempotencyKeyRef = useRef<string>(createIdempotencyKey());

  const montoRef = useRef<HTMLInputElement | null>(null);
  const conceptoRef = useRef<HTMLInputElement | null>(null);
  const beneficiarioRef = useRef<HTMLInputElement | null>(null);
  const insumoInputRef = useRef<HTMLInputElement | null>(null);
  const unidadRef = useRef<HTMLSelectElement | null>(null);
  const cantidadRef = useRef<HTMLInputElement | null>(null);
  const addItemBtnRef = useRef<HTMLButtonElement | null>(null);
  const submitBtnRef = useRef<HTMLButtonElement | null>(null);
  const printBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const clasifRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const catBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const cargoBtnRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const empCardRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const isCaretAtStart = (el: HTMLInputElement) => {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    return (start === 0 && end === 0) || (start === 0 && end === el.value.length);
  };

  const isCaretAtEnd = (el: HTMLInputElement) => {
    const len = el.value.length;
    const start = el.selectionStart ?? len;
    const end = el.selectionEnd ?? len;
    return (start === len && end === len) || (start === 0 && end === len);
  };

  useEffect(() => {
    if (mode === 'SALIDA' && !reciboGenerado) {
      const idx = Math.max(0, CLASIFICACIONES.findIndex((c) => c.id === clasif));
      const timer = setTimeout(() => clasifRefs.current[idx]?.focus(), 25);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, reciboGenerado]);

  // Sincroniza operarios hidratados desde PosAppShell como fuente primaria
  useEffect(() => {
    if (Array.isArray(operarios) && operarios.length > 0) {
      setEmpleados(operarios);
    }
  }, [operarios]);

  useEffect(() => {
    if (Array.isArray(initialInsumos) && initialInsumos.length > 0) {
      setInsumos(initialInsumos);
    }
  }, [initialInsumos]);

  useEffect(() => {
    if (Array.isArray(initialSubcategoriasPos) && initialSubcategoriasPos.length > 0) {
      setSubcategoriasPos(initialSubcategoriasPos);
    }
  }, [initialSubcategoriasPos]);

  useEffect(() => {
    if (Array.isArray(initialCategoriasContables) && initialCategoriasContables.length > 0) {
      setCategoriasContables(initialCategoriasContables);
    }
  }, [initialCategoriasContables]);

  // Refresh silencioso en background ÚNICAMENTE si está online y los catálogos recibidos están vacíos
  useEffect(() => {
    if (mode !== 'SALIDA') return;
    const hasHydratedProps =
      (Array.isArray(initialInsumos) && initialInsumos.length > 0) ||
      (Array.isArray(initialSubcategoriasPos) && initialSubcategoriasPos.length > 0);
    if (hasHydratedProps) return;
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;

    let active = true;
    posFetch('/api/pos?scope=salidas_catalog', { cache: 'no-store', timeoutMs: 4000 })
      .then((r) => r.json())
      .then((d) => {
        if (!active || !d?.success) return;
        if (Array.isArray(d.insumos) && d.insumos.length > 0) setInsumos(d.insumos);
        if (Array.isArray(d.empleados) && d.empleados.length > 0 && (!operarios || operarios.length === 0)) {
          setEmpleados(d.empleados);
        }
        if (Array.isArray(d.conceptosGastoRecientes)) setConceptosRecientes(d.conceptosGastoRecientes);
        if (Array.isArray(d.categoriasGastoRecientes)) setCategoriasExtra(d.categoriasGastoRecientes);
        if (Array.isArray(d.categoriasContables)) setCategoriasContables(d.categoriasContables);
        if (Array.isArray(d.subcategoriasPos)) setSubcategoriasPos(d.subcategoriasPos);
        try {
          localStorage.setItem(
            SALIDAS_CACHE_KEY,
            JSON.stringify({
              insumos: d.insumos || [],
              empleados: d.empleados || [],
              conceptosGastoRecientes: d.conceptosGastoRecientes || [],
              categoriasGastoRecientes: d.categoriasGastoRecientes || [],
              categoriasContables: d.categoriasContables || [],
              subcategoriasPos: d.subcategoriasPos || [],
            })
          );
        } catch {
          // ignore
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [mode, isOnline, initialInsumos, initialSubcategoriasPos, operarios]);

  const categoriasGasto = useMemo(() => {
    const fromHier = Array.from(
      new Set(
        subcategoriasPos
          .filter((s) => s.visible_en_pos && s.grupo_pos === 'GASTOS')
          .map((s) => s.subcategoria_nombre)
      )
    );
    return fromHier.length > 0 ? fromHier : [...DEFAULT_GASTOS_POS_6];
  }, [subcategoriasPos]);

  const categoriasCostoDirecto = useMemo(() => {
    const fromHier = subcategoriasPos
      .filter((s) => s.visible_en_pos && s.grupo_pos === 'INSUMOS_COSTOS')
      .map((s) => s.subcategoria_nombre);
    return Array.from(new Set(fromHier));
  }, [subcategoriasPos]);

  const cargosDisponibles = useMemo(() => {
    return Array.from(
      new Set(
        empleados
          .map((e) => (e.cargo_area || '').trim())
          .filter((c) => Boolean(c) && !c.toLowerCase().includes('cortes'))
      )
    ).map((c) => ({ id: c, label: c, match: [c] }));
  }, [empleados]);

  useEffect(() => {
    const resolved = resolveActiveCargo(cargoSeleccionado, cargosDisponibles);
    if (resolved !== cargoSeleccionado) {
      setCargoSeleccionado(resolved);
    }
  }, [cargoSeleccionado, cargosDisponibles]);

  const empleadosPorCargo = useMemo(() => {
    const cargoObj = cargosDisponibles.find((c) => c.id === cargoSeleccionado);
    if (!cargoObj) return empleados;
    const filtered = empleados.filter((e) => cargoObj.match.includes((e.cargo_area || '').trim()));
    return filtered;
  }, [empleados, cargosDisponibles, cargoSeleccionado]);

  const insumosFiltrados = useMemo(() => {
    const q = insumoQuery.trim().toLowerCase();
    if (!q) return insumos.slice(0, 12);
    return insumos
      .filter(
        (i) =>
          i.nombre.toLowerCase().includes(q) ||
          (i.codigo || '').toLowerCase().includes(q) ||
          (i.categoria || '').toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [insumos, insumoQuery]);

  const exactInsumoExists = useMemo(() => {
    const q = insumoQuery.trim().toLowerCase();
    if (!q) return true;
    return insumos.some((i) => i.nombre.toLowerCase() === q);
  }, [insumos, insumoQuery]);

  useEffect(() => {
    if (reciboGenerado) {
      setPostActionFocus('PRINT');
      setTimeout(() => printBtnRef.current?.focus(), 40);
    }
  }, [reciboGenerado]);

  const selectClasificacion = (next: SalidaClasificacion) => {
    setClasif(next);
    setShowInsumoDrop(false);
    setQuickCreateOpen(false);
    setShowOtroBeneficiario(false);
    setItemsAgregados([]);
    setMontoNum(0);
    setConcepto('');
  };

  const handleSelectInsumo = (item: InsumoCatalogItem) => {
    setSelectedInsumo(item);
    setInsumoQuery(item.nombre);
    setConcepto(item.nombre);
    setUnidadMedida(item.unidad_medida || 'Und');
    setShowInsumoDrop(false);
    setQuickCreateOpen(false);
    setTimeout(() => cantidadRef.current?.focus(), 20);
  };

  const handleCrearInsumoRapido = async () => {
    const nombre = insumoQuery.trim();
    if (!nombre) return notify('err', 'Escribe el nombre del nuevo insumo.');
    setCreatingInsumo(true);
    try {
      const clientInsumoId = generatePosUuid();
      const res = await executePosAction('CREAR_INSUMO_RAPIDO_POS', {
        id: clientInsumoId,
        nombre,
        unidad_medida: quickUnidad,
        categoria: quickCategoria,
        idempotency_key: clientInsumoId,
      });
      if (res?.insumo) {
        const nuevo = res.insumo as InsumoCatalogItem;
        setInsumos((prev) =>
          prev.some((p) => p.id === nuevo.id) ? prev : [nuevo, ...prev]
        );
        onInsumoCreated?.(nuevo);
        handleSelectInsumo(nuevo);
        notify('ok', `Insumo "${nuevo.nombre}" creado y seleccionado.`);
      }
    } catch (e: unknown) {
      notify('err', e instanceof Error ? e.message : 'Error creando insumo rápido');
    } finally {
      setCreatingInsumo(false);
    }
  };

  const handleAddLineItem = () => {
    if (clasif === 'Costo / Insumo') {
      const nombre = (selectedInsumo?.nombre || insumoQuery).trim();
      const cant = Number(cantidadInsumo || 0);
      if (!nombre) {
        insumoInputRef.current?.focus();
        return notify('err', 'Escribe o selecciona un insumo antes de agregar.');
      }
      if (!cant || cant <= 0) {
        cantidadRef.current?.focus();
        return notify('err', 'Ingresa una cantidad mayor a 0.');
      }
      if (!montoNum || montoNum <= 0) {
        montoRef.current?.focus();
        return notify('err', 'Ingresa el costo total del insumo.');
      }
      const nuevo = calculateInsumoLineItem({
        nombre,
        cantidad: cant,
        montoTotal: montoNum,
        unidadMedida,
        selectedInsumo,
      });
      setItemsAgregados((prev) => [...prev, nuevo]);
      setSelectedInsumo(null);
      setInsumoQuery('');
      setConcepto('');
      setCantidadInsumo('1');
      setMontoNum(0);
      setTimeout(() => insumoInputRef.current?.focus(), 20);
      return;
    }

    if (clasif === 'Gasto Operativo') {
      const nombre = concepto.trim();
      if (!nombre) {
        conceptoRef.current?.focus();
        return notify('err', 'Escribe la descripción del ítem o gasto.');
      }
      if (!montoNum || montoNum <= 0) {
        montoRef.current?.focus();
        return notify('err', 'Ingresa el valor del ítem.');
      }
      const nuevo: SalidaCajaItemDetalle = {
        concepto: nombre,
        cantidad: 1,
        unidad_medida: 'Und',
        valor_unitario: montoNum,
        subtotal: montoNum,
      };
      setItemsAgregados((prev) => [...prev, nuevo]);
      setConcepto('');
      setMontoNum(0);
      setTimeout(() => conceptoRef.current?.focus(), 20);
    }
  };

  const totalItemsAgregados = useMemo(
    () => itemsAgregados.reduce((acc, it) => acc + it.subtotal, 0),
    [itemsAgregados]
  );

  const totalSalidaActual = useMemo(() => {
    if (clasif === 'Costo / Insumo' || clasif === 'Gasto Operativo') {
      return totalItemsAgregados + montoNum;
    }
    return montoNum;
  }, [clasif, totalItemsAgregados, montoNum]);

  const handleSubmit = async () => {
    if (submittingRef.current || busyAction || localSubmitting) return;

    if (mode === 'ENTRADA') {
      const valor = Math.round(montoNum);
      if (!valor || valor <= 0) {
        montoRef.current?.focus();
        return notify('err', 'Ingresa un monto válido mayor a 0.');
      }
      if (!concepto.trim()) {
        conceptoRef.current?.focus();
        return notify('err', 'Ingresa el concepto de la entrada.');
      }
      submittingRef.current = true;
      setLocalSubmitting(true);
      try {
        await executePosAction('MOVIMIENTO_EFECTIVO_CAJA', {
          tipo: 'ENTRADA',
          monto: valor,
          concepto: concepto.trim(),
          sesion_id: sesionId,
          idempotency_key: idempotencyKeyRef.current,
        });
        await onCompleted();
        notify('ok', `Entrada de ${cop(valor)} registrada.`);
        onClose();
      } catch (e: unknown) {
        notify('err', e instanceof Error ? e.message : 'Error registrando entrada');
      } finally {
        submittingRef.current = false;
        setLocalSubmitting(false);
      }
      return;
    }

    // Validaciones SALIDA (F8)
    let conceptoFinal = concepto.trim();
    const beneficiarioFinal = beneficiario.trim();
    let categoriaFinal = categoriaGasto;
    let itemsParaEnviar: SalidaCajaItemDetalle[] = [...itemsAgregados];

    if (clasif === 'Turno / Nómina' || clasif === 'Préstamo / Anticipo') {
      if (!beneficiarioFinal) {
        beneficiarioRef.current?.focus();
        return notify('err', `Selecciona o ingresa el nombre del empleado para ${clasif}.`);
      }
      if (!conceptoFinal) {
        conceptoRef.current?.focus();
        return notify('err', 'Ingresa la descripción del pago o anticipo.');
      }
      if (!montoNum || montoNum <= 0) {
        montoRef.current?.focus();
        return notify('err', 'Ingresa un monto válido mayor a 0.');
      }
      if (clasif === 'Préstamo / Anticipo') {
        categoriaFinal = categoriaCxC;
      } else {
        const isCocina = /cocin|parrill|bodeg|asador/i.test(`${cargoSeleccionado} ${beneficiarioFinal} ${conceptoFinal}`);
        const isAdmin = /admin/i.test(`${cargoSeleccionado}`);
        categoriaFinal = isCocina
          ? 'Mano de Obra Directa (Cocineras y Bodeguero)'
          : isAdmin
            ? 'Nómina Administrativa'
            : 'Nómina Operativa Restaurante';
      }
    } else if (clasif === 'Costo / Insumo') {
      const insNombre = (selectedInsumo?.nombre || insumoQuery).trim();
      if (insNombre && montoNum > 0) {
        const cant = Number(cantidadInsumo || 0);
        if (!cant || cant <= 0) {
          cantidadRef.current?.focus();
          return notify('err', 'Ingresa una cantidad mayor a 0.');
        }
        itemsParaEnviar.push(
          calculateInsumoLineItem({
            nombre: insNombre,
            cantidad: cant,
            montoTotal: montoNum,
            unidadMedida,
            selectedInsumo,
          })
        );
      }
      if (itemsParaEnviar.length === 0) {
        insumoInputRef.current?.focus();
        return notify('err', 'Agrega al menos un insumo con su costo.');
      }
      conceptoFinal =
        itemsParaEnviar.length === 1
          ? itemsParaEnviar[0].concepto
          : itemsParaEnviar
              .map((it) => `${it.cantidad} ${it.unidad_medida} ${it.concepto} (${cop(it.subtotal)})`)
              .join(' · ');
      const catInsumoMatched = categoriasContables.find(
        (c) =>
          c.id === (selectedInsumo as any)?.categoria_contable_id ||
          c.nombre.toLowerCase() === String(selectedInsumo?.categoria || '').toLowerCase()
      );
      categoriaFinal = catInsumoMatched?.nombre || selectedInsumo?.categoria || quickCategoria || 'Otros Insumos';
    } else {
      // Gasto Operativo
      if (conceptoFinal && montoNum > 0) {
        itemsParaEnviar.push({
          concepto: conceptoFinal,
          cantidad: 1,
          unidad_medida: 'Und',
          valor_unitario: montoNum,
          subtotal: montoNum,
        });
      }
      if (itemsParaEnviar.length === 0) {
        if (!conceptoFinal) conceptoRef.current?.focus();
        else montoRef.current?.focus();
        return notify('err', 'Ingresa descripción y valor válido para el gasto.');
      }
      conceptoFinal =
        itemsParaEnviar.length === 1
          ? itemsParaEnviar[0].concepto
          : itemsParaEnviar.map((it) => `${it.concepto} (${cop(it.subtotal)})`).join(' · ');
    }

    const valorTotal =
      itemsParaEnviar.length > 0
        ? itemsParaEnviar.reduce((acc, it) => acc + it.subtotal, 0)
        : Math.round(montoNum);

    if (!valorTotal || valorTotal <= 0) {
      montoRef.current?.focus();
      return notify('err', 'El total de la salida debe ser mayor a 0.');
    }

    submittingRef.current = true;
    setLocalSubmitting(true);
    try {
      const matchedSubPos = subcategoriasPos.find(
        (s) => s.subcategoria_nombre.toLowerCase() === categoriaFinal.toLowerCase()
      );
      const res = await executePosAction('MOVIMIENTO_EFECTIVO_CAJA', {
        tipo: 'SALIDA',
        monto: valorTotal,
        concepto: conceptoFinal,
        clasificacion: clasif,
        categoria: categoriaFinal,
        subcategoria_id: matchedSubPos?.subcategoria_id || null,
        descripcion_beneficiario: beneficiarioFinal,
        insumo_id:
          clasif === 'Costo / Insumo' && itemsParaEnviar.length === 1
            ? itemsParaEnviar[0].insumo_id || null
            : null,
        cantidad:
          clasif === 'Costo / Insumo' && itemsParaEnviar.length === 1
            ? itemsParaEnviar[0].cantidad
            : null,
        unidad_medida:
          clasif === 'Costo / Insumo' && itemsParaEnviar.length === 1
            ? itemsParaEnviar[0].unidad_medida
            : null,
        items_detalle: itemsParaEnviar.length > 0 ? itemsParaEnviar : undefined,
        sesion_id: sesionId,
        idempotency_key: idempotencyKeyRef.current,
      });

      if (res?.recibo) {
        const recibo = res.recibo as ReciboCajaTicketData;
        setReciboGenerado(recibo);
        // Abrir cajón RJ11 + imprimir ticket térmico + archivar PDFs en paralelo no-bloqueante con refresh de estado
        const refreshPromise = onCompleted().catch(() => {});
        const [, printRes] = await Promise.all([
          openCashDrawer().catch(() => {}),
          printSalidaEfectivoTicket(recibo).catch(() => ({
            ok: false,
            error: 'No se pudo contactar la impresora',
          })),
        ]);
        void refreshPromise;
        if (printRes.ok) {
          setPrintStatusMsg(
            `Cajón abierto · Ticket térmico y PDF de ${recibo.consecutivo} archivados automáticamente.`
          );
        } else {
          setPrintStatusMsg(
            `PDF de ${recibo.consecutivo} guardado. Impresora física: ${printRes.error || 'no disponible'}`
          );
        }
        notify('ok', `Salida registrada con Recibo ${recibo.consecutivo}`);
      } else {
        void onCompleted().catch(() => {});
        notify('ok', `Salida de ${cop(valorTotal)} registrada.`);
        onClose();
      }
    } catch (e: unknown) {
      notify('err', e instanceof Error ? e.message : 'Error registrando salida');
    } finally {
      submittingRef.current = false;
      setLocalSubmitting(false);
    }
  };

  const handlePrintRecibo = async () => {
    if (!reciboGenerado) return;
    const res = await printReciboCaja(reciboGenerado);
    if (res.ok) {
      setPrintStatusMsg(`Recibo ${reciboGenerado.consecutivo} enviado a impresora y archivado en PDF.`);
    } else {
      setPrintStatusMsg(`PDF archivado · Error imprimiendo: ${res.error || 'Verifica la impresora'}`);
    }
  };

  const handleModalKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (showInsumoDrop) {
        setShowInsumoDrop(false);
        return;
      }
      onClose();
      return;
    }

    if (reciboGenerado) {
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        e.stopPropagation();
        const next = postActionFocus === 'PRINT' ? 'CLOSE' : 'PRINT';
        setPostActionFocus(next);
        if (next === 'PRINT') printBtnRef.current?.focus();
        else closeBtnRef.current?.focus();
      }
    }
  };

  const focusTopSectionFromInput = () => {
    if (clasif === 'Gasto Operativo') {
      const idx = Math.max(0, categoriasGasto.indexOf(categoriaGasto));
      catBtnRefs.current[idx]?.focus();
    } else if (clasif === 'Turno / Nómina' || clasif === 'Préstamo / Anticipo') {
      const idx = Math.max(
        0,
        cargosDisponibles.findIndex((c) => c.id === cargoSeleccionado)
      );
      cargoBtnRefs.current[idx]?.focus();
    } else {
      const idx = CLASIFICACIONES.findIndex((c) => c.id === clasif);
      clasifRefs.current[Math.max(0, idx)]?.focus();
    }
  };

  const costoUnitarioAprox = useMemo(() => {
    const c = Number(cantidadInsumo || 0);
    if (c > 0 && montoNum > 0) return Math.round(montoNum / c);
    return 0;
  }, [cantidadInsumo, montoNum]);

  const isDisabled = busyAction || localSubmitting;
  const cashFlowRootRef = useRef<HTMLDivElement | null>(null);

  useElianaNavLayer({
    active: true,
    containerRef: cashFlowRootRef,
    priority: 30,
    onEscape: onClose,
    autoFocusOnOpen: false,
    trapArrows: false,
  });

  return (
    <div
      ref={cashFlowRootRef}
      data-pos-modal="true"
      role="dialog"
      aria-modal="true"
      onKeyDown={handleModalKeyDown}
      className="fixed inset-0 z-[10000] bg-zinc-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
    >
      <div
        className={`bg-white rounded-2xl border border-zinc-300 w-full p-5 space-y-4 shadow-2xl max-h-[92vh] overflow-y-auto ${
          mode === 'SALIDA' ? 'max-w-4xl' : 'max-w-xl'
        }`}
      >
        <div className="flex items-center justify-between border-b border-zinc-200 pb-2.5">
          <div className="flex items-center gap-2">
            <Receipt className="w-5 h-5 text-zinc-800" />
            <h3 className="font-bold text-base text-zinc-900">
              {reciboGenerado
                ? `Recibo de Caja Generado — ${reciboGenerado.consecutivo}`
                : mode === 'ENTRADA'
                  ? 'F7 — Entrada de Efectivo'
                  : 'F8 — Salida con Recibo de Caja'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-500 hover:text-zinc-900 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* VISTA POST-REGISTRO: RECIBO DE CAJA GENERADO */}
        {reciboGenerado ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs text-emerald-900">
                <div className="font-bold text-sm">
                  Soporte único asignado: {reciboGenerado.consecutivo}
                </div>
                <div>
                  Clasificación: <strong>{reciboGenerado.clasificacion}</strong> · Valor:{' '}
                  <strong>{cop(reciboGenerado.valor)}</strong>
                </div>
                {reciboGenerado.beneficiario && (
                  <div>
                    Beneficiario / Empleado: <strong>{reciboGenerado.beneficiario}</strong>
                  </div>
                )}
                <div>Concepto: {reciboGenerado.concepto}</div>
              </div>
            </div>

            {printStatusMsg && (
              <div className="text-xs font-semibold text-zinc-700 bg-zinc-100 border border-zinc-200 rounded-lg px-3 py-2">
                {printStatusMsg}
              </div>
            )}

            <div className="flex items-center gap-2.5">
              <button
                ref={printBtnRef}
                type="button"
                onClick={handlePrintRecibo}
                className={`flex-1 inline-flex items-center justify-center gap-2 py-3 rounded-xl font-bold text-xs cursor-pointer transition ${
                  postActionFocus === 'PRINT'
                    ? 'bg-zinc-900 text-white ring-2 ring-blue-500'
                    : 'bg-zinc-800 text-white hover:bg-zinc-900'
                }`}
              >
                <Printer className="w-4 h-4" />
                Imprimir Recibo de Caja (Enter)
              </button>
              <button
                ref={closeBtnRef}
                type="button"
                onClick={onClose}
                className={`px-5 py-3 rounded-xl border font-bold text-xs cursor-pointer transition ${
                  postActionFocus === 'CLOSE'
                    ? 'border-zinc-900 bg-zinc-100 text-zinc-900 ring-2 ring-blue-500'
                    : 'border-zinc-300 bg-white text-zinc-700 hover:bg-zinc-50'
                }`}
              >
                Cerrar (Esc)
              </button>
            </div>
          </div>
        ) : (
          /* VISTA FORMULARIO */
          <div className="space-y-4">
            {mode === 'SALIDA' && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-bold text-zinc-600">
                  <span>Clasificación de la Salida (usa ← / → para cambiar, ↓ para bajar):</span>
                  <span className="text-zinc-400 font-normal">Abre cajón · Imprime ticket + RC + PDF</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {CLASIFICACIONES.map((opt, idx) => {
                    const active = clasif === opt.id;
                    return (
                      <button
                        key={opt.id}
                        ref={(el) => {
                          clasifRefs.current[idx] = el;
                        }}
                        type="button"
                        onClick={() => selectClasificacion(opt.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowRight') {
                            e.preventDefault();
                            e.stopPropagation();
                            const nextIdx = (idx + 1) % CLASIFICACIONES.length;
                            selectClasificacion(CLASIFICACIONES[nextIdx].id);
                            clasifRefs.current[nextIdx]?.focus();
                          } else if (e.key === 'ArrowLeft') {
                            e.preventDefault();
                            e.stopPropagation();
                            const prevIdx =
                              (idx - 1 + CLASIFICACIONES.length) % CLASIFICACIONES.length;
                            selectClasificacion(CLASIFICACIONES[prevIdx].id);
                            clasifRefs.current[prevIdx]?.focus();
                          } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                            e.preventDefault();
                            e.stopPropagation();
                            if (opt.id === 'Gasto Operativo') {
                              const catIdx = Math.max(0, categoriasGasto.indexOf(categoriaGasto));
                              catBtnRefs.current[catIdx]?.focus();
                            } else if (opt.id === 'Costo / Insumo') {
                              insumoInputRef.current?.focus();
                            } else {
                              const cIdx = Math.max(
                                0,
                                cargosDisponibles.findIndex((c) => c.id === cargoSeleccionado)
                              );
                              cargoBtnRefs.current[cIdx]?.focus();
                            }
                          }
                        }}
                        className={`p-3 rounded-xl border text-left cursor-pointer transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                          active
                            ? 'bg-zinc-900 text-white border-zinc-900 shadow-xs'
                            : 'bg-zinc-50 text-zinc-800 border-zinc-300 hover:bg-zinc-100'
                        }`}
                      >
                        <div className="font-bold text-xs">{opt.label}</div>
                        <div
                          className={`text-[10px] mt-0.5 leading-tight ${
                            active ? 'text-zinc-300' : 'text-zinc-500'
                          }`}
                        >
                          {opt.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* BLOQUE 1: GASTO OPERATIVO (Gastos Generales por defecto + Multi-ítem) */}
            {mode === 'SALIDA' && clasif === 'Gasto Operativo' && (
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-zinc-600">
                      Categoría del Gasto (← / → / ↑ / ↓):
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {categoriasGasto.map((cat, idx) => {
                      const active = categoriaGasto === cat;
                      return (
                        <button
                          key={cat}
                          ref={(el) => {
                            catBtnRefs.current[idx] = el;
                          }}
                          type="button"
                          onClick={() => setCategoriaGasto(cat)}
                          onKeyDown={(e) => {
                            if (e.key === 'ArrowRight') {
                              e.preventDefault();
                              e.stopPropagation();
                              const next = (idx + 1) % categoriasGasto.length;
                              setCategoriaGasto(categoriasGasto[next]);
                              catBtnRefs.current[next]?.focus();
                            } else if (e.key === 'ArrowLeft') {
                              e.preventDefault();
                              e.stopPropagation();
                              const prev =
                                (idx - 1 + categoriasGasto.length) % categoriasGasto.length;
                              setCategoriaGasto(categoriasGasto[prev]);
                              catBtnRefs.current[prev]?.focus();
                            } else if (e.key === 'ArrowUp') {
                              e.preventDefault();
                              e.stopPropagation();
                              clasifRefs.current[0]?.focus();
                            } else if (e.key === 'Enter' || e.key === 'ArrowDown') {
                              e.preventDefault();
                              e.stopPropagation();
                              conceptoRef.current?.focus();
                            }
                          }}
                          className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold border cursor-pointer transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                            active
                              ? 'bg-zinc-900 text-white border-zinc-900'
                              : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                  {showNuevaCatGasto && (
                    <div className="flex items-center gap-2 pt-1">
                      <input
                        type="text"
                        value={nuevaCatGasto}
                        onChange={(e) => setNuevaCatGasto(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && nuevaCatGasto.trim()) {
                            e.preventDefault();
                            const clean = nuevaCatGasto.trim();
                            setCategoriasExtra((prev) =>
                              prev.includes(clean) ? prev : [...prev, clean]
                            );
                            setCategoriaGasto(clean);
                            setNuevaCatGasto('');
                            setShowNuevaCatGasto(false);
                            conceptoRef.current?.focus();
                          }
                        }}
                        placeholder="Escribe nueva categoría y presiona Enter..."
                        className="flex-1 px-3 py-1.5 border border-blue-300 rounded-lg text-xs"
                      />
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-6">
                    <label className="block text-[10px] font-bold text-zinc-500 mb-1">
                      Descripción / Concepto del gasto
                    </label>
                    <input
                      ref={conceptoRef}
                      type="text"
                      list="pos-conceptos-gasto"
                      value={concepto}
                      onChange={(e) => setConcepto(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          focusTopSectionFromInput();
                        } else if (e.key === 'ArrowRight' && isCaretAtEnd(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          beneficiarioRef.current?.focus();
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        }
                      }}
                      placeholder="Ej. Recibo agua, bolsa hielo, papelería..."
                      className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                    <datalist id="pos-conceptos-gasto">
                      {conceptosRecientes.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-bold text-zinc-500 mb-1">
                      Valor ($ COP)
                    </label>
                    <CurrencyInput
                      ref={montoRef}
                      value={montoNum}
                      onValueChange={(num) => setMontoNum(num)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          focusTopSectionFromInput();
                        } else if (e.key === 'ArrowLeft' && isCaretAtStart(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          conceptoRef.current?.focus();
                        } else if (e.key === 'ArrowRight' && isCaretAtEnd(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          addItemBtnRef.current?.focus();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          beneficiarioRef.current?.focus();
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleSubmit();
                        }
                      }}
                      placeholder="0"
                      className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-bold tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      ref={addItemBtnRef}
                      type="button"
                      onClick={handleAddLineItem}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowLeft') {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          focusTopSectionFromInput();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          beneficiarioRef.current?.focus();
                        }
                      }}
                      title="Agregar este concepto y seguir añadiendo otro con distinto precio"
                      className="w-full py-2.5 px-2.5 rounded-xl border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <Plus className="w-3.5 h-3.5" /> Añadir
                    </button>
                  </div>
                </div>

                <input
                  ref={beneficiarioRef}
                  type="text"
                  value={beneficiario}
                  onChange={(e) => setBeneficiario(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      e.stopPropagation();
                      conceptoRef.current?.focus();
                    } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      submitBtnRef.current?.focus();
                    }
                  }}
                  placeholder="Beneficiario / Proveedor (opcional)"
                  className="w-full px-3 py-2 border border-zinc-300 rounded-xl text-xs bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            )}

            {/* BLOQUE 2: COSTO / INSUMO (Multi-producto con precios individuales) */}
            {mode === 'SALIDA' && clasif === 'Costo / Insumo' && (
              <div className="space-y-3">
                <div className="relative">
                  <div className="relative">
                    <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-3" />
                    <input
                      ref={insumoInputRef}
                      type="text"
                      value={insumoQuery}
                      onFocus={() => setShowInsumoDrop(true)}
                      onChange={(e) => {
                        setInsumoQuery(e.target.value);
                        setSelectedInsumo(null);
                        setShowInsumoDrop(true);
                        setInsumoHighlight(0);
                      }}
                      onKeyDown={(e) => {
                        const totalOpts =
                          insumosFiltrados.length +
                          (!exactInsumoExists && insumoQuery.trim() ? 1 : 0);
                        if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          if (selectedInsumo && insumoQuery === selectedInsumo.nombre && !showInsumoDrop) {
                            cantidadRef.current?.focus();
                            cantidadRef.current?.select();
                            return;
                          }
                          setShowInsumoDrop(true);
                          if (totalOpts > 0) {
                            setInsumoHighlight((h) => (h + 1) % totalOpts);
                          }
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          if (!showInsumoDrop || insumoHighlight === 0) {
                            setShowInsumoDrop(false);
                            clasifRefs.current[1]?.focus();
                          } else if (totalOpts > 0) {
                            setInsumoHighlight((h) => (h - 1 + totalOpts) % totalOpts);
                          }
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          if (showInsumoDrop && totalOpts > 0) {
                            if (insumoHighlight < insumosFiltrados.length) {
                              handleSelectInsumo(insumosFiltrados[insumoHighlight]);
                            } else {
                              setShowInsumoDrop(false);
                              setQuickCreateOpen(true);
                            }
                          } else {
                            cantidadRef.current?.focus();
                            cantidadRef.current?.select();
                          }
                        }
                      }}
                      placeholder="Buscar insumo existente o escribir producto nuevo..."
                      className="w-full pl-9 pr-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-medium bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>

                  {showInsumoDrop && (insumosFiltrados.length > 0 || (!exactInsumoExists && insumoQuery.trim())) && (
                    <div className="absolute z-20 mt-1 w-full bg-white border border-zinc-300 rounded-xl shadow-xl max-h-52 overflow-y-auto divide-y divide-zinc-100">
                      {insumosFiltrados.map((ins, idx) => (
                        <button
                          key={ins.id}
                          type="button"
                          onClick={() => handleSelectInsumo(ins)}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between cursor-pointer ${
                            insumoHighlight === idx ? 'bg-blue-50 text-blue-900' : 'hover:bg-zinc-50'
                          }`}
                        >
                          <div>
                            <span className="font-bold">{ins.nombre}</span>
                            <span className="ml-2 text-[10px] text-zinc-500">{ins.categoria}</span>
                          </div>
                          <span className="px-2 py-0.5 rounded bg-zinc-100 text-[10px] font-semibold text-zinc-700">
                            {ins.unidad_medida || 'Und'}
                          </span>
                        </button>
                      ))}
                      {!exactInsumoExists && insumoQuery.trim() && (
                        <button
                          type="button"
                          onClick={() => {
                            setShowInsumoDrop(false);
                            setQuickCreateOpen(true);
                          }}
                          className={`w-full px-3 py-2.5 text-left text-xs font-bold flex items-center gap-2 cursor-pointer ${
                            insumoHighlight === insumosFiltrados.length
                              ? 'bg-emerald-50 text-emerald-900'
                              : 'text-emerald-700 hover:bg-emerald-50'
                          }`}
                        >
                          <Plus className="w-4 h-4" />
                          Crear insumo rápido: &ldquo;{insumoQuery.trim()}&rdquo;
                        </button>
                      )}
                    </div>
                  )}
                </div>

                {/* Mini creación rápida de insumo inline */}
                {quickCreateOpen && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                    <div className="text-[11px] font-bold text-emerald-900">
                      Crear insumo rápido en catálogo: &ldquo;{insumoQuery.trim()}&rdquo;
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <select
                        value={quickUnidad}
                        onChange={(e) => setQuickUnidad(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs font-semibold"
                      >
                        {UNIDADES_INSUMO.map((u) => (
                          <option key={u} value={u}>
                            Unidad: {u}
                          </option>
                        ))}
                      </select>
                      <select
                        value={quickCategoria}
                        onChange={(e) => setQuickCategoria(e.target.value)}
                        className="px-2.5 py-1.5 rounded-lg border border-emerald-300 bg-white text-xs font-medium"
                      >
                        {categoriasCostoDirecto.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={creatingInsumo}
                        onClick={handleCrearInsumoRapido}
                        className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold cursor-pointer"
                      >
                        {creatingInsumo ? 'Creando...' : 'Guardar y Usar'}
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end">
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold text-zinc-500 mb-1">
                      Unidad Medida
                    </label>
                    <select
                      ref={unidadRef}
                      value={unidadMedida}
                      onChange={(e) => setUnidadMedida(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowRight') {
                          e.preventDefault();
                          e.stopPropagation();
                          cantidadRef.current?.focus();
                          cantidadRef.current?.select();
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          insumoInputRef.current?.focus();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          submitBtnRef.current?.focus();
                        }
                      }}
                      className="w-full px-2.5 py-2 border border-zinc-300 rounded-xl text-xs font-semibold bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    >
                      {UNIDADES_INSUMO.map((u) => (
                        <option key={u} value={u}>
                          {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-3">
                    <label className="block text-[10px] font-bold text-zinc-500 mb-1">
                      Cantidad
                    </label>
                    <input
                      ref={cantidadRef}
                      type="text"
                      inputMode="decimal"
                      value={cantidadInsumo}
                      onChange={(e) => {
                        const val = e.target.value.replace(',', '.');
                        if (/^\d*\.?\d*$/.test(val)) {
                          setCantidadInsumo(val);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          insumoInputRef.current?.focus();
                        } else if (e.key === 'ArrowLeft' && isCaretAtStart(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          unidadRef.current?.focus();
                        } else if (e.key === 'ArrowRight' && isCaretAtEnd(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          submitBtnRef.current?.focus();
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        }
                      }}
                      placeholder="Ej: 5"
                      className="w-full px-3 py-2 border border-zinc-300 rounded-xl text-sm font-bold bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-4">
                    <label className="block text-[10px] font-bold text-zinc-500 mb-1">
                      Costo del Producto ($ COP)
                    </label>
                    <CurrencyInput
                      ref={montoRef}
                      value={montoNum}
                      onValueChange={(num) => setMontoNum(num)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          insumoInputRef.current?.focus();
                        } else if (e.key === 'ArrowLeft' && isCaretAtStart(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          cantidadRef.current?.focus();
                          cantidadRef.current?.select();
                        } else if (e.key === 'ArrowRight' && isCaretAtEnd(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          addItemBtnRef.current?.focus();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          submitBtnRef.current?.focus();
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleSubmit();
                        }
                      }}
                      placeholder="0"
                      className="w-full px-3 py-2 border border-zinc-300 rounded-xl text-sm font-bold tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <button
                      ref={addItemBtnRef}
                      type="button"
                      onClick={handleAddLineItem}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowLeft') {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        } else if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          insumoInputRef.current?.focus();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          submitBtnRef.current?.focus();
                        }
                      }}
                      title="Agregar producto y seguir ingresando otro"
                      className="w-full py-2.5 px-2 rounded-xl border border-zinc-300 bg-zinc-50 hover:bg-zinc-100 text-zinc-800 text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <Plus className="w-3.5 h-3.5" /> Otro
                    </button>
                  </div>
                </div>

                {costoUnitarioAprox > 0 && (
                  <div className="text-[11px] text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-1.5">
                    Costo unitario calculado:{' '}
                    <strong>
                      {cop(costoUnitarioAprox)} / {unidadMedida}
                    </strong>
                  </div>
                )}
              </div>
            )}

            {/* LISTA DE MÚLTIPLES PRODUCTOS / ÍTEMS AGREGADOS (Gasto Operativo o Costo / Insumo) */}
            {mode === 'SALIDA' &&
              (clasif === 'Gasto Operativo' || clasif === 'Costo / Insumo') &&
              itemsAgregados.length > 0 && (
                <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3 space-y-2">
                  <div className="flex items-center justify-between text-xs font-bold text-zinc-800">
                    <span>Productos / Conceptos en esta Salida ({itemsAgregados.length})</span>
                    <span className="tabular-nums text-zinc-950">
                      Subtotal lista: {cop(totalItemsAgregados)}
                    </span>
                  </div>
                  <div className="divide-y divide-zinc-200 max-h-36 overflow-y-auto bg-white rounded-lg border border-zinc-200">
                    {itemsAgregados.map((it, idx) => (
                      <div
                        key={`${it.concepto}-${idx}`}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-zinc-900">{it.concepto}</span>
                          <span className="ml-2 text-zinc-500">
                            {it.cantidad} {it.unidad_medida} · {cop(it.valor_unitario)} c/u
                          </span>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className="font-extrabold tabular-nums text-zinc-950">
                            {cop(it.subtotal)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setItemsAgregados((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="p-1 text-zinc-400 hover:text-red-600 cursor-pointer"
                            title="Quitar ítem"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {/* BLOQUE 3 y 4: TURNO / NÓMINA y PRÉSTAMO / ANTICIPO (Cargos y Usuarios del Sistema) */}
            {mode === 'SALIDA' &&
              (clasif === 'Turno / Nómina' || clasif === 'Préstamo / Anticipo') && (
                <div className="space-y-3">
                  {clasif === 'Préstamo / Anticipo' && (
                    <div className="space-y-2">
                      <div className="px-3 py-2 border border-amber-200 bg-amber-50 text-xs text-amber-900">
                        Se clasifica en Cuentas por Cobrar (PUC 13xx) con Recibo de Caja soporte (RC), sin afectar gastos ni utilidad.
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'CxC Empleados (Créditos y Préstamos)',
                          'CxC Socios y Administradores',
                          'CxC Clientes',
                        ].map((subCxc) => (
                          <button
                            key={subCxc}
                            type="button"
                            onClick={() => setCategoriaCxC(subCxc)}
                            className={`px-2.5 py-1.5 border text-xs font-medium cursor-pointer ${
                              categoriaCxC === subCxc
                                ? 'bg-zinc-900 text-white border-zinc-900'
                                : 'bg-white text-zinc-700 border-zinc-300 hover:bg-zinc-50'
                            }`}
                          >
                            {subCxc}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Tabs de Cargos creados en el sistema */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-bold text-zinc-600">
                      <span>Cargos del Sistema (← / → para filtrar, ↓ para elegir usuario):</span>
                      <button
                        type="button"
                        onClick={() => {
                          setShowOtroBeneficiario((v) => !v);
                          setTimeout(() => beneficiarioRef.current?.focus(), 20);
                        }}
                        className="text-blue-700 hover:underline font-semibold cursor-pointer"
                      >
                        {showOtroBeneficiario ? 'Ver usuarios del sistema' : '+ Escribir otro nombre'}
                      </button>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {cargosDisponibles.map((cargo, idx) => {
                        const active = cargoSeleccionado === cargo.id;
                        return (
                          <button
                            key={cargo.id}
                            ref={(el) => {
                              cargoBtnRefs.current[idx] = el;
                            }}
                            type="button"
                            onClick={() => {
                              setCargoSeleccionado(cargo.id);
                              setShowOtroBeneficiario(false);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'ArrowRight') {
                                e.preventDefault();
                                e.stopPropagation();
                                const next = (idx + 1) % cargosDisponibles.length;
                                setCargoSeleccionado(cargosDisponibles[next].id);
                                cargoBtnRefs.current[next]?.focus();
                              } else if (e.key === 'ArrowLeft') {
                                e.preventDefault();
                                e.stopPropagation();
                                const prev =
                                  (idx - 1 + cargosDisponibles.length) % cargosDisponibles.length;
                                setCargoSeleccionado(cargosDisponibles[prev].id);
                                cargoBtnRefs.current[prev]?.focus();
                              } else if (e.key === 'ArrowUp') {
                                e.preventDefault();
                                e.stopPropagation();
                                const cIdx = CLASIFICACIONES.findIndex((c) => c.id === clasif);
                                clasifRefs.current[Math.max(0, cIdx)]?.focus();
                              } else if (e.key === 'ArrowDown' || e.key === 'Enter') {
                                e.preventDefault();
                                e.stopPropagation();
                                if (empleadosPorCargo.length > 0 && !showOtroBeneficiario) {
                                  empCardRefs.current[0]?.focus();
                                } else {
                                  beneficiarioRef.current?.focus();
                                }
                              }
                            }}
                            className={`px-3 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                              active
                                ? 'bg-zinc-900 text-white border-zinc-900'
                                : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                            }`}
                          >
                            {cargo.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {/* Tarjetas de Usuarios / Empleados del cargo seleccionado */}
                  {!showOtroBeneficiario ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 max-h-40 overflow-y-auto p-0.5">
                      {empleadosPorCargo.length === 0 ? (
                        <div className="col-span-full py-3 text-center text-xs text-zinc-500 border border-dashed border-zinc-300 rounded-xl">
                          No hay usuarios asignados a {cargoSeleccionado}.
                        </div>
                      ) : (
                        empleadosPorCargo.map((emp, eIdx) => {
                          const selected = beneficiario === emp.nombre_cajero;
                          return (
                            <button
                              key={emp.id}
                              ref={(el) => {
                                empCardRefs.current[eIdx] = el;
                              }}
                              type="button"
                              onClick={() => {
                                setBeneficiario(emp.nombre_cajero);
                                conceptoRef.current?.focus();
                              }}
                              onKeyDown={(e) => {
                                const cols =
                                  typeof window !== 'undefined' && window.innerWidth >= 640 ? 4 : 2;
                                if (e.key === 'ArrowRight') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const next = Math.min(empleadosPorCargo.length - 1, eIdx + 1);
                                  empCardRefs.current[next]?.focus();
                                } else if (e.key === 'ArrowLeft') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  const prev = Math.max(0, eIdx - 1);
                                  empCardRefs.current[prev]?.focus();
                                } else if (e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (eIdx + cols < empleadosPorCargo.length) {
                                    empCardRefs.current[eIdx + cols]?.focus();
                                  } else {
                                    conceptoRef.current?.focus();
                                  }
                                } else if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  if (eIdx < cols) {
                                    const cIdx = Math.max(
                                      0,
                                      cargosDisponibles.findIndex((c) => c.id === cargoSeleccionado)
                                    );
                                    cargoBtnRefs.current[cIdx]?.focus();
                                  } else {
                                    empCardRefs.current[eIdx - cols]?.focus();
                                  }
                                } else if (e.key === 'Enter') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setBeneficiario(emp.nombre_cajero);
                                  conceptoRef.current?.focus();
                                }
                              }}
                              className={`p-2.5 rounded-xl border text-left cursor-pointer transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                                selected
                                  ? 'bg-blue-600 text-white border-blue-600'
                                  : 'bg-white text-zinc-800 border-zinc-300 hover:bg-zinc-100'
                              }`}
                            >
                              <div className="font-bold text-xs truncate">{emp.nombre_cajero}</div>
                              <div
                                className={`text-[10px] truncate ${
                                  selected ? 'text-blue-100' : 'text-zinc-500'
                                }`}
                              >
                                {emp.cargo_area || emp.username}
                              </div>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <input
                      ref={beneficiarioRef}
                      type="text"
                      value={beneficiario}
                      onChange={(e) => setBeneficiario(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          focusTopSectionFromInput();
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          conceptoRef.current?.focus();
                        }
                      }}
                      placeholder="Nombre completo del beneficiario / empleado"
                      className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm font-medium bg-white"
                    />
                  )}

                  {beneficiario && (
                    <div className="text-xs font-semibold text-blue-800 bg-blue-50 border border-blue-200 rounded-lg px-3 py-1.5">
                      Beneficiario seleccionado: <strong>{beneficiario}</strong>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <input
                      ref={conceptoRef}
                      type="text"
                      value={concepto}
                      onChange={(e) => setConcepto(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          if (empleadosPorCargo.length > 0 && !showOtroBeneficiario) {
                            empCardRefs.current[0]?.focus();
                          } else {
                            focusTopSectionFromInput();
                          }
                        } else if (e.key === 'ArrowRight' && isCaretAtEnd(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          submitBtnRef.current?.focus();
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          montoRef.current?.focus();
                          montoRef.current?.select();
                        }
                      }}
                      placeholder={
                        clasif === 'Turno / Nómina'
                          ? 'Descripción del pago de turno (ej. Turno sábado parrilla)'
                          : 'Descripción / motivo del préstamo o anticipo'
                      }
                      className="sm:col-span-8 px-3 py-2.5 border border-zinc-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                    <CurrencyInput
                      ref={montoRef}
                      value={montoNum}
                      onValueChange={(num) => setMontoNum(num)}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          e.stopPropagation();
                          if (empleadosPorCargo.length > 0 && !showOtroBeneficiario) {
                            empCardRefs.current[0]?.focus();
                          } else {
                            focusTopSectionFromInput();
                          }
                        } else if (e.key === 'ArrowLeft' && isCaretAtStart(e.currentTarget)) {
                          e.preventDefault();
                          e.stopPropagation();
                          conceptoRef.current?.focus();
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          e.stopPropagation();
                          submitBtnRef.current?.focus();
                        } else if (e.key === 'Enter') {
                          e.preventDefault();
                          e.stopPropagation();
                          void handleSubmit();
                        }
                      }}
                      placeholder="Monto ($ COP)"
                      className="sm:col-span-4 px-3 py-2.5 border border-zinc-300 rounded-xl text-base font-bold tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                    />
                  </div>
                </div>
              )}

            {/* ENTRADA DE EFECTIVO (F7) */}
            {mode === 'ENTRADA' && (
              <div className="space-y-2.5">
                <input
                  ref={conceptoRef}
                  autoFocus
                  type="text"
                  value={concepto}
                  onChange={(e) => setConcepto(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      e.stopPropagation();
                      montoRef.current?.focus();
                      montoRef.current?.select();
                    }
                  }}
                  placeholder="Concepto de la entrada de efectivo"
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
                <CurrencyInput
                  ref={montoRef}
                  value={montoNum}
                  onValueChange={(num) => setMontoNum(num)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowUp') {
                      e.preventDefault();
                      e.stopPropagation();
                      conceptoRef.current?.focus();
                    } else if (e.key === 'ArrowDown') {
                      e.preventDefault();
                      e.stopPropagation();
                      submitBtnRef.current?.focus();
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      void handleSubmit();
                    }
                  }}
                  placeholder="Monto ($ COP)"
                  className="w-full px-3 py-2.5 border border-zinc-300 rounded-xl text-base font-bold tabular-nums bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                />
              </div>
            )}

            <button
              ref={submitBtnRef}
              type="button"
              onClick={handleSubmit}
              onKeyDown={(e) => {
                if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (mode === 'ENTRADA') {
                    montoRef.current?.focus();
                    montoRef.current?.select();
                  } else if (clasif === 'Gasto Operativo') {
                    beneficiarioRef.current?.focus();
                  } else {
                    montoRef.current?.focus();
                    montoRef.current?.select();
                  }
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  void handleSubmit();
                }
              }}
              disabled={isDisabled}
              className="w-full py-3.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-60 text-white font-bold text-xs cursor-pointer focus:outline-none focus:ring-4 focus:ring-blue-500/60"
            >
              {isDisabled
                ? 'Registrando...'
                : mode === 'ENTRADA'
                  ? 'Registrar Entrada (Enter)'
                  : `Registrar Salida (${cop(totalSalidaActual)}) · Abrir Cajón y Generar RC (Enter)`}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
