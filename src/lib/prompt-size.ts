import { isChoiceType, shownPrompt } from '@/lib/question-types';
import type { Question } from '@/lib/types';

/** Font sizes tried for the question on the big screen, largest first. */
const SIZES = [44, 38, 32, 28, 26];

// The question column is about 715 px wide on the 1280×720 big screen, and an
// average character in the font is a little over half the font size wide.
const COLUMN_WIDTH = 715;
const CHAR_WIDTH = 0.55;

/** Height left for the question text, depending on what is shown below it (#33). */
// With an image the options are left out (they are on the phones), so the image decides.
const ROOM = { options: 140, image: 110, open: 420 };

/**
 * Font size for the question on the big screen: as large as possible while the
 * text still leaves room for the options or image below it, so nothing ends up
 * below the edge of a TV where nobody can scroll.
 */
export function tvPromptStyle(question: Question) {
  // The unique answer key shown after the reveal needs as much room as options.
  const options = isChoiceType(question.type) || question.type === 'tug_of_war' || question.type === 'unique_answer';
  const image = !!question.image_path;
  const room = image ? ROOM.image : options ? ROOM.options : ROOM.open;

  let fontSize = SIZES[SIZES.length - 1];
  for (const size of SIZES) {
    const perLine = Math.floor(COLUMN_WIDTH / (size * CHAR_WIDTH));
    // Every line break starts a new line, so a list counts each row on its own.
    const rows = shownPrompt(question).trim().split('\n');
    const lines = rows.reduce((sum, row) => sum + Math.max(1, Math.ceil(row.length / perLine)), 0);
    if (lines * lineHeightFor(size) <= room) {
      fontSize = size;
      break;
    }
  }
  return { fontSize, lineHeight: lineHeightFor(fontSize) };
}

const lineHeightFor = (size: number) => Math.round(size * 1.23);
