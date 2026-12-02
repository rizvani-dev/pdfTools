-- Tool card likes use one random browser ID per visitor, so likes work without an account.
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
  select requested.slug,
         count(likes.tool_slug)::bigint,
         coalesce(bool_or(likes.visitor_id = $2), false)
  from unnest($1) as requested(slug)
  left join public.tool_likes as likes on likes.tool_slug = requested.slug
  group by requested.slug;
$$;
revoke all on function public.get_tool_like_summary(text[], uuid) from public, anon, authenticated;
grant execute on function public.get_tool_like_summary(text[], uuid) to service_role;

notify pgrst, 'reload schema';
