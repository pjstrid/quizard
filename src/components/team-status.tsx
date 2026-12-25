import { StyleSheet, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { TeamMarker } from '@/components/team-marker';
import { ThemedText } from '@/components/themed-text';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { describeAnswer } from '@/lib/question-types';
import type { Answer, Question, Team } from '@/lib/types';

type Props = {
  team: Team;
  answer: Answer | undefined;
  revealed: boolean;
  timeUp: boolean;
  question: Question;
  /** Bigger text for the TV. */
  large?: boolean;
};

/**
 * One team's line during a question: lock-in status before the reveal, the
 * answer and points after. Never shows the answer itself before the reveal.
 */
export function TeamStatus({ team, answer, revealed, timeUp, question, large }: Props) {
  const theme = useTheme();
  const t = useT();

  let status: string;
  let color: string = theme.textSecondary;
  if (!revealed) {
    status = answer?.locked_at ? t.status.locked : timeUp ? t.status.missed : t.status.thinking;
    if (answer?.locked_at) color = theme.success;
  } else if (!answer) {
    status = t.common.noAnswer;
  } else {
    const right = (answer.points ?? 0) > 0;
    status = `${describeAnswer(t, question, answer.payload)}  ${right ? `✓ +${answer.points}` : '✗'}`;
    color = right ? theme.success : theme.danger;
  }

  const size = large ? 30 : 20;
  return (
    <View style={styles.row}>
      <TeamMarker color={team.color} size={large ? 28 : 18} />
      <ThemedText style={{ flexGrow: 1, fontSize: size, lineHeight: size * 1.3, fontWeight: 600 }}>{team.name}</ThemedText>
      {/* Keyed by the text, so the lock mark and the result pop in when they change (#6). */}
      {/* A long answer wraps instead of pushing the mark out of the card. */}
      <Animated.View key={status} entering={ZoomIn.springify().damping(12)} style={styles.status}>
        <ThemedText style={{ color, fontWeight: 700, fontSize: large ? 26 : 16, lineHeight: large ? 34 : 22, textAlign: 'right' }}>
          {status}
        </ThemedText>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, paddingVertical: Spacing.one },
  status: { flexShrink: 1 },
});
