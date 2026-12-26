/**
 * What "text a person reads" is, for the guards (docs/design-system.md §3
 * rule 10 and rule 12): the JSX text, string children and text attributes of a
 * component, and the words never allowed in them. Shared by the design guard,
 * which reads components, and the i18n guards, which read the message catalogs
 * and count what a component still spells out itself.
 */
import ts from 'typescript';

// Words a person never needs to read (INV-2134). Each entry: why it is banned.
export const BANNED_WORDS: ReadonlyArray<readonly [name: string, pattern: RegExp]> = [
  ['needinfo', /\bneed-?info\b/i], // say "question" / "ask for information"
  ['kernel', /\bkernel\b/i], // internal architecture word
  ['workReview', /\bworkReview\b/], // GraphQL mutation name
  ['run_report', /\brun_report\b/], // MCP tool name
  ['IQL', /\bIQL\b/], // say "filter query"
  ['UPPER_SNAKE', /\b[A-Z]{2,}(?:_[A-Z]+)+\b/], // enum value or env var (DERIVED_FROM, INVOLUTE_SECRET_KEY)
  ['internal placement', /\b(?:CONTAINS|work_link|parentId)\b/],
  ['BLOCKS', /\bBLOCKS\b/], // link-type enum: say "blocks" / "blocked by"
  ['(INV-n)', /\(INV-\d+\)/], // ticket numbers belong in code comments
  ['docs path', /\bdocs\/[\w./-]+\.md\b/], // a repository path a person cannot open
];

/** Attributes whose value a person reads as text. */
export const TEXT_ATTRIBUTES = new Set(['title', 'aria-label', 'aria-description', 'placeholder', 'hint', 'label', 'body', 'alt']);

/** The browser's own dialogs, which show their arguments and are no markup (INV-3479). */
export const DIALOG_CALLS = new Set(['prompt', 'confirm', 'alert']);

export interface VisibleTextOptions {
  /** Also the literals an expression shows whichever way it goes: `busy ? 'Saving…' : 'Save'`, `error && 'Failed'`, `'Loading ' + name`. */
  literalBranches?: boolean;
}

/** The text of a JSX file a person reads: JSX text, string children and text attributes. */
export function visibleTexts(fileName: string, source: string, options: VisibleTextOptions = {}): string[] {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const texts: string[] = [];
  const literal = (node: ts.Node | undefined): string | null => {
    if (!node) return null;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) return [node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(' ');
    return null;
  };
  // A call spells nothing out itself: `t('key')` reads a catalog.
  const shown = (node: ts.Node | undefined): string[] => {
    const text = literal(node);
    if (text !== null) return text ? [text] : [];
    if (!options.literalBranches || !node || ts.isCallExpression(node) || ts.isNewExpression(node)) return [];
    if (ts.isParenthesizedExpression(node)) return shown(node.expression);
    if (ts.isConditionalExpression(node)) return [...shown(node.whenTrue), ...shown(node.whenFalse)];
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      if (![ts.SyntaxKind.AmpersandAmpersandToken, ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken, ts.SyntaxKind.PlusToken].includes(kind)) return [];
      // The left side of `&&` only decides; both sides of the others may be what a person reads.
      return kind === ts.SyntaxKind.AmpersandAmpersandToken ? shown(node.right) : [...shown(node.left), ...shown(node.right)];
    }
    return [];
  };
  const visit = (node: ts.Node) => {
    if (ts.isJsxText(node)) texts.push(node.text);
    else if (ts.isCallExpression(node) && DIALOG_CALLS.has(node.expression.getText(file).replace(/^window\./, ''))) {
      // What the browser's dialog says, outside any markup: `window.prompt('Save view as', 'View')`.
      for (const argument of node.arguments) texts.push(...shown(argument));
    } else if (ts.isJsxExpression(node) && (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))) {
      texts.push(...shown(node.expression));
    } else if (ts.isJsxAttribute(node) && TEXT_ATTRIBUTES.has(node.name.getText(file))) {
      const init = node.initializer;
      if (init && ts.isStringLiteral(init)) texts.push(init.text);
      else if (init && ts.isJsxExpression(init)) texts.push(...shown(init.expression));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return texts;
}

/** Every string a source spells out, outside its comments: a key named only in a comment is not a key the app uses. */
export function stringLiterals(fileName: string, source: string): string[] {
  const kind = fileName.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, kind);
  const texts: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) texts.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(file);
  return texts;
}

/** The banned words in pieces of text a person reads. */
export function wordingOffendersIn(texts: ReadonlyArray<string>): string[] {
  const found = new Set<string>();
  for (const text of texts) {
    for (const [name, pattern] of BANNED_WORDS) if (pattern.test(text)) found.add(name);
  }
  return [...found];
}

/** The banned words in the text of one JSX file. */
export function wordingOffenders(fileName: string, source: string): string[] {
  return wordingOffendersIn(visibleTexts(fileName, source));
}
