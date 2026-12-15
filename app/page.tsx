'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Store,
  Wallet,
  ShoppingCart,
  TrendingUp,
  Building2,
  Beef,
  UtensilsCrossed,
  BookOpen,
  FileSpreadsheet,
  Layers,
  ClipboardCheck,
  CalendarRange,
  Bot,
  Briefcase,
  Bell,
  Clock,
  LockOpen,
  Lock,
  ArrowUpRight,
  Settings2,
  Users,
  X,
  Check,
  Search,
  LayoutGrid,
  List,
  Calculator,
} from 'lucide-react';
import { useAuth } from '@/context/AuthContext';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import {
  DEFAULT_EMPRESA_CONFIG,
  type EmpresaConfig,
  formatDurationHMS,
  getTerminalCajaNombre,
  isTauriDesktop,
  saveCachedEmpresaConfig,
} from '@/lib/empresaConfig';
import { syncEmpresaToPosConfig } from '@/lib/posConfig';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { canUserAccessPath, isBodegaRestrictedUser } from '@/lib/rbacPermissions';
import { hasFullSuiteAccess } from '@/lib/suiteAccess';
import {
  getLocalIpAddress,
  getOrCreateDeviceId,
  setBoundTerminalCajaNombre,
} from '@/lib/terminalIdentity';

type ModuleCategory = 'OPERACION' | 'FINANZAS' | 'INVENTARIOS' | 'ADMIN';

interface QuickModule {
  code: string;
  title: string;
  description: string;
  href: string;
  category: ModuleCategory;
  categoryLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  accentClass: string;
  roles: Array<'ADMIN' | 'GESTOR' | 'OPERATIVO_POS'>;
}

