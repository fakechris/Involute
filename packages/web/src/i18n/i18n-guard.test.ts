// @vitest-environment node
/**
 * i18n guard (INV-3475). Text a person reads belongs in the message catalogs
 * (`locales/`), where every language finds it. Two rules keep the app moving
 * that way and never back:
 *
 *   (a) a component spells out less text than before, never more — a ratchet
 *       with a per-file baseline, like the inline-style ceiling of the design
 *       guard. A file at zero stays there; a new one starts there. What a
 *       conditional or a `&&` shows counts too: `busy ? 'Saving…' : 'Save'`
 *       is two pieces of text spelled out;
 *   (b) a component reads its messages through `useT()`, which makes it render
 *       again when the language changes. The module-level `t` is for code that
 *       runs, not for anything that renders.
 *
 * To lower the baseline after a migration, run this file with
 * `UPDATE_I18N_BASELINE=1`: it rewrites the baseline with what is left.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

import { describe, expect, it } from 'vitest';

import { stringLiterals, visibleTexts } from '../styles/guard-text';

const SRC = join(__dirname, '..');
const BASELINE_FILE = join(__dirname, 'untranslated-baseline.json');

/** Key caps and nothing else a catalog has no translation for. */
const KEY_CAPS = new Set(['Esc', 'Enter', 'Tab', 'Space', 'Up', 'Down', 'Left', 'Right', 'Home', 'End', 'PgUp', 'PgDn', 'Ins', 'Del']);

/** Text a person reads: words, not key caps, identifiers, punctuation or a lone number. */
function isTranslatable(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || KEY_CAPS.has(trimmed)) return false;
  return /[a-z]/.test(trimmed) || /\p{Script=Han}/u.test(trimmed);
}

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

function componentFiles(): string[] {
  return walk(SRC)
    .filter((file) => file.endsWith('.tsx') && !/\.test\.tsx$/.test(file))
    .filter((file) => !relative(SRC, file).startsWith('test/'));
}

/** How many pieces of text each component still spells out itself. */
function spelledOutPerFile(): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const file of componentFiles()) {
    const count = visibleTexts(file, readFileSync(file, 'utf8'), { literalBranches: true }).filter(isTranslatable).length;
    if (count > 0) counts[relative(SRC, file)] = count;
  }
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => (left < right ? -1 : 1)));
}

function readBaseline(): Record<string, number> {
  try {
    return JSON.parse(readFileSync(BASELINE_FILE, 'utf8')) as Record<string, number>;
  } catch {
    return {};
  }
}

