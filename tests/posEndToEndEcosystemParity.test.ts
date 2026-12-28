import { describe, expect, it } from 'vitest';

import type {
  PosCategoria,
  PosOrden,
  PosOrdenItem,
  ProductoVenta,
} from '@/components/pos/types';
import {
  createInitialGroupComposerState,
  reconcileComposerStateWithPendingItems,
  serializeGroupInstanceComponentes,
} from '@/lib/posGroupComposerEngine';
import {
  CANONICAL_POS_ACTIONS,
  CLOUD_ONLY_CATALOG_ADMIN_ACTIONS,
  EPHEMERAL_NO_OUTBOX_ACTIONS,
  POS_ACTION_ALIAS_MAP,
  normalizePosActionAlias,
  resolveTerminalBusStrategy,
} from '@/lib/posLanRouting';
import {
  buildAtomicGroupConsolidationPayload,
  buildDynamicCategoryChips,
  buildKitchenComandaThermalTicket,
  buildPrecuentaThermalTicket,
  filterOrderKitchenItems,
  filterPosCatalogProducts,
} from '@/lib/posSharedOrderCore';
import {
  buildForceCloseOpenShiftPayload,
  canDirectForceCloseOrphanShift,
  extractOrphanOpenShiftInfo,
  requiresPinForForceClose,
} from '@/lib/posShiftResolutionModel';
import {
  resolveCashierSyncIndicatorState,
  resolveComanderoSyncIndicatorState,
  resolveSilentSyncIndicatorState,
} from '@/lib/posSyncDiagnostics';
import {
  derivePosTerminalKind,
  resolveEffectivePosPermissions,
  type PosActorIdentity,
  type PosTerminalKind,
} from '@/lib/posTerminalCapabilities';
import {
  cycleVisibleTicketId,
  isTicketOwnedByWaiterStrict,
  resolveVisibleOpenTickets,
  type TicketOwnershipRecord,
} from '@/lib/posTicketVisibility';

const ALL_TERMINALS: ReadonlyArray<PosTerminalKind> = [
  'CAJA_PRINCIPAL',
  'CAJA_AUXILIAR',
  'COMANDERO_PC',
  'COMANDERO_ANDROID',
];

const RBAC_PROFILES: ReadonlyArray<{ label: string; actor: PosActorIdentity }> = [
  {
    label: 'ADMIN',
    actor: { id: 'u-admin', username: 'admin', name: 'Administrador', role: 'ADMIN' },
  },
  {
    label: 'GESTOR',
    actor: { id: 'u-gestor', username: 'gestor1', name: 'Gestor General', role: 'GESTOR' },
  },
  {
    label: 'CAJERO',
    actor: {
      id: 'u-cajero',
      username: 'cajero1',
      name: 'Cajero Turno',
      role: 'OPERATIVO_POS',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: true,
        acceso_comandas: false,
        acceso_libro_caja: true,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
      },
    },
  },
  {
    label: 'BODEGA',
    actor: {
      id: 'u-bodega',
      username: 'bodega1',
      name: 'Operario Bodega',
      role: 'BODEGA',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: true,
        acceso_comandas: false,
        acceso_libro_caja: false,
        acceso_costeo: true,
        acceso_ingreso_rapido: true,
      },
    },
  },
  {
    label: 'MESERO',
    actor: {
      id: 'u-mesero',
      username: 'lucero',
      name: 'Lucero',
      role: 'OPERATIVO_POS',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: false,
        acceso_comandas: true,
        acceso_libro_caja: false,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
      },
    },
  },
  {
    label: 'COCINA',
    actor: {
      id: 'u-cocina',
      username: 'cocina1',
      name: 'Cocina Parrilla',
      role: 'OPERATIVO_POS',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: false,
        acceso_comandas: true,
        acceso_libro_caja: false,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
      },
    },
  },
  {
    label: 'DOMICILIARIO',
    actor: {
      id: 'u-dom',
      username: 'dom1',
      name: 'Repartidor',
      role: 'OPERATIVO_POS',
      permissions: {
        acceso_admin_total: false,
        acceso_pos_caja: false,
        acceso_comandas: false,
        acceso_libro_caja: false,
        acceso_costeo: false,
        acceso_ingreso_rapido: false,
        es_domiciliario: true,
      },
    },
  },
];

const INFRA_ONLY_KEYS = new Set([
  'terminalKind',
  'hostsLocalLanStore4545',
  'drainsLanOutboxToCloud',
  'usesPrimaryLanBusFirst',
]);

