import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { Chamfer } from '@/components/chamfer';
import { TeamMarker } from '@/components/team-marker';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, ErrorText } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type Strings } from '@/i18n';
import type { TugKey } from '@/lib/question-types';
import { friendlyError, supabase } from '@/lib/supabase';
import type { GameSession, Question, Team, TugDuel } from '@/lib/types';

/**
 * Tug of war (#20): two teams buzz to answer out loud, the quizmaster judges,
 * and every answer moves the rope one step. Three steps win the duel.
 * The live state lives in the `tug_duels` table; see the migration for the rules.
 */

/** The duels of a tug of war question, live. Host, teams and the big screen may all read them. */
export function useTugDuels(sessionId: string, questionId: string) {
  const [duels, setDuels] = useState<TugDuel[]>([]);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const { data } = await supabase
        .from('tug_duels')
        .select('*')
        .eq('session_id', sessionId)
        .eq('question_id', questionId)
        .order('duel_no');
      if (active && data) setDuels(data as TugDuel[]);
    };

    load();
    const channel = supabase
      .channel(`tug:${sessionId}:${questionId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tug_duels', filter: `session_id=eq.${sessionId}` }, load)
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') load();
      });

    return () => {
      active = false;
      supabase.removeChannel(channel);
    };
  }, [sessionId, questionId]);

  return duels.filter((d) => d.question_id === questionId);
}

/**
 * Seconds until the buzzers open, or null when no question is being read.
 * Never more than 3 s from when this device saw the question, so a phone
 * whose clock runs behind doesn't keep its button locked too long.
 */
function useBuzzCountdown(duel: TugDuel | undefined) {
  const opensAt = duel?.step === 'reading' ? duel.buzz_opens_at : null;
  const [state, setState] = useState<{ opensAt: string; left: number } | null>(null);

  useEffect(() => {
    if (!opensAt) return;
    const endsAt = Math.min(new Date(opensAt).getTime(), Date.now() + 3000);
    const tick = () => setState({ opensAt, left: Math.max(0, Math.ceil((endsAt - Date.now()) / 1000)) });
    const timer = setInterval(tick, 200);
    return () => clearInterval(timer);
  }, [opensAt]);

  if (!opensAt) return null;
  // Until the first tick for this question, treat the buzzers as locked.
  return state?.opensAt === opensAt ? state.left : 3;
}

const teamName = (teams: Team[], id: string | null) => teams.find((t) => t.id === id)?.name ?? '?';

/** "Right! The rope pulls toward …" after the host's verdict. */
function resultLine(t: Strings, duel: TugDuel, teams: Team[]) {
  if (duel.step !== 'judged') return null;
  if (duel.result === 'skipped') return t.tug.resultSkipped;
  const other = duel.buzzed_team === duel.team_a ? duel.team_b : duel.team_a;
  return duel.result === 'correct'
    ? t.tug.resultCorrect(teamName(teams, duel.buzzed_team))
    : t.tug.resultWrong(teamName(teams, other));
}

function outcomeLine(t: Strings, duel: TugDuel, teams: Team[]) {
  if (!duel.finished) return null;
  return duel.winner ? t.tug.duelWinner(teamName(teams, duel.winner), Math.abs(duel.rope)) : t.tug.duelDraw;
}

// ---------------------------------------------------------------------------
// The bar
// ---------------------------------------------------------------------------

/**
 * The rope as an angular bar: three segments on each side of the center.
 * Segments fill in the leading team's color; the outer segment is the goal.
 * Each segment shows the points a team has when the rope reaches it (1–3).
 */
export function TugBar({ duel, teams, large }: { duel: TugDuel; teams: Team[]; large?: boolean }) {
  const theme = useTheme();
  const t = useT();
  const teamA = teams.find((t) => t.id === duel.team_a);
  const teamB = teams.find((t) => t.id === duel.team_b);
  const height = large ? 64 : 36;
  const cut = large ? 16 : 9;

  function segment(side: 'a' | 'b', step: number) {
    const filled = side === 'a' ? -duel.rope >= step : duel.rope >= step;
    const color = (side === 'a' ? teamA?.color : teamB?.color) ?? theme.textSecondary;
    const corners = side === 'a' ? 'tr-bl' : 'tl-br';
    const goal = step === 3;
    return (
      <Chamfer
        key={`${side}${step}`}
        style={{ flex: 1, height }}
        corners={corners}
        cut={cut}
        fill={theme.backgroundElement}
        stroke={goal ? theme.text : theme.border}
        strokeWidth={goal ? 2 : 1}>
        {filled && (
          <Animated.View entering={ZoomIn.springify().damping(12)} style={StyleSheet.absoluteFill}>
            <Chamfer style={{ flex: 1 }} corners={corners} cut={cut} fill={color} />
          </Animated.View>
        )}
        {/* Points at the outer end of the block, so everyone sees what the position is worth. */}
        <View style={[styles.segmentLabel, { alignItems: side === 'a' ? 'flex-start' : 'flex-end', paddingHorizontal: cut + 2 }]}>
          <ThemedText
            display
            style={{
              fontSize: large ? 16 : 10,
              lineHeight: large ? 20 : 13,
              fontWeight: 800,
              color: filled ? theme.onPrimary : theme.textSecondary,
            }}>
            {t.common.points(step)}
          </ThemedText>
        </View>
      </Chamfer>
    );
  }

  return (
    <View style={{ gap: Spacing.two }} accessibilityLabel={`${teamA?.name ?? ''} ${duel.rope} ${teamB?.name ?? ''}`}>
      <View style={styles.names}>
        <TeamName team={teamA} large={large} leading={duel.rope < 0} />
        <TeamName team={teamB} large={large} leading={duel.rope > 0} right />
      </View>
      <View style={[styles.bar, { gap: large ? Spacing.two : Spacing.one }]}>
        {segment('a', 3)}
        {segment('a', 2)}
        {segment('a', 1)}
        <View style={[styles.center, { height: height + (large ? 24 : 12), backgroundColor: theme.primary }]} />
        {segment('b', 1)}
        {segment('b', 2)}
        {segment('b', 3)}
      </View>
    </View>
  );
}

function TeamName({ team, large, leading, right }: { team?: Team; large?: boolean; leading: boolean; right?: boolean }) {
  const theme = useTheme();
  const size = large ? 28 : 16;
  return (
    <View style={[styles.teamName, right && { flexDirection: 'row-reverse' }]}>
      <TeamMarker color={team?.color ?? theme.textSecondary} size={large ? 22 : 14} />
      <ThemedText
        display
        numberOfLines={1}
        style={{ fontSize: size, lineHeight: size * 1.3, fontWeight: 800, color: leading ? theme.primary : theme.text, flexShrink: 1 }}>
        {team?.name ?? '?'}
      </ThemedText>
    </View>
  );
}

function DuelHeader({ duel, duels, large }: { duel: TugDuel; duels: TugDuel[]; large?: boolean }) {
  const t = useT();
  return (
    <ThemedText type="label" style={large && { fontSize: 20, lineHeight: 26 }}>
      {t.tug.duelOf(duel.duel_no, duels.length)}
      {duel.asked > 0 ? ` · ${t.tug.questionN(duel.asked)}` : ''}
    </ThemedText>
  );
}

/** Every duel and how it ended – shown after the reveal. */
export function TugSummary({ duels, teams, large }: { duels: TugDuel[]; teams: Team[]; large?: boolean }) {
  const t = useT();
  const theme = useTheme();
  return (
    <>
      {duels.map((duel) => (
        <Card key={duel.id}>
          <ThemedText type="label">{t.tug.duelOf(duel.duel_no, duels.length)}</ThemedText>
          <TugBar duel={duel} teams={teams} large={large} />
          <ThemedText style={[styles.status, large && styles.statusLarge, { color: duel.winner ? theme.primary : theme.textSecondary }]}>
            {outcomeLine(t, duel, teams) ?? t.tug.duelDraw}
          </ThemedText>
        </Card>
      ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Quizmaster
// ---------------------------------------------------------------------------

type HostRpc = 'tug_next' | 'tug_skip' | 'tug_judge' | 'reveal_question';

export function HostTug({
  session,
  question,
  answerKey,
  teams,
}: {
  session: GameSession;
  question: Question;
  answerKey: Record<string, unknown> | null;
  teams: Team[];
}) {
  const t = useT();
  const theme = useTheme();
  const duels = useTugDuels(session.id, question.id);
  const duel = duels.find((d) => d.active);
  const secondsLeft = useBuzzCountdown(duel);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: HostRpc, correct?: boolean) {
    setError(null);
    setBusy(fn + (correct ?? ''));
    const params = fn === 'tug_judge' ? { p_session_id: session.id, p_correct: correct } : { p_session_id: session.id };
    const { error } = await supabase.rpc(fn, params);
    setBusy(null);
    if (error) setError(friendlyError(error));
  }

  if (!duel) {
    const pairs = Math.min(Math.floor(teams.length / 2), 3);
    return (
      <Card highlight>
        <ThemedText style={styles.status}>{t.tug.intro(pairs)}</ThemedText>
        <ThemedText themeColor="textSecondary">{t.tug.rules}</ThemedText>
        <ErrorText>{error}</ErrorText>
        <Button title={pairs === 1 ? t.tug.start : t.tug.draw} onPress={() => run('tug_next')} loading={busy === 'tug_next'} />
      </Card>
    );
  }

  // The host needs the answer while the question is open; it comes from the pool in the key.
  const used = duels.reduce((sum, d) => sum + d.asked, 0);
  const asking = duel.step === 'reading' || duel.step === 'buzzed';
  const answer = asking ? (answerKey as TugKey | null)?.questions[used - 1]?.answer : duel.answer;
  const isLastDuel = duel.duel_no === duels.length;

  return (
    <>
      <Card>
        <DuelHeader duel={duel} duels={duels} />
        <TugBar duel={duel} teams={teams} />
      </Card>

      {duel.prompt && duel.step !== 'ready' && (
        <Card>
          <ThemedText style={styles.prompt}>{duel.prompt}</ThemedText>
          {answer && (
            <ThemedText style={[styles.status, { color: theme.success }]}>
              {t.common.correctAnswer}: {answer}
            </ThemedText>
          )}
        </Card>
      )}

      {duel.step === 'reading' && (
        <ThemedText themeColor="textSecondary" style={styles.centerText}>
          {secondsLeft ? t.tug.buzzOpensIn(secondsLeft) : t.tug.waitingForBuzz}
        </ThemedText>
      )}
      {duel.step === 'buzzed' && (
        <ThemedText display style={[styles.status, styles.centerText, { color: theme.primary }]}>
          {t.tug.buzzedFirst(teamName(teams, duel.buzzed_team))}
        </ThemedText>
      )}
      {duel.step === 'judged' && (
        <ThemedText style={[styles.status, styles.centerText]}>{resultLine(t, duel, teams)}</ThemedText>
      )}
      {duel.finished && (
        <ThemedText display style={[styles.status, styles.centerText, { color: theme.primary }]}>
          {outcomeLine(t, duel, teams)}
        </ThemedText>
      )}

      <ErrorText>{error}</ErrorText>
      {duel.step === 'ready' && (
        <Button title={t.tug.firstQuestion} onPress={() => run('tug_next')} loading={busy === 'tug_next'} />
      )}
      {duel.step === 'reading' && (
        <Button title={t.tug.skip} variant="secondary" onPress={() => run('tug_skip')} loading={busy === 'tug_skip'} />
      )}
      {duel.step === 'buzzed' && (
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Button title={t.tug.correct} onPress={() => run('tug_judge', true)} loading={busy === 'tug_judgetrue'} />
          </View>
          <View style={{ flex: 1 }}>
            <Button title={t.tug.wrong} variant="danger" onPress={() => run('tug_judge', false)} loading={busy === 'tug_judgefalse'} />
          </View>
        </View>
      )}
      {duel.step === 'judged' &&
        (duel.finished && isLastDuel ? (
          <Button title={t.tug.showResult} onPress={() => run('reveal_question')} loading={busy === 'reveal_question'} />
        ) : (
          <Button
            title={duel.finished ? t.tug.nextDuel : t.tug.nextQuestion}
            onPress={() => run('tug_next')}
            loading={busy === 'tug_next'}
          />
        ))}
    </>
  );
}

// ---------------------------------------------------------------------------
// Team phone
// ---------------------------------------------------------------------------

export function TeamTug({ session, question, team, teams }: { session: GameSession; question: Question; team: Team; teams: Team[] }) {
  const t = useT();
  const theme = useTheme();
  const duels = useTugDuels(session.id, question.id);
  const duel = duels.find((d) => d.active);
  const myDuel = duels.find((d) => d.team_a === team.id || d.team_b === team.id);
  const secondsLeft = useBuzzCountdown(duel);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (session.phase === 'reveal') {
    const text = !myDuel
      ? t.tug.sittingOut
      : myDuel.winner === team.id
        ? t.tug.wonDuel(Math.abs(myDuel.rope))
        : myDuel.winner
          ? t.tug.lostDuel
          : t.tug.drawnDuel;
    return (
      <>
        <ThemedText display style={[styles.result, { color: myDuel?.winner === team.id ? theme.success : theme.textSecondary }]}>
          {text}
        </ThemedText>
        <TugSummary duels={duels} teams={teams} />
      </>
    );
  }

  if (!duel) return <ThemedText themeColor="textSecondary">{t.tug.waitingForDraw}</ThemedText>;

  const playing = duel.id === myDuel?.id;

  async function buzz() {
    setError(null);
    setBusy(true);
    const { error } = await supabase.rpc('tug_buzz', { p_session_id: session.id });
    setBusy(false);
    // Losing the race is shown by the live state, not as an error.
    if (error && !error.message.includes('buzz_closed')) setError(friendlyError(error));
  }

  return (
    <>
      <Card>
        <DuelHeader duel={duel} duels={duels} />
        <TugBar duel={duel} teams={teams} />
      </Card>
      {!playing && (
        <ThemedText themeColor="textSecondary">{myDuel ? t.tug.watching : t.tug.sittingOut}</ThemedText>
      )}

      {duel.prompt && duel.step !== 'ready' && <ThemedText style={styles.prompt}>{duel.prompt}</ThemedText>}
      {duel.step === 'ready' && <ThemedText themeColor="textSecondary">{t.tug.waitingForQuestion}</ThemedText>}

      {playing && duel.step === 'reading' && (
        <BuzzButton
          color={team.color}
          label={secondsLeft ? t.tug.buzzOpensIn(secondsLeft) : t.tug.buzz}
          disabled={!!secondsLeft || busy}
          onPress={buzz}
        />
      )}
      {duel.step === 'buzzed' && (
        <ThemedText display style={[styles.result, { color: duel.buzzed_team === team.id ? theme.primary : theme.textSecondary }]}>
          {duel.buzzed_team === team.id ? t.tug.youBuzzed : t.tug.buzzedFirst(teamName(teams, duel.buzzed_team))}
        </ThemedText>
      )}
      {duel.step === 'judged' && (
        <>
          <ThemedText style={[styles.status, styles.centerText]}>{resultLine(t, duel, teams)}</ThemedText>
          {duel.answer && (
            <ThemedText style={[styles.status, styles.centerText, { color: theme.success }]}>
              {t.common.correctAnswer}: {duel.answer}
            </ThemedText>
          )}
          {duel.finished && (
            <ThemedText display style={[styles.result, { color: theme.primary }]}>
              {outcomeLine(t, duel, teams)}
            </ThemedText>
          )}
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </>
  );
}

function BuzzButton({ color, label, disabled, onPress }: { color: string; label: string; disabled: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}>
      {({ pressed }) => (
        <Chamfer
          style={[styles.buzz, pressed && { transform: [{ scale: 0.97 }] }]}
          corners="all"
          cut={24}
          fill={disabled ? theme.backgroundElement : color}
          stroke={disabled ? theme.border : theme.text}
          strokeWidth={2}>
          <ThemedText display style={[styles.buzzText, { color: disabled ? theme.textSecondary : theme.onPrimary }]}>
            {label}
          </ThemedText>
        </Chamfer>
      )}
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Big screen
// ---------------------------------------------------------------------------

export function TvTug({ session, question, teams }: { session: GameSession; question: Question; teams: Team[] }) {
  const t = useT();
  const theme = useTheme();
  const duels = useTugDuels(session.id, question.id);
  const duel = duels.find((d) => d.active);
  const secondsLeft = useBuzzCountdown(duel);

  if (session.phase === 'reveal') return <TugSummary duels={duels} teams={teams} large />;

  if (!duel) {
    return (
      <Card highlight>
        <ThemedText style={[styles.tvLead, { color: theme.primary }]}>{t.tug.intro(Math.min(Math.floor(teams.length / 2), 3))}</ThemedText>
        <ThemedText style={styles.tvLead}>{t.tug.rules}</ThemedText>
      </Card>
    );
  }

  return (
    <View style={{ gap: Spacing.four }}>
      <DuelHeader duel={duel} duels={duels} large />
      <TugBar duel={duel} teams={teams} large />
      {duel.prompt && duel.step !== 'ready' && (
        <Animated.View key={duel.prompt + duel.asked} entering={ZoomIn.springify().damping(16)}>
          <ThemedText style={styles.tvPrompt}>{duel.prompt}</ThemedText>
        </Animated.View>
      )}
      {duel.step === 'ready' && <ThemedText style={styles.tvLead}>{t.tug.versus(teamName(teams, duel.team_a), teamName(teams, duel.team_b))}</ThemedText>}
      {duel.step === 'reading' && (
        <ThemedText style={[styles.tvLead, { color: theme.textSecondary }]}>
          {secondsLeft ? t.tug.buzzOpensIn(secondsLeft) : t.tug.waitingForBuzz}
        </ThemedText>
      )}
      {duel.step === 'buzzed' && (
        <ThemedText display style={[styles.tvLead, { color: theme.primary }]}>
          {t.tug.buzzedFirst(teamName(teams, duel.buzzed_team))}
        </ThemedText>
      )}
      {duel.step === 'judged' && (
        <>
          <ThemedText style={styles.tvLead}>{resultLine(t, duel, teams)}</ThemedText>
          {duel.answer && (
            <ThemedText style={[styles.tvLead, { color: theme.success }]}>
              {t.common.correctAnswer}: {duel.answer}
            </ThemedText>
          )}
        </>
      )}
      {duel.finished && (
        <ThemedText display style={[styles.tvOutcome, { color: theme.primary }]}>
          {outcomeLine(t, duel, teams)}
        </ThemedText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  names: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.three },
  teamName: { flexDirection: 'row', alignItems: 'center', gap: Spacing.two, flexShrink: 1 },
  bar: { flexDirection: 'row', alignItems: 'center' },
  center: { width: 6 },
  segmentLabel: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, justifyContent: 'center' },
  row: { flexDirection: 'row', gap: Spacing.two },
  centerText: { textAlign: 'center' },
  prompt: { fontSize: 22, lineHeight: 30, fontWeight: 700 },
  status: { fontSize: 18, lineHeight: 26, fontWeight: 700 },
  statusLarge: { fontSize: 26, lineHeight: 34 },
  result: { fontSize: 24, lineHeight: 32, fontWeight: 800, textAlign: 'center' },
  buzz: { height: 180, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.three },
  buzzText: { fontSize: 36, lineHeight: 44, fontWeight: 900, textAlign: 'center' },
  tvPrompt: { fontSize: 48, lineHeight: 60, fontWeight: 800, textAlign: 'center' },
  tvLead: { fontSize: 30, lineHeight: 40, fontWeight: 700, textAlign: 'center' },
  tvOutcome: { fontSize: 44, lineHeight: 56, fontWeight: 900, textAlign: 'center' },
});