const ALL_MODULES: QuickModule[] = [
  {
    code: 'MOD-01',
    title: 'Eliana POS',
    description: 'Punto de venta táctil y teclado, mesas, domicilios, cobros y corte de caja.',
    href: '/pos',
    category: 'OPERACION',
    categoryLabel: 'Operación',
    icon: Store,
    accentClass: 'bg-[#E9F0FA] border-[#B8CEE9] text-[#1D4ED8]',
    roles: ['ADMIN', 'GESTOR', 'OPERATIVO_POS'],
  },
  {
    code: 'MOD-02',
    title: 'Comandero Móvil',
    description: 'Toma de pedidos de salón en tablet o celular conectada a Caja Principal.',
    href: '/comandero',
    category: 'OPERACION',
    categoryLabel: 'Operación',
    icon: Store,
    accentClass: 'bg-[#E9F6F4] border-[#B7DDD7] text-[#0F766E]',
    roles: ['ADMIN', 'GESTOR', 'OPERATIVO_POS'],
  },
  {
    code: 'MOD-03',
    title: 'Ingreso Rápido Costeo',
    description: 'Calculadora táctil multi-medida de aperturas, traslados, cierres y mermas.',
    href: '/costeo-diario/pos',
    category: 'OPERACION',
    categoryLabel: 'Operación',
    icon: Calculator,
    accentClass: 'bg-[#FBF4E4] border-[#E5D2A6] text-[#9A6700]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-04',
    title: 'Libro de Caja',
    description: 'Detalle diario de movimientos, turnos, entradas, salidas y arqueos.',
    href: '/libros-apoyo',
    category: 'FINANZAS',
    categoryLabel: 'Finanzas',
    icon: Wallet,
    accentClass: 'bg-[#FBECEE] border-[#E7BDC5] text-[#BE123C]',
    roles: ['ADMIN', 'GESTOR', 'OPERATIVO_POS'],
  },
  {
    code: 'MOD-05',
    title: 'Facturas Proveedores',
    description: 'Causación de facturas, documentos soporte, cuentas por pagar (CxP) y egresos.',
    href: '/compras',
    category: 'FINANZAS',
    categoryLabel: 'Finanzas',
    icon: ShoppingCart,
    accentClass: 'bg-[#EAF3FA] border-[#BED5E8] text-[#0369A1]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-06',
    title: 'Ingresos por Ventas',
    description: 'Control contable de ventas POS, impuestos generados y desglose por plato.',
    href: '/ventas',
    category: 'FINANZAS',
    categoryLabel: 'Finanzas',
    icon: TrendingUp,
    accentClass: 'bg-[#EAF6EF] border-[#B9DEC8] text-[#15803D]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-07',
    title: 'Proveedores',
    description: 'Directorio maestro de terceros proveedores, perfil tributario, contacto y cartera.',
    href: '/proveedores',
    category: 'FINANZAS',
    categoryLabel: 'Finanzas',
    icon: Building2,
    accentClass: 'bg-[#EEF0FB] border-[#C5CBEB] text-[#4338CA]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-08',
    title: 'Hoja de Costeo Diario',
    description: 'Aperturas, traslados desde bodega, devoluciones y cierres diarios.',
    href: '/costeo-diario',
    category: 'INVENTARIOS',
    categoryLabel: 'Inventarios',
    icon: FileSpreadsheet,
    accentClass: 'bg-[#FBF4E4] border-[#E5D2A6] text-[#9A6700]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-09',
    title: 'Inventario Consolidado',
    description: 'Resumen consolidado de existencias, variaciones y valorización diaria.',
    href: '/inventario-consolidado',
    category: 'INVENTARIOS',
    categoryLabel: 'Inventarios',
    icon: Layers,
    accentClass: 'bg-[#E9F6F9] border-[#B6DCE6] text-[#0E7490]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-10',
    title: 'Auditoría Cocina',
    description: 'Balance consolidado de porcionados, costos reales, consumos y mermas.',
    href: '/auditoria-cocina',
    category: 'INVENTARIOS',
    categoryLabel: 'Inventarios',
    icon: ClipboardCheck,
    accentClass: 'bg-[#F6EEFA] border-[#DEC1EB] text-[#7E22CE]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-11',
    title: 'Catálogo de Insumos',
    description: 'Administración de materias primas, unidades de medida y costos base.',
    href: '/catalogo',
    category: 'INVENTARIOS',
    categoryLabel: 'Inventarios',
    icon: Beef,
    accentClass: 'bg-[#FCF0E7] border-[#E9CBB3] text-[#C2410C]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-12',
    title: 'Productos de Venta',
    description: 'Carta de productos, precios, categorías, existencias y control de inventario.',
    href: '/productos-venta',
    category: 'INVENTARIOS',
    categoryLabel: 'Inventarios',
    icon: UtensilsCrossed,
    accentClass: 'bg-[#F2EEFB] border-[#CFC3EA] text-[#6D28D9]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-13',
    title: 'Fichas y Recetas',
    description: 'Escandallos, ingredientes por plato y cálculo automático de rentabilidad.',
    href: '/recetas',
    category: 'INVENTARIOS',
    categoryLabel: 'Inventarios',
    icon: BookOpen,
    accentClass: 'bg-[#E9F6F4] border-[#B7DDD7] text-[#0F766E]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-14',
    title: 'Gestión de Operarios',
    description: 'Meseros, cajeros y personal operativo (datos de contacto, cargo y acceso POS).',
    href: '/operarios',
    category: 'ADMIN',
    categoryLabel: 'Administración',
    icon: Users,
    accentClass: 'bg-[#EDF2FA] border-[#C4D3EA] text-[#1D4ED8]',
    roles: ['ADMIN', 'GESTOR'],
  },
  {
    code: 'MOD-15',
    title: 'Administración POS',
    description: 'Gestión de cajas, meseros, zonas, mesas, clientes y categorías.',
    href: '/admin-pos',
    category: 'ADMIN',
    categoryLabel: 'Administración',
    icon: Settings2,
    accentClass: 'bg-[#E9F0FA] border-[#B8CEE9] text-[#1E40AF]',
    roles: ['ADMIN'],
  },
  {
    code: 'MOD-15B',
    title: 'Centro de Informes',
    description: 'Generación de informes gerenciales, bitácora y exportación PDF, Excel y Térmica.',
    href: '/informes',
    category: 'ADMIN',
    categoryLabel: 'Administración',
    icon: FileSpreadsheet,
    accentClass: 'bg-[#ECFDF5] border-[#A7F3D0] text-[#065F46]',
    roles: ['ADMIN'],
  },
  {
    code: 'MOD-16',
    title: 'Períodos Contables',
    description: 'Administración de meses operativos y apertura de ciclos contables.',
    href: '/periodos',
    category: 'ADMIN',
    categoryLabel: 'Administración',
    icon: CalendarRange,
    accentClass: 'bg-[#EFEFF2] border-[#CAC9D2] text-[#3F3F46]',
    roles: ['ADMIN'],
  },
  {
    code: 'MOD-17',
    title: 'CRM Clientes B2B',
    description: 'Gestión de clientes corporativos, cotizaciones y cartera.',
    href: '/crm',
    category: 'ADMIN',
    categoryLabel: 'Administración',
    icon: Briefcase,
    accentClass: 'bg-[#EFEFF2] border-[#CAC9D2] text-[#3F3F46]',
    roles: ['ADMIN'],
  },
  {
    code: 'MOD-18',
    title: 'Historial Telegram Bot',
    description: 'Auditoría en tiempo real de consultas operativas y asistente IA.',
    href: '/chat-bot',
    category: 'ADMIN',
    categoryLabel: 'Administración',
    icon: Bot,
    accentClass: 'bg-[#E9F6F4] border-[#B7DDD7] text-[#0F766E]',
    roles: ['ADMIN'],
  },
  {
    code: 'MOD-19',
    title: 'Notificaciones',
    description: 'Alertas operativas, auditoría de eventos críticos y trazabilidad.',
    href: '/notificaciones',
    category: 'ADMIN',
    categoryLabel: 'Administración',
    icon: Bell,
    accentClass: 'bg-[#F5EFE0] border-[#D8C59B] text-[#78591C]',
    roles: ['ADMIN'],
  },
];

