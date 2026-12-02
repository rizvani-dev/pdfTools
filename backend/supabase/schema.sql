-- Run in the Supabase SQL editor. The bucket remains private; signed-in users
-- can only read and write objects under their own auth UID.
create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  tool text not null check (tool in ('merge-pdf','split-pdf','rotate-pdf','jpg-to-pdf')),
  status text not null default 'completed' check (status in ('completed','failed')),
  input_names text[] not null default '{}',
  input_bytes bigint not null default 0 check (input_bytes >= 0),
  output_name text not null,
  output_bytes bigint not null default 0 check (output_bytes >= 0),
  storage_path text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);
alter table public.jobs drop constraint if exists jobs_tool_check;
alter table public.jobs add constraint jobs_tool_check check (tool in (
  'merge-pdf','split-pdf','rotate-pdf','jpg-to-pdf','images-to-pdf',
  'compress-pdf','watermark-pdf','page-numbers','extract-pdf-pages',
  'delete-pdf-pages','organize-pdf','pdf-to-text','pdf-to-jpg','pdf-to-png',
  'pdf-to-word','word-to-pdf','protect-pdf','unlock-pdf'
));
create index if not exists jobs_user_created_idx on public.jobs (user_id, created_at desc);
alter table public.jobs enable row level security;
drop policy if exists "Users can read own jobs" on public.jobs;
drop policy if exists "Users can insert own jobs" on public.jobs;
drop policy if exists "Users can delete own jobs" on public.jobs;
create policy "Users can read own jobs" on public.jobs for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users can insert own jobs" on public.jobs for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users can delete own jobs" on public.jobs for delete to authenticated using ((select auth.uid()) = user_id);
grant select, insert, delete on public.jobs to authenticated;

-- Account directory and roles are managed in Postgres, never trusted from browser metadata.
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role text not null default 'user' check (role in ('user','admin')),
  created_at timestamptz not null default now()
);
alter table public.profiles add column if not exists display_name text not null default '';
alter table public.profiles add column if not exists avatar_url text not null default '';
alter table public.profiles add column if not exists bio text not null default '';
alter table public.profiles enable row level security;
create or replace function public.current_user_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;
revoke all on function public.current_user_is_admin() from public;
grant execute on function public.current_user_is_admin() to anon, authenticated;
drop policy if exists "Users can read own profile" on public.profiles;
drop policy if exists "Admins can read profiles" on public.profiles;
create policy "Users can read own profile" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "Admins can read profiles" on public.profiles for select to authenticated using ((select public.current_user_is_admin()));
grant select on public.profiles to authenticated;
grant update (display_name, avatar_url, bio) on public.profiles to authenticated;
drop policy if exists "Users update own profile" on public.profiles;
create policy "Users update own profile" on public.profiles for update to authenticated using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

create or replace function public.sync_auth_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email)
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile after insert or update on auth.users
for each row execute function public.sync_auth_profile();
insert into public.profiles (id, email) select id, email from auth.users on conflict (id) do update set email = excluded.email;

-- Role changes are deliberately kept out of application routes and client RPCs.
drop function if exists public.admin_set_user_role(uuid,text);
drop function if exists public.admin_set_user_role_from_api(uuid,uuid,text);

create table if not exists public.blog_posts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 160),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) <= 120),
  excerpt text not null default '' check (char_length(excerpt) <= 300),
  content text not null check (char_length(content) between 1 and 30000),
  status text not null default 'draft' check (status in ('draft','published')),
  author_id uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);
alter table public.blog_posts add column if not exists thumbnail_url text;
alter table public.blog_posts add column if not exists tags text[] not null default '{}';
create index if not exists blog_posts_publication_idx on public.blog_posts (published_at desc) where status = 'published';
alter table public.blog_posts enable row level security;
drop policy if exists "Anyone can read published posts" on public.blog_posts;
drop policy if exists "Admins can manage blog posts" on public.blog_posts;
create policy "Anyone can read published posts" on public.blog_posts for select using (status = 'published');
create policy "Admins can manage blog posts" on public.blog_posts for all to authenticated
using ((select public.current_user_is_admin()))
with check ((select public.current_user_is_admin()));
grant select, insert, update, delete on public.blog_posts to anon, authenticated;

