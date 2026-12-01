'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';
import ComanderoLanSetupScreen from '@/components/comandero/ComanderoLanSetupScreen';
import ComanderoPinScreen from '@/components/comandero/ComanderoPinScreen';
import ComanderoTablesScreen from '@/components/comandero/ComanderoTablesScreen';
import ComanderoOrderScreen from '@/components/comandero/ComanderoOrderScreen';
import PosCompoundWizardModal from '@/components/pos/PosCompoundWizardModal';
import {
  fetchComanderoState,
  loadComanderoLanConfig,
  printViaPrimaryLan,
  saveComanderoLanConfig,
  sendComanderoOp,
  type ComanderoLanConfig,
  type ComanderoLanState,
} from '@/lib/comanderoLanClient';
import { formatThermalTicket } from '@/lib/posHardwareBridge';
import type {
  ComponenteCompuestoElegido,
  OperarioPos,
  PosMesa,
  PosOrden,
  PosOrdenItem,
  ProductoVenta,
} from '@/components/pos/types';

async function triggerHaptic(style: ImpactStyle = ImpactStyle.Light) {
  try {
    await Haptics.impact({ style });
  } catch {
    // ignore outside native Capacitor
  }
}

export default function ComanderoMobileApp() {
  const [lanConfig, setLanConfig] = useState<ComanderoLanConfig>(() => loadComanderoLanConfig());
  const [showLanSetup, setShowLanSetup] = useState(() => !loadComanderoLanConfig().hostIp);
  const [lanConnected, setLanConnected] = useState(false);
  const [state, setState] = useState<ComanderoLanState>({
    mesas: [],
    ordenes: [],
    productos: [],
    operarios: [],
  });
  const [activeWaiter, setActiveWaiter] = useState<OperarioPos | null>(null);
  const [activeOrdenId, setActiveOrdenId] = useState<string | null>(null);
  const [compoundTarget, setCompoundTarget] = useState<ProductoVenta | null>(null);
  const [busy, setBusy] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const notify = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 2800);
  }, []);

  const themeMode = lanConfig.theme || 'LIGHT';

  useEffect(() => {
    try {
      void StatusBar.setStyle({ style: themeMode === 'DARK' ? Style.Dark : Style.Light });
    } catch {
      // ignore outside native Android
    }
  }, [themeMode]);

  const syncFromPrimary = useCallback(async () => {
    if (!lanConfig.hostIp) return;
    const res = await fetchComanderoState(lanConfig);
    if (res.ok) {
      setState(res.state);
      setLanConnected(true);
    } else {
      setLanConnected(false);
    }
  }, [lanConfig]);

  useEffect(() => {
    if (!lanConfig.hostIp) return;
    void syncFromPrimary();
    const poll = setInterval(() => {
      void syncFromPrimary();
    }, 2500);
    return () => clearInterval(poll);
  }, [lanConfig.hostIp, syncFromPrimary]);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  // Botón físico / gesto Atrás nativo en Android
  const navStateRef = useRef({ showLanSetup, compoundTarget, activeOrdenId, activeWaiter });
  navStateRef.current = { showLanSetup, compoundTarget, activeOrdenId, activeWaiter };

  useEffect(() => {
    let listenerHandle: { remove: () => Promise<void> } | null = null;
    try {
      void CapacitorApp.addListener('backButton', () => {
        const cur = navStateRef.current;
        if (cur.compoundTarget) {
          setCompoundTarget(null);
          return;
        }
        if (cur.showLanSetup && lanConfig.hostIp) {
          setShowLanSetup(false);
          return;
        }
        if (cur.activeOrdenId) {
          setActiveOrdenId(null);
          return;
        }
        if (cur.activeWaiter) {
          setActiveWaiter(null);
        }
      }).then((h) => {
        listenerHandle = h;
      });
    } catch {
      // ignore outside native Capacitor
    }
    return () => {
      if (listenerHandle) void listenerHandle.remove();
    };
  }, [lanConfig.hostIp]);

  const activeOrden = useMemo(
    () => state.ordenes.find((o) => o.id === activeOrdenId) || null,
    [state.ordenes, activeOrdenId]
  );

  const activeMesa = useMemo(() => {
    if (!activeOrden?.mesa_numero) return null;
    return state.mesas.find((m) => m.numero === activeOrden.mesa_numero) || null;
  }, [state.mesas, activeOrden?.mesa_numero]);

  const handleToggleTheme = () => {
    const nextTheme = themeMode === 'DARK' ? 'LIGHT' : 'DARK';
    const nextCfg: ComanderoLanConfig = { ...lanConfig, theme: nextTheme };
    setLanConfig(nextCfg);
    saveComanderoLanConfig(nextCfg);
  };

  const handleOpenMesa = async (mesa: PosMesa) => {
    if (!activeWaiter) return;
    if (mesa.orden_activa_id) {
      setActiveOrdenId(mesa.orden_activa_id);
      return;
    }
    setBusy(true);
    try {
      const res = await sendComanderoOp(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
        canal_venta: 'SALON_MESA',
        mesa_numero: mesa.numero,
        mesero_nombre: activeWaiter.nombre_cajero,
        cajero_nombre: activeWaiter.nombre_cajero,
        items: [],
      });
      if (!res.success) {
        notify('err', res.error || 'No se pudo abrir la mesa.');
        return;
      }
      await triggerHaptic(ImpactStyle.Light);
      await syncFromPrimary();
      if (res.orden?.id) {
        setActiveOrdenId(res.orden.id);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreateParaLlevar = async () => {
    if (!activeWaiter) return;
    setBusy(true);
    try {
      const res = await sendComanderoOp(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
        canal_venta: 'MOSTRADOR_LLEVAR',
        mesero_nombre: activeWaiter.nombre_cajero,
        cajero_nombre: activeWaiter.nombre_cajero,
        items: [],
      });
      if (!res.success) {
        notify('err', res.error || 'No se pudo crear el pedido.');
        return;
      }
      await syncFromPrimary();
      if (res.orden?.id) setActiveOrdenId(res.orden.id);
    } finally {
      setBusy(false);
    }
  };

  const addProductDirect = async (
    prod: ProductoVenta,
    componentes?: ComponenteCompuestoElegido[],
    extraUnitPrice = 0,
    notas?: string
  ) => {
    if (!activeOrden || !activeWaiter) return;
    setBusy(true);
    try {
      const res = await sendComanderoOp(lanConfig, 'ABRIR_O_AGREGAR_ORDEN', {
        orden_id: activeOrden.id,
        canal_venta: activeOrden.canal_venta,
        mesa_numero: activeOrden.mesa_numero,
        mesero_nombre: activeWaiter.nombre_cajero,
        items: [
          {
            producto_id: prod.id,
            codigo_producto: prod.codigo,
            nombre_producto: prod.nombre,
            categoria: prod.categoria,
            cantidad: 1,
            precio_unitario: Number(prod.precio_total || 0) + extraUnitPrice,
            notas_comanda: notas || null,
            componentes_compuesto: componentes || null,
          },
        ],
      });
      if (!res.success) {
        notify('err', res.error || 'No se pudo agregar el producto.');
        return;
      }
      await triggerHaptic(ImpactStyle.Light);
      await syncFromPrimary();
    } finally {
      setBusy(false);
    }
  };

  const handleAddProduct = (prod: ProductoVenta) => {
    if ((prod.grupos_compuesto?.length || 0) > 0) {
      setCompoundTarget(prod);
      return;
    }
    void addProductDirect(prod);
  };

  const handleChangeQty = async (item: PosOrdenItem, delta: number) => {
    if (!activeOrden) return;
    const nextQty = Number(item.cantidad || 1) + delta;
    setBusy(true);
    try {
      if (nextQty <= 0) {
        await sendComanderoOp(lanConfig, 'ANULAR_ITEM_ORDEN', {
          orden_id: activeOrden.id,
          item_id: item.id,
        });
      } else {
        await sendComanderoOp(lanConfig, 'ACTUALIZAR_CANTIDAD_ITEM', {
          orden_id: activeOrden.id,
          item_id: item.id,
          cantidad: nextQty,
        });
      }
      await triggerHaptic(ImpactStyle.Light);
      await syncFromPrimary();
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateNote = async (item: PosOrdenItem, note: string) => {
    if (!activeOrden) return;
    setBusy(true);
    try {
      await sendComanderoOp(lanConfig, 'ACTUALIZAR_NOTA_ITEM', {
        orden_id: activeOrden.id,
        item_id: item.id,
        notas_comanda: note.trim(),
      });
      await syncFromPrimary();
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveItem = async (item: PosOrdenItem) => {
    if (!activeOrden) return;
    setBusy(true);
    try {
      await sendComanderoOp(lanConfig, 'ANULAR_ITEM_ORDEN', {
        orden_id: activeOrden.id,
        item_id: item.id,
      });
      await syncFromPrimary();
    } finally {
      setBusy(false);
    }
  };

  const handleSendComanda = async () => {
    if (!activeOrden || !activeWaiter) return;
    setBusy(true);
    try {
      const pendingItems = (activeOrden.items || []).filter(
        (it) => it.estado_comanda === 'PENDIENTE'
      );
      const res = await sendComanderoOp(lanConfig, 'ENVIAR_COMANDA', {
        orden_id: activeOrden.id,
        solo_pendientes: true,
      });
      if (!res.success) {
        notify('err', res.error || 'No se pudo enviar la comanda.');
        return;
      }

      if (pendingItems.length > 0) {
        const ticket = formatThermalTicket({
          titulo: 'COMANDA COCINA',
          subtitulo: activeOrden.mesa_numero
            ? `MESA ${activeOrden.mesa_numero}`
            : activeOrden.consecutivo,
          consecutivo: activeOrden.consecutivo,
          fecha: new Date().toLocaleString('es-CO'),
          caja: lanConfig.terminalAlias || 'Comandero Móvil',
          cajero: activeWaiter.nombre_cajero,
          canal: activeOrden.canal_venta,
          mesaNumero: activeOrden.mesa_numero,
          items: pendingItems.map((it) => ({
            nombre: it.notas_comanda
              ? `${it.nombre_producto} [${it.notas_comanda}]`
              : it.nombre_producto,
            cantidad: it.cantidad,
            precioUnitario: it.precio_unitario,
            subtotal: it.subtotal,
          })),
          subtotal: pendingItems.reduce((a, b) => a + Number(b.subtotal || 0), 0),
          total: pendingItems.reduce((a, b) => a + Number(b.subtotal || 0), 0),
          footer: `Mesero: ${activeWaiter.nombre_cajero}`,
        });
        await printViaPrimaryLan(lanConfig, ticket);
      }

      await triggerHaptic(ImpactStyle.Medium);
      notify('ok', 'Comanda enviada a cocina.');
      await syncFromPrimary();
      setActiveOrdenId(null);
    } finally {
      setBusy(false);
    }
  };

  const handlePrintPrecuenta = async () => {
    if (!activeOrden) return;
    setBusy(true);
    try {
      await sendComanderoOp(lanConfig, 'IMPRIMIR_PRECUENTA', { orden_id: activeOrden.id });
      notify('ok', 'Precuenta solicitada en Caja Principal.');
      await syncFromPrimary();
    } finally {
      setBusy(false);
    }
  };

  const handleTransferMesa = async (targetMesaNumero: number) => {
    if (!activeOrden) return;
    setBusy(true);
    try {
      const res = await sendComanderoOp(lanConfig, 'CAMBIAR_CANAL_ORDEN', {
        orden_id: activeOrden.id,
        canal_venta: 'SALON_MESA',
        mesa_numero: targetMesaNumero,
      });
      if (res.success) {
        notify('ok', `Pedido movido a Mesa ${targetMesaNumero}.`);
        await syncFromPrimary();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUnirMesa = async (targetMesaNumero: number) => {
    if (!activeOrden) return;
    setBusy(true);
    try {
      const res = await sendComanderoOp(lanConfig, 'UNIR_MESA_CONTIGUA', {
        orden_id: activeOrden.id,
        mesa_contigua_numero: targetMesaNumero,
      });
      if (res.success) {
        notify('ok', `Mesa ${targetMesaNumero} unida a la cuenta.`);
        await syncFromPrimary();
      }
    } finally {
      setBusy(false);
    }
  };

  const hostLabel = lanConfig.hostIp ? `${lanConfig.hostIp}:${lanConfig.port}` : 'Sin configurar';

  return (
    <>
      {toast && (
        <div
          className={`fixed top-14 left-1/2 -translate-x-1/2 z-[100] px-4 py-2 border font-mono text-xs font-bold ${
            toast.type === 'ok'
              ? 'bg-[#111111] border-[#111111] text-white'
              : 'bg-[#BE123C] border-[#BE123C] text-white'
          }`}
        >
          {toast.text}
        </div>
      )}

      {showLanSetup ? (
        <ComanderoLanSetupScreen
          initialConfig={lanConfig}
          themeMode={themeMode}
          canCancel={Boolean(lanConfig.hostIp)}
          onCancel={() => setShowLanSetup(false)}
          onConnected={(nextCfg) => {
            saveComanderoLanConfig(nextCfg);
            setLanConfig(nextCfg);
            setShowLanSetup(false);
          }}
        />
      ) : !activeWaiter ? (
        <ComanderoPinScreen
          operarios={state.operarios}
          hostLabel={hostLabel}
          lanConnected={lanConnected}
          themeMode={themeMode}
          onToggleTheme={handleToggleTheme}
          onOpenLanSetup={() => setShowLanSetup(true)}
          onRefreshState={() => void syncFromPrimary()}
          onSelectWaiter={(w) => {
            void triggerHaptic(ImpactStyle.Light);
            setActiveWaiter(w);
          }}
        />
      ) : activeOrden ? (
        <ComanderoOrderScreen
          orden={activeOrden}
          mesa={activeMesa}
          mesasDisponibles={state.mesas}
          productos={state.productos}
          busy={busy}
          onBackToTables={() => setActiveOrdenId(null)}
          onAddProduct={handleAddProduct}
          onChangeQty={(it, d) => void handleChangeQty(it, d)}
          onUpdateNote={(it, n) => void handleUpdateNote(it, n)}
          onRemoveItem={(it) => void handleRemoveItem(it)}
          onSendComanda={() => void handleSendComanda()}
          onPrintPrecuenta={() => void handlePrintPrecuenta()}
          onTransferMesa={(num) => void handleTransferMesa(num)}
          onUnirMesa={(num) => void handleUnirMesa(num)}
        />
      ) : (
        <ComanderoTablesScreen
          waiter={activeWaiter}
          mesas={state.mesas}
          ordenes={state.ordenes}
          hostLabel={hostLabel}
          lanConnected={lanConnected}
          nowMs={nowMs}
          themeMode={themeMode}
          onToggleTheme={handleToggleTheme}
          onOpenLanSetup={() => setShowLanSetup(true)}
          onRefreshState={() => void syncFromPrimary()}
          onLogoutWaiter={() => setActiveWaiter(null)}
          onSelectMesa={(m) => void handleOpenMesa(m)}
          onSelectOrdenParaLlevar={(o) => setActiveOrdenId(o.id)}
          onCreateParaLlevar={() => void handleCreateParaLlevar()}
        />
      )}

      {compoundTarget && (
        <PosCompoundWizardModal
          producto={compoundTarget}
          busyAction={busy}
          onClose={() => setCompoundTarget(null)}
          onConfirm={async ({ producto, precioUnitario, notasComanda, componentes }) => {
            setCompoundTarget(null);
            await addProductDirect(
              producto,
              componentes,
              Math.max(0, precioUnitario - Number(producto.precio_total || 0)),
              notasComanda
            );
          }}
        />
      )}
    </>
  );
}
