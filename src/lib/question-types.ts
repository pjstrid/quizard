import type { Strings } from '@/i18n';
import type { Question, QuestionType } from '@/lib/types';

/**
 * Per-type formats – mirror supabase/migrations/*_auto_graded_types.sql.
 * Option indexes are 0-based.
 */
export type ChoiceConfig = { options: string[]; pick?: number };
export type NumericConfig = { unit?: string };

export type ChoiceKey = { correct: number | number[] };
export type NumericKey = { value: number };

export type ChoicePayload = { choice: number };
export type MultiChoicePayload = { choices: number[] };
export type RangePayload = { low: number; high: number };
export type ClosestPayload = { value: number };

export type FreeTextConfig = { fields: number };
/** Expected answers for manual types – used to suggest a grading, the quizmaster decides. */
export type ManualKey = { answers: string[] };
export type FreeTextPayload = { answers: string[] };
export type ListPayload = { items: string[] };
/** Unique answer: accepted answers per tier (1–5 points) and traps (0 points). */
export type UniqueKey = { tiers: Partial<Record<'1' | '2' | '3' | '4' | '5', string[]>>; traps?: string[] };
export type UniquePayload = { answer: string };
/** Tug of war: the sub-question pool, hidden from teams like every key. */
export type TugKey = { questions: { prompt: string; answer: string }[] };

export type AnswerPayload =
  | ChoicePayload
  | MultiChoicePayload
  | RangePayload
  | ClosestPayload
  | FreeTextPayload
  | ListPayload
  | UniquePayload;

/** Question templates in the order the quizmaster sees them. Labels live in the translations (`t.types`). */
export const CREATABLE_TYPES: QuestionType[] = [
  'single_choice',
  'multi_choice',
  'true_false',
  'range',
  'closest',
  'free_text',
  'list_timed',
  'unique_answer',
  'tug_of_war',
];

export const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

export const isChoiceType = (type: QuestionType) =>
  type === 'single_choice' || type === 'multi_choice' || type === 'true_false';

export const isNumericType = (type: QuestionType) => type === 'range' || type === 'closest';

/** Types the quizmaster grades by hand (with a suggestion from the key). */
export const isManualType = (type: QuestionType) =>
  type === 'free_text' || type === 'list_timed' || type === 'unique_answer';

/** What teams and the big screen see: the short version when there is one (#34). */
export const shownPrompt = (question: Question) => question.short_prompt ?? question.prompt;

/** The five tiers of a unique answer, worth 1–5 points. */
export const TIERS = [1, 2, 3, 4, 5] as const;

const normalize = (text: string) => text.trim().toLowerCase();

/** Same answer, ignoring case and surrounding spaces (like the database). */
export const sameAnswer = (a: string, b: string) => normalize(a) === normalize(b);

/** The key answers of one tier. */
export const tierAnswers = (key: UniqueKey | null | undefined, tier: number) =>
  key?.tiers?.[String(tier) as '1'] ?? [];

/** Where a text sits in the key: its tier (1–5), 'trap', or null when it isn't there. Same matching as the database. */
export function uniqueMatch(key: UniqueKey | null | undefined, text: string): number | 'trap' | null {
  const norm = normalize(text);
  for (const tier of TIERS) {
    if (tierAnswers(key, tier).some((a) => normalize(a) === norm)) return tier;
  }
  if ((key?.traps ?? []).some((a) => normalize(a) === norm)) return 'trap';
  return null;
}

/** The submitted texts of a manual answer: free_text fields or list items. */
export function manualEntries(question: Question, payload: unknown): string[] {
  if (!payload) return [];
  if (question.type === 'free_text') return (payload as FreeTextPayload).answers ?? [];
  if (question.type === 'list_timed') return (payload as ListPayload).items ?? [];
  if (question.type === 'unique_answer') return [(payload as UniquePayload).answer ?? ''];
  return [];
}

/** Short instruction shown with the question. */
export function typeHint(t: Strings, question: Question): string | null {
  switch (question.type) {
    case 'multi_choice':
      return t.hints.pick((question.config as ChoiceConfig).pick ?? 2);
    case 'range':
      return t.hints.range;
    case 'closest':
      return t.hints.closest;
    case 'free_text': {
      const fields = (question.config as FreeTextConfig).fields;
      return fields > 1 ? t.hints.fields(fields) : null;
    }
    case 'list_timed':
      return t.hints.list;
    case 'unique_answer':
      return t.hints.unique;
    default:
      return null;
  }
}

/**
 * Numbers are grouped from five digits ("12 500"), not four, so years read
 * as years ("1945", not "1 945") – also when the question has no unit.
 * This follows Swedish typographic practice and works for English too.
 */
export function formatNumber(t: Strings, value: number, unit?: string) {
  const text = value.toLocaleString(t.locale, {
    maximumFractionDigits: 6,
    useGrouping: Math.abs(value) >= 10000,
  });
  return unit ? `${text} ${unit}` : text;
}

