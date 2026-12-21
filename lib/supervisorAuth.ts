import { supabase } from '@/lib/supabase';
import { normalizeSystemRole, validateAdminCredentials } from '@/lib/authServer';

export type AdminSettingsAccessCode =
  | 'OK'
  | 'INVALID_CREDENTIALS'
  | 'INSUFFICIENT_PERMISSIONS'
  | 'NO_CONNECTION';

export interface AdminSettingsAccessResult {
  ok: boolean;
  code: AdminSettingsAccessCode;
  authorizerName?: string;
  adminAccessToken?: string;
}

export const ADMIN_SETTINGS_ERROR_MESSAGES: Record<Exclude<AdminSettingsAccessCode, 'OK'>, string> = {
  INVALID_CREDENTIALS: 'Contraseña o PIN incorrecto.',
  INSUFFICIENT_PERMISSIONS: 'Este usuario no tiene permisos de administración (requiere ADMIN o GESTOR).',
  NO_CONNECTION: 'Sin conexión con Caja Principal ni Servidor para validar permisos.',
};

export async function verifySupervisorPin(
  pin: string | undefined | null
): Promise<{ ok: true; supervisorName: string } | { ok: false }> {
  const cleanPin = String(pin || '').trim();
  if (!cleanPin) return { ok: false };

  try {
    const { data: supervisors } = await supabase
      .from('libro_caja_usuarios')
      .select('username, nombre_cajero, rol, rol_sistema, password_pin, password_sistema, activo')
      .eq('activo', true);

    for (const u of supervisors || []) {
      const role = normalizeSystemRole(u.rol_sistema || u.rol, u.username);
      if (role !== 'ADMIN' && role !== 'GESTOR') continue;
      const expected = String(u.password_pin || u.password_sistema || '').trim();
      if (expected && expected === cleanPin) {
        return {
          ok: true,
          supervisorName: String(u.nombre_cajero || u.username).trim(),
        };
      }
    }
  } catch (err) {
    console.warn('[verifySupervisorPin] Error consultando usuarios:', err);
  }

  for (const fallbackUser of ['admin', 'eliana', 'arturo']) {
    const okCred = validateAdminCredentials(fallbackUser, cleanPin);
    if (okCred) {
      return { ok: true, supervisorName: okCred.name };
    }
  }

  return { ok: false };
}

const STRICT_ANNULMENT_USERS = ['eliana', 'arturo', 'jackeline'] as const;

export async function verifyStrictAnnulmentAuthorizerPin(
  pin: string | undefined | null
): Promise<{ ok: true; authorizerName: string } | { ok: false }> {
  const cleanPin = String(pin || '').trim();
  if (!/^\d{4}$/.test(cleanPin)) return { ok: false };

  try {
    const { data: rows } = await supabase
      .from('libro_caja_usuarios')
      .select('username, nombre_cajero, password_pin, password_sistema, activo')
      .eq('activo', true);

    for (const u of rows || []) {
      const uname = String(u.username || '').trim().toLowerCase();
      const cname = String(u.nombre_cajero || '').trim().toLowerCase();
      const isAllowed = STRICT_ANNULMENT_USERS.some(
        (allowed) => uname === allowed || cname.includes(allowed)
      );
      if (!isAllowed) continue;
      const expectedPin = String(u.password_pin || '').trim();
      const expectedPass = String(u.password_sistema || '').trim();
      if ((expectedPin && expectedPin === cleanPin) || (expectedPass && expectedPass === cleanPin)) {
        return {
          ok: true,
          authorizerName: String(u.nombre_cajero || u.username).trim(),
        };
      }
    }
  } catch (err) {
    console.warn('[verifyStrictAnnulmentAuthorizerPin] Error consultando usuarios:', err);
  }

  for (const allowedUser of STRICT_ANNULMENT_USERS) {
    const okCred = validateAdminCredentials(allowedUser, cleanPin);
    if (okCred) {
      return { ok: true, authorizerName: okCred.name };
    }
  }

  return { ok: false };
}
