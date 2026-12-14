import { useEffect, useState } from 'react';

import { IMAGE_BUCKET } from '@/lib/question-image';
import { supabase } from '@/lib/supabase';

/**
 * A short-lived signed URL for a private question image. RLS decides who gets
 * one: the quiz owner always, displays once the question has started.
 */
export function useImageUrl(path: string | null | undefined) {
  const [signed, setSigned] = useState<{ path: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!path) return;
    let active = true;
    supabase.storage
      .from(IMAGE_BUCKET)
      .createSignedUrl(path, 60 * 60)
      .then(({ data }) => {
        if (active) setSigned({ path, url: data?.signedUrl ?? null });
      });
    return () => {
      active = false;
    };
  }, [path]);

  // Ignore a URL left over from the previous image while the new one loads.
  return path && signed?.path === path ? signed.url : null;
}
