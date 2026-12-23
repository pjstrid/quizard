import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
  ZoomIn,
} from 'react-native-reanimated';
import Svg, { Polygon } from 'react-native-svg';

import { Chamfer } from '@/components/chamfer';
import { TeamMarker } from '@/components/team-marker';
import { ThemedText } from '@/components/themed-text';
import { Button, Card, ErrorText } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { POLL_MS } from '@/hooks/use-session-live';
import { useTheme } from '@/hooks/use-theme';
import { useT, type Strings } from '@/i18n';
import type { TugKey } from '@/lib/question-types';
import { friendlyError, supabase } from '@/lib/supabase';
import type { GameSession, Question, Team, TugDuel } from '@/lib/types';

/**
 * Charge duel, called tug of war in the code (#20): two teams buzz to answer out
 * loud, the quizmaster judges, and every answer moves the charge ("rope") one
 * step. Three steps win the duel.
 * The live state lives in the `tug_duels` table; see the migration for the rules.
 */

/**
 * The duels of a tug of war question, live. Host, teams and the big screen may all read them.
 * `poll` also fetches every POLL_MS (the big screen).
 */
export function useTugDuels(sessionId: string, questionId: string, poll = false) {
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
    const timer = poll ? setInterval(load, POLL_MS) : undefined;

    return () => {
      active = false;
      clearInterval(timer);
      supabase.removeChannel(channel);
    };
  }, [sessionId, questionId, poll]);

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
// The bar (#27): two batteries charged from a power plant in the middle
// ---------------------------------------------------------------------------

type Side = 'a' | 'b';
type Sizes = { cell: number; plant: number; pole: number; cable: number; bolt: number; cut: number; pad: number; font: number };
// The small bar must fit a phone (about 290 px inside the card), so it has less chrome.
const SIZES: Record<'small' | 'large', Sizes> = {
  small: { cell: 34, plant: 30, pole: 5, cable: 5, bolt: 10, cut: 5, pad: 3, font: 9 },
  large: { cell: 58, plant: 56, pole: 10, cable: 20, bolt: 24, cut: 12, pad: 6, font: 16 },
};
const PULSE_MS = 450;

/** A lightning bolt drawn with SVG, so it needs no icon font. */
function Bolt({ size, color }: { size: number; color: string }) {
  // The View keeps the bolt above a Chamfer's background on web.
  return (
    <View>
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Polygon points="13,2 4,14 11,14 10,22 20,9 13,9" fill={color} />
      </Svg>
    </View>
  );
}

/**
 * The blinking bolt next to the leading team's pole, like a phone that's charging.
 * It stays still on the big screen: a never-ending animation redraws every frame,
 * which is too much for a weak smart TV browser.
 */
function ChargingBolt({ show, size, still }: { show: boolean; size: number; still?: boolean }) {
  const theme = useTheme();
  const blink = useSharedValue(1);
  useEffect(() => {
    blink.value = show && !still ? withRepeat(withSequence(withTiming(1, { duration: 500 }), withTiming(0.3, { duration: 500 })), -1) : 1;
  }, [show, still, blink]);
  const style = useAnimatedStyle(() => ({ opacity: blink.value }));
  return (
    <Animated.View style={[{ width: size, alignItems: 'center' }, style]}>
      {show && <Bolt size={size} color={theme.primary} />}
    </Animated.View>
  );
}

/**
 * One battery cell. It fills in the team color after the energy pulse has
 * arrived, empties at once when the rope moves back, and flashes white on
 * every change. The points label sits at the outer end of the cell.
 */
