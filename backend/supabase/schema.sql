-- FileCraft PDF Tools SaaS - Supabase schema
-- Safe to run in the Supabase SQL Editor.
-- This migration preserves existing data and adds the newer username,
-- blog view-count, and file-sharing features.
--
-- IMPORTANT:
-- 1. Take a database backup before running this on production.
-- 2. This script does not delete existing users, jobs, posts, or storage objects.
-- 3. The blog-media and pdf-files buckets are private.
-- 4. After running, promote your own account to admin using the SQL shown
--    in the setup notes at the bottom of this file.

begin;

-- ---------------------------------------------------------------------------
-- 1. PDF processing jobs
-- ---------------------------------------------------------------------------

create table if not exists public.jobs (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    tool text not null,
    status text not null default 'completed'
        check (status in ('completed', 'failed')),
    input_names text[] not null default '{}',
    input_bytes bigint not null default 0 check (input_bytes >= 0),
    output_name text not null,
    output_bytes bigint not null default 0 check (output_bytes >= 0),
    storage_path text,
    created_at timestamptz not null default now()
);

alter table public.jobs drop column if exists expires_at;
alter table public.jobs add column if not exists output_mime text not null default 'application/pdf';

-- Replace the original, narrower tool constraint.
alter table public.jobs drop constraint if exists jobs_tool_check;

alter table public.jobs
    add constraint jobs_tool_check
    check (tool in (
        'merge-pdf',
        'split-pdf',
        'rotate-pdf',
        'jpg-to-pdf',
        'images-to-pdf',
        'compress-pdf',
        'watermark-pdf',
        'page-numbers',
        'extract-pdf-pages',
        'delete-pdf-pages',
        'organize-pdf',
        'pdf-to-text',
        'pdf-to-jpg',
        'pdf-to-png',
        'pdf-to-word',
        'word-to-pdf',
        'protect-pdf',
        'unlock-pdf'
    ));

create index if not exists jobs_user_created_idx
    on public.jobs (user_id, created_at desc);

alter table public.jobs enable row level security;

drop policy if exists "Users can read own jobs" on public.jobs;
drop policy if exists "Users can insert own jobs" on public.jobs;
drop policy if exists "Users can delete own jobs" on public.jobs;

create policy "Users can read own jobs"
    on public.jobs
    for select
    to authenticated
    using ((select auth.uid()) = user_id);

create policy "Users can insert own jobs"
    on public.jobs
    for insert
    to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Users can delete own jobs"
    on public.jobs
    for delete
    to authenticated
    using ((select auth.uid()) = user_id);

grant select, insert, delete on public.jobs to authenticated;

-- Reserve quota before upload so concurrent saves cannot exceed 100 MiB.
create table if not exists public.storage_reservations (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references auth.users(id) on delete cascade,
    bytes bigint not null check (bytes > 0),
    created_at timestamptz not null default now()
);
create index if not exists storage_reservations_user_idx
    on public.storage_reservations (user_id);
alter table public.storage_reservations enable row level security;
revoke all on public.storage_reservations from anon, authenticated;
grant select, insert, delete on public.storage_reservations to service_role;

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
    select coalesce((select sum(output_bytes) from public.jobs where user_id = request_user_id), 0)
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
revoke all on function public.reserve_saved_storage(uuid, bigint)
    from public, anon, authenticated;
grant execute on function public.reserve_saved_storage(uuid, bigint) to service_role;

create or replace function public.get_saved_storage_usage(request_user_id uuid)
returns bigint language sql stable security definer set search_path = '' as $$
    select coalesce(sum(output_bytes), 0)::bigint
    from public.jobs where user_id = request_user_id;
$$;
revoke all on function public.get_saved_storage_usage(uuid)
    from public, anon, authenticated;
grant execute on function public.get_saved_storage_usage(uuid) to service_role;

