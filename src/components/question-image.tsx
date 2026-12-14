import { Image } from 'expo-image';
import { StyleSheet, View } from 'react-native';

import { useImageUrl } from '@/hooks/use-image-url';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';

type Props = {
  /** A saved image (questions.image_path). */
  path?: string | null;
  /** A picked image that is not uploaded yet (editor preview). */
  uri?: string | null;
  height: number;
};

/** A question's image, scaled to fit inside the given height. */
export function QuestionImage({ path, uri, height }: Props) {
  const theme = useTheme();
  const t = useT();
  const signedUrl = useImageUrl(uri ? null : path);
  const source = uri ?? signedUrl;
  if (!uri && !path) return null;

  return (
    <View style={[styles.frame, { height, borderColor: theme.border }]}>
      {source && <Image source={{ uri: source }} alt={t.common.questionImage} style={StyleSheet.absoluteFill} contentFit="contain" />}
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { width: '100%', borderWidth: 1, borderRadius: 2, overflow: 'hidden' },
});