create table if not exists public.blog_likes (
  post_id uuid not null references public.blog_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
alter table public.blog_likes enable row level security;
drop policy if exists "Likes are public" on public.blog_likes;
drop policy if exists "Users manage own likes" on public.blog_likes;
drop policy if exists "Users remove own likes" on public.blog_likes;
create policy "Likes are public" on public.blog_likes for select using (true);
create policy "Users manage own likes" on public.blog_likes for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users remove own likes" on public.blog_likes for delete to authenticated using ((select auth.uid()) = user_id);
grant select, insert, delete on public.blog_likes to anon, authenticated;

-- Tool card likes persist once per browser visitor and tool, without requiring login.
create table if not exists public.tool_likes (
  tool_slug text not null check (tool_slug in (
    'merge-pdf','split-pdf','rotate-pdf','jpg-to-pdf','compress-pdf','pdf-to-jpg',
    'pdf-to-png','word-to-pdf','pdf-to-word','watermark-pdf','page-numbers',
    'protect-pdf','unlock-pdf','extract-pdf-pages','delete-pdf-pages','organize-pdf',
    'pdf-to-text','images-to-pdf'
  )),
  visitor_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (tool_slug, visitor_id)
);
alter table public.tool_likes enable row level security;
revoke all on public.tool_likes from anon, authenticated;
grant select, insert, delete on public.tool_likes to service_role;
create or replace function public.get_tool_like_summary(requested_slugs text[], visitor_id uuid)
returns table (slug text, likes bigint, liked boolean)
language sql stable security definer set search_path = '' as $$
  select requested.slug, count(likes.tool_slug)::bigint,
         coalesce(bool_or(likes.visitor_id = $2), false)
  from unnest($1) as requested(slug)
  left join public.tool_likes as likes on likes.tool_slug = requested.slug
  group by requested.slug;
$$;
revoke all on function public.get_tool_like_summary(text[], uuid) from public, anon, authenticated;
grant execute on function public.get_tool_like_summary(text[], uuid) to service_role;

create table if not exists public.blog_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.blog_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 2000),
  approved boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.blog_comments enable row level security;
drop policy if exists "Approved comments are public" on public.blog_comments;
drop policy if exists "Users submit own comments" on public.blog_comments;
drop policy if exists "Admins moderate comments" on public.blog_comments;
create policy "Approved comments are public" on public.blog_comments for select using (approved);
create policy "Users submit own comments" on public.blog_comments for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Admins moderate comments" on public.blog_comments for all to authenticated using ((select public.current_user_is_admin())) with check ((select public.current_user_is_admin()));
grant select, insert, update, delete on public.blog_comments to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('pdf-files', 'pdf-files', false, 52428800, array['application/pdf'])
on conflict (id) do update
set public = false,
    file_size_limit = 52428800,
    allowed_mime_types = array['application/pdf'];
drop policy if exists "User owns stored files" on storage.objects;
drop policy if exists "User uploads into own folder" on storage.objects;
drop policy if exists "User deletes own files" on storage.objects;
create policy "User owns stored files" on storage.objects for select to authenticated using (bucket_id = 'pdf-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "User uploads into own folder" on storage.objects for insert to authenticated with check (bucket_id = 'pdf-files' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "User deletes own files" on storage.objects for delete to authenticated using (bucket_id = 'pdf-files' and (storage.foldername(name))[1] = auth.uid()::text);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('blog-media', 'blog-media', false, 8388608, array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update set public = false, file_size_limit = 8388608,
  allowed_mime_types = array['image/jpeg','image/png','image/webp','image/gif'];
drop policy if exists "Blog media is publicly readable" on storage.objects;
drop policy if exists "Users upload own profile images" on storage.objects;
drop policy if exists "Users update own profile images" on storage.objects;
drop policy if exists "Admins manage blog images" on storage.objects;
create policy "Users upload own profile images" on storage.objects for insert to authenticated
  with check (bucket_id = 'blog-media' and (storage.foldername(name))[1] = 'profiles'
    and (storage.foldername(name))[2] = auth.uid()::text);
create policy "Users update own profile images" on storage.objects for update to authenticated
  using (bucket_id = 'blog-media' and (storage.foldername(name))[1] = 'profiles'
    and (storage.foldername(name))[2] = auth.uid()::text)
  with check (bucket_id = 'blog-media' and (storage.foldername(name))[1] = 'profiles'
    and (storage.foldername(name))[2] = auth.uid()::text);
create policy "Admins manage blog images" on storage.objects for all to authenticated
  using (bucket_id = 'blog-media' and (storage.foldername(name))[1] = 'blog'
    and (select public.current_user_is_admin()))
  with check (bucket_id = 'blog-media' and (storage.foldername(name))[1] = 'blog'
    and (select public.current_user_is_admin()));

notify pgrst, 'reload schema';