create or replace function public.release_saved_storage(reservation_uuid uuid)
returns void language sql security definer set search_path = '' as $$
    delete from public.storage_reservations where id = reservation_uuid;
$$;
revoke all on function public.release_saved_storage(uuid)
    from public, anon, authenticated;
grant execute on function public.release_saved_storage(uuid) to service_role;


-- ---------------------------------------------------------------------------
-- 2. User profiles
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
    id uuid primary key references auth.users(id) on delete cascade,
    email text,
    role text not null default 'user'
        check (role in ('user', 'admin')),
    created_at timestamptz not null default now(),
    display_name text not null default '',
    avatar_url text not null default '',
    bio text not null default ''
);

alter table public.profiles
    add column if not exists social_links jsonb not null default '{}'::jsonb;

-- Add username as nullable first so existing profile rows can be migrated.
alter table public.profiles
    add column if not exists username text;

-- Backfill usernames for profiles already in the database.
-- The UUID suffix makes usernames distinct even when email prefixes match.
update public.profiles
set username =
    coalesce(
        nullif(
            left(
                lower(
                    regexp_replace(
                        split_part(coalesce(email, 'user'), '@', 1),
                        '[^a-z0-9_]',
                        '',
                        'g'
                    )
                ),
                20
            ),
            ''
        ),
        'user'
    )
    || '_' || left(replace(id::text, '-', ''), 8)
where username is null or btrim(username) = '';

-- Enforce the required and unique username rules only after backfilling.
alter table public.profiles
    alter column username set not null;

create unique index if not exists profiles_username_unique
    on public.profiles (lower(username));

alter table public.profiles enable row level security;


-- ---------------------------------------------------------------------------
-- 3. Admin helper
-- ---------------------------------------------------------------------------

create or replace function public.current_user_is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.profiles
        where id = auth.uid()
          and role = 'admin'
    );
$$;

revoke all on function public.current_user_is_admin() from public;
grant execute on function public.current_user_is_admin() to anon, authenticated;


-- ---------------------------------------------------------------------------
-- 4. Profile security policies and permissions
-- ---------------------------------------------------------------------------

drop policy if exists "Users can read own profile" on public.profiles;
drop policy if exists "Admins can read profiles" on public.profiles;
drop policy if exists "Users update own profile" on public.profiles;

create policy "Users can read own profile"
    on public.profiles
    for select
    to authenticated
    using ((select auth.uid()) = id);

create policy "Admins can read profiles"
    on public.profiles
    for select
    to authenticated
    using ((select public.current_user_is_admin()));

create policy "Users update own profile"
    on public.profiles
    for update
    to authenticated
    using ((select auth.uid()) = id)
    with check ((select auth.uid()) = id);

grant select on public.profiles to authenticated;
grant update (display_name, avatar_url, bio, username)
    on public.profiles to authenticated;
grant update (social_links) on public.profiles to authenticated;


-- ---------------------------------------------------------------------------
-- 5. Automatically synchronize auth.users with public.profiles
-- ---------------------------------------------------------------------------

create or replace function public.sync_auth_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    generated_username text;
begin
    generated_username :=
        coalesce(
            nullif(
                left(
                    lower(
                        regexp_replace(
                            split_part(coalesce(new.email, 'user'), '@', 1),
                            '[^a-z0-9_]',
                            '',
                            'g'
                        )
                    ),
                    20
                ),
                ''
            ),
            'user'
        )
        || '_' || left(replace(new.id::text, '-', ''), 8);

    insert into public.profiles (id, email, username)
    values (new.id, new.email, generated_username)
    on conflict (id) do update
        set email = excluded.email;

    return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;

create trigger on_auth_user_created_profile
    after insert or update on auth.users
    for each row
    execute function public.sync_auth_profile();

