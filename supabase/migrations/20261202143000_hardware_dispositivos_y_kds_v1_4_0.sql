-- v1.4.0: Auto-detección de hardware (3nStar RPT006 + CD350), Kanban de Cocina (KDS) y trazabilidad de anulaciones
create table if not exists public.pos_dispositivos (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  tipo text not null check (tipo in ('IMPRESORA_TERMICA', 'CAJON_MONEDERO', 'PANTALLA_KDS', 'LECTOR_BARRAS')),
  conexion text not null default 'LAN_9100' check (conexion in ('LAN_9100', 'USB_WINDOWS', 'HID_USB', 'TERMINAL_APP')),
  direccion text not null default '',
  rol_uso text not null default 'SIN_ASIGNAR' check (rol_uso in ('RECIBOS_CAJA', 'COMANDAS_COCINA', 'AMBOS', 'KDS_COCINA', 'SIN_ASIGNAR')),
  caja_asignada_id uuid references public.pos_cajas(id) on delete set null,
  tiene_monedero_rj11 boolean not null default false,
  modelo_hardware text not null default '3NSTAR_RPT006',
  ancho_papel int not null default 80,
  es_contingencia_cocina boolean not null default false,
  estado_conexion text not null default 'ONLINE',
  ultima_deteccion_at timestamptz default now(),
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists idx_pos_dispositivos_direccion_unique
  on public.pos_dispositivos (direccion)
  where direccion <> '';

alter table public.pos_ordenes
  add column if not exists estado_cocina text not null default 'PENDIENTE',
  add column if not exists cocina_updated_at timestamptz;

alter table public.pos_orden_items
  add column if not exists estado_kds text not null default 'PENDIENTE',
  add column if not exists autorizado_anulacion_por text;

alter table public.pos_cajas
  add column if not exists separa_comandas_estacion boolean not null default false;
