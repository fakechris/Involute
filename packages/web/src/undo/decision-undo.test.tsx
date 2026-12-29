import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ISSUE_UPDATE_MUTATION } from '../board/queries';
import { WORK_REJECT_MUTATION, WORK_RESTORE_MUTATION, WORK_REVIEW_MUTATION } from '../work/queries';
import { DecisionUndoHost } from './DecisionUndoHost';
import { recordReviewGesture } from './review-gesture';
import { announceGesture, recordCommitGesture, recordDecisionGesture, recordFinalDecision, redoStatusGesture, registerCommitUndoApply, resetStatusUndo, undoStatusGesture } from './status-undo';
import { StatusUndoToast } from './StatusUndoToast';

const mutations = new Map<unknown, ReturnType<typeof vi.fn>>();
const mutationFor = (document: unknown) => {
  if (!mutations.has(document)) mutations.set(document, vi.fn());
  return mutations.get(document)!;
};
vi.mock('@apollo/client/react', () => ({ useMutation: (document: unknown) => [mutationFor(document), { loading: false }] }));

const commit = { issueId: 'i-34', identifier: 'APP-34', acceptance: 'x', assigneeId: 'u1', phase: 'committed' as const, priority: null, revision: 2 };
const undoCommit = vi.fn(async () => ({ applied: [], conflicts: [] }));

beforeEach(() => {
  resetStatusUndo();
  mutations.clear();
  undoCommit.mockClear();
  render(<><DecisionUndoHost /><StatusUndoToast /></>);
  registerCommitUndoApply(undoCommit);
});
afterEach(cleanup);

const undo = () => act(() => undoStatusGesture());
const redo = () => act(() => redoStatusGesture());

describe('undo takes back the last decision', () => {
  it('restores the proposal just declined, not the one committed before it, and can decline it again', async () => {
    mutationFor(WORK_RESTORE_MUTATION).mockResolvedValue({ data: { workRestore: { success: true, issue: { id: 'i-33', revision: 5 } } } });
    mutationFor(WORK_REJECT_MUTATION).mockResolvedValue({ data: { workReject: { success: true, issue: { id: 'i-33', identifier: 'APP-33', revision: 6, commitmentStatus: 'REJECTED' } } } });
    act(() => recordCommitGesture([commit]));
    act(() => recordDecisionGesture([{ issueId: 'i-33', identifier: 'APP-33', decision: 'DECLINED', phase: 'decided', revision: 4, resolution: 'WONT_DO', reason: 'Not now' }]));
    expect(screen.getByRole('status')).toHaveTextContent('APP-33 declined');

    await undo();
    expect(mutationFor(WORK_RESTORE_MUTATION)).toHaveBeenCalledWith({ variables: { id: 'i-33', expectedRevision: 4, reason: 'Decline undone' } });
    expect(undoCommit).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('APP-33 returned to candidates');

    await redo();
    expect(mutationFor(WORK_REJECT_MUTATION)).toHaveBeenCalledWith({ variables: { id: 'i-33', input: { expectedRevision: 5, resolution: 'WONT_DO', reason: 'Not now' } } });
  });

  it('keeps the decision when the server cannot be reached, so the next undo is still about it', async () => {
    mutationFor(WORK_RESTORE_MUTATION).mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValue({ data: { workRestore: { success: true, issue: { id: 'i-33', revision: 5 } } } });
    act(() => recordCommitGesture([commit]));
    act(() => recordDecisionGesture([{ issueId: 'i-33', identifier: 'APP-33', decision: 'DECLINED', phase: 'decided', revision: 4, resolution: 'WONT_DO' }]));
    await undo();
    expect(screen.getByRole('status')).toHaveTextContent('Could not reach the server; try again.');

    await undo();
    expect(mutationFor(WORK_RESTORE_MUTATION)).toHaveBeenCalledTimes(2);
    expect(undoCommit).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('APP-33 returned to candidates');
  });

  it.each([
    ['ACCEPTED', 'APP-16 accepted'],
    ['REJECTED', 'APP-16 returned for changes'],
  ] as const)('puts work back in review after %s', async (decision, message) => {
    mutationFor(ISSUE_UPDATE_MUTATION).mockResolvedValue({ data: { issueUpdate: { success: true, issue: { id: 'i-16', identifier: 'APP-16', revision: 9 } } } });
    mutationFor(WORK_REVIEW_MUTATION).mockResolvedValue({ data: { workReview: { success: true, issue: { id: 'i-16', identifier: 'APP-16', revision: 10 }, decision: null } } });
    act(() => recordReviewGesture([{ review: { success: true, issue: { id: 'i-16', identifier: 'APP-16', revision: 8 }, decision: null, undoStateId: 'state-review' }, decision, maxComments: 100, reason: 'Because' }]));
    expect(screen.getByRole('status')).toHaveTextContent(message);

    await undo();
    expect(mutationFor(ISSUE_UPDATE_MUTATION)).toHaveBeenCalledWith({ variables: { id: 'i-16', input: { stateId: 'state-review', expectedRevision: 8 } } });
    expect(screen.getByRole('status')).toHaveTextContent('APP-16 back in review');

    // Redo is the same decision again, with its reason, not a bare status change.
    await redo();
    expect(mutationFor(WORK_REVIEW_MUTATION)).toHaveBeenCalledWith({ variables: { id: 'i-16', input: { decision, expectedRevision: 9, maxComments: 100, reason: 'Because' } } });
  });

  it('says which item could not be taken back when it changed since', async () => {
    mutationFor(ISSUE_UPDATE_MUTATION).mockResolvedValue({ data: { issueUpdate: { success: false, issue: null, message: 'Work revision does not match expected_revision.' } } });
    act(() => recordReviewGesture([{ review: { success: true, issue: { id: 'i-16', identifier: 'APP-16', revision: 8 }, decision: null, undoStateId: 'state-review' }, decision: 'ACCEPTED' }]));
    await undo();
    expect(screen.getByRole('status')).toHaveTextContent('Could not change APP-16.');
  });

  it('says a decision stands instead of undoing the one before it', async () => {
    act(() => recordCommitGesture([commit]));
    act(() => recordFinalDecision('Contract change approved.'));
    expect(screen.getByRole('status')).toHaveTextContent('Contract change approved. Undo does not take this back.');
    expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();

    await undo();
    expect(undoCommit).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Undo does not take this back');
    // Asked again, the person means the one before.
    await undo();
    await waitFor(() => expect(undoCommit).toHaveBeenCalled());
  });

  it('says a delivery package stands: its units were decided with it', () => {
    act(() => recordReviewGesture([{ review: { success: true, issue: { id: 'i-1', identifier: 'APP-1', revision: 3 }, decision: null, undoStateId: null }, decision: 'ACCEPTED' }]));
    expect(screen.getByRole('status')).toHaveTextContent('APP-1 accepted, with its implementation units. Undo does not take this back.');
  });

  it('keeps a decision the page already shows quiet until the person moves on (INV-1092)', () => {
    let id: string | null = null;
    act(() => { id = recordDecisionGesture([{ issueId: 'i-35', identifier: 'APP-35', decision: 'ACCEPTED', phase: 'decided', revision: 4, reviewStateId: 's-review' }], { quiet: true }); });
    expect(id).not.toBeNull();
    expect(screen.queryByText('APP-35 accepted')).toBeNull();
    act(() => announceGesture(id!));
    expect(screen.getByRole('status')).toHaveTextContent('APP-35 accepted');
  });
});