-- IMPORTANT: include username here. This is the fix for the reported
-- NOT NULL violation when migrating existing auth users.
insert into public.profiles (id, email, username)
select
    u.id,
    u.email,
    coalesce(
        nullif(
            left(
                lower(
                    regexp_replace(
                        split_part(coalesce(u.email, 'user'), '@', 1),
                        '[^a-z0-9_]',
                        '',
                        'g'
                    )
                ),
                20
            ),
            ''
        ),
        'user'
    )
    || '_' || left(replace(u.id::text, '-', ''), 8)
from auth.users as u
on conflict (id) do update
    set email = excluded.email;


-- ---------------------------------------------------------------------------
-- 6. Blog posts
-- ---------------------------------------------------------------------------

create table if not exists public.blog_posts (
    id uuid primary key default gen_random_uuid(),
    title text not null
        check (char_length(title) between 1 and 160),
    slug text not null unique
        check (
            slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
            and char_length(slug) <= 120
        ),
    excerpt text not null default ''
        check (char_length(excerpt) <= 300),
    content text not null
        check (char_length(content) between 1 and 30000),
    status text not null default 'draft'
        check (status in ('draft', 'published')),
    author_id uuid not null default auth.uid()
        references public.profiles(id),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    published_at timestamptz
);

alter table public.blog_posts
    add column if not exists thumbnail_url text;

alter table public.blog_posts
    add column if not exists tags text[] not null default '{}';

alter table public.blog_posts
    add column if not exists view_count bigint not null default 0
    check (view_count >= 0);

create index if not exists blog_posts_publication_idx
    on public.blog_posts (published_at desc)
    where status = 'published';

create index if not exists blog_posts_author_idx
    on public.blog_posts (author_id, created_at desc);

alter table public.blog_posts enable row level security;

drop policy if exists "Anyone can read published posts" on public.blog_posts;
drop policy if exists "Admins can manage blog posts" on public.blog_posts;

create policy "Anyone can read published posts"
    on public.blog_posts
    for select
    using (status = 'published');

create policy "Admins can manage blog posts"
    on public.blog_posts
    for all
    to authenticated
    using ((select public.current_user_is_admin()))
    with check ((select public.current_user_is_admin()));

grant select, insert, update, delete
    on public.blog_posts to anon, authenticated;


-- ---------------------------------------------------------------------------
-- 7. Safely increment published blog post views
-- ---------------------------------------------------------------------------

create or replace function public.increment_blog_post_views(post_uuid uuid)
returns bigint
language sql
security definer
set search_path = ''
as $$
    update public.blog_posts
    set view_count = view_count + 1
    where id = post_uuid
      and status = 'published'
    returning view_count;
$$;

revoke all on function public.increment_blog_post_views(uuid)
    from public, anon, authenticated;

grant execute on function public.increment_blog_post_views(uuid)
    to service_role;


-- ---------------------------------------------------------------------------
-- 8. Blog likes
-- ---------------------------------------------------------------------------

create table if not exists public.blog_likes (
    post_id uuid not null
        references public.blog_posts(id) on delete cascade,
    user_id uuid not null
        references auth.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (post_id, user_id)
);

alter table public.blog_likes enable row level security;

drop policy if exists "Likes are public" on public.blog_likes;
drop policy if exists "Users manage own likes" on public.blog_likes;
drop policy if exists "Users remove own likes" on public.blog_likes;

create policy "Likes are public"
    on public.blog_likes
    for select
    using (true);

create policy "Users manage own likes"
    on public.blog_likes
    for insert
    to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Users remove own likes"
    on public.blog_likes
    for delete
    to authenticated
    using ((select auth.uid()) = user_id);

grant select, insert, delete
    on public.blog_likes to anon, authenticated;

-- Profile likes are private to the API and count once per signed-in user.
create table if not exists public.profile_likes (
    profile_id uuid not null references public.profiles(id) on delete cascade,
    user_id uuid not null references auth.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    primary key (profile_id, user_id)
);
alter table public.profile_likes enable row level security;
revoke all on public.profile_likes from anon, authenticated;
grant select, insert, delete on public.profile_likes to service_role;


