import { HandoffCard } from '../components/HandoffCard';
import { WorkSchedulePanel } from '../components/WorkSchedulePanel';
import { isBugIssue, resolutionLabel, supersededPrefill, useCloseReason, type WorkResolution } from '../components/CloseReasonDialog';
import { useMutation, useQuery } from '@apollo/client/react';
import { DeliverySection } from '../components/DeliveryPanel';
import { WorkLinks } from '../components/WorkLinks';
import { PullRequestList } from '../components/PullRequestLinks';
import { ISSUE_UNDO_APPLIED_EVENT, type IssueUndoAppliedDetail } from '../undo/FieldUndoHost';
import { fieldChange } from '../undo/field-gesture';
import { recordCommentGesture, recordDeleteGesture, recordFieldGesture } from '../undo/status-undo';
import { COMMENTS_CHANGED_EVENT, type CommentsChangedDetail } from '../undo/CommentUndoHost';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { isWorkIdentifier } from '../work/work-reference';

import {
  AGENT_REQUEST_ANSWER_MUTATION,
  COMMENT_DELETE_MUTATION,
  COMMENT_CREATE_MUTATION,
  ISSUE_DELETE_MUTATION,
  ISSUE_PAGE_QUERY,
  ISSUE_UPDATE_MUTATION,
  PROJECTS_QUERY,
  CYCLES_QUERY,
} from '../board/queries';
import type {
  AgentRequestSummary,
  CommentDeleteMutationData,
  CommentDeleteMutationVariables,
  CommentCreateMutationData,
  CommentCreateMutationVariables,
  IssueDeleteMutationData,
  IssueDeleteMutationVariables,
  IssuePageQueryData,
  IssuePageQueryVariables,
  IssueSummary,
  IssueUpdateMutationData,
  IssueUpdateMutationVariables,
  CommentSummary,
  ProjectsQueryData,
  ProjectsQueryVariables,
  CyclesQueryData,
  CyclesQueryVariables,
  FieldValue,
} from '../board/types';
import { ActorBadge } from '../components/ActorBadge';
import { ContractSection, type ContractValues } from '../components/ContractSection';
import { useContractAmendmentDecisions } from '../components/ContractAmendmentPanel';
import { IssueRelations } from '../components/IssueRelations';
import { IssueNeighbourhood } from '../components/graph/IssueNeighbourhood';
import { NeedInfoControl, NeedInfoWithdrawButton } from '../components/NeedInfoControl';
import { AddSubIssueButton } from '../components/AddSubIssueButton';
import { BugSlaBadge, FollowUpDeadlineBadge } from '../components/BugSlaBadge';
import { ClaimControl } from '../components/ClaimControl';
import { IssueTimeline } from '../components/IssueTimeline';
import { WorkStructureEditor } from '../components/WorkStructureEditor';
import { IncidentTimesPanel } from '../components/IncidentTimesPanel';
import { IssueFieldsPanel } from '../components/IssueFieldsPanel';
import { toggleLabelId } from '../work/labels';
import { mergeIssueWithPreservedComments } from '../board/utils';
import { BootstrapErrorNotice } from '../components/BootstrapErrorNotice';
import { isAuthenticationError } from '../lib/apollo';
import { getBoardBootstrapErrorMessage } from '../lib/load-errors';
import { isRateLimitError, saveFailureMessage } from '../lib/rate-limit';
import { fetchSessionState, type SessionViewer } from '../lib/session';
import { writeStoredShellIssue } from '../lib/app-shell-state';
import { IcoChevL, IcoChevR, IcoCopy, IcoMore, IcoLink, IcoClose } from '../components/Icons';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { BugCaptureSection } from '../components/BugCaptureSection';
import { WorkFiles } from '../components/WorkFiles';
import { Avatar, Btn } from '../components/Primitives';
import { RichTextEditor } from '../components/RichTextEditor';
import { Select } from '../components/controls';
import { PageBody, PageHeader } from '../components/layout';
import { EmptyState, LoadingState } from '../components/status';
import { IssueUpdateRefused, RefusalNotice, nextFor, type ShownRefusal } from '../components/RefusalNotice';

const ERROR_MESSAGE = 'We could not save the issue changes. Please try again.';

const CONFLICT_MESSAGE = 'The issue changed while you were editing. The latest version was reloaded; review it and retry.';
const ISSUE_DELETE_ERROR_MESSAGE = 'We could not delete the issue. Please try again.';
const COMMENT_DELETE_ERROR_MESSAGE = 'We could not delete the comment. Please try again.';

/** Group requests into hand-off chains (root first, then by hop). The server returns whole chains for the newest requests, so a missing root is a defect, flagged below. */
function groupChains(requests: AgentRequestSummary[]): AgentRequestSummary[][] {
  const byRoot = new Map<string, AgentRequestSummary[]>();
  for (const request of requests) {
    const root = request.rootRequestId ?? request.id;
    byRoot.set(root, [...(byRoot.get(root) ?? []), request]);
  }
  return [...byRoot.values()].map((chain) => [...chain].sort((a, b) => a.hopCount - b.hopCount));
}

