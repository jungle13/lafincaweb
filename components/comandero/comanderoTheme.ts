import type { ConnectionTransportMode } from '@/lib/comanderoLanClient';

export interface ComanderoThemeTokens {
  isDark: boolean;
  canvas: string;
  surface: string;
  panel: string;
  elevated: string;
  border: string;
  text: string;
  muted: string;
  micro: string;
  input: string;
  primaryBtn: string;
  secondaryBtn: string;
  accentCardRing: string;
}

export function getComanderoTheme(themeMode: 'LIGHT' | 'DARK'): ComanderoThemeTokens {
  if (themeMode === 'DARK') {
    return {
      isDark: true,
      canvas: 'bg-[#0D0D0F] text-[#F4F4F6]',
      surface: 'bg-[#141419] text-[#F4F4F6]',
      panel: 'bg-[#1B1B22] text-[#F4F4F6]',
      elevated: 'bg-[#22222B] text-[#F4F4F6]',
      border: 'border-[#2E2E38]',
      text: 'text-[#F4F4F6]',
      muted: 'text-[#A1A1AA]',
      micro: 'text-[#71717A]',
      input: 'bg-[#09090B] border-[#2E2E38] text-[#F4F4F6] placeholder:text-[#71717A]',
      primaryBtn: 'bg-[#F4F4F6] text-[#0D0D0F]',
      secondaryBtn: 'bg-[#1B1B22] border-[#2E2E38] text-[#F4F4F6]',
      accentCardRing: 'shadow-[inset_0_0_0_2px_#3B82F6]',
    };
  }

  return {
    isDark: false,
    canvas: 'bg-[#F4F3EF] text-[#111111]',
    surface: 'bg-[#FFFFFF] text-[#111111]',
    panel: 'bg-[#F8F7F3] text-[#111111]',
    elevated: 'bg-[#EFECE6] text-[#111111]',
    border: 'border-[#DAD8D0]',
    text: 'text-[#111111]',
    muted: 'text-[#57554F]',
    micro: 'text-[#85827A]',
    input: 'bg-[#FFFFFF] border-[#DAD8D0] text-[#111111] placeholder:text-[#85827A]',
    primaryBtn: 'bg-[#111111] text-white',
    secondaryBtn: 'bg-[#F8F7F3] border-[#DAD8D0] text-[#111111]',
    accentCardRing: 'shadow-[inset_0_0_0_2px_#1D4ED8]',
  };
}

export function getTransportBadgeInfo(
  transport: ConnectionTransportMode,
  hostLabel: string,
  outboxCount: number
): { dotClass: string; label: string } {
  if (outboxCount > 0 && transport === 'OFFLINE_QUEUE') {
    return { dotClass: 'bg-amber-500', label: `Cola Offline (${outboxCount} pend.)` };
  }
  if (transport === 'LAN_WIFI') {
    return { dotClass: 'bg-emerald-500', label: `Wi-Fi LAN · ${hostLabel}` };
  }
  if (transport === 'CLOUD_4G') {
    return { dotClass: 'bg-blue-500', label: '4G / Nube Conectado' };
  }
  return { dotClass: 'bg-rose-500', label: `Sin red (${hostLabel})` };
}
