import { afterEach, describe, expect, it } from 'vitest';

import type { NotificationRecordItem } from '../board/types';
import { LOCALE_STORAGE_KEY, formatDate, resetLocaleForTests, setLocale } from '../i18n';
import { notificationSummary, resolutionText } from './notification-text';

// INV-3477: a notification says what happened from the facts its payload holds,
// in the language the app shows. A payload that carries only an English
// sentence (an agent's own words, an operations alert) shows that sentence as
// it is, whatever the language.

afterEach(() => {
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

function notice(type: string, payload: Record<string, unknown> | null): Pick<NotificationRecordItem, 'type' | 'payload'> {
  return { type, payload };
}

describe('notification bodies', () => {
  it('show the sentence the payload carries, in any language', () => {
    setLocale('zh-CN');
    expect(notificationSummary(notice('decision.requested', { summary: 'Approval required for schema change' }))).toBe('Approval required for schema change');
    expect(notificationSummary(notice('run.completed', { summary: 'Agent run #42 succeeded' }))).toBe('Agent run #42 succeeded');
    expect(notificationSummary(notice('ops.github.pr_unverified_reference', { summary: 'A pull request named a ticket that is not there' }))).toBe('A pull request named a ticket that is not there');
    expect(notificationSummary(notice('anything.else', { message: 'Tests are missing' }))).toBe('Tests are missing');
    expect(notificationSummary(notice('anything.else', null))).toBeNull();
  });

  it('say the structured facts as they were spelled in English', () => {
    setLocale('en');
    expect(notificationSummary(notice('work.claim_expired', { overdueMinutes: 35, closedRuns: 2, returnedToReady: true }))).toBe('Claim expired 35 min ago · 2 runs failed · work returned to Ready');
    expect(notificationSummary(notice('work.claim_expired', { overdueMinutes: 35, closedRuns: 1, returnedToReady: false }))).toBe('Claim expired 35 min ago · 1 run failed');
    expect(notificationSummary(notice('bug.sla_breached', { remainingMs: -5 * 3_600_000 }))).toBe('SLA breached 5h ago');
    expect(notificationSummary(notice('bug.sla_at_risk', { remainingMs: 90 * 60_000 }))).toBe('SLA 1h left');
    expect(notificationSummary(notice('work.scheduled_run', { round: 3 }))).toBe('Round 3');
    expect(notificationSummary(notice('attention.digest', { total: 4, overdue: 1 }))).toBe('4 waiting on your decision, 1 overdue');
    expect(notificationSummary(notice('webhook.disabled', { consecutiveFailures: 3, label: 'Ops' }))).toBe('Ops · disabled after 3 failed deliveries');
    expect(notificationSummary(notice('contract.amendment_proposed', { fields: ['acceptance', 'scope'], reason: 'Tighten it' }))).toBe('Fields: acceptance, scope · Tighten it');
    expect(notificationSummary(notice('work.review_rejected', { decision: 'REJECTED' }))).toBe('Returned, no reason given');
    expect(notificationSummary(notice('work.review_rejected', { decision: 'REJECTED', reason: 'Needs tests' }))).toBe('Needs tests');
    expect(notificationSummary(notice('work.rejected', { resolution: 'DUPLICATE', reason: 'Same as INV-1' }))).toBe('Duplicate · Same as INV-1');
    expect(notificationSummary(notice('duplicate.marked', { duplicateIdentifier: 'INV-2', originalIdentifier: 'INV-1', closed: false }))).toBe('INV-2 was marked as a duplicate of INV-1. It stays open until a person declines it as a duplicate.');
    expect(notificationSummary(notice('work.proposed_batch', { count: 2, items: [{ id: 'a', identifier: 'INV-3', title: 'A' }, { id: 'b', identifier: 'INV-4', title: 'B' }] }))).toBe('2 proposed: INV-3, INV-4');
    expect(notificationSummary(notice('review.overdue', { waitingSince: '2026-09-03T10:00:00.000Z', waitDays: 12, thresholdDays: 7 })))
      .toBe(`Waiting for review since ${formatDate('2026-09-03T10:00:00.000Z')} · 12 days (due after 7)`);
  });

  it('say the same from the same facts in Chinese', () => {
    setLocale('zh-CN');
    expect(notificationSummary(notice('work.claim_expired', { overdueMinutes: 35, closedRuns: 2, returnedToReady: true }))).toBe('认领在 35 分钟前到期 · 2 个运行被判为失败 · 工作已退回就绪');
    expect(notificationSummary(notice('bug.sla_breached', { remainingMs: -5 * 3_600_000 }))).toBe('时限已超期 5 小时');
    expect(notificationSummary(notice('bug.sla_at_risk', { remainingMs: 90 * 60_000 }))).toBe('时限剩余 1 小时');
    expect(notificationSummary(notice('work.scheduled_run', { round: 3 }))).toBe('第 3 轮');
    expect(notificationSummary(notice('attention.digest', { total: 4, overdue: 1 }))).toBe('4 项等你决定，其中 1 项已逾期');
    expect(notificationSummary(notice('webhook.disabled', { consecutiveFailures: 3, label: 'Ops' }))).toBe('Ops · 连续 3 次投递失败后已停用');
    expect(notificationSummary(notice('contract.amendment_proposed', { fields: ['acceptance', 'scope'], reason: 'Tighten it' }))).toBe('字段：acceptance, scope · Tighten it');
    expect(notificationSummary(notice('work.review_rejected', { decision: 'REJECTED' }))).toBe('已退回，未给出原因');
    expect(notificationSummary(notice('work.rejected', { resolution: 'DUPLICATE', reason: 'Same as INV-1' }))).toBe('重复 · Same as INV-1');
    expect(notificationSummary(notice('duplicate.marked', { duplicateIdentifier: 'INV-2', originalIdentifier: 'INV-1', closed: false }))).toBe('INV-2 已被标记为 INV-1 的重复项。它会保持打开，直到有人将它按重复项拒绝。');
    expect(notificationSummary(notice('work.proposed_batch', { count: 2, items: [{ id: 'a', identifier: 'INV-3', title: 'A' }, { id: 'b', identifier: 'INV-4', title: 'B' }] }))).toBe('提议了 2 项：INV-3, INV-4');
    expect(notificationSummary(notice('review.overdue', { waitingSince: '2026-09-03T10:00:00.000Z', waitDays: 12, thresholdDays: 7 })))
      .toBe(`自 ${formatDate('2026-09-03T10:00:00.000Z')} 起等待评审 · 已 12 天（超过 7 天算逾期）`);
    // An agent's own words stay its own.
    expect(notificationSummary(notice('run.completed', { summary: 'Agent run #42 succeeded' }))).toBe('Agent run #42 succeeded');
  });
});

describe('how a notification was settled', () => {
  const settled = { actionable: true, resolvedAt: '2026-10-02T10:00:00.000Z', resolution: 'committed', resolvedBy: { id: 'u1', name: 'Chris', email: null } } as NotificationRecordItem;

  it('names the decision and who made it', () => {
    setLocale('en');
    expect(resolutionText(settled)).toBe('Committed by Chris');
    expect(resolutionText({ ...settled, resolution: 'returned', resolvedBy: null })).toBe('Returned');
    setLocale('zh-CN');
    expect(resolutionText(settled)).toBe('已承诺 · Chris');
    expect(resolutionText({ ...settled, resolution: 'returned', resolvedBy: null })).toBe('已退回');
  });

  it('says nothing for a notification that asked for nothing, and names a decision it does not know as it is named', () => {
    setLocale('zh-CN');
    expect(resolutionText({ ...settled, actionable: false })).toBeNull();
    expect(resolutionText({ ...settled, resolvedAt: null })).toBeNull();
    expect(resolutionText({ ...settled, resolution: 'archived' })).toBe('Archived · Chris');
  });
});
