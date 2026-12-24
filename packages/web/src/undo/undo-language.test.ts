import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { IssueSummary } from '../board/types';
import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { fieldChange, formatFieldChanges, type FieldUndoChange } from './field-gesture';
import {
  formatCommentGesture,
  formatCommitGesture,
  formatDeleteGesture,
  formatLinkGesture,
  formatStatusMove,
  formatStatusToast,
  getStatusUndoSnapshot,
  recordDeleteGesture,
  recordFieldGesture,
  redoStatusGesture,
  registerDeleteUndoApply,
  resetStatusUndo,
  undoStatusGesture,
  type CommentUndoEntry,
  type CommitUndoEntry,
  type DeleteUndoEntry,
  type LinkUndoEntry,
  type StatusUndoEntry,
} from './status-undo';

// INV-3480: the undo toasts are read from the message catalogs. English stays
// word for word as it was; Chinese reads as Chinese.

const issue = {
  id: 'issue-1',
  identifier: 'INV-1',
  revision: 1,
  title: 'Backlog item',
  priority: 0,
  state: { id: 'state-backlog', name: 'Backlog', type: 'BACKLOG' },
  labels: { nodes: [{ id: 'label-task', name: 'task' }] },
} as unknown as IssueSummary;

const statusEntry: StatusUndoEntry = {
  id: 'entry-1',
  changes: [
    {
      issueId: 'issue-1',
      identifier: 'INV-1',
      stateId: 'state-ready',
      stateName: 'Ready',
      previousStateId: 'state-backlog',
      previousStateName: 'Backlog',
      revision: 2,
    },
  ],
};

beforeEach(() => {
  resetStatusUndo();
  setLocale('en');
});

afterEach(() => {
  resetStatusUndo();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

describe('field gesture toasts in Chinese', () => {
  it('keeps the English wording word for word', () => {
    const change = fieldChange(issue, { priority: 1, labelIds: ['label-bug'] }, 2, { labelNames: () => ['Bug'] });
    expect(change?.summary).toBe('priority set to Urgent, labels set to Bug');
    expect(formatStatusMove(statusEntry)).toBe('INV-1 moved to Ready');

    const comment: CommentUndoEntry = {
      id: 'entry-c',
      comments: [{ commentId: 'c1', issueId: 'issue-1', issueIdentifier: 'INV-1', body: 'hi', parentCommentId: null, phase: 'deleted' }],
    };
    expect(formatCommentGesture(comment)).toBe('Comment on INV-1 deleted');
  });

  it('says a field gesture in Chinese, with its reverse', () => {
    setLocale('zh-CN');
    const change = fieldChange(issue, { priority: 1, labelIds: ['label-bug'] }, 2, { labelNames: () => ['缺陷'] });
    expect(change?.summary).toBe('优先级设为 紧急，标签设为 缺陷');
    expect(change?.reverseSummary).toContain('优先级设为 无优先级');
  });

  it('keeps a bulk gesture as one entry and names the first three issues in Chinese', () => {
    setLocale('zh-CN');
    const changes = ['issue-1', 'issue-2', 'issue-3', 'issue-4'].flatMap((id) => {
      const change = fieldChange({ ...issue, id, identifier: id.toUpperCase() }, { assigneeId: null }, 2);
      return change ? [change] : [];
    });
    expect(formatFieldChanges(changes)).toBe('ISSUE-1, ISSUE-2, ISSUE-3 等 1 个：未指派');
  });
});

describe('status and gesture toasts in Chinese', () => {
  it('says moves, commits, deletes, comments and links in Chinese', () => {
    setLocale('zh-CN');
    expect(formatStatusMove(statusEntry)).toBe('INV-1 移到 Ready');

    const committed: CommitUndoEntry = {
      id: 'entry-2',
      items: [{ acceptance: '', assigneeId: null, identifier: 'INV-1', issueId: 'issue-1', phase: 'committed', priority: null, revision: 2 }],
    };
    expect(formatCommitGesture(committed)).toBe('INV-1 已承诺');
    expect(formatCommitGesture({ ...committed, items: [{ ...committed.items[0]!, phase: 'candidate' }] })).toBe('INV-1 已退回候选');

    const deletion: DeleteUndoEntry = {
      id: 'entry-3',
      deletions: [{ issueId: 'issue-1', identifier: 'INV-1', phase: 'deleted' }],
    };
    expect(formatDeleteGesture(deletion)).toBe('INV-1 已删除');
    expect(formatDeleteGesture({ id: 'entry-3', deletions: [{ ...deletion.deletions[0]!, phase: 'restored' }] })).toBe('INV-1 已恢复');
    expect(formatDeleteGesture({ id: 'entry-3', deletions: [{ ...deletion.deletions[0]!, phase: 'restored', origin: 'created' }] })).toBe('INV-1 已创建');

    const comment: CommentUndoEntry = {
      id: 'entry-4',
      comments: [{ commentId: 'c1', issueId: 'issue-1', issueIdentifier: 'INV-1', body: 'hi', parentCommentId: null, phase: 'deleted' }],
    };
    expect(formatCommentGesture(comment)).toBe('在 INV-1：已删除 1 条评论');
    expect(formatCommentGesture({ ...comment, comments: [{ ...comment.comments[0]!, phase: 'restored' }] })).toBe('在 INV-1：已作为新评论重新发布 1 条评论');
    expect(
      formatCommentGesture({
        id: 'entry-4',
        comments: [comment.comments[0]!, { ...comment.comments[0]!, issueIdentifier: 'INV-2' }],
      }),
    ).toBe('在 2 个条目：已删除 2 条评论');

    const link: LinkUndoEntry = {
      id: 'entry-5',
      links: [{ linkId: 'l1', fromId: 'a', toId: 'b', type: 'BLOCKS', summary: 'INV-2 blocked by INV-42', issueIds: ['a', 'b'], phase: 'linked' }],
    };
    expect(formatLinkGesture(link)).toBe('已添加 INV-2 blocked by INV-42');
    expect(formatLinkGesture({ ...link, links: [{ ...link.links[0]!, phase: 'unlinked' }] })).toBe('已移除 INV-2 blocked by INV-42');
  });

  it('says a conflict and an empty stack in Chinese', async () => {
    setLocale('zh-CN');
    expect(formatStatusToast({ entry: statusEntry, action: 'undo', conflicts: ['INV-1'] })).toBe(
      'INV-1 移到 Ready 无法更改 INV-1。',
    );

    await undoStatusGesture();
    expect(getStatusUndoSnapshot().toast?.message).toBe('没有可撤销的操作');

    await redoStatusGesture();
    expect(getStatusUndoSnapshot().toast?.message).toBe('没有可重做的操作');
  });

  it('says when undo is not ready or the server could not be reached, in Chinese', async () => {
    setLocale('zh-CN');
    const field: FieldUndoChange = {
      issueId: 'issue-1',
      identifier: 'INV-1',
      after: {},
      before: {},
      revision: 2,
      summary: '已更新',
      reverseSummary: '已更新',
    };
    recordFieldGesture([field]);
    await undoStatusGesture();
    expect(getStatusUndoSnapshot().toast?.message).toBe('撤销尚未就绪');

    resetStatusUndo();
    registerDeleteUndoApply(async (items) => ({
      applied: [],
      conflicts: [],
      retryable: items.map((item) => item.issueId),
    }));
    recordDeleteGesture([{ issueId: 'issue-1', identifier: 'INV-1', phase: 'deleted' }]);
    await undoStatusGesture();
    expect(getStatusUndoSnapshot().toast?.message).toBe('无法连接服务端，请重试。');
  });
});
