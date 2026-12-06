'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { 
  Menu,
  X,
  Home,
  ShoppingCart, 
  Beef,
  FileSpreadsheet,
  ClipboardCheck,
  BookOpen,
  TrendingUp,
  UtensilsCrossed,
  Loader2,
  Wallet,
  Bot,
  Bell,
  Briefcase,
  Building2,
  Calculator,
  Store,
  Layers,
  CalendarRange,
  ArrowDownUp
} from 'lucide-react';
import { useSidebar } from '@/context/SidebarContext';
import { useAuth } from '@/context/AuthContext';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { canUserAccessPath } from '@/lib/rbacPermissions';
import { hasFullSuiteAccess } from '@/lib/suiteAccess';

interface NavSection {
  title: string;
  items: {
    label: string;
    href: string;
    icon: any;
    adminOnly?: boolean;
  }[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    title: 'GENERAL',
    items: [
      { label: 'Panel Principal', href: '/', icon: Home },
    ],
  },
  {
    title: 'FACTURACIÓN POS & TESORERÍA',
    items: [
      { label: 'Facturación POS', href: '/pos', icon: Store },
      { label: 'Libro de Caja', href: '/libros-apoyo', icon: Wallet },
      { label: 'Ingresos por Ventas', href: '/ventas', icon: TrendingUp },
      { label: 'Clientes y Cartera (CxC)', href: '/crm', icon: Briefcase },
    ],
  },
  {
    title: 'PROVEEDORES & COMPRAS',
    items: [
      { label: 'Proveedores', href: '/proveedores', icon: Building2 },
      { label: 'Facturas Proveedores', href: '/compras', icon: ShoppingCart },
    ],
  },
  {
    title: 'COSTOS E INVENTARIOS',
    items: [
      { label: 'Costeo Diario de Cocina', href: '/costeo-diario', icon: FileSpreadsheet },
      { label: 'Movimientos Bodega-Cocina', href: '/costeo-diario/pos', icon: Calculator },
      { label: 'Kardex e Inventario Valorizado', href: '/inventario-consolidado', icon: Layers },
    ],
  },
  {
    title: 'CONTABILIDAD & INFORMES',
    items: [
      { label: 'Períodos Contables', href: '/periodos', icon: CalendarRange },
      { label: 'Centro de Informes', href: '/informes', icon: FileSpreadsheet, adminOnly: true },
    ],
  },
  {
    title: 'AUDITORÍA & CONTROL',
    items: [
      { label: 'Auditoría de Costos y Mermas', href: '/auditoria-cocina', icon: ClipboardCheck },
      { label: 'Asistente IA (Telegram)', href: '/chat-bot', icon: Bot },
      { label: 'Bitácora y Alertas', href: '/notificaciones', icon: Bell, adminOnly: true },
    ],
  },
  {
    title: 'CONFIGURACIÓN',
    items: [
      { label: 'Administración POS y Tributaria', href: '/admin-pos', icon: Building2, adminOnly: true },
      { label: 'Catálogo Productos POS', href: '/productos-venta', icon: UtensilsCrossed },
      { label: 'Fichas Técnicas y Recetas', href: '/recetas', icon: BookOpen },
      { label: 'Maestro de Insumos', href: '/catalogo', icon: Beef },
      { label: 'Kardex e Inventario', href: '/kardex', icon: ArrowDownUp },
    ],
  },
];

