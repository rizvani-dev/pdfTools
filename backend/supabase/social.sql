-- Toolify realtime notifications, private conversations and approved groups.
-- Apply in Supabase SQL Editor after schema.sql. All access is mediated by the
-- authenticated Express API using the service role key.
begin;

alter table public.jobs add column if not exists idempotency_key uuid;
create unique index if not exists jobs_user_idempotency_unique on public.jobs(user_id,idempotency_key) where idempotency_key is not null;

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null check (type in ('message','message_request','group_invite','membership_approved','membership_rejected','file_request','file_shared','profile_like')),
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 500),
  href text not null default '',
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists notifications_user_created_idx on public.notifications(user_id, created_at desc);
alter table public.notifications enable row level security;
revoke all on public.notifications from anon, authenticated;
grant select, insert, update, delete on public.notifications to service_role;

create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct','group')),
  name text,
  description text not null default '',
  participant_ids uuid[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((kind = 'direct' and cardinality(participant_ids) = 2) or kind = 'group')
);
create index if not exists conversations_updated_idx on public.conversations(updated_at desc);
alter table public.conversations enable row level security;
revoke all on public.conversations from anon, authenticated;
grant select, insert, update, delete on public.conversations to service_role;

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('pending','active','rejected','removed')),
  role text not null default 'member' check (role in ('owner','member')),
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  primary key (conversation_id,user_id)
);
create index if not exists conversation_members_user_idx on public.conversation_members(user_id,created_at desc);
create index if not exists conversation_members_active_idx on public.conversation_members(conversation_id,user_id) where status = 'active';
alter table public.conversation_members enable row level security;
revoke all on public.conversation_members from anon, authenticated;
grant select, insert, update, delete on public.conversation_members to service_role;

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now()
);
create index if not exists messages_conversation_created_idx on public.messages(conversation_id,created_at desc);
alter table public.messages enable row level security;
revoke all on public.messages from anon, authenticated;
grant select, insert, delete on public.messages to service_role;

create table if not exists public.file_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references auth.users(id) on delete cascade,
  recipient_id uuid not null references auth.users(id) on delete cascade,
  message text not null default '' check (char_length(message) <= 500),
  status text not null default 'pending' check (status in ('pending','approved','rejected','cancelled','completed')),
  job_id uuid references public.jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (requester_id <> recipient_id)
);
alter table public.file_requests add column if not exists access_duration text not null default 'permanent';
alter table public.file_requests add column if not exists access_expires_at timestamptz;
alter table public.file_requests drop constraint if exists file_requests_access_duration_check;
alter table public.file_requests add constraint file_requests_access_duration_check
  check (access_duration in ('7d','10d','15d','30d','permanent'));
create index if not exists file_requests_requester_idx on public.file_requests(requester_id,created_at desc);
create index if not exists file_requests_recipient_idx on public.file_requests(recipient_id,status,created_at desc);
create index if not exists file_requests_active_expiry_idx on public.file_requests(access_expires_at)
  where status = 'approved' and access_expires_at is not null;
alter table public.file_requests enable row level security;
revoke all on public.file_requests from anon, authenticated;
grant select, insert, update, delete on public.file_requests to service_role;

notify pgrst, 'reload schema';
commit;
