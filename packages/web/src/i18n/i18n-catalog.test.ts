// @vitest-environment node
/**
 * Message catalogs (INV-3475): English names every message, every other
 * language follows it key for key. The compiler already refuses a missing key;
 * these rules cover what it cannot see — a value left in the wrong shape, a
 * placeholder renamed in one language only, text nobody translated, and the
 * wording rules of docs/design-system.md §3 rule 12, which the design guard
 * reads off JSX and would lose once text moves into catalogs.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { isPluralForms, templatePlaceholders, type MessageTemplate } from '@lumenopen/involute-shared/messages';
import { describe, expect, it } from 'vitest';

import { BANNED_WORDS, stringLiterals, wordingOffendersIn } from '../styles/guard-text';
import { en } from './locales/en';
import { zhCN } from './locales/zh-CN';

const SRC = join(__dirname, '..');

/**
 * Messages that read the same in every language on purpose: product names,
 * short tokens. Each entry says why. A sentence here is a message nobody
 * translated.
 */
const UNTRANSLATED_ALLOWLIST = new Map<string, string>([
  ['auth.onboarding.connectRepository.meta', 'the name of the service; the row title says what it does'],
  ['settings.tab.github', 'the name of the service the tab configures'],
  ['settings.tab.gitlab', 'the name of the service the tab configures'],
  ['settings.tab.slack', 'the name of the service the tab configures'],
  ['shell.recent.suffix', 'a separator and a name'],
  ['shell.tweaks.pixels', 'a number and its unit'],
  ['common.appName', 'the product\'s name'],
  ['settings.agents.mcpPath', 'a path on the server'],
  ['settings.agents.form.emailPlaceholder', 'an example address'],
  ['projects.dialog.providerGithub', 'the name of the service'],
  ['projects.dialog.providerGitlab', 'the name of the service'],
  ['projects.dialog.repositoryHostPlaceholderGithub', 'an example host'],
  ['projects.dialog.repositoryHostPlaceholderGitlab', 'an example host'],
  ['projects.dialog.webOriginsPlaceholder', 'example origins'],
  ['projects.migration.targetUrlPlaceholder', 'an example URL'],
]);

/** A message's text in one language, for comparing: the `other` form of a plural. */
function textOf(template: MessageTemplate): string {
  return isPluralForms(template) ? template.other : template;
}

function everyText(template: MessageTemplate): string[] {
  return isPluralForms(template) ? Object.values(template).filter((form): form is string => typeof form === 'string') : [template];
}

const keys = Object.keys(en) as Array<keyof typeof en>;
const english: Record<keyof typeof en, MessageTemplate> = en;
const chinese: Record<keyof typeof en, MessageTemplate> = zhCN;

function walk(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...walk(path));
    else files.push(path);
  }
  return files;
}

describe('message catalogs', () => {
  it('name every message with a flat area.group.name key', () => {
    // Two to four parts, each camelCase: the area file, the groups, the name.
    const oddlyNamed = keys.filter((key) => !/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*){1,3}$/.test(key));
    expect(oddlyNamed, 'keys read area.group.name, e.g. shell.nav.board').toEqual([]);
  });

  it('say the same things in every language', () => {
    expect(Object.keys(zhCN).sort()).toEqual([...keys].sort());
  });

  it('write placeholders as {{name}}, with no spaces around the name', () => {
    const spaced = keys.filter((key) => everyText(english[key]).some((text) => /\{\{\s|\s\}\}/.test(text)));
    expect(spaced).toEqual([]);
  });

  it('fill the same values in every language', () => {
    const differing = keys.filter((key) => {
      const englishNames = templatePlaceholders(english[key]).sort().join(',');
      const chineseNames = templatePlaceholders(chinese[key]).sort().join(',');
      return englishNames !== chineseNames;
    });
    expect(differing, 'a placeholder renamed or dropped in one language only').toEqual([]);
  });

  it('keep plural messages plural in every language, with the forms the language reads', () => {
    const problems: string[] = [];
    for (const key of keys) {
      const englishMessage = english[key];
      const chineseMessage = chinese[key];
      if (isPluralForms(englishMessage) !== isPluralForms(chineseMessage)) problems.push(`${key}: plural in one language only`);
      if (isPluralForms(englishMessage) && (!englishMessage.one || !englishMessage.other)) problems.push(`${key}: English needs one and other`);
      if (isPluralForms(chineseMessage) && !chineseMessage.other) problems.push(`${key}: Chinese needs other`);
    }
    expect(problems).toEqual([]);
  });

  it('translate everything except what the allowlist names', () => {
    const untranslated: string[] = keys.filter((key) => textOf(english[key]).trim() === textOf(chinese[key]).trim());
    const unlisted = untranslated.filter((key) => !UNTRANSLATED_ALLOWLIST.has(key)).sort();
    expect(unlisted, 'translate it, or list it here with the reason it reads the same').toEqual([]);
    // A fixed entry leaves the allowlist, so the list only says what is true.
    const stale = [...UNTRANSLATED_ALLOWLIST.keys()].filter((key) => !untranslated.includes(key)).sort();
    expect(stale, 'remove these from UNTRANSLATED_ALLOWLIST').toEqual([]);
  });

  it('set Chinese off with its own punctuation', () => {
    // Half-width marks glued to a Chinese character read as a typo.
    const halfWidthNextToChinese = /[\p{Script=Han}][,;:!?()]|[,;!?()][\p{Script=Han}]/u;
    const offenders = keys.flatMap((key) =>
      everyText(chinese[key]).filter((text) => halfWidthNextToChinese.test(text)).map((text) => `${key}: ${text}`),
    );
    expect(offenders).toEqual([]);
  });

  it('have no tool names, enum values, ticket numbers or repository paths, in any language', () => {
    for (const catalog of [english, chinese]) {
      const texts = keys.flatMap((key) => everyText(catalog[key]));
      const found = wordingOffendersIn(texts);
      expect(found, `use the words in docs/design-system.md "界面用词"; banned: ${BANNED_WORDS.map(([name]) => name).join(', ')}`).toEqual([]);
    }
  });

  it('are used: nothing in the catalogs that the app never shows', () => {
    // Read as code, not as text: a key whose only remaining mention is a
    // commented-out call is a message nobody shows.
    const sources = walk(SRC)
      .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\.(ts|tsx)$/.test(file))
      .filter((file) => !relative(SRC, file).startsWith('i18n/locales/'));
    const spelledOut = new Set(sources.flatMap((file) => stringLiterals(file, readFileSync(file, 'utf8'))));
    const unused = keys.filter((key) => !spelledOut.has(key)).sort();
    expect(unused, 'a message nobody shows is a message to delete').toEqual([]);
  });
});
