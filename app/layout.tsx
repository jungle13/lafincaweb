import { Suspense } from 'react';
import type { Metadata, Viewport } from 'next';
import { Inter, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import Sidebar from '@/components/layout/Sidebar';
import TopHeader from '@/components/layout/TopHeader';
import MobileBottomBar from '@/components/layout/MobileBottomBar';
import NavigationProgressBar from '@/components/layout/NavigationProgressBar';
import MainLayoutWrapper from '@/components/layout/MainLayoutWrapper';
import { SidebarProvider } from '@/context/SidebarContext';
import { PeriodoProvider } from '@/context/PeriodoContext';
import { NotificationProvider } from '@/context/NotificationContext';
import { AuthProvider } from '@/context/AuthContext';
import AuthGuard from '@/components/auth/AuthGuard';
import DesktopCloseGuard from '@/components/desktop/DesktopCloseGuard';

const inter = Inter({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-inter',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  variable: '--font-jetbrains-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'ELIANA — Plataforma de Gestión y Punto de Venta',
  description: 'Sistema administrativo, costeo diario, inventarios y punto de venta en tiempo real',
  icons: {
    icon: '/favicon.svg',
    shortcut: '/favicon.svg',
    apple: '/favicon.svg',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 5,
  viewportFit: 'cover',
  themeColor: '#FFFFFF',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="es" className={`${inter.variable} ${jetbrainsMono.variable}`}>
      <body className="bg-[#FFFFFF] text-[#18181B] font-sans antialiased min-h-[100dvh]">
        <Suspense fallback={null}>
          <NavigationProgressBar />
        </Suspense>
        <AuthProvider>
          <AuthGuard>
            <DesktopCloseGuard />
            <SidebarProvider>
              <PeriodoProvider>
                <NotificationProvider>
                  <div className="flex min-h-screen">
                    <Sidebar />
                    <div className="flex-1 flex flex-col min-w-0 transition-all duration-300">
                      <TopHeader />
                      <MainLayoutWrapper>
                        {children}
                      </MainLayoutWrapper>
                    </div>
                  </div>
                  {/* Navegación unificada en Sidebar (sin barra inferior duplicada) */}
                </NotificationProvider>
              </PeriodoProvider>
            </SidebarProvider>
          </AuthGuard>
        </AuthProvider>
      </body>
    </html>
  );
}
