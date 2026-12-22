import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { QuestionBody } from '@/components/question-body';
import { QuestionForm } from '@/components/question-form';
import { QuestionImage } from '@/components/question-image';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, ConfirmButton, ErrorText, Screen, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useT } from '@/i18n';
import { IMAGE_BUCKET, removeQuestionImage } from '@/lib/question-image';
import { startSession } from '@/lib/start-session';
import { friendlyError, supabase } from '@/lib/supabase';
import type { GameSession, Question, Quiz } from '@/lib/types';

type QuestionWithKey = Question & { question_keys: { answer: Record<string, unknown> } | null };

/** Quiz editor: rename, add, edit, reorder and delete questions, delete the quiz. */
export default function QuizScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useT();
  const [quiz, setQuiz] = useState<Quiz | null>(null);
  const [title, setTitle] = useState('');
  const [questions, setQuestions] = useState<QuestionWithKey[]>([]);
  // Running games with this quiz – the database refuses edits while one is going.
  const [running, setRunning] = useState<Pick<GameSession, 'id' | 'join_code'>[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    let active = true;
    Promise.all([
      supabase.from('quizzes').select('*').eq('id', id).single(),
      // Embedded select: Supabase joins question_keys through the foreign key.
      supabase.from('questions').select('*, question_keys(answer)').eq('quiz_id', id).order('position'),
      supabase.from('game_sessions').select('id, join_code').eq('quiz_id', id).eq('status', 'playing'),
    ]).then(([quizRes, questionsRes, runningRes]) => {
      if (!active) return;
      if (quizRes.error || questionsRes.error) return setError(friendlyError(quizRes.error ?? questionsRes.error));
      setQuiz(quizRes.data as Quiz);
      setTitle((quizRes.data as Quiz).title);
      setQuestions(questionsRes.data as QuestionWithKey[]);
      setRunning((runningRes.data ?? []) as Pick<GameSession, 'id' | 'join_code'>[]);
    });
    return () => {
      active = false;
    };
  }, [id, version]);

  /** Runs a change, shows any error and reloads the list. */
  async function act(key: string, run: () => PromiseLike<{ error: { message: string } | null }>) {
    setError(null);
    setBusy(key);
    const { error } = await run();
    setBusy(null);
    if (error) setError(friendlyError(error));
    reload();
  }

  const titleChanged = quiz !== null && title.trim() !== quiz.title && title.trim().length > 0;
  const inPlay = running.length > 0;

  async function finishRunning() {
    setError(null);
    setBusy('finish');
    for (const game of running) {
      const { error } = await supabase.rpc('finish_quiz', { p_session_id: game.id });
      if (error) setError(friendlyError(error));
    }
    setBusy(null);
    reload();
  }

  async function start() {
    setBusy('start');
    setError(await startSession(id));
    setBusy(null);
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: quiz?.title ?? t.nav.quiz }} />

      <Card>
        <TextField label={t.editor.quizName} value={title} onChangeText={setTitle} maxLength={120} />
        {titleChanged && (
          <Button
            title={t.editor.saveName}
            loading={busy === 'title'}
            onPress={() => act('title', () => supabase.from('quizzes').update({ title: title.trim() }).eq('id', id))}
          />
        )}
      </Card>

      <Button
        title={t.editor.startGame(questions.length)}
        onPress={start}
        loading={busy === 'start'}
        disabled={questions.length === 0}
      />
      <ErrorText>{error}</ErrorText>

      {inPlay && (
        <Card>
          <ThemedText type="smallBold">{t.editor.gameRunning}</ThemedText>
          <ThemedText themeColor="textSecondary">
            {t.editor.lockedWhileRunning(running.map((g) => g.join_code).join(', '))}
          </ThemedText>
          <Button
            title={t.editor.goToGame}
            variant="secondary"
            onPress={() => router.push({ pathname: '/host/session/[id]', params: { id: running[0].id } })}
          />
          <ConfirmButton title={t.editor.finishGame} onConfirm={finishRunning} loading={busy === 'finish'} />
        </Card>
      )}

      {questions.map((q, i) =>
        editingId === q.id ? (
          <QuestionForm
            key={q.id}
            quizId={id}
            question={q}
            answerKey={q.question_keys?.answer}
            onSaved={() => {
              setEditingId(null);
              reload();
            }}
            onCancel={() => setEditingId(null)}
          />
        ) : (
          <Card key={q.id}>
            <ThemedText type="label">
              {t.editor.questionHeader(i + 1)} · {t.types[q.type]}
              {/* A tug of war scores by rope position and a unique answer by tier instead. */}
              {q.type === 'tug_of_war' || q.type === 'unique_answer' ? '' : ` · ${t.common.points(q.points)}`}
              {q.time_limit_s ? ` · ${t.common.seconds(q.time_limit_s)}` : ''}
              {q.time_limit_s && q.manual_timer ? ` · ${t.editor.manualTimer}` : ''}
            </ThemedText>
            <ThemedText style={styles.prompt}>{q.prompt}</ThemedText>
            {q.short_prompt && <ThemedText themeColor="textSecondary">{t.editor.shortPrompt(q.short_prompt)}</ThemedText>}
            <QuestionImage path={q.image_path} height={140} />
            <QuestionBody question={q} answerKey={q.question_keys?.answer} />
            <View style={styles.toolbar}>
              <Button
                title="↑"
                accessibilityLabel={t.editor.moveUp}
                variant="secondary"
                disabled={i === 0 || busy !== null || inPlay}
                onPress={() => act(`move-${q.id}`, () => supabase.rpc('move_question', { p_question_id: q.id, p_offset: -1 }))}
              />
              <Button
                title="↓"
                accessibilityLabel={t.editor.moveDown}
                variant="secondary"
                disabled={i === questions.length - 1 || busy !== null || inPlay}
                onPress={() => act(`move-${q.id}`, () => supabase.rpc('move_question', { p_question_id: q.id, p_offset: 1 }))}
              />
              <View style={{ flex: 1 }} />
              <Button title={t.editor.edit} variant="secondary" disabled={inPlay} onPress={() => setEditingId(q.id)} />
              <ConfirmButton
                title={t.common.delete}
                disabled={inPlay}
                loading={busy === `delete-${q.id}`}
                onConfirm={() =>
                  act(`delete-${q.id}`, async () => {
                    const result = await supabase.rpc('delete_question', { p_question_id: q.id });
                    if (!result.error) await removeQuestionImage(q.image_path);
                    return result;
                  })
                }
              />
            </View>
          </Card>
        ),
      )}

      {editingId === null && !inPlay && <QuestionForm quizId={id} onSaved={reload} />}

      <ConfirmButton
        title={t.editor.deleteQuiz}
        confirmTitle={t.editor.deleteQuizConfirm}
        onConfirm={async () => {
          // Images first: the storage policies check quiz ownership, which is gone after the delete.
          const images = questions.map((q) => q.image_path).filter((p): p is string => !!p);
          if (images.length) await supabase.storage.from(IMAGE_BUCKET).remove(images);
          const { error } = await supabase.from('quizzes').delete().eq('id', id);
          if (error) return setError(friendlyError(error));
          router.back();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  prompt: { fontSize: 18, lineHeight: 24, fontWeight: 700 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two, marginTop: Spacing.one },
});
