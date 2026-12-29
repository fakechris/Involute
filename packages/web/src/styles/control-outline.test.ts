// @vitest-environment node
/**
 * Outlines a person can see, and sizes a thumb can hit (INV-1385,
 * docs/design-system.md §3 rule 13). jsdom draws nothing, so the colours are measured
 * from the tokens and the phone sizes are read from the stylesheet.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { PHONE_SCREEN } from '../lib/phone-screen';

const read = (name: string) => readFileSync(join(__dirname, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
const app = read('app.css');
const phone = read('phone.css');
const all = [app, read('controls.css'), read('layout.css'), read('in-review.css'), read('content.css')].join('\n');

function tokens(theme: 'light' | 'dark'): Record<string, string> {
  const block = new RegExp(`\\[data-theme="${theme}"\\]\\s*\\{([^}]*)\\}`).exec(app)?.[1];
  if (!block) throw new Error(`No ${theme} tokens`);
  return Object.fromEntries([...block.matchAll(/(--[\w-]+):\s*(#[0-9a-f]{6});/g)].map((match) => [match[1]!, match[2]!]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** Every declaration block whose selector list names `selector`, joined. */
function rules(css: string, selector: string): string {
  return [...css.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
    .filter((match) => match[1]!.split(/,(?![^(]*\))/).some((part) => part.trim() === selector))
    .map((match) => match[2])
    .join('\n');
}

describe('control outlines', () => {
  it.each(['light', 'dark'] as const)('reach 3:1 on every surface they sit on (%s)', (theme) => {
    const color = tokens(theme);
    for (const surface of ['--bg', '--bg-raised', '--bg-sunken', '--bg-hover']) {
      expect(contrast(color['--border-control']!, color[surface]!), surface).toBeGreaterThanOrEqual(3);
    }
  });

  it.each([
    '.ui-action',
    '.ui-action--danger',
    ':is(input.control-input, select.control-select, textarea.control-textarea)',
    '.issue-panel select',
    '.observation-field input',
    '.rich-text-editor',
    '.issue-panel__comment-box',
    '.filter-menu__trigger',
    '.filter-search',
    '.segmented',
    '.project-combobox__trigger-group',
    '.board-project-pill',
    '.app-shell__session-action',
  ])('%s uses the control outline', (selector) => {
    expect(rules(all, selector)).toContain('var(--border-control)');
  });
});

describe('phone sizes', () => {
  it('apply to a narrow screen and to a phone on its side, not to a computer or a tablet', () => {
expect(PHONE_SCREEN).toBe('(max-width: 720px), (pointer: coarse) and (max-height: 500px)');
    // The tabs are drawn by the same condition as they are styled.
    expect(phone.trim().startsWith(`@media ${PHONE_SCREEN} {`)).toBe(true);
    expect(phone).toMatch(/--tap: 44px;/);
  });

  it('type in 16px, the size below which iOS zooms the page', () => {
    expect(phone).toMatch(/:is\(input, select, textarea\)[^{]*\{\s*font-size: 16px;/);
  });

  it('lift every small text through --text-min', () => {
    expect(phone).toMatch(/--text-min: 13px;/);
    // Inside a circle of a fixed size, or drawn in the neighbourhood map.
    const fixed = /avatar|glyph|map-(edge-)?label/;
    const small = [...all.matchAll(/([^{};]+)\{([^{}]*)\}/g)]
      .filter((match) => /font-size:\s*(?:[1-9]|1[0-2])(?:\.\d+)?px/.test(match[2]!))
      .map((match) => match[1]!.trim())
      .filter((selector) => !fixed.test(selector));
    expect(small, 'write font-size: max(12px, var(--text-min))').toEqual([]);
  });

  it('let a finger scroll from a card', () => {
    expect(rules(app, '.issue-card')).toMatch(/touch-action: manipulation/);
  });
});