-- ---------------------------------------------------------------------------
-- 9. Anonymous tool-card likes
-- ---------------------------------------------------------------------------

create table if not exists public.tool_likes (
    tool_slug text not null
        check (tool_slug in (
            'merge-pdf',
            'split-pdf',
            'rotate-pdf',
            'jpg-to-pdf',
            'compress-pdf',
            'pdf-to-jpg',
            'pdf-to-png',
            'word-to-pdf',
            'pdf-to-word',
            'watermark-pdf',
            'page-numbers',
            'protect-pdf',
            'unlock-pdf',
            'extract-pdf-pages',
            'delete-pdf-pages',
            'organize-pdf',
            'pdf-to-text',
            'images-to-pdf'
        )),
    visitor_id uuid not null,
    created_at timestamptz not null default now(),
    primary key (tool_slug, visitor_id)
);

alter table public.tool_likes enable row level security;

revoke all on public.tool_likes from anon, authenticated;
grant select, insert, delete on public.tool_likes to service_role;

create or replace function public.get_tool_like_summary(
    requested_slugs text[],
    visitor_id uuid
)
returns table (
    slug text,
    likes bigint,
    liked boolean
)
language sql
stable
security definer
set search_path = ''
as $$
    select
        requested.slug,
        count(likes.tool_slug)::bigint,
        coalesce(bool_or(likes.visitor_id = $2), false)
    from unnest($1) as requested(slug)
    left join public.tool_likes as likes
        on likes.tool_slug = requested.slug
    group by requested.slug;
$$;

revoke all on function public.get_tool_like_summary(text[], uuid)
    from public, anon, authenticated;

grant execute on function public.get_tool_like_summary(text[], uuid)
    to service_role;


-- ---------------------------------------------------------------------------
-- 10. Blog comments with admin moderation
-- ---------------------------------------------------------------------------

create table if not exists public.blog_comments (
    id uuid primary key default gen_random_uuid(),
    post_id uuid not null
        references public.blog_posts(id) on delete cascade,
    user_id uuid not null
        references auth.users(id) on delete cascade,
    body text not null
        check (char_length(body) between 1 and 2000),
    approved boolean not null default false,
    created_at timestamptz not null default now()
);

create index if not exists blog_comments_post_created_idx
    on public.blog_comments (post_id, created_at desc);

alter table public.blog_comments enable row level security;

drop policy if exists "Approved comments are public" on public.blog_comments;
drop policy if exists "Users submit own comments" on public.blog_comments;
drop policy if exists "Admins moderate comments" on public.blog_comments;

create policy "Approved comments are public"
    on public.blog_comments
    for select
    using (approved);

create policy "Users submit own comments"
    on public.blog_comments
    for insert
    to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Admins moderate comments"
    on public.blog_comments
    for all
    to authenticated
    using ((select public.current_user_is_admin()))
    with check ((select public.current_user_is_admin()));

grant select, insert, update, delete
    on public.blog_comments to anon, authenticated;


-- ---------------------------------------------------------------------------
-- 11. Public file-sharing records, removed when the owner deletes the file
-- ---------------------------------------------------------------------------

create table if not exists public.file_shares (
    token text primary key,
    job_id uuid not null
        references public.jobs(id) on delete cascade,
    user_id uuid not null
        references auth.users(id) on delete cascade,
    created_at timestamptz not null default now(),
    click_count bigint not null default 0 check (click_count >= 0)
);

alter table public.file_shares add column if not exists click_count bigint not null default 0 check (click_count >= 0);

alter table public.file_shares drop column if exists expires_at;

create index if not exists file_shares_job_idx
    on public.file_shares (job_id);

alter table public.file_shares enable row level security;

-- Share tokens are accessed through the trusted Express API only.
revoke all on public.file_shares from anon, authenticated;
grant select, insert, delete on public.file_shares to service_role;

