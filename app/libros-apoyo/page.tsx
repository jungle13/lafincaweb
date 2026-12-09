'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';
import LibrosApoyoContent from '@/components/libros-apoyo/LibrosApoyoContent';

export default function LibrosApoyoPage() {
  return (
    <div className="flex-1 h-full min-h-0 flex flex-col overflow-hidden">
      <React.Suspense
        fallback={
          <div className="flex flex-col items-center justify-center flex-1 h-full gap-3 text-slate-500">
            <Loader2 className="w-7 h-7 animate-spin text-slate-400" />
            <span className="text-xs font-medium">Cargando Libro de Caja...</span>
          </div>
        }
      >
        <LibrosApoyoContent modoCajeroHermetico={false} />
      </React.Suspense>
    </div>
  );
}