export function IssuePage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { id } = useParams();
  const { data: liveData, previousData, error, loading, refetch } = useQuery<IssuePageQueryData, IssuePageQueryVariables>(ISSUE_PAGE_QUERY, {
    skip: !id,
    variables: {
      id: id ?? '',
    },
  });
  // When the session ends while the page is open, keep showing what was loaded,
  // with any draft, beside the session-ended notice (INV-2143, like the board).
  const keptIssue = previousData?.issue ?? null;
  const keepAfterSignOut = isAuthenticationError(error) && Boolean(keptIssue) && (keptIssue?.id === id || keptIssue?.identifier === id);
  const data = liveData ?? (keepAfterSignOut ? previousData : undefined);
  const [runIssueUpdate] = useMutation<IssueUpdateMutationData, IssueUpdateMutationVariables>(
    ISSUE_UPDATE_MUTATION,
  );
  const [runCommentCreate] = useMutation<CommentCreateMutationData, CommentCreateMutationVariables>(
    COMMENT_CREATE_MUTATION,
  );
  const [runIssueDelete] = useMutation<IssueDeleteMutationData, IssueDeleteMutationVariables>(
    ISSUE_DELETE_MUTATION,
  );
  const [runCommentDelete] = useMutation<CommentDeleteMutationData, CommentDeleteMutationVariables>(
    COMMENT_DELETE_MUTATION,
  );

  const amendmentDecisions = useContractAmendmentDecisions(() => refetch());

  const teamId = data?.issue?.team.id ?? '';
  const [runAgentRequestAnswer] = useMutation<{ agentRequestAnswer: { success: boolean } }, { input: { body: string; overrideReason?: string | null; requestId: string } }>(AGENT_REQUEST_ANSWER_MUTATION);
  // Who is looking: decides whether a request row offers "Answer" (INV-596).
  const [sessionViewer, setSessionViewer] = useState<SessionViewer | null>(null);
  useEffect(() => { fetchSessionState().then((s) => setSessionViewer(s.viewer)).catch(() => setSessionViewer(null)); }, []);
  const [answeringRequestId, setAnsweringRequestId] = useState<string | null>(null);
  const [answerBody, setAnswerBody] = useState('');
  const [answerOverride, setAnswerOverride] = useState('');
  const [answerError, setAnswerError] = useState<string | null>(null);
  const { data: cyclesData } = useQuery<CyclesQueryData, CyclesQueryVariables>(CYCLES_QUERY, {
    skip: !teamId,
    variables: { teamId },
  });

  const [localIssue, setLocalIssue] = useState<IssueSummary | null>(null);
  // An undo/redo posted a comment again or deleted one on this issue.
  useEffect(() => {
    const onComments = (event: Event) => {
      const detail = (event as CustomEvent<CommentsChangedDetail>).detail;
      if (detail?.issueId !== id) return;
      setLocalIssue((current) => {
        if (!current) return current;
        const nodes = detail.posted
          ? [...current.comments.nodes.filter((comment) => comment.id !== detail.posted?.id), detail.posted]
          : current.comments.nodes.filter((comment) => comment.id !== detail.deletedCommentId);
        return { ...current, comments: { nodes } };
      });
    };
    window.addEventListener(COMMENTS_CHANGED_EVENT, onComments);
    return () => window.removeEventListener(COMMENTS_CHANGED_EVENT, onComments);
  }, [id]);

  // An undo/redo from anywhere rewrites this issue on the server: show that version.
  useEffect(() => {
    const onApplied = (event: Event) => {
      const detail = (event as CustomEvent<IssueUndoAppliedDetail>).detail;
      const mine = detail?.issues.find((issue) => issue.id === id);
      if (mine) setLocalIssue((current) => (current ? mergeIssueWithPreservedComments(current, mine) : mine));
      else if (detail?.issueIds.includes(id ?? '')) void refetch();
    };
    window.addEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
    return () => window.removeEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
  }, [id, refetch]);

  const [mutationError, setMutationError] = useState<string | null>(null);
  const [shownRefusal, setShownRefusal] = useState<ShownRefusal | null>(null);
  const [isSavingState, setIsSavingState] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const issueSnapshot = localIssue ?? data?.issue ?? null;

  // Local UI state (previously in IssueDetailDrawer)
  const [selectedStateId, setSelectedStateId] = useState('');
  const { askCloseReason, closeReasonDialog } = useCloseReason();
  const [title, setTitle] = useState(issueSnapshot?.title ?? '');
  const [description, setDescription] = useState('');
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const [commentBody, setCommentBody] = useState('');
  const isSavingTitleRef = useRef(false);
  const titleTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // The title draft follows the issue when its id or saved title changes — adjusted
  // during render, not in an effect (INV-1388). An effect ran after the first paint:
  // the field showed empty, and typing before the effect flushed was overwritten
  // by the saved title, so the edit was silently dropped.
  const [titleSource, setTitleSource] = useState({ id: issueSnapshot?.id, title: issueSnapshot?.title });
  if (titleSource.id !== issueSnapshot?.id || titleSource.title !== issueSnapshot?.title) {
    setTitleSource({ id: issueSnapshot?.id, title: issueSnapshot?.title });
    setTitle(issueSnapshot?.title ?? '');
    setIsEditingTitle(false);
  }

  useEffect(() => {
    setLocalIssue(data?.issue ?? null);
  }, [data?.issue]);

  useEffect(() => {
    const resolved = data?.issue;
    if (!id || !resolved) return;
    if (id === resolved.id) return;
    if (id.toUpperCase() === resolved.identifier.toUpperCase()) return;
    if (!isWorkIdentifier(id)) return;
    navigate(`/issue/${encodeURIComponent(resolved.identifier)}${location.search}${location.hash}`, { replace: true });
  }, [data?.issue, id, location.hash, location.search, navigate]);

  useEffect(() => {
    if (!issueSnapshot) {
      return;
    }

    writeStoredShellIssue(issueSnapshot);
  }, [issueSnapshot]);

  useEffect(() => {
    setSelectedStateId(issueSnapshot?.state.id ?? '');
  }, [issueSnapshot?.id, issueSnapshot?.state.id]);

  useEffect(() => {
    const el = titleTextareaRef.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = `${Math.max(el.scrollHeight, 40)}px`;
  }, [title, issueSnapshot?.id]);

  useEffect(() => {
    setDescription(issueSnapshot?.description ?? '');
  }, [issueSnapshot?.id, issueSnapshot?.description]);

  useEffect(() => {
    setSelectedLabelIds(issueSnapshot?.labels.nodes.map((l) => l.id) ?? []);
  }, [issueSnapshot?.id, issueSnapshot?.labels]);

  useEffect(() => {
    setSelectedAssigneeId(issueSnapshot?.assignee?.id ?? '');
  }, [issueSnapshot?.id, issueSnapshot?.assignee?.id]);

  useEffect(() => {
    setCommentBody('');
  }, [issueSnapshot?.id]);

  const selectedTeam = useMemo(() => {
    if (!issueSnapshot) {
      return null;
    }

    const teamStates = issueSnapshot.team.states ?? { nodes: [] };

    return {
      id: issueSnapshot.team.id,
      key: issueSnapshot.team.key,
      name: issueSnapshot.team.name ?? issueSnapshot.team.key,
      states: teamStates,
    };
  }, [issueSnapshot]);

  const states = useMemo(() => selectedTeam?.states.nodes ?? [], [selectedTeam]);
  const reviewStateId = states.find((state) => state.type === 'REVIEW')?.id ?? null;
  const comments = useMemo(
    () =>
      issueSnapshot
        ? [...issueSnapshot.comments.nodes].sort(
            (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
          )
        : [],
    [issueSnapshot],
  );

  // --- Mutation handlers ---

  async function persistIssueUpdate(
    issue: IssueSummary,
    input: IssueUpdateMutationVariables['input'],
    applyOptimisticIssue: (current: IssueSummary) => IssueSummary,
  ): Promise<boolean> {
    const previousIssue = localIssue;
    const nextIssue = applyOptimisticIssue(issue);

    setMutationError(null);
    setIsSavingState(true);
    setLocalIssue(nextIssue);

    try {
      const result = await runIssueUpdate({
        variables: {
          id: issue.id,
          input: { ...input, expectedRevision: issue.revision },
        },
      });

      if (!result.data?.issueUpdate.success || !result.data.issueUpdate.issue) {
        throw new IssueUpdateRefused(result.data?.issueUpdate.message ?? null, result.data?.issueUpdate.next ?? null);
      }

      setLocalIssue((currentIssue) =>
        currentIssue
          ? mergeIssueWithPreservedComments(currentIssue, result.data!.issueUpdate.issue!)
          : result.data!.issueUpdate.issue!,
      );
      // One save is one undo entry, whatever fields it touched (INV-839).
      const change = fieldChange(issue, input, result.data.issueUpdate.issue.revision, {
        stateName: (id) => selectedTeam?.states.nodes.find((state) => state.id === id)?.name,
        userName: (id) => (id ? data?.users.nodes.find((user) => user.id === id)?.name ?? undefined : undefined),
        labelNames: (ids) => (data?.issueLabels.nodes ?? []).filter((label) => ids.includes(label.id)).map((label) => label.name),
      });
      if (change) recordFieldGesture([change]);
      return true;
    } catch (mutationIssue) {
      // Say why the server refused, when it said; otherwise assume a conflict.
      const reason = mutationIssue instanceof IssueUpdateRefused ? mutationIssue.reason : null;
      const next = mutationIssue instanceof IssueUpdateRefused ? mutationIssue.next : null;
      setShownRefusal(reason && next ? { message: reason, next } : null);
      // Refused for too many requests: say so, and do not spend another request refetching (INV-2406).
      if (isRateLimitError(mutationIssue)) {
        setLocalIssue(previousIssue);
        setMutationError(saveFailureMessage(mutationIssue, ERROR_MESSAGE));
        return false;
      }
      try {
        const refreshed = await refetch();
        setLocalIssue(refreshed.data?.issue ?? previousIssue);
        setMutationError(reason ?? CONFLICT_MESSAGE);
      } catch {
        setLocalIssue(previousIssue);
        setMutationError(reason ?? ERROR_MESSAGE);
      }
      return false;
    } finally {
      setIsSavingState(false);
    }
  }

  async function persistStateChange(issue: IssueSummary, stateId: string) {
    const state = selectedTeam?.states.nodes.find((item) => item.id === stateId) ?? null;

    if (!state || issue.state.id === stateId) {
      return;
    }
    // Canceling asks why first (INV-1118): a resolution, and a reason for a bug.
    let close: { resolution?: WorkResolution; reason?: string } = {};
    if (state.type === 'CANCELED' && issue.state.type !== 'CANCELED') {
      const answer = await askCloseReason({ title: `Cancel ${issue.identifier}`, needsReason: isBugIssue(issue), prefill: supersededPrefill(issue) });
      if (!answer) {
        setSelectedStateId(issue.state.id);
        return;
      }
      close = { resolution: answer.resolution, ...(answer.reason ? { reason: answer.reason } : {}) };
    }

    await persistIssueUpdate(issue, { stateId, ...close }, (current) => ({
      ...current,
      state,
    }));
  }

  async function persistTitleChange(issue: IssueSummary, nextTitle: string) {
    if (issue.title === nextTitle) {
      return;
    }

    await persistIssueUpdate(issue, { title: nextTitle }, (current) => ({
      ...current,
      title: nextTitle,
    }));
  }

  async function persistDescriptionChange(issue: IssueSummary, desc: string) {
    if ((issue.description ?? '') === desc) {
      return;
    }

    await persistIssueUpdate(issue, { description: desc }, (current) => ({
      ...current,
      description: desc,
    }));
  }

  async function persistContractChange(issue: IssueSummary, changes: ContractValues) {
    const saved = await persistIssueUpdate(issue, changes, (current) => ({ ...current, ...changes }));
    if (!saved) throw new Error('Contract not saved');
  }

  async function persistLabelsChange(issue: IssueSummary, labelIds: string[]) {
    const labels = data?.issueLabels.nodes ?? [];
    const nextLabels = labels.filter((label) => labelIds.includes(label.id));
    const currentLabelIds = issue.labels.nodes.map((label) => label.id).sort();
    const nextLabelIds = [...labelIds].sort();

    if (JSON.stringify(currentLabelIds) === JSON.stringify(nextLabelIds)) {
      return;
    }

    await persistIssueUpdate(issue, { labelIds }, (current) => ({
      ...current,
      labels: {
        nodes: nextLabels,
      },
    }));
  }

  async function persistAssigneeChange(issue: IssueSummary, assigneeId: string | null) {
    if ((issue.assignee?.id ?? null) === assigneeId) {
      return;
    }

    const users = data?.users.nodes ?? [];

    await persistIssueUpdate(issue, { assigneeId }, (current) => ({
      ...current,
      assignee: assigneeId ? users.find((user) => user.id === assigneeId) ?? null : null,
    }));
  }

  async function persistCommentCreate(issue: IssueSummary, body: string) {
    const trimmedBody = body.trim();

    if (!trimmedBody) {
      return;
    }

    setMutationError(null);
    setIsSavingState(true);

    try {
      const result = await runCommentCreate({
        variables: {
          input: {
            issueId: issue.id,
            body: trimmedBody,
          },
        },
      });

      if (!result.data?.commentCreate.success || !result.data.commentCreate.comment) {
        throw new Error('Comment mutation failed');
      }

      setLocalIssue((currentIssue) =>
        currentIssue
          ? {
              ...currentIssue,
              comments: {
                nodes: [...currentIssue.comments.nodes, result.data!.commentCreate.comment!].sort(
                  (left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
                ),
              },
            }
          : currentIssue,
      );
    } catch (mutationIssue) {
      setMutationError(saveFailureMessage(mutationIssue, ERROR_MESSAGE));
      throw mutationIssue;
    } finally {
      setIsSavingState(false);
    }
  }

  async function persistIssueDelete(issue: IssueSummary) {
    setMutationError(null);
    setIsSavingState(true);

    try {
      const result = await runIssueDelete({
        variables: {
          id: issue.id,
        },
      });

      if (!result.data?.issueDelete.success || !result.data.issueDelete.issueId) {
        throw new Error('Delete issue mutation failed');
      }

      setLocalIssue(null);
      recordDeleteGesture([{ issueId: issue.id, identifier: issue.identifier, phase: 'deleted' }]);
      navigate('/');
    } catch {
      setMutationError(ISSUE_DELETE_ERROR_MESSAGE);
      throw new Error(ISSUE_DELETE_ERROR_MESSAGE);
    } finally {
      setIsSavingState(false);
    }
  }

  async function persistCommentDelete(issue: IssueSummary, commentId: string) {
    setMutationError(null);
    setIsSavingState(true);

    try {
      const result = await runCommentDelete({
        variables: {
          id: commentId,
        },
      });

      if (!result.data?.commentDelete.success || !result.data.commentDelete.commentId) {
        throw new Error('Delete comment mutation failed');
      }

      const deleted = issue.comments.nodes.find((comment) => comment.id === commentId);
      setLocalIssue((currentIssue) =>
        currentIssue
          ? {
              ...currentIssue,
              comments: {
                nodes: currentIssue.comments.nodes.filter((comment) => comment.id !== commentId),
              },
            }
          : currentIssue,
      );
      if (deleted) {
        recordCommentGesture([{ commentId, issueId: issue.id, issueIdentifier: issue.identifier, body: deleted.body, parentCommentId: null, phase: 'deleted' }]);
      }
    } catch {
      setMutationError(COMMENT_DELETE_ERROR_MESSAGE);
      throw new Error(COMMENT_DELETE_ERROR_MESSAGE);
    } finally {
      setIsSavingState(false);
    }
  }

  // --- Local helpers ---

  async function commitTitle() {
    if (isSavingTitleRef.current || !issueSnapshot) return;
    const nextTitle = title.trim();
    if (!nextTitle || nextTitle === issueSnapshot.title) {
      setTitle(issueSnapshot.title);
      return;
    }
    isSavingTitleRef.current = true;
    try {
      await persistTitleChange(issueSnapshot, nextTitle);
    } finally {
      isSavingTitleRef.current = false;
    }
  }

  async function commitDescription() {
    if (!issueSnapshot) return;
    if (description === (issueSnapshot.description ?? '')) return;
    await persistDescriptionChange(issueSnapshot, description);
  }

  function formatTimestamp(ts: string) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
  }

  function renderCommentAuthor(comment: CommentSummary) {
    return comment.user?.name ?? comment.user?.email ?? 'Unknown author';
  }

  function handleCopyLink() {
    void navigator.clipboard.writeText(window.location.href);
  }

  function confirmIssueDelete(): boolean {
    return window.confirm(`Delete ${issueSnapshot?.identifier}? You can undo this with ⌘Z until you reload the page.`);
  }

  function confirmCommentDelete(): boolean {
    return window.confirm('Delete this comment? You can undo this with ⌘Z until you reload the page; it comes back as a new comment.');
  }

  // --- Error / loading / not found ---

  if (error && !keepAfterSignOut) {
    const errorState = getBoardBootstrapErrorMessage(error);

    return (
      <main className="board-page board-page--state">
        <PageHeader title="Issue detail" />
        <PageBody>
          <BootstrapErrorNotice state={errorState} />
        </PageBody>
      </main>
    );
  }

  if (loading && !data) {
    return (
      <main className="board-page board-page--state">
        <PageHeader title="Issue detail" />
        <PageBody>
          <LoadingState>Loading issue…</LoadingState>
        </PageBody>
      </main>
    );
  }

  if (!issueSnapshot || !selectedTeam) {
    return (
      <main className="board-page board-page--state">
        <PageHeader title="Issue detail" />
        <PageBody>
          <EmptyState title="Issue not found." />
        </PageBody>
      </main>
    );
  }

  const activeIssue = issueSnapshot;
  const allLabels = (() => {
    const raw = data?.issueLabels.nodes ?? [];
    const namesSeen = new Set<string>();
    return raw.filter((l) => {
      if (namesSeen.has(l.name)) return false;
      namesSeen.add(l.name);
      return true;
    });
  })();
  const allUsers = data?.users.nodes ?? [];

  // --- Render ---

  return (
    <main className="issue-panel issue-panel--page" aria-label="Issue detail page">
      {closeReasonDialog}
      {/* ── Header ── */}
      <PageHeader
        back={(
          <>
            <Btn variant="ghost" icon={<IcoChevL size={12} />} onClick={() => navigate(-1)}>
              {selectedTeam.key}
            </Btn>
            {activeIssue.parent ? (
              <>
                <span className="page-header__crumb-sep" aria-hidden="true">
                  <IcoChevR size={10} />
                </span>
                <button
                  type="button"
                  onClick={() => navigate(`/issue/${activeIssue.parent!.id}`)}
                  className="mono issue-panel__crumb-link"
                  title={activeIssue.parent.title}
                >
                  {activeIssue.parent.identifier}
                </button>
              </>
            ) : null}
            <span className="page-header__crumb-sep" aria-hidden="true">
              <IcoChevR size={10} />
            </span>
          </>
        )}
        title={(
          <>
            <span className="mono issue-panel__crumb-id" aria-hidden="true">{activeIssue.identifier}</span>
            <span className="sr-only">Issue detail</span>
          </>
        )}
        hint={activeIssue.provenance ? (
          activeIssue.provenance.actor ? (
            <>
              proposed by{' '}
              <ActorBadge
                actor={activeIssue.provenance.actor}
                onSelect={(picked) => navigate(`/agents/${picked}`)}
              />
            </>
          ) : (
            <>
              proposed via{' '}
              {[
                activeIssue.provenance.source,
                activeIssue.provenance.surface,
                activeIssue.provenance.actorKind?.toLowerCase(),
              ]
                .filter(Boolean)
                .join(' · ') || 'an unidentified path'}
            </>
          )
        ) : undefined}
        actions={(
          <>
            <Btn variant="subtle" onClick={() => navigate(`/work/${activeIssue.id}`)}>
              Work context
            </Btn>
            <Btn variant="ghost" icon={<IcoChevL />} title="Back" aria-label="Back" onClick={() => navigate(-1)} />
            <Btn variant="ghost" icon={<IcoChevR />} title="Forward" aria-label="Forward" onClick={() => navigate(1)} />
            <div className="issue-panel__menu">
              <Btn variant="ghost" icon={<IcoMore />} title="More" onClick={() => setMoreMenuOpen(!moreMenuOpen)} />
              {moreMenuOpen && (
                <div className="issue-panel__menu-popover">
                  <button
                    type="button"
                    className="issue-panel__menu-item"
                    onClick={() => { setMoreMenuOpen(false); handleCopyLink(); }}
                  >
                    <IcoCopy size={12} /> Copy link
                  </button>
                  <button
                    type="button"
                    className="issue-panel__menu-item issue-panel__menu-item--danger"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      if (confirmIssueDelete()) {
                        void persistIssueDelete(activeIssue).catch(() => undefined);
                      }
                    }}
                  >
                    <IcoClose size={12} /> Delete issue
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      />

      {/* ── Body: two columns ── */}
      <div className="issue-panel__body">
        {/* Left column — main content */}
        <div className="issue-panel__main">
          <div className="issue-panel__content-wrap">
            {activeIssue.autoAccept?.accepted && activeIssue.state.type === 'COMPLETED' ? (
              // The Auto-Accept Gate closed this bug; a person can take it back (INV-1075).
              <div className="issue-panel__auto-accept" role="note" aria-label="Accepted automatically">
                <span>{activeIssue.autoAccept.reasons[0] ?? 'Accepted automatically after GitHub verified the fix.'}</span>
                {reviewStateId ? (
                  <Btn variant="subtle" size="sm" disabled={isSavingState} onClick={() => void persistStateChange(activeIssue, reviewStateId).catch(() => undefined)}>
                    Move back to In Review
                  </Btn>
                ) : null}
              </div>
            ) : null}
            {/* Title */}
            <textarea
              ref={titleTextareaRef}
              aria-label="Issue title"
              className="issue-panel__title-input"
              value={title}
              rows={1}
              disabled={isSavingState}
              onFocus={() => setIsEditingTitle(true)}
              onChange={(e) => setTitle(e.target.value)}
              onBlur={() => {
                setIsEditingTitle(false);
                void commitTitle().catch(() => undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  setIsEditingTitle(false);
                  void commitTitle().catch(() => undefined);
                }
              }}
            />

            {/* Description */}
            {isEditingDescription ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <RichTextEditor
                  value={description}
                  onChange={setDescription}
                  placeholder="Add a description…"
                  submitLabel="Save"
                  disabled={isSavingState}
                  ariaLabel="Issue description"
                  onSubmit={() => {
                    setIsEditingDescription(false);
                    void commitDescription().catch(() => undefined);
                  }}
                />
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    style={{
                      height: 26, padding: '0 12px', fontSize: 14, fontWeight: 500,
                      borderRadius: 'var(--r-2)', border: '1px solid var(--border)', cursor: 'pointer',
                      background: 'transparent', color: 'var(--fg-muted)',
                    }}
                    onClick={() => {
                      setDescription(issueSnapshot?.description ?? '');
                      setIsEditingDescription(false);
                    }}
                  >Cancel</button>
                </div>
              </div>
            ) : (
              <div
                style={{ position: 'relative', cursor: 'pointer', minHeight: 32 }}
                onClick={() => setIsEditingDescription(true)}
                role="button"
                tabIndex={0}
                aria-label="Edit description"
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setIsEditingDescription(true); }}
              >
                {activeIssue.supersededBy ? (
                  <p className="issue-panel__superseded" role="note">
                    {activeIssue.kind === 'DECISION' ? 'Overturned by' : 'Superseded by'}{' '}
                    <a href={`/issue/${encodeURIComponent(activeIssue.supersededBy.identifier)}`}>{activeIssue.supersededBy.identifier}</a>{' '}
                    {activeIssue.supersededBy.title}
                    {activeIssue.state.type !== 'CANCELED' ? ' — cancel it when you agree; the reason is prefilled.' : ''}
                  </p>
                ) : null}
                {description ? (
                  <MarkdownRenderer content={description} />
                ) : (
                  <span style={{ color: 'var(--fg-dim)', fontSize: 15 }}>Add a description…</span>
                )}
                <button
                  type="button"
                  style={{
                    position: 'absolute', top: 0, right: 0,
                    height: 22, padding: '0 8px', fontSize: 13, fontWeight: 500,
                    borderRadius: 'var(--r-2)', border: '1px solid var(--border)', cursor: 'pointer',
                    background: 'var(--bg-hover)', color: 'var(--fg-muted)',
                    opacity: 0.7,
                  }}
                  onClick={(e) => { e.stopPropagation(); setIsEditingDescription(true); }}
                >Edit</button>
              </div>
            )}

            {activeIssue.capture ? <BugCaptureSection capture={activeIssue.capture} /> : null}

            <ContractSection
              values={activeIssue}
              committed={activeIssue.commitmentStatus === 'COMMITTED'}
              saving={isSavingState}
              onSave={(changes) => persistContractChange(activeIssue, changes)}
              amendment={activeIssue.pendingContractAmendment ?? null}
              onAcceptAmendment={amendmentDecisions.accept}
              onRejectAmendment={amendmentDecisions.reject}
            />
            <div className="issue-panel__section">
              <h2>Claim</h2>
              <ClaimControl workId={activeIssue.id} claim={activeIssue.claim} />
            </div>

            {activeIssue.bugSla ? (
              <div className="issue-panel__section">
                <h2>Bug SLA</h2>
                <BugSlaBadge sla={activeIssue.bugSla} showMet />
              </div>
            ) : null}

            {activeIssue.followUpDeadline ? (
              <div className="issue-panel__section">
                <h2>Follow-up deadline</h2>
                <FollowUpDeadlineBadge deadline={activeIssue.followUpDeadline} showMet />
              </div>
            ) : null}

            {/* The neighbourhood: where this item sits, how its milestone is
                going, and what it waits on (INV-1496). */}
            <IssueNeighbourhood
              key={`neighbourhood-${activeIssue.id}`}
              issueId={activeIssue.id}
              issueIdentifier={activeIssue.identifier}
              issueRepository={activeIssue.repository}
              onOpen={(issueId) => navigate(`/issue/${issueId}`)}
            />

            {/* Parent issue */}
            {activeIssue.parent ? (
              <div className="issue-panel__section">
                <h2>Parent issue</h2>
                <button
                  type="button"
                  className="issue-children__row"
                  onClick={() => navigate(`/issue/${activeIssue.parent!.id}`)}
                  style={{ display: 'flex', gap: 6, padding: '4px 0', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--fg)', fontSize: 15 }}
                >
                  {activeIssue.parent.identifier} — {activeIssue.parent.title}
                </button>
              </div>
            ) : null}

            {/* Sub-issues; new ones are created already placed (INV-744) */}
            <div className="issue-panel__section">
              <h2>Sub-issues · {activeIssue.children.nodes.length}</h2>
              {activeIssue.children.nodes.length > 0 ? (
                <div className="issue-children" role="list">
                  {activeIssue.children.nodes.map((child) => (
                    <button
                      key={child.id}
                      type="button"
                      role="listitem"
                      className="issue-children__row"
                      onClick={() => navigate(`/issue/${child.id}`)}
                    >
                      <span className="issue-children__id">{child.identifier}</span>
                      <span aria-hidden="true" />
                      <span className="issue-children__title">{child.title}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <AddSubIssueButton issue={activeIssue} />
            </div>

            {/* Private files on the work (INV-1003): research reports and other material that never enters git. */}
            <WorkFiles workId={activeIssue.id} files={activeIssue.attachments ?? []} onChanged={() => void refetch()} />

            {/* Delivery authorization and changes awaiting approval (INV-1023): the same section as the work page. */}
            {/* What was delivered, where a person can open it (INV-1673). */}
            <WorkLinks key={`links-${activeIssue.id}`} workId={activeIssue.id} />

            <DeliverySection key={`delivery-${activeIssue.id}`} workId={activeIssue.id} compact />

            {/* Typed links: blockers, related, duplicates (INV-679). Same section as the board drawer. */}
            <IssueRelations key={activeIssue.id} issueId={activeIssue.id} onOpen={(issueId) => navigate(`/issue/${issueId}`)} />

            {/* Ask a named person for information (needinfo, INV-1119) */}
            <div className="issue-panel__section">
              <NeedInfoControl issueId={activeIssue.id} people={allUsers} viewer={sessionViewer} onChanged={() => void refetch()} />
            </div>

            {/* Requests to agents, grouped by hand-off chain (INV-589/593/597) */}
            {(activeIssue.agentRequests ?? []).length > 0 ? (
              <div className="issue-panel__section">
                <h2>Requests · {activeIssue.agentRequests!.length}</h2>
                {groupChains(activeIssue.agentRequests!).map((chain) => (
                  <div key={chain[0]!.id} className="issue-children" role="list" style={{ marginBottom: 10 }}>
                    {chain.map((request, index) => (
                      <div key={request.id} id={`request-${request.id}`} role="listitem" className="issue-children__row" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                        <span className="mono" style={{ fontSize: 11, color: 'var(--fg-faint)', minWidth: 44 }}>{request.needInfo ? 'question' : request.hopCount === 0 ? 'asked' : `handed on ${request.hopCount}×`}</span>
                        {index === 0 && request.hopCount > 0 ? (
                          <span style={{ fontSize: 12, color: 'var(--warn)' }} title="Earlier requests in this chain are not shown here">earlier requests not shown</span>
                        ) : null}
                        <ActorBadge actor={request.targetActor} onSelect={(picked) => navigate(`/agents/${picked}`)} />
                        <span className="mono" style={{ fontSize: 12, color: 'var(--fg-dim)' }}>{request.state}</span>
                        <span style={{ fontSize: 12, color: 'var(--fg-dim)' }} title={request.presenceDetail}>{request.presence}</span>
                        <span style={{ fontSize: 12, color: 'var(--fg-faint)' }} title="deadline">due {new Date(request.deadlineAt).toLocaleString()}</span>
                        {request.handedOffFromId ? (
                          <a href={`#request-${request.handedOffFromId}`} style={{ fontSize: 12 }}>← from previous</a>
                        ) : null}
                        {chain[index + 1] ? (
                          <a href={`#request-${chain[index + 1]!.id}`} style={{ fontSize: 12 }}>handed off →</a>
                        ) : null}
                        {request.answeredCommentId ? (
                          <a href={`#comment-${request.answeredCommentId}`} style={{ fontSize: 12 }}>answer</a>
                        ) : null}
                        {request.failureReason ? (
                          <span style={{ fontSize: 12, color: 'var(--fg-faint)' }}>{request.failureReason}</span>
                        ) : null}
                        {request.needInfo && request.body ? (
                          <span style={{ fontSize: 12, color: 'var(--fg-dim)', flexBasis: '100%' }}>
                            {request.requestedByActor?.name ?? 'Someone'} asked: {request.body}
                          </span>
                        ) : null}
                        {/* The hand-off card a delegation carries (INV-1583). */}
                        <HandoffCard handoff={request.handoff} />
                        <NeedInfoWithdrawButton request={request} viewer={sessionViewer} onChanged={() => void refetch()} />
                        {sessionViewer
                          && !['completed', 'failed', 'canceled'].includes(request.state)
                          && (request.targetActor.id === sessionViewer.id || sessionViewer.globalRole === 'ADMIN')
                          && answeringRequestId !== request.id ? (
                          <Btn variant="subtle" onClick={() => { setAnsweringRequestId(request.id); setAnswerBody(''); setAnswerOverride(''); setAnswerError(null); }}>
                            {request.targetActor.id === sessionViewer.id ? 'Answer' : 'Answer on their behalf'}
                          </Btn>
                        ) : null}
                        {answeringRequestId === request.id ? (
                          <form
                            style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%' }}
                            onSubmit={async (event) => {
                              event.preventDefault();
                              setAnswerError(null);
                              try {
                                const needsOverride = request.targetActor.id !== sessionViewer?.id;
                                const result = await runAgentRequestAnswer({ variables: { input: {
                                  body: answerBody,
                                  overrideReason: needsOverride ? answerOverride : null,
                                  requestId: request.id,
                                } } });
                                if (!result.data?.agentRequestAnswer.success) throw new Error('not completed');
                                setAnsweringRequestId(null);
                                await refetch();
                              } catch (e) {
                                setAnswerError(e instanceof Error ? e.message : 'Could not submit the answer.');
                              }
                            }}
                          >
                            <textarea
                              value={answerBody}
                              onChange={(e) => setAnswerBody(e.target.value)}
                              placeholder="Your answer. It is posted in the request's thread and completes the request."
                              rows={3}
                              style={{ width: '100%', font: 'inherit', padding: 6 }}
                            />
                            {request.targetActor.id !== sessionViewer?.id ? (
                              <input
                                value={answerOverride}
                                onChange={(e) => setAnswerOverride(e.target.value)}
                                placeholder="Why do you answer for them? This is recorded."
                                style={{ font: 'inherit', padding: 6 }}
                              />
                            ) : null}
                            {answerError ? <span style={{ color: 'var(--danger)', fontSize: 12 }}>{answerError}</span> : null}
                            <div style={{ display: 'flex', gap: 6 }}>
                              <Btn variant="subtle" onClick={() => setAnsweringRequestId(null)}>Cancel</Btn>
                              <button type="submit" className="ui-action" disabled={answerBody.trim().length === 0}>Post answer and complete</button>
                            </div>
                          </form>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            ) : null}

            {/* Activity: the server timeline with the page's comments (INV-1116) */}
            <IssueTimeline
              issueId={activeIssue.id}
              comments={comments}
              refreshKey={`${activeIssue.revision}:${activeIssue.updatedAt}:${comments.length}`}
              renderComment={(comment, star) => (
                <div id={`comment-${comment.id}`} className="issue-activity__comment">
                  <Avatar user={{ name: renderCommentAuthor(comment) }} size={22} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="issue-activity__comment-meta">
                      <ActorBadge
                        actor={comment.user}
                        onSelect={(picked) => navigate(`/agents/${picked}`)}
                      />
                      <span style={{ fontSize: 13, color: 'var(--fg-dim)' }}>
                        {formatTimestamp(comment.createdAt)}
                      </span>
                      <button
                        type="button"
                        className="discussion-entry__delete"
                        aria-label="Delete comment"
                        disabled={isSavingState}
                        onClick={() => {
                          if (!confirmCommentDelete()) return;
                          void persistCommentDelete(activeIssue, comment.id).catch(() => undefined);
                        }}
                      >
                        Delete
                      </button>
                      {star}
                    </div>
                    <MarkdownRenderer content={comment.body} />
                  </div>
                </div>
              )}
            />

            {/* Comment box */}
            <RichTextEditor
              value={commentBody}
              onChange={setCommentBody}
              placeholder="Leave a comment…"
              submitLabel="Comment"
              disabled={isSavingState}
              onSubmit={() => {
                if (!commentBody.trim() || !issueSnapshot) return;
                void persistCommentCreate(issueSnapshot, commentBody.trim()).then(() => setCommentBody(''));
              }}
            />
          </div>
        </div>

        {/* Right column — properties rail */}
        <aside className="issue-panel__rail" aria-label="Issue properties">
          <div className="issue-panel__section-title">Properties</div>

          {/* Status */}
          <div className="issue-panel__prop-row">
            <div className="issue-panel__prop-label">Status</div>
            <div className="issue-panel__prop-value">
              <Select
                aria-label="Issue state"
                variant="ghost"
                value={selectedStateId}
                disabled={isSavingState}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedStateId(next);
                  void persistStateChange(activeIssue, next).catch(() => undefined);
                }}
              >
                {states.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </Select>
            </div>
          </div>
          {activeIssue.resolution ? (
            <div className="issue-panel__prop-row">
              <div className="issue-panel__prop-label">Resolution</div>
              <div className="issue-panel__prop-value" aria-label="Resolution">{resolutionLabel(activeIssue.resolution)}</div>
            </div>
          ) : null}

          {/* Pull requests (INV-1703): what was delivered, one click from GitHub. */}
          {activeIssue.kind === 'ISSUE' || (activeIssue.pullRequests ?? []).length > 0 ? (
            <div className="issue-panel__prop-row issue-panel__prop-row--top">
              <div className="issue-panel__prop-label">Pull requests</div>
              <div className="issue-panel__prop-value">
                <PullRequestList pullRequests={activeIssue.pullRequests} repository={activeIssue.repository} />
              </div>
            </div>
          ) : null}

          {/* Assignee */}
          <div className="issue-panel__prop-row">
            <div className="issue-panel__prop-label">Assignee</div>
            <div className="issue-panel__prop-value" style={{ gap: 6 }}>
              <Avatar
                user={activeIssue.assignee ? { name: activeIssue.assignee.name || undefined } : null}
                size={18}
              />
              <Select
                aria-label="Issue assignee"
                variant="ghost"
                value={selectedAssigneeId}
                disabled={isSavingState}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedAssigneeId(next);
                  void persistAssigneeChange(activeIssue, next || null).catch(() => undefined);
                }}
              >
                <option value="">Unassigned</option>
                {allUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name ?? u.email ?? u.id}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {/* Labels */}
          <div className="issue-panel__prop-row" style={{ alignItems: 'flex-start' }}>
            <div className="issue-panel__prop-label">Labels</div>
            <div className="issue-panel__prop-value" style={{ flexWrap: 'wrap' }}>
              {allLabels.length === 0 ? (
                <span style={{ color: 'var(--fg-dim)' }}>—</span>
              ) : (
                allLabels.map((label) => {
                  const checked = selectedLabelIds.includes(label.id);
                  return (
                    <label key={label.id} className="issue-panel__checkbox">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={isSavingState}
                        onChange={(e) => {
                          // One Type per item (INV-749): turning a Type on replaces the other.
                          const next = toggleLabelId(selectedLabelIds, label.id, e.target.checked, allLabels);
                          setSelectedLabelIds(next);
                          void persistLabelsChange(activeIssue, next).catch(() => undefined);
                        }}
                      />
                      <span>{label.name}</span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          {/* Where it sits, priority and kind (INV-791) */}
          <div className="issue-panel__prop-row issue-panel__prop-row--top">
            <div className="issue-panel__prop-label">Structure</div>
            <div className="issue-panel__prop-value">
              <WorkStructureEditor
                work={activeIssue}
                disabled={isSavingState}
                onUpdate={(update) => {
                  void persistIssueUpdate(activeIssue, update, (current) => ({
                    ...current,
                    ...(update.priority !== undefined ? { priority: update.priority } : {}),
                    ...(update.severity !== undefined ? { severity: update.severity } : {}),
                    ...(update.reproducibility !== undefined ? { reproducibility: update.reproducibility } : {}),
                    ...(update.foundInSha !== undefined ? { foundInSha: update.foundInSha } : {}),
                    ...(update.kind ? { kind: update.kind } : {}),
                  })).catch(() => undefined);
                }}
              />
            </div>
          </div>

          {/* Incident impact timestamps (INV-1125) */}
          {activeIssue.labels.nodes.some((label) => label.name.trim().toLowerCase() === 'incident') ? (
            <div className="issue-panel__prop-row" style={{ alignItems: 'flex-start' }}>
              <div className="issue-panel__prop-label">Impact</div>
              <div className="issue-panel__prop-value">
                <IncidentTimesPanel
                  work={activeIssue}
                  disabled={isSavingState}
                  onUpdate={(update) => {
                    void persistIssueUpdate(activeIssue, update, (current) => ({ ...current, ...update })).catch(() => undefined);
                  }}
                />
              </div>
            </div>
          ) : null}

          {/* Rounds of work on a clock (INV-1582); only committed work can carry one. */}
          {activeIssue.commitmentStatus === 'COMMITTED' ? (
            <div className="issue-panel__prop-row issue-panel__prop-row--top">
              <div className="issue-panel__prop-label">Schedule</div>
              <div className="issue-panel__prop-value">
                <WorkSchedulePanel
                  workId={activeIssue.id}
                  schedule={activeIssue.schedule}
                  canEdit={Boolean(sessionViewer)}
                  onChanged={() => void refetch()}
                />
              </div>
            </div>
          ) : null}

          {/* Field definitions for this Kind × Type (INV-1503) */}
          {activeIssue.fieldDefinitions?.length ? (
            <div className="issue-panel__prop-row issue-panel__prop-row--top">
              <div className="issue-panel__prop-label">Fields</div>
              <div className="issue-panel__prop-value">
                <IssueFieldsPanel
                  definitions={activeIssue.fieldDefinitions}
                  attributes={activeIssue.attributes}
                  people={allUsers}
                  disabled={isSavingState}
                  onUpdate={(update) => {
                    void persistIssueUpdate(activeIssue, update, (current) => {
                      const next: Record<string, FieldValue> = { ...(current.attributes ?? {}) };
                      for (const [key, value] of Object.entries(update.attributes)) {
                        if (value === null) delete next[key];
                        else next[key] = value;
                      }
                      return { ...current, attributes: next };
                    }).catch(() => undefined);
                  }}
                />
              </div>
            </div>
          ) : null}

          {/* Cycle */}
          <div className="issue-panel__prop-row">
            <div className="issue-panel__prop-label">Cycle</div>
            <div className="issue-panel__prop-value">
              <Select
                aria-label="Issue cycle"
                variant="ghost"
                value={activeIssue.cycleId ?? ''}
                disabled={isSavingState}
                onChange={(e) => {
                  const val = e.target.value || null;
                  void persistIssueUpdate(activeIssue, { cycleId: val }, (current) => ({
                    ...current,
                    cycleId: val,
                  })).catch(() => undefined);
                }}
              >
                <option value="">No cycle</option>
                {(cyclesData?.cycles?.nodes ?? []).map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
            </div>
          </div>

          {/* Team */}
          <div className="issue-panel__prop-row">
            <div className="issue-panel__prop-label">Team</div>
            <div className="issue-panel__prop-value">
              <span className="mono page-header__crumb-key">
                {selectedTeam.key}
              </span>
            </div>
          </div>

          <div className="issue-panel__divider" />

          <div className="issue-panel__section-title">Actions</div>

          <button
            type="button"
            className="issue-panel__action-btn"
            onClick={handleCopyLink}
          >
            <span className="issue-panel__action-icon"><IcoCopy size={13} /></span>
            <span>Copy link</span>
          </button>

          <button
            type="button"
            className="issue-panel__action-btn"
            onClick={() => {
              const link = `[${activeIssue.identifier}](${window.location.href})`;
              void navigator.clipboard.writeText(link);
            }}
          >
            <span className="issue-panel__action-icon"><IcoLink size={13} /></span>
            <span>Copy markdown link</span>
          </button>

          <button
            type="button"
            className="issue-panel__action-btn issue-panel__action-btn--danger"
            disabled={isSavingState}
            onClick={() => {
              if (!confirmIssueDelete()) return;
              void persistIssueDelete(activeIssue).catch(() => undefined);
            }}
          >
            <span className="issue-panel__action-icon issue-panel__action-icon--inherit"><IcoClose size={13} /></span>
            <span>Delete</span>
          </button>

          {/* In view wherever the person acted on this long page (INV-1534 / INV-1535). */}
          {mutationError ? (
            <RefusalNotice
              placement="floating"
              message={mutationError}
              next={nextFor(shownRefusal, mutationError)}
              onDismiss={() => setMutationError(null)}
            />
          ) : null}
        </aside>
      </div>
    </main>
  );
}