create or replace function public.record_file_share_click(share_token text)
returns bigint language sql security definer set search_path = '' as $$
  update public.file_shares set click_count = click_count + 1
  where token = share_token
  returning click_count;
$$;
revoke all on function public.record_file_share_click(text) from public, anon, authenticated;
grant execute on function public.record_file_share_click(text) to service_role;


-- ---------------------------------------------------------------------------
-- 12. Private PDF storage bucket
-- ---------------------------------------------------------------------------

insert into storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
values (
    'pdf-files',
    'pdf-files',
    false,
    52428800,
    array['application/pdf','application/zip','text/plain','application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update
set
    public = false,
    file_size_limit = 52428800,
    allowed_mime_types = array['application/pdf','application/zip','text/plain','application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

drop policy if exists "User owns stored files" on storage.objects;
drop policy if exists "User uploads into own folder" on storage.objects;
drop policy if exists "User deletes own files" on storage.objects;

create policy "User owns stored files"
    on storage.objects
    for select
    to authenticated
    using (
        bucket_id = 'pdf-files'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

create policy "User uploads into own folder"
    on storage.objects
    for insert
    to authenticated
    with check (
        bucket_id = 'pdf-files'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );

create policy "User deletes own files"
    on storage.objects
    for delete
    to authenticated
    using (
        bucket_id = 'pdf-files'
        and (storage.foldername(name))[1] = (select auth.uid())::text
    );


-- ---------------------------------------------------------------------------
-- 13. Private blog media storage bucket
-- ---------------------------------------------------------------------------

insert into storage.buckets (
    id,
    name,
    public,
    file_size_limit,
    allowed_mime_types
)
values (
    'blog-media',
    'blog-media',
    false,
    8388608,
    array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
    public = false,
    file_size_limit = 8388608,
    allowed_mime_types = array[
        'image/jpeg',
        'image/png',
        'image/webp',
        'image/gif'
    ];

drop policy if exists "Blog media is publicly readable" on storage.objects;
drop policy if exists "Users upload own profile images" on storage.objects;
drop policy if exists "Users update own profile images" on storage.objects;
drop policy if exists "Users read own profile images" on storage.objects;
drop policy if exists "Admins manage blog images" on storage.objects;

-- A user can upload and read only their own profile images.
-- Expected object path: profiles/<auth-user-uuid>/<filename>
create policy "Users upload own profile images"
    on storage.objects
    for insert
    to authenticated
    with check (
        bucket_id = 'blog-media'
        and (storage.foldername(name))[1] = 'profiles'
        and (storage.foldername(name))[2] = (select auth.uid())::text
    );

create policy "Users update own profile images"
    on storage.objects
    for update
    to authenticated
    using (
        bucket_id = 'blog-media'
        and (storage.foldername(name))[1] = 'profiles'
        and (storage.foldername(name))[2] = (select auth.uid())::text
    )
    with check (
        bucket_id = 'blog-media'
        and (storage.foldername(name))[1] = 'profiles'
        and (storage.foldername(name))[2] = (select auth.uid())::text
    );

create policy "Users read own profile images"
    on storage.objects
    for select
    to authenticated
    using (
        bucket_id = 'blog-media'
        and (storage.foldername(name))[1] = 'profiles'
        and (storage.foldername(name))[2] = (select auth.uid())::text
    );

-- Admins can manage objects under: blog/<filename>
create policy "Admins manage blog images"
    on storage.objects
    for all
    to authenticated
    using (
        bucket_id = 'blog-media'
        and (storage.foldername(name))[1] = 'blog'
        and (select public.current_user_is_admin())
    )
    with check (
        bucket_id = 'blog-media'
        and (storage.foldername(name))[1] = 'blog'
        and (select public.current_user_is_admin())
    );


-- ---------------------------------------------------------------------------
-- 14. Refresh PostgREST schema cache
-- ---------------------------------------------------------------------------

notify pgrst, 'reload schema';

commit;
