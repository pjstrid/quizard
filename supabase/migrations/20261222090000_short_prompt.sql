-- QUIZARD – optional short version of a question (#34).
--
-- The quizmaster reads the full question out loud; the big screen and the team
-- phones show the short version when there is one. Presentation only: teams
-- can still read the full prompt, so it must not hold anything secret.

alter table public.questions add column short_prompt text
  check (short_prompt is null or char_length(btrim(short_prompt)) between 1 and 150);

-- ---------------------------------------------------------------------------
-- set_question_short_prompt – set or clear the short version of a question.
-- Kept apart from create/update_question so their signatures stay the same.
-- An empty text clears it.
-- ---------------------------------------------------------------------------

create function public.set_question_short_prompt(p_question_id uuid, p_short_prompt text)
returns public.questions
language plpgsql volatile security definer set search_path = '' as $$
declare
  v_question public.questions;
  v_short text := nullif(btrim(p_short_prompt), '');
begin
  select * into v_question from public.questions where id = p_question_id;
  if not found then
    raise exception 'not_quiz_owner'; -- don't reveal whether it exists
  end if;
  perform public.assert_quiz_editable(v_question.quiz_id);

  if char_length(v_short) > 150 then
    raise exception 'invalid_short_prompt';
  end if;

  update public.questions set short_prompt = v_short
  where id = p_question_id
  returning * into v_question;
  return v_question;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function public.set_question_short_prompt(uuid, text) from public, anon;
grant execute on function public.set_question_short_prompt(uuid, text) to authenticated;
