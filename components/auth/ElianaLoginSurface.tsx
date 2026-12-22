import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Building2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  ShieldCheck,
  User,
  Wifi,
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
  terminalBadge?: string;
  submitLabel?: string;
  usernamePlaceholder?: string;
  passwordPlaceholder?: string;
  topLeftSlot?: React.ReactNode;
  windowControlsSlot?: React.ReactNode;
  footerSlot?: React.ReactNode;
}

const DEFAULT_COMPANY_BADGE = 'Choclos y Asados La Finca';
const DEFAULT_SUBTITLE = 'Plataforma Operativa POS & Control en Tiempo Real';

export default function ElianaLoginSurface({
  username,
  password,
  onUsernameChange,
  onPasswordChange,
  onSubmit,
  loading = false,
  error = '',
  companyName = DEFAULT_COMPANY_BADGE,
  subtitle = DEFAULT_SUBTITLE,
  terminalBadge,
  submitLabel = 'Ingresar al Sistema',
  usernamePlaceholder = 'Ingresa tu usuario',
  passwordPlaceholder = '••••••••',
  topLeftSlot,
  windowControlsSlot,
  footerSlot,
}: ElianaLoginSurfaceProps) {
  const [showPassword, setShowPassword] = useState(false);

  const safeSubtitle =
    subtitle && !/sistema\s+de\s+gesti[oó]n\s+y\s+costeo/i.test(subtitle)
      ? subtitle
      : DEFAULT_SUBTITLE;

  const badgeLabel =
    companyName &&
    companyName.trim().toUpperCase() !== 'ELIANA' &&
    companyName.trim().toUpperCase() !== 'ELIANA POS'
      ? companyName.trim()
      : DEFAULT_COMPANY_BADGE;

  return (
    <div
      className="min-h-screen w-full overflow-y-auto bg-[#F8FAFC] text-slate-900 flex flex-col justify-center items-center px-4 py-8 sm:px-6 sm:py-10 relative select-none"
      style={{
        backgroundImage:
          'radial-gradient(ellipse 75% 55% at 22% 18%, rgba(37, 99, 235, 0.08), transparent 65%), radial-gradient(ellipse 65% 50% at 85% 85%, rgba(37, 99, 235, 0.06), transparent 65%), linear-gradient(180deg, #F8FAFC 0%, #F1F5F9 100%)',
      }}
    >
      {(topLeftSlot || windowControlsSlot) && (
        <div className="w-full max-w-4xl mb-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2">{topLeftSlot}</div>
          <div className="flex items-center gap-1.5 ml-auto">{windowControlsSlot}</div>
        </div>
      )}

      <div className="w-full max-w-4xl rounded-2xl border border-[#E2E8F0] bg-[#FFFFFF] shadow-[0_18px_48px_-20px_rgba(15,23,42,0.14)] overflow-hidden grid grid-cols-1 lg:grid-cols-12">
        {/* Panel izquierdo de marca */}
        <aside
          className="lg:col-span-5 p-7 sm:p-8 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-[#E2E8F0]"
          style={{
            background: 'linear-gradient(160deg, #F8FAFC 0%, #EFF6FF 100%)',
          }}
        >
          <div className="space-y-5">
            <div className="flex items-center">
              <ElianaBrandLogo variant="horizontal" theme="light" size="lg" />
            </div>

            <div className="space-y-2.5">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-[#E2E8F0] text-xs font-semibold text-blue-700 shadow-sm">
                <Building2 className="w-3.5 h-3.5 shrink-0 text-blue-600" />
                <span>{badgeLabel}</span>
              </span>

              <h1 className="text-lg font-bold tracking-tight text-slate-900 leading-snug">
                {safeSubtitle}
              </h1>

              {terminalBadge && (
                <p className="text-[11px] font-mono uppercase tracking-wider text-slate-600 font-semibold">
                  {terminalBadge}
                </p>
              )}
            </div>
          </div>

          <ul className="mt-7 pt-6 border-t border-[#E2E8F0]/90 space-y-3.5">
            <li className="flex items-start gap-3">
              <span className="mt-0.5 w-7 h-7 rounded-lg bg-white border border-[#E2E8F0] flex items-center justify-center shrink-0 text-blue-600 shadow-xs">
                <ShieldCheck className="w-4 h-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-900 leading-tight">
                  Caja y Salón en Tiempo Real
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  Facturación ágil, comandas sincronizadas y cierres auditables.
                </p>
              </div>
            </li>

            <li className="flex items-start gap-3">
              <span className="mt-0.5 w-7 h-7 rounded-lg bg-white border border-[#E2E8F0] flex items-center justify-center shrink-0 text-blue-600 shadow-xs">
                <Wifi className="w-4 h-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-900 leading-tight">
                  Operación Continua LAN + Nube
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  Resiliencia local en red del restaurante con respaldo automático.
                </p>
              </div>
            </li>

            <li className="flex items-start gap-3">
              <span className="mt-0.5 w-7 h-7 rounded-lg bg-white border border-[#E2E8F0] flex items-center justify-center shrink-0 text-blue-600 shadow-xs">
                <Building2 className="w-4 h-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-slate-900 leading-tight">
                  Control de Inventario y Tesorería
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                  Trazabilidad unificada de turnos, cartera, compras y kardex.
                </p>
              </div>
            </li>
          </ul>
        </aside>

        {/* Panel derecho de acceso */}
        <section className="lg:col-span-7 bg-[#FFFFFF] p-7 sm:p-9 flex flex-col justify-center">
          <div className="mb-6">
            <h2 className="text-xl font-bold tracking-tight text-slate-900">
              Iniciar sesión
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Ingresa tus credenciales autorizadas para continuar.
            </p>
          </div>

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
                className="flex items-start gap-2.5 p-3 bg-red-50 border border-red-200 rounded-xl text-xs text-red-700 font-medium"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-500 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <div className="pt-1.5">
              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-[#2563EB] hover:bg-blue-700 active:bg-blue-800 text-white text-sm font-semibold rounded-xl shadow-sm hover:shadow-md transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                {loading ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Verificando acceso...</span>
                  </>
                ) : (
                  <>
                    <span>{submitLabel}</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </form>

          {footerSlot && (
            <div className="mt-6 pt-4 border-t border-[#E2E8F0]">
              {footerSlot}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
