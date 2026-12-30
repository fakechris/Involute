/**
 * How Needs you reads finished work: where a long report folds, and which
 * lines of the acceptance a person can point at when they return it.
 */

// The same marks MarkdownRenderer reads, so a fold never splits what it draws as one block.
const FENCE = /^\s*```/;
const HEADING = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const TABLE_DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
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

/** Every line, with whether it stands inside a code block or a table, where a `#` or `-` is only text. */
function readLines(text: string): Array<{ line: string; inside: boolean }> {
  const lines = text.split(/\r?\n/);
  let inFence = false;
  let inTable = false;
  return lines.map((line, index) => {
    if (FENCE.test(line)) {
      inFence = !inFence;
      return { line, inside: true };
    }
    if (inFence) return { line, inside: true };
    const next = lines[index + 1] ?? '';
    inTable = line.includes('|') && (inTable || (next.includes('-') && TABLE_DIVIDER.test(next)));
    return { line, inside: inTable };
  });
}

/** Folds a long report at the end of a block, never inside a code block or a table. */
export function foldReport(text: string): FoldedReport {
  const lines = readLines(text.trim());
  const whole: FoldedReport = { shown: text.trim(), rest: '', headings: [] };
  if (lines.reduce((sum, { line }) => sum + weight(line), 0) <= FOLD_OVER_LINES) return whole;

  let shown = 0;
  let cut = -1;
  for (const [index, { line, inside }] of lines.entries()) {
    // A blank line or a heading ends the block before it.
    if (!inside && shown >= SHOWN_LINES && (!line.trim() || HEADING.test(line))) {
      cut = index;
      break;
    }
    shown += weight(line);
  }
  // One heading left alone above the fold belongs with what it introduces.
  while (cut > 0 && !lines[cut - 1]!.inside && (!lines[cut - 1]!.line.trim() || HEADING.test(lines[cut - 1]!.line))) cut -= 1;
  if (cut <= 0) return whole;
  const join = (part: typeof lines) => part.map(({ line }) => line).join('\n').trim();
  const rest = join(lines.slice(cut));
  if (!rest) return whole;
  return { shown: join(lines.slice(0, cut)), rest, headings: reportHeadings(rest) };
}

function reportHeadings(text: string): string[] {
  return readLines(text).flatMap(({ line, inside }) => {
    const heading = inside ? null : HEADING.exec(line);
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

const LIST_ITEM = /^(\s*)(?:[-*+]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?(.+)$/;

/** The items of an acceptance written as a list, each with all of its text; none when it is prose. */
export function acceptanceLines(acceptance: string | null | undefined): string[] {
  const items: string[] = [];
  let baseIndent = 0;
  let open = false;
  for (const { line, inside } of readLines(acceptance ?? '')) {
    if (inside || !line.trim() || HEADING.test(line)) {
      open = false;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item && (!items.length || item[1]!.length < baseIndent + 2)) {
      if (!items.length) baseIndent = item[1]!.length;
      items.push(item[2]!.trim());
      open = true;
    } else if (open || (item && items.length)) {
      // The rest of the item, or a point under it, qualifies it.
      items[items.length - 1] += item ? `; ${item[2]!.trim()}` : ` ${line.trim()}`;
    }
  }
  return items.length > 1 ? items.map(plainText) : [];
}

/**
 * The points of an acceptance that is one plain list, each with what is written
 * under it. Anything else (a heading, a sentence before the list, ticked boxes)
 * is shown as it was written, so that no part of it is left out.
 */
export function criteria(text: string | null | undefined): string[] {
  const points: string[] = [];
  // How far the first line under a point is moved in: the lines after it keep their place under that one.
  let indent = 0;
  for (const line of (text ?? '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const point = /^(?:[-*+]|\d{1,9}[.)])\s+(?!\[[ xX]\]\s)(.+)$/.exec(line);
    const moved = /^\s*/.exec(line)![0].length;
    if (point) {
      points.push(point[1]!);
      indent = 0;
    } else if (points.length > 0 && moved > 0) {
      indent ||= moved;
      points[points.length - 1] += `\n${line.slice(Math.min(moved, indent)).trimEnd()}`;
    } else return [];
  }
  return points;
}