function Cell({ side, step, filled, color, size, onLayout }: {
  side: Side;
  step: number;
  filled: boolean;
  color: string;
  size: Sizes;
  onLayout: (e: LayoutChangeEvent) => void;
}) {
  const theme = useTheme();
  const t = useT();
  const fill = useSharedValue(filled ? 1 : 0);
  const flash = useSharedValue(0);
  const first = useRef(true);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    // Charging waits for the pulse to arrive; discharging starts right away.
    const delay = filled ? PULSE_MS : 0;
    fill.value = withDelay(delay, withTiming(filled ? 1 : 0, { duration: 150 }));
    flash.value = withDelay(delay, withSequence(withTiming(1, { duration: 0 }), withTiming(0, { duration: 350 })));
  }, [filled, fill, flash]);

  const fillStyle = useAnimatedStyle(() => ({ opacity: fill.value }));
  const flashStyle = useAnimatedStyle(() => ({ opacity: flash.value }));
  const corners = side === 'a' ? 'tr-bl' : 'tl-br';
  // Large cells put the label at the outer end; small ones only have room in the middle.
  const large = size === SIZES.large;
  const align = !large ? 'center' : side === 'a' ? 'flex-start' : 'flex-end';
  const label = (labelColor: string) => (
    <View style={[styles.segmentLabel, { alignItems: align, paddingHorizontal: large ? size.cut + 2 : 0 }]}>
      <ThemedText display numberOfLines={1} style={{ fontSize: size.font, lineHeight: size.font * 1.25, fontWeight: 800, color: labelColor }}>
        {t.common.points(step)}
      </ThemedText>
    </View>
  );

  return (
    <Chamfer style={{ flex: 1 }} corners={corners} cut={size.cut} fill={theme.backgroundElement} stroke={theme.border} strokeWidth={1} onLayout={onLayout}>
      {label(theme.textSecondary)}
      {/* The dark copy of the label is only for looks; screen readers get the one above. */}
      <Animated.View style={[StyleSheet.absoluteFill, fillStyle]} aria-hidden>
        <Chamfer style={{ flex: 1 }} corners={corners} cut={size.cut} fill={color} />
        {label(theme.onPrimary)}
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, flashStyle]} pointerEvents="none">
        <Chamfer style={{ flex: 1 }} corners={corners} cut={size.cut} fill="#FFFFFF" />
      </Animated.View>
    </Chamfer>
  );
}

/** "RED CHARGING · 2/3 · 2 PTS" – the battery level in words. */
function statusLine(t: Strings, duel: TugDuel, teams: Team[]) {
  if (duel.rope === 0) return t.tug.statusTie;
  const team = teamName(teams, duel.rope < 0 ? duel.team_a : duel.team_b);
  const steps = Math.abs(duel.rope);
  return steps === 3 ? t.tug.statusFull(team) : t.tug.statusCharging(team, steps);
}

/**
 * The rope as two batteries: each team's side is a chamfered shell with three
 * cells (1–3 points) and a pole at the outer end. The power plant in the middle
 * sends an energy pulse to the cell that fills, and takes it back when the rope
 * moves towards the center. A full battery (3 steps) lights its pole.
 */