export default function Sidebar() {
  const pathname = usePathname();
  const { isOpen, closeSidebar } = useSidebar();
  const { user } = useAuth();
  const isAdmin = hasFullSuiteAccess(user);
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  // Limpiar pendingHref cuando cambia la ruta
  useEffect(() => {
    setPendingHref(null);
  }, [pathname]);

  // El Portal Cajero / POS / Comandero es una interfaz hermética
  const isCajeroPortal =
    pathname?.startsWith('/libros-apoyo/acceso') ||
    pathname?.startsWith('/libros-apoyo/cajero') ||
    pathname?.startsWith('/pos') ||
    pathname?.startsWith('/comandero');

  if (isCajeroPortal || !user) return null;

  return (
    <>
      {/* Backdrop con oscurecimiento suave */}
      <div
        onClick={closeSidebar}
        className={`fixed inset-0 bg-[#111111]/45 backdrop-blur-[1px] z-40 transition-opacity duration-200 ${
          isOpen ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
        aria-hidden={!isOpen}
      />

      {/* Drawer Editorial ELIANA 1px */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex flex-col bg-[#FAFAFA] text-[#111111] border-r border-[#E4E4E7] transition-transform duration-200 ease-out w-[84vw] max-w-[270px] h-dvh-safe ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Header Editorial 1px */}
        <div className="h-14 px-3.5 flex items-center justify-between border-b border-[#E4E4E7] shrink-0 bg-[#FFFFFF]">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={closeSidebar}
              title="Cerrar menú"
              className="w-8 h-8 border border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-center text-[#111111] hover:bg-white transition-colors cursor-pointer"
            >
              <Menu className="w-4 h-4" />
            </button>

            <Link
              href="/"
              onClick={closeSidebar}
              title="Ir a Principal"
              className="flex items-center select-none hover:opacity-85 transition-opacity"
            >
              <ElianaBrandLogo variant="auto" theme="light" size="sm" />
            </Link>
          </div>

          <button
            type="button"
            onClick={closeSidebar}
            title="Cerrar menú"
            className="w-8 h-8 border border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-center text-[#52525B] hover:text-[#111111] hover:bg-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Menú de Navegación Editorial 1px */}
        <nav className="flex-1 py-3 px-2.5 overflow-y-auto space-y-2.5">
          {NAV_SECTIONS.map((section, sIdx) => {
            const visibleItems = section.items.filter(
              (item) => (!item.adminOnly || isAdmin) && canUserAccessPath(user, item.href)
            );
            if (visibleItems.length === 0) return null;
            return (
            <div
              key={sIdx}
              className={sIdx > 0 ? 'border-t border-[#E4E4E7] pt-2.5 mt-2.5 space-y-1' : 'space-y-1'}
            >
              {section.title !== 'GENERAL' && (
                <div className="px-2 pt-0.5 pb-1 font-mono text-[10px] font-bold text-[#71717A] uppercase tracking-[0.14em] select-none">
                  {section.title}
                </div>
              )}

              {visibleItems.map((item, idx) => {
                const Icon = item.icon;
                const isExact = pathname === item.href;
                const isPending = pendingHref === item.href;
                const isActive = isExact || isPending;

                return (
                  <Link
                    key={idx}
                    href={item.href}
                    prefetch={true}
                    onClick={() => {
                      if (!isExact) {
                        setPendingHref(item.href);
                      }
                      closeSidebar();
                    }}
                    className={`group flex items-center justify-between px-3 py-2 text-xs transition-colors select-none border ${
                      isActive
                        ? 'bg-[#111111] text-white border-[#111111] font-semibold'
                        : 'bg-transparent border-transparent text-[#52525B] hover:bg-[#FFFFFF] hover:border-[#E4E4E7] hover:text-[#111111]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 transition-colors ${
                          isActive
                            ? 'text-white'
                            : 'text-[#71717A] group-hover:text-[#111111]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                    </div>

                    {isPending && !isExact && (
                      <Loader2 className="w-3.5 h-3.5 text-white animate-spin shrink-0" />
                    )}
                  </Link>
                );
              })}
            </div>
            );
          })}
        </nav>

        {/* Footer Editorial ELIANA */}
        <div className="p-3 px-3.5 border-t border-[#E4E4E7] text-left space-y-1 shrink-0 bg-[#FFFFFF] safe-area-pb">
          <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.1em] text-[#15803D]">
            <span className="w-1.5 h-1.5 rounded-full bg-[#15803D] inline-block animate-pulse"></span>
            <span>Nube Sincronizada</span>
          </div>
          <p className="font-mono text-[10px] text-[#71717A] leading-tight uppercase tracking-[0.08em]">
            ELIANA SUITE • OPERACIÓN 2026
          </p>
        </div>
      </aside>
    </>
  );
}
