-- QUIZARD – Tug of war (#20): a buzzer duel question template.
--
-- Format:
--   tug_of_war  config {}  key {"questions": [{"prompt": "…", "answer": "…"}, …]}  (3–60 sub-questions)
--   Teams never submit an answers.payload: they buzz with tug_buzz() and answer out loud.
--
-- The sub-questions live in the key, so teams can't read ahead. tug_duels holds
-- the live state; its prompt/answer columns only ever hold the current
-- sub-question, and the answer only once the host has judged it.
--
-- Host flow (the session stays in phase 'question' the whole time):
--   tug_next   first call draws random pairs (2, 4 or 6 teams → 1–3 duels),
--              then each call asks the next sub-question, or moves on to the
--              next duel once the current one is over. Buzzers open 3 s after a question is asked.
--   tug_judge  the buzzing team answered out loud: correct pulls the rope one
--              step toward that team, wrong one step toward the opponent.
--   tug_skip   nobody buzzed; the rope stays.
-- A duel ends at ±3, after 10 sub-questions, or when the pool runs out. The team
-- with the rope on its side scores one point per step (1, 2 or 3); a rope in the
-- center is a draw. The points go in an answers row, so the scoreboard and
-- reveal_question() work as for every other type. questions.points is not used.

alter type public.question_type add value 'tug_of_war';

-- ---------------------------------------------------------------------------
-- Validation
-- ---------------------------------------------------------------------------

create function public.is_tug_pool(p_value jsonb)
returns boolean language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(p_value) = 'array' then
    jsonb_array_length(p_value) between 3 and 60
    and not exists (
      select 1 from jsonb_array_elements(p_value) e
      where jsonb_typeof(e -> 'prompt') is distinct from 'string'
         or jsonb_typeof(e -> 'answer') is distinct from 'string'
         or char_length(btrim(e ->> 'prompt')) not between 1 and 500
         or char_length(btrim(e ->> 'answer')) not between 1 and 200
    )
  else false end;
$$;

-- The three functions below are unchanged from 20261118090000 apart from the
-- new 'tug_of_war' branch.

create or replace function public.validate_question(p_type public.question_type, p_config jsonb, p_answer jsonb)
returns void language plpgsql immutable set search_path = '' as $$
declare
  v_count int;
begin
  case p_type
    when 'single_choice', 'true_false' then
      v_count := case p_type when 'single_choice' then public.validate_options(p_config, 3, 4)
                             else public.validate_options(p_config, 2, 2) end;
      if not coalesce(public.is_index(p_answer -> 'correct', v_count), false) then
        raise exception 'invalid_answer_key';
      end if;

    when 'multi_choice' then
      v_count := public.validate_options(p_config, 5, 8);
      if jsonb_typeof(p_answer -> 'correct') is distinct from 'array'
         or jsonb_array_length(p_answer -> 'correct') not between 2 and 3
         or not coalesce(public.is_index_set(p_answer -> 'correct', v_count, jsonb_array_length(p_answer -> 'correct')), false) then
        raise exception 'invalid_answer_key';
      end if;
      if not public.is_number(p_config -> 'pick')
         or (p_config ->> 'pick') <> jsonb_array_length(p_answer -> 'correct')::text then
        raise exception 'invalid_pick';
      end if;

    when 'range', 'closest' then
      if not public.is_number(p_answer -> 'value') then
        raise exception 'invalid_answer_key';
      end if;
      if p_config ? 'unit' and (jsonb_typeof(p_config -> 'unit') <> 'string' or char_length(p_config ->> 'unit') > 20) then
        raise exception 'invalid_unit';
      end if;

    when 'free_text' then
      if not coalesce(public.is_index(p_config -> 'fields', 5), false) or (p_config ->> 'fields')::int < 1 then
        raise exception 'invalid_fields';
      end if;
      if not public.is_string_array(p_answer -> 'answers', 0, 50, 120, false) then
        raise exception 'invalid_answer_key';
      end if;

    when 'list_timed' then
      if not public.is_string_array(p_answer -> 'answers', 0, 300, 80, false) then
        raise exception 'invalid_answer_key';
      end if;

    when 'tug_of_war' then
      if not public.is_tug_pool(p_answer -> 'questions') then
        raise exception 'invalid_answer_key';
      end if;
  end case;
end;
$$;

create or replace function public.validate_answer(p_type public.question_type, p_config jsonb, p_payload jsonb)
returns void language plpgsql immutable set search_path = '' as $$
begin
  case p_type
    when 'single_choice', 'true_false' then
      if not coalesce(public.is_index(p_payload -> 'choice', jsonb_array_length(p_config -> 'options')), false) then
        raise exception 'invalid_answer';
      end if;

    when 'multi_choice' then
      if not coalesce(public.is_index_set(
        p_payload -> 'choices', jsonb_array_length(p_config -> 'options'), (p_config ->> 'pick')::int
      ), false) then
        raise exception 'invalid_answer';
      end if;

    when 'range' then
      if not (public.is_number(p_payload -> 'low') and public.is_number(p_payload -> 'high'))
         or (p_payload ->> 'low')::numeric > (p_payload ->> 'high')::numeric then
        raise exception 'invalid_answer';
      end if;

    when 'closest' then
      if not public.is_number(p_payload -> 'value') then
        raise exception 'invalid_answer';
      end if;

    when 'free_text' then
      -- One string per field; empty fields are allowed (the team left them blank).
      if not public.is_string_array(p_payload -> 'answers', (p_config ->> 'fields')::int, (p_config ->> 'fields')::int, 120, true) then
        raise exception 'invalid_answer';
      end if;

    when 'list_timed' then
      if not public.is_string_array(p_payload -> 'items', 0, 100, 80, false) then
        raise exception 'invalid_answer';
      end if;

    when 'tug_of_war' then
      raise exception 'invalid_answer';  -- teams buzz with tug_buzz() instead
  end case;
end;
$$;

create or replace function public.reveal_question(p_session_id uuid)
returns public.game_sessions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_session  public.game_sessions := public.lock_session_as_host(p_session_id);
  v_question public.questions;
  v_key      jsonb;
  v_correct  int[];
  v_value    numeric;
  v_best     numeric;
begin
  if v_session.status <> 'playing' or v_session.phase not in ('question', 'locked') then
    raise exception 'invalid_state';
  end if;

  select * into v_question from public.questions
  where quiz_id = v_session.quiz_id and position = v_session.current_position;
  select answer into v_key from public.question_keys where question_id = v_question.id;

  -- Teams without an answer simply have no row (0 points).
  case v_question.type
    when 'single_choice', 'true_false' then
      update public.answers
      set points = case when (payload ->> 'choice')::int = (v_key ->> 'correct')::int
                        then v_question.points else 0 end
      where session_id = p_session_id and question_id = v_question.id;

    when 'multi_choice' then
      v_correct := array(select e::int from jsonb_array_elements_text(v_key -> 'correct') e);
      update public.answers a
      set points = (
        select case
                 when cardinality(v_correct) <= 2 then
                   case when count(*) filter (where c::int = any (v_correct)) = cardinality(v_correct)
                        then v_question.points else 0 end
                 else (count(*) filter (where c::int = any (v_correct)))::int * v_question.points
               end
        from jsonb_array_elements_text(a.payload -> 'choices') c
      )
      where a.session_id = p_session_id and a.question_id = v_question.id;

    when 'range' then
      v_value := (v_key ->> 'value')::numeric;
      select min((payload ->> 'high')::numeric - (payload ->> 'low')::numeric) into v_best
      from public.answers
      where session_id = p_session_id and question_id = v_question.id
        and v_value between (payload ->> 'low')::numeric and (payload ->> 'high')::numeric;

      update public.answers
      set points = case
                     when v_best is not null
                      and v_value between (payload ->> 'low')::numeric and (payload ->> 'high')::numeric
                      and (payload ->> 'high')::numeric - (payload ->> 'low')::numeric = v_best
                     then v_question.points else 0 end
      where session_id = p_session_id and question_id = v_question.id;

    when 'closest' then
      v_value := (v_key ->> 'value')::numeric;
      select min(abs((payload ->> 'value')::numeric - v_value)) into v_best
      from public.answers
      where session_id = p_session_id and question_id = v_question.id;

      update public.answers
      set points = case when abs((payload ->> 'value')::numeric - v_value) = v_best
                        then v_question.points else 0 end
      where session_id = p_session_id and question_id = v_question.id;

    when 'free_text', 'list_timed' then
      -- Revealed straight from 'question' (no grading step): use the suggestion.
      update public.answers
      set grading = public.suggest_grading(v_question.type, payload, v_key)
      where session_id = p_session_id and question_id = v_question.id and grading is null;

      update public.answers
      set points = public.count_true(grading) * v_question.points
      where session_id = p_session_id and question_id = v_question.id;

    when 'tug_of_war' then
      null;  -- duel winners already have their answers row (see tug_settle)
  end case;

  update public.answers
  set graded = true, updated_at = now()
  where session_id = p_session_id and question_id = v_question.id;

  update public.game_sessions
  set phase = 'reveal', phase_started_at = now()
  where id = p_session_id
  returning * into v_session;
  return v_session;
end;
$$;


-- ---------------------------------------------------------------------------
-- start_quiz – a quiz with a tug of war needs 2, 4 or 6 teams, so the duels
-- pair up evenly. Otherwise unchanged from 20261116150000.
-- ---------------------------------------------------------------------------

create or replace function public.start_quiz(p_session_id uuid)
returns public.game_sessions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_session public.game_sessions := public.lock_session_as_host(p_session_id);
  v_first   int;
  v_count   int;
begin
  if v_session.status <> 'lobby' then
    raise exception 'invalid_state';
  end if;

  select min(position), count(*) into v_first, v_count
  from public.questions where quiz_id = v_session.quiz_id;
  if v_count = 0 then
    raise exception 'no_questions';
  end if;

  if exists (select 1 from public.questions where quiz_id = v_session.quiz_id and type = 'tug_of_war')
     and (select count(*) from public.teams where session_id = p_session_id) not in (2, 4, 6) then
    raise exception 'tug_team_count';
  end if;

  update public.game_sessions
  set status = 'playing', current_position = v_first, question_index = 1, question_count = v_count,
      phase = 'question', phase_started_at = now()
  where id = p_session_id
  returning * into v_session;
  return v_session;
end;
$$;

-- ---------------------------------------------------------------------------
-- Live duel state
-- ---------------------------------------------------------------------------

create table public.tug_duels (
  id             uuid primary key default gen_random_uuid(),
  session_id     uuid not null references public.game_sessions on delete cascade,
  question_id    uuid not null references public.questions on delete cascade,
  duel_no        int  not null check (duel_no between 1 and 3),
  team_a         uuid not null references public.teams on delete cascade,  -- pulls toward -3
  team_b         uuid not null references public.teams on delete cascade,  -- pulls toward +3
  active         boolean not null default false,  -- the duel on screen right now
  rope           int  not null default 0 check (rope between -3 and 3),
  asked          int  not null default 0,         -- sub-questions asked in this duel
  step           text not null default 'ready' check (step in ('ready', 'reading', 'buzzed', 'judged')),
  prompt         text,                            -- the current sub-question
  answer         text,                            -- its answer, only once judged or skipped
  buzz_opens_at  timestamptz,
  buzzed_team    uuid references public.teams on delete set null,
  result         text check (result in ('correct', 'wrong', 'skipped')),
  finished       boolean not null default false,
  winner         uuid references public.teams on delete set null,
  unique (session_id, question_id, duel_no)
);

alter table public.tug_duels enable row level security;
revoke all on public.tug_duels from anon, authenticated;
grant select on public.tug_duels to authenticated;  -- writes only through the RPCs below

create policy "host, teams and displays read duels"
  on public.tug_duels for select to authenticated
  using (
    public.is_session_host(session_id)
    or public.is_session_team(session_id)
    or public.is_session_display(session_id)
  );

-- ---------------------------------------------------------------------------
-- Helpers (internal)
-- ---------------------------------------------------------------------------

-- The host's current tug of war question; raises unless one is being played.
create function public.tug_question_as_host(p_session_id uuid)
returns public.questions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_session  public.game_sessions := public.lock_session_as_host(p_session_id);
  v_question public.questions;
begin
  select * into v_question from public.questions
  where quiz_id = v_session.quiz_id and position = v_session.current_position;
  if v_session.status <> 'playing' or v_session.phase <> 'question'
     or v_question.type is distinct from 'tug_of_war' then
    raise exception 'invalid_state';
  end if;
  return v_question;
end;
$$;

-- Sub-questions used so far (all duels share one pool, in order).
create function public.tug_used(p_session_id uuid, p_question_id uuid)
returns int language sql stable security definer set search_path = '' as $$
  select coalesce(sum(asked), 0)::int from public.tug_duels
  where session_id = p_session_id and question_id = p_question_id;
$$;

-- Ends the duel if it is decided: rope at ±3, 10 sub-questions asked, or the pool is empty.
-- The team with the rope on its side scores one point per step; a centred rope is a draw.
create function public.tug_settle(p_duel_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_duel   public.tug_duels;
  v_pool   int;
  v_winner uuid;
begin
  select * into v_duel from public.tug_duels where id = p_duel_id;
  select jsonb_array_length(answer -> 'questions') into v_pool
  from public.question_keys where question_id = v_duel.question_id;

  if abs(v_duel.rope) < 3 and v_duel.asked < 10
     and public.tug_used(v_duel.session_id, v_duel.question_id) < v_pool then
    return;
  end if;

  v_winner := case when v_duel.rope < 0 then v_duel.team_a when v_duel.rope > 0 then v_duel.team_b end;
  update public.tug_duels set finished = true, winner = v_winner where id = p_duel_id;

  if v_winner is not null then
    insert into public.answers (session_id, question_id, team_id, payload, locked_at, points, graded)
    values (v_duel.session_id, v_duel.question_id, v_winner, jsonb_build_object('duel', v_duel.duel_no), now(), abs(v_duel.rope), true)
    on conflict (team_id, question_id) do nothing;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- tug_next – draw pairs, ask the next sub-question, or go to the next duel.
-- ---------------------------------------------------------------------------

create function public.tug_next(p_session_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_question public.questions := public.tug_question_as_host(p_session_id);
  v_duel     public.tug_duels;
  v_teams    uuid[];
  v_sub      jsonb;
begin
  -- First call: draw random pairs. Extra teams (an odd count after someone joined late) sit out.
  if not exists (select 1 from public.tug_duels where session_id = p_session_id and question_id = v_question.id) then
    select array_agg(id order by random()) into v_teams from public.teams where session_id = p_session_id;
    if coalesce(array_length(v_teams, 1), 0) < 2 then
      raise exception 'tug_team_count';
    end if;
    for i in 1 .. least(array_length(v_teams, 1) / 2, 3) loop
      insert into public.tug_duels (session_id, question_id, duel_no, team_a, team_b, active)
      values (p_session_id, v_question.id, i, v_teams[2 * i - 1], v_teams[2 * i], i = 1);
    end loop;
    return;
  end if;

  select * into v_duel from public.tug_duels
  where session_id = p_session_id and question_id = v_question.id and active
  for update;
  if v_duel.step in ('reading', 'buzzed') then
    raise exception 'invalid_state';  -- judge or skip the current sub-question first
  end if;

  if v_duel.finished then
    update public.tug_duels set active = (duel_no = v_duel.duel_no + 1)
    where session_id = p_session_id and question_id = v_question.id;
    if not exists (select 1 from public.tug_duels
                   where session_id = p_session_id and question_id = v_question.id and active) then
      raise exception 'tug_over';  -- that was the last duel: reveal instead
    end if;
    return;
  end if;

  select k.answer -> 'questions' -> public.tug_used(p_session_id, v_question.id) into v_sub
  from public.question_keys k where k.question_id = v_question.id;
  if v_sub is null then
    perform public.tug_settle(v_duel.id);  -- the pool is empty: the duel is decided as it stands
    return;
  end if;

  update public.tug_duels
  set step = 'reading', prompt = v_sub ->> 'prompt', answer = null, result = null, buzzed_team = null,
      buzz_opens_at = now() + interval '3 seconds', asked = asked + 1
  where id = v_duel.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- tug_buzz – a team in the active duel claims the question. First one wins.
-- ---------------------------------------------------------------------------

create function public.tug_buzz(p_session_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_team_id uuid;
  v_duel    public.tug_duels;
begin
  select id into v_team_id from public.teams
  where session_id = p_session_id and user_id = auth.uid();
  if v_team_id is null then
    raise exception 'not_in_session';
  end if;

  -- `for update`: when both teams buzz at once, the second call waits here and then sees 'buzzed'.
  select d.* into v_duel from public.tug_duels d
  join public.game_sessions gs on gs.id = d.session_id
  join public.questions q on q.id = d.question_id
  where d.session_id = p_session_id and d.active
    and gs.status = 'playing' and gs.phase = 'question' and q.position = gs.current_position
  for update of d;

  if v_duel.id is null or v_team_id not in (v_duel.team_a, v_duel.team_b) then
    raise exception 'not_in_duel';
  end if;
  if v_duel.step <> 'reading' then
    raise exception 'buzz_closed';
  end if;
  if now() < v_duel.buzz_opens_at then
    raise exception 'buzz_locked';
  end if;

  update public.tug_duels set step = 'buzzed', buzzed_team = v_team_id where id = v_duel.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- tug_judge / tug_skip – the host's verdict on the current sub-question.
-- ---------------------------------------------------------------------------

create function public.tug_judge(p_session_id uuid, p_correct boolean)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_question public.questions := public.tug_question_as_host(p_session_id);
  v_duel     public.tug_duels;
  v_answer   text;
begin
  select * into v_duel from public.tug_duels
  where session_id = p_session_id and question_id = v_question.id and active
  for update;
  if v_duel.step is distinct from 'buzzed' or p_correct is null then
    raise exception 'invalid_state';
  end if;

  select k.answer -> 'questions' -> (public.tug_used(p_session_id, v_question.id) - 1) ->> 'answer' into v_answer
  from public.question_keys k where k.question_id = v_question.id;

  -- Correct from team A or wrong from team B both pull toward A (negative).
  update public.tug_duels
  set rope = rope + case when (buzzed_team = team_a) = p_correct then -1 else 1 end,
      result = case when p_correct then 'correct' else 'wrong' end,
      answer = v_answer,
      step = 'judged'
  where id = v_duel.id;

  perform public.tug_settle(v_duel.id);
end;
$$;

create function public.tug_skip(p_session_id uuid)
returns void
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_question public.questions := public.tug_question_as_host(p_session_id);
  v_duel     public.tug_duels;
  v_answer   text;
begin
  select * into v_duel from public.tug_duels
  where session_id = p_session_id and question_id = v_question.id and active
  for update;
  if v_duel.step is distinct from 'reading' then
    raise exception 'invalid_state';
  end if;

  select k.answer -> 'questions' -> (public.tug_used(p_session_id, v_question.id) - 1) ->> 'answer' into v_answer
  from public.question_keys k where k.question_id = v_question.id;

  update public.tug_duels set result = 'skipped', answer = v_answer, step = 'judged' where id = v_duel.id;
  perform public.tug_settle(v_duel.id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges and realtime
-- ---------------------------------------------------------------------------

-- Supabase grants new functions to anon and authenticated by default, so the
-- internal helpers are revoked from authenticated too: tug_settle() writes points.
revoke execute on function
  public.tug_question_as_host(uuid),
  public.tug_used(uuid, uuid),
  public.tug_settle(uuid)
from public, anon, authenticated;

revoke execute on function
  public.is_tug_pool(jsonb),
  public.tug_next(uuid),
  public.tug_buzz(uuid),
  public.tug_judge(uuid, boolean),
  public.tug_skip(uuid)
from public, anon;

-- is_tug_pool() is granted like the other validators, since validate_question() runs as the caller.
grant execute on function
  public.is_tug_pool(jsonb),
  public.tug_next(uuid),
  public.tug_buzz(uuid),
  public.tug_judge(uuid, boolean),
  public.tug_skip(uuid)
to authenticated;

alter publication supabase_realtime add table public.tug_duels;
