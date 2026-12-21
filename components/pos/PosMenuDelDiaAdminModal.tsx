'use client';

import React from 'react';
import type { MenuDelDiaStep } from '@/lib/menuDelDiaClassifier';
import type { ElianaPosConfig } from '@/lib/posConfig';
import PosGroupsAndMenuManager from './PosGroupsAndMenuManager';
import type { PosCategoria, ProductoVenta } from './types';

export interface PosMenuDelDiaAdminModalProps {
  isOpen: boolean;
  productos: ProductoVenta[];
  busy?: boolean;
  onClose: () => void;
  onUpdateStep?: (
    updates: Array<{ producto_id: string; paso_menu_dia: MenuDelDiaStep | null; orden_menu_dia?: number }>
  ) => Promise<void>;
  onOptionsSynced?: (config: ElianaPosConfig) => void;
  categorias?: PosCategoria[];
  initialProductoId?: string | null;
  onGroupsUpdated?: () => Promise<void> | void;
}

export default function PosMenuDelDiaAdminModal(props: PosMenuDelDiaAdminModalProps) {
  return <PosGroupsAndMenuManager mode="modal" {...props} />;
}
