-- v1.3.0: Emparejamiento por Token Seguro Multi-Red para Comanderos Móviles y PC
alter table public.pos_cajas
  add column if not exists device_token_hash text,
  add column if not exists pairing_code text,
  add column if not exists allow_cloud_mobile boolean not null default true;

-- Generar código de emparejamiento legible de 6 caracteres para terminales existentes sin código
update public.pos_cajas
set pairing_code = upper(substr(md5(id::text || '-' || nombre), 1, 6))
where pairing_code is null or trim(pairing_code) = '';

create index if not exists idx_pos_cajas_device_token_hash
  on public.pos_cajas (device_token_hash)
  where device_token_hash is not null;
