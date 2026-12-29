import { describe, expect, it } from 'vitest';

import { decisionPath, decisionRef, findDecision, notificationPath } from './decision-address';
import type { AttentionKind } from './types';

const item = (kind: AttentionKind, id: string, identifier: string | null) => ({ id: `${kind}:${id}`, kind, work: identifier ? { id: `work-${identifier}`, identifier } : null });
const review = item('WORK_REVIEW', 'r', 'INV-20');
const change = item('CONTRACT_AMENDMENT', 'a', 'INV-20');
const ops = item('OPS', 'hook', null);

describe('the address of a decision (INV-1092)', () => {
  it('names the work, in any case, or by the id an email holds', () => {
    expect(findDecision([ops, review], 'INV-20')).toBe(review);
    expect(findDecision([ops, review], 'inv-20')).toBe(review);
    expect(findDecision([ops, review], 'work-INV-20')).toBe(review);
    expect(findDecision([ops, review], 'INV-2')).toBeNull();
    expect(decisionPath(decisionRef(review, [ops, review]))).toBe('/todo/INV-20');
  });

  it('opens the decision to make first when two wait on the same work, and gives the other its own address', () => {
    const items = [review, change];
    expect(findDecision(items, 'INV-20')).toBe(change);
    expect(decisionRef(change, items)).toBe('INV-20');
    expect(decisionRef(review, items)).toBe('WORK_REVIEW:r');
    expect(findDecision(items, 'WORK_REVIEW:r')).toBe(review);
  });

  it('goes by its own id when it is not about work', () => {
    expect(decisionRef(ops, [ops])).toBe('OPS:hook');
    expect(findDecision([ops], 'OPS:hook')).toBe(ops);
  });

  it('leads a notification to the decision while it waits, then to the work', () => {
    const work = { id: 'w1', identifier: 'INV-7' };
    expect(notificationPath({ type: 'run.completed', actionable: true, resolvedAt: null, work })).toBe('/todo/INV-7');
    expect(notificationPath({ type: 'run.completed', actionable: true, resolvedAt: '2026-10-01T09:00:00.000Z', work })).toBe('/work/w1');
    expect(notificationPath({ type: 'work.accepted', actionable: false, work })).toBe('/work/w1');
    expect(notificationPath({ type: 'attention.digest', work: null })).toBe('/todo');
    expect(notificationPath({ type: 'ops.github.dead_letter', work: null })).toBeNull();
  });
});
