import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { reproducibilityOptions } from '../board/reproducibility';
import { severityLabel, severityOptions } from '../board/severity';
import { describeSla } from '../board/sla-text';
import { formatNotificationType } from '../work/notification-labels';
import { resolutionLabel, resolutionOptions } from '../work/resolution';
import { groupRelations, relationSummary, ADDABLE_RELATIONS } from '../work/relations';
import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from './locale';
import { t } from './messages';
import { stateLabel } from './state-label';
import { kindBadgeLabel, kindLabel, priorityLabel, workTypeLabel } from './work-labels';

// INV-3479: the words that name one thing everywhere — priorities, kinds,
// types, states, severities, resolutions, relations, notifications — read in
// the language the app shows, and stay exactly as before in English.

afterEach(() => {
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

describe('labels in English', () => {
  it('name priorities, kinds, types and states as they were spelled', () => {
    expect([priorityLabel(0), priorityLabel(1), priorityLabel(2), priorityLabel(3), priorityLabel(4)]).toEqual(['No priority', 'Urgent', 'High', 'Medium', 'Low']);
    expect(priorityLabel(7)).toBe('Priority 7');
    expect(priorityLabel(null)).toBe('No priority');
    expect(kindLabel('EPIC')).toBe('Epic');
    expect(kindBadgeLabel('PROJECT')).toBe('PROJECT');
    expect(workTypeLabel('Bug')).toBe('Bug');
    expect(workTypeLabel('incident')).toBe('Incident');
    expect(stateLabel({ name: 'In Progress', type: 'STARTED' })).toBe('In Progress');
    expect(formatNotificationType('work.committed')).toBe('Candidate committed');
    expect(formatNotificationType('some.new_kind')).toBe('Some New_kind');
    // Types that used to be named by their parts ("Comment Mentioned").
    expect(formatNotificationType('comment.mentioned')).toBe('Mentioned in a comment');
  });

  it('keep a name the team chose and one the app does not know', () => {
    expect(stateLabel({ name: 'Building', type: 'STARTED' })).toBe('Building');
    expect(stateLabel({ name: 'Legacy', type: 'ARCHIVED' })).toBe('Legacy');
    expect(stateLabel({ name: 'No type' })).toBe('No type');
    expect(kindLabel('OTHER')).toBe('OTHER');
    expect(workTypeLabel('Chore')).toBe('Chore');
    expect(severityLabel('SEV4' as never)).toBe('SEV4');
    expect(resolutionLabel('SOMETHING_ELSE')).toBe('SOMETHING_ELSE');
    expect(resolutionLabel(null)).toBeNull();
  });
});

describe('labels in Chinese', () => {
  beforeEach(() => setLocale('zh-CN'));

  it('name priorities, kinds, types and states in Chinese', () => {
    expect([priorityLabel(0), priorityLabel(1), priorityLabel(2), priorityLabel(3), priorityLabel(4)]).toEqual(['无优先级', '紧急', '高', '中', '低']);
    expect(priorityLabel(7)).toBe('优先级 7');
    expect(kindLabel('MILESTONE')).toBe('里程碑');
    expect(kindBadgeLabel('PROJECT')).toBe('项目');
    expect(workTypeLabel('Research')).toBe('调研');
    expect(stateLabel({ name: 'Ready', type: 'UNSTARTED' })).toBe('就绪');
    expect(stateLabel({ name: 'Done', type: 'COMPLETED' })).toBe('已完成');
  });

  it('keep a name the team chose, in any language', () => {
    expect(stateLabel({ name: 'Building', type: 'STARTED' })).toBe('Building');
    expect(workTypeLabel('Chore')).toBe('Chore');
    expect(kindLabel('OTHER')).toBe('OTHER');
  });

  it('name severities, how often a bug shows up, and resolutions', () => {
    expect(severityOptions().map((option) => option.label)).toEqual(['SEV1 严重', 'SEV2 主要', 'SEV3 轻微']);
    expect(severityLabel('SEV1')).toBe('SEV1 严重');
    expect(severityLabel(null)).toBe('无严重度');
    expect(reproducibilityOptions().map((option) => option.label)).toEqual(['总是', '有时', '仅一次']);
    expect(resolutionOptions().map((option) => option.label)).toEqual(['不做', '无效（不是真实问题）', '重复', '无法复现', '已过时', '已在别处完成']);
    expect(resolutionLabel('WONT_DO')).toBe('不做');
  });

  it('name notification types', () => {
    expect(formatNotificationType('work.committed')).toBe('候选已承诺');
    expect(formatNotificationType('work.rejected')).toBe('候选已拒绝');
    expect(formatNotificationType('bug.sla_breached')).toBe('缺陷时限已超期');
    expect(formatNotificationType('comment.mentioned')).toBe('评论中提到了你');
    expect(formatNotificationType('incident.declared')).toBe('已申报事故');
    expect(formatNotificationType('some.new_kind')).toBe('Some New_kind');
  });

  it('say what a batch left alone, why it stayed open, and how one item is cancelled', () => {
    expect(t('board.bulk.skipped', { identifier: 'INV-1', reason: t('board.bulk.reasonActiveClaim') })).toBe('INV-1：有生效的认领');
    expect(t('board.bulk.keptOpen', { items: 'INV-1：有生效的认领' })).toBe('这些条目保持打开 — INV-1：有生效的认领');
    expect(t('close.title.one', { identifier: 'INV-12' })).toBe('取消 INV-12');
    expect(t('board.page.notOnBoard', { identifier: 'INV-7' })).toBe('INV-7 不在这个看板上。');
  });

  it('name relation groups, and keep the undo bar in English as before', () => {
    const links = [
      { id: 'link-1', type: 'BLOCKS' as const, from: { id: 'inv-2', identifier: 'INV-2' }, to: { id: 'inv-1', identifier: 'INV-1' } },
      { id: 'link-2', type: 'DERIVED_FROM' as const, from: { id: 'inv-1', identifier: 'INV-1' }, to: { id: 'inv-3', identifier: 'INV-3' } },
    ];
    expect(groupRelations('inv-1', links as never).map((group) => group.label)).toEqual(['阻塞它的', '派生自']);
    expect(relationSummary('INV-1', ADDABLE_RELATIONS[0]!, 'INV-9')).toBe('INV-1 blocked by INV-9');
  });

  it('describe a time limit with Chinese units', () => {
    expect(describeSla({ status: 'ON_TRACK', remainingMs: 5 * 3_600_000, dueAt: null, budgetHours: 24 })).toBe('时限剩余 5 小时');
    expect(describeSla({ status: 'BREACHED', remainingMs: -2 * 3_600_000, dueAt: null, budgetHours: 24 })).toBe('时限已超期 2 小时');
  });
});
