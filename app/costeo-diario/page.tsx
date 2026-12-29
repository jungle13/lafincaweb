'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import Link from 'next/link';
import catalogoOficial from '@/lib/catalogo-oficial.json';
import { usePersistedState, readPersistedValue } from '@/lib/usePersistedState';
import { getCachedData, setCachedData } from '@/lib/dataCache';
import MonthSidebar, { MonthItem, formatMonthLabel, buildDynamicMonths } from '@/components/sheets/MonthSidebar';
import { usePeriodo } from '@/context/PeriodoContext';
import { downloadCosteoDiarioPdf, CosteoPdfSelection } from '@/lib/exportCosteoDiarioPdf';
import { getCachedCompanyDisplayName } from '@/lib/empresaConfig';
import ImportarConteosModal from '@/components/costeo-diario/ImportarConteosModal';
import VistaPreviaConteosView from '@/components/costeo-diario/VistaPreviaConteosView';
import { ConteoArchivoParsed, SeccionConteoKey } from '@/lib/conteosParser';
import { 
  UploadCloud,
  FileSpreadsheet,
  ClipboardList, 
  Plus, 
  X, 
  Search, 
  Calendar, 
  Check, 
  Eye, 
  ArrowLeft,
  Trash2,
  Pencil,
  Download,
  TableProperties,
  Clock,
  ArrowRight,
  User,
  Calculator,
  Scale,
  Layers,
  History,
  Package,
  RotateCcw,
  CheckCircle2,
  Sparkles,
  Columns2,
  Info,
  Loader2,
  Eraser,
  RefreshCw,
  ChevronDown,
  Settings
} from 'lucide-react';
import { formatSpanishWeekday } from '@/lib/costeoPosKeyboardEngine';
import CosteoVoiceAssistantBar from '@/components/costeo-diario/CosteoVoiceAssistantBar';
import {
  applyOptimisticBatchInsert,
  applyOptimisticDeleteRegistro,
  applyOptimisticUpdateRegistro,
  reconcileOptimisticBatch,
} from '@/lib/costeoOptimisticEngine';
import {
  COSTEO_VOICE_TAB_META,
  type CosteoVoiceTabKey,
  type ResolvedVoiceCorrection,
  type ResolvedVoiceItem,
  type VoiceCatalogCandidate,
  type VoiceRecentEntry,
} from '@/lib/costeoVoiceEngine';

interface InsumoRegistro {
  id: string;
  hora: string;
  usuario: string;
  tipo: 'BODEGA_A_COCINA' | 'INVENTARIO_INICIAL_COCINA' | 'DEVOLUCION_COCINA' | 'COCINA_CIERRE' | 'CONSUMO' | 'MERMA' | 'BODEGA_APERTURA' | 'BODEGA_CIERRE';
  presentacion?: 'Entero' | 'Porcion';
  origen: string;
  destino: string;
  cantidad: number;
  unidad: string;
  modoIngreso?: 'MANUAL' | 'CALCULADO_PESO' | 'CALCULADO_UNIDAD';
  detalleCalculo?: string;
  costoUnitario: number;
  total: number;
  observaciones?: string;
}

interface InsumoItem {
  id: string;
  name: string;
  qty: number;
  unit: string;
  unitPrice: number;
  total: number;
  isInitialInventory?: boolean;
  equivNote?: string;
  sourceInvoice?: {
    numeroFactura: string;
    fecha: string;
    proveedor: string;
    costoUnitario: number;
    unidad: string;
  } | null;
  registros?: InsumoRegistro[];
}

interface CategoryGroup {
  id: string;
  name: string;
  items: InsumoItem[];
  subtotal?: number;
  itemsCount?: number;
}

interface CosteoSheet {
  id: string;
  month: string;
  dateStr: string; // YYYY-MM-DD
  title: string;
  posSales: number;
  devoluciones?: number;
  preciosVigentes?: Record<string, {
    unitPrice: number;
    sourceInvoice?: {
      numeroFactura: string;
      fecha: string;
      proveedor: string;
      costoUnitario: number;
      unidad: string;
    } | null;
  }>;
  categories: CategoryGroup[];
}


interface AllowedUnitOption {
  value: string;
  label: string;
  baseUnit: string;
  toBaseFactor: (catalogItem?: any) => number;
}

