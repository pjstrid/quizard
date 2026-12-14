-- QUIZARD – images in classic questions (#24).
--
-- The quizmaster uploads an image to the private Storage bucket
-- "question-images" under "<quiz_id>/<file>", and questions.image_path points
-- at it. Teams and displays may only download an image once its question has
-- Only the big screen shows the image, so only paired displays may download it,
-- and only once its question has started (like the "read started questions"
-- policies), so a picture question can't be peeked at in the lobby. Clients use
-- short-lived signed URLs.

alter table public.questions add column image_path text;

-- Private bucket: 10 MB per file, images only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('question-images', 'question-images', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The first folder of an image path is the quiz id. Compared as text, so a
-- malformed path is simply "not yours" instead of a cast error.
create function public.is_image_owner(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.quizzes
    where id::text = split_part(p_name, '/', 1) and owner_id = auth.uid()
  );
$$;

-- True when the caller is a display in a game where a question using this image
-- has started. Teams are left out on purpose: the image is for the big screen.
create function public.can_read_question_image(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.questions q
    join public.game_sessions gs on gs.quiz_id = q.quiz_id
    where q.image_path = p_name
      and gs.status <> 'lobby'
      and q.position <= gs.current_position
      and public.is_session_display(gs.id)
  );
$$;

-- ---------------------------------------------------------------------------
-- Storage policies
-- ---------------------------------------------------------------------------

create policy "quiz owner uploads question images"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'question-images' and public.is_image_owner(name));

create policy "quiz owner, and displays once the question has started, read question images"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'question-images'
    and (public.is_image_owner(name) or public.can_read_question_image(name))
  );

create policy "quiz owner deletes question images"
  on storage.objects for delete to authenticated
  using (bucket_id = 'question-images' and public.is_image_owner(name));

-- ---------------------------------------------------------------------------
-- set_question_image – attach (or with null, remove) an uploaded image.
-- Kept apart from create/update_question so their signatures stay the same.
-- ---------------------------------------------------------------------------

create function public.set_question_image(p_question_id uuid, p_image_path text)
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

  if p_image_path is not null then
    if v_question.type not in ('single_choice', 'multi_choice', 'true_false', 'free_text') then
      raise exception 'image_not_supported';
    end if;
    -- Only images from this quiz's own folder.
    if split_part(p_image_path, '/', 1) <> v_question.quiz_id::text then
      raise exception 'invalid_image';
    end if;
  end if;

  update public.questions set image_path = p_image_path
  where id = p_question_id
  returning * into v_question;
  return v_question;
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke execute on function
  public.is_image_owner(text),
  public.can_read_question_image(text),
  public.set_question_image(uuid, text)
from public, anon;

-- The helpers run inside the storage policies, as the signed-in user.
grant execute on function
  public.is_image_owner(text),
  public.can_read_question_image(text),
  public.set_question_image(uuid, text)
to authenticated;