/**
 * Parses user input like "2 097,5" → 2097.5. Returns null when it is not a number.
 * A comma is a decimal separator, except in English where ",ddd" is a thousands
 * separator ("2,097.5"). A dot always works as decimal separator.
 */
export function parseNumber(text: string, decimal: ',' | '.' = ','): number | null {
  let cleaned = text.replace(/\s/g, '');
  if (decimal === '.') cleaned = cleaned.replace(/,(?=\d{3}(\D|$))/g, '');
  cleaned = cleaned.replace(',', '.');
  if (cleaned === '' || cleaned === '-' || cleaned === '.') return null;
  const value = Number(cleaned);
  return Number.isFinite(value) ? value : null;
}

/** Option indexes picked in a payload (choice types). */
export function pickedIndexes(payload: unknown): number[] {
  const p = payload as Partial<ChoicePayload & MultiChoicePayload> | null | undefined;
  if (!p) return [];
  if (Array.isArray(p.choices)) return p.choices;
  if (typeof p.choice === 'number') return [p.choice];
  return [];
}

/** Correct option indexes from an answer key (choice types). */
export function correctIndexes(key: unknown): number[] {
  const correct = (key as Partial<ChoiceKey> | null | undefined)?.correct;
  if (Array.isArray(correct)) return correct;
  if (typeof correct === 'number') return [correct];
  return [];
}

/** Human-readable answer, e.g. "A · Oslo", "A, D", "90–110 st", "2 100 m". */
export function describeAnswer(t: Strings, question: Question, payload: unknown): string {
  if (isChoiceType(question.type)) {
    const options = (question.config as ChoiceConfig).options;
    const picked = pickedIndexes(payload);
    if (picked.length === 1) return `${LETTERS[picked[0]]} · ${options[picked[0]]}`;
    return picked
      .slice()
      .sort((a, b) => a - b)
      .map((i) => LETTERS[i])
      .join(', ');
  }
  const unit = (question.config as NumericConfig).unit;
  if (question.type === 'range') {
    const { low, high } = payload as RangePayload;
    return `${formatNumber(t, low)}–${formatNumber(t, high, unit)}`;
  }
  if (question.type === 'closest') return formatNumber(t, (payload as ClosestPayload).value, unit);
  if (question.type === 'unique_answer') return (payload as UniquePayload).answer;
  if (question.type === 'free_text') {
    const texts = manualEntries(question, payload).filter((t) => t.trim());
    return texts.length ? texts.join(', ') : t.common.empty;
  }
  if (question.type === 'list_timed') return t.answer.entries(manualEntries(question, payload).length);
  return '';
}

/** Human-readable correct answer for numeric types. */
export function describeKey(t: Strings, question: Question, key: unknown): string | null {
  if (!key || !isNumericType(question.type)) return null;
  return formatNumber(t, (key as NumericKey).value, (question.config as NumericConfig).unit);
}

/** Result line shown on the team's phone after reveal. */
export function resultText(
  t: Strings,
  question: Question,
  payload: unknown,
  key: unknown,
  points: number | null,
): { text: string; tone: 'success' | 'danger' | 'neutral' } {
  if (payload == null) return { text: t.common.noAnswer, tone: 'neutral' };
  const won = (points ?? 0) > 0;

  if (question.type === 'multi_choice' && key) {
    const correct = correctIndexes(key);
    const hits = pickedIndexes(payload).filter((i) => correct.includes(i)).length;
    if (correct.length > 2 && won && hits < correct.length) {
      return { text: t.result.partly(hits, correct.length, points ?? 0), tone: 'success' };
    }
  }
  if (!won && key && question.type === 'range') {
    const { low, high } = payload as RangePayload;
    const value = (key as NumericKey).value;
    if (low <= value && value <= high) return { text: t.result.narrowerWon, tone: 'neutral' };
  }
  if (!won && question.type === 'closest') return { text: t.result.someoneCloser, tone: 'danger' };
  // Unique answer: the points are the tier.
  if (question.type === 'unique_answer') {
    if (won) return { text: t.unique.resultTier(t.unique.tiers[(points ?? 1) - 1], points ?? 0), tone: 'success' };
    const trap = uniqueMatch(key as UniqueKey, (payload as UniquePayload).answer) === 'trap';
    return { text: trap ? t.unique.resultTrap : t.unique.resultMiss, tone: 'danger' };
  }
  // Manual types: points = accepted entries × question points.
  const accepted = Math.round((points ?? 0) / (question.points || 1));
  if (question.type === 'list_timed') {
    return won
      ? { text: t.result.accepted(accepted, points ?? 0), tone: 'success' }
      : { text: t.result.noneAccepted, tone: 'danger' };
  }
  if (question.type === 'free_text' && won) {
    const fields = (question.config as FreeTextConfig).fields;
    if (fields > 1) return { text: t.result.partly(accepted, fields, points ?? 0), tone: 'success' };
  }

  return won ? { text: t.result.right(points ?? 0), tone: 'success' } : { text: t.result.wrong, tone: 'danger' };
}
