-- TEF Master tutor: daily message caps and the shared daily spend brake.
-- Additive only. Creates two tables and two functions. Touches nothing that exists.
-- Undo: drop function public.tutor_settle, public.tutor_claim; drop table public.tutor_log, public.tutor_usage;

create table if not exists public.tutor_usage (
  email      text        not null,
  day        date        not null,
  messages   integer     not null default 0 check (messages >= 0),
  cost_usd   numeric(12,6) not null default 0 check (cost_usd >= 0),
  updated_at timestamptz not null default now(),
  primary key (email, day)
);
create index if not exists tutor_usage_day_idx on public.tutor_usage (day);

create table if not exists public.tutor_log (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  email         text    not null,
  day           date    not null,
  model         text,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  cost_usd      numeric(12,6) not null default 0,
  commands      jsonb   not null default '[]'::jsonb,
  refused       jsonb   not null default '[]'::jsonb,
  outcome       text    not null,
  is_test       boolean not null default false
);
create index if not exists tutor_log_day_idx on public.tutor_log (day);

alter table public.tutor_usage enable row level security;
alter table public.tutor_log   enable row level security;
revoke all on public.tutor_usage from anon, authenticated;
revoke all on public.tutor_log   from anon, authenticated;

-- Claim one message for (email, day).
-- Refuses when the learner is at the daily cap, or when all learners together have reached the day's budget.
-- Each claim holds 0.01 USD against the budget until tutor_settle replaces it with the real cost,
-- so calls that are still running are counted. If settle never runs, the 0.01 stays: the safe side.
create or replace function public.tutor_claim(p_email text, p_day date, p_cap integer, p_global_usd numeric)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_spent numeric;
  v_used  integer;
begin
  if p_email is null or p_email = '' or p_day is null or p_cap is null or p_cap < 1
     or p_global_usd is null or p_global_usd <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'bad_input', 'used', 0);
  end if;

  -- One claim at a time per day, so two calls cannot both slip under the budget.
  perform pg_advisory_xact_lock(hashtext('tutor_claim:' || p_day::text));

  select coalesce(sum(cost_usd), 0) into v_spent from public.tutor_usage where day = p_day;
  if v_spent >= p_global_usd then
    select messages into v_used from public.tutor_usage where email = p_email and day = p_day;
    return jsonb_build_object('ok', false, 'reason', 'global_budget', 'used', coalesce(v_used, 0));
  end if;

  insert into public.tutor_usage as u (email, day, messages, cost_usd)
  values (p_email, p_day, 1, 0.01)
  on conflict (email, day) do update
    set messages = u.messages + 1, cost_usd = u.cost_usd + 0.01, updated_at = now()
    where u.messages < p_cap
  returning u.messages into v_used;

  if v_used is null then
    select messages into v_used from public.tutor_usage where email = p_email and day = p_day;
    return jsonb_build_object('ok', false, 'reason', 'daily_limit', 'used', coalesce(v_used, p_cap));
  end if;
  return jsonb_build_object('ok', true, 'used', v_used);
end;
$$;

-- Replace the 0.01 hold with the real cost. With p_refund, also give the message back (the learner got no answer).
create or replace function public.tutor_settle(p_email text, p_day date, p_cost numeric, p_refund boolean)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used integer;
begin
  update public.tutor_usage
     set messages   = greatest(0, messages - case when coalesce(p_refund, false) then 1 else 0 end),
         cost_usd   = greatest(0, cost_usd - 0.01) + least(greatest(coalesce(p_cost, 0), 0), 1),
         updated_at = now()
   where email = p_email and day = p_day
  returning messages into v_used;
  return jsonb_build_object('ok', v_used is not null, 'used', coalesce(v_used, 0));
end;
$$;

revoke all on function public.tutor_claim(text, date, integer, numeric)  from public, anon, authenticated;
revoke all on function public.tutor_settle(text, date, numeric, boolean) from public, anon, authenticated;
grant execute on function public.tutor_claim(text, date, integer, numeric)  to service_role;
grant execute on function public.tutor_settle(text, date, numeric, boolean) to service_role;
