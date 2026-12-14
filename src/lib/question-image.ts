import type { ImagePickerAsset } from 'expo-image-picker';

import { supabase } from '@/lib/supabase';
import type { QuestionType } from '@/lib/types';

/** Private Storage bucket – see supabase/migrations/*_question_images.sql. */
export const IMAGE_BUCKET = 'question-images';
/** Same limit as the bucket, checked first so the quizmaster gets a clear message. */
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

/** The classic templates that can have an image (the database checks the same list). */
export const supportsImage = (type: QuestionType) =>
  type === 'single_choice' || type === 'multi_choice' || type === 'true_false' || type === 'free_text';

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/**
 * Uploads a picked image to "<quiz_id>/<timestamp>.<ext>" and returns the path.
 * The storage policies only let the quiz owner write into that folder.
 */
export async function uploadQuestionImage(quizId: string, asset: ImagePickerAsset) {
  const contentType = asset.mimeType ?? 'image/jpeg';
  const path = `${quizId}/${Date.now()}.${EXTENSIONS[contentType] ?? 'jpg'}`;
  // Supabase recommends an ArrayBuffer: it works on web and native alike.
  const body = await fetch(asset.uri).then((r) => r.arrayBuffer());
  const { error } = await supabase.storage.from(IMAGE_BUCKET).upload(path, body, { contentType });
  return { path, error };
}

/** Deletes an image that no question uses any more. Errors are ignored: a leftover file does no harm. */
export async function removeQuestionImage(path: string | null | undefined) {
  if (path) await supabase.storage.from(IMAGE_BUCKET).remove([path]);
}
