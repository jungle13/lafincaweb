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
    <div className="eliana-pos-editorial min-h-screen w-full overflow-y-auto bg-[#F4F4F5] text-[#18181B] flex flex-col items-center justify-center p-4 relative select-none">
      {(topLeftSlot || windowControlsSlot) && (
        <div className="fixed top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none z-10">
          <div className="flex items-center gap-1.5 pointer-events-auto">{topLeftSlot}</div>
          <div className="flex items-center gap-1 ml-auto pointer-events-auto">{windowControlsSlot}</div>
        </div>
      )}

      <div className="w-full max-w-[380px] rounded-none border border-[#D4D4D8] bg-[#FFFFFF] shadow-none">
        {/* Cabecera Editorial 1px compacta */}
        <div className="px-5 py-4 border-b border-[#E4E4E7] bg-[#FAFAFA] flex flex-col gap-2">
          <div className="flex items-center justify-between gap-3">
            <ElianaBrandLogo variant="horizontal" theme="light" size="sm" />
            <span className="text-[10px] font-mono uppercase tracking-[0.08em] text-[#71717A] shrink-0">
              Acceso
            </span>
          </div>
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-[11px] font-medium text-[#52525B] leading-tight">
              {badgeLabel}
            </p>
            {resolvedTerminalLabel && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-none bg-[#FFFFFF] border border-[#E4E4E7] font-mono text-[10px] font-semibold uppercase tracking-[0.04em] text-[#52525B]">
                {resolvedTerminalLabel}
              </span>
            )}
          </div>
        </div>

        {/* Formulario compacto */}
        <form onSubmit={onSubmit} className="p-5 space-y-3.5">
          <div>
            <label
              htmlFor="eliana-login-username"
              className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[#52525B] mb-1"
            >
              Usuario
            </label>
            <div className="relative flex items-center">
              <User className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 pointer-events-none" />
              <input
                id="eliana-login-username"
                type="text"
                value={username}
                onChange={(e) => onUsernameChange(e.target.value)}
                placeholder={usernamePlaceholder}
                autoFocus
                autoComplete="username"
                disabled={loading}
                className="w-full h-9 pl-8 pr-2.5 text-[13px] bg-[#FFFFFF] border border-[#D4D4D8] rounded-none text-[#18181B] placeholder-[#A1A1AA] outline-none transition-colors focus:border-[#2563EB] disabled:bg-[#FAFAFA] disabled:text-[#71717A]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="eliana-login-password"
              className="block text-[11px] font-semibold uppercase tracking-[0.04em] text-[#52525B] mb-1"
            >
              Contraseña
            </label>
            <div className="relative flex items-center">
              <Lock className="w-3.5 h-3.5 text-[#71717A] absolute left-2.5 pointer-events-none" />
              <input
                id="eliana-login-password"
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => onPasswordChange(e.target.value)}
                placeholder={passwordPlaceholder}
                autoComplete="current-password"
                disabled={loading}
                className="w-full h-9 pl-8 pr-9 text-[13px] bg-[#FFFFFF] border border-[#D4D4D8] rounded-none text-[#18181B] placeholder-[#A1A1AA] outline-none transition-colors focus:border-[#2563EB] disabled:bg-[#FAFAFA] disabled:text-[#71717A]"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                disabled={loading}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                className="absolute right-0 top-0 h-9 w-9 flex items-center justify-center border-l border-[#E4E4E7] rounded-none text-[#71717A] hover:text-[#18181B] hover:bg-[#FAFAFA] transition-colors cursor-pointer disabled:opacity-50"
              >
                {showPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 px-2.5 py-2 bg-red-50 border border-red-300 rounded-none text-[12px] text-red-800 font-medium leading-snug"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 text-red-600 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full h-9 px-3 bg-[#18181B] hover:bg-[#27272A] active:bg-black text-white text-[13px] font-semibold rounded-none transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed mt-1"
          >
            {loading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Ingresando...</span>
              </>
            ) : (
              <span>{submitLabel}</span>
            )}
          </button>
        </form>

        {footerSlot && (
          <div className="px-5 py-2.5 border-t border-[#E4E4E7] bg-[#FAFAFA] text-[11px] text-[#52525B]">
            {footerSlot}
          </div>
        )}
      </div>
    </div>
  );
}
