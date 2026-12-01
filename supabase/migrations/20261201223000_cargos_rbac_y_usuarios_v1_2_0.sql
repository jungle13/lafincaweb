-- 0. Eliminar constraints rígidos antiguos de cargo_area / rol_sistema
ALTER TABLE public.libro_caja_usuarios
  DROP CONSTRAINT IF EXISTS libro_caja_usuarios_cargo_area_check;
ALTER TABLE public.libro_caja_usuarios
  DROP CONSTRAINT IF EXISTS libro_caja_usuarios_rol_sistema_check;
ALTER TABLE public.libro_caja_usuarios
  ADD CONSTRAINT libro_caja_usuarios_rol_sistema_check
  CHECK (rol_sistema IN ('ADMIN', 'GESTOR', 'BODEGA', 'OPERATIVO_POS', 'SIN_ACCESO'));

-- 1. Tabla maestra de Cargos y Matriz de Accesos RBAC
CREATE TABLE IF NOT EXISTS public.pos_cargos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text UNIQUE NOT NULL,
  es_sistema boolean NOT NULL DEFAULT false,
  acceso_admin_total boolean NOT NULL DEFAULT false,
  acceso_pos_caja boolean NOT NULL DEFAULT false,
  acceso_comandas boolean NOT NULL DEFAULT false,
  acceso_libro_caja boolean NOT NULL DEFAULT false,
  acceso_costeo boolean NOT NULL DEFAULT false,
  acceso_ingreso_rapido boolean NOT NULL DEFAULT false,
  es_domiciliario boolean NOT NULL DEFAULT false,
  aplica_consumo_personal boolean NOT NULL DEFAULT true,
  orden integer NOT NULL DEFAULT 10,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Columna opcional de permisos individuales por usuario
ALTER TABLE public.libro_caja_usuarios
  ADD COLUMN IF NOT EXISTS permisos_override jsonb DEFAULT NULL;

-- 3. Insertar / normalizar los 6 cargos oficiales del establecimiento
INSERT INTO public.pos_cargos (
  nombre, es_sistema, acceso_admin_total, acceso_pos_caja, acceso_comandas,
  acceso_libro_caja, acceso_costeo, acceso_ingreso_rapido, es_domiciliario,
  aplica_consumo_personal, orden
) VALUES
  ('Administración', true, true,  true,  true,  true,  true,  true,  false, true, 1),
  ('Servicio',       true, false, true,  true,  true,  false, false, false, true, 2),
  ('Bodega',         true, false, true,  true,  true,  true,  true,  false, true, 3),
  ('Cocinero',       true, false, false, false, false, false, false, false, true, 4),
  ('Domiciliario',   true, false, false, false, false, false, false, true,  true, 5),
  ('Vigilante',      true, false, false, false, false, false, false, false, true, 6)
ON CONFLICT (nombre) DO UPDATE SET
  es_sistema = EXCLUDED.es_sistema,
  acceso_admin_total = EXCLUDED.acceso_admin_total,
  acceso_pos_caja = EXCLUDED.acceso_pos_caja,
  acceso_comandas = EXCLUDED.acceso_comandas,
  acceso_libro_caja = EXCLUDED.acceso_libro_caja,
  acceso_costeo = EXCLUDED.acceso_costeo,
  acceso_ingreso_rapido = EXCLUDED.acceso_ingreso_rapido,
  es_domiciliario = EXCLUDED.es_domiciliario,
  aplica_consumo_personal = EXCLUDED.aplica_consumo_personal,
  orden = EXCLUDED.orden;

-- 4. Migrar cargos legacy en libro_caja_usuarios
UPDATE public.libro_caja_usuarios
SET cargo_area = 'Administración'
WHERE cargo_area IN ('Dueño / Gerencia', 'Administrativos', 'Administrador', 'Gerencia');

UPDATE public.libro_caja_usuarios
SET cargo_area = 'Servicio'
WHERE cargo_area IN ('Mesero', 'Personal Caja / Servicio', 'Personal Servicio', 'Cajero');

UPDATE public.libro_caja_usuarios
SET cargo_area = 'Cocinero'
WHERE cargo_area IN ('Personal Cocina', 'Cocina');

-- 5. Garantizar cuentas Administradoras completas (admin, eliana, arturo, jackeline)
INSERT INTO public.libro_caja_usuarios (
  username, nombre_cajero, password_pin, password_sistema, pos_pin,
  rol, rol_sistema, cargo_area, caja_predeterminada, activo
) VALUES
  ('admin',     'ADMINISTRADORA', '1234', '1234', '1234', 'ADMIN', 'ADMIN', 'Administración', 'CAJA PRINCIPAL', true),
  ('eliana',    'ELIANA',         '1234', '1234', '1234', 'ADMIN', 'ADMIN', 'Administración', 'CAJA PRINCIPAL', true),
  ('arturo',    'ARTURO',         '1234', '1234', '1234', 'ADMIN', 'ADMIN', 'Administración', 'CAJA PRINCIPAL', true),
  ('jackeline', 'JACKELINE',      '1234', '1234', '1234', 'ADMIN', 'ADMIN', 'Administración', 'CAJA PRINCIPAL', true)
ON CONFLICT (username) DO UPDATE SET
  cargo_area = 'Administración',
  rol = 'ADMIN',
  rol_sistema = 'ADMIN',
  activo = true;

-- 6. Garantizar cuenta de Bodega para Juan David
UPDATE public.libro_caja_usuarios
SET cargo_area = 'Bodega',
    rol_sistema = 'BODEGA',
    rol = 'CAJERO',
    activo = true
WHERE lower(username) = 'juan';

-- 7. Unificar todas las contraseñas y PINs actuales a 1234 (mínimo 4 dígitos)
UPDATE public.libro_caja_usuarios
SET password_pin = '1234',
    password_sistema = '1234',
    pos_pin = '1234';
