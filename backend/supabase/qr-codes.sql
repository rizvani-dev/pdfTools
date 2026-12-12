begin;

create table if not exists public.qr_codes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  label text not null check (char_length(label) between 1 and 80),
  kind text not null check (kind in ('link', 'image')),
  destination_url text not null check (char_length(destination_url) <= 2048),
  image_path text,
  view_count bigint not null default 0 check (view_count >= 0),
  created_at timestamptz not null default now()
);

create index if not exists qr_codes_user_created_idx
  on public.qr_codes (user_id, created_at desc);
create unique index if not exists qr_codes_token_idx
  on public.qr_codes (token);

alter table public.qr_codes enable row level security;
revoke all on public.qr_codes from anon, authenticated;
grant all on public.qr_codes to service_role;

create or replace function public.record_qr_code_view(qr_code_uuid uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_count bigint;
begin
  update public.qr_codes
    set view_count = view_count + 1
    where id = qr_code_uuid
    returning view_count into next_count;
  return coalesce(next_count, 0);
end;
$$;

revoke all on function public.record_qr_code_view(uuid) from public, anon, authenticated;
grant execute on function public.record_qr_code_view(uuid) to service_role;

commit;
