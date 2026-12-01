'use client';

import React, { useEffect } from 'react';
import { usePathname } from 'next/navigation';

export default function MainLayoutWrapper({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isChatBot = pathname?.startsWith('/chat-bot') || pathname?.startsWith('/chat_bot');
  const isCajeroPortal =
    pathname?.startsWith('/libros-apoyo/acceso') ||
    pathname?.startsWith('/libros-apoyo/cajero') ||
    pathname?.startsWith('/pos') ||
    pathname?.startsWith('/comandero');
  const isLibrosApoyoAdmin = pathname === '/libros-apoyo';
  const isCosteoPos = pathname?.startsWith('/costeo-diario/pos');

  // Bloquear completamente el scroll del body y html cuando estamos en el chat-bot, portal cajero o costeo pos
  // para que la interfaz quede 100% encajada en pantalla sin salirse del marco
  useEffect(() => {
    if (isChatBot || isCajeroPortal || isCosteoPos) {
      window.scrollTo(0, 0);
      const originalHtmlOverflow = document.documentElement.style.overflow;
      const originalHtmlHeight = document.documentElement.style.height;
      const originalBodyOverflow = document.body.style.overflow;
      const originalBodyHeight = document.body.style.height;

      document.documentElement.style.overflow = 'hidden';
      document.documentElement.style.height = '100%';
      document.body.style.overflow = 'hidden';
      document.body.style.height = '100%';

      const preventWindowScroll = () => {
        if (window.scrollY !== 0) {
          window.scrollTo(0, 0);
        }
      };
      window.addEventListener('scroll', preventWindowScroll, { passive: true });

      return () => {
        document.documentElement.style.overflow = originalHtmlOverflow;
        document.documentElement.style.height = originalHtmlHeight;
        document.body.style.overflow = originalBodyOverflow;
        document.body.style.height = originalBodyHeight;
        window.removeEventListener('scroll', preventWindowScroll);
      };
    }
  }, [isChatBot, isCajeroPortal, isCosteoPos]);

  // 1. Portal Cajero / POS / Comandero hermético (100% fullscreen encajado al marco de pantalla)
  if (isCajeroPortal) {
    return (
      <main className="fixed inset-0 z-30 w-full h-dvh-safe overflow-hidden bg-[#F4F3EF] p-0 m-0 flex flex-col select-none overscroll-none">
        {children}
      </main>
    );
  }

  // 2. Chat-bot (pantalla completa bajo el TopHeader)
  if (isChatBot) {
    return (
      <main className="w-full flex-1 h-[calc(100vh-56px)] h-[calc(100dvh-56px)] max-h-[calc(100dvh-56px)] overflow-hidden bg-[#F4F3EF] p-0 m-0 flex flex-col select-none relative overscroll-none">
        {children}
      </main>
    );
  }

  // 3. Libro de Caja Menor (Admin) y Costeo POS: pantalla completa bajo TopHeader sin padding
  if (isLibrosApoyoAdmin || isCosteoPos) {
    return (
      <main className="eliana-web-editorial w-full flex-1 h-[calc(100vh-56px)] h-[calc(100dvh-56px)] max-h-[calc(100dvh-56px)] overflow-hidden bg-[#F4F3EF] p-0 m-0 flex flex-col min-w-0">
        {children}
      </main>
    );
  }

  // 4. Vistas estándar del sistema (estética editorial ELIANA 1px)
  return (
    <main className="eliana-web-editorial flex-1 p-2.5 sm:p-4 md:p-6 pb-8 w-full max-w-full overflow-x-hidden bg-[#F4F3EF] text-[#111111] min-w-0">
      {children}
    </main>
  );
}
