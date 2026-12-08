'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Menu, User, Home } from 'lucide-react';
import { useSidebar } from '@/context/SidebarContext';
import { useAuth } from '@/context/AuthContext';
import OperationalNotificationBell from '@/components/notifications/OperationalNotificationBell';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';
import { getTerminalCajaNombre } from '@/lib/empresaConfig';
import { getColombiaDateStr } from '@/lib/dateUtils';
import { hasFullSuiteAccess } from '@/lib/suiteAccess';

const VIEW_TITLES: Record<string, string> = {
  '/periodos': 'Períodos Contables y Cierre Mensual',
  '/': 'Panel Principal',
  '/costeo-diario': 'Costeo Diario de Cocina',
  '/libros-apoyo': 'Libro de Caja (Tesorería)',
  '/auditoria-cocina': 'Auditoría de Costos y Mermas',
  '/recetas': 'Fichas Técnicas y Recetas',
  '/inventario-consolidado': 'Kardex e Inventario Valorizado',
  '/catalogo': 'Maestro de Insumos',
  '/compras/egresos/nuevo': 'Emitir Comprobante de Egreso (CE)',
  '/compras/egresos': 'Comprobante de Egreso (CE)',
  '/compras/nueva': 'Causar Factura / Documento Soporte',
  '/compras': 'Facturas Proveedores (CxP)',
  '/ventas': 'Ingresos por Ventas',
  '/proveedores/nuevo': 'Nuevo Proveedor',
  '/proveedores': 'Proveedores',
  '/productos-venta': 'Catálogo Productos POS',
  '/operarios': 'Gestión de Operarios',
  '/admin-pos': 'Administración POS y Tributaria',
  '/informes': 'Centro de Informes Contables y Gerenciales',
  '/chat-bot': 'Asistente IA (Telegram)',
};

export default function TopHeader() {
  const pathname = usePathname();
  const router = useRouter();
  const { toggleSidebar } = useSidebar();
  const { user, logout } = useAuth();
  const isAdmin = hasFullSuiteAccess(user);

  // El Portal Cajero / POS / Comandero es una interfaz hermética: no muestra header administrativo
  const isCajeroPortal =
    pathname?.startsWith('/libros-apoyo/acceso') ||
    pathname?.startsWith('/libros-apoyo/cajero') ||
    pathname?.startsWith('/pos') ||
    pathname?.startsWith('/comandero');

  if (isCajeroPortal) return null;

  const getModuleTitle = () => {
    if (VIEW_TITLES[pathname]) return VIEW_TITLES[pathname];
    const matchedKey = Object.keys(VIEW_TITLES)
      .sort((a, b) => b.length - a.length)
      .find((k) => k !== '/' && pathname.startsWith(k));
    if (matchedKey) return VIEW_TITLES[matchedKey];

    const cleaned = pathname.replace('/', '').replace(/-/g, ' ');
    if (!cleaned) return 'Inicio';
    return cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
  };

  const currentTitle = getModuleTitle();

  const handleLogout = async () => {
    await logout();
    router.replace('/?standby=1');
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.repeat) return;
      const isAltL = e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'l';
      const isCtrlShiftL = e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'l';
      if (!isAltL && !isCtrlShiftL) return;
      e.preventDefault();
      void handleLogout();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <header className="sticky top-0 z-30 h-14 bg-[#FFFFFF] border-b border-[#E4E4E7] px-3 md:px-6 py-2 flex items-center justify-between">
      {/* Lado Izquierdo: Botón Menú (solo ADMIN) + Logo + Título del Módulo */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        {isAdmin ? (
          <button
            onClick={toggleSidebar}
            type="button"
            title="Mostrar/Ocultar Menú Lateral"
            className="w-9 h-9 -ml-1 border border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-center text-[#111111] hover:bg-white transition-colors shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
        ) : (
          pathname !== '/' && (
            <Link
              href="/"
              title="Volver a Inicio"
              className="w-9 h-9 -ml-1 border border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-center text-[#111111] hover:bg-white transition-colors shrink-0"
            >
              <Home className="w-4 h-4" />
            </Link>
          )
        )}

        <Link
          href="/"
          title="Ir a Inicio"
          className="group flex items-center gap-2.5 min-w-0 hover:opacity-85 transition-opacity"
        >
          <ElianaBrandLogo variant="auto" theme="light" size="sm" />
          {pathname !== '/' && (
            <>
              <span className="h-4 w-px bg-[#E4E4E7] hidden sm:inline-block" />
              <h1 className="font-mono text-[11px] sm:text-xs font-bold uppercase tracking-[0.08em] text-[#52525B] truncate group-hover:text-[#111111] transition-colors">
                {currentTitle}
              </h1>
            </>
          )}
        </Link>
      </div>

      {/* Lado Derecho: Notificaciones (solo ADMIN) + Perfil de Usuario */}
      <div className="flex items-center gap-2 md:gap-3 shrink-0 select-none">
        {isAdmin && (
          <>
            <OperationalNotificationBell />
            <div className="h-5 w-px bg-[#E4E4E7] hidden sm:block" />
          </>
        )}

        <div className="flex items-center gap-1.5 sm:gap-2">
          <div className="w-8 h-8 border border-[#E4E4E7] bg-[#FAFAFA] flex items-center justify-center text-[#52525B] shrink-0">
            <User className="w-4 h-4 text-[#52525B]" />
          </div>
          <span className="hidden sm:inline font-mono text-[11px] font-bold uppercase tracking-[0.06em] text-[#111111] max-w-[140px] truncate">
            {user?.name || 'Usuario'}
          </span>
          <button
            onClick={handleLogout}
            type="button"
            title="Cerrar sesión (Alt+L)"
            className="h-8 px-2.5 border border-[#E4E4E7] bg-[#FAFAFA] font-mono text-[10px] font-bold uppercase tracking-[0.08em] text-[#52525B] hover:text-[#BE123C] hover:border-[#BE123C] hover:bg-[#FBECEE] transition-colors cursor-pointer whitespace-nowrap"
          >
            <span className="sm:hidden">Salir</span>
            <span className="hidden sm:inline">Cerrar Sesión</span>
          </button>
        </div>
      </div>
    </header>
  );
}
