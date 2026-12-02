'use client';

import React from 'react';
import { Calendar } from 'lucide-react';

export interface MonthItem {
  key: string;
  label: string;
  count: number;
}

const MONTH_NAMES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

/**
 * Convierte una clave tipo 'YYYY-MM' (ej: '2026-11') en un nombre amigable: 'Noviembre 2026'
 */
export function formatMonthLabel(key: string): string {
  if (!key || typeof key !== 'string') return key || '';
  const parts = key.split('-');
  if (parts.length >= 2) {
    const year = parts[0];
    const mNum = parseInt(parts[1], 10);
    if (mNum >= 1 && mNum <= 12) {
      return `${MONTH_NAMES[mNum - 1]} ${year}`;
    }
  }
  return key;
}

/**
 * Construye de forma dinámica la lista de meses disponibles a partir de cualquier lista
 * de objetos que tengan `month` o `dateStr`.
 * Si se pasa `selectedMonth`, asegura que dicho mes aparezca en la lista aunque tenga 0 elementos.
 */
export function buildDynamicMonths(
  items: { month?: string; dateStr?: string }[],
  selectedMonth?: string,
  extraMonthKeys?: string[]
): MonthItem[] {
  const map = new Map<string, number>();

  items.forEach(it => {
    const mKey = it.month || (it.dateStr ? it.dateStr.slice(0, 7) : '');
    if (mKey && mKey.length >= 7) {
      map.set(mKey, (map.get(mKey) || 0) + 1);
    }
  });

  if (extraMonthKeys && Array.isArray(extraMonthKeys)) {
    extraMonthKeys.forEach(k => {
      const cleanKey = k.replace(/^per-/, '');
      if (cleanKey && cleanKey.length >= 7 && !map.has(cleanKey)) {
        map.set(cleanKey, 0);
      }
    });
  }

  if (selectedMonth && selectedMonth.length >= 7 && !map.has(selectedMonth)) {
    map.set(selectedMonth, 0);
  }

  return Array.from(map.entries())
    .sort((a, b) => b[0].localeCompare(a[0])) // Más reciente primero
    .map(([key, count]) => ({
      key,
      label: formatMonthLabel(key),
      count
    }));
}

interface MonthSidebarProps {
  months: MonthItem[];
  selectedMonth: string;
  onSelectMonth: (monthKey: string) => void;
  title?: string;
}

export default function MonthSidebar({
  months,
  selectedMonth,
  onSelectMonth,
  title = 'Meses'
}: MonthSidebarProps) {
  return (
    <aside className="w-full md:w-56 p-2.5 md:p-4 border-b md:border-b-0 md:border-r border-[#E4E4E7] bg-[#FAFAFA] shrink-0 md:space-y-1">
      <p className="hidden md:block font-mono text-[10px] font-bold text-[#71717A] uppercase tracking-[0.14em] mb-2 px-2">
        {title}
      </p>
      <div className="flex md:flex-col items-center md:items-stretch gap-1.5 overflow-x-auto no-scrollbar">
        {months.map(m => (
          <button
            key={m.key}
            type="button"
            onClick={() => onSelectMonth(m.key)}
            className={`shrink-0 md:w-full flex items-center justify-between gap-2 px-3 py-1.5 md:py-2 border text-xs font-medium text-left transition-colors cursor-pointer whitespace-nowrap ${
              selectedMonth === m.key
                ? 'bg-[#111111] text-white border-[#111111] font-semibold'
                : 'bg-[#FFFFFF] text-[#52525B] border-[#E4E4E7] hover:text-[#111111]'
            }`}
          >
            <div className="flex items-center gap-1.5 md:gap-2">
              <Calendar className={`w-3.5 h-3.5 md:w-4 md:h-4 ${selectedMonth === m.key ? 'text-white' : 'text-[#71717A]'}`} />
              <span>{m.label}</span>
            </div>
            <span className={`font-mono text-[10px] px-1.5 py-0.5 border ${
              selectedMonth === m.key
                ? 'bg-white/15 text-white border-white/25'
                : 'text-[#52525B] bg-[#FAFAFA] border-[#E4E4E7]'
            }`}>
              {m.count}
            </span>
          </button>
        ))}
      </div>
    </aside>
  );
}
