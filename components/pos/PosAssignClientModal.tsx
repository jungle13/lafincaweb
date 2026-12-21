'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Phone, Plus, Search, UserCheck, UserPlus, X } from 'lucide-react';
import { searchPosClientes, normalizePhoneDigits } from '@/lib/posClientesUtils';
import type { PosCliente } from '@/components/pos/types';

export interface PosCrmClientOption {
  id: string;
  codigo?: string;
  nombre_contacto: string;
  telefono: string;
  empresa_entidad?: string | null;
  direccion?: string | null;
}

interface PosAssignClientModalProps {
  clientes?: PosCliente[];
  initialNombre: string;
  initialTelefono: string;
  busyAction: boolean;
  onAssign: (nombre: string, telefono: string) => void;
  onRequestCreateClient?: (initialQuery: string) => void;
  onClose: () => void;
  notify?: (type: 'ok' | 'err', msg: string) => void;
}

export default function PosAssignClientModal({
  clientes: localClientes = [],
  initialNombre,
  initialTelefono,
  busyAction,
  onAssign,
  onRequestCreateClient,
  onClose,
}: PosAssignClientModalProps) {
  const [telefono, setTelefono] = useState(initialTelefono);
  const [nombre, setNombre] = useState(initialNombre);
  const [activeField, setActiveField] = useState<'TEL' | 'NAME' | null>('TEL');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);

  const telRef = useRef<HTMLInputElement | null>(null);
  const nameRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTimeout(() => telRef.current?.focus(), 20);
  }, []);

  // Catálogo local offline-first (solo pos_clientes activos)
  const activeClientes = useMemo(
    () => localClientes.filter((c) => c && c.activo !== false),
    [localClientes]
  );

  const suggestions = useMemo(() => {
    const query = activeField === 'TEL'
      ? telefono.trim() || nombre.trim()
      : activeField === 'NAME'
        ? nombre.trim() || telefono.trim()
        : (nombre.trim() || telefono.trim());
    if (!query) {
      return activeClientes.slice(0, 6);
    }
    return searchPosClientes(activeClientes, query).slice(0, 7);
  }, [activeClientes, telefono, nombre, activeField]);

  useEffect(() => {
    setHighlightIdx(0);
  }, [telefono, nombre, activeField]);

  const handleSelectSuggestion = (cli: PosCliente) => {
    setSelectedClientId(cli.id);
    setTelefono(cli.telefono || '');
    setNombre(cli.nombre || '');
    setActiveField(null);
  };

  const hasExactExisting = useMemo(() => {
    if (selectedClientId) return true;
    const qTel = normalizePhoneDigits(telefono);
    const qName = nombre.trim().toLowerCase();
    return activeClientes.some((c) => {
      const cTel = normalizePhoneDigits(c.telefono_normalizado || c.telefono);
      const cName = String(c.nombre || '').trim().toLowerCase();
      return (qTel.length >= 7 && cTel === qTel) || (qName.length >= 2 && cName === qName);
    });
  }, [activeClientes, telefono, nombre, selectedClientId]);

  const handleOpenCreateClientModule = () => {
    const initialQuery = telefono.trim() || nombre.trim();
    onClose();
    onRequestCreateClient?.(initialQuery);
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, field: 'TEL' | 'NAME') => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (suggestions.length > 0 && activeField !== null) {
        setHighlightIdx((i) => Math.min(suggestions.length - 1, i + 1));
      } else if (field === 'TEL') {
        setActiveField('NAME');
        nameRef.current?.focus();
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (suggestions.length > 0 && highlightIdx > 0) {
        setHighlightIdx((i) => Math.max(0, i - 1));
      } else if (field === 'NAME') {
        setActiveField('TEL');
        telRef.current?.focus();
      }
      return;
    }
    if (e.key === 'Enter' && activeField && suggestions.length > 0 && !selectedClientId) {
      const picked = suggestions[highlightIdx];
      if (picked && ((field === 'TEL' && telefono.trim().length >= 3) || (field === 'NAME' && nombre.trim().length >= 2))) {
        e.preventDefault();
        e.stopPropagation();
        handleSelectSuggestion(picked);
        return;
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onAssign(nombre.trim(), telefono.trim());
  };

  return (
    <div
      data-pos-modal="true"
      className="fixed inset-0 z-[10000] bg-zinc-950/50 backdrop-blur-[1px] flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-xl border border-zinc-300 max-w-md w-full p-5 space-y-3 shadow-2xl text-xs"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-blue-600" />
            <h3 className="font-bold text-base text-zinc-900">Asignar Cliente o Personal</h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-zinc-500 hover:text-zinc-900 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* 1. Teléfono primero (opcional) */}
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-zinc-600 flex items-center justify-between">
            <span>Teléfono (opcional — busca cliente existente)</span>
            <span className="text-[10px] text-zinc-400">{activeClientes.length} locales</span>
          </label>
          <div className="relative">
            <Phone className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={telRef}
              type="text"
              autoFocus
              value={telefono}
              onFocus={() => setActiveField('TEL')}
              onChange={(e) => {
                setSelectedClientId(null);
                setTelefono(e.target.value);
                setActiveField('TEL');
              }}
              onKeyDown={(e) => handleInputKeyDown(e, 'TEL')}
              placeholder="Ej. 318 421 7095 (opcional)"
              className="w-full pl-8 pr-3 py-2 border border-zinc-300 rounded-md text-sm font-mono focus:border-blue-600 outline-none"
            />
          </div>
        </div>

        {/* 2. Nombre segundo (busca similares) */}
        <div className="space-y-1">
          <label className="text-[11px] font-bold text-zinc-600 block">
            Nombre del cliente o colaborador
          </label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              ref={nameRef}
              type="text"
              value={nombre}
              onFocus={() => setActiveField('NAME')}
              onChange={(e) => {
                setSelectedClientId(null);
                setNombre(e.target.value);
                setActiveField('NAME');
              }}
              onKeyDown={(e) => handleInputKeyDown(e, 'NAME')}
              placeholder="Escribe para buscar o registrar nombre..."
              className="w-full pl-8 pr-3 py-2 border border-zinc-300 rounded-md text-sm font-medium focus:border-blue-600 outline-none"
            />
          </div>
        </div>

        {/* Lista de coincidencias inteligentes */}
        {activeField && suggestions.length > 0 && (
          <div className="border border-zinc-200 rounded-md divide-y divide-zinc-100 max-h-44 overflow-y-auto bg-zinc-50">
            {suggestions.map((cli, idx) => (
              <button
                key={cli.id}
                type="button"
                onClick={() => handleSelectSuggestion(cli)}
                className={`w-full px-3 py-2 text-left flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                  idx === highlightIdx ? 'bg-blue-50 text-blue-950' : 'bg-white hover:bg-zinc-50 text-zinc-800'
                }`}
              >
                <div className="min-w-0">
                  <div className="font-bold text-xs truncate">{cli.nombre}</div>
                  {cli.direccion && (
                    <div className="text-[10.5px] text-zinc-500 truncate">{cli.direccion}</div>
                  )}
                </div>
                <span className="font-mono text-[11px] text-zinc-600 shrink-0">
                  {cli.telefono || 'Sin tel.'}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Acción rápida para abrir el formulario corto del módulo CLIENTES */}
        {onRequestCreateClient && !hasExactExisting && (
          <button
            type="button"
            disabled={busyAction}
            onClick={handleOpenCreateClientModule}
            className="w-full py-2 px-3 rounded-md border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>+ Crear Cliente</span>
          </button>
        )}

        <div className="flex items-center gap-2 pt-1">
          {onRequestCreateClient && hasExactExisting && (
            <button
              type="button"
              disabled={busyAction}
              onClick={handleOpenCreateClientModule}
              className="py-2.5 px-3 rounded-md border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-800 font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>+ Crear Cliente</span>
            </button>
          )}
          <button
            type="submit"
            disabled={busyAction}
            className="flex-1 py-2.5 rounded-md bg-blue-600 hover:bg-blue-700 text-white font-semibold cursor-pointer inline-flex items-center justify-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Guardar Asignación</span>
          </button>
        </div>
      </form>
    </div>
  );
}
