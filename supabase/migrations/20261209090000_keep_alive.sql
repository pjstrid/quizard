-- QUIZARD – keep the free Supabase project awake.
--
-- Free projects are paused after about a week without database activity.
-- A scheduled GitHub Action (.github/workflows/keep-alive.yml) calls ping()
-- every few days. ping() writes one timestamp, so the activity is a real
-- database write and not just a connection.

create table public.heartbeat (
  id        int primary key default 1 check (id = 1),  -- only ever one row
  pinged_at timestamptz not null default now()
);

insert into public.heartbeat default values;

alter table public.heartbeat enable row level security;
revoke all on public.heartbeat from anon, authenticated;

-- The workflow only has the publishable key (role anon), which cannot touch
-- any table. This function is the one thing anon may call.
create function public.ping()
returns timestamptz
language sql volatile security definer set search_path = '' as $$
  update public.heartbeat set pinged_at = now() where id = 1 returning pinged_at;
$$;

-- Supabase grants new functions to anon and authenticated by default; only anon needs this.
revoke execute on function public.ping() from public, authenticated;
grant  execute on function public.ping() to anon;