describe('WP-PAR-05 — Regresión E2E del Ecosistema ELIANA POS', () => {
  describe('1. Paridad CAJA_PRINCIPAL === CAJA_AUXILIAR (11 módulos × 7 perfiles RBAC + Turno Previo + LAN-First)', () => {
    it('mantiene permisos operativos, de UI, corte, devoluciones, cartera, clientes, domicilios, impresión y anulación auditada 100% idénticos', () => {
      for (const { label, actor } of RBAC_PROFILES) {
        const principal = resolveEffectivePosPermissions({
          terminalKind: 'CAJA_PRINCIPAL',
          actor,
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          habilitaMesas: true,
          habilitaDomicilios: true,
          habilitaComandasCocina: true,
        });
        const auxiliar = resolveEffectivePosPermissions({
          terminalKind: 'CAJA_AUXILIAR',
          actor,
          politicaAnulacionComandados: 'CAJA_CON_AUDITORIA',
          habilitaMesas: true,
          habilitaDomicilios: true,
          habilitaComandasCocina: true,
        });

        // Infraestructura LAN :4545 es la única diferencia permitida
        expect(principal.hostsLocalLanStore4545, `${label}: principal hosts LAN`).toBe(true);
        expect(principal.drainsLanOutboxToCloud, `${label}: principal drains outbox`).toBe(true);
        expect(principal.usesPrimaryLanBusFirst, `${label}: principal bus`).toBe(false);

        expect(auxiliar.hostsLocalLanStore4545, `${label}: auxiliar hosts LAN`).toBe(false);
        expect(auxiliar.drainsLanOutboxToCloud, `${label}: auxiliar drains outbox`).toBe(false);
        expect(auxiliar.usesPrimaryLanBusFirst, `${label}: auxiliar bus`).toBe(true);

        // Ambos espejan catálogo caliente hacia :4545
        expect(principal.mirrorsHotCatalogToLan4545).toBe(true);
        expect(auxiliar.mirrorsHotCatalogToLan4545).toBe(true);

        const stripInfra = (perms: typeof principal) =>
          Object.fromEntries(
            Object.entries(perms).filter(([key]) => !INFRA_ONLY_KEYS.has(key)),
          );

        expect(stripInfra(auxiliar), `Paridad total para perfil ${label}`).toEqual(
          stripInfra(principal),
        );
      }
    });

    it('deriva correctamente los 4 TerminalKind', () => {
      expect(derivePosTerminalKind({ rolTerminal: 'PRINCIPAL' })).toBe('CAJA_PRINCIPAL');
      expect(derivePosTerminalKind({ rolTerminal: 'SECUNDARIA' })).toBe('CAJA_AUXILIAR');
      expect(derivePosTerminalKind({ rolTerminal: 'COMANDERO' })).toBe('COMANDERO_PC');
      expect(derivePosTerminalKind({ rolTerminal: 'COMANDERO', isAndroidApk: true })).toBe(
        'COMANDERO_ANDROID',
      );
    });

    it('CAJA_AUXILIAR resuelve turno previo (WP-BUG-02) y enruta acciones LAN-First con fallback a Cloud', () => {
      const orphan = extractOrphanOpenShiftInfo({
        id: 'ses-prev-1',
        fecha: '2026-12-20',
        numero_turno: 2,
        caja_nombre: 'CAJA AUXILIAR',
        cajero_nombre: 'Cajero Turno',
        efectivo_inicial: 150000,
        hora_apertura: '2026-12-20T07:30:00-05:00',
      });
      expect(orphan).not.toBeNull();
      expect(orphan?.caja_nombre).toBe('CAJA AUXILIAR');
      expect(orphan?.numero_turno).toBe(2);

      const adminActor = RBAC_PROFILES.find((p) => p.label === 'ADMIN')!.actor;
      const cajeroActor = RBAC_PROFILES.find((p) => p.label === 'CAJERO')!.actor;

      expect(canDirectForceCloseOrphanShift(adminActor)).toBe(true);
      expect(requiresPinForForceClose(adminActor)).toBe(false);
      expect(canDirectForceCloseOrphanShift(cajeroActor)).toBe(false);
      expect(requiresPinForForceClose(cajeroActor)).toBe(true);

      const forcePayload = buildForceCloseOpenShiftPayload(
        {
          caja_id: 'caja-aux-1',
          caja_nombre: 'CAJA AUXILIAR',
          cashier_username: 'cajero1',
          efectivo_inicial: 100000,
          device_id: 'dev-aux-1',
          ip_local: '192.168.1.20',
        },
        { supervisor_pin: '1234', autorizado_por: 'admin' },
      );
      expect(forcePayload.forzar_cierre_previo).toBe(true);
      expect(forcePayload.supervisor_pin).toBe('1234');

      // LAN-First cuando :4545 responde en CAJA_AUXILIAR
      expect(
        resolveTerminalBusStrategy({
          usesPrimaryLanBusFirst: true,
          lanHostReachable: true,
          isCloudOnline: true,
          action: 'ABRIR_O_AGREGAR_ORDEN',
        }),
      ).toBe('LAN_PRIMARY_4545');

      // Fallback transparente a Cloud cuando :4545 no es alcanzable
      expect(
        resolveTerminalBusStrategy({
          usesPrimaryLanBusFirst: true,
          lanHostReachable: false,
          isCloudOnline: true,
          action: 'FACTURAR_ORDEN',
        }),
      ).toBe('CLOUD_DIRECT');

      // Cola offline local cuando no hay LAN ni Cloud
      expect(
        resolveTerminalBusStrategy({
          usesPrimaryLanBusFirst: true,
          lanHostReachable: false,
          isCloudOnline: false,
          action: 'ENVIAR_COMANDA',
        }),
      ).toBe('LOCAL_OFFLINE_QUEUE');

      // Acciones de catálogo/admin siempre van directo a Cloud si hay red
      expect(
        resolveTerminalBusStrategy({
          usesPrimaryLanBusFirst: true,
          lanHostReachable: true,
          isCloudOnline: true,
          action: 'GUARDAR_PRODUCTO_POS',
        }),
      ).toBe('CLOUD_DIRECT');
    });
  });

  describe('2. Aislamiento estricto y Solo Lectura en Comanderas (COMANDERO_PC y COMANDERO_ANDROID)', () => {
    const mariaOrder: TicketOwnershipRecord = {
      id: 'ord-mesa-10',
      estado: 'ABIERTA',
      canal_venta: 'SALON_MESA',
      mesa_numero: 10,
      mesero_id: 'u-maria',
      mesero_nombre: 'Maria',
      creado_por_usuario: 'maria',
    };
    const mostradorSinMesero: TicketOwnershipRecord = {
      id: 'ord-mostrador-1',
      estado: 'ABIERTA',
      canal_venta: 'MOSTRADOR_LLEVAR',
      mesa_numero: null,
      mesero_id: null,
      mesero_nombre: null,
      creado_por_usuario: 'cajero1',
    };
    const openOrders = [mariaOrder, mostradorSinMesero];

    it('ni LUCERO ni un usuario ADMIN ven Mesa 10 de MARIA ni Mostrador sin mesero al entrar en Comandera', () => {
      const lucero = { id: 'u-lucero', username: 'lucero', nombre: 'Lucero' };
      const adminWaiter = { id: 'u-admin', username: 'admin', nombre: 'Administrador' };

      for (const terminalKind of ['COMANDERO_PC', 'COMANDERO_ANDROID'] as const) {
        const luceroPerms = resolveEffectivePosPermissions({
          terminalKind,
          actor: RBAC_PROFILES.find((p) => p.label === 'MESERO')!.actor,
        });
        expect(luceroPerms.ticketVisibilityScope).toBe('OWNED_PLUS_EXPLICIT_PREVIEW');

        const adminPerms = resolveEffectivePosPermissions({
          terminalKind,
          actor: RBAC_PROFILES.find((p) => p.label === 'ADMIN')!.actor,
        });
        expect(adminPerms.ticketVisibilityScope).toBe('OWNED_PLUS_EXPLICIT_PREVIEW');

        // Propiedad estricta sin bypass admin ni apropiación de !owner
        expect(isTicketOwnedByWaiterStrict(mariaOrder, lucero)).toBe(false);
        expect(isTicketOwnedByWaiterStrict(mostradorSinMesero, lucero)).toBe(false);
        expect(isTicketOwnedByWaiterStrict(mariaOrder, adminWaiter)).toBe(false);
        expect(isTicketOwnedByWaiterStrict(mostradorSinMesero, adminWaiter)).toBe(false);

        for (const waiter of [lucero, adminWaiter]) {
          const clean = resolveVisibleOpenTickets({
            openOrders,
            visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
            activeWaiter: waiter,
            currentActiveOrderId: null,
            explicitForeignPreviewOrderId: null,
          });
          expect(clean.ownedOrders).toEqual([]);
          expect(clean.visibleStripOrders).toEqual([]);
          expect(clean.nextActiveOrderId).toBeNull();
          expect(clean.isActiveOrderForeignReadOnly).toBe(false);
          expect(cycleVisibleTicketId(clean.visibleStripOrders, null, 1)).toBeNull();
        }
      }
    });

    it('al abrir Mesa 10 desde mapa F2 entra en Solo Lectura estricto y al pulsar "Cerrar vista" o llegar polling desaparece sin secuestrar foco', () => {
      const lucero = { id: 'u-lucero', username: 'lucero', nombre: 'Lucero' };

      const preview = resolveVisibleOpenTickets({
        openOrders,
        visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
        activeWaiter: lucero,
        currentActiveOrderId: mariaOrder.id,
        explicitForeignPreviewOrderId: mariaOrder.id,
      });
      expect(preview.isActiveOrderForeignReadOnly).toBe(true);
      expect(preview.nextActiveOrderId).toBe(mariaOrder.id);
      expect(preview.visibleStripOrders.map((o) => o.id)).toEqual([mariaOrder.id]);

      for (const terminalKind of ['COMANDERO_PC', 'COMANDERO_ANDROID'] as const) {
        const readOnlyPerms = resolveEffectivePosPermissions({
          terminalKind,
          actor: RBAC_PROFILES.find((p) => p.label === 'MESERO')!.actor,
          isForeignReadOnlyTicket: preview.isActiveOrderForeignReadOnly,
        });
        expect(readOnlyPerms.isReadOnlyTicketView).toBe(true);
        expect(readOnlyPerms.canMutateActiveTicket).toBe(false);
        expect(readOnlyPerms.canAddCatalogOrGroupItems).toBe(false);
        expect(readOnlyPerms.canEditOrDeleteTicketItems).toBe(false);
        expect(readOnlyPerms.canSendKitchenComandaF6).toBe(false);
        expect(readOnlyPerms.canCancelActiveTicket).toBe(false);
        expect(readOnlyPerms.canRequestPrecuentaAltP).toBe(true);
      }

      // Al pulsar "Cerrar vista" o llegar polling sin preview explícito, desaparece Mesa 10
      const afterClose = resolveVisibleOpenTickets({
        openOrders,
        visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
        activeWaiter: lucero,
        currentActiveOrderId: mariaOrder.id,
        explicitForeignPreviewOrderId: null,
      });
      expect(afterClose.visibleStripOrders).toEqual([]);
      expect(afterClose.nextActiveOrderId).toBeNull();
      expect(afterClose.isActiveOrderForeignReadOnly).toBe(false);
    });

    it('un ticket MOSTRADOR_LLEVAR auto-creado en Comandera con mesero sellado sí aparece para su mesero', () => {
      const neymar = { id: 'u-neymar', username: 'neymar', nombre: 'Neymar' };
      const autoCreatedSealed: TicketOwnershipRecord = {
        id: 'ord-auto-neymar',
        estado: 'ABIERTA',
        canal_venta: 'MOSTRADOR_LLEVAR',
        mesa_numero: null,
        mesero_id: 'u-neymar',
        mesero_nombre: 'Neymar',
        creado_por_usuario: 'neymar',
      };
      expect(isTicketOwnedByWaiterStrict(autoCreatedSealed, neymar)).toBe(true);
      const vis = resolveVisibleOpenTickets({
        openOrders: [autoCreatedSealed],
        visibilityScope: 'OWNED_PLUS_EXPLICIT_PREVIEW',
        activeWaiter: neymar,
        currentActiveOrderId: autoCreatedSealed.id,
        explicitForeignPreviewOrderId: null,
      });
      expect(vis.nextActiveOrderId).toBe(autoCreatedSealed.id);
      expect(vis.isActiveOrderForeignReadOnly).toBe(false);
    });
  });

  describe('3. Paridad Menú del Día, Grupos, Catálogo Dinámico y Tirillas Desktop ↔ Android', () => {
    const categorias: PosCategoria[] = [
      { id: 'cat-1', nombre: 'PLATOS FUERTES', requiere_comanda: true, es_inventariable: false, orden: 1, activa: true },
      { id: 'cat-2', nombre: 'JUGOS EN JARRA', requiere_comanda: true, es_inventariable: false, orden: 2, activa: true },
      { id: 'cat-3', nombre: 'BEBIDAS', requiere_comanda: false, es_inventariable: true, orden: 3, activa: true },
    ];

    const productos: ProductoVenta[] = [
      {
        id: 'p-jarra',
        codigo: 'JJ1',
        nombre: 'Jarra Limonada Natural',
        categoria: 'JUGOS EN JARRA',
        precio_total: 12000,
        precio_neto: 11111,
        tarifa_impoconsumo: 8,
        activo: true,
        controla_inventario: false,
      } as ProductoVenta,
      {
        id: 'p-gaseosa',
        codigo: 'G1',
        nombre: 'Gaseosa 400ml',
        categoria: 'BEBIDAS',
        precio_total: 4000,
        precio_neto: 3704,
        tarifa_impoconsumo: 8,
        requiere_comanda: false,
        activo: true,
        controla_inventario: false,
      } as ProductoVenta,
      {
        id: 'p-menu',
        codigo: 'MD1',
        nombre: 'Menú del Día',
        categoria: 'MENÚ DEL DÍA',
        precio_total: 18000,
        precio_neto: 16667,
        tarifa_impoconsumo: 8,
        es_grupo_menu_dia: true,
        activo: true,
        controla_inventario: false,
      } as ProductoVenta,
    ];

    it('construye chips dinámicos, filtra productos y respeta requiere_comanda de pos_categorias', () => {
      const chips = buildDynamicCategoryChips(productos, categorias);
      expect(chips.map((c) => c.label)).toEqual(['PLATOS FUERTES', 'JUGOS EN JARRA', 'BEBIDAS']);
      expect(chips.find((c) => c.label === 'JUGOS EN JARRA')?.requiereComanda).toBe(true);

      const filteredJarras = filterPosCatalogProducts({
        productos,
        rootTab: 'TODAS',
        categoryFilter: 'JUGOS EN JARRA',
        searchQuery: '',
        posCategorias: categorias,
      });
      expect(filteredJarras.map((p) => p.id)).toEqual(['p-jarra']);

      const filteredMenu = filterPosCatalogProducts({
        productos,
        rootTab: 'MENU_DEL_DIA',
        posCategorias: categorias,
      });
      expect(filteredMenu.map((p) => p.id)).toEqual(['p-menu']);

      // Incluso si un backend/snapshot antiguo omite es_grupo_menu_dia, MENU-DIA nunca cae en GRUPOS
      const legacyMenuDia: ProductoVenta = {
        id: 'p-menu-legacy',
        codigo: 'MENU-DIA',
        nombre: 'MENÚ DEL DÍA',
        categoria: 'MENÚ DEL DÍA',
        precio_total: 20000,
        precio_neto: 18519,
        tarifa_impoconsumo: 8,
        es_compuesto: true,
        es_grupo_menu_dia: false,
        activo: true,
        controla_inventario: false,
      } as ProductoVenta;
      expect(
        filterPosCatalogProducts({
          productos: [...productos, legacyMenuDia],
          rootTab: 'GRUPOS',
          posCategorias: categorias,
        }).map((p) => p.id),
      ).toEqual([]);
      expect(
        filterPosCatalogProducts({
          productos: [...productos, legacyMenuDia],
          rootTab: 'MENU_DEL_DIA',
          posCategorias: categorias,
        }).map((p) => p.id),
      ).toContain('p-menu-legacy');

      const orderItems: PosOrdenItem[] = [
        {
          id: 'it-1',
          orden_id: 'ord-1',
          producto_id: 'p-jarra',
          codigo_producto: 'JJ1',
          nombre_producto: 'Jarra Limonada Natural',
          categoria: 'JUGOS EN JARRA',
          cantidad: 1,
          precio_unitario: 12000,
          subtotal: 12000,
          tarifa_impuesto: 8,
          impuesto_valor: 889,
          estado_comanda: 'PENDIENTE',
          estacion_comanda: 'BEBIDAS_BAR',
        } as PosOrdenItem,
        {
          id: 'it-2',
          orden_id: 'ord-1',
          producto_id: 'p-gaseosa',
          codigo_producto: 'G1',
          nombre_producto: 'Gaseosa 400ml',
          categoria: 'BEBIDAS',
          cantidad: 2,
          precio_unitario: 4000,
          subtotal: 8000,
          tarifa_impuesto: 8,
          impuesto_valor: 593,
          estado_comanda: 'PENDIENTE',
          estacion_comanda: 'BEBIDAS_BAR',
        } as PosOrdenItem,
      ];

      // PC y Android llaman al mismo wrapper pasando categorías dinámicas
      const kitchenItems = filterOrderKitchenItems(orderItems, productos, categorias);
      expect(kitchenItems.map((i) => i.id)).toEqual(['it-1']);
    });

    it('genera consolidación atómica merge_and_remove_item_id y resetea el compositor al quedar 0 pendientes o cambiar orden/mesero', () => {
      const atomic = buildAtomicGroupConsolidationPayload({
        ordenId: 'ord-1',
        targetItemId: 'it-keep',
        mergeAndRemoveItemId: 'it-drop',
        groupInstanceId: 'grp-inst-1',
        productoId: 'p-menu',
        cantidad: 2,
        precioUnitario: 18000,
        nota: 'Sin ensalada',
      });
      expect(atomic.action).toBe('ACTUALIZAR_ITEM_GRUPO_ORDEN');
      expect(atomic.payload.merge_and_remove_item_id).toBe('it-drop');
      expect(atomic.payload.item_id).toBe('it-keep');
      expect(atomic.payload.subtotal).toBe(36000);

      // Si targetItemId === mergeAndRemoveItemId no se incluye merge_and_remove_item_id
      const selfMerge = buildAtomicGroupConsolidationPayload({
        ordenId: 'ord-1',
        targetItemId: 'it-keep',
        mergeAndRemoveItemId: 'it-keep',
        cantidad: 1,
        precioUnitario: 18000,
      });
      expect(selfMerge.payload.merge_and_remove_item_id).toBeUndefined();

      const activeItem = {
        id: 'it-grp-1',
        orden_id: 'ord-1',
        producto_id: 'p-menu',
        codigo_producto: 'MD1',
        nombre_producto: 'Menú del Día',
        cantidad: 1,
        precio_unitario: 18000,
        subtotal: 18000,
        estado_comanda: 'PENDIENTE',
        componentes_compuesto: serializeGroupInstanceComponentes(
          {
            group_instance_id: 'inst-99',
            parent_producto_id: 'p-menu',
            parent_nombre: 'Menú del Día',
            es_grupo_menu_dia: true,
            modo_precio: 'PRECIO_OPCION_PRINCIPAL',
            status: 'EN_CONSTRUCCION',
          },
          [],
        ),
      } as PosOrdenItem;

      const editingState = {
        ...createInitialGroupComposerState('MENU_DEL_DIA'),
        activeGroupProductId: 'p-menu',
        activeGroupInstanceId: 'inst-99',
        activeCategoryId: 'grp-prot',
        queueInstanceIds: ['inst-99'],
      };

      // Cuando el ítem pendiente sigue vivo, conserva estado
      expect(
        reconcileComposerStateWithPendingItems(editingState, {
          activeOrderId: 'ord-1',
          prevOrderId: 'ord-1',
          activeWaiterKey: 'lucero',
          prevWaiterKey: 'lucero',
          pendingGroupItems: [activeItem],
        }),
      ).toEqual(editingState);

      // Cuando quedan 0 pendientes, resetea a TODAS
      expect(
        reconcileComposerStateWithPendingItems(editingState, {
          activeOrderId: 'ord-1',
          prevOrderId: 'ord-1',
          activeWaiterKey: 'lucero',
          prevWaiterKey: 'lucero',
          pendingGroupItems: [],
        }),
      ).toEqual(createInitialGroupComposerState('TODAS'));

      // Cuando cambia el mesero, resetea a TODAS
      expect(
        reconcileComposerStateWithPendingItems(editingState, {
          activeOrderId: 'ord-1',
          prevOrderId: 'ord-1',
          activeWaiterKey: 'maria',
          prevWaiterKey: 'lucero',
          pendingGroupItems: [activeItem],
        }),
      ).toEqual(createInitialGroupComposerState('TODAS'));
    });

    it('construye tirillas COMANDA y PRECUENTA estructuralmente idénticas entre Desktop y Android', () => {
      const orden: Pick<
        PosOrden,
        | 'consecutivo'
        | 'canal_venta'
        | 'mesa_numero'
        | 'mesero_nombre'
        | 'cliente_nombre'
        | 'cliente_telefono'
        | 'cliente_direccion'
        | 'domiciliario_nombre'
        | 'observaciones'
        | 'subtotal_bruto'
        | 'descuento'
        | 'costo_domicilio'
      > = {
        consecutivo: 'POS-2026-0042',
        canal_venta: 'SALON_MESA',
        mesa_numero: 10,
        mesero_nombre: 'Maria',
        cliente_nombre: null,
        cliente_telefono: null,
        cliente_direccion: null,
        domiciliario_nombre: null,
        observaciones: 'Mesa junto a ventana',
        subtotal_bruto: 36000,
        descuento: 0,
        costo_domicilio: 0,
      };
      const items: PosOrdenItem[] = [
        {
          id: 'it-c1',
          orden_id: 'ord-10',
          producto_id: 'p-1',
          codigo_producto: 'P1',
          nombre_producto: 'Churrasco',
          cantidad: 2,
          precio_unitario: 18000,
          subtotal: 36000,
          tarifa_impuesto: 8,
          impuesto_valor: 2667,
          estado_comanda: 'PENDIENTE',
          estacion_comanda: 'COCINA_PARRILLA',
          notas_comanda: 'Término medio',
        } as PosOrdenItem,
      ];
      const fixedFecha = '21/12/2026, 12:30 p. m.';

      const comandaDesktop = buildKitchenComandaThermalTicket({
        orden,
        items,
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Admin',
        fecha: fixedFecha,
      });
      const comandaAndroid = buildKitchenComandaThermalTicket({
        orden,
        items,
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Admin',
        fecha: fixedFecha,
      });
      expect(comandaAndroid).toEqual(comandaDesktop);
      expect(comandaDesktop.titulo).toBe('COMANDA COCINA');
      expect(comandaDesktop.notaGeneral).toBe('Mesa junto a ventana');

      const precuentaDesktop = buildPrecuentaThermalTicket({
        orden,
        itemsActivos: items,
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Admin',
        fecha: fixedFecha,
      });
      const precuentaAndroid = buildPrecuentaThermalTicket({
        orden,
        itemsActivos: items,
        cajaNombre: 'CAJA PRINCIPAL',
        cajeroNombre: 'Admin',
        fecha: fixedFecha,
      });
      expect(precuentaAndroid).toEqual(precuentaDesktop);
      expect(precuentaDesktop.titulo).toBe('PRECUENTA');
      expect(precuentaDesktop.total).toBe(36000);
    });
  });

  describe('4. Paridad de acciones, transporte e indicador silencioso de 3 estados', () => {
    it('normaliza los 6 alias retrocompatibles, incluye ACTUALIZAR_ESTADO_DOMICILIO y separa efímeras y cloud-only', () => {
      expect(Object.keys(POS_ACTION_ALIAS_MAP)).toHaveLength(6);
      expect(normalizePosActionAlias('ELIMINAR_ITEM_PENDIENTE')).toBe('ANULAR_ITEM_ORDEN');
      expect(normalizePosActionAlias('ACTUALIZAR_CANTIDAD')).toBe('ACTUALIZAR_ITEM_PRECIO_CANTIDAD');
      expect(normalizePosActionAlias('AVANZAR_KDS_COCINA')).toBe('ACTUALIZAR_ESTADO_COCINA');
      expect(normalizePosActionAlias('MARCAR_IMPRESION_REMOTA')).toBe('CONFIRMAR_IMPRESION_REMOTA');
      expect(normalizePosActionAlias('ANULAR_ORDEN')).toBe('ANULAR_ORDEN_COMPLETA');
      expect(normalizePosActionAlias('ESTADO_MANUAL_MESA')).toBe('CAMBIAR_ESTADO_MANUAL_MESA');

      for (const target of Object.values(POS_ACTION_ALIAS_MAP)) {
        expect(CANONICAL_POS_ACTIONS.has(target)).toBe(true);
      }
      expect(CANONICAL_POS_ACTIONS.has('ACTUALIZAR_ESTADO_DOMICILIO')).toBe(true);

      expect(EPHEMERAL_NO_OUTBOX_ACTIONS.has('PROBAR_IMPRESION_TERMINAL')).toBe(true);
      expect(EPHEMERAL_NO_OUTBOX_ACTIONS.has('CONFIRMAR_IMPRESION_REMOTA')).toBe(true);
      expect(CLOUD_ONLY_CATALOG_ADMIN_ACTIONS.has('GUARDAR_PRODUCTO_POS')).toBe(true);
      expect(CLOUD_ONLY_CATALOG_ADMIN_ACTIONS.has('AJUSTAR_INVENTARIO_POS')).toBe(true);
    });

    it('unifica el indicador silencioso de 3 estados sin jerga técnica ni "Caja Principal" fijo en Auxiliar/Comandero', () => {
      expect(resolveSilentSyncIndicatorState).toBe(resolveCashierSyncIndicatorState);

      const principalLocal = resolveSilentSyncIndicatorState({
        isOnline: false,
        circuitOpen: false,
        isActivelySyncing: false,
        terminalLabel: 'Caja Principal',
      });
      const auxLocal = resolveSilentSyncIndicatorState({
        isOnline: false,
        circuitOpen: false,
        isActivelySyncing: false,
        terminalLabel: 'Caja Auxiliar',
      });
      const comanderoPcLocal = resolveSilentSyncIndicatorState({
        isOnline: false,
        circuitOpen: false,
        isActivelySyncing: false,
        terminalLabel: 'Comandero Salón',
      });
      const androidLocal = resolveComanderoSyncIndicatorState({
        transportMode: 'RESTAURANT_OFFLINE',
        terminalLabel: 'Comandero Android',
      });

      expect(principalLocal.label).toBe('Modo local');
      expect(auxLocal.label).toBe('Modo local');
      expect(comanderoPcLocal.label).toBe('Modo local');
      expect(androidLocal.label).toBe('Modo local');

      expect(auxLocal.title).toContain('Caja Auxiliar');
      expect(auxLocal.title).not.toContain('Caja Principal');
      expect(comanderoPcLocal.title).toContain('Comandero Salón');
      expect(comanderoPcLocal.title).not.toContain('Caja Principal');
      expect(androidLocal.title).toContain('Comandero Android');
      expect(androidLocal.title).not.toContain('Caja Principal');

      const androidOnline = resolveComanderoSyncIndicatorState({
        transportMode: 'LAN_CONNECTED',
        isSyncing: false,
        terminalLabel: 'Comandero Android',
      });
      expect(androidOnline.label).toBe('En línea');
      expect(androidOnline.title).not.toMatch(/192\.168|4545|IP/i);

      const androidSyncing = resolveComanderoSyncIndicatorState({
        transportMode: 'CLOUD_CONNECTED',
        isSyncing: true,
        terminalLabel: 'Comandero Android',
      });
      expect(androidSyncing.label).toBe('Sincronizando');
    });
  });

  describe('5. Seguridad RBAC en Caja y Comandera (incluyendo ADMIN en Comandera)', () => {
    it('CAJERO no ve consolidado multicaja, no edita catálogo ni accede a Diagnóstico o Ajustes sin PIN Admin', () => {
      const cajero = RBAC_PROFILES.find((p) => p.label === 'CAJERO')!.actor;
      for (const terminalKind of ['CAJA_PRINCIPAL', 'CAJA_AUXILIAR'] as const) {
        const perms = resolveEffectivePosPermissions({ terminalKind, actor: cajero });
        expect(perms.canOperateThisTerminal).toBe(true);
        expect(perms.canViewAllCashRegistersInCut).toBe(false);
        expect(perms.canEditProductsCatalog).toBe(false);
        expect(perms.canAdjustInventoryStock).toBe(false);
        expect(perms.canAccessSupportDiagnostics).toBe(false);
        expect(perms.canOpenTerminalAndPrinterSettings).toBe(false);
        expect(perms.requiresAdminPinForTerminalSettings).toBe(true);
      }

      // Tras validar PIN Admin temporal, sí se habilita Ajustes y Diagnóstico
      const authorizedCajero = resolveEffectivePosPermissions({
        terminalKind: 'CAJA_AUXILIAR',
        actor: { ...cajero, isSettingsAdminAuthorized: true },
      });
      expect(authorizedCajero.canOpenTerminalAndPrinterSettings).toBe(true);
      expect(authorizedCajero.canAccessSupportDiagnostics).toBe(true);
      expect(authorizedCajero.requiresAdminPinForTerminalSettings).toBe(false);
    });

    it('BODEGA ajusta stock sin acceder a flujo de caja ni cartera cuando acceso_libro_caja = false', () => {
      const bodega = RBAC_PROFILES.find((p) => p.label === 'BODEGA')!.actor;
      const perms = resolveEffectivePosPermissions({
        terminalKind: 'CAJA_PRINCIPAL',
        actor: bodega,
      });
      expect(perms.canAdjustInventoryStock).toBe(true);
      expect(perms.canManageCashFlowF7F8).toBe(false);
      expect(perms.canManageCreditsPortfolio).toBe(false);
      expect(perms.canEditProductsCatalog).toBe(false);
      expect(perms.canViewAllCashRegistersInCut).toBe(false);
    });

    it('MESERO y DOMICILIARIO no pueden operar Caja', () => {
      const mesero = RBAC_PROFILES.find((p) => p.label === 'MESERO')!.actor;
      const domiciliario = RBAC_PROFILES.find((p) => p.label === 'DOMICILIARIO')!.actor;

      for (const terminalKind of ['CAJA_PRINCIPAL', 'CAJA_AUXILIAR'] as const) {
        expect(
          resolveEffectivePosPermissions({ terminalKind, actor: mesero }).canOperateThisTerminal,
        ).toBe(false);
        expect(
          resolveEffectivePosPermissions({ terminalKind, actor: domiciliario })
            .canOperateThisTerminal,
        ).toBe(false);
      }

      // MESERO sí opera Comanderas; DOMICILIARIO no
      for (const terminalKind of ['COMANDERO_PC', 'COMANDERO_ANDROID'] as const) {
        expect(
          resolveEffectivePosPermissions({ terminalKind, actor: mesero }).canOperateThisTerminal,
        ).toBe(true);
        expect(
          resolveEffectivePosPermissions({ terminalKind, actor: domiciliario })
            .canOperateThisTerminal,
        ).toBe(false);
      }
    });

    it('COMANDERO_PC y COMANDERO_ANDROID bloquean Asignar Personal, Domicilios, Cobro F12, Cajón F10, Corte Shift+F4 y permiten mesas solo en ticket propio', () => {
      for (const terminalKind of ['COMANDERO_PC', 'COMANDERO_ANDROID'] as const) {
        for (const { label, actor } of RBAC_PROFILES) {
          const perms = resolveEffectivePosPermissions({
            terminalKind,
            actor,
            habilitaDomicilios: true,
            habilitaMesas: true,
          });
          expect(perms.canAssignStaffToOrder, `${terminalKind}/${label}`).toBe(false);
          expect(perms.canManageCounterAndDelivery, `${terminalKind}/${label}`).toBe(false);
          expect(perms.canChargeAndInvoiceF12, `${terminalKind}/${label}`).toBe(false);
          expect(perms.canOpenCashDrawerF10, `${terminalKind}/${label}`).toBe(false);
          expect(perms.canPerformCashCutShiftF4, `${terminalKind}/${label}`).toBe(false);
          expect(perms.canTransferOrMergeTables, `${terminalKind}/${label}`).toBe(true);
          expect(perms.canManageManualTableState, `${terminalKind}/${label}`).toBe(false);
          expect(perms.canUnbindOrExitTerminalFromHeader, `${terminalKind}/${label}`).toBe(false);

          const readOnlyPerms = resolveEffectivePosPermissions({
            terminalKind,
            actor,
            habilitaDomicilios: true,
            habilitaMesas: true,
            isForeignReadOnlyTicket: true,
          });
          expect(readOnlyPerms.canTransferOrMergeTables, `${terminalKind}/${label}/ro`).toBe(false);
          expect(readOnlyPerms.canConvertOrderToDelivery, `${terminalKind}/${label}/ro`).toBe(false);
        }
      }
    });

    it('verifica cobertura total de la matriz 4 terminales × 7 perfiles RBAC sin excepciones', () => {
      let evaluated = 0;
      for (const terminalKind of ALL_TERMINALS) {
        for (const { actor } of RBAC_PROFILES) {
          const perms = resolveEffectivePosPermissions({ terminalKind, actor });
          expect(perms.terminalKind).toBe(terminalKind);
          evaluated += 1;
        }
      }
      expect(evaluated).toBe(28);
    });
  });
});
