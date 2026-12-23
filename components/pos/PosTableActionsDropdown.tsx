'use client';

import React, { useEffect, useRef, useState } from 'react';
import { ensureElementVisibleInScrollContainer } from '@/lib/posScrollVisibility';
import {
  ArrowRightLeft,
  Bike,
  ChevronDown,
  Merge,
  Unlink,
  UserPlus,
  Users,
  Utensils,
} from 'lucide-react';

export interface TableActionOption {
  id:
    | 'CAMBIAR_MESA'
    | 'MOVER_MESA'
    | 'UNIR_MESA'
    | 'DESASIGNAR_MESA'
    | 'PASAR_DOMICILIO'
    | 'ASIGNAR_DOMICILIARIO'
    | 'ASIGNAR_CLIENTE'
    | 'ASIGNAR_PERSONAL';
  label: string;
  shortcut?: string;
  danger?: boolean;
  onSelect: () => void;
}

interface PosTableActionsDropdownProps {
  options: TableActionOption[];
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseReturnFocus?: () => void;
  align?: 'left' | 'right';
}

function getOptionIcon(id: TableActionOption['id'], active = false) {
  const activeCls = active ? 'text-white' : '';
  switch (id) {
    case 'CAMBIAR_MESA':
      return <Utensils className={`w-3.5 h-3.5 shrink-0 ${activeCls || 'text-sky-700'}`} />;
    case 'MOVER_MESA':
      return <ArrowRightLeft className={`w-3.5 h-3.5 shrink-0 ${activeCls || 'text-indigo-700'}`} />;
    case 'UNIR_MESA':
      return <Merge className={`w-3.5 h-3.5 shrink-0 ${activeCls || 'text-indigo-700'}`} />;
    case 'DESASIGNAR_MESA':
      return <Unlink className={`w-3.5 h-3.5 shrink-0 ${activeCls || 'text-red-600'}`} />;
    case 'PASAR_DOMICILIO':
    case 'ASIGNAR_DOMICILIARIO':
      return <Bike className={`w-3.5 h-3.5 shrink-0 ${activeCls || 'text-emerald-700'}`} />;
    case 'ASIGNAR_CLIENTE':
      return <UserPlus className={`w-3.5 h-3.5 shrink-0 ${activeCls || 'text-blue-700'}`} />;
    case 'ASIGNAR_PERSONAL':
      return <Users className={`w-3.5 h-3.5 shrink-0 ${activeCls || 'text-sky-700'}`} />;
  }
}

export default function PosTableActionsDropdown({
  options,
  isOpen,
  onOpenChange,
  onCloseReturnFocus,
  align = 'left',
}: PosTableActionsDropdownProps) {
  const [activeIdx, setActiveIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!isOpen) return;
    setActiveIdx(0);
    const t = setTimeout(() => {
      itemRefs.current[0]?.focus();
    }, 15);
    return () => clearTimeout(t);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isOpen, onOpenChange]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!isOpen) {
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        e.stopPropagation();
        onOpenChange(true);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      const next = (activeIdx + 1) % Math.max(1, options.length);
      setActiveIdx(next);
      itemRefs.current[next]?.focus();
      ensureElementVisibleInScrollContainer(itemRefs.current[next], { behavior: 'smooth', marginPx: 6 });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      const prev = (activeIdx - 1 + options.length) % Math.max(1, options.length);
      setActiveIdx(prev);
      itemRefs.current[prev]?.focus();
      ensureElementVisibleInScrollContainer(itemRefs.current[prev], { behavior: 'smooth', marginPx: 6 });
    } else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      const opt = options[activeIdx];
      if (opt) {
        onOpenChange(false);
        opt.onSelect();
      }
    } else if (e.key === 'Escape' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
      onCloseReturnFocus?.();
    }
  };

  if (options.length === 0) return null;

  return (
    <div ref={containerRef} className="relative inline-block" onKeyDown={handleKeyDown}>
      <button
        type="button"
        data-testid="pos-btn-acciones-mesa"
        onClick={() => onOpenChange(!isOpen)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        className={`px-2.5 py-1.5 border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
          isOpen
            ? 'bg-zinc-900 text-white border-zinc-900'
            : 'bg-white hover:bg-zinc-50 border-zinc-300 text-zinc-900'
        }`}
      >
        <Utensils className="w-3.5 h-3.5 shrink-0" />
        <span>Acciones de Mesa</span>
        <span className={`eliana-kbd text-[9.5px] font-mono ${isOpen ? 'opacity-80' : 'text-zinc-500'}`}>
          ALT+A
        </span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
      </button>

      {isOpen && (
        <div
          role="menu"
          className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} top-full mt-1 w-64 bg-white border border-zinc-300 shadow-xl py-1 z-[10005]`}
        >
          {options.map((opt, idx) => {
            const isActive = idx === activeIdx;
            return (
              <button
                key={opt.id}
                ref={(el) => {
                  itemRefs.current[idx] = el;
                }}
                type="button"
                role="menuitem"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => {
                  onOpenChange(false);
                  opt.onSelect();
                }}
                className={`w-full px-3 py-2 text-left text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer outline-none transition-colors ${
                  isActive
                    ? opt.danger
                      ? 'bg-red-600 text-white border-l-4 border-l-red-950'
                      : 'bg-[#1D4ED8] text-white border-l-4 border-l-amber-400'
                    : opt.danger
                      ? 'text-red-700 hover:bg-red-50 border-l-4 border-l-transparent'
                      : 'text-zinc-800 hover:bg-zinc-50 border-l-4 border-l-transparent'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  {getOptionIcon(opt.id, isActive)}
                  <span className="truncate">{opt.label}</span>
                </span>
                {opt.shortcut && (
                  <span
                    className={`eliana-kbd px-1 py-0.5 border text-[9.5px] font-mono shrink-0 ${
                      isActive
                        ? opt.danger
                          ? 'bg-red-900/80 border-red-300/60 text-white'
                          : 'bg-blue-900/80 border-blue-300/60 text-white'
                        : 'bg-zinc-100 border-zinc-200 text-zinc-600'
                    }`}
                  >
                    {opt.shortcut}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
