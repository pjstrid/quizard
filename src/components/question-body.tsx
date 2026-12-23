import { View } from 'react-native';

import { ChoiceList } from '@/components/choice-list';
import { ThemedText } from '@/components/themed-text';
import { Card } from '@/components/ui';
import { UniqueKeyView } from '@/components/unique-answer';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import {
  correctIndexes,
  describeAnswer,
  describeKey,
  isChoiceType,
  isManualType,
  manualEntries,
  pickedIndexes,
  typeHint,
  type ChoiceConfig,
  type ManualKey,
  type TugKey,
  type UniquePayload,
} from '@/lib/question-types';
import type { Answer, Question, Team } from '@/lib/types';

type Props = {
  question: Question;
  /** Pass to show the correct answer (after reveal, or for the quiz author). */
  answerKey?: unknown;
  /** A team's answer to show (their own phone). */
  payload?: unknown;
  large?: boolean;
  /** Hide the type hint (e.g. in the quiz editor list). */
  hideHint?: boolean;
  /** Manual types: accepted/rejected per entry (a tier for unique_answer), shown after reveal. */
  grading?: (boolean | number)[] | null;
  /** Unique answer after the reveal: shows which teams gave which answer in the key. */
  answers?: Answer[];
  teams?: Team[];
  /** Choice types: hide the options and show only the right one after the reveal. */
  onlyCorrectOptions?: boolean;
};

/** Read-only view of a question: options or numeric answers, with the correct answer when given. */
export function QuestionBody({ question, answerKey, payload, large, hideHint, grading, answers, teams, onlyCorrectOptions }: Props) {
  const theme = useTheme();
  const t = useT();
  const hint = hideHint ? null : typeHint(t, question);

  // Tug of war: in the editor the quizmaster sees the pool; in a game the duel view takes over.
  if (question.type === 'tug_of_war') {
    const pool = (answerKey as TugKey | null | undefined)?.questions ?? [];
    if (pool.length === 0) return null;
    return (
      <Card>
        <ThemedText type="label">{t.tug.poolCount(pool.length)}</ThemedText>
        {pool.map((q, i) => (
          <ThemedText key={i} style={{ fontSize: 15, lineHeight: 21 }}>
            {i + 1}. {q.prompt} <ThemedText style={{ fontSize: 15, lineHeight: 21, color: theme.success, fontWeight: 700 }}>→ {q.answer}</ThemedText>
          </ThemedText>
        ))}
      </Card>
    );
  }

  if (question.type === 'unique_answer') {
    const tier = typeof grading?.[0] === 'number' ? grading[0] : null;
    return (
      <View style={{ gap: 8 }}>
        {hint && <ThemedText themeColor="textSecondary">{hint}</ThemedText>}
        {payload != null && (
          <Card>
            <ThemedText type="label">{t.common.yourAnswer}</ThemedText>
            <ThemedText
              style={{
                fontSize: large ? 22 : 18,
                fontWeight: 700,
                color: tier === null ? theme.text : tier > 0 ? theme.success : theme.danger,
              }}>
              {tier === null ? '' : tier > 0 ? '✓ ' : '✗ '}
              {(payload as UniquePayload).answer}
            </ThemedText>
          </Card>
        )}
        {answerKey != null && <UniqueKeyView answerKey={answerKey} answers={answers} teams={teams} large={large} />}
      </View>
    );
  }

  if (isManualType(question.type)) {
    const entries = manualEntries(question, payload);
    const keyAnswers = (answerKey as ManualKey | null | undefined)?.answers ?? [];
    return (
      <View style={{ gap: 8 }}>
        {hint && <ThemedText themeColor="textSecondary">{hint}</ThemedText>}
        {payload != null && (
          <Card>
            <ThemedText type="label">
              {t.common.yourAnswer}
            </ThemedText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {entries.map((text, i) => {
                const mark = grading ? (grading[i] ? '✓' : '✗') : null;
                const color = grading ? (grading[i] ? theme.success : theme.danger) : theme.text;
                return (
                  <ThemedText key={i} style={{ fontSize: large ? 20 : 16, fontWeight: 600, color }}>
                    {mark ? `${mark} ` : ''}
                    {text.trim() || t.common.empty}
                  </ThemedText>
                );
              })}
            </View>
          </Card>
        )}
        {answerKey != null && keyAnswers.length > 0 && (
          <Card>
            <ThemedText type="label">
              {question.type === 'list_timed' ? t.common.acceptedAnswers : t.common.key}
            </ThemedText>
            <ThemedText style={{ fontSize: large ? 22 : 18, lineHeight: large ? 30 : 24, fontWeight: 700, color: theme.success }}>
              {keyAnswers.join(', ')}
            </ThemedText>
          </Card>
        )}
      </View>
    );
  }

  if (isChoiceType(question.type)) {
    return (
      <View style={{ gap: 8 }}>
        {hint && <ThemedText themeColor="textSecondary">{hint}</ThemedText>}
        <ChoiceList
          large={large}
          options={(question.config as ChoiceConfig).options}
          selected={pickedIndexes(payload)}
          correct={answerKey ? correctIndexes(answerKey) : null}
          onlyCorrect={onlyCorrectOptions}
        />
      </View>
    );
  }

  const correct = describeKey(t, question, answerKey);
  return (
    <View style={{ gap: 8 }}>
      {hint && <ThemedText themeColor="textSecondary">{hint}</ThemedText>}
      {payload != null && (
        <Card>
          <ThemedText type="label">
            {t.common.yourAnswer}
          </ThemedText>
          <ThemedText style={{ fontSize: large ? 28 : 20, lineHeight: large ? 34 : 26, fontWeight: 700 }}>
            {describeAnswer(t, question, payload)}
          </ThemedText>
        </Card>
      )}
      {correct && (
        <Card>
          <ThemedText type="label">
            {t.common.correctAnswer}
          </ThemedText>
          <ThemedText
            style={{ fontSize: large ? 36 : 22, lineHeight: large ? 44 : 28, fontWeight: 800, color: theme.success }}>
            {correct}
          </ThemedText>
        </Card>
      )}
    </View>
  );
}
