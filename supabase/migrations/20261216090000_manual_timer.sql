-- QUIZARD – start the timer manually (#29).
--
-- A question with a time limit can be set to start its timer manually, so the
-- quizmaster has time to read it out and make sure every team understood it.
--
-- game_sessions.phase_started_at is the shared start time every device counts
-- down from. For a manual question it stays null while the question is shown,
-- until the host calls start_timer(). Teams cannot answer before that.

alter table public.questions add column manual_timer boolean not null default false;

-- ---------------------------------------------------------------------------
-- question_timer_start – when the timer of a question starts as it is shown:
-- now, or null for a timed question that the host starts manually.
-- ---------------------------------------------------------------------------

create function public.question_timer_start(p_quiz_id uuid, p_position int)
returns timestamptz
language sql stable set search_path = '' as $$
  select case when q.manual_timer and q.time_limit_s is not null then null else now() end
  from public.questions q
  where q.quiz_id = p_quiz_id and q.position = p_position;
$$;

-- ---------------------------------------------------------------------------
-- set_question_timer – turn the manual timer start on or off for a question.
-- Kept apart from create/update_question so their signatures stay the same.
-- ---------------------------------------------------------------------------

create function public.set_question_timer(p_question_id uuid, p_manual boolean)
returns public.questions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_question public.questions;
begin
  select * into v_question from public.questions where id = p_question_id;
  if not found then
    raise exception 'not_quiz_owner'; -- don't reveal whether it exists
  end if;
  perform public.assert_quiz_editable(v_question.quiz_id);

  if p_manual and v_question.time_limit_s is null then
    raise exception 'no_time_limit';
  end if;

  update public.questions set manual_timer = coalesce(p_manual, false)
  where id = p_question_id
  returning * into v_question;
  return v_question;
end;
$$;

-- ---------------------------------------------------------------------------
-- start_timer – the host starts the countdown of the current question.
-- ---------------------------------------------------------------------------

create function public.start_timer(p_session_id uuid)
returns public.game_sessions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_session public.game_sessions := public.lock_session_as_host(p_session_id);
begin
  if v_session.status <> 'playing' or v_session.phase <> 'question'
     or v_session.phase_started_at is not null then
    raise exception 'invalid_state';
  end if;

  update public.game_sessions
  set phase_started_at = now()
  where id = p_session_id
  returning * into v_session;
  return v_session;
end;
$$;

-- ---------------------------------------------------------------------------
-- start_quiz – the first question's timer may wait for the host.
-- Otherwise unchanged from 20261210090000.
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
      phase = 'question', phase_started_at = public.question_timer_start(v_session.quiz_id, v_first)
  where id = p_session_id
  returning * into v_session;
  return v_session;
end;
$$;

-- ---------------------------------------------------------------------------
-- next_question – the next question's timer may wait for the host.
-- Otherwise unchanged from 20261116150000.
-- ---------------------------------------------------------------------------

create or replace function public.next_question(p_session_id uuid)
returns public.game_sessions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_session public.game_sessions := public.lock_session_as_host(p_session_id);
  v_next    int;
begin
  if v_session.status <> 'playing' or v_session.phase <> 'reveal' then
    raise exception 'invalid_state';
  end if;

  select min(position) into v_next from public.questions
  where quiz_id = v_session.quiz_id and position > v_session.current_position;

  if v_next is null then
    update public.game_sessions
    set status = 'finished', phase = null, phase_started_at = now()
    where id = p_session_id
    returning * into v_session;
  else
    update public.game_sessions
    set current_position = v_next, question_index = question_index + 1,
        phase = 'question', phase_started_at = public.question_timer_start(v_session.quiz_id, v_next)
    where id = p_session_id
    returning * into v_session;
  end if;
  return v_session;
end;
$$;

-- ---------------------------------------------------------------------------
-- submit_answer – no answers to a timed question before its timer starts.
-- Otherwise unchanged from 20261116150000.
-- ---------------------------------------------------------------------------

create or replace function public.submit_answer(p_session_id uuid, p_payload jsonb)
returns public.answers
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_team_id  uuid;
  v_session  public.game_sessions;
  v_question public.questions;
  v_answer   public.answers;
begin
  select id into v_team_id from public.teams
  where session_id = p_session_id and user_id = auth.uid();
  if v_team_id is null then
    raise exception 'not_in_session';
  end if;

  -- `for share` waits for a running reveal_question(), so no answer slips in after scoring.
  select * into v_session from public.game_sessions where id = p_session_id for share;
  if v_session.status <> 'playing' or v_session.phase is distinct from 'question' then
    raise exception 'answers_closed';
  end if;

  select * into v_question from public.questions
  where quiz_id = v_session.quiz_id and position = v_session.current_position;

  if v_question.time_limit_s is not null and v_session.phase_started_at is null then
    raise exception 'timer_not_started';
  end if;

  -- A few seconds of grace for network latency.
  if v_question.time_limit_s is not null
     and now() > v_session.phase_started_at + make_interval(secs => v_question.time_limit_s + 3) then
    raise exception 'time_up';
  end if;

  perform public.validate_answer(v_question.type, v_question.config, p_payload);

  insert into public.answers (session_id, question_id, team_id, payload, locked_at)
  values (p_session_id, v_question.id, v_team_id, p_payload, now())
  on conflict (team_id, question_id) do nothing
  returning * into v_answer;

  if v_answer.id is null then
    raise exception 'already_locked';
  end if;
  return v_answer;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function
  public.question_timer_start(uuid, int),
  public.set_question_timer(uuid, boolean),
  public.start_timer(uuid)
from public, anon;

-- question_timer_start is only used inside the host RPCs above.
revoke execute on function public.question_timer_start(uuid, int) from authenticated;

grant execute on function
  public.set_question_timer(uuid, boolean),
  public.start_timer(uuid)
to authenticated;
