'use client';

import React, { ReactNode } from 'react';

interface EditorialPageHeaderProps {
  code?: string;
  title: string;
  subtitle?: string;
  actions?: ReactNode;
  backSlot?: ReactNode;
}

export function EditorialPageHeader({
  code,
  title,
  subtitle,
  actions,
  backSlot,
}: EditorialPageHeaderProps) {
  return (
    <header className="bg-[#FFFFFF] border border-[#DAD8D0] px-3.5 sm:px-5 py-3.5 sm:py-4">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          {backSlot && <div className="shrink-0">{backSlot}</div>}
          <div className="min-w-0">
            {code && (
              <div className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-[#85827A] mb-0.5">
                {code}
              </div>
            )}
            <h1 className="text-base sm:text-lg font-bold tracking-tight text-[#111111] truncate">
              {title}
            </h1>
            {subtitle && (
              <p className="text-[11px] sm:text-xs text-[#57554F] mt-0.5 line-clamp-2">
                {subtitle}
              </p>
            )}
          </div>
        </div>
        {actions && (
          <div className="flex items-center flex-wrap gap-2 shrink-0">
            {actions}
          </div>
        )}
      </div>
    </header>
  );
}

export interface EditorialKpiItem {
  label: string;
  value: string | number;
  hint?: string;
  tone?: 'default' | 'emerald' | 'amber' | 'rose' | 'blue';
}

const TONE_TEXT: Record<NonNullable<EditorialKpiItem['tone']>, string> = {
  default: 'text-[#111111]',
  emerald: 'text-[#15803D]',
  amber: 'text-[#9A6700]',
  rose: 'text-[#BE123C]',
  blue: 'text-[#1D4ED8]',
};

export function EditorialKpiStrip({
  items,
  columnsClass = 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4',
}: {
  items: EditorialKpiItem[];
  columnsClass?: string;
}) {
  return (
    <div className={`grid ${columnsClass} bg-[#DAD8D0] gap-px border border-[#DAD8D0]`}>
      {items.map((item, idx) => (
        <div key={idx} className="bg-[#F8F7F3] px-3.5 py-3 flex flex-col justify-between min-w-0">
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.12em] text-[#85827A] truncate">
            {item.label}
          </span>
          <span className={`text-base sm:text-lg font-bold tabular-nums mt-1 truncate ${TONE_TEXT[item.tone || 'default']}`}>
            {item.value}
          </span>
          {item.hint && (
            <span className="text-[11px] text-[#57554F] mt-0.5 truncate">
              {item.hint}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export interface EditorialTabOption<T extends string = string> {
  id: T;
  label: string;
  badge?: string | number;
  icon?: ReactNode;
}

export function EditorialTabsBar<T extends string = string>({
  tabs,
  activeId,
  onChange,
}: {
  tabs: EditorialTabOption<T>[];
  activeId: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="flex items-center overflow-x-auto no-scrollbar border border-[#DAD8D0] bg-[#F8F7F3]">
      {tabs.map((tab, idx) => {
        const active = tab.id === activeId;
        return (
          <button
            key={tab.id}
            type="button"
            onClick={() => onChange(tab.id)}
            className={`inline-flex items-center gap-1.5 px-3.5 h-10 font-mono text-[11px] font-bold uppercase tracking-[0.08em] whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              idx > 0 ? 'border-l border-[#DAD8D0]' : ''
            } ${
              active
                ? 'bg-[#111111] text-white'
                : 'bg-[#F8F7F3] text-[#57554F] hover:bg-white hover:text-[#111111]'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {tab.badge !== undefined && (
              <span
                className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums ${
                  active ? 'bg-white/20 text-white' : 'bg-[#EFECE6] text-[#111111]'
                }`}
              >
                {tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
