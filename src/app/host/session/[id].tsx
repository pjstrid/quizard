import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';

import { Countdown, isTimerWaiting, useSecondsLeft } from '@/components/countdown';
import { DisplayPairing } from '@/components/display-pairing';
import { GradingPanel } from '@/components/grading-panel';
import { JoinQr } from '@/components/join-qr';
import { QuestionBody } from '@/components/question-body';
import { Scoreboard } from '@/components/scoreboard';
import { TeamList } from '@/components/team-list';
import { TeamStatus } from '@/components/team-status';
import { HostTug, TugSummary, useTugDuels } from '@/components/tug-of-war';
import { WinnerBanner } from '@/components/winner-banner';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, ErrorText, Loading, Screen } from '@/components/ui';
import { useAnswers, useCurrentQuestion, useScoreboard } from '@/hooks/use-game';
import { useSessionLive } from '@/hooks/use-session-live';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { isManualType } from '@/lib/question-types';
import { friendlyError, supabase } from '@/lib/supabase';
import type { GameSession, Team } from '@/lib/types';

type HostRpc = 'start_quiz' | 'start_timer' | 'close_answers' | 'reveal_question' | 'next_question' | 'finish_quiz';

/**
 * The quizmaster's game view (the "remote control"): lobby → questions →
 * grading → reveal → final scoreboard. The public view for the TV is /tv/[id].
 */
export default function HostSessionScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useT();
  const { session, teams, loading, error: loadError } = useSessionLive(id);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<HostRpc | null>(null);
  const hasTug = useHasTug(session?.quiz_id);
  // A tug of war pairs teams up, so the quiz needs 2, 4 or 6 teams (#20).
  const tugBlocked = hasTug && ![2, 4, 6].includes(teams.length);

  async function run(fn: HostRpc) {
    setError(null);
    setBusy(fn);
    const { error } = await supabase.rpc(fn, { p_session_id: id });
    setBusy(null);
    if (error) setError(friendlyError(error));
  }

  async function cancelSession() {
    await supabase.from('game_sessions').delete().eq('id', id);
    router.back();
  }

  if (loading) return <Loading />;
  if (!session) {
    return (
      <Screen centered>
        <ThemedText type="subtitle">{t.host.sessionGone}</ThemedText>
        <ErrorText>{loadError}</ErrorText>
        <Button title={t.common.back} onPress={() => router.back()} />
      </Screen>
    );
  }

  return (
    <Screen>
      {session.status === 'lobby' && (
        <>
          <JoinCode code={session.join_code} />
          <TeamList teams={teams} large />
          <DisplayPairing sessionId={session.id} />
          <ErrorText>{error}</ErrorText>
          {tugBlocked && teams.length > 0 && (
            <ThemedText themeColor="textSecondary" style={styles.center}>
              {t.tug.teamCount(teams.length)}
            </ThemedText>
          )}
          {teams.length === 0 && (
            <ThemedText themeColor="textSecondary" style={styles.center}>
              {t.host.startHint}
            </ThemedText>
          )}
          <Button
            title={t.host.start}
            onPress={() => run('start_quiz')}
            loading={busy === 'start_quiz'}
            disabled={teams.length === 0 || tugBlocked}
          />
          <Button title={t.common.cancel} variant="danger" onPress={cancelSession} />
        </>
      )}

      {session.status === 'playing' && (
        <PlayingView session={session} teams={teams} error={error} busy={busy} run={run} />
      )}

      {session.status === 'finished' && <FinishedView session={session} />}
    </Screen>
  );
}

/** Whether the quiz has a tug of war question. */
function useHasTug(quizId: string | undefined) {
  const [hasTug, setHasTug] = useState(false);
  useEffect(() => {
    if (!quizId) return;
    supabase
      .from('questions')
      .select('id')
      .eq('quiz_id', quizId)
      .eq('type', 'tug_of_war')
      .limit(1)
      .then(({ data }) => setHasTug((data ?? []).length > 0));
  }, [quizId]);
  return hasTug;
}

function JoinCode({ code }: { code: string }) {
  const theme = useTheme();
  const t = useT();
  return (
    <Card>
      <ThemedText type="label" style={styles.center}>
        {t.host.joinWithCode}
      </ThemedText>
      <ThemedText display style={[styles.code, { color: theme.primary }]} selectable>
        {code}
      </ThemedText>
      <JoinQr code={code} size={150} />
    </Card>
  );
}

type PlayingProps = {
  session: GameSession;
  teams: Team[];
  error: string | null;
  busy: HostRpc | null;
  run: (fn: HostRpc) => void;
};