export function TugBar({ duel, teams, large }: { duel: TugDuel; teams: Team[]; large?: boolean }) {
  const theme = useTheme();
  const t = useT();
  const size = SIZES[large ? 'large' : 'small'];
  const teamA = teams.find((t) => t.id === duel.team_a);
  const teamB = teams.find((t) => t.id === duel.team_b);
  const colorA = teamA?.color ?? theme.textSecondary;
  const colorB = teamB?.color ?? theme.textSecondary;

  // Where things are inside the bar row, for the pulse to travel between them.
  // Cells are measured inside their shell, so the shell's x is added when read.
  const layout = useRef<Record<string, { x: number; w: number; parent?: string }>>({});
  const remember = (key: string, parent?: string) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    layout.current[key] = { x, w: width, parent };
  };
  const centerOf = (key: string) => {
    const box = layout.current[key];
    if (!box) return 0;
    const parentX = box.parent ? layout.current[box.parent]?.x ?? 0 : 0;
    return parentX + box.x + box.w / 2;
  };

  const pulseX = useSharedValue(0);
  const pulseOpacity = useSharedValue(0);
  const shellFlash = useSharedValue(0);
  const previous = useRef({ id: duel.id, rope: duel.rope });

  useEffect(() => {
    const before = previous.current;
    previous.current = { id: duel.id, rope: duel.rope };
    // A new duel or no move: nothing to animate.
    if (before.id !== duel.id || before.rope === duel.rope) return;

    const charging = Math.abs(duel.rope) > Math.abs(before.rope);
    const rope = charging ? duel.rope : before.rope;
    const cell = `${rope < 0 ? 'a' : 'b'}${Math.abs(rope)}`;
    const [from, to] = charging ? ['plant', cell] : [cell, 'plant'];
    pulseX.value = centerOf(from);
    pulseX.value = withTiming(centerOf(to), { duration: PULSE_MS, easing: Easing.in(Easing.quad) });
    pulseOpacity.value = withSequence(withTiming(1, { duration: 0 }), withDelay(PULSE_MS, withTiming(0, { duration: 0 })));
    if (charging && Math.abs(duel.rope) === 3) {
      // Fully charged: the shell flashes twice once the last cell is full.
      shellFlash.value = withDelay(PULSE_MS, withSequence(
        withTiming(1, { duration: 120 }), withTiming(0, { duration: 120 }),
        withTiming(1, { duration: 120 }), withTiming(0, { duration: 120 }),
      ));
    }
  }, [duel.id, duel.rope, pulseX, pulseOpacity, shellFlash]);

  const pulseStyle = useAnimatedStyle(() => ({ opacity: pulseOpacity.value, transform: [{ translateX: pulseX.value - size.pad * 1.5 }] }));
  const shellFlashStyle = useAnimatedStyle(() => ({ opacity: shellFlash.value }));

  function shell(side: Side) {
    const charging = side === 'a' ? duel.rope < 0 : duel.rope > 0;
    const color = side === 'a' ? colorA : colorB;
    const steps = side === 'a' ? [3, 2, 1] : [1, 2, 3];
    const full = Math.abs(duel.rope) === 3 && charging;
    // The shell is cut on the same corners as its cells, so no cell corner sticks out of it.
    const corners = side === 'a' ? 'tr-bl' : 'tl-br';
    return (
      <Chamfer
        style={[styles.shell, { height: size.cell + size.pad * 2, padding: size.pad, gap: size.pad }]}
        corners={corners}
        cut={size.cut + 3}
        fill={theme.background}
        stroke={charging ? color : theme.border}
        strokeWidth={large ? 3 : 2}
        onLayout={remember(`shell-${side}`)}>
        {steps.map((step) => (
          <Cell
            key={step}
            side={side}
            step={step}
            filled={side === 'a' ? -duel.rope >= step : duel.rope >= step}
            color={color}
            size={size}
            onLayout={remember(`${side}${step}`, `shell-${side}`)}
          />
        ))}
        {full && (
          <Animated.View style={[StyleSheet.absoluteFill, shellFlashStyle]} pointerEvents="none">
            <Chamfer style={{ flex: 1 }} corners={corners} cut={size.cut + 3} stroke="#FFFFFF" strokeWidth={large ? 3 : 2} />
          </Animated.View>
        )}
      </Chamfer>
    );
  }

  function pole(side: Side) {
    const lit = side === 'a' ? duel.rope === -3 : duel.rope === 3;
    return (
      <Chamfer
        style={{ width: size.pole, height: size.cell * 0.45 }}
        cut={size.pole / 3}
        fill={lit ? (side === 'a' ? colorA : colorB) : theme.border}
      />
    );
  }

  const cable = <View style={{ width: size.cable, height: large ? 4 : 3, backgroundColor: theme.border }} />;

  return (
    <View style={{ gap: Spacing.two }} accessibilityLabel={`${teamA?.name ?? ''} ${duel.rope} ${teamB?.name ?? ''}`}>
      <View style={styles.names}>
        <TeamName team={teamA} large={large} leading={duel.rope < 0} />
        <TeamName team={teamB} large={large} leading={duel.rope > 0} right />
      </View>
      <View style={styles.bar}>
        <ChargingBolt show={duel.rope < 0} size={size.bolt} still={large} />
        {pole('a')}
        {shell('a')}
        {cable}
        <Chamfer
          style={[styles.plant, { width: size.plant, height: size.plant }]}
          cut={size.cut}
          fill={theme.background}
          stroke={theme.primary}
          strokeWidth={large ? 3 : 2}
          onLayout={remember('plant')}>
          <Bolt size={size.plant * 0.55} color={theme.primary} />
        </Chamfer>
        {cable}
        {shell('b')}
        {pole('b')}
        <ChargingBolt show={duel.rope > 0} size={size.bolt} still={large} />
        <Animated.View
          pointerEvents="none"
          style={[styles.pulse, { width: size.pad * 3, height: size.pad * 3, marginTop: -size.pad * 1.5, backgroundColor: theme.primary }, pulseStyle]}
        />
      </View>
      <ThemedText type="label" style={[styles.centerText, { color: theme.primary }, large && { fontSize: 18, lineHeight: 24 }]}>
        {statusLine(t, duel, teams)}
      </ThemedText>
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
  const duels = useTugDuels(session.id, question.id, true);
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
  shell: { flex: 1, flexDirection: 'row' },
  plant: { alignItems: 'center', justifyContent: 'center' },
  pulse: { position: 'absolute', left: 0, top: '50%' },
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
