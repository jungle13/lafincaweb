import React, { useEffect, useRef, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { Mic } from 'lucide-react';
import '../app/globals.css';
import ComanderoMobileApp from '@/components/comandero/ComanderoMobileApp';
import CosteoMobileVoiceScreen from '@/components/costeo-diario/CosteoMobileVoiceScreen';

export type ApkRootMode = 'COMANDERO' | 'COSTEO_VOZ';

function ComanderoApkRootShell() {
  // Invariante estricto: el APK SIEMPRE arranca en modo 'COMANDERO' sin pedir permisos de audio/BT
  const [mode, setMode] = useState<ApkRootMode>('COMANDERO');
  const [isEditingOrder, setIsEditingOrder] = useState(false);
  const [rbacRejectionNotice, setRbacRejectionNotice] = useState<string | null>(null);
  const comanderoHostRef = useRef<HTMLDivElement | null>(null);

  // Ocultar acceso discreto "Bodega · Voz" mientras el mesero esté editando una orden activa (§5.1)
  useEffect(() => {
    if (mode !== 'COMANDERO') return undefined;
    const host = comanderoHostRef.current;
    if (!host) return undefined;

    const inspectActiveOrderDom = () => {
      const buttons = host.querySelectorAll('button');
      let hasPrecuentaAction = false;
      for (let i = 0; i < buttons.length; i++) {
        const txt = buttons[i].textContent?.trim();
        if (txt === 'Precuenta') {
          hasPrecuentaAction = true;
          break;
        }
      }
      setIsEditingOrder(hasPrecuentaAction);
    };

    inspectActiveOrderDom();
    const observer = new MutationObserver(inspectActiveOrderDom);
    observer.observe(host, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [mode]);

  useEffect(() => {
    if (!rbacRejectionNotice) return undefined;
    const timer = setTimeout(() => setRbacRejectionNotice(null), 4500);
    return () => clearTimeout(timer);
  }, [rbacRejectionNotice]);

  if (mode === 'COSTEO_VOZ') {
    return (
      <CosteoMobileVoiceScreen
        onExitToComandero={() => setMode('COMANDERO')}
        onRbacRejected={(msg) => {
          setRbacRejectionNotice(msg);
          setMode('COMANDERO');
        }}
      />
    );
  }

  return (
    <div ref={comanderoHostRef} className="relative w-full h-full">
      <ComanderoMobileApp />

      {!isEditingOrder && (
        <button
          type="button"
          data-eliana-no-wake="true"
          data-testid="apk-open-costeo-voz-btn"
          onClick={() => {
            setRbacRejectionNotice(null);
            setMode('COSTEO_VOZ');
          }}
          className="fixed top-14 right-3 z-[85] h-7 px-2.5 bg-slate-900/90 text-slate-100 border border-slate-700 font-mono text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1.5 shadow-sm backdrop-blur-sm cursor-pointer"
        >
          <Mic className="w-3 h-3 text-emerald-400" />
          <span>Bodega · Voz</span>
        </button>
      )}

      {rbacRejectionNotice && (
        <div
          role="alert"
          data-testid="apk-costeo-rbac-rejected"
          className="fixed top-3 left-3 right-3 z-[95] p-2.5 bg-rose-950/95 border border-rose-500 text-rose-100 font-mono text-[11px] font-bold shadow-md"
        >
          {rbacRejectionNotice}
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ComanderoApkRootShell />
  </React.StrictMode>
);
