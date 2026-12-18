# Self-hosted analytics (replaced Plausible)

Events flow from the game through `window.serpentTrack(name, props)`
(`src/analytics.js`) to the Supabase `track` Edge Function, which writes
to `analytics_events` / `analytics_sessions` (schema v0.8). No PII:
random visitor/session ids, no emails, no codenames, no IPs stored.

Setup (one-time): run schema v0.8 in the SQL editor, deploy the function
(`supabase functions deploy track`), set `VITE_TRACK_URL` in Vercel to
`https://<project-ref>.supabase.co/functions/v1/track`, redeploy.

## KPIs (Plausible overview parity, last 28 days)

```sql
-- unique visitors / visits / pageviews / views per visit
select count(distinct visitor_id)                       as unique_visitors,
       count(distinct session_id)                       as visits,
       count(*) filter (where name = 'pageview')        as pageviews,
       round(count(*) filter (where name='pageview')::numeric
             / nullif(count(distinct session_id),0), 2) as views_per_visit
from analytics_events
where created_at > now() - interval '28 days';

-- bounce rate + visit duration (time in game)
select round(100.0 * count(*) filter (where duration_s < 15)
             / nullif(count(*),0), 1)                    as bounce_pct,
       round(avg(duration_s) filter (where duration_s >= 15)) as avg_visit_seconds
from analytics_sessions
where started_at > now() - interval '28 days';
```

Daily trend: `select * from analytics_daily;` · Sources:
`select * from analytics_sources;` · Countries / browsers:
`analytics_countries`, `analytics_browsers`.

## Custom properties (parity)

```sql
-- per-contract popularity / completion / difficulty signal
select e.props->>'slug' as slug,
       count(*) filter (where e.name='contract_viewed') as viewed,
       count(*) filter (where e.name='contract_attempt') as attempts,
       count(*) filter (where e.name='contract_solved')  as solved
from analytics_events e
where e.name in ('contract_viewed','contract_attempt','contract_solved')
  and e.created_at > now() - interval '28 days'
group by 1 order by viewed desc;
```

Other properties: `npc` (npc_talked), `game` + `score` (arcade_*),
`program` (program_opened), `profile` (personnel_profile_viewed),
`medal` / `level` (contract_solved / hint_taken), `state` (radio_toggled).

## Funnels (session-scoped)

```sql
-- Gameplay Loop 1: console_opened -> contract_viewed -> contract_solved
select
  count(*) filter (where c)                                     as opened_console,
  count(*) filter (where c and v)                               as viewed_contract,
  count(*) filter (where c and v and s)                        as solved_contract
from (
  select session_id,
    bool_or(name='console_opened')  as c,
    bool_or(name='contract_viewed') as v,
    bool_or(name='contract_solved') as s
  from analytics_events
  where created_at > now() - interval '28 days'
  group by session_id
) x;

-- Arcade loop: arcade_opened -> arcade_game_started -> arcade_score_submitted
-- (same query, swap the three event names)
-- Onboarding: game_loaded -> signed_in -> callsign_set
```

## Event reference

pageview, game_loaded, welcome_dismissed, signed_in, callsign_set,
console_opened, program_opened {program}, scoreboard_opened,
contract_viewed {slug}, contract_attempt {slug}, contract_solved {slug, medal},
hint_taken {slug, level}, badge_downloaded {slug}, arcade_opened,
arcade_game_started {game}, arcade_game_over {game, score},
arcade_score_submitted {game, score}, arcade_score_rejected {game},
npc_talked {npc}, personnel_file_opened, personnel_profile_viewed {profile},
whiteboard_opened, radio_toggled {state}.

Funnel steps cannot be filtered by prop value here either, but unlike
Plausible you can: `and e.props->>'game' = 'snakelor'` in any query above.