describe('i18n guard', () => {
  it('spells out no more text in components than the baseline, and none in a new one', () => {
    const current = spelledOutPerFile();
    if (process.env.UPDATE_I18N_BASELINE === '1') {
      writeFileSync(BASELINE_FILE, `${JSON.stringify(current, null, 2)}\n`);
      return;
    }
    const baseline = readBaseline();
    const problems: string[] = [];
    for (const [file, count] of Object.entries(current)) {
      const allowed = baseline[file] ?? 0;
      if (count > allowed) problems.push(`${file}: ${count} (baseline ${allowed}) — put the text in a catalog under i18n/locales`);
    }
    // Files a migration emptied leave the baseline: it only ever shrinks.
    const stale = Object.keys(baseline).filter((file) => !(file in current) || current[file]! < baseline[file]!);
    const total = Object.values(current).reduce((sum, count) => sum + count, 0);
    expect(problems, `${total} pieces of text still spelled out across the app`).toEqual([]);
    // Lower the baseline in the same change that empties a file: UPDATE_I18N_BASELINE=1.
    expect(stale, 'these files now spell out less than the baseline records').toEqual([]);
  });

  it('reads messages in a component through useT, so a language switch reaches it', () => {
    // `t`, `translate`, `translatePlural` and `templateFor` read the language at
    // the moment they run; a component calling them renders again only if it
    // subscribes some other way.
    const banned = new Set(['t', 'translate', 'translatePlural', 'templateFor']);
    const offenders: string[] = [];
    // `import … from '…/i18n'`: the clause between `import` and `from` names a default, a brace of names, or both.
    const importFromI18n = /import\s+(type\s+)?([^;'"]*?)\s*from\s*['"][^'"]*\/i18n(?:\/[^'"]*)?['"]/g;
    for (const file of componentFiles()) {
      const name = relative(SRC, file);
      if (name.startsWith('i18n/')) continue;
      for (const match of readFileSync(file, 'utf8').matchAll(importFromI18n)) {
        if (match[1]) continue;
        const clause = match[2] ?? '';
        const braces = clause.match(/\{([^}]*)\}/);
        const names = [
          ...(braces ? [clause.slice(0, braces.index)] : [clause]),
          ...(braces ? braces[1]!.split(',') : []),
        ]
          .flatMap((part) => part.split(','))
          .map((part) => part.trim().split(/\s+as\s+/)[0]!.trim())
          .filter((part) => part && part !== '*');
        for (const specifier of names) {
          if (banned.has(specifier)) offenders.push(`${name}: ${specifier}`);
        }
      }
    }
    expect(offenders, 'a component uses useT()').toEqual([]);
  });

  it('tells words from key caps and punctuation', () => {
    expect(isTranslatable('Switch to dark mode')).toBe(true);
    expect(isTranslatable('Esc')).toBe(false);
    expect(isTranslatable('3')).toBe(false);
    expect(isTranslatable(' · ')).toBe(false);
    expect(isTranslatable('INV')).toBe(false);
    expect(isTranslatable('看板')).toBe(true);
  });

  it('counts what a conditional or a conjunction shows, and nothing a call spells', () => {
    const source = [
      'export function Example({ busy, error, name, count, item }: Props) {',
      '  const t = useT();',
      '  return (',
      '    <>',
      '      <p title={busy ? "Saving title" : "Idle title"}>{busy ? "Saving…" : "Save"}</p>',
      '      <span>{error && "Failed"}</span>',
      '      <span>{"Loading " + name}</span>',
      '      <span>{count === 3 ? t("common.count") : String(count)}</span>',
      '      <span>{item.label ?? "No label"}</span>',
      '      <span>{item.status === "Done" && <b>Finished</b>}</span>',
      '    </>',
      '  );',
      '}',
    ].join('\n');
    // The indentation between lines is JSX text too; a person reads none of it.
    const words = (source: string, options?: Parameters<typeof visibleTexts>[2]) => visibleTexts('Example.tsx', source, options).filter((text) => text.trim());
    expect(words(source, { literalBranches: true })).toEqual([
      'Saving title',
      'Idle title',
      'Saving…',
      'Save',
      'Failed',
      'Loading ',
      'No label',
      'Finished',
    ]);
    // Without the option a conditional is left alone, as the design guard reads it.
    expect(words(source)).toEqual(['Finished']);
  });

  it('counts what a browser dialog says, which the markup never shows', () => {
    const source = [
      'export function Example({ team }: Props) {',
      '  const t = useT();',
      '  const name = window.prompt(t("board.page.saveViewPrompt"), team ? `${team.name} view` : "Saved view");',
      '  const sure = window.confirm("Delete this view?");',
      '  window.alert("Saved");',
      '  return <p>{name && sure ? "Done" : null}</p>;',
      '}',
    ].join('\n');
    const words = visibleTexts('Example.tsx', source, { literalBranches: true }).filter((text) => text.trim());
    // A template reads as its words with a space for each value, so `` `${team.name} view` `` is "  view".
    expect(words).toEqual(['  view', 'Saved view', 'Delete this view?', 'Saved', 'Done']);
  });

  it('reads a source as code when looking for a message key, so a comment is not a use', () => {
    const source = [
      "// t('common.onlyInAComment')",
      '/* t("common.onlyInABlockComment") */',
      "const shown = t('common.shown');",
      'const address = "https://example.com/a"; // a string, then a comment',
    ].join('\n');
    expect(stringLiterals('Example.ts', source)).toEqual(['common.shown', 'https://example.com/a']);
  });
});
