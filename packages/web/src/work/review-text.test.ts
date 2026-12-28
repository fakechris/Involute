import { describe, expect, it } from 'vitest';

import { acceptanceLines, foldReport } from './review-text';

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

describe('acceptanceLines (INV-1092)', () => {
  it('reads the lines of a list, without their marks', () => {
    expect(acceptanceLines('1. Opens in **one** second\n2. Search still works')).toEqual(['Opens in one second', 'Search still works']);
    expect(acceptanceLines('- [ ] First\n- [x] `Second`')).toEqual(['First', 'Second']);
    expect(acceptanceLines('1、第一条\n2、第二条')).toEqual([]);
  });

  it('offers nothing to point at when the acceptance is prose or a single line', () => {
    expect(acceptanceLines('It works.')).toEqual([]);
    expect(acceptanceLines('- Only one')).toEqual([]);
    expect(acceptanceLines(null)).toEqual([]);
  });
});
