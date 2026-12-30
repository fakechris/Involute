import { describe, expect, it } from 'vitest';

import { acceptanceLines, foldReport, criteria } from './review-text';

const lines = (count: number, prefix = 'Line') => Array.from({ length: count }, (_, index) => `- ${prefix} ${index + 1}`).join('\n');

describe('foldReport (INV-1092)', () => {
  it('shows a short report whole', () => {
    expect(foldReport(`  ${lines(18)}\n`)).toEqual({ shown: lines(18), rest: '', headings: [] });
    expect(foldReport('')).toEqual({ shown: '', rest: '', headings: [] });
  });

  it('folds a long report at the end of a block and names the headings below', () => {
    const report = `## Result\n\n${lines(10)}\n\n## What I \`left\` out\n\n${lines(6, 'Out')}\n\n## **Risks**\n\n${lines(4, 'Risk')}`;
    const folded = foldReport(report);
    expect(folded.shown).toBe(`## Result\n\n${lines(10)}`);
    expect(folded.rest.startsWith('## What I')).toBe(true);
    expect(folded.headings).toEqual(['What I left out', 'Risks']);
  });

  it('counts a long paragraph by its length', () => {
    const paragraph = 'word '.repeat(300).trim();
    expect(foldReport(`${paragraph}\n\n${paragraph}`)).toEqual({ shown: paragraph, rest: paragraph, headings: [] });
  });

  it('never folds inside a code block or leaves a heading alone above the fold', () => {
    const code = `\`\`\`\n${lines(9)}\n\n# not a heading\n\n${lines(9)}\n\`\`\``;
    const folded = foldReport(`Intro\n\n${code}\n\nAfter`);
    expect(folded.shown).toBe(`Intro\n\n${code}`);
    expect(folded.rest).toBe('After');
    expect(folded.headings).toEqual([]);

    const alone = foldReport(`${lines(9)}\n\n## Next\n\n${lines(12)}`);
    expect(alone.shown).toBe(lines(9));
    expect(alone.headings).toEqual(['Next']);
  });
});

describe('foldReport and what the renderer draws as one block (INV-1092)', () => {
  it('keeps a code block whole when it holds the other fence mark', () => {
    const code = `\`\`\`\n${lines(9)}\n~~~\n${lines(3)}\n\n# not a heading\n${lines(6)}\n\`\`\``;
    expect(foldReport(`${code}\n\nAfter`)).toEqual({ shown: code, rest: 'After', headings: [] });
  });

  it('keeps a table whole when a row starts like a heading', () => {
    const table = `| Part | Level |\n|---|---|\n${Array.from({ length: 12 }, (_, index) => `| Row ${index} | Low |`).join('\n')}\n## Risks | High\n| Last | Low |`;
    expect(foldReport(`${table}\n\n## After\n\n${lines(6)}`)).toEqual({ shown: table, rest: `## After\n\n${lines(6)}`, headings: ['After'] });
  });
});

describe('acceptanceLines (INV-1092)', () => {
  it('reads the lines of a list, without their marks', () => {
    expect(acceptanceLines('1. Opens in **one** second\n2. Search still works')).toEqual(['Opens in one second', 'Search still works']);
    expect(acceptanceLines('- [ ] First\n- [x] `Second`')).toEqual(['First', 'Second']);
    expect(acceptanceLines('1、第一条\n2、第二条')).toEqual([]);
  });

  it('keeps the rest of an item and the points under it, which qualify it', () => {
    expect(acceptanceLines('- Reject requests\n  only when their signature is invalid.\n- Keep valid requests working.')).toEqual(['Reject requests only when their signature is invalid.', 'Keep valid requests working.']);
    expect(acceptanceLines('1. Works on\n   - iPhone\n   - iPad\n2. Loads fast\n\nNot part of it.')).toEqual(['Works on; iPhone; iPad', 'Loads fast']);
  });

  it('offers nothing to point at when the acceptance is prose or a single line', () => {
    expect(acceptanceLines('It works.')).toEqual([]);
    expect(acceptanceLines('- Only one')).toEqual([]);
    expect(acceptanceLines(null)).toEqual([]);
  });
});

describe('acceptance on a phone', () => {
  it('numbers one plain list, and leaves anything else as it was written', () => {
    expect(criteria('- One\n- Two **bold**\n  with more\n\n- Three')).toEqual(['One', 'Two **bold**\nwith more', 'Three']);
    expect(criteria('- Parent\n  - Child\n    - Grandchild\n  - Child 2\n- Next')).toEqual(['Parent\n- Child\n  - Grandchild\n- Child 2', 'Next']);
    expect(criteria('1) Only this')).toEqual(['Only this']);
    expect(criteria('When it is done:\n- One\n- Two')).toEqual([]);
    expect(criteria('- [x] One\n- [ ] Two')).toEqual([]);
    expect(criteria('Every change is listed.')).toEqual([]);
    expect(criteria(null)).toEqual([]);
  });
});
