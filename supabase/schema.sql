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
