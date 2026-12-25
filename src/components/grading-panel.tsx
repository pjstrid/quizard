import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { TeamMarker } from '@/components/team-marker';
import { Chamfer } from '@/components/chamfer';
import { UniqueTierPicker } from '@/components/unique-answer';
import { ThemedText } from '@/components/themed-text';
import { Card, ErrorText } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { manualEntries, type ManualKey } from '@/lib/question-types';
import { friendlyError, supabase } from '@/lib/supabase';
import type { Answer, Question, Team } from '@/lib/types';

type Props = {
  question: Question;
  answerKey: unknown;
  teams: Team[];
  answers: Answer[];
  /** Show the key above the answers (hidden after reveal, when it is shown elsewhere). */
  showKey?: boolean;
};

/**
 * The quizmaster grades free text and list answers: tap an entry to accept or
 * reject it. Entries matching the key start out accepted (suggested by the
 * database in close_answers). Changes are saved right away via grade_answer.
 */
export function GradingPanel({ question, answerKey, teams, answers, showKey = true }: Props) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const keyAnswers = (answerKey as ManualKey | null)?.answers ?? [];

  // The last grading sent per answer. Quick taps build on it instead of on the
  // realtime copy, which may not have arrived yet (a second tap undid the first).
  const [sent, setSent] = useState<Record<string, boolean[]>>({});

  async function toggle(answer: Answer, index: number) {
    const current = sent[answer.id] ?? answer.grading ?? manualEntries(question, answer.payload).map(() => false);
    const next = current.map((accepted, i) => (i === index ? !accepted : !!accepted));
    setSent((s) => ({ ...s, [answer.id]: next }));
    setError(null);
    const { error } = await supabase.rpc('grade_answer', { p_answer_id: answer.id, p_grading: next });
    if (error) setError(friendlyError(error));
    // The new grading arrives through the realtime subscription on `answers`.
  }

  return (
    <Card>
      <ThemedText type="label">
        {question.type === 'unique_answer' ? t.unique.gradingTitle : t.grading.title}
      </ThemedText>
      {showKey && keyAnswers.length > 0 && (
        <ThemedText themeColor="textSecondary">{t.grading.key(keyAnswers.join(', '))}</ThemedText>
      )}
      <ErrorText>{error}</ErrorText>

      {teams.map((team) => {
        const answer = answers.find((a) => a.team_id === team.id);
        // A unique answer is graded with a tier picker instead of accept/reject chips.
        const entries = answer && question.type !== 'unique_answer' ? manualEntries(question, answer.payload) : [];
        const grading = answer ? (sent[answer.id] ?? answer.grading) : null;
        return (
          <View key={team.id} style={styles.team}>
            <View style={styles.teamHeader}>
              <TeamMarker color={team.color} size={16} />
              <ThemedText style={{ flex: 1, fontWeight: 700 }}>{team.name}</ThemedText>
              {answer && (
                <ThemedText type="smallBold">
                  {t.common.points(answer.points ?? 0)}
                </ThemedText>
              )}
            </View>
            {!answer && <ThemedText themeColor="textSecondary">{t.common.noAnswer}</ThemedText>}
            {answer && question.type === 'unique_answer' && <UniqueTierPicker answer={answer} />}
            <View style={styles.entries}>
              {entries.map((text, i) => (
                <EntryChip
                  key={i}
                  text={text}
                  accepted={!!grading?.[i]}
                  onPress={() => answer && toggle(answer, i)}
                />
              ))}
            </View>
          </View>
        );
      })}
    </Card>
  );
}

function EntryChip({ text, accepted, onPress }: { text: string; accepted: boolean; onPress: () => void }) {
  const theme = useTheme();
  const t = useT();
  const empty = !text.trim();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: accepted, disabled: empty }}
      disabled={empty}
      onPress={onPress}>
      <Chamfer
        style={styles.chip}
        cut={8}
        fill={theme.background}
        stroke={accepted ? theme.success : theme.border}
        strokeWidth={accepted ? 2 : 1}>
        <ThemedText style={{ color: accepted ? theme.success : theme.danger, fontWeight: 800 }}>
          {accepted ? '✓' : '✗'}
        </ThemedText>
        <ThemedText style={{ fontWeight: 600 }} themeColor={empty ? 'textSecondary' : 'text'}>
          {empty ? t.common.empty : text}
        </ThemedText>
      </Chamfer>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  team: { gap: Spacing.two, paddingVertical: Spacing.two },
  teamHeader: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two },
  entries: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.two,
  },
});
