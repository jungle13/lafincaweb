import React, { useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  User,
} from 'lucide-react';
import ElianaBrandLogo from '@/components/brand/ElianaBrandLogo';

export interface ElianaLoginSurfaceProps {
  username: string;
  password: string;
  onUsernameChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
  loading?: boolean;
  error?: string;
  companyName?: string;
  subtitle?: string;
  terminalLabel?: string;
  terminalBadge?: string;
  submitLabel?: string;
  usernamePlaceholder?: string;
  passwordPlaceholder?: string;
  topLeftSlot?: React.ReactNode;
  windowControlsSlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
}

const DEFAULT_COMPANY_NAME = 'Choclos y Asados La Finca';

export default function ElianaLoginSurface({
  username,
  password,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
  loading = false,
  error = '',
  companyName = DEFAULT_COMPANY_NAME,
  terminalLabel,
  terminalBadge,
  submitLabel = 'Ingresar',
  usernamePlaceholder = 'Ingresa tu usuario',
  passwordPlaceholder = '••••••••',
  topLeftSlot,
  windowControlsSlot,
  footerSlot,
}: ElianaLoginSurfaceProps) {
  const [showPassword, setShowPassword] = useState(false);

  const badgeLabel =
    companyName &&
    companyName.trim().toUpperCase() !== 'ELIANA' &&
    companyName.trim().toUpperCase() !== 'ELIANA POS'
      ? companyName.trim()
      : DEFAULT_COMPANY_NAME;

  const resolvedTerminalLabel = (terminalLabel || terminalBadge || '').trim();

  return (
    <div className="min-h-screen w-full overflow-y-auto bg-[#F8FAFC] text-slate-900 flex flex-col items-center justify-center px-4 py-8 relative select-none">
      {(topLeftSlot || windowControlsSlot) && (
        <div className="fixed top-3 left-3 right-3 flex items-center justify-between gap-2 pointer-events-none z-10">
          <div className="flex items-center gap-2 pointer-events-auto">{topLeftSlot}</div>
          <div className="flex items-center gap-1.5 ml-auto pointer-events-auto">{windowControlsSlot}</div>
        </div>
      )}

      <div className="w-full max-w-md rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_8px_30px_-12px_rgba(15,23,42,0.12)] p-7 sm:p-8">
        <div className="flex flex-col items-center text-center mb-6 space-y-2.5">
          <ElianaBrandLogo variant="horizontal" theme="light" size="md" />
          <p className="text-xs font-semibold text-slate-600">{badgeLabel}</p>
          {resolvedTerminalLabel && (
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-slate-50 border border-[#E2E8F0] font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              {resolvedTerminalLabel}
            </span>
          )}
        </div>

        <h1 className="text-lg font-bold tracking-tight text-slate-900 text-center mb-5">
          Iniciar sesión
        </h1>

        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="eliana-login-username"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Usuario
            </label>
            <div className="relative flex items-center">
              <User className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
              <input
                id="eliana-login-username"
                type="text"
                value={username}
                onChange={(e) => onUsernameChange(e.target.value)}
                placeholder={usernamePlaceholder}
                autoFocus
                autoComplete="username"
                disabled={loading}
                className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-[#E2E8F0] rounded-xl text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#2563EB] focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50 disabled:text-slate-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="eliana-login-password"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Contraseña
            </label>
            <div className="relative flex items-center">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 pointer-events-none" />
              <input
                id="eliana-login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => onPasswordChange(e.target.value)}
                placeholder={passwordPlaceholder}
                autoComplete="current-password"
                disabled={loading}
                className="w-full pl-10 pr-11 py-2.5 text-sm bg-white border border-[#E2E8F0] rounded-xl text-slate-900 placeholder-slate-400 outline-none transition focus:border-[#2563EB] focus:ring-2 focus:ring-blue-600/20 disabled:bg-slate-50 disabled:text-slate-500"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={loading}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                className="absolute right-2.5 p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition cursor-pointer disabled:opacity-50"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 p-2.5 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium"
            >
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 px-4 bg-[#2563EB] hover:bg-blue-700 active:bg-blue-800 text-white text-sm font-semibold rounded-xl shadow-xs transition flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Ingresando...</span>
              </>
            ) : (
              <span>{submitLabel}</span>
            )}
          </button>
        </form>

        {footerSlot && (
          <div className="mt-5 pt-4 border-t border-[#E2E8F0]">
            {footerSlot}
          </div>
        )}
      </div>
    </div>
  );
}
