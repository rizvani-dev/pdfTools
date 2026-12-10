-- Time scheduled homepage advertisements managed from the admin dashboard.
create table if not exists public.homepage_ads (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 120),
  description text not null check (char_length(description) between 1 and 500),
  image_url text not null,
  image_path text not null,
  affiliate_url text not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint homepage_ads_schedule_check check (ends_at > starts_at)
);

create index if not exists homepage_ads_schedule_idx
  on public.homepage_ads(starts_at, ends_at);

alter table public.homepage_ads enable row level security;
revoke all on public.homepage_ads from anon, authenticated;
grant select, insert, update, delete on public.homepage_ads to service_role;
