import { afterEach, describe, expect, it } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { SECTIONS, formatWait, packSummary } from './attention-text';
import type { AttentionItemNode } from './types';

// INV-3477: how long an item has waited and what a pack holds, in the language
// the app shows; in English, spelled exactly as before.

afterEach(() => {
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

const HOUR = 3_600_000;
const NOW = Date.parse('2026-10-10T12:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function item(kind: AttentionItemNode['kind'], id: string): AttentionItemNode {
  return { actions: [], group: null, groupKey: '', id, kind, reason: '', since: ago(HOUR), subjectId: id, work: null } as AttentionItemNode;
}

describe('how long an item has waited', () => {
  it('reads "1m", "3h", "3d" in English', () => {
    setLocale('en');
    expect(formatWait(ago(30_000), NOW)).toBe('1m');
    expect(formatWait(ago(3 * HOUR), NOW)).toBe('3h');
    expect(formatWait(ago(3 * 24 * HOUR), NOW)).toBe('3d');
  });

  it('says it in Chinese', () => {
    setLocale('zh-CN');
    expect(formatWait(ago(30_000), NOW)).toBe('1 分钟');
    expect(formatWait(ago(3 * HOUR), NOW)).toBe('3 小时');
    expect(formatWait(ago(3 * 24 * HOUR), NOW)).toBe('3 天');
  });
});

describe('what a pack holds', () => {
  const pack = [item('OPS', 'o'), item('CANDIDATE_COMMIT', 'c1'), item('CANDIDATE_COMMIT', 'c2'), item('CONTRACT_AMENDMENT', 'a')];

  it('counts each kind in section order', () => {
    setLocale('en');
    expect(packSummary(pack)).toBe('1 contract change to approve, 2 candidates to commit or decline, 1 system problem to check');
    expect(packSummary([item('WORK_REVIEW', 'w')])).toBe('1 finished item to review');
  });

  it('says the same in Chinese', () => {
    setLocale('zh-CN');
    expect(packSummary(pack)).toBe('1 项待批准的合同变更、2 个待承诺或拒绝的候选、1 个待检查的系统问题');
    expect(packSummary([item('WORK_REVIEW', 'w')])).toBe('1 项待评审的完成工作');
    expect(packSummary([])).toBe('');
  });

  it('keeps the order: the decisions that unblock running work first', () => {
    expect(SECTIONS.map(({ kind }) => kind)).toEqual([
      'CONTRACT_AMENDMENT', 'WORK_REVIEW', 'CANDIDATE_COMMIT', 'DELIVERY_CHANGE',
      'AGENT_REQUEST', 'DECISION_REQUESTED', 'SCHEDULE_MISSED', 'GITHUB_DISCONNECTED', 'AGENT_UNREACHABLE', 'OPS',
    ]);
  });
});
