// Row types that mirror supabase/migrations/*_init.sql.
// Can later be replaced with generated types: npx supabase gen types typescript --linked

export type QuestionType =
  | 'single_choice'
  | 'multi_choice'
  | 'true_false'
  | 'range'
  | 'closest'
  | 'free_text'
  | 'list_timed'
  | 'tug_of_war'
  | 'unique_answer';

export type SessionStatus = 'lobby' | 'playing' | 'finished';
export type SessionPhase = 'question' | 'locked' | 'reveal';

export type Quiz = {
  id: string;
  owner_id: string;
  title: string;
  created_at: string;
};

export type GameSession = {
  id: string;
  quiz_id: string;
  host_id: string;
  join_code: string;
  status: SessionStatus;
  current_position: number | null;
  phase: SessionPhase | null;
  phase_started_at: string | null;
  question_index: number | null;
  question_count: number | null;
  /** Bumped when grading changes points, so clients refetch the scoreboard. */
  scores_version: number;
  created_at: string;
};

export type Team = {
  id: string;
  session_id: string;
  user_id: string;
  name: string;
  color: string;
  created_at: string;
};

export type Question = {
  id: string;
  quiz_id: string;
  position: number;
  type: QuestionType;
  prompt: string;
  config: Record<string, unknown>; // see src/lib/question-types.ts
  time_limit_s: number | null;
  /** The host starts the timer with a button instead of it starting at once (#29). */
  manual_timer: boolean;
  points: number;
  /** Path in the private "question-images" bucket (classic templates only). */
  image_path: string | null;
  /** Optional short version shown to teams and the big screen (#34). */
  short_prompt: string | null;
};

export type Answer = {
  id: string;
  session_id: string;
  question_id: string;
  team_id: string;
  payload: Record<string, unknown>; // see src/lib/question-types.ts
  locked_at: string | null;
  points: number | null;
  graded: boolean;
  /** Manual types: one accepted/rejected flag per field or list item. */
  /** Accepted per entry; unique_answer holds one tier (0–5) instead. */
  grading: (boolean | number)[] | null;
};

export type ScoreRow = {
  team_id: string;
  name: string;
  color: string;
  score: number;
};

/** Live state of one tug of war duel – mirrors supabase/migrations/*_tug_of_war.sql. */
export type TugDuel = {
  id: string;
  session_id: string;
  question_id: string;
  duel_no: number;
  /** Pulls the rope toward -3 (shown on the left). */
  team_a: string;
  /** Pulls the rope toward +3 (shown on the right). */
  team_b: string;
  active: boolean;
  rope: number;
  asked: number;
  step: 'ready' | 'reading' | 'buzzed' | 'judged';
  prompt: string | null;
  answer: string | null;
  buzz_opens_at: string | null;
  buzzed_team: string | null;
  result: 'correct' | 'wrong' | 'skipped' | null;
  finished: boolean;
  winner: string | null;
};