function normalizeStrHelper(s: string): string {
  return (s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

function isChorizoOrHuevo(name: string): boolean {
  const n = normalizeStrHelper(name);
  return (
    n.includes('chorizo') ||
    n.includes('choripollo') ||
    n.includes('rellena') ||
    n.includes('morcilla') ||
    n.includes('huevo')
  );
}

function isProteinItem(name: string, category: string): boolean {
  const n = normalizeStrHelper(name);
  const c = normalizeStrHelper(category);
  return (
    c.includes('carne') ||
    c.includes('pollo') ||
    c.includes('cerdo') ||
    c.includes('res') ||
    c.includes('pescado') ||
    c.includes('marisco') ||
    c.includes('embutido') ||
    n.includes('lomo') ||
    n.includes('punta de anca') ||
    n.includes('churrasco') ||
    n.includes('tocino') ||
    n.includes('chicharron') ||
    n.includes('costilla') ||
    n.includes('baby') ||
    n.includes('trucha') ||
    n.includes('salmon') ||
    n.includes('camaron') ||
    n.includes('marisco') ||
    n.includes('pechuga') ||
    n.includes('pernil') ||
    n.includes('alas') ||
    n.includes('san luis') ||
    n.includes('chorizo') ||
    n.includes('choripollo') ||
    n.includes('rellena')
  );
}

function isPortionableMeat(catalogItem?: any, name: string = '', category: string = ''): boolean {
  const n = normalizeStrHelper(name || catalogItem?.nombre || catalogItem?.insumo || '');
  if (n.includes('tamal') && !n.includes('hoja') && !n.includes('masa')) return false;
  if (n.includes('huevo')) return false;
  if (n.includes('pernil')) return false;

  const tipo = catalogItem?.tipo_medida || '';
  if (tipo === 'UNIDADES') {
    if (!n.includes('chorizo') && !n.includes('morcilla') && !n.includes('rellena')) return false;
  }

  if (catalogItem?.es_carne && (tipo === 'KGS_Y_UNIDADES' || tipo === 'KGS')) return true;
  if (catalogItem?.es_carne && Number(catalogItem?.peso_estandar_porcion_kg) > 0 && tipo !== 'UNIDADES') return true;

  const c = normalizeStrHelper(category || catalogItem?.categoria || '');
  if (c.includes('res') || c.includes('cerdo') || c.includes('pollo') || c.includes('pescado') || c.includes('marisco')) {
    if (n.includes('tamal')) return false;
    return true;
  }
  return false;
}

// Gramaje estándar del catálogo de carnes (peso estándar por porción en Kg)
function getPortionWeightKg(name: string): number {
  const match = name.match(/(\d+)\s*g/i);
  if (match) return parseFloat(match[1]) / 1000;
  const lower = name.toLowerCase();
  if (lower.includes('costilla')) return 0.400; // 400g
  if (lower.includes('punta de anca') || lower.includes('churrasco') || lower.includes('bife')) return 0.350; // 350g
  if (lower.includes('basa') || lower.includes('filete') || lower.includes('pechuga') || lower.includes('pollo')) return 0.300; // 300g
  if (lower.includes('sobrebarriga')) return 0.380; // 380g
  if (lower.includes('molida')) return 0.250; // 250g
  if (lower.includes('tocino') || lower.includes('chicharron')) return 0.200; // 200g
  return 0.350; // 350g estándar
}

function getAllowedUnitsForInsumo(item?: {
  nombre?: string;
  insumo?: string;
  categoria?: string;
  unidad_medida?: string;
  tipo_medida?: string;
  es_carne?: boolean;
  peso_estandar_porcion_kg?: number;
  peso_porc_gramos?: number;
}): AllowedUnitOption[] {
  const n = (item?.nombre || item?.insumo || '').toLowerCase();
  const c = (item?.categoria || '').toLowerCase();
  const u = (item?.unidad_medida || '').toLowerCase();
  const tipo = item?.tipo_medida || '';

  // 1. Huevos
  if (n.includes('huevo')) {
    return [
      { value: 'Und', label: 'Unidades (Und)', baseUnit: 'Und', toBaseFactor: () => 1 },
      { value: 'Panal', label: 'Panales (30 Und)', baseUnit: 'Und', toBaseFactor: () => 30 }
    ];
  }

  // 2. Bebidas (cervezas, gaseosas, jugos, aguas, licores)
  if (c.includes('bebida') || c.includes('licor') || n.includes('cerveza') || n.includes('gaseosa') || n.includes('gatorade') || n.includes('red bull') || n.includes('jugo') || (n.includes('agua') && !n.includes('aguacate'))) {
    return [
      { value: 'Und', label: 'Unidades (Und / Latas / Botellas)', baseUnit: 'Und', toBaseFactor: () => 1 },
      { value: 'Caja', label: 'Cajas / Pacas', baseUnit: 'Und', toBaseFactor: () => 1 },
      { value: 'Paquete', label: 'Paquetes / Sixpack', baseUnit: 'Und', toBaseFactor: () => 1 },
      { value: 'Litro', label: 'Litros (Lt)', baseUnit: 'Litro', toBaseFactor: () => 1 },
      { value: 'Botella', label: 'Botellas', baseUnit: 'Und', toBaseFactor: () => 1 }
    ];
  }

  // 3. Insumos basados en Unidades (Tamales, Perniles, Arepas, Aguacates, etc.)
  if ((n.includes('tamal') && !n.includes('hoja') && !n.includes('masa')) || n.includes('pernil') || ((tipo === 'UNIDADES' || u === 'und') && !isPortionableMeat(item, n, c))) {
    return [
      { value: 'Und', label: 'Unidades (Und)', baseUnit: 'Und', toBaseFactor: () => 1 },
      { value: 'Paquete', label: 'Paquetes', baseUnit: 'Und', toBaseFactor: () => 1 }
    ];
  }

  // 3. Leche (por Bolsa) o Líquidos (aceite, vinagre, jugos)
  if (n.includes('leche') && !n.includes('crema') && !n.includes('coco')) {
    return [
      { value: 'Bolsa', label: 'Bolsas', baseUnit: 'Bolsa', toBaseFactor: () => 1 },
      { value: 'Litro', label: 'Litros (Lt)', baseUnit: 'Bolsa', toBaseFactor: () => 1 },
    ];
  }
  if (n.includes('aceite') || n.includes('jugo') || n.includes('líquid') || u === 'litro' || u === 'lt' || u.includes('bidon')) {
    return [
      { value: 'Litro', label: 'Litros (Lt)', baseUnit: 'Litro', toBaseFactor: () => 1 },
      { value: 'Bolsa', label: 'Bolsas (1 Lt)', baseUnit: 'Litro', toBaseFactor: () => 1 },
      { value: 'Mililitro', label: 'Mililitros (ml)', baseUnit: 'Litro', toBaseFactor: () => 0.001 }
    ];
  }

  // 4. Desechables y Empaques (o tipo PAQUETES)
  if (tipo === 'PAQUETES' || c.includes('desechable') || c.includes('empaque') || n.includes('vaso') || n.includes('servilleta') || n.includes('cubierto') || n.includes('contenedor')) {
    return [
      { value: 'Paquete', label: 'Paquetes', baseUnit: 'Paquete', toBaseFactor: () => 1 },
      { value: 'Und', label: 'Unidades (Und)', baseUnit: 'Und', toBaseFactor: () => 1 }
    ];
  }

  // 5. Carnes y Proteínas porcionables
  if (isPortionableMeat(item, n, c)) {
    const stdWeight = item?.peso_estandar_porcion_kg || (item?.peso_porc_gramos ? item.peso_porc_gramos / 1000 : getPortionWeightKg(n)) || 0.25;
    const opts: AllowedUnitOption[] = [];
    if (isChorizoOrHuevo(n) || tipo === 'UNIDADES') {
      opts.push({ value: 'Und', label: 'Unidades (Und)', baseUnit: 'Und', toBaseFactor: () => 1 });
    }
    opts.push(
      { value: 'Porciones', label: `Porciones (${Math.round(stdWeight * 1000)}g c/u)`, baseUnit: 'Kg', toBaseFactor: () => stdWeight },
      { value: 'Kg', label: 'Kilogramos (Kg)', baseUnit: 'Kg', toBaseFactor: () => 1 },
      { value: 'Libras', label: 'Libras (500g)', baseUnit: 'Kg', toBaseFactor: () => 0.5 },
      { value: 'Gramos', label: 'Gramos (g)', baseUnit: 'Kg', toBaseFactor: () => 0.001 }
    );
    return opts;
  }

  // 6. Granos y Abarrotes
  if (c.includes('grano') || c.includes('abarrote') || n.includes('arroz') || n.includes('frijol') || n.includes('lenteja') || n.includes('azucar') || n.includes('sal')) {
    return [
      { value: 'Kg', label: 'Kilogramos (Kg)', baseUnit: 'Kg', toBaseFactor: () => 1 },
      { value: 'Libras', label: 'Libras (500g)', baseUnit: 'Kg', toBaseFactor: () => 0.5 },
      { value: 'Gramos', label: 'Gramos (g)', baseUnit: 'Kg', toBaseFactor: () => 0.001 },
      { value: 'Paquete', label: 'Paquetes', baseUnit: 'Kg', toBaseFactor: () => 1 }
    ];
  }

  // 7. Por defecto (Verduras e insumos generales)
  return [
    { value: 'Kg', label: 'Kilogramos (Kg)', baseUnit: 'Kg', toBaseFactor: () => 1 },
    { value: 'Libras', label: 'Libras (500g)', baseUnit: 'Kg', toBaseFactor: () => 0.5 },
    { value: 'Gramos', label: 'Gramos (g)', baseUnit: 'Kg', toBaseFactor: () => 0.001 },
    { value: 'Und', label: 'Unidades (Und)', baseUnit: 'Und', toBaseFactor: () => 1 },
    { value: 'Bolsa', label: 'Bolsa / Atado', baseUnit: 'Kg', toBaseFactor: () => 1 }
  ];
}

// Generador de título formal concatenando fecha
function formatDateToTitle(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const dateObj = new Date(year, month - 1, day);
  
  const dias = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
  const meses = [
    'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
    'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
  ];

  const diaSemana = dias[dateObj.getDay()];
  const mesNombre = meses[dateObj.getMonth()];

  return `${diaSemana}, ${day} de ${mesNombre} de ${year} - Hoja de Costeo Diario`;
}

// Lista inicial vacía: se carga 100% desde Supabase
const INITIAL_SHEETS: CosteoSheet[] = [];

// Evaluador aritmético inteligente para campo de cantidad
function evaluateQtyFormula(formula: string): { value: number; isValid: boolean; preview?: string } {
  if (!formula || !formula.trim()) return { value: 0, isValid: false };
  try {
    const sanitized = formula.trim().replace(/,/g, '.').replace(/x/gi, '*');
    if (!/^[\d\s\+\-\*/\(\)\.]+$/.test(sanitized)) {
      return { value: 0, isValid: false };
    }
    // Si termina en operador mientras se escribe
    if (/[\+\-\*/]$/.test(sanitized.trim())) {
      const sub = sanitized.trim().slice(0, -1);
      const val = Function(`'use strict'; return (${sub})`)();
      if (typeof val === 'number' && !isNaN(val) && isFinite(val)) {
        return { value: Number(val.toFixed(2)), isValid: true, preview: '... sumando' };
      }
      return { value: 0, isValid: false };
    }
    const val = Function(`'use strict'; return (${sanitized})`)();
    if (typeof val === 'number' && !isNaN(val) && isFinite(val) && val > 0) {
      const rounded = Number(val.toFixed(2));
      const hasOp = /[+\-*/]/.test(sanitized);
      return {
        value: rounded,
        isValid: true,
        preview: hasOp ? `= ${rounded}` : undefined
      };
    }
  } catch {}
  return { value: 0, isValid: false };
}

// Catálogo maestro base con parámetros oficiales de porcionado y costos sincronizado con Supabase
const DEFAULT_CATALOG_ITEMS: any[] = catalogoOficial;

interface ParsedConteoItem {
  id: string;
  originalLine: string;
  itemName: string;
  category: string;
  rawQty: number;
  rawQtyStr: string;
  presentation: 'Porcion' | 'Entero';
  inputUnit: string;
  baseUnit: string;
  weightKg: number;
  unitPrice: number;
  estimatedTotal: number;
  stdPortionWeight: number;
  isMatched: boolean;
  catalogItemId?: string;
  catalogItem?: any;
}

function mapCategoryToGroupId(catName: string): string {
  const c = normalizeStrHelper(catName);
  if (c.includes('carne') || c.includes('pollo') || c.includes('cerdo') || c.includes('pescado') || c.includes('res') || c.includes('marisco')) return 'carnes';
  if (c.includes('bebida') || c.includes('licor') || c.includes('cerveza') || c.includes('gaseosa')) return 'bebidas';
  if (c.includes('verdura') || c.includes('hortaliza') || c.includes('fruta')) return 'verduras';
  if (c.includes('grano') || c.includes('abarrote') || c.includes('lacteo') || c.includes('huevo')) return 'granos';
  if (c.includes('aseo') || c.includes('limpieza')) return 'aseo';
  if (c.includes('desechable') || c.includes('empaque')) return 'desechables';
  return 'carnes';
}

function getUnitsForItem(
  name: string,
  category: string,
  stdPortionWeight: number,
  catalogItem?: any
): { value: string; label: string }[] {
  const n = normalizeStrHelper(name || catalogItem?.nombre || '');
  const u = normalizeStrHelper(catalogItem?.unidad_medida || '');
  const tipo = catalogItem?.tipo_medida || '';

  // 1. Huevos
  if (n.includes('huevo')) {
    return [
      { value: 'Und', label: 'Unidades (Und)' },
      { value: 'Panal', label: 'Panal (30 Und)' }
    ];
  }

  // 2. Tamales y artículos contados puramente por Unidad
  if (n.includes('tamal') || ((tipo === 'UNIDADES' || u === 'und') && !isPortionableMeat(catalogItem, name, category))) {
    return [
      { value: 'Und', label: 'Unidades (Und)' },
      { value: 'Paquete', label: 'Paquetes' }
    ];
  }

  // 3. Desechables y Paquetes
  const c = normalizeStrHelper(category || catalogItem?.categoria || '');
  if (tipo === 'PAQUETES' || u.includes('paq') || c.includes('desechable') || c.includes('empaque')) {
    return [
      { value: 'Paquete', label: 'Paquetes' },
      { value: 'Und', label: 'Unidades (Und)' }
    ];
  }

  // 4. Carnes y Proteínas porcionables
  if (isPortionableMeat(catalogItem, name, category)) {
    const stdW = catalogItem?.peso_estandar_porcion_kg || stdPortionWeight || 0.25;
    const porcLabel = `Porciones (${Math.round(stdW * 1000)}g)`;

    if (isChorizoOrHuevo(name) || tipo === 'UNIDADES') {
      return [
        { value: 'Und', label: 'Unidades (Und)' },
        { value: 'Porciones', label: porcLabel },
        { value: 'Kg', label: 'Kilogramos (Kg)' },
        { value: 'Libras', label: 'Libras (Lb)' },
        { value: 'Gramos', label: 'Gramos (g)' }
      ];
    }

    return [
      { value: 'Porciones', label: porcLabel },
      { value: 'Kg', label: 'Kilogramos (Kg)' },
      { value: 'Libras', label: 'Libras (Lb)' },
      { value: 'Gramos', label: 'Gramos (g)' }
    ];
  }

  // 5. Líquidos
  if (n.includes('leche') || n.includes('aceite') || n.includes('jugo') || n.includes('vinagre') || u.includes('litro')) {
    return [
      { value: 'Lts', label: 'Litros (Lts)' },
      { value: 'Und', label: 'Unidades (Und)' },
      { value: 'Kg', label: 'Kilogramos (Kg)' },
      { value: 'Mililitros', label: 'Mililitros (ml)' }
    ];
  }

  // 6. Por defecto (Verduras y Granos)
  return [
    { value: 'Kg', label: 'Kilogramos (Kg)' },
    { value: 'Libras', label: 'Libras (Lb)' },
    { value: 'Gramos', label: 'Gramos (g)' },
    { value: 'Und', label: 'Unidades (Und)' }
  ];
}

function computeConteoItemEquivAndTotal(
  rawQty: number,
  unit: string,
  itemName: string,
  category: string,
  stdPortionWeight: number,
  unitPrice: number,
  catalogItem?: any
): {
  weightKg: number;
  baseUnit: string;
  presentation: 'Porcion' | 'Entero';
  estimatedTotal: number;
} {
  const normName = normalizeStrHelper(itemName || catalogItem?.nombre || '');
  const tipo = catalogItem?.tipo_medida || '';
  const u = normalizeStrHelper(catalogItem?.unidad_medida || '');

  // 1. Huevos (cálculo por unidad o panales de 30)
  if (normName.includes('huevo')) {
    const effectiveUnds = unit === 'Panal' ? rawQty * 30 : rawQty;
    return {
      weightKg: effectiveUnds,
      baseUnit: 'Und',
      presentation: 'Entero',
      estimatedTotal: Math.round(effectiveUnds * unitPrice)
    };
  }

  // 2. Insumos contados puramente por Unidad (Tamal, Arepas, Aguacates, Bebidas, etc.)
  if (normName.includes('tamal') || ((tipo === 'UNIDADES' || u === 'und') && !isPortionableMeat(catalogItem, itemName, category))) {
    return {
      weightKg: rawQty,
      baseUnit: 'Und',
      presentation: 'Entero',
      estimatedTotal: Math.round(rawQty * unitPrice)
    };
  }

  // 3. Desechables y Paquetes
  if (unit === 'Paquete' || tipo === 'PAQUETES' || u.includes('paq')) {
    if (unit === 'Und') {
      return {
        weightKg: rawQty,
        baseUnit: 'Und',
        presentation: 'Entero',
        estimatedTotal: Math.round(rawQty * unitPrice)
      };
    }
    return {
      weightKg: rawQty,
      baseUnit: 'Paq',
      presentation: 'Entero',
      estimatedTotal: Math.round(rawQty * unitPrice)
    };
  }

  // 4. Carnes y Proteínas porcionables
  if (isPortionableMeat(catalogItem, itemName, category)) {
    const stdW = catalogItem?.peso_estandar_porcion_kg || stdPortionWeight || 0.25;

    if (unit === 'Porciones') {
      const weightKg = Number((rawQty * stdW).toFixed(2));
      return {
        weightKg,
        baseUnit: 'Kg',
        presentation: 'Porcion',
        estimatedTotal: Math.round(weightKg * unitPrice)
      };
    }

    if (unit === 'Kg') {
      return {
        weightKg: Number(rawQty.toFixed(2)),
        baseUnit: 'Kg',
        presentation: 'Entero',
        estimatedTotal: Math.round(rawQty * unitPrice)
      };
    }

    if (unit === 'Libras') {
      const weightKg = Number((rawQty * 0.5).toFixed(2));
      return {
        weightKg,
        baseUnit: 'Kg',
        presentation: 'Entero',
        estimatedTotal: Math.round(weightKg * unitPrice)
      };
    }

    if (unit === 'Gramos') {
      const weightKg = Number((rawQty / 1000).toFixed(3));
      return {
        weightKg,
        baseUnit: 'Kg',
        presentation: 'Entero',
        estimatedTotal: Math.round(weightKg * unitPrice)
      };
    }

    if (unit === 'Und') {
      if (unitPrice < 5000 || tipo === 'UNIDADES') {
        return {
          weightKg: rawQty,
          baseUnit: 'Und',
          presentation: 'Entero',
          estimatedTotal: Math.round(rawQty * unitPrice)
        };
      }
      const weightKg = Number((rawQty * stdW).toFixed(2));
      return {
        weightKg,
        baseUnit: 'Kg',
        presentation: 'Entero',
        estimatedTotal: Math.round(weightKg * unitPrice)
      };
    }
  }

  // 5. Líquidos
  if (unit === 'Lts' || normName.includes('leche') || normName.includes('aceite')) {
    if (unit === 'Mililitros') {
      const volLts = Number((rawQty / 1000).toFixed(2));
      return {
        weightKg: volLts,
        baseUnit: 'Lts',
        presentation: 'Entero',
        estimatedTotal: Math.round(volLts * unitPrice)
      };
    }
    return {
      weightKg: Number(rawQty.toFixed(2)),
      baseUnit: 'Lts',
      presentation: 'Entero',
      estimatedTotal: Math.round(rawQty * unitPrice)
    };
  }

  // 6. Insumos generales (Verduras, Granos)
  if (unit === 'Gramos') {
    const weightKg = Number((rawQty / 1000).toFixed(3));
    return {
      weightKg,
      baseUnit: 'Kg',
      presentation: 'Entero',
      estimatedTotal: Math.round(weightKg * unitPrice)
    };
  }

  if (unit === 'Libras') {
    const weightKg = Number((rawQty * 0.5).toFixed(2));
    return {
      weightKg,
      baseUnit: 'Kg',
      presentation: 'Entero',
      estimatedTotal: Math.round(weightKg * unitPrice)
    };
  }

  if (unit === 'Und') {
    return {
      weightKg: rawQty,
      baseUnit: 'Und',
      presentation: 'Entero',
      estimatedTotal: Math.round(rawQty * unitPrice)
    };
  }

  // Por defecto Kg
  return {
    weightKg: Number(rawQty.toFixed(2)),
    baseUnit: 'Kg',
    presentation: 'Entero',
    estimatedTotal: Math.round(rawQty * unitPrice)
  };
}


const STOP_WORDS_SET = new Set(['de', 'la', 'el', 'los', 'las', 'en', 'con', 'y', 'a', 'un', 'una', 'unos', 'unas', 'por', 'para', 'del', 'al', 'o', 'sin', '1', '2', '3', 'x']);

function stemSpanishWord(word: string): string {
  let w = normalizeStrHelper(word);
  if (w.length <= 3) return w;
  if (w.endsWith('ces')) return w.slice(0, -3) + 'z';
  if (w.endsWith('es')) return w.slice(0, -2);
  if (w.endsWith('s')) return w.slice(0, -1);
  return w;
}

// Genera una lista inicial representativa de TODAS las categorías del sistema cuando no hay texto escrito
function getBalancedEmptyQueryList(items: any[]): any[] {
  const catPriority = [
    'GRANOS Y ABARROTES',
    'VERDURAS',
    'HUEVOS Y LACTEOS',
    'DESECHABLES',
    'BEBIDAS',
    'CARNE DE RES',
    'CARNE DE CERDO',
    'CARNE POLLO',
    'PESCADOS Y MARISCOS'
  ];
  const result: any[] = [];
  const pickedKeys = new Set<string>();

  catPriority.forEach(cat => {
    const matching = items.filter(it => {
      const c = normalizeStrHelper(it.categoria || '');
      const nc = normalizeStrHelper(cat);
      return c.includes(nc) || nc.includes(c);
    });
    // Escoger hasta 2 items representativos de cada categoría
    matching.slice(0, 2).forEach(it => {
      const key = it.id || it.codigo || it.nombre || it.insumo;
      if (!pickedKeys.has(key)) {
        pickedKeys.add(key);
        result.push(it);
      }
    });
  });

  // Completar hasta 20 items para ofrecer variedad inmediata
  items.forEach(it => {
    const key = it.id || it.codigo || it.nombre || it.insumo;
    if (!pickedKeys.has(key) && result.length < 20) {
      pickedKeys.add(key);
      result.push(it);
    }
  });

  return result;
}

// Buscador universal e inteligente que busca similitud en TODOS los insumos de cualquier categoría
function searchCatalogComprehensive(query: string, items: any[], activeCategoryFilter: string = 'TODOS'): any[] {
  const clean = normalizeStrHelper(query);

  let baseItems = items;
  if (activeCategoryFilter && activeCategoryFilter !== 'TODOS') {
    const filterNorm = normalizeStrHelper(activeCategoryFilter);
    baseItems = items.filter(it => {
      const c = normalizeStrHelper(it.categoria || '');
      return c.includes(filterNorm) || filterNorm.includes(c);
    });
  }

  if (!clean) {
    return getBalancedEmptyQueryList(baseItems);
  }

  const queryWords = clean.split(/\s+/).filter(w => !STOP_WORDS_SET.has(w) && w.length > 0);
  const stemmedQueryWords = queryWords.map(stemSpanishWord);

  const scored = baseItems.map(item => {
    const rawName = item.nombre || item.insumo || '';
    const normName = normalizeStrHelper(rawName);
    const catName = normalizeStrHelper(item.categoria || '');
    const nameWords = normName.split(/\s+/).filter(w => !STOP_WORDS_SET.has(w) && w.length > 0);
    const stemmedNameWords = nameWords.map(stemSpanishWord);

    let score = 0;

    const cleanSpace = clean.replace(/-/g, ' ');
    const normNameSpaced = normName.replace(/-/g, ' ');

    // 1. Coincidencia exacta de nombre
    if (normName === clean || normNameSpaced === cleanSpace) {
      score = 1.0;
    }
    // 2. Comienza exactamente con el texto buscado
    else if (normName.startsWith(clean) || normNameSpaced.startsWith(cleanSpace)) {
      score = 0.95;
    }
    // 3. Subcadena directa dentro del nombre
    else if (normName.includes(clean) || normNameSpaced.includes(cleanSpace)) {
      score = 0.90;
    }
    // 4. Búsqueda por categoría directa (ej: "verduras", "desechables", "bebidas", "granos")
    else if (catName.includes(clean) || clean.includes(catName)) {
      score = 0.82;
    }
    // 5. Coincidencia de tokens y raíces de palabras (ej: plurales "huevos" -> "huevo", "papas" -> "papa", "vasos 9 oz")
    else if (queryWords.length > 0) {
      let matchedStems = 0;
      stemmedQueryWords.forEach(sq => {
        const matches = stemmedNameWords.some(sn => {
          if (sn === sq) return true;
          if (sn.length >= 4 && sq.length >= 4 && (sn.includes(sq) || sq.includes(sn))) return true;
          return false;
        });
        if (matches) matchedStems++;
      });

      if (matchedStems === stemmedQueryWords.length) {
        score = 0.85;
      } else if (matchedStems > 0) {
        score = 0.50 + (0.30 * (matchedStems / stemmedQueryWords.length));
      }
    }

    // 6. Fuzzy typos para faltas de ortografía (ej: "zanahora" -> "zanahoria", "churasco" -> "churrasco")
    if (score === 0 && clean.length >= 4) {
      for (const nw of nameWords) {
        if (nw.length >= 4 && Math.abs(nw.length - clean.length) <= 2) {
          const bg = (s: string) => {
            const set = new Set<string>();
            for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
            return set;
          };
          const bg1 = bg(clean);
          const bg2 = bg(nw);
          let inter = 0;
          bg1.forEach(b => { if (bg2.has(b)) inter++; });
          const dice = (2 * inter) / (bg1.size + bg2.size || 1);
          if (dice >= 0.70) {
            score = Math.max(score, dice * 0.85);
          }
        }
      }
    }

    return { item, score };
  });

  return scored
    .filter(x => x.score >= 0.50)
    .sort((a, b) => b.score - a.score)
    .map(x => x.item);
}

// Algoritmo de similitud difusa avanzada (soporta abreviaturas, typos como 'zanahora', tokens como 'vasos 9 oz')
function calculateStringSimilarity(str1: string, str2: string): number {
  const s1 = normalizeStrHelper(str1);
  const s2 = normalizeStrHelper(str2);

  if (!s1 || !s2) return 0.0;
  if (s1 === s2) return 1.0;

  // 1. Inclusión de subcadena directa (solo si ambas tienen longitud representativa >= 4)
  if (Math.min(s1.length, s2.length) >= 4 && (s1.includes(s2) || s2.includes(s1))) {
    const minL = Math.min(s1.length, s2.length);
    const maxL = Math.max(s1.length, s2.length);
    return 0.85 + (0.15 * (minL / maxL));
  }

  // 2. Token Matching (filtrando stop words y palabras de 1-2 letras)
  const words1 = s1.split(/\s+/).filter(w => w.length >= 3 && !STOP_WORDS_SET.has(w)).map(w => w.replace(/es$/, '').replace(/s$/, ''));
  const words2 = s2.split(/\s+/).filter(w => w.length >= 3 && !STOP_WORDS_SET.has(w)).map(w => w.replace(/es$/, '').replace(/s$/, ''));

  if (words1.length === 0 || words2.length === 0) return 0.0;

  let matchedWords = 0;
  for (const w1 of words1) {
    if (words2.some(w2 => w2 === w1 || (w1.length >= 4 && w2.startsWith(w1)) || (w2.length >= 4 && w1.startsWith(w2)))) {
      matchedWords++;
    }
  }

  const overlap = matchedWords / words1.length;
  const coverage = matchedWords / words2.length;
  const tokenScore = overlap * 0.7 + coverage * 0.3;

  // 3. Similitud Bigrama (Dice coefficient) solo si ambas tienen al menos 4 caracteres
  if (s1.length >= 4 && s2.length >= 4) {
    const bg = (s: string) => {
      const set = new Set<string>();
      for (let i = 0; i < s.length - 1; i++) set.add(s.slice(i, i + 2));
      return set;
    };
    const bg1 = bg(s1);
    const bg2 = bg(s2);
    let intersection = 0;
    bg1.forEach(b => {
      if (bg2.has(b)) intersection++;
    });
    const diceScore = (2 * intersection) / (bg1.size + bg2.size || 1);
    return Math.max(tokenScore, diceScore * 0.8);
  }

  return tokenScore;
}

// Estilo y color distintivo de categoría para los badges
function getCategoryBadgeStyle(cat?: string): string {
  const c = (cat || '').toUpperCase();
  if (c.includes('VERDURA')) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (c.includes('GRANO') || c.includes('ABARROTE')) return 'bg-amber-50 text-amber-800 border-amber-200';
  if (c.includes('DESECHABLE')) return 'bg-indigo-50 text-indigo-700 border-indigo-200';
  if (c.includes('BEBIDA')) return 'bg-cyan-50 text-cyan-800 border-cyan-200';
  if (c.includes('HUEVO') || c.includes('LACTEO')) return 'bg-yellow-50 text-yellow-800 border-yellow-200';
  if (c.includes('PESCADO') || c.includes('MARISCO')) return 'bg-blue-50 text-blue-700 border-blue-200';
  if (c.includes('POLLO')) return 'bg-orange-50 text-orange-700 border-orange-200';
  if (c.includes('CERDO')) return 'bg-pink-50 text-pink-700 border-pink-200';
  return 'bg-rose-50 text-rose-700 border-rose-200';
}

// Inferencia inteligente de categoría para cualquier insumo nuevo (evita que todo se clasifique erróneamente como carne)
function inferCategoryFromName(name: string): { category: string; isMeat: boolean; defaultUnit: string } {
  const n = normalizeStrHelper(name);

  // Desechables y Empaques (vasos, tapas, servilletas, bolsas, contenedores)
  if (
    n.includes('vaso') ||
    n.includes('tapa') ||
    n.includes('pitillo') ||
    n.includes('porta comida') ||
    n.includes('contenedor') ||
    n.includes('servilleta') ||
    n.includes('bolsa') ||
    n.includes('cubierto') ||
    n.includes('rollo') ||
    n.includes('vinipel') ||
    n.includes('aluminio') ||
    n.includes('guante') ||
    n.includes('desechable') ||
    n.includes('empaque')
  ) {
    return { category: 'Desechables y Empaques', isMeat: false, defaultUnit: 'Paquete' };
  }

  // Granos y Abarrotes (arroz, aceite, frijol, lenteja, azúcar, sal)
  if (
    n.includes('arroz') ||
    n.includes('frijol') ||
    n.includes('lenteja') ||
    n.includes('garbanzo') ||
    n.includes('blanquillo') ||
    n.includes('aceite') ||
    n.includes('azucar') ||
    n.includes('sal') ||
    n.includes('panela') ||
    n.includes('harina') ||
    n.includes('cafe') ||
    n.includes('chocolate') ||
    n.includes('vinagre') ||
    n.includes('salsa') ||
    n.includes('mayonesa') ||
    n.includes('mostaza') ||
    n.includes('pasta') ||
    n.includes('grano') ||
    n.includes('abarrote')
  ) {
    return { category: 'Granos y Abarrotes', isMeat: false, defaultUnit: 'Kg' };
  }

  // Verduras y Frutas (zanahoria, cebolla, tomate, papa, plátano)
  if (
    n.includes('zanahor') ||
    n.includes('cebolla') ||
    n.includes('tomate') ||
    n.includes('papa') ||
    n.includes('platano') ||
    n.includes('yuca') ||
    n.includes('aguacate') ||
    n.includes('limon') ||
    n.includes('cilantro') ||
    n.includes('apio') ||
    n.includes('ajo') ||
    n.includes('pimenton') ||
    n.includes('lechuga') ||
    n.includes('repollo') ||
    n.includes('arveja') ||
    n.includes('habichuela') ||
    n.includes('mazorca') ||
    n.includes('champiñon') ||
    n.includes('verdura') ||
    n.includes('fruta')
  ) {
    return { category: 'Verduras e Insumos', isMeat: false, defaultUnit: 'Kg' };
  }

  // Huevos y Lácteos
  if (n.includes('huevo')) {
    return { category: 'Huevos y Lácteos', isMeat: false, defaultUnit: 'Und' };
  }
  if (n.includes('leche') || n.includes('queso') || n.includes('crema') || n.includes('mantequilla') || n.includes('yogurt')) {
    return { category: 'Huevos y Lácteos', isMeat: false, defaultUnit: 'Lts' };
  }

  // Bebidas
  if (
    n.includes('gaseosa') || n.includes('cerv') || n.includes('cerveza') || n.includes('poker') || n.includes('club colombia') ||
    n.includes('aguila') || n.includes('costeñ') || n.includes('corona') || n.includes('stella') || n.includes('heineken') ||
    n.includes('jugo') || n.includes('gatorade') || n.includes('red bull') || n.includes('vive 100') || n.includes('speed') ||
    n.includes('monster') || n.includes('postobon') || n.includes('coca') || (n.includes('hit') && !n.includes('tahiti')) || n.includes('pony') ||
    n.includes('malta') || n.includes('licor') || n.includes('aguardiente') || n.includes('ron') || n.includes('whisky') ||
    n.includes('tequila') || n.includes('vodka') || n.includes('vino') || n.includes('soda') || n.includes('bretaña') ||
    (n.includes('agua') && !n.includes('aguacate') && !n.includes('aguapanela') && !n.includes('aguamadre')) ||
    n.includes('bebida')
  ) {
    return { category: 'Bebidas', isMeat: false, defaultUnit: 'Und' };
  }

  // Carnes y Proteínas
  if (isProteinItem(name, '')) {
    return { category: 'Carnes y Proteínas', isMeat: true, defaultUnit: isChorizoOrHuevo(name) ? 'Und' : 'Porciones' };
  }

  // Por defecto (Verduras e Insumos)
  return { category: 'Verduras e Insumos', isMeat: false, defaultUnit: 'Kg' };
}

function findBestCatalogMatch(query: string, catalogList: any[]): { item: any | null; score: number } {
  const normQuery = normalizeStrHelper(query);
  if (!normQuery) return { item: null, score: 0 };

  const q = normQuery;

  // 1. Reglas directas prioritarias de alta precisión para cocina y restaurante
  // Pescados y Mariscos
  if (q.includes('camaron')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('camaron'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('tilapia')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('tilapia'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('trucha')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('trucha'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('salmon')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('salmon'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('marisco')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('marisco'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('bagre')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('bagre'));
    if (it) return { item: it, score: 1.0 };
  }

  // Bebidas de alta rotación (Cervezas, Gaseosas, Jugos, Aguas)
  if (q.includes('poker')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('poker'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('club colombia') || (q.includes('club') && q.includes('dorada'))) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('club colombia'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('aguila') || q.includes('águila')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('aguila'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('corona') || q.includes('coronita')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('corona'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('costeñita') || q.includes('costenita')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('costeñita') || normalizeStrHelper(c.nombre || c.insumo).includes('costenita'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('stella')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('stella'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('gatorade')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('gatorade'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('coca') && !q.includes('cocad')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('coca-cola') || normalizeStrHelper(c.nombre || c.insumo).includes('coca cola'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('postobon') || q.includes('postobón') || q.includes('colombiana') || q.includes('manzana')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('postobon') || normalizeStrHelper(c.nombre || c.insumo).includes('postobón'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('hit')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('hit'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('bretaña') || q.includes('bretana') || q.includes('soda')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('bretaña') || normalizeStrHelper(c.nombre || c.insumo).includes('bretana') || normalizeStrHelper(c.nombre || c.insumo).includes('soda'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('cristal') || (q.includes('agua') && !q.includes('aguacate'))) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('cristal') || normalizeStrHelper(c.nombre || c.insumo).includes('brisa') || normalizeStrHelper(c.nombre || c.insumo).includes('agua'));
    if (it) return { item: it, score: 1.0 };
  }

  // Embutidos
  if (q.includes('chorizo pollo') || q.includes('choripollo')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('chorizo') && n.includes('pollo');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('chorizo grande') || q.includes('choricerdo')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return (n.includes('chorizo') && n.includes('grande')) || n.includes('choricerdo');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('chorizo paisa') || (q.includes('chorizo') && !q.includes('pollo') && !q.includes('grande') && !q.includes('coctel'))) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('chorizo paisa'));
    if (it) return { item: it, score: 0.95 };
  }
  if (q.includes('coctelero') || (q.includes('chorizo') && q.includes('coctel'))) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('coctelero'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('rellena') || q.includes('morcilla')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('rellena') || n.includes('morcilla');
    });
    if (it) return { item: it, score: 1.0 };
  }

  // Carnes Res / Cerdo / Pollo
  if (q.includes('lomo cerdo') || (q.includes('lomo') && q.includes('cerdo'))) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('lomo') && n.includes('cerdo');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('ahumada') || (q.includes('costilla') && q.includes('ahumada'))) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('ahumada'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('san luis')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('san luis'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('churrasco') || q.includes('caracho')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('churrasco') || n.includes('caracho');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('baby') || q.includes('viche')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('baby') || n.includes('viche');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('punta de anca') || q.includes('punta anca')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('punta de anca'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('sobrebarriga')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('sobrebarriga'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('lengua')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('lengua'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('filete pollo') || q.includes('filete pechuga') || q.includes('pechuga')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('filete') && (n.includes('pollo') || n.includes('pechuga'));
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('pollo') && !q.includes('chorizo') && !q.includes('repollo')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return (n.includes('pollo') || n.includes('presas')) && !n.includes('repollo');
    });
    if (it) return { item: it, score: 0.9 };
  }
  if (q.includes('chicharron') || q.includes('tocino')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('chicharron') || n.includes('tocino');
    });
    if (it) return { item: it, score: 1.0 };
  }

  // Huevos, Papas, Tamales, Granos, Abarrotes
  if (q.includes('huevo')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('huevo'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('francesa')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('francesa'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('tamal') || q === 'tama' || q.startsWith('tama ')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('tamal'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('leche') && !q.includes('mazamorra') && !q.includes('dulce')) {
    if (q.includes('crema')) {
      const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('crema de leche'));
      if (it) return { item: it, score: 1.0 };
    }
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('leche') && (n.includes('entera') || n.includes('institucional')) && !n.includes('crema');
    }) || catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('leche') && !n.includes('crema') && !n.includes('mazamorra') && !n.includes('dulce');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('mazamorra') || q.includes('peto')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('mazamorra') || n.includes('peto');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('arroz')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('arroz'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('repollo')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('repollo'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('yuca')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('yuca'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('platano') && q.includes('maduro')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('platano') && n.includes('maduro');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('platano') && (q.includes('verde') || !q.includes('maduro'))) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('platano') && n.includes('verde');
    });
    if (it) return { item: it, score: 0.95 };
  }
  if (q.includes('chonto')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('chonto'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('cabezona')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('cabezona'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('larga') || q.includes('junca')) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('cebolla larga') || n.includes('junca');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('limon')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('limon'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('zanahor')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('zanahor'));
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('pimenton')) {
    const it = catalogList.find(c => normalizeStrHelper(c.nombre || c.insumo).includes('pimenton'));
    if (it) return { item: it, score: 1.0 };
  }

  // Desechables comunes con tamaños
  if (q.includes('vaso') && (q.includes('9') || q.includes('9oz'))) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('vaso') && n.includes('9');
    });
    if (it) return { item: it, score: 1.0 };
  }
  if (q.includes('vaso') && (q.includes('12') || q.includes('12oz'))) {
    const it = catalogList.find(c => {
      const n = normalizeStrHelper(c.nombre || c.insumo);
      return n.includes('vaso') && n.includes('12');
    });
    if (it) return { item: it, score: 1.0 };
  }

  // 2. Coincidencia difusa general con catálogo
  let bestItem: any = null;
  let bestScore = 0;

  for (const c of catalogList) {
    const cName = normalizeStrHelper(c.nombre || c.insumo || '');

    // Coincidencia exacta
    if (normQuery === cName) {
      return { item: c, score: 1.0 };
    }

    const score = calculateStringSimilarity(normQuery, cName);
    if (score > bestScore) {
      bestScore = score;
      bestItem = c;
    }
  }

  if (bestScore >= 0.60) {
    return { item: bestItem, score: bestScore };
  }

  // Sin coincidencia confiable en catálogo oficial
  return { item: null, score: 0 };
}

function parseBulkConteosText(
  rawText: string,
  catalogList: any[],
  preciosVigentes?: CosteoSheet['preciosVigentes']
): ParsedConteoItem[] {
  const lines = rawText.split('\n');
  const results: ParsedConteoItem[] = [];

  for (let idx = 0; idx < lines.length; idx++) {
    const originalLine = lines[idx].trim();
    if (!originalLine) continue;

    const normLine = normalizeStrHelper(originalLine);
    if (
      (normLine.includes('inventario') && normLine.includes('siguiente')) ||
      normLine.startsWith('buenas') ||
      normLine.startsWith('reporte') ||
      normLine.startsWith('control') ||
      normLine.startsWith('lista')
    ) {
      continue;
    }

    // 1. Extraer unidad explícita
    let explicitUnit: string | null = null;

    if (/\b(kls|kl|kg|kilos|kilo)\b/i.test(originalLine)) {
      explicitUnit = 'Kg';
    } else if (/\b(unds|und|unidades|unidad)\b/i.test(originalLine)) {
      explicitUnit = 'Und';
    } else if (/\b(porc|porciones|porcion)\b/i.test(originalLine)) {
      explicitUnit = 'Porciones';
    } else if (/\b(lts|lt|litros|litro)\b/i.test(originalLine)) {
      explicitUnit = 'Lts';
    } else if (/\b(gr|gramos|g)\b/i.test(originalLine)) {
      explicitUnit = 'Gramos';
    } else if (/\b(lbs|lb|libras|libra)\b/i.test(originalLine)) {
      explicitUnit = 'Libras';
    } else if (/\b(atados|atado|ato)\b/i.test(originalLine)) {
      explicitUnit = 'Atado';
    } else if (/\b(bultos|bulto)\b/i.test(originalLine)) {
      explicitUnit = 'Bulto';
    } else if (/\b(bolsas|bolsa)\b/i.test(originalLine)) {
      explicitUnit = 'Bolsa';
    } else if (/\b(paquetes|paquete|paq)\b/i.test(originalLine)) {
      explicitUnit = 'Paq';
    } else if (/\b(panal|panales)\b/i.test(originalLine)) {
      explicitUnit = 'Panal';
    }

    // 2. Limpiar línea para extraer números (reconociendo comas y puntos decimales)
    const clean = originalLine
      .replace(/[)\]\s]+$/, '')
      .replace(/\b(kls|kl|kg|kilos|kilo|unds|und|unidades|unidad|porc|porciones|porcion|lts|lt|litros|litro|gr|gramos|lbs|lb|libras|libra|atados|atado|ato|bultos|bulto|bolsas|bolsa|paquetes|paquete|paq|panal|panales)\.?\b/gi, '')
      .replace(/[)\]\s]+$/, '')
      .trim();

    let qty = 0;
    let rawQtyStr = '';
    let itemPart = clean;

    // Soportar comas y puntos como separadores decimales: ej: 32,5 o 32.5 o fórmulas como 16,9 + 15,6
    const matchEquals = clean.match(/=\s*(\d+(?:[.,]\d+)?)\s*$/);
    if (matchEquals) {
      qty = parseFloat(matchEquals[1].replace(',', '.'));
      rawQtyStr = matchEquals[1].trim();
      itemPart = clean.slice(0, matchEquals.index).replace(/[\d+.,\s]+$/, '').replace(/[-:(]\s*$/, '').trim();
    } else {
      const matchEndFormula = clean.match(/(\d+(?:[.,]\d+)?(?:\s*[\+]\s*\d+(?:[.,]\d+)?)*)\s*[\.]?$/);
      if (matchEndFormula) {
        rawQtyStr = matchEndFormula[1].trim();
        itemPart = clean.slice(0, matchEndFormula.index).trim();
        itemPart = itemPart.replace(/[-:(]\s*$/, '').trim();

        const parts = rawQtyStr
          .split('+')
          .map(p => parseFloat(p.trim().replace(',', '.')))
          .filter(n => !isNaN(n));
        qty = parts.reduce((a, b) => a + b, 0);
      } else {
        const matchAnyNum = clean.match(/(\d+(?:[.,]\d+)?)/);
        if (matchAnyNum) {
          qty = parseFloat(matchAnyNum[1].replace(',', '.'));
          rawQtyStr = String(qty);
          itemPart = clean.replace(matchAnyNum[0], '').replace(/[-:(]\s*$/, '').trim();
        }
      }
    }

    itemPart = itemPart.replace(/[()\[\]]\s*$/, '').trim();

    // 4. Coincidencia difusa con catálogo general (carnes, verduras, granos, desechables, etc.)
    const { item: matchedItem, score: matchScore } = findBestCatalogMatch(itemPart, catalogList);
    const isMatched = !!matchedItem && matchScore >= 0.55;

    // Si coincide con catálogo, adopta sus propiedades oficiales.
    // Si NO coincide, infiere inteligentemente su categoría real según su nombre (ej: "arroz" -> Granos, "vaso" -> Desechables, "zanahoria" -> Verduras):
    const inferred = inferCategoryFromName(itemPart);
    const finalName = isMatched ? (matchedItem.nombre || matchedItem.insumo) : itemPart;
    const finalCategory = isMatched ? (matchedItem.categoria || inferred.category) : inferred.category;
    const portionable = isPortionableMeat(matchedItem, finalName, finalCategory);
    const isChorizoHuevos = isChorizoOrHuevo(finalName);

    const stdWeight = isMatched
      ? Number(matchedItem?.peso_estandar_porcion_kg || (portionable ? getPortionWeightKg(finalName) : 0))
      : (portionable ? getPortionWeightKg(finalName) : 0);

    // PRECIO UNITARIO REAL DESDE BASE DE DATOS (con prioridad cronológica de factura vigente a la fecha de la hoja)
    const historicalPrice = matchedItem?.id ? Number(preciosVigentes?.[matchedItem.id]?.unitPrice || 0) : 0;
    const unitPrice = historicalPrice > 0
      ? historicalPrice
      : isMatched && Number(matchedItem?.costo_unitario_kg) > 0
        ? Number(matchedItem.costo_unitario_kg)
        : (portionable ? 25000 : 3500);

    // Sugerencia lógica de unidad inicial si no vino explícita
    let finalUnit = explicitUnit || '';
    if (!finalUnit) {
      if (normalizeStrHelper(finalName).includes('huevo')) {
        finalUnit = 'Und';
      } else if (normalizeStrHelper(finalName).includes('tamal') || (!portionable && matchedItem?.tipo_medida === 'UNIDADES')) {
        finalUnit = 'Und';
      } else if (portionable) {
        if (isChorizoHuevos) {
          finalUnit = 'Und';
        } else {
          finalUnit = 'Porciones';
        }
      } else if (normalizeStrHelper(finalName).includes('leche') || normalizeStrHelper(finalName).includes('aceite')) {
        finalUnit = 'Lts';
      } else if (matchedItem?.tipo_medida === 'PAQUETES' || normalizeStrHelper(matchedItem?.unidad_medida || '').includes('paq')) {
        finalUnit = 'Paquete';
      } else if (matchedItem?.unidad_medida && matchedItem.unidad_medida.length <= 10) {
        finalUnit = matchedItem.unidad_medida;
      } else {
        finalUnit = inferred.defaultUnit || 'Kg';
      }
    }
    if (!finalUnit) {
      finalUnit = inferred.defaultUnit || 'Kg';
    }

    const calc = computeConteoItemEquivAndTotal(
      qty,
      finalUnit,
      finalName,
      finalCategory,
      stdWeight,
      unitPrice,
      matchedItem
    );

    results.push({
      id: `p-item-${idx}-${Date.now()}`,
      originalLine,
      itemName: finalName,
      category: finalCategory,
      rawQty: qty,
      rawQtyStr: rawQtyStr || String(qty),
      presentation: calc.presentation,
      inputUnit: finalUnit,
      baseUnit: calc.baseUnit,
      weightKg: calc.weightKg,
      unitPrice,
      estimatedTotal: calc.estimatedTotal,
      stdPortionWeight: stdWeight,
      isMatched: !!matchedItem,
      catalogItemId: matchedItem?.id || undefined,
      catalogItem: matchedItem || undefined
    });
  }

  return results;
}

export default function CosteoDiarioPage() {
  const cachedSheets = getCachedData<CosteoSheet[]>('costeo_diario_sheets_v1');
  const [sheets, setSheets] = useState<CosteoSheet[]>(() => cachedSheets || []);
  const [openTabs, setOpenTabs] = usePersistedState<string[]>('costeo_open_tabs', []);
  const [activeTabId, setActiveTabId] = usePersistedState<string | null>('costeo_active_tab_id', null);
  const [selectedMonth, setSelectedMonth] = usePersistedState<string>('costeo_selected_month', '2026-11');

  // Meses disponibles calculados dinámicamente según las hojas cargadas
  const { periodos, isPeriodoCerrado } = usePeriodo();
  const isCerrado = isPeriodoCerrado(selectedMonth);
  const months: MonthItem[] = useMemo(() => {
    const extra = (periodos || []).map(p => p.codigo);
    return buildDynamicMonths(sheets, selectedMonth, extra);
  }, [sheets, selectedMonth, periodos]);
  const [searchQuery, setSearchQuery] = usePersistedState<string>('costeo_search_query', '');
  
  // Modal State (+ Nueva Hoja de Costeo)
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [newDate, setNewDate] = useState(() => {
    const today = new Date();
    return today.toISOString().split('T')[0];
  });
  const [importCocinaCierre, setImportCocinaCierre] = useState(true);
  const [importBodegaCierre, setImportBodegaCierre] = useState(true);
  const [prevCierreStatus, setPrevCierreStatus] = useState<{
    prevDate: string;
    hasCocinaCierre: boolean;
    cocinaCount: number;
    hasBodegaCierre: boolean;
    bodegaCount: number;
    loading: boolean;
  }>({
    prevDate: '',
    hasCocinaCierre: false,
    cocinaCount: 0,
    hasBodegaCierre: false,
    bodegaCount: 0,
    loading: false
  });

  // Detección condicional de cierres del día anterior para el modal de nueva hoja
  useEffect(() => {
    if (!isModalOpen || !newDate) return;

    let isMounted = true;
    const [y, m, d] = newDate.split('-').map(Number);
    const prevDt = new Date(Date.UTC(y, m - 1, d));
    prevDt.setUTCDate(prevDt.getUTCDate() - 1);
    const prevDateStr = prevDt.toISOString().split('T')[0];

    // Chequeo preliminar inmediato en el estado sheets en memoria
    const prevSheet = sheets.find(s => s.dateStr === prevDateStr);
    let initialCocinaCount = 0;
    let initialBodegaCount = 0;
    if (prevSheet) {
      prevSheet.categories.forEach(cat => {
        cat.items.forEach(it => {
          if (it.registros?.some(r => r.tipo === 'COCINA_CIERRE' && Number(r.cantidad) > 0)) {
            initialCocinaCount++;
          }
          if (it.registros?.some(r => r.tipo === 'BODEGA_CIERRE' && Number(r.cantidad) > 0)) {
            initialBodegaCount++;
          }
        });
      });
    }

    setPrevCierreStatus({
      prevDate: prevDateStr,
      hasCocinaCierre: initialCocinaCount > 0,
      cocinaCount: initialCocinaCount,
      hasBodegaCierre: initialBodegaCount > 0,
      bodegaCount: initialBodegaCount,
      loading: true
    });
    setImportCocinaCierre(initialCocinaCount > 0);
    setImportBodegaCierre(initialBodegaCount > 0);

    // Consulta en vivo al backend para validar con base de datos
    fetch(`/api/costeo-diario?checkPrevCierresFor=${newDate}`)
      .then(res => res.json())
      .then(data => {
        if (!isMounted) return;
        const hasCocina = Boolean(data.hasCocinaCierre);
        const hasBodega = Boolean(data.hasBodegaCierre);
        setPrevCierreStatus({
          prevDate: data.prevDate || prevDateStr,
          hasCocinaCierre: hasCocina,
          cocinaCount: data.cocinaCierreCount || 0,
          hasBodegaCierre: hasBodega,
          bodegaCount: data.bodegaCierreCount || 0,
          loading: false
        });
        setImportCocinaCierre(hasCocina);
        setImportBodegaCierre(hasBodega);
      })
      .catch(err => {
        if (!isMounted) return;
        console.error('Error al verificar cierres anteriores:', err);
        setPrevCierreStatus(prev => ({ ...prev, loading: false }));
      });

    return () => {
      isMounted = false;
    };
  }, [isModalOpen, newDate, sheets]);

  // Modal para Limpiar y Resetear Hoja
  const [isClearModalOpen, setIsClearModalOpen] = useState(false);
  const [isResettingSheet, setIsResettingSheet] = useState(false);
  const [clearSheetsSelection, setClearSheetsSelection] = useState<{
    apertura: boolean;
    movimientos: boolean;
    devoluciones: boolean;
    cierre: boolean;
    bodegaApertura: boolean;
    bodegaCierre: boolean;
  }>({
    apertura: true,
    movimientos: true,
    devoluciones: true,
    cierre: true,
    bodegaApertura: true,
    bodegaCierre: true,
  });

  // Modal de Configuración de Exportación a PDF
  const [isExportPdfModalOpen, setIsExportPdfModalOpen] = useState(false);
  const [exportPdfSelection, setExportPdfSelection] = useState<CosteoPdfSelection>({
    apertura: false,
    movimientos: true,
    incluirAperturaEnMovimientos: true,
    devoluciones: false,
    cierre: true,
    consumos: true,
    mermas: true,
    bodegaCierre: true,
  });

  // Estado para colapsar/expandir categorías individualmente
  const [collapsedCategories, setCollapsedCategories] = useState<Record<string, boolean>>({});

  const toggleCategoryCollapse = (catId: string) => {
    setCollapsedCategories(prev => ({
      ...prev,
      [catId]: !prev[catId]
    }));
  };

  const collapseAllCategories = () => {
    if (!activeSheet) return;
    const all: Record<string, boolean> = {};
    activeSheet.categories.forEach(c => { all[c.id] = true; });
    setCollapsedCategories(all);
  };

  const expandAllCategories = () => {
    setCollapsedCategories({});
  };

  // Modos operativos y switches de inclusión
  const [productosVentaList, setProductosVentaList] = useState<any[]>([]);
  const [consumoResponsable, setConsumoResponsable] = useState<string>('');
  const [activeOperationalView, setActiveOperationalView] = usePersistedState<
    'TRASLADOS' | 'COCINA_APERTURA' | 'DEVOLUCIONES' | 'COCINA_CIERRE' | 'CONSUMOS' | 'MERMAS' | 'BODEGA'
  >('costeo_operational_view', 'TRASLADOS');

  useEffect(() => {
    if ((activeOperationalView as string) === 'BODEGA_APERTURA' || (activeOperationalView as string) === 'BODEGA_CIERRE') {
      setActiveOperationalView('BODEGA');
    }
  }, [activeOperationalView, setActiveOperationalView]);
  const [incluirCocinaApertura, setIncluirCocinaApertura] = usePersistedState<boolean>('costeo_incluir_apertura', true);
  const [incluirDevoluciones, setIncluirDevoluciones] = usePersistedState<boolean>('costeo_incluir_devoluciones', false);
  const [openInvoiceTooltipId, setOpenInvoiceTooltipId] = useState<string | null>(null);

  useEffect(() => {
    if (!openInvoiceTooltipId) return;
    const close = () => setOpenInvoiceTooltipId(null);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [openInvoiceTooltipId]);


  // Catálogo inteligente y buscador en tiempo real
  const [catalogItems, setCatalogItems] = useState<any[]>(DEFAULT_CATALOG_ITEMS);
  const [selectedCatalogItem, setSelectedCatalogItem] = useState<any | null>(null);
  const [availableUnits, setAvailableUnits] = useState<AllowedUnitOption[]>(getAllowedUnitsForInsumo());
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [searchCategoryFilter, setSearchCategoryFilter] = usePersistedState<string>('costeo_search_cat_filter', 'TODOS');
  const addQtyInputRef = useRef<HTMLInputElement>(null);
  const generalSearchInputRef = useRef<HTMLInputElement>(null);
  const [generalAddSuccessMsg, setGeneralAddSuccessMsg] = useState<string>('');
  const [isAddingGeneralInsumo, setIsAddingGeneralInsumo] = useState(false);
  const [isUtilidadesOpen, setIsUtilidadesOpen] = useState(false);
  const utilidadesMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (utilidadesMenuRef.current && !utilidadesMenuRef.current.contains(event.target as Node)) {
        setIsUtilidadesOpen(false);
      }
    }
    if (isUtilidadesOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isUtilidadesOpen]);

  // Estado del Slide-over para Añadir Conteos Masivos por Texto
  const [isConteosDrawerOpen, setIsConteosDrawerOpen] = useState(false);
  const [conteosTargetView, setConteosTargetView] = useState<
    'COCINA_APERTURA' | 'TRASLADOS' | 'DEVOLUCIONES' | 'COCINA_CIERRE' | 'MERMAS' | 'BODEGA' | 'BODEGA_APERTURA' | 'BODEGA_CIERRE'
  >('COCINA_CIERRE');
  const [conteosActionMode, setConteosActionMode] = useState<'SUMAR' | 'REEMPLAZAR'>('SUMAR');
  const [conteosRawText, setConteosRawText] = useState('');
  const [parsedConteosList, setParsedConteosList] = useState<ParsedConteoItem[]>([]);
  const [conteosSuccessToast, setConteosSuccessToast] = useState('');
  // Estado del Importador TXT y Modo Vista Previa
  const [isImportTxtModalOpen, setIsImportTxtModalOpen] = useState(false);
  const [previewConteosData, setPreviewConteosData] = useState<ConteoArchivoParsed | null>(null);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [isSavingPreview, setIsSavingPreview] = useState(false);

  // Atender enlaces profundos desde notificaciones operativas (?section=...)
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const rawSec = params.get('section')?.toUpperCase();
      const normalizedSec = (rawSec === 'BODEGA_APERTURA' || rawSec === 'BODEGA_CIERRE') ? 'BODEGA' : rawSec;
      if (
        normalizedSec &&
        ['TRASLADOS', 'COCINA_APERTURA', 'DEVOLUCIONES', 'COCINA_CIERRE', 'CONSUMOS', 'MERMAS', 'BODEGA'].includes(normalizedSec)
      ) {
        setActiveOperationalView(normalizedSec as any);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [isLoadingSheets, setIsLoadingSheets] = useState(() => !getCachedData<CosteoSheet[]>('costeo_diario_sheets_v1'));
  const [isCreatingSheet, setIsCreatingSheet] = useState(false);

  // Cargar hojas reales desde Supabase (/api/costeo-diario)
  useEffect(() => {
    fetch('/api/productos-venta')
      .then(r => r.json())
      .then(d => {
        if (d?.data && Array.isArray(d.data)) setProductosVentaList(d.data);
      })
      .catch(() => {});

    fetch('/api/costeo-diario')
      .then(r => r.json())
      .then(data => {
        if (data?.sheets && Array.isArray(data.sheets) && data.sheets.length > 0) {
          setSheets(data.sheets);
          setCachedData('costeo_diario_sheets_v1', data.sheets);
          const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
          const fechaParam = params?.get('fecha');

          if (fechaParam) {
            const paramSheet = data.sheets.find((s: any) => s.dateStr === fechaParam);
            if (paramSheet) {
              const targetMonth = paramSheet.month || paramSheet.dateStr.slice(0, 7);
              setSelectedMonth(targetMonth);
              setOpenTabs(prev => (prev.includes(paramSheet.id) ? prev : [...prev, paramSheet.id]));
              setActiveTabId(paramSheet.id);
              return;
            }
          }

          // Restaurar pestañas de sesión si siguen existiendo en BD
          const savedTabs = readPersistedValue<string[]>('costeo_open_tabs', [])
            .filter(id => data.sheets.some((s: any) => s.id === id));
          const savedActive = readPersistedValue<string | null>('costeo_active_tab_id', null);

          if (savedTabs.length > 0 || (savedActive && data.sheets.some((s: any) => s.id === savedActive))) {
            const validActive = (savedActive && data.sheets.some((s: any) => s.id === savedActive))
              ? savedActive
              : savedTabs[0];
            if (savedTabs.length === 0 && validActive) {
              setOpenTabs([validActive]);
            } else if (savedTabs.length > 0) {
              setOpenTabs(savedTabs);
            }
            setActiveTabId(validActive);
            const activeS = data.sheets.find((s: any) => s.id === validActive);
            if (activeS) {
              const savedMonth = readPersistedValue<string | null>('costeo_selected_month', null);
              if (!savedMonth) {
                setSelectedMonth(activeS.month || activeS.dateStr.slice(0, 7));
              }
            }
            return;
          }

          // Inicialización por defecto (primera vez en la sesión)
          const targetSheet = data.sheets[0];
          const targetMonth = targetSheet.month || targetSheet.dateStr.slice(0, 7);
          setSelectedMonth(targetMonth);
          setOpenTabs([targetSheet.id]);
          setActiveTabId(targetSheet.id);
        }
      })
      .catch(err => console.error('Error fetching costeo sheets:', err))
      .finally(() => setIsLoadingSheets(false));
  }, []);

  const [isRefreshingCatalog, setIsRefreshingCatalog] = useState(false);

  const refreshCatalog = async (reParseText?: string) => {
    try {
      setIsRefreshingCatalog(true);
      const res = await fetch(`/api/catalogo?t=${Date.now()}`, { cache: 'no-store' });
      const data = await res.json();
      if (data?.data && Array.isArray(data.data) && data.data.length > 0) {
        setCatalogItems(data.data);
        if (typeof reParseText === 'string' && reParseText.trim()) {
          const parsed = parseBulkConteosText(reParseText, data.data, activeSheet?.preciosVigentes);
          setParsedConteosList(parsed);
        }
      }
    } catch (err) {
      console.error('Error al sincronizar catálogo maestro:', err);
    } finally {
      setIsRefreshingCatalog(false);
    }
  };

  useEffect(() => {
    let lastCatalogFetchAt = Date.now();
    refreshCatalog();

    // 1. Recargar automáticamente cuando la ventana/pestaña vuelve a recibir foco o visibilidad (cooldown 60s)
    const handleFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - lastCatalogFetchAt < 60_000) return;
        lastCatalogFetchAt = now;
        refreshCatalog();
      }
    };
    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);

    // 2. Escuchar cambios de catálogo provenientes de otras pestañas o ventanas
    const handleStorage = (e: StorageEvent) => {
      if (e.key === 'catalogo_insumos_updated') {
        refreshCatalog();
      }
    };
    window.addEventListener('storage', handleStorage);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel('catalogo_sync_channel');
        channel.onmessage = (msg) => {
          if (msg.data === 'reload') {
            refreshCatalog();
          }
        };
      }
    } catch (e) {}

    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
      window.removeEventListener('storage', handleStorage);
      if (channel) channel.close();
    };
  }, []);

  // In-line Row Adding
  const [addingCategory, setAddingCategory] = useState<string | null>(null);
  const [newInsumoName, setNewInsumoName] = useState('');
  const [newInsumoQtyFormula, setNewInsumoQtyFormula] = useState('');
  const [newInsumoUnit, setNewInsumoUnit] = useState('Kg');
  const [newInsumoPrice, setNewInsumoPrice] = useState<number | ''>(2500);

  // Lateral Insumo Manager Drawer State (Despliegue rápido con teclado)
  const [activeDrawerInsumo, setActiveDrawerInsumo] = useState<{
    categoryId: string;
    categoryName: string;
    item: InsumoItem;
  } | null>(null);

  // Ref para auto-enfoque en el input de cantidad
  const qtyInputRef = useRef<HTMLInputElement>(null);

  // Formulario minimalista estilo GitHub
  const [drawerPresentacion, setDrawerPresentacion] = useState<'Entero' | 'Porcion'>('Entero');
  const [drawerQtyFormula, setDrawerQtyFormula] = useState('');
  const [drawerCustomWeight, setDrawerCustomWeight] = useState('');
  const [drawerUnitPrice, setDrawerUnitPrice] = useState<string>('');
  const [drawerObs, setDrawerObs] = useState('');
  const [drawerSuccessMsg, setDrawerSuccessMsg] = useState('');
  const [editingRegId, setEditingRegId] = useState<string | null>(null);

  // Abrir panel lateral de insumo enfocado al teclado
  const handleOpenInsumoManager = (categoryId: string, categoryName: string, item: InsumoItem) => {
    let itemWithRegistros = { ...item };
    if (!itemWithRegistros.registros || itemWithRegistros.registros.length === 0) {
      itemWithRegistros.registros = [
        {
          id: `reg-${item.id}-init`,
          hora: '08:00 AM',
          usuario: item.isInitialInventory ? 'Administradora' : 'Bodeguero (Carlos M.)',
          tipo: item.isInitialInventory ? 'INVENTARIO_INICIAL_COCINA' : 'BODEGA_A_COCINA',
          presentacion: 'Entero',
          origen: 'Bodega General',
          destino: 'Cocina Principal',
          cantidad: item.qty,
          unidad: item.unit,
          costoUnitario: item.unitPrice,
          total: item.total,
          observaciones: 'Registro inicial consolidado'
        }
      ];
    }

    const defaultPres = (item.name.toLowerCase().includes('porci') || categoryId === 'carnes') ? 'Porcion' : 'Entero';
    setDrawerPresentacion(defaultPres);
    setDrawerQtyFormula('');
    setDrawerCustomWeight('');
    setDrawerUnitPrice(item.unitPrice.toString());
    setDrawerObs('');
    setDrawerSuccessMsg('');
    setEditingRegId(null);

    setActiveDrawerInsumo({
      categoryId,
      categoryName,
      item: itemWithRegistros
    });

    // Enfoque inmediato al input de cantidad
    setTimeout(() => {
      qtyInputRef.current?.focus();
      qtyInputRef.current?.select();
    }, 100);
  };

  // Iniciar edición de un registro existente con autollenado de campos
  const handleStartEditRegistro = (reg: InsumoRegistro) => {
    setEditingRegId(reg.id);
    const pres = reg.presentacion || 'Entero';
    setDrawerPresentacion(pres);

    if (pres === 'Porcion') {
      const stdW = getPortionWeightKg(activeDrawerInsumo?.item.name || '');
      const matchPortions = reg.detalleCalculo?.match(/(\d+(\.\d+)?)\s*porciones/i);
      const portions = matchPortions ? matchPortions[1] : (stdW > 0 ? (reg.cantidad / stdW).toFixed(0) : reg.cantidad.toString());
      setDrawerQtyFormula(portions);
      setDrawerCustomWeight(reg.cantidad.toString());
    } else {
      const matchFormula = reg.detalleCalculo?.match(/Fórmula:\s*([^=]+)=/i);
      setDrawerQtyFormula(matchFormula ? matchFormula[1].trim() : reg.cantidad.toString());
      setDrawerCustomWeight('');
    }

    setDrawerUnitPrice(reg.costoUnitario.toString());
    setDrawerObs(reg.observaciones || '');
    setDrawerSuccessMsg('');

    setTimeout(() => {
      qtyInputRef.current?.focus();
      qtyInputRef.current?.select();
    }, 50);
  };

  // Cancelar modo edición
  const handleCancelEdit = () => {
    setEditingRegId(null);
    setDrawerQtyFormula('');
    setDrawerCustomWeight('');
    setDrawerObs('');
    if (activeDrawerInsumo) {
      setDrawerUnitPrice(activeDrawerInsumo.item.unitPrice.toString());
    }
    setTimeout(() => {
      qtyInputRef.current?.focus();
    }, 50);
  };

  // Refrescar únicamente la hoja de la fecha modificada (?fecha=YYYY-MM-DD) sin descargar las 37 hojas
  const refreshSingleSheet = async (dateStr: string) => {
    try {
      const r = await fetch(`/api/costeo-diario?fecha=${encodeURIComponent(dateStr)}&t=${Date.now()}`, { cache: 'no-store' });
      const d = await r.json();
      if (d?.sheets && Array.isArray(d.sheets) && d.sheets.length > 0) {
        const updatedSheet = d.sheets[0];
        setSheets(prev => {
          const exists = prev.some(s => s.id === updatedSheet.id || s.dateStr === updatedSheet.dateStr);
          const next = exists
            ? prev.map(s => (s.id === updatedSheet.id || s.dateStr === updatedSheet.dateStr ? updatedSheet : s))
            : [updatedSheet, ...prev];
          setCachedData('costeo_diario_sheets_v1', next);
          return next;
        });
      }
    } catch (err) {
      console.error('Error refrescando hoja individual:', err);
    }
  };

  // Agregar nuevo registro, guardar cambios de edición, o actualizar solo el precio unitario
  const handleAddInsumoRegistro = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDrawerInsumo || !activeSheet) return;

    const operationalType: 'BODEGA_A_COCINA' | 'INVENTARIO_INICIAL_COCINA' | 'DEVOLUCION_COCINA' | 'COCINA_CIERRE' | 'BODEGA_APERTURA' | 'BODEGA_CIERRE' | 'CONSUMO' | 'MERMA' = 
      activeOperationalView === 'COCINA_APERTURA' ? 'INVENTARIO_INICIAL_COCINA' :
      activeOperationalView === 'DEVOLUCIONES' ? 'DEVOLUCION_COCINA' :
      activeOperationalView === 'COCINA_CIERRE' ? 'COCINA_CIERRE' :
      activeOperationalView === 'CONSUMOS' ? 'CONSUMO' :
      activeOperationalView === 'MERMAS' ? 'MERMA' :
      activeOperationalView === 'BODEGA' ? 'BODEGA_CIERRE' : 'BODEGA_A_COCINA';

    const evalResult = evaluateQtyFormula(drawerQtyFormula);
    const typedUnitPrice = parseFloat(drawerUnitPrice);
    const isPriceOnlyUpdate =
      !editingRegId &&
      (!drawerQtyFormula.trim() || !evalResult.isValid || evalResult.value <= 0) &&
      !isNaN(typedUnitPrice) &&
      typedUnitPrice > 0 &&
      typedUnitPrice !== activeDrawerInsumo.item.unitPrice;

    if (isPriceOnlyUpdate) {
      const updatedRegistros = (activeDrawerInsumo.item.registros || []).map(r => {
        if (r.tipo !== operationalType) return r;
        const newRegTotal = Math.round(r.cantidad * typedUnitPrice);
        return {
          ...r,
          costoUnitario: typedUnitPrice,
          total: newRegTotal
        };
      });

      const targetRegs = updatedRegistros.filter(r => r.tipo === operationalType);
      const newTotalQty = Number(updatedRegistros.reduce((acc, r) => acc + (r.tipo === 'DEVOLUCION_COCINA' ? -r.cantidad : r.cantidad), 0).toFixed(2));
      const newTotalCost = Math.round(Math.max(0, newTotalQty) * typedUnitPrice);

      const updatedItem: InsumoItem = {
        ...activeDrawerInsumo.item,
        unitPrice: typedUnitPrice,
        total: newTotalCost,
        registros: updatedRegistros
      };

      setSheets(prevSheets => prevSheets.map(s => {
        if (s.id !== activeSheet.id) return s;
        return {
          ...s,
          categories: s.categories.map(cat => {
            if (cat.id !== activeDrawerInsumo.categoryId) return cat;
            return {
              ...cat,
              items: cat.items.map(it => it.id === updatedItem.id ? updatedItem : it)
            };
          })
        };
      }));

      setActiveDrawerInsumo({
        ...activeDrawerInsumo,
        item: updatedItem
      });

      Promise.all(
        targetRegs.map(reg =>
          fetch('/api/costeo-diario', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fecha: activeSheet.dateStr,
              titulo: activeSheet.title,
              pos_sales: activeSheet.posSales,
              targetView: activeOperationalView,
              movimiento: {
                id: reg.id.replace(/^(reg-|item-)/, ''),
                tipo: operationalType,
                insumo_id: activeDrawerInsumo.item.id?.replace(/^(item-|reg-)/, '') || null,
                nombre_insumo: activeDrawerInsumo.item.name,
                categoria: activeDrawerInsumo.categoryName,
                cantidad: reg.cantidad,
                unidad: activeDrawerInsumo.item.unit,
                costo_unitario: typedUnitPrice,
                total: reg.total,
                observaciones: reg.observaciones || undefined
              }
            })
          })
        )
      )
        .then(() => refreshSingleSheet(activeSheet.dateStr))
        .catch(err => console.error('Error actualizando precio unitario en API:', err));

      setDrawerSuccessMsg(`✓ Precio actualizado a $${typedUnitPrice.toLocaleString('es-CO')}`);
      setTimeout(() => setDrawerSuccessMsg(''), 2500);
      return;
    }

    if (!evalResult.isValid || evalResult.value <= 0) {
      qtyInputRef.current?.focus();
      return;
    }

    let finalQty = 0;
    let detalleCalculo = undefined;
    const unitPrice = parseFloat(drawerUnitPrice) || activeDrawerInsumo.item.unitPrice;

    if (drawerPresentacion === 'Porcion') {
      const portionsCount = evalResult.value;
      const stdW = getPortionWeightKg(activeDrawerInsumo.item.name);
      const parsedCustomWeight = parseFloat(drawerCustomWeight);
      finalQty = (!isNaN(parsedCustomWeight) && parsedCustomWeight > 0)
        ? parsedCustomWeight
        : Number((portionsCount * stdW).toFixed(2));
      
      detalleCalculo = `${portionsCount} porciones (${(stdW * 1000).toFixed(0)}g c/u) = ${finalQty} ${activeDrawerInsumo.item.unit}`;
    } else {
      finalQty = evalResult.value;
      if (drawerQtyFormula.includes('+') || drawerQtyFormula.includes('*') || drawerQtyFormula.includes('/')) {
        detalleCalculo = `Fórmula: ${drawerQtyFormula} = ${finalQty}`;
      }
    }

    const regTotal = Math.round(finalQty * unitPrice);
    const now = new Date();
    const horaAuto = now.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true });

    const originDest = 
      activeOperationalView === 'DEVOLUCIONES' ? { origen: 'Cocina Principal', destino: 'Bodega General' } :
      activeOperationalView === 'COCINA_CIERRE' ? { origen: 'Cocina Principal', destino: 'Inventario Cierre Cocina' } :
      activeOperationalView === 'COCINA_APERTURA' ? { origen: 'Inventario Cocina (Amanece)', destino: 'Cocina Principal' } :
      activeOperationalView === 'MERMAS' ? { origen: 'Cocina / Bodega', destino: 'Merma / Baja' } :
      activeOperationalView === 'BODEGA' ? { origen: 'Bodega General', destino: 'Inventario Bodega' } :
      { origen: 'Bodega General', destino: 'Cocina Principal' };

    let updatedRegistros: InsumoRegistro[] = [];

    if (editingRegId) {
      // Guardar cambio sobre registro existente
      updatedRegistros = (activeDrawerInsumo.item.registros || []).map(r => {
        if (r.id !== editingRegId) return r;
        return {
          ...r,
          presentacion: drawerPresentacion,
          cantidad: finalQty,
          unidad: activeDrawerInsumo.item.unit,
          detalleCalculo: detalleCalculo,
          costoUnitario: unitPrice,
          total: regTotal,
          observaciones: drawerObs.trim() || undefined
        };
      });
      setDrawerSuccessMsg(`✓ Cambio guardado (${finalQty} ${activeDrawerInsumo.item.unit})`);
      setEditingRegId(null);
    } else {
      // Registrar nueva bajada / conteo
      const newReg: InsumoRegistro = {
        id: `reg-${Date.now()}`,
        hora: horaAuto,
        usuario: 'Administradora',
        tipo: operationalType,
        presentacion: drawerPresentacion,
        origen: originDest.origen,
        destino: originDest.destino,
        cantidad: finalQty,
        unidad: activeDrawerInsumo.item.unit,
        detalleCalculo: detalleCalculo,
        costoUnitario: unitPrice,
        total: regTotal,
        observaciones: drawerObs.trim() || undefined
      };
      updatedRegistros = [...(activeDrawerInsumo.item.registros || []), newReg];
      setDrawerSuccessMsg(`✓ +${finalQty} ${activeDrawerInsumo.item.unit} ($${regTotal.toLocaleString('es-CO')})`);
    }

    const newTotalQty = Number(updatedRegistros.reduce((acc, r) => acc + (r.tipo === 'DEVOLUCION_COCINA' ? -r.cantidad : r.cantidad), 0).toFixed(2));
    const newTotalCost = Math.round(newTotalQty * unitPrice);

    const updatedItem: InsumoItem = {
      ...activeDrawerInsumo.item,
      qty: Math.max(0, newTotalQty),
      unitPrice: unitPrice,
      total: Math.max(0, newTotalCost),
      registros: updatedRegistros
    };

    // Actualizar en el estado de sheets
    setSheets(prevSheets => prevSheets.map(s => {
      if (s.id !== activeSheet.id) return s;
      return {
        ...s,
        categories: s.categories.map(cat => {
          if (cat.id !== activeDrawerInsumo.categoryId) return cat;
          return {
            ...cat,
            items: cat.items.map(it => it.id === updatedItem.id ? updatedItem : it)
          };
        })
      };
    }));

    // Actualizar panel lateral sin cerrarlo
    setActiveDrawerInsumo({
      ...activeDrawerInsumo,
      item: updatedItem
    });

    // Persistir movimiento en base de datos real
    fetch('/api/costeo-diario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fecha: activeSheet.dateStr,
        titulo: activeSheet.title,
        pos_sales: activeSheet.posSales,
        targetView: activeOperationalView,
        movimiento: {
          id: editingRegId ? editingRegId.replace(/^(reg-|item-)/, '') : undefined,
          tipo: operationalType,
          insumo_id: activeDrawerInsumo.item.id?.replace(/^(item-|reg-)/, '') || null,
          nombre_insumo: activeDrawerInsumo.item.name,
          categoria: activeDrawerInsumo.categoryName,
          cantidad: finalQty,
          unidad: activeDrawerInsumo.item.unit,
          costo_unitario: unitPrice,
          total: regTotal,
          observaciones: drawerObs.trim() || undefined
        }
      })
    })
      .then(async res => {
        if (res.ok) {
          await refreshSingleSheet(activeSheet.dateStr);
        }
      })
      .catch(err => console.error('Error guardando movimiento en API:', err));

    // Limpiar campo de cantidad y notas para el siguiente ingreso
    setDrawerQtyFormula('');
    setDrawerCustomWeight('');
    setDrawerObs('');
    setTimeout(() => setDrawerSuccessMsg(''), 2500);

    // RE-ENFOCAR INMEDIATAMENTE AL INPUT PARA CONTINUAR SUMANDO CON TECLADO
    setTimeout(() => {
      qtyInputRef.current?.focus();
    }, 50);
  };

  // Eliminar registro del insumo y persistir en Supabase
  const handleDeleteInsumoRegistro = async (regId: string) => {
    if (!activeDrawerInsumo || !activeSheet) return;
    const currentRegistros = activeDrawerInsumo.item.registros || [];
    const updatedRegistros = currentRegistros.filter(r => r.id !== regId);
    const newTotalQty = Number(updatedRegistros.reduce((acc, r) => acc + (r.tipo === 'DEVOLUCION_COCINA' ? -r.cantidad : r.cantidad), 0).toFixed(2));
    const newTotalCost = Math.round(newTotalQty * activeDrawerInsumo.item.unitPrice);

    const updatedItem: InsumoItem = {
      ...activeDrawerInsumo.item,
      qty: Math.max(0, newTotalQty),
      total: Math.max(0, newTotalCost),
      registros: updatedRegistros
    };

    setSheets(prevSheets => prevSheets.map(s => {
      if (s.id !== activeSheet.id) return s;
      return {
        ...s,
        categories: s.categories.map(cat => {
          if (cat.id !== activeDrawerInsumo.categoryId) return cat;
          return {
            ...cat,
            items: cat.items.map(it => it.id === updatedItem.id ? updatedItem : it)
          };
        })
      };
    }));

    setActiveDrawerInsumo({
      ...activeDrawerInsumo,
      item: updatedItem
    });

    try {
      await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DELETE_ITEM',
          fecha: activeSheet.dateStr,
          registroIds: [regId]
        })
      });
      await refreshSingleSheet(activeSheet.dateStr);
    } catch (err) {
      console.error('Error eliminando registro en base de datos:', err);
    }
  };

  // Current Active Sheet
  const activeSheet = sheets.find(s => s.id === activeTabId);
  const isSheetCerrado = isPeriodoCerrado(activeSheet?.month || activeSheet?.dateStr || selectedMonth);

  const voiceCatalogCandidates = useMemo<VoiceCatalogCandidate[]>(
    () =>
      (catalogItems || []).map((row: any) => ({
        id: String(row.id || ''),
        codigo: row.codigo,
        nombre: String(row.nombre || row.name || ''),
        nombre_normalizado: row.nombre_normalizado,
        categoria: row.categoria || row.category,
        unidad_medida: row.unidad_medida || row.unit || 'Kg',
        tipo_medida: row.tipo_medida,
        es_carne: Boolean(row.es_carne),
        peso_estandar_porcion_kg: Number(row.peso_estandar_porcion_kg || 0),
        costo_unitario_kg: Number(row.costo_unitario_kg || row.unitPrice || 0),
        activo: row.activo !== false,
      })),
    [catalogItems]
  );

  const activeVoiceUiTipo = COSTEO_VOICE_TAB_META[activeOperationalView as CosteoVoiceTabKey]?.uiTipo || 'BODEGA_A_COCINA';

  const voiceRecentEntries = useMemo<VoiceRecentEntry[]>(() => {
    if (!activeSheet) return [];
    const list: VoiceRecentEntry[] = [];
    for (const cat of activeSheet.categories || []) {
      for (const it of cat.items || []) {
        for (const reg of it.registros || []) {
          if (reg.tipo === activeVoiceUiTipo) {
            list.push({
              id: reg.id,
              nombre: it.name,
              cantidad: Number(reg.cantidad || 0),
              unidad: reg.unidad || it.unit,
              total: Number(reg.total || 0),
              hora: reg.hora,
              tab: activeOperationalView as CosteoVoiceTabKey,
              observaciones: reg.observaciones,
            });
          }
        }
      }
    }
    return list.slice(-10).reverse();
  }, [activeOperationalView, activeSheet, activeVoiceUiTipo]);

  const voiceTabTotal = useMemo(
    () => voiceRecentEntries.reduce((acc, r) => acc + Number(r.total || 0), 0),
    [voiceRecentEntries]
  );

  const showVoiceToast = (type: 'ok' | 'err', msg: string) => {
    setConteosSuccessToast(type === 'ok' ? `✓ ${msg}` : msg);
    setTimeout(() => setConteosSuccessToast(''), 4000);
  };

  const handleVoiceAddItems = async (items: ResolvedVoiceItem[]): Promise<string[]> => {
    if (!activeSheet || items.length === 0) return [];
    const dateStr = activeSheet.dateStr;
    const tempIds = items.map(
      (_, i) => `opt-voz-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`
    );
    const idempKeys = items.map(
      (_, i) => `costeo-voz-${dateStr}-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 7)}`
    );
    const entries = items.map((it, idx) => ({
      draftId: tempIds[idx],
      insumoId: it.insumoId,
      insumoNombre: it.nombre,
      esPlatoVenta: it.esPlatoVenta,
      categoria: it.categoria,
      eqId: it.eqId,
      eqShortLabel: it.eqShortLabel,
      qtyInput: it.qtyInput,
      baseQty: it.baseQty,
      baseUnit: it.baseUnit,
      unitPrice: it.unitPrice,
      total: it.total,
      observaciones: it.observaciones,
      horaExacta: it.horaExacta,
    }));

    setSheets((prev) =>
      applyOptimisticBatchInsert(prev, {
        dateStr,
        uiTipo: activeVoiceUiTipo,
        entries,
        tempIds,
      })
    );
    showVoiceToast(
      'ok',
      items.length === 1
        ? `Voz: ${items[0].nombre} +${items[0].baseQty} ${items[0].baseUnit}`
        : `Voz: ${items.length} ítems agregados`
    );

    try {
      const res = await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'BATCH_INSERT_POS',
          fecha: dateStr,
          titulo: activeSheet.title,
          pos_sales: activeSheet.posSales || 0,
          targetView: activeOperationalView,
          movimientos: items.map((it, idx) => ({
            tipo: activeVoiceUiTipo,
            insumo_id: it.esPlatoVenta ? null : it.insumoId,
            nombre_insumo: it.nombre,
            categoria: it.categoria,
            cantidad: it.baseQty,
            unidad: it.baseUnit,
            costo_unitario: it.unitPrice,
            total: it.total,
            observaciones: it.observaciones,
            idempotency_key: idempKeys[idx],
          })),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success && Array.isArray(data.movimientos) && data.movimientos.length > 0) {
        setSheets((prev) => reconcileOptimisticBatch(prev, dateStr, tempIds, data.movimientos));
        return data.movimientos.map((m: { id: string }) => m.id);
      }
    } catch {
      showVoiceToast('err', 'Error al sincronizar ingreso por voz.');
    }
    return tempIds;
  };

  const handleVoiceUndo = async (registroIds: string[]) => {
    if (!activeSheet || registroIds.length === 0) return;
    const dateStr = activeSheet.dateStr;
    const snapshot = sheets;
    setSheets((prev) =>
      registroIds.reduce((acc, id) => applyOptimisticDeleteRegistro(acc, dateStr, id), prev)
    );
    showVoiceToast('ok', registroIds.length === 1 ? 'Último registro deshecho' : `${registroIds.length} registros deshechos`);
    try {
      const res = await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DELETE_ITEM',
          fecha: dateStr,
          registroIds,
        }),
      });
      if (!res.ok) throw new Error('Error al deshacer');
    } catch {
      setSheets(snapshot);
      showVoiceToast('err', 'No se pudo deshacer en servidor; revertido.');
    }
  };

  const handleVoiceCorrectItem = async (correction: ResolvedVoiceCorrection) => {
    if (!activeSheet) return;
    const dateStr = activeSheet.dateStr;
    const snapshot = sheets;
    setSheets((prev) =>
      applyOptimisticUpdateRegistro(
        prev,
        dateStr,
        correction.targetRegistroId,
        correction.newBaseQty,
        correction.newTotal
      )
    );
    showVoiceToast('ok', `Corregido: ${correction.nombre} → ${correction.newBaseQty} ${correction.newBaseUnit}`);
    try {
      const res = await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'UPDATE_REGISTRO',
          fecha: dateStr,
          registroId: correction.targetRegistroId,
          cantidad: correction.newBaseQty,
          total: correction.newTotal,
        }),
      });
      if (!res.ok) throw new Error('Error al corregir');
    } catch {
      setSheets(snapshot);
      showVoiceToast('err', 'No se pudo corregir en servidor; revertido.');
    }
  };

  // Sincronizar URL en tiempo real al cambiar pestaña activa de hoja o vista operativa
  useEffect(() => {
    if (typeof window === 'undefined' || isLoadingSheets) return;
    if (!activeSheet) {
      if (window.location.search) {
        window.history.replaceState({}, '', '/costeo-diario');
      }
      return;
    }
    const nextParams = new URLSearchParams();
    nextParams.set('fecha', activeSheet.dateStr);
    if (activeOperationalView && activeOperationalView !== 'TRASLADOS') {
      nextParams.set('section', activeOperationalView);
    }
    const nextUrl = `/costeo-diario?${nextParams.toString()}`;
    if (`${window.location.pathname}${window.location.search}` !== nextUrl) {
      window.history.replaceState({}, '', nextUrl);
    }
  }, [activeSheet, activeOperationalView, isLoadingSheets]);

  // Sincronizar automáticamente el insumo abierto en el panel lateral con las actualizaciones del sheet
  useEffect(() => {
    if (activeDrawerInsumo && activeSheet) {
      const cat = activeSheet.categories.find(c => c.id === activeDrawerInsumo.categoryId || c.name === activeDrawerInsumo.categoryName);
      const it = cat?.items.find(i => i.name.toLowerCase() === activeDrawerInsumo.item.name.toLowerCase());
      if (it && it !== activeDrawerInsumo.item) {
        setActiveDrawerInsumo(prev => prev ? { ...prev, item: it } : null);
      }
    }
  }, [sheets, activeSheet]);

  // Verificar si se ha diligenciado inventario de Cocina Apertura
  const hasAperturaDiligenciada = useMemo(() => {
    if (!activeSheet) return false;
    return activeSheet.categories.some(cat =>
      cat.items.some(it => {
        const regs = it.registros && it.registros.length > 0
          ? it.registros
          : (it.isInitialInventory ? [{ tipo: 'INVENTARIO_INICIAL_COCINA', cantidad: it.qty }] : []);
        return regs.some(r => r.tipo === 'INVENTARIO_INICIAL_COCINA' && r.cantidad > 0);
      })
    );
  }, [activeSheet]);

  // Obtener registros y métricas de un insumo según la vista activa y switches
  const getItemMetricsForView = (item: InsumoItem) => {
    const regs: InsumoRegistro[] = item.registros && item.registros.length > 0 ? item.registros : [
      {
        id: `reg-${item.id}-init`,
        hora: '08:00 AM',
        usuario: item.isInitialInventory ? 'Administradora' : 'Bodeguero (Carlos M.)',
        tipo: item.isInitialInventory ? 'INVENTARIO_INICIAL_COCINA' : 'BODEGA_A_COCINA',
        presentacion: 'Entero',
        origen: 'Bodega General',
        destino: 'Cocina Principal',
        cantidad: item.qty,
        unidad: item.unit,
        costoUnitario: item.unitPrice,
        total: item.total,
        observaciones: 'Registro consolidado'
      }
    ];

    let filteredRegs: InsumoRegistro[] = [];

    if (activeOperationalView === 'COCINA_APERTURA') {
      filteredRegs = regs.filter(r => r.tipo === 'INVENTARIO_INICIAL_COCINA');
    } else if (activeOperationalView === 'DEVOLUCIONES') {
      filteredRegs = regs.filter(r => r.tipo === 'DEVOLUCION_COCINA');
    } else if (activeOperationalView === 'COCINA_CIERRE') {
      filteredRegs = regs.filter(r => r.tipo === 'COCINA_CIERRE');
    } else if (activeOperationalView === 'CONSUMOS') {
      filteredRegs = regs.filter(r => r.tipo === 'CONSUMO');
    } else if (activeOperationalView === 'MERMAS') {
      filteredRegs = regs.filter(r => r.tipo === 'MERMA');
    } else if (activeOperationalView === 'BODEGA') {
      filteredRegs = regs.filter(r => r.tipo === 'BODEGA_CIERRE' || r.tipo === 'BODEGA_APERTURA');
    } else {
      // activeOperationalView === 'TRASLADOS'
      filteredRegs = regs.filter(r => {
        if (r.tipo === 'BODEGA_A_COCINA') return true;
        if (r.tipo === 'INVENTARIO_INICIAL_COCINA') return incluirCocinaApertura;
        if (r.tipo === 'DEVOLUCION_COCINA') return incluirDevoluciones;
        return false;
      });
    }

    let totalQty = 0;
    let totalCost = 0;

    filteredRegs.forEach(r => {
      if (activeOperationalView === 'TRASLADOS' && r.tipo === 'DEVOLUCION_COCINA') {
        totalQty -= r.cantidad;
        totalCost -= r.total;
      } else {
        totalQty += r.cantidad;
        totalCost += r.total;
      }
    });

    return {
      filteredRegs,
      manualRegs: [] as InsumoRegistro[],
      qty: Number(Math.max(0, totalQty).toFixed(2)),
      total: Math.max(0, totalCost),
      hasEntries: filteredRegs.length > 0,
      isAuto: false,
      aperturaQty: 0,
      trasladosQty: 0,
      devolucionesQty: 0,
      autoQty: 0,
      autoTotal: 0,
      manualQty: 0,
      manualTotal: 0,
      hasManualEntries: false,
      diffQty: 0,
      diffTotal: 0
    };
  };

  const calculateCategoryViewTotal = (cat: CategoryGroup) => {
    return cat.items.reduce((acc, it) => acc + getItemMetricsForView(it).total, 0);
  };

  const calculateSheetViewTotal = (sheet?: CosteoSheet) => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => acc + calculateCategoryViewTotal(cat), 0);
  };

  // Cifras consolidadas del día para el panel lateral derecho (Liquidación del Día)
  const calculateCostoApertura = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'INVENTARIO_INICIAL_COCINA').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const calculateCostoTraslados = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'BODEGA_A_COCINA').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const calculateTotalDevoluciones = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'DEVOLUCION_COCINA').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const calculateCostoCierre = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'COCINA_CIERRE').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const calculateCostoConsumos = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'CONSUMO').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const calculateCostoMermas = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'MERMA').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const calculateCostoBodegaApertura = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'BODEGA_APERTURA').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const calculateCostoBodegaCierre = (sheet?: CosteoSheet): number => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => {
        const regs = it.registros || [];
        const sum = regs.filter(r => r.tipo === 'BODEGA_CIERRE').reduce((s, r) => s + r.total, 0);
        return cAcc + sum;
      }, 0);
    }, 0);
  };

  const costoApertura = calculateCostoApertura(activeSheet);
  const costoTraslados = calculateCostoTraslados(activeSheet);
  const totalDevoluciones = calculateTotalDevoluciones(activeSheet);
  const costoCierre = calculateCostoCierre(activeSheet);
  const costoConsumos = calculateCostoConsumos(activeSheet);
  const costoMermas = calculateCostoMermas(activeSheet);
  const costoBodegaApertura = calculateCostoBodegaApertura(activeSheet);
  const costoBodegaCierre = calculateCostoBodegaCierre(activeSheet);
  const costoBodegaTotal = costoBodegaCierre + costoBodegaApertura;
  const consumoReal = Math.max(0, costoApertura + costoTraslados - totalDevoluciones - costoCierre + costoConsumos + costoMermas);
  const ventasDia = activeSheet?.posSales || 0;
  const rendimientoDia = ventasDia - consumoReal;
  const foodCostPct = ventasDia > 0 ? (consumoReal / ventasDia) * 100 : 0;

  const handleExportInformePdf = () => {
    if (!activeSheet) return;
    setExportPdfSelection(prev => ({
      ...prev,
      incluirAperturaEnMovimientos: incluirCocinaApertura,
    }));
    setIsExportPdfModalOpen(true);
  };

  const handleConfirmExportPdf = () => {
    if (!activeSheet) return;
    try {
      downloadCosteoDiarioPdf({
        sheet: activeSheet,
        selection: exportPdfSelection,
        companyName: getCachedCompanyDisplayName(),
      });
      setIsExportPdfModalOpen(false);
    } catch (err) {
      console.error('Error exportando PDF:', err);
    }
  };

  // Estadísticas detalladas para el modal de limpiar hojas (Cocina y Bodega)
  const clearSheetStats = useMemo(() => {
    if (!activeSheet) {
      return {
        apertura: { count: 0, total: 0 },
        movimientos: { count: 0, total: 0 },
        devoluciones: { count: 0, total: 0 },
        cierre: { count: 0, total: 0 },
        consumos: { count: 0, total: 0 },
        mermas: { count: 0, total: 0 },
        bodega: { count: 0, total: 0 },
        bodegaApertura: { count: 0, total: 0 },
        bodegaCierre: { count: 0, total: 0 },
      };
    }

    let apCount = 0, apTotal = 0;
    let movCount = 0, movTotal = 0;
    let devCount = 0, devTotal = 0;
    let cieCount = 0, cieTotal = 0;
    let bodApCount = 0, bodApTotal = 0;
    let bodCieCount = 0, bodCieTotal = 0;
    let consumosCount = 0, consumosTotal = 0;
    let mermasCount = 0, mermasTotal = 0;

    activeSheet.categories.forEach(cat => {
      cat.items.forEach(it => {
        (it.registros || []).forEach(r => {
          if (r.tipo === 'INVENTARIO_INICIAL_COCINA') {
            apCount++;
            apTotal += Number(r.total || 0);
          } else if (r.tipo === 'BODEGA_A_COCINA') {
            movCount++;
            movTotal += Number(r.total || 0);
          } else if (r.tipo === 'DEVOLUCION_COCINA') {
            devCount++;
            devTotal += Number(r.total || 0);
          } else if (r.tipo === 'COCINA_CIERRE') {
            cieCount++;
            cieTotal += Number(r.total || 0);
          } else if (r.tipo === 'BODEGA_APERTURA') {
            bodApCount++;
            bodApTotal += Number(r.total || 0);
          } else if (r.tipo === 'BODEGA_CIERRE') {
            bodCieCount++;
            bodCieTotal += Number(r.total || 0);
          } else if (r.tipo === 'CONSUMO') {
            consumosCount++;
            consumosTotal += Number(r.total || 0);
          } else if (r.tipo === 'MERMA') {
            mermasCount++;
            mermasTotal += Number(r.total || 0);
          }
        });
      });
    });

    return {
      apertura: { count: apCount, total: Math.round(apTotal) },
      movimientos: { count: movCount, total: Math.round(movTotal) },
      devoluciones: { count: devCount, total: Math.round(devTotal) },
      cierre: { count: cieCount, total: Math.round(cieTotal) },
      consumos: { count: consumosCount, total: Math.round(consumosTotal) },
      mermas: { count: mermasCount, total: Math.round(mermasTotal) },
      bodega: { count: bodCieCount + bodApCount, total: Math.round(bodCieTotal + bodApTotal) },
      bodegaApertura: { count: bodApCount, total: Math.round(bodApTotal) },
      bodegaCierre: { count: bodCieCount, total: Math.round(bodCieTotal) },
    };
  }, [activeSheet]);

  // Selección en el buscador inteligente
  const handleSelectCatalogItem = (item: any) => {
    setSelectedCatalogItem(item);
    setNewInsumoName(item.nombre || item.insumo);
    const historicalPrice = item?.id ? Number(activeSheet?.preciosVigentes?.[item.id]?.unitPrice || 0) : 0;
    const unitPrice = Number(
      historicalPrice ||
      item.costo_unitario_kg || 
      item.precio_total || 
      item.precio_neto || 
      item.precio_venta || 
      item.costo_estimado || 
      item.costo || 
      0
    );
    setNewInsumoPrice(unitPrice);
    const units = getAllowedUnitsForInsumo(item);
    setAvailableUnits(units);
    setNewInsumoUnit(units[0].value);
    setIsSearchOpen(false);
    setTimeout(() => {
      addQtyInputRef.current?.focus();
    }, 50);
  };


  // Grand Total calculation
  const calculateSheetTotal = (sheet?: CosteoSheet) => {
    if (!sheet) return 0;
    return sheet.categories.reduce((acc, cat) => {
      return acc + cat.items.reduce((cAcc, it) => cAcc + it.total, 0);
    }, 0);
  };

  const calculateCategoryTotal = (cat: CategoryGroup) => {
    return cat.items.reduce((acc, it) => acc + it.total, 0);
  };

  // Open a sheet in tabs
  const handleOpenSheet = (id: string) => {
    if (!openTabs.includes(id)) {
      setOpenTabs([...openTabs, id]);
    }
    setActiveTabId(id);
  };

  // Close tab
  const handleCloseTab = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const nextTabs = openTabs.filter(t => t !== id);
    setOpenTabs(nextTabs);
    if (activeTabId === id) {
      setActiveTabId(nextTabs.length > 0 ? nextTabs[nextTabs.length - 1] : null);
    }
  };

  // Create New Sheet from Modal (Persistido en Base de Datos Real)
  const handleCreateSheet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDate) return;
    setIsCreatingSheet(true);

    try {
      const res = await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'CREATE_SHEET',
          fecha: newDate,
          titulo: formatDateToTitle(newDate),
          importCocinaCierre: prevCierreStatus.hasCocinaCierre && importCocinaCierre,
          importBodegaCierre: prevCierreStatus.hasBodegaCierre && importBodegaCierre
        })
      });

      if (!res.ok) {
        const errJson = await res.json();
        throw new Error(errJson.error || 'Error al persistir la hoja en base de datos');
      }

      // Re-sincronizar todas las hojas desde la base de datos real
      const r = await fetch('/api/costeo-diario');
      const d = await r.json();
      if (d?.sheets && Array.isArray(d.sheets) && d.sheets.length > 0) {
        setSheets(d.sheets);
      }

      const targetId = `sheet-${newDate}`;
      const sheetMonth = newDate.slice(0, 7);
      setSelectedMonth(sheetMonth);
      setOpenTabs(prev => prev.includes(targetId) ? prev : [...prev, targetId]);
      setActiveTabId(targetId);
      setIsModalOpen(false);
    } catch (err: any) {
      console.error('Error al crear la hoja de costeo:', err);
      alert(`Error al crear la hoja: ${err.message}`);
    } finally {
      setIsCreatingSheet(false);
    }
  };

  // Add Item to Category con conversión inteligente a Kg según catálogo
  // Detección automática y enrutamiento inteligente de categoría para insumos, verduras y carnes
  const determineTargetCategory = (
    itemName: string,
    catalogItem?: any,
    currentView?: string
  ): { targetCatId: string; catNameToSave: string } => {
    if (currentView === 'CONSUMOS') {
      const isProdVenta = (catalogItem?.categoria || '').includes('Producto') ||
        productosVentaList.some(p => p.nombre.toLowerCase() === itemName.trim().toLowerCase());
      if (isProdVenta) {
        return { targetCatId: 'consumos_productos', catNameToSave: 'Consumido de Productos para la Venta' };
      }
      return { targetCatId: 'consumos_insumos', catNameToSave: 'Consumido del Catálogo de Insumos y Carne' };
    }

    const matchingCatItem = catalogItem || 
      catalogItems.find(it => (it.nombre || it.insumo || '').toLowerCase() === itemName.trim().toLowerCase());
    
    const rawCat = (matchingCatItem?.categoria || '').toLowerCase();
    const inferred = inferCategoryFromName(itemName);
    const effectiveCategoryStr = rawCat || inferred.category;
    const mappedGroupId = mapCategoryToGroupId(effectiveCategoryStr);

    if (mappedGroupId === 'carnes' || inferred.isMeat || isProteinItem(itemName, rawCat)) {
      return { targetCatId: 'carnes', catNameToSave: 'Carnes y Proteínas' };
    }
    if (mappedGroupId === 'verduras') {
      return { targetCatId: 'verduras', catNameToSave: 'Verduras e Insumos' };
    }
    if (mappedGroupId === 'granos' || inferred.category.includes('Granos') || inferred.category.includes('Lácteos')) {
      return { targetCatId: 'granos', catNameToSave: 'Granos y Abarrotes' };
    }
    if (mappedGroupId === 'bebidas' || inferred.category.includes('Bebidas')) {
      return { targetCatId: 'bebidas', catNameToSave: 'Bebidas' };
    }
    if (mappedGroupId === 'aseo' || rawCat.includes('aseo') || rawCat.includes('limpieza')) {
      return { targetCatId: 'aseo', catNameToSave: 'Aseo y Limpieza' };
    }
    if (mappedGroupId === 'desechables' || inferred.category.includes('Desechables')) {
      return { targetCatId: 'desechables', catNameToSave: 'Desechables y Empaques' };
    }

    return { targetCatId: 'verduras', catNameToSave: 'Verduras e Insumos' };
  };

  // Add Item to Category con conversión inteligente y auto-ubicación automática
  const handleAddItem = (overrideCatId?: string) => {
    if (!newInsumoName.trim() || !activeSheet) return;

    const parsedQty = evaluateQtyFormula(newInsumoQtyFormula).value || parseFloat(newInsumoQtyFormula) || 1;
    const price = Number(newInsumoPrice) || 0;

    // Determinar factor y peso en base a la unidad seleccionada
    const unitOption = availableUnits.find(u => u.value === newInsumoUnit) || {
      value: newInsumoUnit,
      label: newInsumoUnit,
      baseUnit: newInsumoUnit,
      toBaseFactor: () => 1
    };

    const factor = unitOption.toBaseFactor(selectedCatalogItem);
    const finalQty = Number((parsedQty * factor).toFixed(2));
    const finalUnit = unitOption.baseUnit;
    const finalTotal = Math.round(finalQty * price);

    const operationalType: 'BODEGA_A_COCINA' | 'INVENTARIO_INICIAL_COCINA' | 'DEVOLUCION_COCINA' | 'COCINA_CIERRE' | 'BODEGA_APERTURA' | 'BODEGA_CIERRE' | 'CONSUMO' | 'MERMA' = 
      activeOperationalView === 'COCINA_APERTURA' ? 'INVENTARIO_INICIAL_COCINA' :
      activeOperationalView === 'DEVOLUCIONES' ? 'DEVOLUCION_COCINA' :
      activeOperationalView === 'COCINA_CIERRE' ? 'COCINA_CIERRE' :
      activeOperationalView === 'CONSUMOS' ? 'CONSUMO' :
      activeOperationalView === 'MERMAS' ? 'MERMA' :
      activeOperationalView === 'BODEGA' ? 'BODEGA_CIERRE' : 'BODEGA_A_COCINA';

    const now = new Date();
    const horaAuto = now.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true });

    let detalle = undefined;
    if (newInsumoUnit === 'Porciones') {
      detalle = `${parsedQty} porciones calculadas (${finalQty} ${finalUnit})`;
    } else if (newInsumoUnit !== finalUnit) {
      detalle = `${parsedQty} ${newInsumoUnit} = ${finalQty} ${finalUnit}`;
    }

    const newRegistro: InsumoRegistro = {
      id: `reg-${Date.now()}`,
      hora: horaAuto,
      usuario: 'Administradora',
      tipo: operationalType,
      presentacion: newInsumoUnit === 'Porciones' ? 'Porcion' : 'Entero',
      origen: activeOperationalView === 'DEVOLUCIONES' ? 'Cocina Principal' : 'Bodega General',
      destino: activeOperationalView === 'DEVOLUCIONES' ? 'Bodega General' : 'Cocina Principal',
      cantidad: finalQty,
      unidad: finalUnit,
      detalleCalculo: detalle,
      costoUnitario: price,
      total: finalTotal,
      observaciones: activeOperationalView === 'CONSUMOS' && consumoResponsable
          ? `Responsable: ${consumoResponsable.trim()}`
          : activeOperationalView === 'DEVOLUCIONES' ? 'Devolución registrada a bodega' : 'Ingreso registrado'
    };

        const insumoToSave = newInsumoName.trim();
    const detected = determineTargetCategory(insumoToSave, selectedCatalogItem, activeOperationalView);
    const targetCatId = overrideCatId || detected.targetCatId;
    const catNameToSave = detected.catNameToSave;

    // Buscar si la categoría ya existe en la hoja activa
    let targetCategory = activeSheet.categories.find(c => {
      if (c.id === targetCatId) return true;
      const cNorm = normalizeStrHelper(c.name);
      if (targetCatId === 'carnes' && (cNorm.includes('carne') || cNorm.includes('prote'))) return true;
      if (targetCatId === 'verduras' && (cNorm.includes('verdura') || cNorm.includes('fruver'))) return true;
      if (targetCatId === 'granos' && (cNorm.includes('grano') || cNorm.includes('abarrote'))) return true;
      if (targetCatId === 'bebidas' && (cNorm.includes('bebida') || cNorm.includes('licor'))) return true;
      if (targetCatId === 'aseo' && (cNorm.includes('aseo') || cNorm.includes('limpieza'))) return true;
      if (targetCatId === 'desechables' && (cNorm.includes('desechable') || cNorm.includes('empaque'))) return true;
      if (targetCatId === 'consumos_insumos' && (c.id === 'consumos_insumos' || cNorm.includes('insumos y carne'))) return true;
      if (targetCatId === 'consumos_productos' && (c.id === 'consumos_productos' || cNorm.includes('productos para la venta'))) return true;
      return false;
    });

    const finalTargetCatId = targetCategory?.id || targetCatId;
    const finalCatNameToSave = targetCategory?.name || catNameToSave;

    // Expandir automáticamente la categoría de destino para que el usuario visualice su conteo de inmediato
    setCollapsedCategories(prev => ({
      ...prev,
      [finalTargetCatId]: false
    }));

    const existingItem = targetCategory?.items.find(it => it.name.toLowerCase() === insumoToSave.toLowerCase());

    let updatedCategories: CategoryGroup[] = [];

    if (existingItem) {
      const updatedRegs = [...(existingItem.registros || []), newRegistro];
      const newTotalQty = Number(updatedRegs.reduce((acc, r) => acc + (r.tipo === 'DEVOLUCION_COCINA' ? -r.cantidad : r.cantidad), 0).toFixed(2));
      const newTotalCost = Math.round(newTotalQty * price);

      const updatedExistingItem: InsumoItem = {
        ...existingItem,
        qty: Math.max(0, newTotalQty),
        total: Math.max(0, newTotalCost),
        unitPrice: price,
        registros: updatedRegs
      };

      updatedCategories = activeSheet.categories.map(cat => {
        if (cat.id !== finalTargetCatId && cat.name !== finalCatNameToSave) return cat;
        const newItems = cat.items.map(it => it.id === existingItem.id ? updatedExistingItem : it);
        const newSubtotal = newItems.reduce((acc, it) => acc + (it.total || 0), 0);
        return {
          ...cat,
          items: newItems,
          subtotal: newSubtotal
        };
      });
    } else {
      const newItem: InsumoItem = {
        id: `it-${Date.now()}`,
        name: newInsumoName.trim(),
        qty: finalQty,
        unit: finalUnit,
        unitPrice: price,
        total: finalTotal,
        registros: [newRegistro]
      };

      const categoryExists = activeSheet.categories.some(cat => cat.id === finalTargetCatId || cat.name === finalCatNameToSave);
      if (categoryExists) {
        updatedCategories = activeSheet.categories.map(cat => {
          if (cat.id === finalTargetCatId || cat.name === finalCatNameToSave) {
            return { 
              ...cat, 
              items: [...cat.items, newItem],
              subtotal: (cat.subtotal || 0) + finalTotal,
              itemsCount: (cat.itemsCount || 0) + 1
            };
          }
          return cat;
        });
      } else {
        updatedCategories = [
          ...activeSheet.categories,
          {
            id: finalTargetCatId,
            name: finalCatNameToSave,
            items: [newItem],
            subtotal: finalTotal,
            itemsCount: 1
          }
        ];
      }
    }

    const updatedSheet = { ...activeSheet, categories: updatedCategories };
    setSheets(sheets.map(s => s.id === activeSheet.id ? updatedSheet : s));



    // Retroalimentación de guardado exitoso
    setGeneralAddSuccessMsg(`✓ "${insumoToSave}" guardado exitosamente en ${finalCatNameToSave} (${finalQty} ${finalUnit})`);
    setTimeout(() => {
      setGeneralAddSuccessMsg('');
    }, 4000);

    setNewInsumoName('');
    setNewInsumoQtyFormula('');
    setSelectedCatalogItem(null);
    setNewInsumoPrice('');
    setAddingCategory(null);
    setConsumoResponsable('');
    setIsSearchOpen(false);
    setTimeout(() => {
      generalSearchInputRef.current?.focus();
    }, 50);

    // Persistir adición en Supabase vía API
    fetch('/api/costeo-diario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fecha: activeSheet.dateStr,
        titulo: activeSheet.title,
        pos_sales: activeSheet.posSales,
        targetView: activeOperationalView,
        movimiento: {
          tipo: operationalType,
          insumo_id: selectedCatalogItem?.id || null,
          nombre_insumo: insumoToSave,
          categoria: finalCatNameToSave,
          cantidad: finalQty,
          unidad: finalUnit,
          costo_unitario: price,
          total: finalTotal,
          observaciones: activeOperationalView === 'CONSUMOS' && consumoResponsable
            ? `Responsable: ${consumoResponsable.trim()}`
            : activeOperationalView === 'DEVOLUCIONES' ? 'Devolución registrada a bodega' : 'Ingreso registrado'
        }
      })
    })
      .then(async res => {
        if (res.ok) {
          const r = await fetch(`/api/costeo-diario?t=${Date.now()}`, { cache: 'no-store' });
          const d = await r.json();
          if (d?.sheets && Array.isArray(d.sheets) && d.sheets.length > 0) {
            setSheets(d.sheets);
          }
        } else {
          const errData = await res.json().catch(() => ({}));
          console.error('Error guardando en API:', errData);
          alert(`Error al guardar: ${errData.error || 'No se pudo guardar el registro en base de datos'}`);
        }
      })
      .catch(err => {
        console.error('Error persistiendo nuevo insumo en API:', err);
        alert(`Error de red al guardar: ${err.message}`);
      });
  };

  // Delete item y persistir eliminación en Base de Datos
  const handleDeleteItem = async (catId: string, itemId: string) => {
    if (!activeSheet) return;
    const cat = activeSheet.categories.find(c => c.id === catId);
    const item = cat?.items.find(it => it.id === itemId);

    // Actualización optimista en interfaz
    const updatedCategories = activeSheet.categories.map(c => {
      if (c.id === catId) {
        return { ...c, items: c.items.filter(it => it.id !== itemId) };
      }
      return c;
    });
    setSheets(sheets.map(s => s.id === activeSheet.id ? { ...activeSheet, categories: updatedCategories } : s));

    // Persistir eliminación en base de datos
    try {
      const regIds = (item?.registros || []).map(r => r.id);
      await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'DELETE_ITEM',
          fecha: activeSheet.dateStr,
          itemName: item?.name,
          registroIds: regIds.length > 0 ? regIds : [itemId]
        })
      });

      await refreshSingleSheet(activeSheet.dateStr);
    } catch (err) {
      console.error('Error al eliminar ítem en base de datos:', err);
    }
  };

  // Resetear / Limpiar hojas seleccionadas en Base de Datos
  const handleResetActiveSheet = async () => {
    if (!activeSheet) return;

    const selectedTipos: string[] = [];
    if (clearSheetsSelection.apertura) selectedTipos.push('APERTURA');
    if (clearSheetsSelection.movimientos) selectedTipos.push('TRASLADO');
    if (clearSheetsSelection.devoluciones) selectedTipos.push('DEVOLUCION');
    if (clearSheetsSelection.cierre) selectedTipos.push('CIERRE');
    if (clearSheetsSelection.bodegaApertura) selectedTipos.push('BODEGA_APERTURA');
    if (clearSheetsSelection.bodegaCierre) selectedTipos.push('BODEGA_CIERRE');

    if (selectedTipos.length === 0) {
      alert('Por favor selecciona al menos una hoja para limpiar.');
      return;
    }

    setIsResettingSheet(true);
    try {
      const res = await fetch('/api/costeo-diario', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'RESET_SHEET',
          fecha: activeSheet.dateStr,
          tipos: selectedTipos
        })
      });

      if (!res.ok) {
        const errJson = await res.json();
        throw new Error(errJson.error || 'Error al limpiar las hojas seleccionadas');
      }

      // Re-sincronizar con base de datos real
      const r = await fetch(`/api/costeo-diario?fecha=${activeSheet.dateStr}&t=${Date.now()}`, { cache: 'no-store' });
      const d = await r.json();
      if (d?.sheets && Array.isArray(d.sheets)) {
        setSheets(d.sheets);
      }
      setIsClearModalOpen(false);
    } catch (err: any) {
      console.error('Error al resetear la hoja de costeo:', err);
      alert(`Error al limpiar: ${err.message}`);
    } finally {
      setIsResettingSheet(false);
    }
  };

  // Filtered sheets by selected month and search query
  const filteredSheets = sheets.filter(s => {
    const matchesMonth = s.month === selectedMonth;
    const matchesSearch = s.title.toLowerCase().includes(searchQuery.toLowerCase()) || 
                          s.dateStr.includes(searchQuery);
    return matchesMonth && matchesSearch;
  });

  

  const handleImportConteosSuccess = (parsed: ConteoArchivoParsed) => {
    setPreviewConteosData(parsed);
    setIsPreviewMode(true);
  };

  const handleConfirmPreview = async (confirmedData: ConteoArchivoParsed) => {
    try {
      setIsSavingPreview(true);

      const targetDate = activeSheet?.dateStr || confirmedData.fecha || new Date().toISOString().split('T')[0];

      let targetSheet = sheets.find(s => s.dateStr === targetDate);
      if (!targetSheet) {
        targetSheet = {
          id: `sheet-${targetDate}`,
          month: targetDate.substring(0, 7),
          dateStr: targetDate,
          title: `Costeo del ${targetDate}`,
          posSales: 0,
          categories: []
        };
      }

      let updatedCategories = [...targetSheet.categories];
      const now = new Date();
      const horaAuto = now.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true });

      let totalCountSumados = 0;
      const apiCalls: Promise<any>[] = [];
      const sectionKeys = Object.keys(confirmedData.secciones) as SeccionConteoKey[];

      for (const sKey of sectionKeys) {
        const sec = confirmedData.secciones[sKey];
        const validItems = sec.items.filter(it => it.isMatched && it.catalogItemId);
        if (validItems.length === 0) continue;

        const targetType: 'INVENTARIO_INICIAL_COCINA' | 'BODEGA_A_COCINA' | 'DEVOLUCION_COCINA' | 'COCINA_CIERRE' | 'CONSUMO' | 'BODEGA_APERTURA' | 'BODEGA_CIERRE' =
          sKey === 'COCINA_APERTURA' ? 'INVENTARIO_INICIAL_COCINA' :
          sKey === 'TRASLADOS' ? 'BODEGA_A_COCINA' :
          sKey === 'DEVOLUCIONES' ? 'DEVOLUCION_COCINA' :
          sKey === 'COCINA_CIERRE' ? 'COCINA_CIERRE' :
          sKey === 'CONSUMOS' ? 'CONSUMO' :
          sKey === 'BODEGA_APERTURA' ? 'BODEGA_APERTURA' : 'BODEGA_CIERRE';

        validItems.forEach(pItem => {
          totalCountSumados++;
          const targetCatId = mapCategoryToGroupId(pItem.categoria);
          let cat = updatedCategories.find(c => {
            if (c.id === targetCatId) return true;
            const cNorm = normalizeStrHelper(c.name);
            if (targetCatId === 'verduras' && (cNorm.includes('verdura') || cNorm.includes('fruver'))) return true;
            if (targetCatId === 'carnes' && (cNorm.includes('carne') || cNorm.includes('prote'))) return true;
            if (targetCatId === 'granos' && (cNorm.includes('grano') || cNorm.includes('abarrote') || cNorm.includes('lacteo'))) return true;
            if (targetCatId === 'bebidas' && (cNorm.includes('bebida') || cNorm.includes('licor') || cNorm.includes('cerveza') || cNorm.includes('gaseosa'))) return true;
            if (targetCatId === 'aseo' && (cNorm.includes('aseo') || cNorm.includes('limpieza'))) return true;
            if (targetCatId === 'desechables' && (cNorm.includes('desechable') || cNorm.includes('empaque'))) return true;
            return false;
          });

          if (!cat) {
            const catNames: Record<string, string> = {
              verduras: 'Verduras e Insumos',
              carnes: 'Carnes y Proteínas',
              granos: 'Granos y Abarrotes',
              bebidas: 'Bebidas',
              desechables: 'Desechables y Empaques',
              aseo: 'Aseo y Limpieza'
            };
            const newCat: CategoryGroup = {
              id: targetCatId,
              name: catNames[targetCatId] || 'Insumos Varios',
              items: [],
              subtotal: 0,
              itemsCount: 0
            };
            updatedCategories.push(newCat);
            cat = newCat;
          }

          const activeCat = cat;

          const newReg: InsumoRegistro = {
            id: `reg-import-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
            hora: horaAuto,
            usuario: 'Administradora',
            tipo: targetType,
            presentacion: pItem.unidad === 'Porción' ? 'Porcion' : 'Entero',
            origen: sKey === 'DEVOLUCIONES' ? 'Cocina Principal' : 'Bodega General',
            destino: sKey === 'DEVOLUCIONES' ? 'Bodega General' : 'Cocina Principal',
            cantidad: pItem.cantidad,
            unidad: pItem.unidad,
            costoUnitario: pItem.costoUnitario,
            total: pItem.subtotal,
            detalleCalculo: pItem.detalle || `Importado vía TXT (${pItem.cantidad} ${pItem.unidad})`,
            observaciones: `Importación conteo (+) (${sKey})`
          };

          const existingItem = activeCat.items.find(
            it => normalizeStrHelper(it.name) === normalizeStrHelper(pItem.nombreCanonical)
          );

          if (existingItem) {
            const updatedRegs = [...(existingItem.registros || []), newReg];
            const newTotalQty = Number(
              updatedRegs.reduce(
                (acc, r) => acc + (r.tipo === 'DEVOLUCION_COCINA' ? -r.cantidad : r.cantidad),
                0
              ).toFixed(2)
            );
            const newTotalCost = Math.round(newTotalQty * (existingItem.unitPrice || pItem.costoUnitario));

            const updatedItem: InsumoItem = {
              ...existingItem,
              qty: Math.max(0, newTotalQty),
              total: Math.max(0, newTotalCost),
              registros: updatedRegs
            };

            updatedCategories = updatedCategories.map(c => {
              if (c.id !== activeCat.id) return c;
              return {
                ...c,
                items: c.items.map(it => it.id === existingItem.id ? updatedItem : it)
              };
            });
          } else {
            const newItem: InsumoItem = {
              id: `it-${Date.now()}-${Math.random().toString(36).substr(2, 5)}`,
              name: pItem.nombreCanonical,
              qty: pItem.cantidad,
              unit: pItem.unidad,
              unitPrice: pItem.costoUnitario,
              total: pItem.subtotal,
              registros: [newReg]
            };

            updatedCategories = updatedCategories.map(c => {
              if (c.id !== activeCat.id) return c;
              return {
                ...c,
                items: [...c.items, newItem]
              };
            });
          }
        });

        const payloadItems = validItems.map(p => ({
          insumo_id: p.catalogItemId,
          nombre_insumo: p.nombreCanonical,
          categoria: p.categoria,
          cantidad: p.cantidad,
          unidad: p.unidad,
          costo_unitario: p.costoUnitario,
          total: p.subtotal,
          observaciones: p.detalle || `Importación TXT (+) (${sKey})`
        }));

        apiCalls.push(
          fetch('/api/costeo-diario', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              fecha: targetDate,
              targetView: sKey,
              actionMode: 'SUMAR',
              items: payloadItems
            })
          })
        );
      }

      updatedCategories = updatedCategories.map(c => ({
        ...c,
        subtotal: c.items.reduce((sum, it) => sum + (Number(it.total) || 0), 0),
        itemsCount: c.items.length
      }));

      const finalSheet: CosteoSheet = {
        ...targetSheet,
        categories: updatedCategories
      };

      const sheetExists = sheets.some(s => s.id === finalSheet.id);
      const newSheets = sheetExists
        ? sheets.map(s => s.id === finalSheet.id ? finalSheet : s)
        : [finalSheet, ...sheets];

      setSheets(newSheets);
      setActiveTabId(finalSheet.id);
      if (!openTabs.includes(finalSheet.id)) {
        setOpenTabs(prev => [...prev, finalSheet.id]);
      }

      await Promise.all(apiCalls);

      setIsPreviewMode(false);
      setPreviewConteosData(null);
      setConteosSuccessToast(`✓ ${totalCountSumados} insumos sumados exitosamente a la Hoja de Costeo Diario`);
      setTimeout(() => setConteosSuccessToast(''), 5000);
    } catch (err: unknown) {
      console.error('Error al confirmar conteos importados:', err);
      alert('Ocurrió un error al guardar los conteos en la base de datos.');
    } finally {
      setIsSavingPreview(false);
    }
  };

  // Handlers para el módulo de Añadir Conteos
  const handleParseConteos = (text: string) => {
    const parsed = parseBulkConteosText(text, catalogItems, activeSheet?.preciosVigentes);
    setParsedConteosList(parsed);
  };

  const handleLoadSampleConteos = () => {
    const sample = `Huevos 30
Leche 3
Filetes 350 - 4
Chicharron grande 4
Lomo 350 - 2
Salmón 4
Lengua 3
Churrasco 4
Baby bef 1
Punta de anca 3
Chorizo pequeño 19
Costilla ahumada 4 kls
Chorizo grande 1
Trucha 1
Mix de mariscos 2.5
Camarón 2.1 kls
Tilapia 3
Trucha 8`;
    setConteosRawText(sample);
    handleParseConteos(sample);
  };

  const handleUpdateParsedItemQty = (itemId: string, newQty: number, newQtyStr?: string) => {
    setParsedConteosList(prev => prev.map(item => {
      if (item.id !== itemId) return item;
      const calc = computeConteoItemEquivAndTotal(
        newQty,
        item.inputUnit,
        item.itemName,
        item.category,
        item.stdPortionWeight,
        item.unitPrice,
        item.catalogItem
      );
      return {
        ...item,
        rawQty: newQty,
        rawQtyStr: newQtyStr !== undefined ? newQtyStr : String(newQty),
        weightKg: calc.weightKg,
        baseUnit: calc.baseUnit,
        presentation: calc.presentation,
        estimatedTotal: calc.estimatedTotal
      };
    }));
  };

  const handleUpdateParsedItemUnit = (itemId: string, newUnit: string) => {
    setParsedConteosList(prev => prev.map(item => {
      if (item.id !== itemId) return item;
      const calc = computeConteoItemEquivAndTotal(
        item.rawQty,
        newUnit,
        item.itemName,
        item.category,
        item.stdPortionWeight,
        item.unitPrice,
        item.catalogItem
      );
      return {
        ...item,
        inputUnit: newUnit,
        weightKg: calc.weightKg,
        baseUnit: calc.baseUnit,
        presentation: calc.presentation,
        estimatedTotal: calc.estimatedTotal
      };
    }));
  };

  const handleUpdateParsedItemPrice = (itemId: string, newPrice: number) => {
    setParsedConteosList(prev => prev.map(item => {
      if (item.id !== itemId) return item;
      const calc = computeConteoItemEquivAndTotal(
        item.rawQty,
        item.inputUnit,
        item.itemName,
        item.category,
        item.stdPortionWeight,
        newPrice,
        item.catalogItem
      );
      return {
        ...item,
        unitPrice: newPrice,
        weightKg: calc.weightKg,
        baseUnit: calc.baseUnit,
        presentation: calc.presentation,
        estimatedTotal: calc.estimatedTotal
      };
    }));
  };

  const handleRemoveParsedItem = (itemId: string) => {
    setParsedConteosList(prev => prev.filter(it => it.id !== itemId));
  };

  const handleApplyConteos = () => {
    if (!activeSheet || parsedConteosList.length === 0) return;

    const targetType: 'INVENTARIO_INICIAL_COCINA' | 'BODEGA_A_COCINA' | 'DEVOLUCION_COCINA' | 'COCINA_CIERRE' | 'BODEGA_APERTURA' | 'BODEGA_CIERRE' =
      conteosTargetView === 'COCINA_APERTURA' ? 'INVENTARIO_INICIAL_COCINA' :
      conteosTargetView === 'DEVOLUCIONES' ? 'DEVOLUCION_COCINA' :
      conteosTargetView === 'COCINA_CIERRE' ? 'COCINA_CIERRE' :
      conteosTargetView === 'BODEGA_APERTURA' ? 'BODEGA_APERTURA' :
      conteosTargetView === 'BODEGA_CIERRE' ? 'BODEGA_CIERRE' : 'BODEGA_A_COCINA';

    const now = new Date();
    const horaAuto = now.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit', hour12: true });

    let updatedCategories = [...activeSheet.categories];

    parsedConteosList.forEach(pItem => {
      const targetCatId = mapCategoryToGroupId(pItem.category);
      let cat: CategoryGroup | undefined = updatedCategories.find(c => {
        if (c.id === targetCatId) return true;
        const cNorm = normalizeStrHelper(c.name);
        if (targetCatId === 'verduras' && (cNorm.includes('verdura') || cNorm.includes('fruver'))) return true;
        if (targetCatId === 'carnes' && (cNorm.includes('carne') || cNorm.includes('prote'))) return true;
        if (targetCatId === 'granos' && (cNorm.includes('grano') || cNorm.includes('abarrote') || cNorm.includes('lacteo'))) return true;
        if (targetCatId === 'bebidas' && (cNorm.includes('bebida') || cNorm.includes('licor') || cNorm.includes('cerveza') || cNorm.includes('gaseosa'))) return true;
        if (targetCatId === 'aseo' && (cNorm.includes('aseo') || cNorm.includes('limpieza'))) return true;
        if (targetCatId === 'desechables' && (cNorm.includes('desechable') || cNorm.includes('empaque'))) return true;
        return false;
      });

      if (!cat) {
        const catNames: Record<string, string> = {
          verduras: 'Verduras e Insumos',
          carnes: 'Carnes y Proteínas',
          granos: 'Granos y Abarrotes',
          bebidas: 'Bebidas',
          desechables: 'Desechables y Empaques',
          aseo: 'Aseo y Limpieza'
        };
        const newCat: CategoryGroup = {
          id: targetCatId,
          name: catNames[targetCatId] || 'Insumos Varios',
          items: [],
          subtotal: 0,
          itemsCount: 0
        };
        updatedCategories.push(newCat);
        cat = newCat;
      }

      const activeCat = cat;

      const newReg: InsumoRegistro = {
        id: `reg-bulk-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
        hora: horaAuto,
        usuario: 'Administradora',
        tipo: targetType,
        presentacion: pItem.presentation,
        origen: conteosTargetView === 'DEVOLUCIONES' ? 'Cocina Principal' : 'Bodega General',
        destino: conteosTargetView === 'DEVOLUCIONES' ? 'Bodega General' : 'Cocina Principal',
        cantidad: pItem.weightKg,
        unidad: pItem.baseUnit,
        costoUnitario: pItem.unitPrice,
        total: pItem.estimatedTotal,
        detalleCalculo: pItem.presentation === 'Porcion' ? `${pItem.rawQty} porciones (${pItem.weightKg} Kg)` : `${pItem.rawQty} ${pItem.inputUnit}`,
        observaciones: conteosActionMode === 'SUMAR' 
          ? `Bajada / conteo adicional (+) (${conteosTargetView})` 
          : `Reemplazo / corrección de valor (=) (${conteosTargetView})`
      };

      const existingItem = activeCat.items.find(it => normalizeStrHelper(it.name) === normalizeStrHelper(pItem.itemName));

      if (existingItem) {
        let updatedRegs: InsumoRegistro[] = [];
        if (conteosActionMode === 'SUMAR') {
          // Modo Sumar: acumula como un registro adicional al historial
          updatedRegs = [...(existingItem.registros || []), newReg];
        } else {
          // Modo Reemplazar: sustituye los registros previos de este mismo tipo/destino
          const otherTypeRegs = (existingItem.registros || []).filter(r => r.tipo !== targetType);
          updatedRegs = [...otherTypeRegs, newReg];
        }

        const newTotalQty = Number(updatedRegs.reduce((acc, r) => acc + (r.tipo === 'DEVOLUCION_COCINA' ? -r.cantidad : r.cantidad), 0).toFixed(2));
        const newTotalCost = Math.round(newTotalQty * (existingItem.unitPrice || pItem.unitPrice));

        const updatedItem: InsumoItem = {
          ...existingItem,
          qty: Math.max(0, newTotalQty),
          total: Math.max(0, newTotalCost),
          registros: updatedRegs
        };

        updatedCategories = updatedCategories.map(c => {
          if (c.id !== activeCat.id) return c;
          return {
            ...c,
            items: c.items.map(it => it.id === existingItem.id ? updatedItem : it)
          };
        });
      } else {
        const newItem: InsumoItem = {
          id: `it-${Date.now()}-${Math.random().toString(36).substr(2, 4)}`,
          name: pItem.itemName,
          qty: pItem.weightKg,
          unit: pItem.baseUnit,
          unitPrice: pItem.unitPrice,
          total: pItem.estimatedTotal,
          registros: [newReg]
        };

        updatedCategories = updatedCategories.map(c => {
          if (c.id !== activeCat.id) return c;
          return {
            ...c,
            items: [...c.items, newItem]
          };
        });
      }
    });

    // Recalcular subtotales y conteo de items de cada categoría
    updatedCategories = updatedCategories.map(c => ({
      ...c,
      subtotal: c.items.reduce((sum, it) => sum + (Number(it.total) || 0), 0),
      itemsCount: c.items.length
    }));

    const updatedSheet: CosteoSheet = {
      ...activeSheet,
      categories: updatedCategories
    };

    setSheets(sheets.map(s => s.id === activeSheet.id ? updatedSheet : s));
    setActiveOperationalView(
      conteosTargetView === 'BODEGA_APERTURA' || conteosTargetView === 'BODEGA_CIERRE'
        ? 'BODEGA'
        : conteosTargetView
    );
    setIsConteosDrawerOpen(false);
    setConteosSuccessToast(`✓ ${parsedConteosList.length} conteos guardados (${conteosActionMode === 'SUMAR' ? 'adicionados +' : 'reemplazados ='})`);
    setTimeout(() => setConteosSuccessToast(''), 4000);

    // Persistir conteos masivos en Supabase vía POST /api/costeo-diario
    const itemsPayload = parsedConteosList.map(p => ({
      insumo_id: (p as any).catalogItemId || null,
      nombre_insumo: p.itemName,
      categoria: p.category,
      cantidad: p.weightKg,
      unidad: p.baseUnit,
      costo_unitario: p.unitPrice,
      total: p.estimatedTotal,
      observaciones: p.presentation === 'Porcion' ? `${p.rawQty} porciones (${p.weightKg} Kg)` : `${p.rawQty} ${p.inputUnit}`
    }));

    const targetDateToSave = activeSheet.dateStr;
    const currentTargetView = conteosTargetView;
    const currentActionMode = conteosActionMode;

    setConteosRawText('');
    setParsedConteosList([]);

    fetch('/api/costeo-diario', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fecha: targetDateToSave,
        targetView: currentTargetView,
        actionMode: currentActionMode,
        items: itemsPayload
      })
    })
      .then(async res => {
        if (!res.ok) {
          const errJson = await res.json();
          throw new Error(errJson.error || 'Error al persistir');
        }
        // Re-sincronizar únicamente la hoja modificada
        await refreshSingleSheet(activeSheet.dateStr);
      })
      .catch(err => {
        console.error('Error persistiendo conteos masivos en Supabase:', err);
      });
  };

  // Catálogo efectivo y buscador comprensivo unificado para el input general superior
  const effectiveGeneralCatalog = useMemo(() => {
    if (activeOperationalView === 'CONSUMOS' && productosVentaList.length > 0) {
      const prodsFormatted = productosVentaList.map(p => {
        const price = Number(p.precio_total || p.precio_neto || p.precio_venta || p.costo_estimado || 0);
        return {
          id: p.id,
          nombre: p.nombre,
          categoria: 'Consumido de Productos para la Venta',
          costo_unitario_kg: price,
          precio_total: price,
          unidad_medida: p.unidad || 'Und'
        };
      });
      return [...prodsFormatted, ...catalogItems];
    }
    return catalogItems;
  }, [activeOperationalView, productosVentaList, catalogItems]);

  const filteredGeneralCatalog = useMemo(() => {
    return searchCatalogComprehensive(newInsumoName, effectiveGeneralCatalog, searchCategoryFilter);
  }, [newInsumoName, effectiveGeneralCatalog, searchCategoryFilter]);

  const generalParsedAddQty = evaluateQtyFormula(newInsumoQtyFormula).value || 0;
  const generalSelectedUnitOpt = availableUnits.find(u => u.value === newInsumoUnit);
  const generalUnitFactor = generalSelectedUnitOpt ? generalSelectedUnitOpt.toBaseFactor(selectedCatalogItem) : 1;
  const generalConvertedBaseQty = Number((generalParsedAddQty * generalUnitFactor).toFixed(2));
  const generalEstimatedCost = Math.round(generalConvertedBaseQty * (Number(newInsumoPrice) || 0));

  const generalPreviewCategory = useMemo(() => {
    if (!newInsumoName.trim()) return null;
    return determineTargetCategory(newInsumoName, selectedCatalogItem, activeOperationalView);
  }, [newInsumoName, selectedCatalogItem, activeOperationalView]);

  return (
    <div className="flex flex-col h-[calc(100dvh-53px)] md:h-[calc(100vh-57px)] -m-2.5 sm:-m-4 md:-m-6 -mb-20 md:mb-0 bg-white overflow-hidden">
      
      {/* ============================================================ */}
      {/* SECCIÓN SUPERIOR STICKY / FIJA: PESTAÑAS + SUBHEADER ACCIONES*/}
      {/* Toda esta sección se queda quieta al hacer scroll down       */}
      {/* ============================================================ */}
      <div className="shrink-0 bg-white border-b border-zinc-300 z-20">
        
        {/* 1. BARRA DE PESTAÑAS (TABS) - Estilo Editorial 1px Blanco */}
        <div className="bg-white border-b border-zinc-200 px-3 pt-2 flex items-center justify-between overflow-x-auto select-none">
          <div className="flex items-center gap-0 min-w-0">
            
            {/* Tab principal: Vistas de Costeo */}
            <button
              onClick={() => setActiveTabId(null)}
              className={`flex items-center gap-2 px-3.5 py-2 font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] rounded-none transition-colors border-t-2 border-r border-l border-zinc-200 cursor-pointer ${
                activeTabId === null
                  ? 'bg-[#111111] text-white border-t-[#111111]'
                  : 'bg-white text-zinc-600 hover:text-[#111111] border-t-transparent hover:bg-zinc-50'
              }`}
            >
              <TableProperties className="w-3.5 h-3.5" />
              <span>Vistas de Costeo</span>
            </button>

            {/* Pestañas de Hojas Abiertas */}
            {openTabs.map(tabId => {
              const sh = sheets.find(s => s.id === tabId);
              if (!sh) return null;
              const isActive = activeTabId === tabId;
              const dayShort = formatSpanishWeekday(sh.dateStr, 'short').toUpperCase();

              return (
                <div
                  key={tabId}
                  onClick={() => setActiveTabId(tabId)}
                  className={`group flex items-center gap-2 px-3 py-2 font-mono text-[10.5px] rounded-none cursor-pointer transition-all border-t-2 border-r border-zinc-200 max-w-[260px] ${
                    isActive
                      ? 'bg-[#111111] text-white border-t-[#111111] font-bold'
                      : 'bg-white text-zinc-600 hover:text-[#111111] border-t-transparent hover:bg-zinc-50 font-medium'
                  }`}
                >
                  <FileSpreadsheet className={`w-3.5 h-3.5 shrink-0 ${isActive ? 'text-emerald-400' : 'text-zinc-400'}`} />
                  <span className="truncate">{sh.dateStr}{dayShort ? ` · ${dayShort}` : ''}</span>
                  <button
                    onClick={(e) => handleCloseTab(e, tabId)}
                    className={`p-0.5 rounded-none ${isActive ? 'text-zinc-300 hover:text-white hover:bg-white/15' : 'text-zinc-400 hover:text-zinc-800 hover:bg-zinc-200'}`}
                    title="Cerrar pestaña"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}

            {/* Botón "+" para crear o abrir nueva hoja */}
            {!isCerrado && (
            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="p-2 ml-1 border border-zinc-200 bg-white text-zinc-600 hover:text-[#111111] hover:bg-zinc-50 rounded-none transition-colors cursor-pointer flex items-center justify-center"
              title="Crear nueva hoja de costeo"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            )}
          </div>
        </div>

        {/* 2. SUBHEADER DE LA HOJA ACTIVA (Fijo junto con pestañas al abrir una hoja) */}
        {activeSheet && (
          <div className="bg-white p-3 px-4 md:px-6 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setActiveTabId(null)}
                  className="font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-zinc-700 hover:text-[#111111] flex items-center gap-1.5 bg-white hover:bg-zinc-50 border border-zinc-200 px-2.5 py-1 rounded-none transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>Volver a Hojas de Costeo</span>
                </button>
              </div>
              <h1 className="text-base md:text-lg font-extrabold text-[#111111] mt-1 tracking-tight flex items-center gap-2 flex-wrap">
                <span>{activeSheet.title}</span>
                {formatSpanishWeekday(activeSheet.dateStr, 'long') && (
                  <span
                    data-testid="costeo-sheet-weekday-badge"
                    className="px-2 py-0.5 border border-zinc-200 bg-white font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-zinc-800 rounded-none"
                  >
                    {formatSpanishWeekday(activeSheet.dateStr, 'long')}
                  </span>
                )}
              </h1>
              <p className="font-mono text-[11px] text-zinc-500">
                Fecha: <span className="font-bold text-zinc-800 capitalize">{formatSpanishWeekday(activeSheet.dateStr, 'long')}</span>, <span className="font-bold text-zinc-800">{activeSheet.dateStr}</span> · {activeSheet.categories.reduce((acc, c) => acc + c.items.length, 0)} insumos registrados
              </p>
            </div>

            {/* Botones en el subheader para Acciones de la Hoja */}
            <div className="grid grid-cols-2 sm:flex sm:items-center gap-2 w-full sm:w-auto shrink-0 mt-1 sm:mt-0">
              {conteosSuccessToast && (
                <div className="col-span-2 sm:col-span-1 text-xs font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-none animate-fade-in text-center">
                  {conteosSuccessToast}
                </div>
              )}
              {!isSheetCerrado && (
                <>
                  <Link
                    href={`/costeo-diario/pos?fecha=${encodeURIComponent(activeSheet.dateStr)}&vista=${encodeURIComponent(activeOperationalView)}`}
                    className="flex items-center justify-center gap-1.5 h-8 px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] text-white bg-[#111111] hover:bg-zinc-800 border border-[#111111] rounded-none transition-all cursor-pointer touch-manipulation whitespace-nowrap"
                    title="Abrir interfaz táctil de Ingreso Rápido"
                  >
                    <Calculator className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Ingreso Rápido</span>
                  </Link>

                  <button
                    type="button"
                    onClick={() => {
                      setIsConteosDrawerOpen(true);
                      setConteosTargetView(activeOperationalView === 'CONSUMOS' ? 'COCINA_CIERRE' : activeOperationalView);
                      refreshCatalog(conteosRawText);
                    }}
                    className="flex items-center justify-center gap-1.5 h-8 px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#111111] bg-white hover:bg-zinc-50 border border-zinc-200 rounded-none transition-all cursor-pointer group touch-manipulation whitespace-nowrap"
                    title="Añadir conteos de texto rápido"
                  >
                    <ClipboardList className="w-3.5 h-3.5 text-zinc-600 group-hover:text-[#111111]" />
                    <span>Añadir Conteos</span>
                  </button>
                </>
              )}

              {/* Botón Desplegable Único de Utilidades */}
              <div className="relative" ref={utilidadesMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsUtilidadesOpen(!isUtilidadesOpen)}
                  className="w-full flex items-center justify-center gap-1.5 h-8 px-3 font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#111111] bg-white hover:bg-zinc-50 border border-zinc-200 rounded-none transition-all cursor-pointer group touch-manipulation whitespace-nowrap"
                  title="Utilidades (Exportar informe, importar conteos, limpiar hoja)"
                >
                  <Settings className="w-3.5 h-3.5 text-zinc-600 group-hover:text-[#111111]" />
                  <span>Utilidades</span>
                  <ChevronDown className={`w-3 h-3 text-zinc-400 transition-transform duration-150 ${isUtilidadesOpen ? 'rotate-180' : ''}`} />
                </button>

                {isUtilidadesOpen && (
                  <div className="absolute right-0 mt-1 w-52 bg-white border border-zinc-300 rounded-none shadow-xl z-50 py-1 divide-y divide-zinc-200 animate-fade-in">
                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setIsUtilidadesOpen(false);
                          handleExportInformePdf();
                        }}
                        className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-50 text-left transition-colors cursor-pointer"
                        title="Exportar informe de inventarios y cierres en PDF"
                      >
                        <Download className="w-4 h-4 text-slate-500" />
                        <span>Exportar informe</span>
                      </button>

                      {!isSheetCerrado && (
                        <button
                          type="button"
                          onClick={() => {
                            setIsUtilidadesOpen(false);
                            setIsImportTxtModalOpen(true);
                          }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-50 text-left transition-colors cursor-pointer"
                          title="Importar conteos estructurados mediante archivo TXT o fotos con IA"
                        >
                          <UploadCloud className="w-4 h-4 text-slate-500" />
                          <span>Importar Conteos</span>
                        </button>
                      )}
                    </div>

                    {!isSheetCerrado && (
                      <div className="py-1">
                        <button
                          type="button"
                          onClick={() => {
                            setIsUtilidadesOpen(false);
                            setIsClearModalOpen(true);
                          }}
                          className="w-full flex items-center gap-2.5 px-3.5 py-2 text-xs font-medium text-rose-700 hover:bg-rose-50 text-left transition-colors cursor-pointer"
                          title="Limpiar hoja y resetear datos de base de datos"
                        >
                          <Eraser className="w-4 h-4 text-rose-500" />
                          <span>Limpiar hoja</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            
          </div>
        )}
        {activeSheet && !isSheetCerrado && (
          <CosteoVoiceAssistantBar
            activeTab={activeOperationalView as CosteoVoiceTabKey}
            fecha={activeSheet.dateStr}
            catalog={voiceCatalogCandidates}
            recentEntries={voiceRecentEntries}
            tabCount={voiceRecentEntries.length}
            tabTotal={voiceTabTotal}
            theme="LIGHT"
            hasBlockingModal={
              isModalOpen ||
              isClearModalOpen ||
              isExportPdfModalOpen ||
              isImportTxtModalOpen ||
              isConteosDrawerOpen
            }
            onVoiceAddItems={handleVoiceAddItems}
            onVoiceSwitchTab={(tab) => setActiveOperationalView(tab)}
            onVoiceUndo={handleVoiceUndo}
            onVoiceCorrectItem={handleVoiceCorrectItem}
            onToast={showVoiceToast}
          />
        )}
      </div>

      {/* ============================================================ */}
      {/* 2. ÁREA PRINCIPAL CON SCROLL EXCLUSIVO PARA LOS LISTADOS      */}
      {/* ============================================================ */}
      <div className="flex-1 overflow-y-auto min-h-0 bg-white">
        {isPreviewMode && previewConteosData ? (
          <VistaPreviaConteosView
            previewData={previewConteosData}
            catalog={catalogItems}
            targetDate={activeSheet?.dateStr || previewConteosData.fecha || new Date().toISOString().split('T')[0]}
            isSaving={isSavingPreview}
            onConfirm={handleConfirmPreview}
            onCancel={() => {
              setIsPreviewMode(false);
              setPreviewConteosData(null);
            }}
          />
        ) : isLoadingSheets ? (
          <div className="flex flex-col items-center justify-center h-80 gap-3 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-slate-400" />
            <span className="text-xs font-medium">Cargando hojas de costeo desde la base de datos...</span>
          </div>
        ) : activeTabId === null || !activeSheet ? (
        
        /* ------------------------------------------------------------ */
        /* VISTA 1: "HOJAS DE COSTEO" (Listado sobrio tipo GitHub)      */
        /* ------------------------------------------------------------ */
        <div className="flex-1 flex flex-col md:flex-row min-h-0 bg-white">
          
          {/* Sub-Sidebar Lateral: Meses Dinámicos */}
          <MonthSidebar
            months={months}
            selectedMonth={selectedMonth}
            onSelectMonth={setSelectedMonth}
            title="Meses"
          />

          {/* Contenido Central: Hojas de Costeo */}
          <div className="flex-1 p-4 md:p-8 max-w-5xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <h1 className="text-xl font-bold text-slate-900">Hojas de Costeo Diario</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Listado de hojas de costeo diario ordenadas desde la más reciente.
                </p>
              </div>
              {!isCerrado && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsImportTxtModalOpen(true)}
                    className="flex items-center justify-center gap-1.5 bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 text-xs px-3 py-2 rounded-md font-semibold shadow-2xs transition-colors cursor-pointer"
                    title="Importar conteos masivos por TXT / IA"
                  >
                    <UploadCloud className="w-3.5 h-3.5 text-slate-500" />
                    <span>Importar Conteos</span>
                  </button>
                  <button
                    onClick={() => setIsModalOpen(true)}
                  className="flex items-center justify-center gap-1.5 bg-orange-600 hover:bg-orange-700 text-white text-xs px-3.5 py-2 rounded-md font-medium shadow-2xs transition-colors self-start sm:self-auto"
                >
                  <Plus className="w-4 h-4" />
                  <span>Nueva Hoja de Costeo</span>
                </button>
                </div>
              )}
            </div>

            {/* Buscador */}
            <div className="relative mb-3">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por fecha o insumo..."
                className="w-full pl-9 pr-4 py-2 bg-white border border-slate-300 rounded-md text-xs text-slate-800 focus:outline-none focus:border-slate-500 transition-all placeholder:text-slate-400"
              />
            </div>

            <p className="text-[11px] text-slate-400 mb-3 font-medium">
              {filteredSheets.length} {filteredSheets.length === 1 ? 'hoja registrada' : 'hojas registradas'}
            </p>

            {/* Listado de Tarjetas Editoriales limpias */}
            <div className="border-y border-zinc-200/70 divide-y divide-zinc-200/70 bg-white">
              {filteredSheets.map(sh => {
                const totalCOP = calculateSheetTotal(sh);
                const isOpen = openTabs.includes(sh.id);
                const dayLong = formatSpanishWeekday(sh.dateStr, 'long');

                return (
                  <div
                    key={sh.id}
                    onClick={() => handleOpenSheet(sh.id)}
                    className="group flex flex-col sm:flex-row sm:items-center justify-between p-3.5 px-4 bg-white hover:bg-zinc-50/80 rounded-none cursor-pointer transition-all gap-2"
                  >
                    <div className="flex items-start gap-3">
                      <div className="p-2 rounded-none bg-zinc-50 text-zinc-700 group-hover:text-[#111111] transition-colors mt-0.5 sm:mt-0">
                        <FileSpreadsheet className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-bold text-[#111111] group-hover:text-blue-700 transition-colors">
                            {sh.title}
                          </h3>
                          {dayLong && (
                            <span className="font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-zinc-600 bg-zinc-100/80 px-1.5 py-0.5 rounded-none">
                              {dayLong}
                            </span>
                          )}
                          {isOpen && (
                            <span className="font-mono text-[10px] text-zinc-700 bg-zinc-100 px-1.5 py-0.5 rounded-none uppercase">
                              Abierta
                            </span>
                          )}
                        </div>
                        <p className="font-mono text-[11px] text-zinc-500 mt-1 flex items-center gap-2 flex-wrap">
                          <span>{sh.categories.reduce((acc, c) => acc + c.items.length, 0)} insumos</span>
                          <span>·</span>
                          <span className="font-bold text-zinc-800 tabular-nums">
                            Costo total: ${totalCOP.toLocaleString('es-CO')} COP
                          </span>
                          {sh.posSales > 0 && (
                            <>
                              <span>·</span>
                              <span className="tabular-nums">Venta POS: ${sh.posSales.toLocaleString('es-CO')}</span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 self-end sm:self-center">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          handleOpenSheet(sh.id);
                        }}
                        className="font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#111111] bg-white hover:bg-[#111111] hover:text-white border border-zinc-300 px-3 py-1.5 rounded-none transition-colors cursor-pointer"
                      >
                        Abrir
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

      ) : (

        /* ------------------------------------------------------------ */
        /* VISTA 2: HOJA ACTIVA EN CONSTRUCCIÓN (Sobria, estilo GitHub) */
        /* ------------------------------------------------------------ */
        <div className="p-4 md:p-6 pb-24 md:pb-12 w-full max-w-[1700px] mx-auto">
          <div className="flex flex-col lg:flex-row gap-6 items-start w-full">
            
            {/* Columna Izquierda: Listados de Insumos */}
            <div className="flex-1 w-full min-w-0 space-y-5">

              {/* -------------------------------------------------------- */}
              {/* SELECTOR DE VISTAS OPERATIVAS (Tira Segmentada 1px Blanca) */}
              {/* -------------------------------------------------------- */}
              <div className="overflow-x-auto select-none scrollbar-none">
                <div className="inline-flex min-w-full sm:min-w-0 items-center border border-zinc-200/80 dark:border-zinc-800 bg-white rounded-none divide-x divide-zinc-200/80 dark:divide-zinc-800">
                  {[
                    { key: 'COCINA_APERTURA' as const, label: 'Apertura', count: clearSheetStats.apertura.count },
                    { key: 'TRASLADOS' as const, label: 'Traslados', count: clearSheetStats.movimientos.count },
                    { key: 'DEVOLUCIONES' as const, label: 'Devoluciones', count: clearSheetStats.devoluciones.count },
                    { key: 'COCINA_CIERRE' as const, label: 'Cierre', count: clearSheetStats.cierre.count },
                    { key: 'CONSUMOS' as const, label: 'Consumos', count: clearSheetStats.consumos.count, accent: 'purple' as const },
                    { key: 'MERMAS' as const, label: 'Mermas', count: clearSheetStats.mermas.count, accent: 'rose' as const },
                    { key: 'BODEGA' as const, label: 'Bodega', count: clearSheetStats.bodega.count },
                  ].map((tab) => {
                    const active = activeOperationalView === tab.key;
                    const activeCls =
                      tab.accent === 'purple'
                        ? 'bg-purple-800 text-white'
                        : tab.accent === 'rose'
                          ? 'bg-rose-700 text-white'
                          : 'bg-[#111111] text-white';
                    const idleCls =
                      tab.accent === 'purple'
                        ? 'bg-white text-purple-800 hover:bg-purple-50'
                        : tab.accent === 'rose'
                          ? 'bg-white text-rose-700 hover:bg-rose-50'
                          : 'bg-white text-zinc-700 hover:bg-zinc-50 hover:text-[#111111]';

                    return (
                      <button
                        key={tab.key}
                        type="button"
                        data-testid={`costeo-sheet-tab-${tab.key}`}
                        onClick={() => setActiveOperationalView(tab.key)}
                        className={`shrink-0 h-9 px-3.5 font-mono text-[10.5px] font-bold uppercase tracking-[0.08em] transition-colors flex items-center justify-center gap-2 cursor-pointer touch-manipulation rounded-none ${
                          active ? activeCls : idleCls
                        }`}
                      >
                        <span>{tab.label}</span>
                        {tab.count > 0 && (
                          <span
                            className={`text-[10px] px-1.5 py-0.2 font-mono font-bold rounded-none ${
                              active ? 'bg-white/20 text-white' : 'bg-zinc-100 text-zinc-700 border border-zinc-200'
                            }`}
                          >
                            {tab.count}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* -------------------------------------------------------- */}
              {/* RESUMEN FINANCIERO MÓVIL (Estética Editorial 1px ELIANA) */}
              {/* -------------------------------------------------------- */}
              <div className="lg:hidden bg-[#FFFFFF] border border-[#E4E4E7] space-y-0">
                <div className="flex items-center justify-between px-3.5 py-3 border-b border-[#E4E4E7]">
                  <div>
                    <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#71717A] font-bold block">
                      Consumo Real del Día
                    </span>
                    <span className="text-xl font-black font-mono text-[#111111] tabular-nums">
                      ${consumoReal.toLocaleString('es-CO')}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="font-mono text-[10px] uppercase tracking-[0.12em] text-[#71717A] font-bold block">
                      Food Cost
                    </span>
                    <span className={`text-sm font-bold font-mono tabular-nums ${foodCostPct > 35 ? 'text-[#BE123C]' : 'text-[#15803D]'}`}>
                      {ventasDia > 0 ? `${foodCostPct.toFixed(1)}%` : '0.0%'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 bg-[#E4E4E7] gap-px">
                  <div className="bg-[#FAFAFA] px-3 py-2 flex flex-col justify-between">
                    <span className="font-mono text-[10px] text-[#52525B] uppercase">Apertura</span>
                    <span className="text-xs font-bold font-mono text-[#111111] tabular-nums">
                      ${Math.round(costoApertura).toLocaleString('es-CO')}
                    </span>
                  </div>
                  <div className="bg-[#FAFAFA] px-3 py-2 flex flex-col justify-between">
                    <span className="font-mono text-[10px] text-[#15803D] uppercase">+Traslados</span>
                    <span className="text-xs font-bold font-mono text-[#15803D] tabular-nums">
                      +${Math.round(costoTraslados).toLocaleString('es-CO')}
                    </span>
                  </div>
                  <div className="bg-[#FAFAFA] px-3 py-2 flex flex-col justify-between">
                    <span className="font-mono text-[10px] text-[#9A6700] uppercase">-Devoluc.</span>
                    <span className="text-xs font-bold font-mono text-[#9A6700] tabular-nums">
                      -${Math.round(totalDevoluciones).toLocaleString('es-CO')}
                    </span>
                  </div>
                  <div className="bg-[#FAFAFA] px-3 py-2 flex flex-col justify-between">
                    <span className="font-mono text-[10px] text-[#BE123C] uppercase">-Cierre</span>
                    <span className="text-xs font-bold font-mono text-[#BE123C] tabular-nums">
                      -${Math.round(costoCierre).toLocaleString('es-CO')}
                    </span>
                  </div>
                </div>
              </div>

              {/* -------------------------------------------------------- */}
              {/* BARRA SUPERIOR DE VISTA OPERATIVA Y SWITCHES MINIMALISTAS */}
              {/* -------------------------------------------------------- */}
              <div className="py-1 flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-zinc-100 dark:border-zinc-800/60">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-xs font-bold text-[#111111] uppercase tracking-[0.08em]">
                    {activeOperationalView === 'TRASLADOS' && 'Traslados Bodega a Cocina'}
                    {activeOperationalView === 'COCINA_APERTURA' && 'Cocina Apertura (Inventario Inicial)'}
                    {activeOperationalView === 'DEVOLUCIONES' && 'Devoluciones Cocina a Bodega'}
                    {activeOperationalView === 'COCINA_CIERRE' && 'Cocina Cierre'}
                    {activeOperationalView === 'CONSUMOS' && 'Consumos (Insumos y Productos de Venta)'}
                    {activeOperationalView === 'MERMAS' && 'Mermas (Dañados, Vencidos y Deteriorados)'}
                    {activeOperationalView === 'BODEGA' && 'Bodega General (Existencias)'}
                  </span>
                </div>

                {/* Switches Minimalistas exclusivos de la vista Traslados */}
                {activeOperationalView === 'TRASLADOS' && (
                  <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs select-none">
                    {/* Switch 1: Incluir Cocina Apertura */}
                    <label className="flex items-center gap-2 cursor-pointer group py-0.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={incluirCocinaApertura}
                        onClick={() => setIncluirCocinaApertura(!incluirCocinaApertura)}
                        className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          incluirCocinaApertura ? 'bg-slate-900' : 'bg-slate-200'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            incluirCocinaApertura ? 'translate-x-3' : 'translate-x-0'
                          }`}
                        />
                      </button>
                      <span className={`text-xs transition-colors ${incluirCocinaApertura ? 'text-slate-900 font-semibold' : 'text-slate-500'}`}>
                        Incluir Cocina Apertura
                      </span>
                    </label>

                    <div className="hidden sm:block h-4 w-px bg-slate-200" />

                    {/* Switch 2: Incluir Devoluciones */}
                    <label className="flex items-center gap-2 cursor-pointer group py-0.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={incluirDevoluciones}
                        onClick={() => setIncluirDevoluciones(!incluirDevoluciones)}
                        className={`relative inline-flex h-4 w-7 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-none ${
                          incluirDevoluciones ? 'bg-slate-900' : 'bg-slate-200'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-3 w-3 transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${
                            incluirDevoluciones ? 'translate-x-3' : 'translate-x-0'
                          }`}
                        />
                      </button>
                      <span className={`text-xs transition-colors ${incluirDevoluciones ? 'text-slate-900 font-semibold' : 'text-slate-500'}`}>
                        Incluir Devoluciones
                      </span>
                    </label>
                  </div>
                )}
              </div>



              {/* ------------------------------------------------------------------ */}
              {/* BARRA GENERAL UNIFICADA COLAPSABLE: + AÑADIR INSUMO                */}
              {/* Inicialmente muestra solo el botón + Añadir insumo en toda pestaña */}
              {/* ------------------------------------------------------------------ */}
              {!isAddingGeneralInsumo ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingGeneralInsumo(true);
                      setTimeout(() => generalSearchInputRef.current?.focus(), 60);
                    }}
                    className="w-full sm:w-auto inline-flex items-center justify-center sm:justify-start gap-2.5 px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold shadow-xs transition-all cursor-pointer"
                  >
                    <Plus className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Añadir insumo</span>
                    <span className="text-[10px] font-normal text-slate-300 bg-slate-800 px-2 py-0.5 rounded-full border border-slate-700">
                      {activeOperationalView === 'TRASLADOS' && 'Traslados'}
                      {activeOperationalView === 'COCINA_APERTURA' && 'Apertura'}
                      {activeOperationalView === 'DEVOLUCIONES' && 'Devoluciones'}
                      {activeOperationalView === 'COCINA_CIERRE' && 'Cierre'}
                      {activeOperationalView === 'CONSUMOS' && 'Consumos'}
                      {activeOperationalView === 'MERMAS' && 'Mermas'}
                      {activeOperationalView === 'BODEGA' && 'Bodega'}
                    </span>
                  </button>
                  {generalAddSuccessMsg && (
                    <div className="flex items-center gap-2 text-xs bg-emerald-50 border border-emerald-300 text-emerald-900 px-3 py-2 rounded-lg font-medium animate-fade-in shadow-2xs">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>{generalAddSuccessMsg}</span>
                    </div>
                  )}
                </div>
              ) : (
              <div className="bg-zinc-50/30 dark:bg-zinc-900/30 border border-zinc-200/80 dark:border-zinc-800 rounded-none p-4 space-y-3 relative z-30 transition-all">
                {/* Encabezado estético de la barra desplegada */}
                <div className="flex items-start sm:items-center justify-between gap-2 border-b border-zinc-200/70 dark:border-zinc-800 pb-2.5">
                  <div className="flex items-center gap-2.5">
                    <div className="w-7 h-7 rounded-none bg-[#111111] text-white flex items-center justify-center shrink-0">
                      <Plus className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-xs font-bold text-[#111111] uppercase tracking-wide flex items-center gap-2 flex-wrap">
                        <span>Añadir Insumo</span>
                        <span className="text-[10px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-none normal-case">
                          ✓ Auto-clasifica categoría
                        </span>
                      </h3>
                      <p className="text-[11px] text-zinc-500">
                        Registrando en:{' '}
                        <strong className="text-[#111111]">
                          {activeOperationalView === 'TRASLADOS' && 'Traslados Bodega a Cocina'}
                          {activeOperationalView === 'COCINA_APERTURA' && 'Cocina Apertura'}
                          {activeOperationalView === 'DEVOLUCIONES' && 'Devoluciones Cocina a Bodega'}
                          {activeOperationalView === 'COCINA_CIERRE' && 'Cocina Cierre'}
                          {activeOperationalView === 'CONSUMOS' && 'Consumos'}
                          {activeOperationalView === 'MERMAS' && 'Mermas'}
                          {activeOperationalView === 'BODEGA' && 'Bodega General'}
                        </strong>
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setIsAddingGeneralInsumo(false);
                      setIsSearchOpen(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-500 hover:text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer shrink-0"
                    title="Ocultar formulario"
                  >
                    <X className="w-4 h-4" />
                    <span className="hidden sm:inline">Cerrar</span>
                  </button>
                </div>

                {/* Formulario unificado de entrada en una sola línea responsiva */}
                <div className="flex flex-col lg:flex-row items-stretch lg:items-center gap-2">
                  {/* 1. Buscador Inteligente en todo el catálogo */}
                  <div className="relative flex-1 min-w-[260px] z-50">
                    <div className="relative flex items-center z-10">
                      <Search className="absolute left-3 w-4 h-4 text-slate-400 pointer-events-none" />
                      <input
                        ref={generalSearchInputRef}
                        type="text"
                        value={newInsumoName}
                        onChange={(e) => {
                          const val = e.target.value;
                          setNewInsumoName(val);
                          setIsSearchOpen(true);
                          const exact = effectiveGeneralCatalog.find(
                            it => (it.nombre || it.insumo || '').toLowerCase() === val.trim().toLowerCase()
                          );
                          if (exact) {
                            const price = Number(exact.costo_unitario_kg || exact.precio_total || exact.precio_neto || exact.precio_venta || 0);
                            if (price > 0) setNewInsumoPrice(price);
                            setSelectedCatalogItem(exact);
                            const units = getAllowedUnitsForInsumo(exact);
                            setAvailableUnits(units);
                            setNewInsumoUnit(units[0].value);
                          }
                        }}
                        onFocus={() => setIsSearchOpen(true)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' && !isSearchOpen) {
                            e.preventDefault();
                            addQtyInputRef.current?.focus();
                          }
                        }}
                        placeholder={
                          activeOperationalView === 'CONSUMOS'
                            ? "Buscar insumo o producto para venta (ej: Punta de anca, Gatorade, Tomate)..."
                            : "Buscar cualquier insumo (ej: Punta de anca, Tomate, Arroz, Vasos, Cerveza)..."
                        }
                        className="w-full pl-9 pr-8 py-2 bg-slate-50/70 hover:bg-white focus:bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-slate-800 focus:ring-1 focus:ring-slate-800 transition-all font-medium placeholder:text-slate-400 shadow-2xs"
                      />
                      {newInsumoName && (
                        <button
                          type="button"
                          onClick={() => {
                            setNewInsumoName('');
                            setSelectedCatalogItem(null);
                          }}
                          className="absolute right-2.5 text-slate-400 hover:text-slate-600 p-0.5 rounded cursor-pointer"
                          title="Limpiar"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>

                    {/* Backdrop invisible para cerrar dropdown al hacer clic afuera */}
                    {isSearchOpen && (
                      <div
                        className="fixed inset-0 z-40 bg-transparent"
                        onClick={() => setIsSearchOpen(false)}
                      />
                    )}

                    {/* Dropdown de Autocompletado del Catálogo con todas las categorías */}
                    {isSearchOpen && (
                      <div className="absolute left-0 top-full mt-1.5 w-full sm:w-[500px] max-h-84 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-2xl z-50 divide-y divide-slate-100 animate-fade-in ring-1 ring-slate-900/10">
                        {/* Píldoras de filtro rápido por categoría */}
                        <div className="p-2 bg-slate-50 border-b border-slate-100 flex items-center gap-1 overflow-x-auto no-scrollbar">
                          {[
                            { id: 'TODOS', label: 'Todos' },
                            { id: 'CARNES', label: '🥩 Carnes' },
                            { id: 'VERDURAS', label: '🥬 Verduras' },
                            { id: 'GRANOS', label: '🌾 Granos' },
                            { id: 'DESECHABLES', label: '📦 Desechables' },
                            { id: 'ASEO', label: '🧹 Aseo' },
                            { id: 'BEBIDAS', label: '🥤 Bebidas' },
                            { id: 'HUEVOS', label: '🥚 Lácteos/Huevos' }
                          ].map(pill => (
                            <button
                              key={pill.id}
                              type="button"
                              onMouseDown={(e) => {
                                e.preventDefault();
                                setSearchCategoryFilter(pill.id);
                              }}
                              className={`px-2 py-0.5 rounded-md whitespace-nowrap text-[10px] font-medium transition-colors ${
                                searchCategoryFilter === pill.id
                                  ? 'bg-slate-900 text-white font-semibold'
                                  : 'bg-white hover:bg-slate-200 text-slate-600 border border-slate-200'
                              }`}
                            >
                              {pill.label}
                            </button>
                          ))}
                        </div>

                        {filteredGeneralCatalog.length > 0 ? (
                          filteredGeneralCatalog.slice(0, 20).map((cItem) => {
                            const stdW = cItem.peso_estandar_porcion_kg || (cItem.peso_porc_gramos ? cItem.peso_porc_gramos / 1000 : 0);
                            return (
                              <div
                                key={cItem.id || cItem.codigo || cItem.nombre || cItem.insumo}
                                onMouseDown={() => handleSelectCatalogItem(cItem)}
                                className="p-2.5 px-3.5 hover:bg-slate-50 cursor-pointer flex items-center justify-between text-xs transition-colors"
                              >
                                <div className="flex-1 min-w-0 pr-2">
                                  <div className="font-semibold text-slate-900 flex items-center gap-1.5 truncate">
                                    <span>{cItem.nombre || cItem.insumo}</span>
                                  </div>
                                  <div className="mt-0.5">
                                    <span className={`inline-block text-[9px] px-1.5 py-0.2 rounded border font-medium uppercase tracking-wide ${getCategoryBadgeStyle(cItem.categoria)}`}>
                                      {cItem.categoria}
                                    </span>
                                  </div>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="font-mono font-medium text-slate-800 text-xs">
                                    ${(cItem.costo_unitario_kg || cItem.precio_total || 0).toLocaleString('es-CO')}/{cItem.unidad_medida || 'Kg'}
                                  </div>
                                  {stdW > 0 && (
                                    <span className="text-[9px] bg-amber-50 text-amber-700 px-1 py-0.2 rounded border border-amber-200/80">
                                      {Math.round(stdW * 1000)}g/porc
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })
                        ) : (
                          <div className="p-4 text-center text-xs text-slate-400">
                            No se encontraron insumos para &ldquo;{newInsumoName}&rdquo; en el catálogo. Puedes agregarlo escribiendo los valores y haciendo clic en Guardar.
                          </div>
                        )}

                        {/* Pie informativo */}
                        <div className="p-2 px-3.5 bg-slate-50 text-[10px] text-slate-500 border-t border-slate-100 flex items-center justify-between">
                          <span>Catálogo activo: {effectiveGeneralCatalog.length} insumos</span>
                          <span>{filteredGeneralCatalog.length} coincidencias</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* 2. Campo Cantidad con soporte para fórmulas */}
                  <div className="w-full sm:w-36 shrink-0">
                    <input
                      ref={addQtyInputRef}
                      type="text"
                      value={newInsumoQtyFormula}
                      onChange={(e) => setNewInsumoQtyFormula(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddItem();
                        }
                      }}
                      placeholder={newInsumoUnit === 'Porciones' ? 'Porciones (ej: 4)' : 'Cantidad (ej: 5 + 2)'}
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-slate-800 focus:ring-1 focus:ring-slate-800 font-mono shadow-2xs"
                    />
                  </div>

                  {/* 3. Selector de Unidad Parametrizado */}
                  <div className="w-full sm:w-28 shrink-0">
                    <select
                      value={newInsumoUnit}
                      onChange={(e) => setNewInsumoUnit(e.target.value)}
                      className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-700 focus:outline-none focus:border-slate-800 cursor-pointer shadow-2xs"
                    >
                      {availableUnits.map((u) => (
                        <option key={u.value} value={u.value}>
                          {u.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* 4. Costo Factura / Precio Venta */}
                  <div className="w-full sm:w-36 shrink-0">
                    <input
                      type="number"
                      value={newInsumoPrice}
                      onChange={(e) => setNewInsumoPrice(e.target.value === '' ? '' : Number(e.target.value))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleAddItem();
                        }
                      }}
                      placeholder={activeOperationalView === 'CONSUMOS' ? 'Precio Venta ($)' : 'Costo Unit ($)'}
                      title="Costo o precio unitario"
                      className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-slate-800 focus:ring-1 focus:ring-slate-800 font-mono shadow-2xs"
                    />
                  </div>

                  {/* 5. Si es CONSUMOS: Responsable */}
                  {activeOperationalView === 'CONSUMOS' && (
                    <div className="w-full sm:w-36 shrink-0">
                      <input
                        type="text"
                        value={consumoResponsable}
                        onChange={(e) => setConsumoResponsable(e.target.value)}
                        placeholder="Responsable (ej: Juan)"
                        className="w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 focus:outline-none focus:border-slate-800 font-sans shadow-2xs"
                      />
                    </div>
                  )}

                  {/* 6. Botones de Acción */}
                  <div className="flex items-center gap-1.5 shrink-0 justify-end">
                    <button
                      type="button"
                      onClick={() => handleAddItem()}
                      disabled={!newInsumoName.trim()}
                      className={`px-4 py-2 rounded-lg text-xs font-bold flex items-center gap-1.5 transition-all shadow-xs cursor-pointer ${
                        newInsumoName.trim()
                          ? 'bg-slate-900 hover:bg-slate-800 text-white active:scale-98'
                          : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Guardar Conteo</span>
                    </button>

                    {(newInsumoName || newInsumoQtyFormula) && (
                      <button
                        type="button"
                        onClick={() => {
                          setNewInsumoName('');
                          setNewInsumoQtyFormula('');
                          setSelectedCatalogItem(null);
                          setNewInsumoPrice('');
                          setIsSearchOpen(false);
                        }}
                        className="bg-white border border-slate-200 hover:bg-slate-100 text-slate-600 px-2.5 py-2 rounded-lg text-xs transition-colors cursor-pointer"
                        title="Limpiar campos"
                      >
                        <Eraser className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Previsualización en Vivo de Detección de Categoría y Conversión */}
                {(newInsumoName.trim() || generalParsedAddQty > 0 || Number(newInsumoPrice) > 0) && (
                  <div className="flex items-center gap-2.5 text-xs bg-slate-50 border border-slate-200/90 px-3 py-2 rounded-lg font-mono flex-wrap animate-fade-in">
                    {/* Badge de Detección de Categoría Automática */}
                    {generalPreviewCategory && (
                      <div className="flex items-center gap-1.5">
                        <span className="text-[11px] font-sans font-medium text-slate-500">Se ubicará en:</span>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider border shadow-2xs ${getCategoryBadgeStyle(generalPreviewCategory.catNameToSave)}`}>
                          {generalPreviewCategory.catNameToSave}
                        </span>
                      </div>
                    )}

                    {generalParsedAddQty > 0 && (
                      <>
                        <span className="text-slate-300">•</span>
                        <span className="text-slate-700">
                          Cantidad: <strong>{generalParsedAddQty} {newInsumoUnit}</strong>
                          {generalSelectedUnitOpt && generalSelectedUnitOpt.baseUnit !== newInsumoUnit && (
                            <span className="text-slate-500 text-[11px] ml-1">
                              (= {generalConvertedBaseQty} {generalSelectedUnitOpt.baseUnit})
                            </span>
                          )}
                        </span>
                      </>
                    )}

                    {Number(newInsumoPrice) > 0 && (
                      <>
                        <span className="text-slate-300">•</span>
                        <span className="text-slate-700">
                          {activeOperationalView === 'CONSUMOS' ? 'Precio Unit:' : 'Costo Unit:'}{' '}
                          <strong>${Number(newInsumoPrice).toLocaleString('es-CO')}</strong>
                        </span>
                        <span className="text-slate-300">•</span>
                        <span className="text-emerald-800 font-bold bg-emerald-100/90 px-2 py-0.5 rounded border border-emerald-300 shadow-2xs">
                          Subtotal: ${generalEstimatedCost.toLocaleString('es-CO')} COP
                        </span>
                      </>
                    )}

                    {newInsumoUnit === 'Porciones' && (
                      <span className="text-amber-700 text-[10px] font-sans ml-auto">
                        ({generalParsedAddQty} porciones calculadas según ficha técnica)
                      </span>
                    )}
                  </div>
                )}

                {/* Banner Temporal de Notificación de Guardado Exitoso */}
                {generalAddSuccessMsg && (
                  <div className="flex items-center gap-2 text-xs bg-emerald-50 border border-emerald-300 text-emerald-900 px-3 py-2 rounded-lg font-medium animate-fade-in shadow-2xs">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{generalAddSuccessMsg}</span>
                  </div>
                )}
              </div>
              )}

              {/* Barra de utilidades y listado filtrado (solo categorías con >= 1 registro) */}
              {(() => {
                const baseCategories =
                  activeOperationalView === 'CONSUMOS'
                    ? (() => {
                        const existingInsumos = activeSheet.categories.find(
                          (c) =>
                            c.id === 'consumos_insumos' ||
                            c.name.toLowerCase().includes('insumos y carne')
                        );
                        const existingProds = activeSheet.categories.find(
                          (c) =>
                            c.id === 'consumos_productos' ||
                            c.name.toLowerCase().includes('productos para la venta')
                        );
                        return [
                          existingInsumos || {
                            id: 'consumos_insumos',
                            name: 'Consumido del Catálogo de Insumos y Carne',
                            items: [],
                            subtotal: 0,
                            itemsCount: 0,
                          },
                          existingProds || {
                            id: 'consumos_productos',
                            name: 'Consumido de Productos para la Venta',
                            items: [],
                            subtotal: 0,
                            itemsCount: 0,
                          },
                        ];
                      })()
                    : activeSheet.categories.filter(
                        (cat) =>
                          cat.id !== 'consumos_insumos' &&
                          cat.id !== 'consumos_productos' &&
                          !cat.name.toLowerCase().includes('consumido')
                      );

                const visibleCategoriesForView = baseCategories
                  .map((cat) => {
                    const displayItems = cat.items.filter((it) => {
                      const m = getItemMetricsForView(it);
                      if (activeOperationalView === 'TRASLADOS') {
                        if (!incluirCocinaApertura) {
                          return m.hasEntries && m.qty > 0;
                        }
                        return m.hasEntries;
                      }
                      return m.hasEntries;
                    });
                    const catViewTotal = displayItems.reduce(
                      (acc, it) => acc + getItemMetricsForView(it).total,
                      0
                    );
                    return { cat, displayItems, catViewTotal };
                  })
                  .filter((entry) => entry.displayItems.length >= 1);

                if (visibleCategoriesForView.length === 0) {
                  return null;
                }

                return (
                  <div className="space-y-5">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                        Categorías de Insumos ({visibleCategoriesForView.length})
                      </span>
                      <div className="flex items-center gap-2 text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            const next: Record<string, boolean> = {};
                            visibleCategoriesForView.forEach(({ cat }) => {
                              next[cat.id] = false;
                            });
                            setCollapsedCategories(next);
                          }}
                          className="text-[11px] text-blue-600 hover:text-blue-800 font-medium hover:underline cursor-pointer"
                        >
                          Expandir todas
                        </button>
                        <span className="text-slate-300">|</span>
                        <button
                          type="button"
                          onClick={() => {
                            const next: Record<string, boolean> = {};
                            visibleCategoriesForView.forEach(({ cat }) => {
                              next[cat.id] = true;
                            });
                            setCollapsedCategories(next);
                          }}
                          className="text-[11px] text-slate-500 hover:text-slate-700 font-medium hover:underline cursor-pointer"
                        >
                          Colapsar todas
                        </button>
                      </div>
                    </div>

                    {visibleCategoriesForView.map(({ cat, displayItems, catViewTotal }) => {
                      const isCollapsed = Boolean(collapsedCategories[cat.id]);

                      return (
                        <div
                          key={cat.id}
                          className="bg-transparent transition-all relative z-0"
                        >
                          {/* Encabezado de Categoría Interactivo con Expandir/Contraer */}
                          <div
                            onClick={() => toggleCategoryCollapse(cat.id)}
                            className="pb-2 px-1 flex items-center justify-between border-b border-zinc-200/80 dark:border-zinc-800 hover:bg-zinc-50/70 transition-colors cursor-pointer select-none"
                    >
                      <div className="flex items-center gap-2">
                        <span className={`text-[10px] text-zinc-500 transition-transform duration-200 inline-block ${isCollapsed ? '-rotate-90' : 'rotate-0'}`}>
                          ▼
                        </span>
                        <h2 className="font-mono text-xs font-bold text-[#111111] uppercase tracking-[0.08em]">
                          {cat.name}
                        </h2>
                        <span className="text-[10px] bg-slate-200 text-slate-700 px-1.5 py-0.2 rounded-full font-medium">
                          {displayItems.length}
                        </span>
                        {isCollapsed && (
                          <span className="text-[10px] text-slate-400 font-normal italic">
                            (contraído - clic para ver insumos)
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-semibold text-slate-700">
                        Subtotal: <span className="font-bold text-slate-900">${catViewTotal.toLocaleString('es-CO')}</span>
                      </div>
                    </div>

                    {!isCollapsed && (
                      <>
                    {/* Encabezado de Columnas */}
                    <div className="hidden sm:grid grid-cols-12 gap-2 py-2 px-1 border-b border-zinc-100 dark:border-zinc-800/60 text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                      <div className="col-span-6">Insumo / Producto</div>
                      <div className="col-span-2 text-right">Cantidad</div>
                      <div className="col-span-2 text-right">
                        {cat.id === 'consumos_productos' ? 'Precio Venta' : 'Costo Factura'}
                      </div>
                      <div className="col-span-2 text-right">Subtotal</div>
                    </div>

                    {/* Filas de Insumos */}
                    <div className="divide-y divide-slate-100">
                      {displayItems.map((item) => {
                        const metrics = getItemMetricsForView(item);

                        return (
                          <div key={item.id} className="transition-colors hover:bg-slate-50/80">
                            {/* VISTA MÓVIL (< sm): Tarjeta Nativa Touch de Alta Densidad */}
                            <div className="sm:hidden p-3 active:bg-slate-100 transition-colors">
                              <div className="flex items-start justify-between gap-2.5">
                                {/* Columna Izquierda: Nombre, Categoría y Badges */}
                                <div 
                                  className="flex-1 min-w-0 cursor-pointer touch-manipulation"
                                  onClick={() => handleOpenInsumoManager(cat.id, cat.name, item)}
                                >
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-slate-900 text-xs leading-snug">
                                      {item.name}
                                    </span>
                                    {item.isInitialInventory && activeOperationalView === 'TRASLADOS' && incluirCocinaApertura && (
                                      <span className="text-[9px] bg-slate-100 text-slate-600 px-1 py-0.2 rounded border border-slate-200 shrink-0 font-medium">
                                        Apertura
                                      </span>
                                    )}
                                  </div>

                                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mt-1 font-mono">
                                    {item.sourceInvoice ? (
                                      <div className="relative group/inv inline-block" onClick={(e) => e.stopPropagation()}>
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setOpenInvoiceTooltipId((prev) => (prev === `m-${item.id}` ? null : `m-${item.id}`));
                                          }}
                                          className="cursor-pointer touch-manipulation underline decoration-dotted decoration-orange-400 text-slate-700 font-semibold active:text-orange-600"
                                        >
                                          ${item.unitPrice.toLocaleString('es-CO')}/{item.unit}
                                        </button>
                                        <div
                                          className={`${
                                            openInvoiceTooltipId === `m-${item.id}` ? 'block' : 'hidden group-hover/inv:block'
                                          } absolute left-0 bottom-full pb-1.5 z-50 w-64`}
                                        >
                                          <div className="bg-slate-900 text-white rounded-lg p-2.5 shadow-xl border border-slate-700 text-[11px] font-sans leading-relaxed">
                                            <div className="flex items-center justify-between gap-2 border-b border-slate-700 pb-1 mb-1">
                                              <span className="text-slate-400 font-medium">Factura:</span>
                                              <div className="flex items-center gap-2">
                                                <a
                                                  href={`/compras?factura=${encodeURIComponent(item.sourceInvoice.numeroFactura)}&fecha=${encodeURIComponent(item.sourceInvoice.fecha)}`}
                                                  target="_blank"
                                                  rel="noopener noreferrer"
                                                  onClick={(e) => e.stopPropagation()}
                                                  className="text-orange-400 hover:text-orange-300 font-bold underline"
                                                >
                                                  {item.sourceInvoice.numeroFactura} ↗
                                                </a>
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    setOpenInvoiceTooltipId(null);
                                                  }}
                                                  className="text-slate-400 hover:text-white px-1 leading-none cursor-pointer"
                                                  aria-label="Cerrar"
                                                >
                                                  ✕
                                                </button>
                                              </div>
                                            </div>
                                            <div className="flex justify-between gap-2">
                                              <span className="text-slate-400">Fecha:</span>
                                              <span className="font-mono">{item.sourceInvoice.fecha}</span>
                                            </div>
                                            <div className="flex justify-between gap-2">
                                              <span className="text-slate-400">Proveedor:</span>
                                              <span className="truncate max-w-[140px]" title={item.sourceInvoice.proveedor}>{item.sourceInvoice.proveedor}</span>
                                            </div>
                                            <div className="flex justify-between gap-2 mt-0.5 pt-1 border-t border-slate-800">
                                              <span className="text-slate-400">Costo Unit.:</span>
                                              <span className="font-mono font-bold text-emerald-400">
                                                ${item.sourceInvoice.costoUnitario.toLocaleString('es-CO')} /{item.sourceInvoice.unidad}
                                              </span>
                                            </div>
                                          </div>
                                        </div>
                                      </div>
                                    ) : (
                                      <span>${item.unitPrice.toLocaleString('es-CO')}/{item.unit}</span>
                                    )}
                                    <span>•</span>
                                    <span className="text-slate-600 font-medium underline decoration-dotted">
                                      {metrics.filteredRegs.length} {metrics.filteredRegs.length === 1 ? 'reg' : 'regs'}
                                    </span>
                                  </div>
                                </div>

                                {/* Columna Derecha: Cantidad Destacada, Subtotal y Botón Eliminar */}
                                <div className="shrink-0 flex items-center gap-2">
                                  <div 
                                    className="text-right cursor-pointer touch-manipulation"
                                    onClick={() => handleOpenInsumoManager(cat.id, cat.name, item)}
                                  >
                                    <div className="text-xs font-black text-slate-900 font-mono bg-slate-100 px-2 py-0.5 rounded-md inline-block">
                                      {metrics.qty} <span className="text-[10px] font-bold text-slate-600">{item.unit}</span>
                                    </div>
                                    {item.equivNote && item.unit === 'Kg' && (
                                      <div className="text-[10px] text-slate-400 font-mono">({item.equivNote})</div>
                                    )}
                                    <div className="text-xs font-bold font-mono text-slate-900 mt-0.5">
                                      ${metrics.total.toLocaleString('es-CO')}
                                    </div>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      handleDeleteItem(cat.id, item.id);
                                    }}
                                    className="text-slate-400 hover:text-rose-600 active:scale-90 p-1.5 rounded-md hover:bg-rose-50 transition-all cursor-pointer touch-manipulation"
                                    title="Eliminar insumo"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            </div>

                            {/* VISTA DESKTOP (>= sm): Tabla Grid de 12 Columnas */}
                            <div className="hidden sm:grid sm:grid-cols-12 gap-2 p-2.5 px-4 items-center text-xs">
                              {/* Nombre Clicable - Abre Administrador Lateral */}
                              <div className="sm:col-span-6 flex items-center gap-2 min-w-0">
                                <button
                                  type="button"
                                  onClick={() => handleOpenInsumoManager(cat.id, cat.name, item)}
                                  className="text-left font-semibold text-slate-900 hover:text-orange-600 flex items-center gap-2 transition-colors group cursor-pointer truncate"
                                  title="Click para ver desglose de registros e ingresar más cantidades"
                                >
                                  <span className="group-hover:underline truncate">{item.name}</span>
                                  <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 text-slate-600 group-hover:bg-orange-50 group-hover:text-orange-700 transition-colors shrink-0">
                                    {metrics.filteredRegs.length} {metrics.filteredRegs.length === 1 ? 'registro' : 'registros'}
                                  </span>
                                </button>
                                {item.isInitialInventory && activeOperationalView === 'TRASLADOS' && incluirCocinaApertura && (
                                  <span className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.2 rounded border border-slate-200 shrink-0">
                                    Apertura
                                  </span>
                                )}
                              </div>

                              {/* Cantidad y Unidad */}
                              <div className="sm:col-span-2 sm:text-right font-medium text-slate-900 font-mono">
                                <div>{metrics.qty} {item.unit}</div>
                                {item.equivNote && item.unit === 'Kg' && (
                                  <div className="text-[10px] text-slate-400 font-normal">({item.equivNote})</div>
                                )}
                              </div>

                              {/* Costo Factura */}
                              <div className="sm:col-span-2 sm:text-right text-slate-600 font-mono">
                                {item.sourceInvoice ? (
                                  <div className="relative group/inv inline-block" onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setOpenInvoiceTooltipId((prev) => (prev === `d-${item.id}` ? null : `d-${item.id}`));
                                      }}
                                      className="cursor-pointer underline decoration-dotted decoration-orange-400 hover:text-slate-900 transition-colors"
                                    >
                                      ${item.unitPrice.toLocaleString('es-CO')} /{item.unit}
                                    </button>
                                    <div
                                      className={`${
                                        openInvoiceTooltipId === `d-${item.id}` ? 'block' : 'hidden group-hover/inv:block'
                                      } absolute right-0 bottom-full pb-1.5 z-50 w-64 text-left`}
                                    >
                                      <div className="bg-slate-900 text-white rounded-lg p-2.5 shadow-xl border border-slate-700 text-[11px] font-sans leading-relaxed">
                                        <div className="flex items-center justify-between gap-2 border-b border-slate-700 pb-1 mb-1">
                                          <span className="text-slate-400 font-medium">Factura:</span>
                                          <a
                                            href={`/compras?factura=${encodeURIComponent(item.sourceInvoice.numeroFactura)}&fecha=${encodeURIComponent(item.sourceInvoice.fecha)}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            onClick={(e) => e.stopPropagation()}
                                            className="text-orange-400 hover:text-orange-300 font-bold underline"
                                          >
                                            {item.sourceInvoice.numeroFactura} ↗
                                          </a>
                                        </div>
                                        <div className="flex justify-between gap-2">
                                          <span className="text-slate-400">Fecha:</span>
                                          <span className="font-mono">{item.sourceInvoice.fecha}</span>
                                        </div>
                                        <div className="flex justify-between gap-2">
                                          <span className="text-slate-400">Proveedor:</span>
                                          <span className="truncate max-w-[140px]" title={item.sourceInvoice.proveedor}>{item.sourceInvoice.proveedor}</span>
                                        </div>
                                        <div className="flex justify-between gap-2 mt-0.5 pt-1 border-t border-slate-800">
                                          <span className="text-slate-400">Costo Unit.:</span>
                                          <span className="font-mono font-bold text-emerald-400">
                                            ${item.sourceInvoice.costoUnitario.toLocaleString('es-CO')} /{item.sourceInvoice.unidad}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                  </div>
                                ) : (
                                  <span>${item.unitPrice.toLocaleString('es-CO')} /{item.unit}</span>
                                )}
                              </div>

                              {/* Subtotal y Eliminar */}
                              <div className="sm:col-span-2 flex items-center justify-between sm:justify-end gap-3">
                                <span className="font-semibold text-slate-900 font-mono">
                                  ${metrics.total.toLocaleString('es-CO')}
                                </span>
                                <button
                                  onClick={() => handleDeleteItem(cat.id, item.id)}
                                  className="text-slate-400 hover:text-rose-600 p-1 rounded hover:bg-rose-50 transition-colors cursor-pointer"
                                  title="Eliminar insumo"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                    </div>
                      </>
                    )}
                  </div>
                      );
                    })}
                  </div>
                );
              })()}
            </div>

            {/* Columna Derecha: Contenedor de Liquidaciones y Enlaces de Navegación */}
            <aside className="w-full lg:w-80 xl:w-88 shrink-0 space-y-4 lg:sticky lg:top-4">
              <div className="bg-white border border-zinc-200/80 dark:border-zinc-800 rounded-none p-5 space-y-5">
                {/* Encabezado: LIQUIDACIÓN COCINA DEL DIA */}
                <div className="border-b border-zinc-200/80 dark:border-zinc-800 pb-2.5">
                  <h3 className="font-mono text-xs font-bold text-[#111111] uppercase tracking-[0.08em]">
                    LIQUIDACIÓN COCINA DEL DÍA
                  </h3>
                </div>

                {/* Cifras Operativas Linkeadas a sus respectivas hojas */}
                <div className="space-y-1.5 text-xs">
                  {/* 1. Costo Cocina Apertura (Linkeado) */}
                  <button
                    type="button"
                    onClick={() => setActiveOperationalView('COCINA_APERTURA')}
                    className={`w-full text-left py-1.5 px-2 rounded transition-colors flex items-center justify-between cursor-pointer ${
                      activeOperationalView === 'COCINA_APERTURA'
                        ? 'bg-slate-100 text-slate-950 font-bold'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <span className={activeOperationalView === 'COCINA_APERTURA' ? 'underline' : ''}>
                      Costo Cocina Apertura :
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-slate-900">
                        ${costoApertura.toLocaleString('es-CO')}
                      </span>
                      {activeOperationalView === 'COCINA_APERTURA' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-900" />
                      )}
                    </div>
                  </button>

                  {/* 2. Costo Movimientos a Cocina (suma) (Linkeado) */}
                  <button
                    type="button"
                    onClick={() => setActiveOperationalView('TRASLADOS')}
                    className={`w-full text-left py-1.5 px-2 rounded transition-colors flex items-center justify-between cursor-pointer ${
                      activeOperationalView === 'TRASLADOS'
                        ? 'bg-slate-100 text-slate-950 font-bold'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <span className={activeOperationalView === 'TRASLADOS' ? 'underline' : ''}>
                      Costo Movimientos a Cocina :
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-emerald-700">
                        +${costoTraslados.toLocaleString('es-CO')}
                      </span>
                      {activeOperationalView === 'TRASLADOS' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-900" />
                      )}
                    </div>
                  </button>

                  {/* 3. Costo Devoluciones a Bodega (resta) (Linkeado) */}
                  <button
                    type="button"
                    onClick={() => setActiveOperationalView('DEVOLUCIONES')}
                    className={`w-full text-left py-1.5 px-2 rounded transition-colors flex items-center justify-between cursor-pointer ${
                      activeOperationalView === 'DEVOLUCIONES'
                        ? 'bg-slate-100 text-slate-950 font-bold'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <span className={activeOperationalView === 'DEVOLUCIONES' ? 'underline' : ''}>
                      Costo Devoluciones a Bodega :
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-amber-700">
                        -${totalDevoluciones.toLocaleString('es-CO')}
                      </span>
                      {activeOperationalView === 'DEVOLUCIONES' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-900" />
                      )}
                    </div>
                  </button>

                  {/* 4. Costo Cocina Cierre (resta) (Linkeado) */}
                  <button
                    type="button"
                    onClick={() => setActiveOperationalView('COCINA_CIERRE')}
                    className={`w-full text-left py-1.5 px-2 rounded transition-colors flex items-center justify-between cursor-pointer ${
                      activeOperationalView === 'COCINA_CIERRE'
                        ? 'bg-slate-100 text-slate-950 font-bold'
                        : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                    }`}
                  >
                    <span className={activeOperationalView === 'COCINA_CIERRE' ? 'underline' : ''}>
                      Costo Cocina Cierre :
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-blue-700">
                        -${costoCierre.toLocaleString('es-CO')}
                      </span>
                      {activeOperationalView === 'COCINA_CIERRE' && (
                        <span className="w-1.5 h-1.5 rounded-full bg-slate-900" />
                      )}
                    </div>
                  </button>

                  {/* 5. Costo Consumos (suma) (Linkeado) */}
                  <button
                    type="button"
                    onClick={() => setActiveOperationalView('CONSUMOS')}
                    className={`w-full text-left py-1.5 px-2 rounded-none transition-colors flex items-center justify-between cursor-pointer ${
                      activeOperationalView === 'CONSUMOS'
                        ? 'bg-zinc-100 text-[#111111] font-bold'
                        : 'text-zinc-600 hover:text-[#111111] hover:bg-zinc-50'
                    }`}
                  >
                    <span className={activeOperationalView === 'CONSUMOS' ? 'underline' : ''}>
                      Costo Consumos :
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-purple-700 tabular-nums">
                        +${costoConsumos.toLocaleString('es-CO')}
                      </span>
                      {activeOperationalView === 'CONSUMOS' && (
                        <span className="w-1.5 h-1.5 bg-[#111111]" />
                      )}
                    </div>
                  </button>

                  {/* 6. Costo Mermas (suma al costo) (Linkeado) */}
                  <button
                    type="button"
                    data-testid="liquidacion-mermas-btn"
                    onClick={() => setActiveOperationalView('MERMAS')}
                    className={`w-full text-left py-1.5 px-2 rounded-none transition-colors flex items-center justify-between cursor-pointer ${
                      activeOperationalView === 'MERMAS'
                        ? 'bg-zinc-100 text-[#111111] font-bold'
                        : 'text-zinc-600 hover:text-[#111111] hover:bg-zinc-50'
                    }`}
                  >
                    <span className={activeOperationalView === 'MERMAS' ? 'underline' : ''}>
                      Costo Mermas :
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono font-medium text-rose-700 tabular-nums">
                        +${costoMermas.toLocaleString('es-CO')}
                      </span>
                      {activeOperationalView === 'MERMAS' && (
                        <span className="w-1.5 h-1.5 bg-[#111111]" />
                      )}
                    </div>
                  </button>

                  {/* Costo Consumo Real Total */}
                  <div className="flex items-center justify-between bg-zinc-50/80 dark:bg-zinc-900/50 px-3 py-2.5 border-t border-zinc-200/70 dark:border-zinc-800 my-2">
                    <span className="font-bold text-[#111111]">Costo Consumo Real :</span>
                    <span className="font-mono font-black text-[#111111] text-sm tabular-nums">
                      ${consumoReal.toLocaleString('es-CO')} <span className="text-[10px] text-zinc-500 font-sans font-normal">(Total)</span>
                    </span>
                  </div>

                  {/* Ventas del Día */}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-zinc-600">Total de Ventas del día :</span>
                    <span className="font-mono font-medium text-[#111111] tabular-nums">
                      ${ventasDia.toLocaleString('es-CO')}
                    </span>
                  </div>

                  {/* Rendimiento */}
                  <div className="flex items-center justify-between pt-2 border-t border-zinc-200/70 dark:border-zinc-800">
                    <span className="font-bold text-[#111111]">Rendimiento :</span>
                    <span className={`font-mono font-bold tabular-nums ${rendimientoDia >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {rendimientoDia >= 0 ? '+$' : '-$'}{Math.abs(rendimientoDia).toLocaleString('es-CO')} COP
                    </span>
                  </div>

                  {/* Food Cost */}
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-zinc-600">Food Cost :</span>
                    <span className={`font-mono font-semibold tabular-nums ${foodCostPct <= 35 ? 'text-emerald-700' : foodCostPct <= 45 ? 'text-amber-700' : 'text-rose-600'}`}>
                      {foodCostPct.toFixed(1)}%
                    </span>
                  </div>
                </div>

                {/* LIQUIDACIÓN BODEGA DEL DIA */}
                <div className="border-t border-zinc-200/80 dark:border-zinc-800 pt-3">
                  <div className="mb-2">
                    <h3 className="font-mono text-xs font-bold text-[#111111] uppercase tracking-[0.08em]">
                      LIQUIDACIÓN BODEGA DEL DÍA
                    </h3>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    {/* Bodega General unificada */}
                    <button
                      type="button"
                      data-testid="liquidacion-bodega-btn"
                      onClick={() => setActiveOperationalView('BODEGA')}
                      className={`w-full text-left py-1.5 px-2 rounded-none transition-colors flex items-center justify-between cursor-pointer ${
                        activeOperationalView === 'BODEGA'
                          ? 'bg-zinc-100 text-[#111111] font-bold'
                          : 'text-zinc-600 hover:text-[#111111] hover:bg-zinc-50'
                      }`}
                    >
                      <span className={activeOperationalView === 'BODEGA' ? 'underline' : ''}>
                        Existencias Bodega :
                      </span>
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono font-bold text-[#111111] tabular-nums">
                          ${costoBodegaTotal.toLocaleString('es-CO')}
                        </span>
                        {activeOperationalView === 'BODEGA' && (
                          <span className="w-1.5 h-1.5 bg-[#111111]" />
                        )}
                      </div>
                    </button>
                  </div>
                </div>
              </div>
            </aside>

          </div>
        </div>
      )}
    </div>

      {/* ============================================================ */}
      {/* 3. MODAL: "+ NUEVA HOJA DE COSTEO" (Sobrio)                  */}
      {/* ============================================================ */}
      {isModalOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4">
          <div 
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-0 transition-opacity animate-in fade-in duration-200"
            onClick={() => setIsModalOpen(false)}
          />
          <div 
            className="relative z-10 isolate bg-white rounded-xl max-w-md w-full p-5 shadow-2xl border border-slate-200/90 animate-in fade-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3 mb-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Nueva Hoja de Costeo</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Elige la fecha para generar el documento oficial.
                </p>
              </div>
              <button
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 p-1"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateSheet} className="space-y-4">
              {/* Selector de Fecha */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Fecha de la Operación:
                </label>
                <input
                  type="date"
                  value={newDate}
                  onChange={(e) => setNewDate(e.target.value)}
                  className="w-full px-3 py-2 bg-white border border-slate-300 rounded-md text-xs font-medium text-slate-900 focus:outline-none focus:border-slate-500"
                  required
                />
              </div>

              {/* Título Autogenerado */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase mb-1">
                  Título de la Hoja:
                </label>
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md text-xs font-medium text-slate-800">
                  {formatDateToTitle(newDate)}
                </div>
              </div>

              {/* Sección Condicional: Importar Cierres del Día Anterior */}
              <div className="space-y-2 pt-1 border-t border-slate-100">
                {prevCierreStatus.loading && (
                  <div className="flex items-center gap-2 text-xs text-slate-500 py-1">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-orange-500" />
                    <span>Verificando cierres del día anterior ({prevCierreStatus.prevDate})...</span>
                  </div>
                )}

                {/* Checkbox 1: Importar Cierre de Cocina (Solo si hay cierre de cocina registrado en el día anterior) */}
                {!prevCierreStatus.loading && prevCierreStatus.hasCocinaCierre && (
                  <label className="flex items-start gap-2.5 cursor-pointer p-2.5 rounded-lg bg-orange-50/70 border border-orange-200/80 hover:bg-orange-100/60 transition-colors">
                    <input
                      type="checkbox"
                      checked={importCocinaCierre}
                      onChange={(e) => setImportCocinaCierre(e.target.checked)}
                      className="mt-0.5 rounded border-orange-300 text-orange-600 focus:ring-orange-500 cursor-pointer"
                    />
                    <div className="text-xs select-none">
                      <span className="font-semibold text-slate-900 block leading-tight">
                        Importar cierre de cocina del día anterior ({prevCierreStatus.prevDate})
                      </span>
                      <span className="text-[11px] text-slate-600 block mt-0.5 leading-snug">
                        Ingresa como inventario que amanece en cocina ({prevCierreStatus.cocinaCount} insumos contados).
                      </span>
                    </div>
                  </label>
                )}

                {/* Checkbox 2: Importar Cierre de Bodega (Solo si hay insumos contados en cierre de bodega del día anterior) */}
                {!prevCierreStatus.loading && prevCierreStatus.hasBodegaCierre && (
                  <label className="flex items-start gap-2.5 cursor-pointer p-2.5 rounded-lg bg-emerald-50/70 border border-emerald-200/80 hover:bg-emerald-100/60 transition-colors">
                    <input
                      type="checkbox"
                      checked={importBodegaCierre}
                      onChange={(e) => setImportBodegaCierre(e.target.checked)}
                      className="mt-0.5 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    />
                    <div className="text-xs select-none">
                      <span className="font-semibold text-slate-900 block leading-tight">
                        Importar cierre de bodega del día anterior ({prevCierreStatus.prevDate})
                      </span>
                      <span className="text-[11px] text-slate-600 block mt-0.5 leading-snug">
                        Ingresa como inventario inicial en bodega ({prevCierreStatus.bodegaCount} insumos contados).
                      </span>
                    </div>
                  </label>
                )}

                {/* Mensaje informativo si el día anterior NO tiene ningún cierre diligenciado */}
                {!prevCierreStatus.loading && !prevCierreStatus.hasCocinaCierre && !prevCierreStatus.hasBodegaCierre && (
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                    <p className="font-semibold text-slate-700">Sin inventario de cierre previo</p>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
                      El día inmediatamente anterior ({prevCierreStatus.prevDate}) no tiene inventario de cierre de cocina ni de bodega diligenciado. La nueva hoja iniciará sin existencias arrastradas.
                    </p>
                  </div>
                )}
              </div>

              {/* Botones de Acción */}
              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={isCreatingSheet}
                  onClick={() => setIsModalOpen(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 rounded-md transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isCreatingSheet}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 disabled:bg-slate-400 rounded-md transition-colors shadow-2xs flex items-center gap-1.5"
                >
                  {isCreatingSheet ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Creando y sincronizando...</span>
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      <span>Crear y Abrir Hoja</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Confirmación para Limpiar / Resetear Hoja con Checkboxes */}
      {isClearModalOpen && activeSheet && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-4">
          <div 
            className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-0 transition-opacity animate-in fade-in duration-200"
            onClick={() => setIsClearModalOpen(false)}
          />
          <div 
            className="relative z-10 isolate bg-white rounded-xl shadow-2xl border border-slate-200/90 w-full max-w-lg max-h-[85vh] overflow-y-auto p-4 sm:p-5 space-y-4 animate-in fade-in zoom-in-95 duration-200"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div className="flex-1">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900">Limpiar Hoja de Costeo</h3>
                  <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                    {activeSheet.dateStr}
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Selecciona cuál o cuáles hojas deseas vaciar para la fecha <strong>{activeSheet.dateStr}</strong>:
                </p>
              </div>
            </div>

            {/* Selector rápido: Marcar / Desmarcar todas */}
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="text-slate-500 font-medium">Hojas a eliminar:</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setClearSheetsSelection({ apertura: true, movimientos: true, devoluciones: true, cierre: true, bodegaApertura: true, bodegaCierre: true })}
                  className="text-[11px] text-blue-600 hover:text-blue-800 font-medium cursor-pointer hover:underline"
                >
                  Seleccionar todas
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setClearSheetsSelection({ apertura: false, movimientos: false, devoluciones: false, cierre: false, bodegaApertura: false, bodegaCierre: false })}
                  className="text-[11px] text-slate-500 hover:text-slate-700 font-medium cursor-pointer hover:underline"
                >
                  Deseleccionar todas
                </button>
              </div>
            </div>

            {/* Listado de Checkboxes de Hojas */}
            <div className="space-y-2 border border-slate-200 rounded-lg p-2.5 bg-slate-50/50">
              {/* 1. Cocina Apertura */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                clearSheetsSelection.apertura
                  ? 'bg-rose-50/70 border-rose-200 text-rose-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={clearSheetsSelection.apertura}
                    onChange={(e) => setClearSheetsSelection(prev => ({ ...prev, apertura: e.target.checked }))}
                    className="w-4 h-4 rounded text-rose-600 border-slate-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Cocina Apertura</span>
                    <span className="text-[10px] text-slate-500">Inventario inicial con el que amaneció cocina</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.apertura.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.apertura.count} registros
                  </span>
                </div>
              </label>

              {/* 2. Cocina Movimientos */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                clearSheetsSelection.movimientos
                  ? 'bg-rose-50/70 border-rose-200 text-rose-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={clearSheetsSelection.movimientos}
                    onChange={(e) => setClearSheetsSelection(prev => ({ ...prev, movimientos: e.target.checked }))}
                    className="w-4 h-4 rounded text-rose-600 border-slate-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Cocina Movimientos</span>
                    <span className="text-[10px] text-slate-500">Traslados de insumos bajados de Bodega a Cocina</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.movimientos.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.movimientos.count} registros
                  </span>
                </div>
              </label>

              {/* 3. Cocina Devoluciones */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                clearSheetsSelection.devoluciones
                  ? 'bg-rose-50/70 border-rose-200 text-rose-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={clearSheetsSelection.devoluciones}
                    onChange={(e) => setClearSheetsSelection(prev => ({ ...prev, devoluciones: e.target.checked }))}
                    className="w-4 h-4 rounded text-rose-600 border-slate-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Cocina Devoluciones</span>
                    <span className="text-[10px] text-slate-500">Devoluciones de insumos devueltos de Cocina a Bodega</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.devoluciones.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.devoluciones.count} registros
                  </span>
                </div>
              </label>

              {/* 4. Cocina Cierre */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                clearSheetsSelection.cierre
                  ? 'bg-rose-50/70 border-rose-200 text-rose-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={clearSheetsSelection.cierre}
                    onChange={(e) => setClearSheetsSelection(prev => ({ ...prev, cierre: e.target.checked }))}
                    className="w-4 h-4 rounded text-rose-600 border-slate-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Cocina Cierre</span>
                    <span className="text-[10px] text-slate-500">Inventario físico final de cierre de cocina</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.cierre.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.cierre.count} registros
                  </span>
                </div>
              </label>

              {/* 5. Bodega Apertura */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                clearSheetsSelection.bodegaApertura
                  ? 'bg-rose-50/70 border-rose-200 text-rose-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={clearSheetsSelection.bodegaApertura}
                    onChange={(e) => setClearSheetsSelection(prev => ({ ...prev, bodegaApertura: e.target.checked }))}
                    className="w-4 h-4 rounded text-rose-600 border-slate-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Bodega Apertura</span>
                    <span className="text-[10px] text-slate-500">Inventario inicial con el que amaneció bodega general</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.bodegaApertura.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.bodegaApertura.count} registros
                  </span>
                </div>
              </label>

              {/* 6. Bodega Cierre */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                clearSheetsSelection.bodegaCierre
                  ? 'bg-rose-50/70 border-rose-200 text-rose-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={clearSheetsSelection.bodegaCierre}
                    onChange={(e) => setClearSheetsSelection(prev => ({ ...prev, bodegaCierre: e.target.checked }))}
                    className="w-4 h-4 rounded text-rose-600 border-slate-300 focus:ring-rose-500 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Bodega Cierre</span>
                    <span className="text-[10px] text-slate-500">Inventario físico final de cierre de bodega general</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.bodegaCierre.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.bodegaCierre.count} registros
                  </span>
                </div>
              </label>
            </div>

            {/* Aviso de seguridad */}
            <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200/80 p-2.5 rounded-md leading-relaxed">
              <strong>Aviso:</strong> Solo se borrarán de la base de datos las hojas que mantengas seleccionadas. Las no seleccionadas permanecerán intactas.
            </p>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={isResettingSheet}
                onClick={() => setIsClearModalOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isResettingSheet || Object.values(clearSheetsSelection).filter(Boolean).length === 0}
                onClick={handleResetActiveSheet}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 disabled:bg-slate-300 disabled:cursor-not-allowed rounded-md transition-colors shadow-2xs flex items-center gap-1.5 cursor-pointer"
              >
                {isResettingSheet ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Limpiando base de datos...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>
                      {Object.values(clearSheetsSelection).filter(Boolean).length === 6
                        ? 'Limpiar todas las hojas'
                        : `Limpiar (${Object.values(clearSheetsSelection).filter(Boolean).length}) seleccionadas`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE EXPORTACIÓN DE INFORME PDF */}
      {isExportPdfModalOpen && activeSheet && (
        <div
          className="fixed inset-0 bg-slate-950/60 backdrop-blur-xs z-[9999] flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setIsExportPdfModalOpen(false)}
        >
          <div
            className="bg-white rounded-xl border border-slate-200 shadow-2xl max-w-lg w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-start gap-3">
                <div className="p-2.5 bg-slate-900 rounded-lg text-white shrink-0">
                  <Download className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Exportar Informe de Costeo Diario
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Fecha: <strong className="text-slate-700">{activeSheet.dateStr}</strong> · Elige las secciones a incluir en el PDF.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsExportPdfModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700 rounded-md hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Acciones rápidas */}
            <div className="flex items-center justify-between px-1 text-xs">
              <span className="text-slate-500 font-medium">Secciones del informe:</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setExportPdfSelection(prev => ({
                    ...prev,
                    apertura: true,
                    movimientos: true,
                    devoluciones: true,
                    cierre: true,
                    consumos: true,
                    bodegaCierre: true,
                  }))}
                  className="text-[11px] text-slate-800 hover:text-slate-950 font-semibold cursor-pointer hover:underline"
                >
                  Seleccionar todo
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setExportPdfSelection(prev => ({
                    ...prev,
                    apertura: false,
                    movimientos: true,
                    incluirAperturaEnMovimientos: true,
                    devoluciones: false,
                    cierre: true,
                    consumos: true,
                    bodegaCierre: true,
                  }))}
                  className="text-[11px] text-slate-500 hover:text-slate-800 font-medium cursor-pointer hover:underline"
                >
                  Estándar recomendado
                </button>
              </div>
            </div>

            {/* Listado de Checkboxes */}
            <div className="space-y-2 border border-slate-200 rounded-lg p-2.5 bg-slate-50/50">
              {/* 1. Cocina Apertura */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                exportPdfSelection.apertura
                  ? 'bg-slate-900/5 border-slate-400 text-slate-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={exportPdfSelection.apertura}
                    onChange={(e) => setExportPdfSelection(prev => ({ ...prev, apertura: e.target.checked }))}
                    className="w-4 h-4 rounded text-slate-900 border-slate-300 focus:ring-slate-800 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Cocina Apertura</span>
                    <span className="text-[10px] text-slate-500">Inventario inicial con el que inicia la cocina</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.apertura.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.apertura.count} registros
                  </span>
                </div>
              </label>

              {/* 2. Cocina Movimientos + Toggle Incluir Apertura */}
              <div className={`rounded-md border transition-all ${
                exportPdfSelection.movimientos
                  ? 'bg-slate-900/5 border-slate-400 text-slate-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <label className="flex items-center justify-between p-2.5 cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={exportPdfSelection.movimientos}
                      onChange={(e) => setExportPdfSelection(prev => ({ ...prev, movimientos: e.target.checked }))}
                      className="w-4 h-4 rounded text-slate-900 border-slate-300 focus:ring-slate-800 cursor-pointer"
                    />
                    <div>
                      <span className="text-xs font-bold block">Cocina Movimientos</span>
                      <span className="text-[10px] text-slate-500">Traslados de bodega a cocina durante el día</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-[11px] font-semibold block text-slate-800">
                      ${(
                        exportPdfSelection.movimientos && exportPdfSelection.incluirAperturaEnMovimientos
                          ? clearSheetStats.movimientos.total + clearSheetStats.apertura.total
                          : clearSheetStats.movimientos.total
                      ).toLocaleString('es-CO')}
                    </span>
                    <span className="text-[10px] text-slate-500">
                      {exportPdfSelection.movimientos && exportPdfSelection.incluirAperturaEnMovimientos
                        ? clearSheetStats.movimientos.count + clearSheetStats.apertura.count
                        : clearSheetStats.movimientos.count} registros
                    </span>
                  </div>
                </label>

                {exportPdfSelection.movimientos && (
                  <div className="px-3 pb-2.5 pt-1.5 border-t border-slate-200/80 flex items-center justify-between bg-white/70 rounded-b-md">
                    <span className="text-[11px] font-medium text-slate-700">
                      Incluir Cocina Apertura dentro de Movimientos
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={exportPdfSelection.incluirAperturaEnMovimientos}
                      onClick={() =>
                        setExportPdfSelection(prev => ({
                          ...prev,
                          incluirAperturaEnMovimientos: !prev.incluirAperturaEnMovimientos,
                        }))
                      }
                      className={`relative inline-flex h-4.5 w-8 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
                        exportPdfSelection.incluirAperturaEnMovimientos ? 'bg-slate-900' : 'bg-slate-300'
                      }`}
                    >
                      <span
                        className={`pointer-events-none inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-xs transition duration-200 ease-in-out ${
                          exportPdfSelection.incluirAperturaEnMovimientos ? 'translate-x-3.5' : 'translate-x-0'
                        }`}
                      />
                    </button>
                  </div>
                )}
              </div>

              {/* 3. Devoluciones */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                exportPdfSelection.devoluciones
                  ? 'bg-slate-900/5 border-slate-400 text-slate-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={exportPdfSelection.devoluciones}
                    onChange={(e) => setExportPdfSelection(prev => ({ ...prev, devoluciones: e.target.checked }))}
                    className="w-4 h-4 rounded text-slate-900 border-slate-300 focus:ring-slate-800 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Devoluciones</span>
                    <span className="text-[10px] text-slate-500">Insumos devueltos de cocina a bodega</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.devoluciones.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.devoluciones.count} registros
                  </span>
                </div>
              </label>

              {/* 4. Cocina Cierre */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                exportPdfSelection.cierre
                  ? 'bg-slate-900/5 border-slate-400 text-slate-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={exportPdfSelection.cierre}
                    onChange={(e) => setExportPdfSelection(prev => ({ ...prev, cierre: e.target.checked }))}
                    className="w-4 h-4 rounded text-slate-900 border-slate-300 focus:ring-slate-800 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Cocina Cierre</span>
                    <span className="text-[10px] text-slate-500">Inventario final en cocina (se descuenta del costo)</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.cierre.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.cierre.count} registros
                  </span>
                </div>
              </label>

              {/* 5. Consumos */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                exportPdfSelection.consumos
                  ? 'bg-slate-900/5 border-slate-400 text-slate-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={exportPdfSelection.consumos}
                    onChange={(e) => setExportPdfSelection(prev => ({ ...prev, consumos: e.target.checked }))}
                    className="w-4 h-4 rounded text-slate-900 border-slate-300 focus:ring-slate-800 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Consumos</span>
                    <span className="text-[10px] text-slate-500">Consumos internos (se incluyen y se restan de las ventas)</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.consumos.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.consumos.count} registros
                  </span>
                </div>
              </label>

              {/* 6. Bodega Cierre */}
              <label className={`flex items-center justify-between p-2.5 rounded-md border transition-all cursor-pointer ${
                exportPdfSelection.bodegaCierre
                  ? 'bg-slate-900/5 border-slate-400 text-slate-950 shadow-2xs'
                  : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100/60'
              }`}>
                <div className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    checked={exportPdfSelection.bodegaCierre}
                    onChange={(e) => setExportPdfSelection(prev => ({ ...prev, bodegaCierre: e.target.checked }))}
                    className="w-4 h-4 rounded text-slate-900 border-slate-300 focus:ring-slate-800 cursor-pointer"
                  />
                  <div>
                    <span className="text-xs font-bold block">Bodega (Cierre)</span>
                    <span className="text-[10px] text-slate-500">Inventario físico final únicamente de cierre en bodega</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold block text-slate-800">
                    ${clearSheetStats.bodegaCierre.total.toLocaleString('es-CO')}
                  </span>
                  <span className="text-[10px] text-slate-500">
                    {clearSheetStats.bodegaCierre.count} registros
                  </span>
                </div>
              </label>
            </div>

            {/* Previsualización en vivo de Liquidación */}
            {(() => {
              const costoCocinaBase = Math.max(0, costoApertura + costoTraslados - totalDevoluciones - costoCierre);
              const consumosInc = exportPdfSelection.consumos ? costoConsumos : 0;
              const mermasInc = exportPdfSelection.mermas !== false ? costoMermas : 0;
              const costeoTotalPdf = costoCocinaBase + consumosInc + mermasInc;
              const rendimientoPdf = ventasDia - costeoTotalPdf;
              return (
                <div className="bg-white border border-zinc-300 rounded-none p-3 text-xs space-y-1">
                  <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1">
                    Resumen Liquidación en PDF
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>Ventas del día:</span>
                    <span className="font-mono font-semibold">${ventasDia.toLocaleString('es-CO')}</span>
                  </div>
                  <div className="flex justify-between text-slate-700">
                    <span>(-) Costeo Real Cocina:</span>
                    <span className="font-mono">-${costoCocinaBase.toLocaleString('es-CO')}</span>
                  </div>
                  {exportPdfSelection.consumos && (
                    <div className="flex justify-between text-slate-700">
                      <span>(-) Consumos Internos:</span>
                      <span className="font-mono">-${costoConsumos.toLocaleString('es-CO')}</span>
                    </div>
                  )}
                  {exportPdfSelection.mermas !== false && costoMermas > 0 && (
                    <div className="flex justify-between text-rose-700">
                      <span>(-) Mermas y Bajas:</span>
                      <span className="font-mono">-${costoMermas.toLocaleString('es-CO')}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-1.5 border-t border-slate-200 font-bold">
                    <span className="text-slate-900">(=) Rendimiento proyectado:</span>
                    <span className={`font-mono ${rendimientoPdf >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                      {rendimientoPdf >= 0 ? '' : '-'}${Math.abs(rendimientoPdf).toLocaleString('es-CO')} COP
                    </span>
                  </div>
                </div>
              );
            })()}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsExportPdfModalOpen(false)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmExportPdf}
                className="px-4 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-md transition-colors shadow-2xs flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Generar y Descargar PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ============================================================ */}
      {/* 3.1. CONTENEDOR LATERAL DESPLEGABLE DE IZQUIERDA A DERECHA   */}
      {/* Administrador ágil del insumo, bajadas de bodega a cocina     */}
      {/* ============================================================ */}
      
      {/* Backdrop con desenfoque */}
      {activeDrawerInsumo && (
        <div
          className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-[9998] transition-opacity animate-in fade-in duration-200 cursor-pointer"
          onClick={() => setActiveDrawerInsumo(null)}
        />
      )}

      {/* Contenedor Drawer deslizante de DERECHA A IZQUIERDA */}
      <aside
        className={`fixed inset-y-0 right-0 z-[9999] isolate w-full sm:w-[500px] md:w-[560px] bg-white shadow-2xl border-l border-slate-200 flex flex-col transform transition-transform duration-300 ease-out ${
          activeDrawerInsumo ? 'translate-x-0' : 'translate-x-full pointer-events-none'
        }`}
        aria-label="Administrador de Insumo"
      >
        {activeDrawerInsumo && (
          <div className="flex flex-col h-full bg-white select-none">
            
            {/* Header del Panel Lateral */}
            <div className="p-4 border-b border-slate-200 bg-slate-50/90 shrink-0">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <div className="text-xs text-slate-500 font-medium">
                  <span className="text-slate-600">{activeDrawerInsumo.categoryName}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveDrawerInsumo(null)}
                  className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
                  title="Cerrar panel lateral"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <h2 className="text-base md:text-lg font-bold text-slate-900 leading-tight">
                {activeDrawerInsumo.item.name}
              </h2>

              {/* KPIs Resumen Vital */}
              <div className="grid grid-cols-3 gap-2 mt-3">
                <div className="bg-white border border-slate-200 rounded-md p-2 text-center shadow-2xs">
                  <p className="text-[10px] uppercase font-bold text-slate-400">Total Trasladado</p>
                  <p className="text-sm md:text-base font-extrabold text-slate-900">
                    {activeDrawerInsumo.item.qty} <span className="text-xs font-medium text-slate-500">{activeDrawerInsumo.item.unit}</span>
                  </p>
                </div>

                <div className="bg-white border border-slate-200 rounded-md p-2 text-center shadow-2xs">
                  <p className="text-[10px] uppercase font-bold text-slate-400">Costo Factura</p>
                  <p className="text-sm md:text-base font-extrabold text-slate-900">
                    ${activeDrawerInsumo.item.unitPrice.toLocaleString('es-CO')}
                  </p>
                  <p className="text-[10px] text-slate-400">/{activeDrawerInsumo.item.unit}</p>
                </div>

                <div className="bg-white border border-slate-200 rounded-md p-2 text-center shadow-2xs">
                  <p className="text-[10px] uppercase font-bold text-slate-400">Total en Dinero</p>
                  <p className="text-sm md:text-base font-extrabold text-orange-700">
                    ${activeDrawerInsumo.item.total.toLocaleString('es-CO')}
                  </p>
                </div>
              </div>
            </div>

            {/* Contenido con Scroll: Formulario Rápido + Historial de Bajadas */}
            <div className="flex-1 overflow-y-auto p-4 space-y-5">
              
              {/* Notificación de éxito */}
              {drawerSuccessMsg && (
                <div className="bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs px-3 py-2 rounded-md flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>{drawerSuccessMsg}</span>
                </div>
              )}

              {/* -------------------------------------------------------- */}
              {/* FORMULARIO LIMPIO ESTILO GITHUB                          */}
              {/* -------------------------------------------------------- */}
              {!isSheetCerrado ? (
              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-3 shadow-2xs">
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                  {editingRegId ? 'Editar Registro' : 'Ingresar Cantidad'}
                </h3>

                <form onSubmit={handleAddInsumoRegistro} className="space-y-3">
                  
                  {/* Fila 1: Presentación (Va primero!) + Costo Unitario */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {/* Dropdown Presentación: Entero / Porción */}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Presentación
                      </label>
                      <select
                        tabIndex={1}
                        value={drawerPresentacion}
                        onChange={(e) => {
                          const newP = e.target.value as 'Entero' | 'Porcion';
                          setDrawerPresentacion(newP);
                          if (newP === 'Porcion') {
                            const stdW = getPortionWeightKg(activeDrawerInsumo.item.name);
                            const pCount = evaluateQtyFormula(drawerQtyFormula).value;
                            if (pCount > 0) {
                              setDrawerCustomWeight((pCount * stdW).toFixed(2));
                            }
                          }
                        }}
                        className="w-full bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-xs text-slate-900 font-semibold focus:outline-none focus:border-slate-500 cursor-pointer"
                      >
                        <option value="Entero">Entero</option>
                        <option value="Porcion">Porción</option>
                      </select>
                    </div>

                    {/* Costo Unitario Factura (Autollenado y Modificable) */}
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                        Costo Unitario ($/{activeDrawerInsumo.item.unit})
                      </label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-400">$</span>
                        <input
                          tabIndex={2}
                          type="number"
                          step="any"
                          required
                          value={drawerUnitPrice}
                          onChange={(e) => setDrawerUnitPrice(e.target.value)}
                          placeholder="0"
                          className="w-full bg-white border border-slate-300 rounded-md pl-6 pr-2 py-1.5 text-xs text-slate-900 font-semibold focus:outline-none focus:border-slate-500"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Fila 2: Cantidad a Sumar según Presentación */}
                  {drawerPresentacion === 'Entero' ? (
                    /* MODO ENTERO: Cantidad a Sumar directa en unidad de inventario */
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <label className="text-[11px] font-semibold text-slate-800">
                          Cantidad a Sumar ({activeDrawerInsumo.item.unit})
                        </label>
                        {evaluateQtyFormula(drawerQtyFormula).preview && (
                          <span className="text-[11px] font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                            {evaluateQtyFormula(drawerQtyFormula).preview} {activeDrawerInsumo.item.unit}
                          </span>
                        )}
                      </div>
                      
                      <div className="relative">
                        <input
                          ref={qtyInputRef}
                          type="text"
                          required
                          autoFocus
                          tabIndex={3}
                          value={drawerQtyFormula}
                          onChange={(e) => setDrawerQtyFormula(e.target.value)}
                          placeholder="Ej: 22.9  ó  10 + 12.9"
                          className="w-full bg-white border border-slate-300 focus:border-slate-500 rounded-md pl-3 pr-14 py-1.5 text-xs text-slate-900 font-bold placeholder:text-slate-400 placeholder:font-normal focus:outline-none transition-colors"
                        />
                        <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500">
                          {activeDrawerInsumo.item.unit}
                        </span>
                      </div>
                    </div>
                  ) : (
                    /* MODO PORCIÓN: Cantidad a Sumar (Porciones) + Peso Total Calculado (Kg) */
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-semibold text-slate-800">
                            Cantidad a Sumar (Porciones)
                          </label>
                          {evaluateQtyFormula(drawerQtyFormula).preview && (
                            <span className="text-[11px] font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded border border-slate-200">
                              {evaluateQtyFormula(drawerQtyFormula).preview}
                            </span>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            ref={qtyInputRef}
                            type="text"
                            required
                            autoFocus
                            tabIndex={3}
                            value={drawerQtyFormula}
                            onChange={(e) => {
                              const val = e.target.value;
                              setDrawerQtyFormula(val);
                              const pCount = evaluateQtyFormula(val).value;
                              const stdW = getPortionWeightKg(activeDrawerInsumo.item.name);
                              if (pCount > 0) {
                                setDrawerCustomWeight((pCount * stdW).toFixed(2));
                              } else {
                                setDrawerCustomWeight('');
                              }
                            }}
                            placeholder="Ej: 26  ó  10 + 16"
                            className="w-full bg-white border border-slate-300 focus:border-slate-500 rounded-md pl-3 pr-20 py-1.5 text-xs text-slate-900 font-bold placeholder:text-slate-400 placeholder:font-normal focus:outline-none transition-colors"
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500">
                            Porciones
                          </span>
                        </div>
                      </div>

                      {/* Peso Total Calculado (Kg) - Modificable por el usuario */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-semibold text-slate-800">
                            Peso Total ({activeDrawerInsumo.item.unit})
                          </label>
                          <span className="text-[10px] text-slate-400">
                            {(getPortionWeightKg(activeDrawerInsumo.item.name) * 1000).toFixed(0)}g std
                          </span>
                        </div>
                        <div className="relative">
                          <input
                            tabIndex={4}
                            type="number"
                            step="any"
                            required
                            value={drawerCustomWeight}
                            onChange={(e) => setDrawerCustomWeight(e.target.value)}
                            placeholder="0.00"
                            className="w-full bg-white border border-slate-300 focus:border-slate-500 rounded-md pl-3 pr-12 py-1.5 text-xs text-slate-900 font-bold placeholder:text-slate-400 focus:outline-none transition-colors"
                          />
                          <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-slate-500">
                            {activeDrawerInsumo.item.unit}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Fila 3: Nota / Observación opcional */}
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                      Nota / Observación <span className="text-slate-400 font-normal">(opcional)</span>
                    </label>
                    <input
                      tabIndex={5}
                      type="text"
                      value={drawerObs}
                      onChange={(e) => setDrawerObs(e.target.value)}
                      placeholder="Ej: Menú del mediodía"
                      className="w-full bg-white border border-slate-300 rounded-md px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
                    />
                  </div>

                  {/* Botones de acción dinámicos: Registrar vs Cancelar / Guardar Cambio */}
                  {editingRegId ? (
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <button
                        type="button"
                        onClick={handleCancelEdit}
                        className="w-full bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-semibold py-2 px-3 rounded-md transition-colors cursor-pointer text-center"
                      >
                        Cancelar
                      </button>
                      <button
                        tabIndex={6}
                        type="submit"
                        className="w-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold py-2 px-3 rounded-md transition-colors shadow-2xs cursor-pointer text-center active:scale-98"
                      >
                        Guardar Cambio
                      </button>
                    </div>
                  ) : (
                    <button
                      tabIndex={6}
                      type="submit"
                      className="w-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold py-2 px-3 rounded-md transition-colors shadow-2xs flex items-center justify-center cursor-pointer active:scale-98"
                    >
                      {!drawerQtyFormula.trim() && Number(drawerUnitPrice) > 0 && Number(drawerUnitPrice) !== activeDrawerInsumo?.item.unitPrice
                        ? 'Actualizar Precio Unitario ($)'
                        : 'Registrar'}
                    </button>
                  )}
                </form>
              </div>
              ) : (
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-lg text-slate-600 text-xs text-center font-medium shadow-2xs">
                  Período contable cerrado. Las funciones de registro, edición y borrado están inhabilitadas.
                </div>
              )}

              {/* -------------------------------------------------------- */}
              {/* HISTORIAL: LISTADO DE LAS VECES QUE SE HA INGRESADO     */}
              {/* -------------------------------------------------------- */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-2">
                    <span>Historial</span>
                    <span className="text-[10px] font-normal text-slate-500">
                      ({getItemMetricsForView(activeDrawerInsumo.item).filteredRegs.length} en vista actual)
                    </span>
                  </h4>
                </div>

                <div className="bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-hidden shadow-2xs">
                  {(!activeDrawerInsumo.item.registros || activeDrawerInsumo.item.registros.length === 0) ? (
                    <div className="p-6 text-center text-xs text-slate-400">
                      No hay registros individuales todavía. Usa el formulario superior para registrar la primera bajada.
                    </div>
                  ) : (
                    getItemMetricsForView(activeDrawerInsumo.item).filteredRegs.map((reg) => (
                      <div
                        key={reg.id}
                        className="p-3 hover:bg-slate-50/80 transition-colors flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          {/* Fila 1: Presentación + Usuario */}
                          <div className="flex items-center gap-2 flex-wrap text-[11px]">
                            <span className={`px-1.5 py-0.5 rounded font-semibold text-[10px] border ${
                              reg.tipo === 'INVENTARIO_INICIAL_COCINA'
                                ? 'bg-purple-50 text-purple-700 border-purple-200'
                                : reg.tipo === 'DEVOLUCION_COCINA'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-slate-100 text-slate-700 border-slate-200'
                            }`}>
                              {reg.tipo === 'INVENTARIO_INICIAL_COCINA' && 'Cocina Apertura'}
                              {reg.tipo === 'DEVOLUCION_COCINA' && 'Devolución Cocina → Bodega'}
                              {reg.tipo === 'BODEGA_A_COCINA' && 'Traslado Bodega → Cocina'}
                              {reg.tipo === 'COCINA_CIERRE' && 'Cocina Cierre'}
                              {reg.tipo === 'CONSUMO' && 'Consumo Interno'}
                              {reg.tipo === 'BODEGA_APERTURA' && 'Bodega Apertura'}
                              {reg.tipo === 'BODEGA_CIERRE' && 'Bodega Cierre'}
                            </span>
                            {reg.presentacion && (
                              <span className="bg-slate-50 text-slate-600 px-1.5 py-0.5 rounded font-medium text-[10px] border border-slate-200">
                                {reg.presentacion}
                              </span>
                            )}
                            <span className="text-slate-500 font-medium text-[11px]">
                              {reg.usuario}
                            </span>
                            {reg.hora && (
                              <span
                                data-testid="drawer-reg-hora"
                                className="px-1.5 py-0.5 border border-slate-200 bg-slate-50 font-mono text-[10px] font-bold tabular-nums text-slate-700"
                              >
                                {reg.hora}
                              </span>
                            )}
                          </div>

                          {/* Fila 2: Cantidad y Subtotal */}
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-slate-900 text-sm">
                              +{reg.cantidad} {reg.unidad}
                            </span>
                            <span className="text-slate-400">·</span>
                            <span className="text-slate-600 font-medium">
                              ${reg.costoUnitario.toLocaleString('es-CO')} /{reg.unidad}
                            </span>
                            <span className="text-slate-400">=</span>
                            <span className="font-bold text-slate-900">
                              ${reg.total.toLocaleString('es-CO')} COP
                            </span>
                          </div>

                          {/* Fila 3: Detalle de cálculo u observación si existen */}
                          {(reg.detalleCalculo || reg.observaciones) && (
                            <div className="text-[11px] text-slate-500 space-y-0.5 pt-0.5">
                              {reg.detalleCalculo && (
                                <p className="italic text-slate-600">
                                  Detalle: {reg.detalleCalculo}
                                </p>
                              )}
                              {reg.observaciones && (
                                <p className="text-slate-500">
                                  Nota: "{reg.observaciones}"
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {!isSheetCerrado && (
                        <div className="flex items-center gap-1 shrink-0">
                          {/* Botón Lapicito para Editar */}
                          <button
                            type="button"
                            onClick={() => handleStartEditRegistro(reg)}
                            className={`p-1 rounded transition-colors cursor-pointer ${
                              editingRegId === reg.id
                                ? 'bg-orange-100 text-orange-700'
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                            }`}
                            title="Editar este registro"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>

                          {/* Botón Eliminar Registro */}
                          <button
                            type="button"
                            onClick={() => {
                              if (editingRegId === reg.id) handleCancelEdit();
                              handleDeleteInsumoRegistro(reg.id);
                            }}
                            className="text-slate-400 hover:text-rose-600 p-1 rounded hover:bg-rose-50 transition-colors cursor-pointer"
                            title="Eliminar este registro específico"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        )}
                      </div>
                    ))
                  )}
                </div>
              </div>

            </div>

            {/* Footer con botón de cerrar (con padding inferior para barra móvil) */}
            <div className="p-3 px-4 pb-20 sm:pb-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs shrink-0">
              <span className="text-slate-500 text-[11px]">
                Cambios reflejados automáticamente en la hoja activa
              </span>
              <button
                type="button"
                onClick={() => setActiveDrawerInsumo(null)}
                className="bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 px-3 py-1.5 rounded-md font-medium transition-colors cursor-pointer"
              >
                Cerrar Panel
              </button>
            </div>

          </div>
        )}
      </aside>

      {/* ============================================================ */}
      {/* 3.3. SLIDE-OVER DRAWER: AÑADIR CONTEOS (Derecha a Izquierda) */}
      {/* ============================================================ */}
      {isConteosDrawerOpen && (
        <div
          className="fixed inset-0 bg-slate-950/65 backdrop-blur-sm z-[9998] transition-opacity animate-in fade-in duration-200 cursor-pointer"
          onClick={() => setIsConteosDrawerOpen(false)}
        />
      )}

      <aside
        className={`fixed inset-y-0 right-0 z-[9999] isolate w-full sm:w-[700px] md:w-[820px] lg:w-[880px] bg-white shadow-2xl border-l border-slate-200 flex flex-col transform transition-transform duration-300 ease-out ${
          isConteosDrawerOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'
        }`}
        aria-label="Panel Añadir Conteos"
      >
        {/* Header del Panel */}
        <div className="p-4 border-b border-slate-200 bg-slate-50/90 shrink-0 flex items-center justify-between">
          <div>
            <h2 className="text-sm md:text-base font-bold text-slate-900 flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-slate-700" />
              <span>Añadir Conteos</span>
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pega el texto del inventario o conteo para interpretarlo e ingresarlo automáticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsConteosDrawerOpen(false)}
            className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-200 transition-colors cursor-pointer"
            title="Cerrar panel"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Cuerpo con Scroll */}
        <div className="flex-1 overflow-y-auto p-4 space-y-4 select-none">
          {/* Selector Destino del Conteo + Modo de Acción Minimalista */}
          <div className="bg-white border border-slate-200 rounded-lg p-3 shadow-2xs space-y-2.5">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-slate-700 uppercase">
                Destino del Conteo:
              </label>
              <select
                value={conteosTargetView}
                onChange={(e) => {
                  const newTarget = e.target.value as any;
                  setConteosTargetView(newTarget);
                  if (newTarget === 'TRASLADOS' || newTarget === 'DEVOLUCIONES') {
                    setConteosActionMode('SUMAR');
                  } else {
                    setConteosActionMode('REEMPLAZAR');
                  }
                }}
                className="w-full px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-md text-xs font-semibold text-slate-900 focus:outline-none focus:border-slate-500 transition-colors"
              >
                <option value="COCINA_CIERRE">Cocina Cierre (Inventario Final)</option>
                <option value="COCINA_APERTURA">Cocina Apertura (Inventario Inicial)</option>
                <option value="TRASLADOS">Traslados Bodega a Cocina</option>
                <option value="DEVOLUCIONES">Devoluciones Cocina a Bodega</option>
                <option value="BODEGA_APERTURA">Bodega Apertura</option>
                <option value="BODEGA_CIERRE">Bodega Cierre</option>
              </select>
            </div>

            {/* Acción minimalista de 1 sola línea */}
            <div className="flex items-center justify-between text-xs pt-1.5 border-t border-slate-100">
              <span className="text-[11px] text-slate-500 font-medium">Acción:</span>
              <div className="flex items-center gap-4 text-xs">
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 hover:text-slate-900 font-medium">
                  <input
                    type="radio"
                    name="conteosActionMode"
                    value="SUMAR"
                    checked={conteosActionMode === 'SUMAR'}
                    onChange={() => setConteosActionMode('SUMAR')}
                    className="text-slate-900 focus:ring-0"
                  />
                  <span>Sumar (+)</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer text-slate-700 hover:text-slate-900 font-medium">
                  <input
                    type="radio"
                    name="conteosActionMode"
                    value="REEMPLAZAR"
                    checked={conteosActionMode === 'REEMPLAZAR'}
                    onChange={() => setConteosActionMode('REEMPLAZAR')}
                    className="text-slate-900 focus:ring-0"
                  />
                  <span>Reemplazar (=)</span>
                </label>
              </div>
            </div>
          </div>

          {/* Textarea para pegar texto de conteos */}
          <div className="bg-white border border-slate-200 rounded-lg p-3.5 shadow-2xs space-y-2 relative">
            <div className="flex items-center justify-between pr-8">
              <label className="block text-xs font-bold text-slate-700 uppercase">
                Pegar Texto del Conteo:
              </label>
              <button
                type="button"
                onClick={handleLoadSampleConteos}
                className="text-[11px] text-orange-600 hover:text-orange-700 font-medium hover:underline cursor-pointer"
              >
                Cargar texto de ejemplo
              </button>
            </div>

            {/* Botón X en la esquina superior del contenedor para limpiar */}
            {conteosRawText && (
              <button
                type="button"
                onClick={() => {
                  setConteosRawText('');
                  setParsedConteosList([]);
                }}
                className="absolute top-2.5 right-2.5 p-1 text-slate-400 hover:text-rose-600 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
                title="Limpiar texto y tabla analizada"
              >
                <X className="w-4 h-4" />
              </button>
            )}

            <textarea
              rows={5}
              value={conteosRawText}
              onChange={(e) => {
                setConteosRawText(e.target.value);
                handleParseConteos(e.target.value);
              }}
              placeholder="Pega aquí los conteos (ej: San Luis 10, Punta de anca 5, Costilla ahumada 4.3 kls, Arroz 5, Vasos 9 oz 2)..."
              className="w-full p-2.5 bg-slate-50 border border-slate-300 rounded-md text-xs font-mono text-slate-800 focus:outline-none focus:border-slate-500 transition-colors resize-y placeholder:text-slate-400"
            />
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <div className="flex items-center gap-2">
                <span>Detecta automáticamente insumos, cantidades y unidades.</span>
                <button
                  type="button"
                  onClick={() => refreshCatalog(conteosRawText)}
                  disabled={isRefreshingCatalog}
                  className="inline-flex items-center gap-1 text-[11px] text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200 px-2 py-0.5 rounded cursor-pointer transition-colors"
                  title="Recargar catálogo maestro desde la base de datos sin recargar la página"
                >
                  <RefreshCw className={`w-3 h-3 ${isRefreshingCatalog ? 'animate-spin text-orange-600' : 'text-slate-400'}`} />
                  <span>{isRefreshingCatalog ? 'Sincronizando...' : `${catalogItems.length} insumos`}</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() => refreshCatalog(conteosRawText)}
                disabled={isRefreshingCatalog}
                className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded text-xs font-medium transition-colors cursor-pointer flex items-center gap-1.5"
                title="Re-analizar texto y refrescar catálogo"
              >
                <RefreshCw className={`w-3 h-3 ${isRefreshingCatalog ? 'animate-spin text-orange-600' : ''}`} />
                <span>Re-analizar</span>
              </button>
            </div>
          </div>

          {/* Tabla de Información Analizada y Formateada */}
          {parsedConteosList.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wide">
                  Información Analizada ({parsedConteosList.length} items)
                </h3>
                <span className="text-[11px] text-slate-500 font-medium">
                  Revisa y ajusta cantidades de ser necesario
                </span>
              </div>

              {/* ========================================================= */}
              {/* VISTA MÓVIL (< sm): Tarjetas Nativas para Dispositivos     */}
              {/* ========================================================= */}
              <div className="sm:hidden space-y-2">
                {parsedConteosList.map((item) => {
                  const allowedUnits = getUnitsForItem(item.itemName, item.category, item.stdPortionWeight, item.catalogItem);

                  return (
                    <div key={item.id} className="p-3 bg-white border border-slate-200 rounded-lg space-y-2 shadow-2xs">
                      {/* Fila 1: Nombre + Badges + Botón Eliminar */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-slate-900 flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs">{item.itemName}</span>
                            {!item.isMatched ? (
                              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[9px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                                <Sparkles className="w-2.5 h-2.5 text-amber-600" />
                                Nuevo
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-1.5 py-0.2 rounded text-[9px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200">
                                Catálogo
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {item.category} {item.catalogItem?.codigo && `(${item.catalogItem.codigo})`}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => handleRemoveParsedItem(item.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 active:scale-90 rounded hover:bg-rose-50 cursor-pointer"
                          title="Quitar este item"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Fila 2: Inputs táctiles de Presentación y Cantidad */}
                      <div className="grid grid-cols-2 gap-2 pt-1">
                        <div>
                          <label className="text-[10px] font-semibold text-slate-500 uppercase block mb-0.5">Presentación</label>
                          <select
                            value={item.inputUnit}
                            onChange={(e) => handleUpdateParsedItemUnit(item.id, e.target.value)}
                            className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded text-xs font-semibold text-slate-800"
                          >
                            {allowedUnits.map((u) => (
                              <option key={u.value} value={u.value}>{u.label}</option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="text-[10px] font-semibold text-slate-500 uppercase block mb-0.5">Cantidad</label>
                          <input
                            type="text"
                            inputMode="decimal"
                            value={item.rawQtyStr !== undefined ? item.rawQtyStr : item.rawQty}
                            onChange={(e) => {
                              const textVal = e.target.value;
                              const sanitized = textVal.replace(/[^0-9.,+]/g, '');
                              const num = parseFloat(sanitized.replace(',', '.')) || 0;
                              handleUpdateParsedItemQty(item.id, num, sanitized);
                            }}
                            className="w-full px-2 py-1.5 bg-slate-50 border border-slate-300 rounded text-xs font-mono font-bold text-slate-900 text-center"
                          />
                        </div>
                      </div>

                      {/* Fila 3: Precio unitario, Equivalencia y Subtotal */}
                      <div className="flex items-center justify-between pt-1.5 border-t border-slate-100 text-[11px] font-mono">
                        <span className="text-slate-500">${item.unitPrice.toLocaleString('es-CO')}/{item.baseUnit}</span>
                        <span className="text-slate-600 font-semibold">{item.weightKg} {item.baseUnit}</span>
                        <span className="font-extrabold text-slate-900 text-xs">${item.estimatedTotal.toLocaleString('es-CO')}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* ========================================================= */}
              {/* VISTA DESKTOP (>= sm): Tabla Grid de 12 Columnas          */}
              {/* ========================================================= */}
              <div className="hidden sm:block bg-white border border-slate-200 rounded-lg divide-y divide-slate-100 overflow-x-auto shadow-2xs">
                <div className="min-w-[820px]">
                  {/* Encabezado con 6 columnas simétricas y columna de Precio Unitario real de BD */}
                  <div className="grid grid-cols-12 gap-2.5 p-2.5 px-3 bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-500 uppercase tracking-wider items-center select-none">
                    <div className="col-span-3 text-left">Insumo Identificado</div>
                    <div className="col-span-2 text-left">Presentación</div>
                    <div className="col-span-2 text-center">Cantidad</div>
                    <div className="col-span-2 text-right">Precio Unitario</div>
                    <div className="col-span-1 text-right">Equiv. Total</div>
                    <div className="col-span-2 text-right">Subtotal / Acc.</div>
                  </div>

                  {/* Filas de insumos analizados con información del catálogo */}
                  {parsedConteosList.map((item) => {
                    const allowedUnits = getUnitsForItem(item.itemName, item.category, item.stdPortionWeight, item.catalogItem);

                    return (
                      <div
                        key={item.id}
                        className="p-2.5 px-3 hover:bg-slate-50/80 transition-colors grid grid-cols-12 gap-2.5 items-center text-xs"
                      >
                        {/* Columna 1: Insumo Identificado (col-span-3) */}
                        <div className="col-span-3 min-w-0 pr-1">
                          <div className="font-semibold text-slate-900 truncate flex items-center gap-1.5" title={item.itemName}>
                            <span className="truncate">{item.itemName}</span>
                            {!item.isMatched ? (
                              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs shrink-0" title="Insumo no encontrado en catálogo de base de datos. Se guardará con categoría inferida.">
                                <Sparkles className="w-3 h-3 text-amber-600 shrink-0" />
                                Insumo Nuevo
                              </span>
                            ) : (
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-medium bg-emerald-50 text-emerald-800 border border-emerald-200 shrink-0">
                                Catálogo
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 flex items-center gap-1.5 flex-wrap truncate mt-0.5">
                            <span className="truncate">{item.category}</span>
                            {item.catalogItem?.codigo ? (
                              <span className="font-mono text-[9px] text-slate-500 font-medium">({item.catalogItem.codigo})</span>
                            ) : (
                              <span className="text-[9px] text-amber-700 font-semibold italic">No registrado en BD</span>
                            )}
                          </div>
                        </div>

                        {/* Columna 2: Presentación (col-span-2) */}
                        <div className="col-span-2 min-w-0">
                          <select
                            value={item.inputUnit}
                            onChange={(e) => handleUpdateParsedItemUnit(item.id, e.target.value)}
                            className="w-full px-2 py-1 bg-white border border-slate-300 rounded text-xs font-medium text-slate-800 focus:outline-none focus:border-slate-500 shadow-2xs hover:border-slate-400 transition-colors cursor-pointer truncate"
                          >
                            {allowedUnits.map((u) => (
                              <option key={u.value} value={u.value}>
                                {u.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        {/* Columna 3: Cantidad (col-span-2) */}
                        <div className="col-span-2 flex items-center justify-center">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={item.rawQtyStr !== undefined ? item.rawQtyStr : item.rawQty}
                            onChange={(e) => {
                              const textVal = e.target.value;
                              const sanitized = textVal.replace(/[^0-9.,+]/g, '');
                              const num = parseFloat(sanitized.replace(',', '.')) || 0;
                              handleUpdateParsedItemQty(item.id, num, sanitized);
                            }}
                            className="w-full max-w-[85px] px-2 py-1 bg-white border border-slate-300 rounded text-center text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-slate-500 shadow-2xs hover:border-slate-400 transition-colors"
                          />
                        </div>

                        {/* Columna 4: PRECIO UNITARIO REAL (col-span-2) - NUEVA COLUMNA */}
                        <div className="col-span-2 flex items-center justify-end">
                          <div className="relative w-full max-w-[110px]">
                            <span className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 font-mono text-[11px]">$</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              value={item.unitPrice ? item.unitPrice.toLocaleString('es-CO') : '0'}
                              onChange={(e) => {
                                const raw = e.target.value.replace(/[^0-9]/g, '');
                                const val = parseInt(raw, 10) || 0;
                                handleUpdateParsedItemPrice(item.id, val);
                              }}
                              title={`Precio unitario oficial del catálogo por ${item.baseUnit}`}
                              className="w-full pl-5 pr-2 py-1 bg-white border border-slate-300 rounded text-right text-xs font-mono font-bold text-slate-800 focus:outline-none focus:border-slate-500 shadow-2xs hover:border-slate-400 transition-colors"
                            />
                          </div>
                        </div>

                        {/* Columna 5: Equivalente Total (col-span-1) */}
                        <div className="col-span-1 text-right font-mono font-semibold text-slate-800 text-xs truncate" title={`${item.weightKg} ${item.baseUnit}`}>
                          {item.weightKg} {item.baseUnit}
                        </div>

                        {/* Columna 6: Subtotal y Eliminar (col-span-2) */}
                        <div className="col-span-2 flex items-center justify-end gap-2">
                          <span className="font-mono font-bold text-slate-900 text-xs">
                            ${item.estimatedTotal.toLocaleString('es-CO')}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveParsedItem(item.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer shrink-0"
                            title="Quitar este item"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions con soporte táctil nativo móvil */}
        <div className="p-3.5 sm:p-4 pb-20 sm:pb-4 border-t border-slate-200 bg-slate-50/95 backdrop-blur-xs shrink-0 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 select-none">
          <div className="text-xs text-slate-600">
            {parsedConteosList.length > 0 ? (
              <span>
                Total analizado: <strong>{parsedConteosList.length} items</strong> ·{' '}
                <strong>
                  {parsedConteosList.reduce((acc, it) => acc + (it.baseUnit === 'Kg' ? it.weightKg : 0), 0).toFixed(1)} Kg
                </strong>{' '}
                ·{' '}
                <strong className="text-slate-900">
                  ${parsedConteosList.reduce((acc, it) => acc + it.estimatedTotal, 0).toLocaleString('es-CO')} COP
                </strong>
              </span>
            ) : (
              <span className="text-slate-400">Pega texto para previsualizar los conteos</span>
            )}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <button
              type="button"
              onClick={() => setIsConteosDrawerOpen(false)}
              className="px-3 py-2.5 sm:py-1.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-xs font-semibold rounded-lg sm:rounded-md transition-colors cursor-pointer touch-manipulation text-center"
            >
              Cancelar
            </button>

            <button
              type="button"
              disabled={parsedConteosList.length === 0}
              onClick={handleApplyConteos}
              className="px-4 py-2.5 sm:py-1.5 bg-slate-900 hover:bg-slate-800 disabled:bg-slate-300 disabled:cursor-not-allowed text-white text-xs font-bold rounded-lg sm:rounded-md transition-colors shadow-2xs cursor-pointer flex items-center justify-center gap-1.5 touch-manipulation active:scale-95"
            >
              <Check className="w-3.5 h-3.5" />
              <span>
                {conteosActionMode === 'SUMAR' ? 'Sumar (+)' : 'Reemplazar (=)'} ({parsedConteosList.length})
              </span>
            </button>
          </div>
        </div>
      </aside>

      {/* Modal Modular de Importaci?n de Conteos TXT / IA */}
      <ImportarConteosModal
        isOpen={isImportTxtModalOpen}
        onClose={() => setIsImportTxtModalOpen(false)}
        catalog={catalogItems}
        onImportSuccess={handleImportConteosSuccess}
      />
    </div>
  );
}
