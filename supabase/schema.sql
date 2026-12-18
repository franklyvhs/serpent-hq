-- ============================================================
-- SERPENT HQ (a Hacktoria game) — Supabase schema v0.5
-- Run this once in the Supabase SQL editor (see docs/RUNBOOK.md).
-- ============================================================

create extension if not exists pgcrypto;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  codename text not null unique,
  avatar_url text,
  created_at timestamptz not null default now()
);

-- Every new auth user gets an auto-generated profile; they rename
-- themselves once, and codenames stay unique forever after.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, codename)
  values (new.id, 'agent-' || left(new.id::text, 8))
  on conflict (id) do nothing;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Supabase linter (2026-12-05): the function must not be callable via
-- /rest/v1/rpc by anon or authenticated. The trigger fires as
-- supabase_auth_admin, which keeps EXECUTE.
revoke execute on function public.handle_new_user() from anon, authenticated;

-- ---------- contracts (metadata only; answers live elsewhere) ----------
create table public.contracts (
  slug text primary key,
  emoji text not null default '🧩',
  title text not null,
  discipline text not null,
  difficulty text not null check (difficulty in ('Easy','Medium','Hard')),
  points integer not null check (points > 0),
  display_order integer not null default 100,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- ---------- secret answers: NO client access, ever ----------
create table public.contract_answers (
  contract_slug text primary key references public.contracts(slug) on delete cascade,
  -- sha256 hex of the normalized answer, plus accepted aliases
  answer_hash text not null,
  alias_hashes text not null default '[]'  -- json array of sha256 hex strings
);

-- ---------- submissions (written only by the check-answer function) ----------
create table public.submissions (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  contract_slug text not null references public.contracts(slug) on delete cascade,
  correct boolean not null,
  submitted_at timestamptz not null default now()
);

-- Partial unique index: only one CORRECT submission per user per contract
-- (a UNIQUE constraint with WHERE is invalid in CREATE TABLE, hence this).
create unique index submissions_unique_correct
  on public.submissions (profile_id, contract_slug)
  where correct;

create index submissions_profile_idx on public.submissions (profile_id, submitted_at desc);
create index submissions_attempt_rate_idx on public.submissions (profile_id, submitted_at);

-- ---------- leaderboard view ----------
create or replace view public.leaderboard as
with scores as (
  select s.profile_id, sum(c.points) as total_points, count(*) as contracts_solved
  from public.submissions s
  join public.contracts c on c.slug = s.contract_slug
  where s.correct
  group by s.profile_id
)
select p.id, p.codename, p.avatar_url,
       coalesce(sc.total_points, 0) as points,
       coalesce(sc.contracts_solved, 0) as contracts_solved
from public.profiles p
left join scores sc on sc.profile_id = p.id;

-- ---------- monthly leaderboard view (calendar month, resets automatically) ----------
create or replace view public.leaderboard_month as
with scores as (
  select s.profile_id, sum(c.points) as total_points, count(*) as contracts_solved
  from public.submissions s
  join public.contracts c on c.slug = s.contract_slug
  where s.correct
    and s.submitted_at >= date_trunc('month', now())
  group by s.profile_id
)
select p.id, p.codename, p.avatar_url,
       coalesce(sc.total_points, 0) as points,
       coalesce(sc.contracts_solved, 0) as contracts_solved
from public.profiles p
join scores sc on sc.profile_id = p.id;

-- ---------- Row Level Security ----------
alter table public.profiles enable row level security;
alter table public.contracts enable row level security;
alter table public.contract_answers enable row level security;
alter table public.submissions enable row level security;

-- profiles: public read, self update (codename rename)
create policy "profiles are public" on public.profiles for select using (true);
create policy "own profile update" on public.profiles for update
  using ((select auth.uid()) = id) with check ((select auth.uid()) = id);

-- contracts: everyone can read enabled contracts
create policy "enabled contracts are public" on public.contracts for select using (enabled);

-- contract_answers: NO policies => inaccessible to all clients.
-- Only the service-role Edge Function can read it.

-- submissions: agents can read their OWN row history (score restore);
-- writes happen only via the service-role Edge Function.
create policy "agents read own submissions"
  on public.submissions for select
  using ((select auth.uid()) = profile_id);

-- ---------- Grants ----------
-- LESSON (learned the hard way, 2026-11-20): RLS policies filter ROWS,
-- but roles also need table-level GRANTs, and SQL-editor-created tables
-- do not inherit all of them automatically. Explicit is better.
grant select on public.profiles to anon, authenticated;
grant update (codename, avatar_url) on public.profiles to authenticated;
grant select on public.contracts to anon, authenticated;
grant select on public.submissions to authenticated;
grant select on public.leaderboard to anon, authenticated;
grant select on public.leaderboard_month to anon, authenticated;
-- service_role: used by the Edge Function. Needs full privileges, and on
-- new-generation projects (sb_secret_* keys) these grants do NOT exist
-- by default for hand-created tables either.
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
-- contract_answers: intentionally NO grants to anon/authenticated.

-- ---------- seed contracts ----------
-- Seed contracts: NONE.
-- The original six fixture contracts (ghost-domain, impostor-handler,
-- rack-radiation, forensic-first-contact, serpents-cipher, ghost-ship)
-- were REMOVED 2026-12-05 (security audit): their placeholder answers were
-- published in this public repo, and the check-answer endpoint accepted
-- them for live points. Do NOT re-add fixture contracts whose answers are
-- public. Real contracts are seeded out-of-band (Notion is the source of
-- truth; answer hashes only ever enter the dashboard, never this repo).

-- NOTE: seed contract_answers out-of-band (do not commit hashes to the repo).
-- One-shot seeding for the six fixture placeholder contracts:
--   insert into public.contract_answers (contract_slug, answer_hash) values
--     ('ghost-domain', encode(digest('2021','sha256'),'hex')), ... etc
--   on conflict (contract_slug) do update set answer_hash = excluded.answer_hash;
-- Real answers: hash locally, never in chat or the repo.

-- ============================================================
-- v0.6 — arcade scores (persistent, deliberately NOT anti-cheat)
-- Signed-in agents insert their own scores from the game client;
-- the arcade picker shows the top 10 per game. Arcade points never
-- affect contract standings.
-- ============================================================

create table if not exists public.arcade_scores (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  game text not null,
  score integer not null check (score >= 0),
  created_at timestamptz not null default now()
);
create index if not exists arcade_scores_game_score_idx
  on public.arcade_scores (game, score desc);

alter table public.arcade_scores enable row level security;

-- agents file their own scores; nobody reads the raw table directly
create policy "agents insert own arcade scores"
  on public.arcade_scores for insert
  with check (auth.uid() = profile_id);

-- public top list per game (codename + score only)
create or replace view public.arcade_top as
select a.game, max(a.score) as score, p.codename
from public.arcade_scores a
join public.profiles p on p.id = a.profile_id
group by a.game, a.profile_id, p.codename;

grant select on public.arcade_top to anon, authenticated;
grant insert on public.arcade_scores to authenticated;
-- service_role: covers tables/sequences created by this section too
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
-- (intentionally NO select grant on public.arcade_scores to clients)


-- ============================================================
-- v0.7 — security hardening (2026-12-05 audit). Safe to re-run.
-- ============================================================

-- Codename constraints: the client's maxlength=24 is advisory only;
-- direct API updates must be constrained in the DB (leaderboard abuse,
-- homoglyph impersonation, storage abuse).
-- NOTE: if a constraint fails because an EXISTING row violates it, find
-- the offending row(s) first:  select id, codename from public.profiles;
do $$ begin
  alter table public.profiles add constraint codename_length_check
    check (char_length(codename) between 3 and 24);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.profiles add constraint codename_charset_check
    check (codename ~ '^[A-Za-z0-9][A-Za-z0-9 _.-]*$');
exception when duplicate_object then null; end $$;

-- RLS performance + RPC exposure fixes (Supabase linter, applied live
-- 2026-12-05): (select auth.uid()) in policies above, and the revoke on
-- handle_new_user(). New installs get both automatically.

-- Remove the leaked fixture contracts (cascades to contract_answers and
-- submissions; keeps every real contract).
delete from public.contracts where slug in (
  'ghost-domain', 'impostor-handler', 'rack-radiation',
  'forensic-first-contact', 'serpents-cipher', 'ghost-ship'
);

-- ============================================================
-- v0.8: self-hosted analytics (replaces Plausible, Dec 2026)
-- Written ONLY by the "track" Edge Function (service role).
-- No grants to anon/authenticated and no RLS policies: the
-- browser can never read or write these tables directly.
-- Query everything in the SQL editor (docs/ANALYTICS.md).
-- ============================================================

create table if not exists public.analytics_sessions (
  session_id  text primary key,
  visitor_id  text not null,
  path        text,
  referrer    text,
  country     char(2),
  browser     text,
  device      text,
  started_at  timestamptz not null default now(),
  last_seen   timestamptz not null default now(),
  duration_s  int not null default 0
);

create table if not exists public.analytics_events (
  id          bigint generated always as identity primary key,
  session_id  text,
  visitor_id  text,
  name        text not null,
  props       jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists analytics_events_created_idx
  on public.analytics_events (created_at desc);
create index if not exists analytics_events_name_idx
  on public.analytics_events (name, created_at desc);

alter table public.analytics_sessions enable row level security;
alter table public.analytics_events enable row level security;
-- (no policies on purpose: only the service role writes, via the
-- track Edge Function; dashboard/SQL-editor reads also run as it)

-- Overview: visitors / visits / pageviews per day
create or replace view public.analytics_daily as
select created_at::date as day,
  count(distinct visitor_id) as visitors,
  count(distinct session_id) as visits,
  count(*) filter (where name = 'pageview') as pageviews
from public.analytics_events
group by 1
order by 1 desc;

-- Traffic sources (referring host; null/empty = Direct / None)
create or replace view public.analytics_sources as
select nullif(split_part(referrer, '/', 3), '') as source,
  count(distinct visitor_id) as visitors
from public.analytics_sessions
group by 1
order by 2 desc;

create or replace view public.analytics_countries as
select country, count(distinct visitor_id) as visitors
from public.analytics_sessions
where country is not null
group by 1
order by 2 desc;

create or replace view public.analytics_browsers as
select coalesce(browser, 'Unknown') as browser, count(distinct visitor_id) as visitors
from public.analytics_sessions
group by 1
order by 2 desc;

-- Named event totals (last 28 days)
create or replace view public.analytics_top_events as
select name, count(*) as total
from public.analytics_events
where created_at > now() - interval '28 days'
group by 1
order by 2 desc;
-- Fix (Dec 18): the project's service role has no default grants on new
-- tables, so the track function could not insert. Service role only.
grant insert, update, select on public.analytics_sessions to service_role;
grant insert, select on public.analytics_events to service_role;
-- ============================================================
-- v0.9: SERPENT INTEL dashboard (play.hacktoria.com/stats)
-- Private: stats_data() returns aggregates ONLY for user ids in
-- analytics_admins. Frank seeds his own account:
--   select id from auth.users where email = 'frank@hacktoria.com';
--   insert into analytics_admins values ('<that id>');
-- ============================================================

create table if not exists public.analytics_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  added_at timestamptz not null default now()
);
alter table public.analytics_admins enable row level security;
-- (no policies, no grants: seeded only via the SQL editor)

create or replace function public.stats_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  is_admin boolean;
begin
  select exists (select 1 from analytics_admins where user_id = auth.uid())
    into is_admin;
  if not is_admin then
    return jsonb_build_object('error', 'forbidden');
  end if;

  return jsonb_build_object(
    'kpis', (select jsonb_build_object(
      'visitors', count(distinct visitor_id),
      'visits', count(distinct session_id),
      'pageviews', count(*) filter (where name = 'pageview'),
      'bounce_pct', (select round(100.0 * count(*) filter (where duration_s < 15)
                      / nullif(count(*), 0), 1)
                     from analytics_sessions
                     where started_at > now() - interval '28 days'),
      'avg_duration', (select round(avg(duration_s) filter (where duration_s >= 15))
                        from analytics_sessions
                        where started_at > now() - interval '28 days')
    ) from analytics_events where created_at > now() - interval '28 days'),

    'daily', (select coalesce(jsonb_agg(jsonb_build_object(
                'day', to_char(day, 'Mon DD'), 'visitors', visitors) order by day), '[]'::jsonb)
              from analytics_daily where day > current_date - 28),

    'sources', (select coalesce(jsonb_agg(t order by (t->>'visitors')::int desc), '[]'::jsonb)
                from (select jsonb_build_object('source', coalesce(source, '(direct)'),
                        'visitors', visitors) as t
                      from analytics_sources limit 10) s),

    'countries', (select coalesce(jsonb_agg(t order by (t->>'visitors')::int desc), '[]'::jsonb)
                  from (select jsonb_build_object('country', country,
                          'visitors', visitors) as t
                        from analytics_countries limit 10) s),

    'browsers', (select coalesce(jsonb_agg(t order by (t->>'visitors')::int desc), '[]'::jsonb)
                 from (select jsonb_build_object('browser', browser,
                         'visitors', visitors) as t
                       from analytics_browsers limit 8) s),

    'events', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'total', total)
                 order by total desc), '[]'::jsonb)
               from (select name, count(*) as total
                     from analytics_events
                     where created_at > now() - interval '28 days'
                       and name <> 'pageview'
                     group by 1 order by 2 desc limit 15) x),

    'contracts', (select coalesce(jsonb_agg(jsonb_build_object(
                    'slug', slug, 'viewed', v, 'attempts', a, 'solved', s)
                    order by v desc), '[]'::jsonb)
                  from (select props->>'slug' as slug,
                          count(*) filter (where name = 'contract_viewed') as v,
                          count(*) filter (where name = 'contract_attempt') as a,
                          count(*) filter (where name = 'contract_solved') as s
                        from analytics_events
                        where name in ('contract_viewed','contract_attempt','contract_solved')
                          and created_at > now() - interval '28 days'
                        group by 1) x),

    'npcs', (select coalesce(jsonb_agg(jsonb_build_object('npc', npc, 'talks', n)
               order by n desc), '[]'::jsonb)
             from (select props->>'npc' as npc, count(*) as n
                   from analytics_events
                   where name = 'npc_talked'
                     and created_at > now() - interval '28 days'
                   group by 1) x),

    'arcade', (select coalesce(jsonb_agg(jsonb_build_object(
                 'game', game, 'started', st, 'submitted', su, 'best', best)
                 order by st desc), '[]'::jsonb)
               from (select props->>'game' as game,
                       count(*) filter (where name = 'arcade_game_started') as st,
                       count(*) filter (where name = 'arcade_score_submitted') as su,
                       max((props->>'score')::int) filter (where name = 'arcade_score_submitted') as best
                     from analytics_events
                     where name in ('arcade_game_started','arcade_score_submitted')
                       and created_at > now() - interval '28 days'
                     group by 1) x),

    'funnel_loop1', (select jsonb_build_object(
      'opened', count(*) filter (where c),
      'viewed', count(*) filter (where c and v),
      'solved', count(*) filter (where c and v and s))
      from (select session_id,
              bool_or(name = 'console_opened') as c,
              bool_or(name = 'contract_viewed') as v,
              bool_or(name = 'contract_solved') as s
            from analytics_events
            where created_at > now() - interval '28 days'
            group by 1) f)
  );
end;
$$;

grant execute on function public.stats_data() to authenticated;
revoke execute on function public.stats_data() from anon, public;

