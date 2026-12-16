-- QUIZARD – Unique answer (#31): one answer per team, rarer answers score more.
--
-- Format:
--   unique_answer  config {}
--                  key {"tiers": {"1": ["Sverige", …], …, "5": ["Kap Verde", …]}, "traps": ["Italien", …]}
--                  payload {"answer": "Kap Verde"}
--
-- Every accepted answer sits in a tier, 1–5 points. Traps are wrong answers that
-- the big screen shows at the reveal for fun (0 points). questions.points is not used.
--
-- Grading works like free_text, with one entry per answer, but answers.grading
-- holds the tier instead of a boolean: [3] = accepted as a 3-pointer, [0] = rejected.
-- An answer that matches the key starts out with its tier; the quizmaster
-- accepts variants by hand with grade_answer() and picks their tier.

alter type public.question_type add value 'unique_answer';

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function public.is_unique_key(p_answer jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  v_total int := 0;
  v_tier  text;
begin
  if jsonb_typeof(p_answer -> 'tiers') is distinct from 'object' then
    return false;
  end if;
  if exists (select 1 from jsonb_object_keys(p_answer -> 'tiers') k where k not in ('1', '2', '3', '4', '5')) then
    return false;
  end if;
  foreach v_tier in array array['1', '2', '3', '4', '5'] loop
    if not public.is_string_array(coalesce(p_answer -> 'tiers' -> v_tier, '[]'::jsonb), 0, 200, 80, false) then
      return false;
    end if;
    v_total := v_total + jsonb_array_length(coalesce(p_answer -> 'tiers' -> v_tier, '[]'::jsonb));
  end loop;
  return v_total >= 1
     and public.is_string_array(coalesce(p_answer -> 'traps', '[]'::jsonb), 0, 100, 80, false);
end;
$$;

-- The tier (1–5) of a team's answer in the key, or 0 when it isn't there (or is a trap).
create function public.unique_tier(p_payload jsonb, p_key jsonb)
returns int language plpgsql immutable set search_path = '' as $$
declare
  v_norm text := lower(btrim(coalesce(p_payload ->> 'answer', '')));
  v_tier int;
begin
  for v_tier in 1..5 loop
    if exists (
      select 1 from jsonb_array_elements_text(coalesce(p_key -> 'tiers' -> v_tier::text, '[]'::jsonb)) e
      where lower(btrim(e)) = v_norm
    ) then
      return v_tier;
    end if;
  end loop;
  return 0;
end;
$$;

-- Points for a manual answer: the tier for unique_answer, otherwise accepted entries × question points.
create function public.grading_points(p_type public.question_type, p_grading jsonb, p_points int)
returns int language plpgsql immutable set search_path = '' as $$
begin
  if p_type = 'unique_answer' then
    return coalesce((p_grading ->> 0)::int, 0);
  end if;
  return public.count_true(p_grading) * p_points;
end;
$$;

-- The submitted entries of a manual answer. Unchanged from 20261118090000 apart from unique_answer.
-- plpgsql, so the new enum value is only looked at when the function runs.
create or replace function public.manual_entries(p_type public.question_type, p_payload jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
begin
  if p_type = 'unique_answer' then
    return jsonb_build_array(p_payload -> 'answer');
  end if;
  if p_type = 'free_text' then
    return p_payload -> 'answers';
  end if;
  return p_payload -> 'items';
end;
$$;

-- Suggested grading. Unchanged from 20261118090000 apart from unique_answer.
create or replace function public.suggest_grading(p_type public.question_type, p_payload jsonb, p_key jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  v_keys   text[] := array(
    select lower(btrim(e)) from jsonb_array_elements_text(coalesce(p_key -> 'answers', '[]'::jsonb)) e
  );
  v_seen   text[] := '{}';
  v_result jsonb := '[]'::jsonb;
  v_entry  text;
  v_norm   text;
begin
  if p_type = 'unique_answer' then
    return jsonb_build_array(public.unique_tier(p_payload, p_key));
  end if;

  for v_entry in select e from jsonb_array_elements_text(public.manual_entries(p_type, p_payload)) e loop
    v_norm := lower(btrim(v_entry));
    if v_norm <> '' and v_norm = any (v_keys) and not (v_norm = any (v_seen)) then
      v_result := v_result || 'true'::jsonb;
      v_seen := v_seen || v_norm;
    else
      v_result := v_result || 'false'::jsonb;
    end if;
  end loop;
  return v_result;
end;
$$;

-- ---------------------------------------------------------------------------
-- Validation. Both functions are unchanged from 20261210090000 apart from the
-- new 'unique_answer' branch.
-- ---------------------------------------------------------------------------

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

    when 'unique_answer' then
      if not public.is_unique_key(p_answer) then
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

    when 'unique_answer' then
      -- Exactly one non-empty answer.
      if not public.is_string_array(jsonb_build_array(p_payload -> 'answer'), 1, 1, 80, false) then
        raise exception 'invalid_answer';
      end if;
  end case;
end;
$$;

-- ---------------------------------------------------------------------------
-- close_answers – unique_answer is graded like the other manual types.
-- Otherwise unchanged from 20261118090000.
-- ---------------------------------------------------------------------------

create or replace function public.close_answers(p_session_id uuid)
returns public.game_sessions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_session  public.game_sessions := public.lock_session_as_host(p_session_id);
  v_question public.questions;
  v_key      jsonb;
begin
  if v_session.status <> 'playing' or v_session.phase <> 'question' then
    raise exception 'invalid_state';
  end if;

  select * into v_question from public.questions
  where quiz_id = v_session.quiz_id and position = v_session.current_position;
  select answer into v_key from public.question_keys where question_id = v_question.id;

  if v_question.type in ('free_text', 'list_timed', 'unique_answer') then
    update public.answers
    set grading = public.suggest_grading(v_question.type, payload, v_key),
        updated_at = now()
    where session_id = p_session_id and question_id = v_question.id;

    update public.answers
    set points = public.grading_points(v_question.type, grading, v_question.points)
    where session_id = p_session_id and question_id = v_question.id;
  end if;

  update public.game_sessions
  set phase = 'locked', phase_started_at = now()
  where id = p_session_id
  returning * into v_session;
  return v_session;
end;
$$;

-- ---------------------------------------------------------------------------
-- grade_answer – for unique_answer the grading is one tier (0–5) instead of booleans.
-- Otherwise unchanged from 20261118100000.
-- ---------------------------------------------------------------------------

create or replace function public.grade_answer(p_answer_id uuid, p_grading jsonb)
returns public.answers
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_answer   public.answers;
  v_session  public.game_sessions;
  v_question public.questions;
begin
  select * into v_answer from public.answers where id = p_answer_id;
  if not found then
    raise exception 'not_session_host';  -- don't reveal whether the answer exists
  end if;
  v_session := public.lock_session_as_host(v_answer.session_id);

  select * into v_question from public.questions where id = v_answer.question_id;
  if v_question.type not in ('free_text', 'list_timed', 'unique_answer') then
    raise exception 'not_manual_question';
  end if;
  if v_session.status <> 'playing'
     or v_session.phase not in ('locked', 'reveal')
     or v_session.current_position is distinct from v_question.position then
    raise exception 'invalid_state';
  end if;

  if v_question.type = 'unique_answer' then
    if jsonb_typeof(p_grading) is distinct from 'array'
       or jsonb_array_length(p_grading) <> 1
       or jsonb_typeof(p_grading -> 0) <> 'number'
       or (p_grading ->> 0) not in ('0', '1', '2', '3', '4', '5') then
      raise exception 'invalid_grading';
    end if;
  elsif jsonb_typeof(p_grading) is distinct from 'array'
     or jsonb_array_length(p_grading) <> jsonb_array_length(public.manual_entries(v_question.type, v_answer.payload))
     or exists (select 1 from jsonb_array_elements(p_grading) g where jsonb_typeof(g) <> 'boolean') then
    raise exception 'invalid_grading';
  end if;

  update public.answers
  set grading = p_grading,
      points = public.grading_points(v_question.type, p_grading, v_question.points),
      graded = true,
      updated_at = now()
  where id = p_answer_id
  returning * into v_answer;

  -- Tell every client that totals changed (teams can't see other teams' answers).
  update public.game_sessions set scores_version = scores_version + 1 where id = v_session.id;
  return v_answer;
end;
$$;

-- ---------------------------------------------------------------------------
-- reveal_question – unique_answer scores its tier.
-- Otherwise unchanged from 20261210090000.
-- ---------------------------------------------------------------------------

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

    when 'free_text', 'list_timed', 'unique_answer' then
      -- Revealed straight from 'question' (no grading step): use the suggestion.
      update public.answers
      set grading = public.suggest_grading(v_question.type, payload, v_key)
      where session_id = p_session_id and question_id = v_question.id and grading is null;

      update public.answers
      set points = public.grading_points(v_question.type, grading, v_question.points)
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
-- Privileges
-- ---------------------------------------------------------------------------

-- Pure helpers, granted like the other validators (validate_question() runs as the caller).
revoke execute on function
  public.is_unique_key(jsonb),
  public.unique_tier(jsonb, jsonb),
  public.grading_points(public.question_type, jsonb, int)
from public, anon;

grant execute on function
  public.is_unique_key(jsonb),
  public.unique_tier(jsonb, jsonb),
  public.grading_points(public.question_type, jsonb, int)
to authenticated;
