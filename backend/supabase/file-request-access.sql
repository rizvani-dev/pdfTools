-- Add revocable file-request access durations. Run after social.sql.
begin;

alter table public.file_requests add column if not exists access_duration text not null default 'permanent';
alter table public.file_requests add column if not exists access_expires_at timestamptz;
alter table public.file_requests drop constraint if exists file_requests_access_duration_check;
alter table public.file_requests add constraint file_requests_access_duration_check
  check (access_duration in ('7d','10d','15d','30d','permanent'));

create index if not exists file_requests_active_expiry_idx on public.file_requests(access_expires_at)
  where status = 'approved' and access_expires_at is not null;

notify pgrst, 'reload schema';
commit;
