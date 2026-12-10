-- Google Drive as an additional destination for saved Toolify outputs.
-- Apply after schema.sql. Existing saved files remain in local Supabase Storage.
begin;

alter table public.jobs
  add column if not exists storage_provider text not null default 'local'
    check (storage_provider in ('local','google_drive')),
  add column if not exists google_drive_file_id text;

-- Saving outputs uses this key to make retries safe when a browser request
-- times out after the file upload or database insert has already completed.
-- Keep it here as well as social.sql so Drive-enabled deployments have the
-- complete saved-file schema even when they have not enabled social features.
alter table public.jobs add column if not exists idempotency_key uuid;

create index if not exists jobs_user_provider_created_idx
  on public.jobs(user_id,storage_provider,created_at desc);
create unique index if not exists jobs_google_drive_file_unique
  on public.jobs(user_id,google_drive_file_id) where google_drive_file_id is not null;
create unique index if not exists jobs_user_idempotency_unique
  on public.jobs(user_id,idempotency_key) where idempotency_key is not null;

create table if not exists public.google_drive_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  google_email text not null,
  encrypted_refresh_token text not null,
  folder_id text not null,
  storage_preference text not null default 'auto'
    check (storage_preference in ('auto','local','google_drive')),
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.google_drive_connections enable row level security;
revoke all on public.google_drive_connections from anon, authenticated;
grant select,insert,update,delete on public.google_drive_connections to service_role;

create table if not exists public.google_drive_oauth_states (
  state_hash text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  code_verifier text not null,
  frontend_origin text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists google_drive_oauth_states_expiry_idx
  on public.google_drive_oauth_states(expires_at);
alter table public.google_drive_oauth_states enable row level security;
revoke all on public.google_drive_oauth_states from anon, authenticated;
grant select,insert,delete on public.google_drive_oauth_states to service_role;

create or replace function public.reserve_saved_storage(request_user_id uuid, requested_bytes bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
    reservation_id uuid := gen_random_uuid();
    stored_bytes bigint;
begin
    if requested_bytes <= 0 or requested_bytes > 104857600 then
        raise exception using errcode = 'P0001', message = 'storage_quota_exceeded';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(request_user_id::text, 0));
    select coalesce((select sum(output_bytes) from public.jobs
                       where user_id = request_user_id and storage_provider = 'local'), 0)
         + coalesce((select sum(bytes) from public.storage_reservations where user_id = request_user_id), 0)
      into stored_bytes;
    if stored_bytes + requested_bytes > 104857600 then
        raise exception using errcode = 'P0001', message = 'storage_quota_exceeded';
    end if;
    insert into public.storage_reservations (id, user_id, bytes)
    values (reservation_id, request_user_id, requested_bytes);
    return reservation_id;
end;
$$;
revoke all on function public.reserve_saved_storage(uuid, bigint) from public, anon, authenticated;
grant execute on function public.reserve_saved_storage(uuid, bigint) to service_role;

create or replace function public.get_saved_storage_usage(request_user_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(output_bytes), 0)::bigint
  from public.jobs where user_id = request_user_id and storage_provider = 'local';
$$;
revoke all on function public.get_saved_storage_usage(uuid) from public, anon, authenticated;
grant execute on function public.get_saved_storage_usage(uuid) to service_role;

create or replace function public.get_storage_analytics(request_user_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'local_used_bytes', coalesce(sum(output_bytes) filter (where storage_provider = 'local'), 0),
    'local_file_count', count(*) filter (where storage_provider = 'local'),
    'google_drive_used_bytes', coalesce(sum(output_bytes) filter (where storage_provider = 'google_drive'), 0),
    'google_drive_file_count', count(*) filter (where storage_provider = 'google_drive'),
    'combined_managed_bytes', coalesce(sum(output_bytes), 0),
    'combined_file_count', count(*)
  )
  from public.jobs where user_id = request_user_id;
$$;
revoke all on function public.get_storage_analytics(uuid) from public, anon, authenticated;
grant execute on function public.get_storage_analytics(uuid) to service_role;

delete from public.google_drive_oauth_states where expires_at < now();
notify pgrst, 'reload schema';
commit;
