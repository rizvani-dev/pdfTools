-- Toolify deployment update: share analytics, notification cleanup, and chat removal.
-- Run after schema.sql and back up the database before applying.
begin;

alter table public.file_shares add column if not exists click_count bigint not null default 0 check (click_count >= 0);
create index if not exists file_shares_user_job_idx on public.file_shares(user_id,job_id,created_at desc);

create or replace function public.record_file_share_click(share_token text)
returns bigint language sql security definer set search_path = '' as $$
  update public.file_shares set click_count = click_count + 1
  where token = share_token
  returning click_count;
$$;
revoke all on function public.record_file_share_click(text) from public, anon, authenticated;
grant execute on function public.record_file_share_click(text) to service_role;

-- Chat has been removed from the product. Its old records can now be purged.
drop table if exists public.messages cascade;
drop table if exists public.conversation_members cascade;
drop table if exists public.conversations cascade;
delete from public.notifications where type in ('message','message_request','group_invite','membership_approved','membership_rejected');

notify pgrst, 'reload schema';
commit;
