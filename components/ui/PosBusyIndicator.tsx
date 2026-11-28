'use client';

import React from 'react';
import { Loader2 } from 'lucide-react';

export default function PosBusyIndicator({
  visible,
  label = 'Procesando...',
}: {
  visible: boolean;
  label?: string;
}) {
  if (!visible) return null;

  return (
    <>
      <div className="fixed top-0 left-0 right-0 z-[10050] h-1 bg-blue-100 overflow-hidden pointer-events-none">
        <div className="h-full w-1/3 bg-blue-600 animate-pulse rounded-r-full" />
      </div>
      <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[10051] pointer-events-none">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-zinc-900/95 text-white text-xs font-semibold shadow-lg border border-zinc-700">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
          <span>{label}</span>
        </div>
      </div>
    </>
  );
}
