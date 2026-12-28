/**
 * How Needs you reads finished work: where a long report folds, and which
 * lines of the acceptance a person can point at when they return it.
 */

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
/** A report up to this many lines is short enough to show whole. */
const FOLD_OVER_LINES = 18;
/** Longer ones show about this many, up to the end of a block. */
const SHOWN_LINES = 10;
/** One line of prose can be a paragraph, so a line counts once per this many characters. */
const LINE_CHARS = 110;

export interface FoldedReport {
  shown: string;
  /** What is folded away; empty when the report is short. */
  rest: string;
  /** The headings inside the folded part, so the button can name them. */
  headings: string[];
}

function weight(line: string): number {
  return line.trim() ? Math.ceil(line.trim().length / LINE_CHARS) : 0;
}

/** Folds a long report at the end of a block, never inside a code block. */
export function foldReport(text: string): FoldedReport {
  const lines = text.trim().split(/\r?\n/);
  const whole: FoldedReport = { shown: text.trim(), rest: '', headings: [] };
  if (lines.reduce((sum, line) => sum + weight(line), 0) <= FOLD_OVER_LINES) return whole;

  let inFence = false;
  let shown = 0;
  let cut = -1;
  for (const [index, line] of lines.entries()) {
    if (FENCE.test(line)) inFence = !inFence;
    // A blank line or a heading ends the block before it.
    if (!inFence && shown >= SHOWN_LINES && (!line.trim() || HEADING.test(line))) {
      cut = index;
      break;
    }
    shown += weight(line);
  }
  // One heading left alone above the fold belongs with what it introduces.
  while (cut > 0 && (!lines[cut - 1]!.trim() || HEADING.test(lines[cut - 1]!))) cut -= 1;
  if (cut <= 0) return whole;
  const rest = lines.slice(cut).join('\n').trim();
  if (!rest) return whole;
  return { shown: lines.slice(0, cut).join('\n').trim(), rest, headings: reportHeadings(rest) };
}

function reportHeadings(text: string): string[] {
  let inFence = false;
  return text.split('\n').flatMap((line) => {
    if (FENCE.test(line)) inFence = !inFence;
    const heading = inFence ? null : HEADING.exec(line);
    return heading ? [plainText(heading[1]!)] : [];
  });
}

/** Markdown marks taken out, for text shown in a button. */
function plainText(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

const LIST_ITEM = /^\s{0,3}(?:[-*+]|\d{1,3}[.)、])\s+(?:\[[ xX]\]\s+)?(.+)$/;

/** The lines of an acceptance written as a list; none when it is prose. */
export function acceptanceLines(acceptance: string | null | undefined): string[] {
  let inFence = false;
  const lines = (acceptance ?? '').split(/\r?\n/).flatMap((line) => {
    if (FENCE.test(line)) inFence = !inFence;
    const item = inFence ? null : LIST_ITEM.exec(line);
    return item ? [plainText(item[1]!)] : [];
  });
  return lines.length > 1 ? lines : [];
}
