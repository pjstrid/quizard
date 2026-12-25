import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Chamfer } from '@/components/chamfer';
import { TeamMarker } from '@/components/team-marker';
import { ThemedText } from '@/components/themed-text';
import { ErrorText } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { TIERS, sameAnswer, tierAnswers, uniqueMatch, type UniqueKey, type UniquePayload } from '@/lib/question-types';
import { friendlyError, supabase } from '@/lib/supabase';
import type { Answer, Team } from '@/lib/types';

type Given = { team: Team | undefined; text: string; tier: number; match: number | 'trap' | null };

/** Each team's answer with the tier it scored: the host's grading, or else the key's suggestion. */
function givenAnswers(key: UniqueKey, answers: Answer[], teams: Team[]): Given[] {
  return answers.map((a) => {
    const text = (a.payload as UniquePayload).answer ?? '';
    const match = uniqueMatch(key, text);
    const graded = a.grading?.[0];
    const tier = typeof graded === 'number' ? graded : typeof match === 'number' ? match : 0;
    return { team: teams.find((t) => t.id === a.team_id), text, tier, match };
  });
}

type Chip = { text: string; teams: (Team | undefined)[] };

/**
 * The key of a unique answer question, tier by tier from 1 p to 5 p, then the
 * traps. With answers and teams (after the reveal), each answer shows the teams
 * that gave it, and answers outside the key get their own row.
 */
export function UniqueKeyView({
  answerKey,
  answers = [],
  teams = [],
  large,
}: {
  answerKey: unknown;
  answers?: Answer[];
  teams?: Team[];
  large?: boolean;
}) {
  const t = useT();
  const key = (answerKey ?? { tiers: {} }) as UniqueKey;
  const given = givenAnswers(key, answers, teams);

  const sections = TIERS.map((tier) => {
    const chips: Chip[] = tierAnswers(key, tier).map((text) => ({
      text,
      teams: given.filter((g) => g.tier === tier && sameAnswer(g.text, text)).map((g) => g.team),
    }));
    // Variants the host accepted by hand, or moved to another tier.
    for (const g of given) {
      if (g.tier === tier && g.match !== tier) chips.push({ text: g.text, teams: [g.team] });
    }
    return { label: t.unique.tier(tier, t.unique.tiers[tier - 1]), chips };
  });
  const traps: Chip[] = (key.traps ?? []).map((text) => ({
    text,
    teams: given.filter((g) => g.tier === 0 && sameAnswer(g.text, text)).map((g) => g.team),
  }));
  const outside: Chip[] = given
    .filter((g) => g.tier === 0 && g.match !== 'trap')
    .map((g) => ({ text: g.text, teams: [g.team] }));
  // A long key doesn't fit on the big screen in large chips, so it uses the small ones.
  const chipCount = sections.reduce((sum, s) => sum + s.chips.length, traps.length + outside.length);
  const big = large && chipCount <= 24;

  return (
    <View style={{ gap: big ? Spacing.three : Spacing.two }}>
      {sections.map((s) => (s.chips.length > 0 ? <Row key={s.label} label={s.label} chips={s.chips} large={big} tone="success" /> : null))}
      {traps.length > 0 && <Row label={t.unique.traps} chips={traps} large={big} tone="danger" />}
      {outside.length > 0 && <Row label={t.unique.outside} chips={outside} large={big} tone="muted" />}
    </View>
  );
}

function Row({ label, chips, large, tone }: { label: string; chips: Chip[]; large?: boolean; tone: 'success' | 'danger' | 'muted' }) {
  const theme = useTheme();
  const color = tone === 'success' ? theme.success : tone === 'danger' ? theme.danger : theme.textSecondary;
  const size = large ? 20 : 15;
  return (
    <View style={{ gap: Spacing.one }}>
      <ThemedText type="label" style={{ color }}>
        {label}
      </ThemedText>
      <View style={styles.chips}>
        {chips.map((chip, i) => {
          const found = chip.teams.length > 0;
          return (
            <Chamfer
              key={i}
              style={styles.chip}
              cut={large ? 8 : 6}
              fill={theme.background}
              stroke={found ? color : theme.border}
              strokeWidth={found ? 2 : 1}>
              <ThemedText style={{ fontSize: size, lineHeight: size * 1.3, fontWeight: found ? 800 : 600 }}>
                {chip.text}
              </ThemedText>
              {chip.teams.map((team, j) => team && <TeamMarker key={j} color={team.color} size={large ? 18 : 12} />)}
            </Chamfer>
          );
        })}
      </View>
    </View>
  );
}

/**
 * The host's grading of one team's unique answer: tap ✗ or a tier (1–5).
 * The key's tier is preselected by the database in close_answers.
 */
export function UniqueTierPicker({ answer }: { answer: Answer }) {
  const theme = useTheme();
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const text = (answer.payload as UniquePayload).answer ?? '';
  const current = typeof answer.grading?.[0] === 'number' ? answer.grading[0] : 0;

  async function pick(tier: number) {
    setError(null);
    const { error } = await supabase.rpc('grade_answer', { p_answer_id: answer.id, p_grading: [tier] });
    if (error) setError(friendlyError(error));
    // The new grading arrives through the realtime subscription on `answers`.
  }

  return (
    <View style={{ gap: Spacing.two }}>
      <ThemedText style={{ fontWeight: 700, fontSize: 18 }}>{text}</ThemedText>
      <View style={styles.chips}>
        {[0, ...TIERS].map((tier) => {
          const selected = tier === current;
          const color = tier === 0 ? theme.danger : theme.success;
          return (
            <Pressable
              key={tier}
              accessibilityRole="radio"
              accessibilityState={{ checked: selected }}
              accessibilityLabel={tier === 0 ? t.unique.rejected : t.unique.setTier(text, tier)}
              onPress={() => pick(tier)}>
              <Chamfer
                style={styles.tier}
                cut={6}
                fill={selected ? color : theme.background}
                stroke={selected ? color : theme.border}>
                <ThemedText display style={{ fontWeight: 800, color: selected ? theme.onSuccess : theme.text }}>
                  {tier === 0 ? '✗' : tier}
                </ThemedText>
              </Chamfer>
            </Pressable>
          );
        })}
      </View>
      <ErrorText>{error}</ErrorText>
    </View>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.two },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.one,
    paddingHorizontal: Spacing.three,
    paddingVertical: Spacing.one,
  },
  tier: { minWidth: 44, height: 40, alignItems: 'center', justifyContent: 'center', paddingHorizontal: Spacing.two },
});