function PlayingView({ session, teams, error, busy, run }: PlayingProps) {
  const t = useT();
  const { question, answerKey } = useCurrentQuestion(session);
  const answers = useAnswers(session.id, question?.id);
  // scores_version changes when the host corrects a grading, so totals refetch.
  const scores = useScoreboard(
    session.id,
    `${session.current_position}-${session.phase}-${teams.length}-${session.scores_version}`,
  );
  const secondsLeft = useSecondsLeft(session.phase === 'question' ? session.phase_started_at : null, question?.time_limit_s ?? null);

  const revealed = session.phase === 'reveal';
  const waiting = isTimerWaiting(session, question);
  const manual = question ? isManualType(question.type) : false;
  const grading = manual && (session.phase === 'locked' || revealed);
  const isLast = session.question_index === session.question_count;
  const lockedCount = answers.filter((a) => a.locked_at).length;
  // The key stays hidden by default in case this phone is mirrored to a TV.
  const [peek, setPeek] = useState(false);

  if (!question) return <Loading />;

  if (question.type === 'tug_of_war') {
    return (
      <>
        <DisplayPairing sessionId={session.id} compact />
        <ThemedText type="label">
          {t.common.questionOf(session.question_index, session.question_count)} · {t.types.tug_of_war}
        </ThemedText>
        <ThemedText style={styles.prompt}>{question.prompt}</ThemedText>
        {revealed ? (
          <>
            <TugResults sessionId={session.id} questionId={question.id} teams={teams} />
            <Scoreboard rows={scores} />
            <ErrorText>{error}</ErrorText>
            <Button
              title={isLast ? t.host.showFinal : t.host.next}
              onPress={() => run('next_question')}
              loading={busy === 'next_question'}
            />
          </>
        ) : (
          <HostTug session={session} question={question} answerKey={answerKey} teams={teams} />
        )}
        <Button title={t.host.finish} variant="danger" onPress={() => run('finish_quiz')} loading={busy === 'finish_quiz'} />
      </>
    );
  }

  return (
    <>
      <DisplayPairing sessionId={session.id} compact />
      <ThemedText type="label">
        {t.common.questionOf(session.question_index, session.question_count)}
      </ThemedText>
      <ThemedText style={styles.prompt}>{question.prompt}</ThemedText>
      {/* The quizmaster reads the full question; this is what teams and the big screen see. */}
      {question.short_prompt && <ThemedText themeColor="textSecondary">{t.editor.shortPrompt(question.short_prompt)}</ThemedText>}
      {session.phase === 'question' && <Countdown secondsLeft={secondsLeft} waiting={waiting} />}

      <QuestionBody
        large
        question={question}
        answerKey={revealed || peek ? answerKey : null}
        answers={revealed ? answers : undefined}
        teams={teams}
      />
      {!revealed && (
        <Button
          title={peek ? t.host.hideKey : t.host.peekKey}
          variant="secondary"
          onPress={() => setPeek((p) => !p)}
        />
      )}

      {grading ? (
        <GradingPanel
          question={question}
          answerKey={answerKey}
          teams={teams}
          answers={answers}
          showKey={!revealed} // after reveal the key is already shown above
        />
      ) : (
        <Card>
          <ThemedText type="label">
            {revealed ? t.common.results : t.host.lockedAnswers(lockedCount, teams.length)}
          </ThemedText>
          {teams.map((team) => (
            <TeamStatus
              key={team.id}
              team={team}
              answer={answers.find((a) => a.team_id === team.id)}
              revealed={revealed}
              timeUp={secondsLeft === 0}
              question={question}
            />
          ))}
        </Card>
      )}

      {revealed && <Scoreboard rows={scores} />}

      <ErrorText>{error}</ErrorText>
      {revealed ? (
        <Button
          title={isLast ? t.host.showFinal : t.host.next}
          onPress={() => run('next_question')}
          loading={busy === 'next_question'}
        />
      ) : waiting ? (
        <Button title={t.host.startTimer} onPress={() => run('start_timer')} loading={busy === 'start_timer'} />
      ) : manual && session.phase === 'question' ? (
        <Button title={t.host.closeAndGrade} onPress={() => run('close_answers')} loading={busy === 'close_answers'} />
      ) : (
        <Button title={t.host.reveal} onPress={() => run('reveal_question')} loading={busy === 'reveal_question'} />
      )}
      <Button title={t.host.finish} variant="danger" onPress={() => run('finish_quiz')} loading={busy === 'finish_quiz'} />
    </>
  );
}

function TugResults({ sessionId, questionId, teams }: { sessionId: string; questionId: string; teams: Team[] }) {
  return <TugSummary duels={useTugDuels(sessionId, questionId)} teams={teams} />;
}

function FinishedView({ session }: { session: GameSession }) {
  const t = useT();
  const scores = useScoreboard(session.id, session.status);
  // Nobody wins with zero points.
  const winners = scores.filter((s) => s.score > 0 && s.score === scores[0].score);

  return (
    <>
      <ThemedText type="subtitle" style={styles.center}>
        {t.common.quizOver}
      </ThemedText>
      {winners.length > 0 && <WinnerBanner names={winners.map((w) => w.name)} />}
      <Scoreboard rows={scores} title={t.common.finalResult} />
      <Button title={t.host.backToQuizzes} onPress={() => router.dismissTo('/host')} />
    </>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: 'center' },
  // Six characters must fit on one line on a 320 px wide phone.
  code: { fontSize: 48, lineHeight: 58, fontWeight: 900, letterSpacing: 6, textAlign: 'center' },
  prompt: { fontSize: 28, lineHeight: 36, fontWeight: 700 },
});