interface ActiveShiftInfo {
  id: string;
  cajero_nombre: string;
  usuario_username?: string;
  caja_nombre: string;
  numero_turno?: number;
  hora_apertura: string;
  estado: string;
}

export default function WelcomePage() {
  const { user } = useAuth();
  const [empresa, setEmpresa] = useState<EmpresaConfig>(DEFAULT_EMPRESA_CONFIG);
  const [isDesktop, setIsDesktop] = useState(false);
  const [terminalCaja, setTerminalCaja] = useState('Caja Principal');
  const [activeShift, setActiveShift] = useState<ActiveShiftInfo | null>(null);
  const [shiftLoaded, setShiftLoaded] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const [categoryFilter, setCategoryFilter] = useState<'TODOS' | ModuleCategory>('TODOS');
  const [search, setSearch] = useState('');
  const [viewLayout, setViewLayout] = useState<'GRID' | 'LIST'>('GRID');

  // Modal de configuración Multi-Empresa (solo ADMIN)
  const [showEmpresaModal, setShowEmpresaModal] = useState(false);
  const [empresaForm, setEmpresaForm] = useState<EmpresaConfig>(DEFAULT_EMPRESA_CONFIG);
  const [savingEmpresa, setSavingEmpresa] = useState(false);
  const [empresaMsg, setEmpresaMsg] = useState('');

  const isAdmin = hasFullSuiteAccess(user);
  const userRole = isAdmin ? 'ADMIN' : (user?.role || 'OPERATIVO_POS');

  useEffect(() => {
    setIsDesktop(isTauriDesktop());
    const caja = getTerminalCajaNombre();
    setTerminalCaja(caja);

    fetch('/api/empresa', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.empresa) {
          const emp = saveCachedEmpresaConfig(d.empresa);
          syncEmpresaToPosConfig(emp);
          setEmpresa(emp);
          setEmpresaForm(emp);
        }
      })
      .catch(() => {});

    const fetchLocalShift = async () => {
      try {
        let resolvedCaja = caja;
        try {
          const deviceId = getOrCreateDeviceId();
          const ip = await getLocalIpAddress();
          const cajasRes = await fetch(
            `/api/pos/cajas?device_id=${encodeURIComponent(deviceId)}&ip=${encodeURIComponent(ip)}`,
            { cache: 'no-store' }
          );
          if (cajasRes.ok) {
            const cajasData = await cajasRes.json();
            if (cajasData?.boundCaja?.nombre) {
              resolvedCaja = String(cajasData.boundCaja.nombre);
              setTerminalCaja(resolvedCaja);
              setBoundTerminalCajaNombre(resolvedCaja);
            }
          }
        } catch {
          // ignore offline error
        }

        const fecha = getColombiaDateStr();
        const res = await fetch(`/api/pos?fecha=${encodeURIComponent(fecha)}&caja=${encodeURIComponent(resolvedCaja)}`, {
          cache: 'no-store',
        });
        if (res.ok) {
          const data = await res.json();
          const sesion = data?.sesionActiva;
          if (sesion && sesion.estado === 'ABIERTA') {
            setActiveShift(sesion);
            window.dispatchEvent(new CustomEvent('eliana-shift-state-changed', { detail: { isOpen: true } }));
          } else {
            setActiveShift(null);
            window.dispatchEvent(new CustomEvent('eliana-shift-state-changed', { detail: { isOpen: false } }));
          }
        }
      } catch {
        setActiveShift(null);
      } finally {
        setShiftLoaded(true);
      }
    };

    void fetchLocalShift();
  }, []);

  useEffect(() => {
    if (!activeShift?.hora_apertura) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [activeShift?.hora_apertura]);

  const permittedModules = useMemo(() => {
    if (isAdmin) return ALL_MODULES;
    if (isBodegaRestrictedUser(user)) {
      return ALL_MODULES.filter(
        (m) =>
          ['/pos', '/costeo-diario', '/inventario-consolidado'].includes(m.href) &&
          canUserAccessPath(user, m.href)
      );
    }
    return ALL_MODULES.filter((m) => canUserAccessPath(user, m.href));
  }, [isAdmin, user]);

  const visibleModules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return permittedModules.filter((m) => {
      if (categoryFilter !== 'TODOS' && m.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.description.toLowerCase().includes(q) ||
        m.categoryLabel.toLowerCase().includes(q) ||
        m.code.toLowerCase().includes(q)
      );
    });
  }, [permittedModules, categoryFilter, search]);

  const elapsedHMS = useMemo(() => {
    return activeShift?.hora_apertura ? formatDurationHMS(activeShift.hora_apertura, nowMs) : '00:00:00';
  }, [activeShift?.hora_apertura, nowMs]);

  const handleSaveEmpresa = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingEmpresa(true);
    setEmpresaMsg('');
    try {
      const res = await fetch('/api/empresa', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(empresaForm),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        setEmpresaMsg(data?.error || 'No se pudo guardar.');
      } else {
        const emp = saveCachedEmpresaConfig(data.empresa);
        syncEmpresaToPosConfig(emp);
        setEmpresa(emp);
        setEmpresaForm(emp);
        setShowEmpresaModal(false);
      }
    } catch {
      setEmpresaMsg('Error de red al guardar la empresa.');
    } finally {
      setSavingEmpresa(false);
    }
  };

  const showCompanySubtitle =
    empresa.nombre_comercial &&
    empresa.nombre_comercial.toUpperCase() !== 'ELIANA' &&
    empresa.nombre_comercial.toUpperCase() !== 'ELIANA POS';

  const categoryTabs: Array<{ id: 'TODOS' | ModuleCategory; label: string }> = [
    { id: 'TODOS', label: `Todos (${permittedModules.length})` },
    { id: 'OPERACION', label: 'Operación' },
    { id: 'FINANZAS', label: 'Finanzas' },
    { id: 'INVENTARIOS', label: 'Inventarios' },
    { id: 'ADMIN', label: 'Administración' },
  ];

  return (
    <div className="min-h-[calc(100dvh-3.5rem)] bg-[#FFFFFF] text-[#111111]">
      <div className="max-w-[1440px] mx-auto space-y-4">
        {/* 1. Cabecera Editorial del Hub */}
        <section className="bg-[#FFFFFF] border border-[#E4E4E7] p-4 sm:p-5">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div className="space-y-1.5 min-w-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <ElianaBrandLogo variant={isDesktop ? 'pos' : 'web'} theme="light" size="md" />
                {showCompanySubtitle && (
                  <span className="px-2 py-0.5 border border-[#E4E4E7] bg-[#FAFAFA] font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#52525B]">
                    {empresa.nombre_comercial}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-[#111111]">
                  Bienvenido, {user?.name || 'Usuario'}
                </h1>
                <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-[#71717A]">
                  Terminal: <strong className="text-[#111111]">{terminalCaja}</strong>
                </span>
              </div>
            </div>

            {isAdmin && (
              <button
                type="button"
                onClick={() => {
                  setEmpresaForm(empresa);
                  setEmpresaMsg('');
                  setShowEmpresaModal(true);
                }}
                className="self-start md:self-center inline-flex items-center gap-2 px-3.5 h-9 border border-[#E4E4E7] bg-[#FAFAFA] hover:bg-white font-mono text-[11px] font-bold uppercase tracking-[0.08em] text-[#111111] transition-colors cursor-pointer shrink-0"
              >
                <Settings2 className="w-3.5 h-3.5 text-[#1D4ED8]" />
                Configurar Empresa
              </button>
            )}
          </div>

          {/* Estado Inmediato de Caja */}
          <div className="mt-4 pt-4 border-t border-[#E4E4E7]">
            {!shiftLoaded ? (
              <div className="flex items-center gap-2.5 font-mono text-xs text-[#52525B]">
                <Clock className="w-4 h-4 animate-pulse" />
                <span>Verificando estado de caja en este equipo...</span>
              </div>
            ) : activeShift ? (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-[#EAF6EF] border border-[#B9DEC8] p-3.5">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className="w-9 h-9 border border-[#B9DEC8] bg-white flex items-center justify-center shrink-0">
                    <LockOpen className="w-4 h-4 text-[#15803D]" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs sm:text-sm font-bold text-[#15803D]">
                        Turno de Caja Abierto
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 border border-[#B9DEC8] bg-white text-[#15803D] text-[11px] font-mono font-bold tabular-nums">
                        <Clock className="w-3 h-3" />
                        {elapsedHMS}
                      </span>
                    </div>
                    <p className="text-[11px] sm:text-xs text-[#111111] mt-0.5 truncate">
                      Cajero: <strong>{activeShift.cajero_nombre}</strong> · {activeShift.caja_nombre}
                      {activeShift.numero_turno ? ` · Turno #${activeShift.numero_turno}` : ''}
                    </p>
                  </div>
                </div>

                <Link
                  href="/pos"
                  className="inline-flex items-center justify-center gap-2 px-4 h-9 bg-[#15803D] hover:bg-[#166534] text-white font-mono text-[11px] font-bold uppercase tracking-[0.1em] transition-colors shrink-0"
                >
                  <Store className="w-3.5 h-3.5" />
                  Ir a ELIANA POS
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            ) : (
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 bg-[#FAFAFA] border border-[#E4E4E7] p-3.5">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className="w-9 h-9 border border-[#E5D2A6] bg-[#FBF4E4] flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4 text-[#9A6700]" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-[#111111]">
                      No hay Turno de Caja Abierto en este equipo
                    </p>
                    <p className="text-[11px] sm:text-xs text-[#52525B] mt-0.5">
                      Ingresa a ELIANA POS para abrir turno en <strong className="text-[#111111]">{terminalCaja}</strong>.
                    </p>
                  </div>
                </div>

                <Link
                  href="/pos"
                  className="inline-flex items-center justify-center gap-2 px-4 h-9 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase tracking-[0.1em] transition-colors shrink-0"
                >
                  <Store className="w-3.5 h-3.5" />
                  Abrir ELIANA POS
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            )}
          </div>
        </section>

        {/* 2. Barra Técnica de Filtros y Búsqueda */}
        <section className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-2.5">
          {permittedModules.length > 2 && (
            <div className="flex items-center overflow-x-auto no-scrollbar border border-[#E4E4E7] bg-[#FAFAFA]">
              {categoryTabs.map((t, idx) => {
                const active = categoryFilter === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setCategoryFilter(t.id)}
                    className={`px-3 h-9 font-mono text-[10px] font-bold uppercase tracking-[0.1em] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                      idx > 0 ? 'border-l border-[#E4E4E7]' : ''
                    } ${
                      active
                        ? 'bg-[#111111] text-white'
                        : 'bg-[#FAFAFA] text-[#52525B] hover:bg-white hover:text-[#111111]'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          )}

          <div className="flex items-center gap-2 lg:ml-auto">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[#71717A] pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar módulos..."
                className="h-9 w-full sm:w-56 pl-8 pr-3 border border-[#E4E4E7] bg-[#FFFFFF] text-xs text-[#111111] placeholder:text-[#71717A] outline-none focus:border-[#111111]"
              />
            </div>

            <div className="flex items-center border border-[#E4E4E7] shrink-0">
              <button
                type="button"
                onClick={() => setViewLayout('GRID')}
                title="Vista en cuadrícula"
                className={`w-9 h-9 flex items-center justify-center cursor-pointer ${
                  viewLayout === 'GRID' ? 'bg-[#111111] text-white' : 'bg-[#FFFFFF] text-[#52525B]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setViewLayout('LIST')}
                title="Vista en lista"
                className={`w-9 h-9 border-l border-[#E4E4E7] flex items-center justify-center cursor-pointer ${
                  viewLayout === 'LIST' ? 'bg-[#111111] text-white' : 'bg-[#FFFFFF] text-[#52525B]'
                }`}
              >
                <List className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </section>

        {/* 3. Retícula Continua 1px o Lista Editorial */}
        {visibleModules.length === 0 ? (
          <div className="border border-[#E4E4E7] bg-[#FAFAFA] p-10 text-center font-mono text-xs text-[#52525B]">
            No hay módulos que coincidan con &ldquo;{search}&rdquo;.
          </div>
        ) : viewLayout === 'GRID' ? (
          <section className="border-t border-l border-[#E4E4E7] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.href}
                  href={mod.href}
                  className="group bg-[#FAFAFA] hover:bg-[#FFFFFF] border-r border-b border-[#E4E4E7] p-4 min-h-[188px] flex flex-col justify-between transition-colors"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[10px] font-bold tracking-[0.12em] uppercase text-[#71717A]">
                        {mod.code}
                      </span>
                      <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-[#52525B]">
                        {mod.categoryLabel}
                      </span>
                    </div>

                    <div className="flex items-start gap-3 pt-1">
                      <div className={`w-9 h-9 border flex items-center justify-center shrink-0 ${mod.accentClass}`}>
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-[#111111] group-hover:underline">
                          {mod.title}
                        </h3>
                        <p className="text-xs text-[#52525B] mt-1 leading-relaxed line-clamp-2">
                          {mod.description}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mt-4 pt-2.5 border-t border-[#E4E4E7] flex items-center justify-between font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#111111]">
                    <span>Abrir Módulo</span>
                    <ArrowUpRight className="w-3.5 h-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
                  </div>
                </Link>
              );
            })}
          </section>
        ) : (
          <section className="border border-[#E4E4E7] bg-[#FFFFFF] divide-y divide-[#E4E4E7]">
            {visibleModules.map((mod) => {
              const Icon = mod.icon;
              return (
                <Link
                  key={mod.href}
                  href={mod.href}
                  className="group flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#FAFAFA] transition-colors"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-8 h-8 border flex items-center justify-center shrink-0 ${mod.accentClass}`}>
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[10px] text-[#71717A]">{mod.code}</span>
                        <h3 className="text-xs sm:text-sm font-bold text-[#111111] truncate">{mod.title}</h3>
                      </div>
                      <p className="text-[11px] text-[#52525B] truncate">{mod.description}</p>
                    </div>
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-[#52525B] group-hover:text-[#111111] shrink-0" />
                </Link>
              );
            })}
          </section>
        )}
      </div>

      {/* Modal de Configuración Multi-Empresa (Solo ADMIN) */}
      {showEmpresaModal && isAdmin && (
        <div className="fixed inset-0 z-50 bg-[#111111]/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4">
          <div className="bg-[#FFFFFF] border border-[#E4E4E7] w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#E4E4E7] flex items-center justify-between shrink-0">
              <div>
                <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#71717A]">
                  CONFIGURACIÓN GLOBAL
                </div>
                <h3 className="text-sm sm:text-base font-bold text-[#111111]">Datos de Empresa</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEmpresaModal(false)}
                className="w-8 h-8 border border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-center text-[#52525B] hover:text-[#111111] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEmpresa} className="p-5 space-y-4 overflow-y-auto safe-area-pb">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="sm:col-span-2">
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#52525B] mb-1">
                    Nombre Comercial del Restaurante
                  </label>
                  <input
                    type="text"
                    value={empresaForm.nombre_comercial}
                    onChange={(e) => setEmpresaForm((p) => ({ ...p, nombre_comercial: e.target.value }))}
                    placeholder="Ej: Restaurante El Roble"
                    className="w-full px-3 py-2 text-sm border border-[#E4E4E7] bg-[#FFFFFF] focus:outline-none focus:border-[#111111]"
                    required
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#52525B] mb-1">
                    Propietario / Razón Social
                  </label>
                  <input
                    type="text"
                    value={empresaForm.propietario}
                    onChange={(e) => setEmpresaForm((p) => ({ ...p, propietario: e.target.value }))}
                    placeholder="Opcional"
                    className="w-full px-3 py-2 text-sm border border-[#E4E4E7] bg-[#FFFFFF] focus:outline-none focus:border-[#111111]"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#52525B] mb-1">
                    NIT / Identificación
                  </label>
                  <input
                    type="text"
                    value={empresaForm.nit}
                    onChange={(e) => setEmpresaForm((p) => ({ ...p, nit: e.target.value }))}
                    placeholder="Ej: 900.123.456-7"
                    className="w-full px-3 py-2 text-sm border border-[#E4E4E7] bg-[#FFFFFF] focus:outline-none focus:border-[#111111]"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#52525B] mb-1">
                    Dirección
                  </label>
                  <input
                    type="text"
                    value={empresaForm.direccion}
                    onChange={(e) => setEmpresaForm((p) => ({ ...p, direccion: e.target.value }))}
                    placeholder="Dirección del local"
                    className="w-full px-3 py-2 text-sm border border-[#E4E4E7] bg-[#FFFFFF] focus:outline-none focus:border-[#111111]"
                  />
                </div>
                <div>
                  <label className="block font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#52525B] mb-1">
                    Teléfono
                  </label>
                  <input
                    type="text"
                    value={empresaForm.telefono}
                    onChange={(e) => setEmpresaForm((p) => ({ ...p, telefono: e.target.value }))}
                    placeholder="Teléfono de contacto"
                    className="w-full px-3 py-2 text-sm border border-[#E4E4E7] bg-[#FFFFFF] focus:outline-none focus:border-[#111111]"
                  />
                </div>
              </div>

              {empresaMsg && (
                <p className="text-xs text-[#BE123C] font-medium">{empresaMsg}</p>
              )}

              <div className="pt-2 border-t border-[#E4E4E7] flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowEmpresaModal(false)}
                  className="px-4 h-9 border border-[#E4E4E7] bg-[#FAFAFA] text-xs font-semibold text-[#52525B] hover:text-[#111111] cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingEmpresa}
                  className="inline-flex items-center gap-1.5 px-4 h-9 bg-[#111111] hover:bg-[#27272A] text-white font-mono text-[11px] font-bold uppercase tracking-[0.08em] cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  {savingEmpresa ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
