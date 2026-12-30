import { FollowMenu } from './PersonalWork';
import { FeishuThreadReply } from './FeishuThreadReply';
import { HandoffCard } from '../components/HandoffCard';
import { WorkSchedulePanel } from '../components/WorkSchedulePanel';
import { isBugIssue, resolutionLabel, supersededPrefill, useCloseReason, type WorkResolution } from '../components/CloseReasonDialog';
import { useMutation, useQuery } from '@apollo/client/react';
import { DecisionLink } from '../components/DecisionLink';
import { DeliverySection } from '../components/DeliveryPanel';
import { WorkLinks } from '../components/WorkLinks';
import { PullRequestList } from '../components/PullRequestLinks';
import { ISSUE_UNDO_APPLIED_EVENT, type IssueUndoAppliedDetail } from '../undo/FieldUndoHost';
import { fieldChange } from '../undo/field-gesture';
import { recordCommentGesture, recordDeleteGesture, recordFieldGesture } from '../undo/status-undo';
import { COMMENTS_CHANGED_EVENT, type CommentsChangedDetail } from '../undo/CommentUndoHost';
import { useContext, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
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
import { changeErrorMessage, getBoardBootstrapErrorMessage, readOnlyTeamMessage } from '../lib/load-errors';
import { isRateLimitError } from '../lib/rate-limit';
import { fetchSessionState, type SessionViewer } from '../lib/session';
import { writeStoredShellIssue } from '../lib/app-shell-state';
import { IcoChevL, IcoChevR, IcoCopy, IcoMore, IcoLink, IcoClose } from '../components/Icons';
import { MarkdownRenderer } from '../components/MarkdownRenderer';
import { BugCaptureSection } from '../components/BugCaptureSection';
import { WorkFiles } from '../components/WorkFiles';
import { Avatar, Btn } from '../components/Primitives';
import { DraftNote, UnsavedTitleNote } from '../components/DraftNote';
import { RichTextEditor } from '../components/RichTextEditor';
import { useIssueDrafts } from '../components/useIssueDrafts';
import { useDraft } from '../lib/drafts';
import { Select } from '../components/controls';
import { PageBody, PageHeader } from '../components/layout';
import { PhoneBarContext } from '../components/layout/phone-bar';
import { PhoneIssue } from '../components/PhoneIssue';
import { usePhoneScreen } from '../lib/phone-screen';
import { EmptyState, LoadingState } from '../components/status';
import { IssueUpdateRefused, RefusalNotice, nextFor, type ShownRefusal } from '../components/RefusalNotice';
import { Message, useT } from '../i18n';

/** Group requests into hand-off chains (root first, then by hop). The server returns whole chains for the newest requests, so a missing root is a defect, flagged below. */
function groupChains(requests: AgentRequestSummary[]): AgentRequestSummary[][] {
  const byRoot = new Map<string, AgentRequestSummary[]>();
  for (const request of requests) {
    const root = request.rootRequestId ?? request.id;
    byRoot.set(root, [...(byRoot.get(root) ?? []), request]);
  }
  return [...byRoot.values()].map((chain) => [...chain].sort((a, b) => a.hopCount - b.hopCount));
}

export interface IssuePageProps {
  /** The issue to show; without it, the one the address names. */
  issueRef?: string | undefined;
  /** Shown over a list on a phone (PhoneIssueDrawer): the way back, and the way out when the issue is gone. */
  onBack?: (() => void) | undefined;
  onClose?: (() => void) | undefined;
  /** What the list behind it has to know: the issue as saved, and as it was. */
  onChanged?: ((issue: IssueSummary, before: IssueSummary) => void) | undefined;
  onDeleted?: ((issue: IssueSummary) => void) | undefined;
}

export function IssuePage(props: IssuePageProps) {
  const phone = useContext(PhoneBarContext);
  const { onBack } = props;
  // On a phone the issue takes the whole screen: its bar has the way back and its own menu (INV-1385).
  const bar = useMemo(() => (phone ? { goBack: onBack ?? phone.goBack, openSearch: null } : null), [phone, onBack]);
  return <PhoneBarContext value={bar}><IssueView {...props} /></PhoneBarContext>;
}

function IssueView({ issueRef, onBack, onClose, onChanged, onDeleted }: IssuePageProps) {
  const t = useT();
  const isPhone = usePhoneScreen();
  const navigate = useNavigate();
  const location = useLocation();
  const params = useParams();
  const id = issueRef ?? params.id;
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
  const [runAgentRequestAnswer] = useMutation<{ agentRequestAnswer: { success: boolean; message?: string | null } }, { input: { body: string; overrideReason?: string | null; requestId: string } }>(AGENT_REQUEST_ANSWER_MUTATION);
  // Who is looking: decides whether a request row offers "Answer" (INV-596).
  const [sessionViewer, setSessionViewer] = useState<SessionViewer | null>(null);
  useEffect(() => { fetchSessionState().then((s) => setSessionViewer(s.viewer)).catch(() => setSessionViewer(null)); }, []);
  const [answeringRequestId, setAnsweringRequestId] = useState<string | null>(null);
  const [answerBody, setAnswerBody] = useDraft(answeringRequestId ? `answer:${answeringRequestId}` : null, '');
  const [answerOverride, setAnswerOverride] = useDraft(answeringRequestId ? `answer-reason:${answeringRequestId}` : null, '');
  const [answerError, setAnswerError] = useState<string | null>(null);
  const { data: cyclesData } = useQuery<CyclesQueryData, CyclesQueryVariables>(CYCLES_QUERY, {
    skip: !teamId,
    variables: { teamId },
  });

  const [localIssue, setLocalIssue] = useState<IssueSummary | null>(null);
  // The address may name the issue by its identifier; undo and redo name it by its id.
  const issueId = data?.issue?.id ?? id;
  // An answer can arrive after another issue was opened here: it changes only the issue it is about.
  const shownIdRef = useRef(issueId);
  shownIdRef.current = issueId;
  const isShown = (issue: IssueSummary) => shownIdRef.current === issue.id;
  const about = (issue: IssueSummary, problem: string) => (isShown(issue) ? problem : `${issue.identifier}: ${problem}`);
  // An undo/redo posted a comment again or deleted one on this issue.
  useEffect(() => {
    const onComments = (event: Event) => {
      const detail = (event as CustomEvent<CommentsChangedDetail>).detail;
      if (detail?.issueId !== issueId) return;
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
  }, [issueId]);

  // An undo/redo from anywhere rewrites this issue on the server: show that version.
  useEffect(() => {
    const onApplied = (event: Event) => {
      const detail = (event as CustomEvent<IssueUndoAppliedDetail>).detail;
      // Taking back its creation leaves nothing to show here: go back to where it was made.
      if (onBack && issueId && detail?.deletedIds?.includes(issueId)) return onBack();
      const mine = detail?.issues.find((issue) => issue.id === issueId);
      if (mine) setLocalIssue((current) => (current ? mergeIssueWithPreservedComments(current, mine) : mine));
      else if (detail?.issueIds.includes(issueId ?? '')) void refetch();
    };
    window.addEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
    return () => window.removeEventListener(ISSUE_UNDO_APPLIED_EVENT, onApplied);
  }, [issueId, onBack, refetch]);

  const [mutationError, setMutationError] = useState<string | null>(null);
  const [shownRefusal, setShownRefusal] = useState<ShownRefusal | null>(null);
  const [isSavingState, setIsSavingState] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const issueSnapshot = localIssue ?? data?.issue ?? null;

  // Local UI state (previously in IssueDetailDrawer)
  const [selectedStateId, setSelectedStateId] = useState('');
  const { askCloseReason, closeReasonDialog } = useCloseReason();
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const isSavingTitleRef = useRef(false);
  const titleTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Unsaved text is kept per issue and read during render, not copied in an effect
  // (INV-1388): an effect ran after the first paint and overwrote what was typed.
  const drafts = useIssueDrafts(issueSnapshot?.id ?? null, { title: issueSnapshot?.title ?? '', description: issueSnapshot?.description ?? '' });
  const { title, description, comment: commentBody } = drafts;
  const [editorIssueId, setEditorIssueId] = useState(issueSnapshot?.id);
  if (editorIssueId !== issueSnapshot?.id) {
    setEditorIssueId(issueSnapshot?.id);
    setIsEditingTitle(false);
    setIsEditingDescription(false);
  }

  useEffect(() => {
    setLocalIssue(data?.issue ?? null);
  }, [data?.issue]);

  useEffect(() => {
    const resolved = data?.issue;
    if (!id || !resolved) return;
    if (id === resolved.id) return;
    if (id.toUpperCase() === resolved.identifier.toUpperCase()) return;
    if (issueRef || !isWorkIdentifier(id)) return;
    navigate(`/issue/${encodeURIComponent(resolved.identifier)}${location.search}${location.hash}`, { replace: true });
  }, [data?.issue, id, issueRef, location.hash, location.search, navigate]);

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
    setSelectedLabelIds(issueSnapshot?.labels.nodes.map((l) => l.id) ?? []);
  }, [issueSnapshot?.id, issueSnapshot?.labels]);

  useEffect(() => {
    setSelectedAssigneeId(issueSnapshot?.assignee?.id ?? '');
  }, [issueSnapshot?.id, issueSnapshot?.assignee?.id]);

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

      if (isShown(issue)) {
        setLocalIssue((currentIssue) =>
          currentIssue
            ? mergeIssueWithPreservedComments(currentIssue, result.data!.issueUpdate.issue!)
            : result.data!.issueUpdate.issue!,
        );
      }
      // One save is one undo entry, whatever fields it touched (INV-839).
      const change = fieldChange(issue, input, result.data.issueUpdate.issue.revision, {
        stateName: (id) => selectedTeam?.states.nodes.find((state) => state.id === id)?.name,
        userName: (id) => (id ? data?.users.nodes.find((user) => user.id === id)?.name ?? undefined : undefined),
        labelNames: (ids) => (data?.issueLabels.nodes ?? []).filter((label) => ids.includes(label.id)).map((label) => label.name),
      });
      if (change) recordFieldGesture([change]);
      onChanged?.(result.data.issueUpdate.issue, issue);
      return true;
    } catch (mutationIssue) {
      // Say what is known about why, and nothing that is not (INV-1534): a
      // failure without a reason used to be shown as someone else's edit.
      const problem = about(issue, changeErrorMessage(mutationIssue, t('issue.page.saveFailed')));
      const next = mutationIssue instanceof IssueUpdateRefused ? mutationIssue.next : null;
      setShownRefusal(next ? { message: problem, next } : null);
      if (!isShown(issue)) {
        setMutationError(problem);
        return false;
      }
      // Refused for too many requests: say so, and do not spend another request refetching (INV-2406).
      if (isRateLimitError(mutationIssue)) {
        setLocalIssue(previousIssue);
        setMutationError(problem);
        return false;
      }
      try {
        const refreshed = await refetch();
        if (isShown(issue)) setLocalIssue(refreshed.data?.issue ?? previousIssue);
      } catch {
        if (isShown(issue)) setLocalIssue(previousIssue);
      }
      setMutationError(problem);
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
      const answer = await askCloseReason({ title: t('issue.confirm.cancelTitle', { identifier: issue.identifier }), needsReason: isBugIssue(issue), prefill: supersededPrefill(issue) });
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

  async function persistTitleChange(issue: IssueSummary, nextTitle: string): Promise<boolean> {
    if (issue.title === nextTitle) {
      return true;
    }

    return persistIssueUpdate(issue, { title: nextTitle }, (current) => ({
      ...current,
      title: nextTitle,
    }));
  }

  async function persistDescriptionChange(issue: IssueSummary, desc: string): Promise<boolean> {
    if ((issue.description ?? '') === desc) {
      return true;
    }

    return persistIssueUpdate(issue, { description: desc }, (current) => ({
      ...current,
      description: desc,
    }));
  }

  async function persistContractChange(issue: IssueSummary, changes: ContractValues) {
    const saved = await persistIssueUpdate(issue, changes, (current) => ({ ...current, ...changes }));
    if (!saved) throw new Error(t('common.mutation.contractNotSaved'));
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
        throw new IssueUpdateRefused(result.data?.commentCreate.message ?? null);
      }

      setLocalIssue((currentIssue) =>
        currentIssue?.id === issue.id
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
      setMutationError(about(issue, changeErrorMessage(mutationIssue, t('issue.page.commentFailed'))));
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
        throw new IssueUpdateRefused(result.data?.issueDelete.message ?? null);
      }

      const wasShown = isShown(issue);
      if (wasShown) setLocalIssue(null);
      recordDeleteGesture([{ issueId: issue.id, identifier: issue.identifier, phase: 'deleted' }]);
      onDeleted?.(issue);
      if (!wasShown) return;
      if (onClose) onClose();
      else navigate('/');
    } catch (failure) {
      setMutationError(about(issue, changeErrorMessage(failure, t('issue.page.deleteFailed'))));
      throw failure;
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
        throw new IssueUpdateRefused(result.data?.commentDelete.message ?? null);
      }

      const deleted = issue.comments.nodes.find((comment) => comment.id === commentId);
      setLocalIssue((currentIssue) =>
        currentIssue?.id === issue.id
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
    } catch (failure) {
      setMutationError(about(issue, changeErrorMessage(failure, t('issue.page.commentDeleteFailed'))));
      throw failure;
    } finally {
      setIsSavingState(false);
    }
  }

  // --- Local helpers ---

  async function commitTitle() {
    if (isSavingTitleRef.current || !issueSnapshot) return;
    const nextTitle = title.trim();
    if (!nextTitle || nextTitle === issueSnapshot.title) {
      drafts.dropTitle();
      return;
    }
    isSavingTitleRef.current = true;
    try {
      // A title that was not saved stays in the field, marked as unsaved.
      if (await persistTitleChange(issueSnapshot, nextTitle)) drafts.dropTitle();
    } finally {
      isSavingTitleRef.current = false;
    }
  }

  /** The phone's form: the title and the description in one save, kept as a draft when it is refused. */
  async function commitText(): Promise<boolean> {
    if (!issueSnapshot) return false;
    const nextTitle = title.trim() || issueSnapshot.title;
    const changes = {
      ...(nextTitle !== issueSnapshot.title ? { title: nextTitle } : {}),
      ...(description !== (issueSnapshot.description ?? '') ? { description } : {}),
    };
    if (Object.keys(changes).length > 0 && !(await persistIssueUpdate(issueSnapshot, changes, (current) => ({ ...current, ...changes })))) return false;
    drafts.dropTitle();
    drafts.dropDescription();
    return true;
  }

  async function commitDescription() {
    if (!issueSnapshot) return;
    if (!(await persistDescriptionChange(issueSnapshot, description))) return;
    drafts.dropDescription();
    setIsEditingDescription(false);
  }

  function formatTimestamp(ts: string) {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
  }

  function renderCommentAuthor(comment: CommentSummary) {
    return comment.user?.name ?? comment.user?.email ?? t('actor.unknown');
  }

  function handleCopyLink() {
    void navigator.clipboard.writeText(window.location.href);
  }

  function confirmIssueDelete(): boolean {
    return window.confirm(t('issue.confirm.deleteIssue', { identifier: issueSnapshot?.identifier ?? '' }));
  }

  function confirmCommentDelete(): boolean {
    return window.confirm(t(isPhone ? 'issue.phone.confirmDeleteComment' : 'issue.confirm.deleteComment'));
  }

  // --- Error / loading / not found ---

  useEffect(() => {
    if (issueSnapshot && ['#instructions', '#successor'].includes(location.hash)) document.getElementById(location.hash.slice(1))?.scrollIntoView?.();
  }, [location.hash, issueSnapshot?.id]);

  const stateClass = isPhone ? 'board-page board-page--state phone-issue' : 'board-page board-page--state';

  if (error && !keepAfterSignOut) {
    const errorState = getBoardBootstrapErrorMessage(error);

    return (
      <main className={stateClass}>
        <PageHeader title={t('issue.detail.title')} />
        <PageBody>
          {/* A phone loses its connection often, so the page can be asked for again without leaving it. */}
          {isPhone && !errorState.action ? (
            <EmptyState
              title={<span role="alert">{t('issue.phone.loadFailed')}</span>}
              action={<Btn onClick={() => void refetch().catch(() => undefined)}>{t('common.retry')}</Btn>}
            />
          ) : (
            <BootstrapErrorNotice state={errorState} />
          )}
        </PageBody>
      </main>
    );
  }

  if (loading && !data) {
    return (
      <main className={stateClass}>
        <PageHeader title={t('issue.detail.title')} />
        <PageBody>
          <LoadingState>{t('issue.detail.loading')}</LoadingState>
        </PageBody>
      </main>
    );
  }

  if (!issueSnapshot || !selectedTeam) {
    return (
      <main className={stateClass}>
        <PageHeader title={t('issue.detail.title')} />
        <PageBody>
          <EmptyState title={t('issue.detail.notFound')} />
        </PageBody>
      </main>
    );
  }

  const activeIssue = issueSnapshot;
  // A team Viewer reads this page and cannot change it: the controls are disabled
  // and the page says why, instead of refusing after the person has typed.
  const readOnly = (data?.issue?.viewerCanWrite ?? activeIssue.viewerCanWrite) === false;
  const locked = isSavingState || readOnly;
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

  // Shared by the page of a computer and the one of a phone (PhoneIssue).
  const autoAcceptNote = activeIssue.autoAccept?.accepted && activeIssue.state.type === 'COMPLETED' ? (
    // The Auto-Accept Gate closed this bug; a person can take it back (INV-1075).
    <div className="issue-panel__auto-accept" role="note" aria-label={t('issue.section.acceptedAutomatically')}>
      <span>{activeIssue.autoAccept.reasons[0] ?? t('issue.section.autoAcceptReason')}</span>
      {reviewStateId ? (
        <Btn variant="subtle" size="sm" disabled={locked} onClick={() => void persistStateChange(activeIssue, reviewStateId).catch(() => undefined)}>
          {t('issue.section.moveBackToInReview')}
        </Btn>
      ) : null}
    </div>
  ) : null;
  const supersededNote = activeIssue.supersededBy ? (
    <p className="issue-panel__superseded" role="note">
      {activeIssue.kind === 'DECISION' ? (
        <Message
          id="issue.page.overturnedBy"
          values={{
            reference: <a href={`/issue/${encodeURIComponent(activeIssue.supersededBy.identifier)}`}>{activeIssue.supersededBy.identifier}</a>,
            title: activeIssue.supersededBy.title,
          }}
        />
      ) : (
        <Message
          id="issue.page.supersededBy"
          values={{
            reference: <a href={`/issue/${encodeURIComponent(activeIssue.supersededBy.identifier)}`}>{activeIssue.supersededBy.identifier}</a>,
            title: activeIssue.supersededBy.title,
          }}
        />
      )}
      {activeIssue.state.type !== 'CANCELED' ? t('issue.page.cancelPrefill') : ''}
    </p>
  ) : null;
  const requestsSection = (activeIssue.agentRequests ?? []).length > 0 ? (
    <div className="issue-panel__section">
      <h2>{t('issue.section.requestsCount', { count: activeIssue.agentRequests!.length })}</h2>
      {groupChains(activeIssue.agentRequests!).map((chain) => (
        <div key={chain[0]!.id} className="issue-children" role="list" style={{ marginBottom: 10 }}>
          {chain.map((request, index) => (
            <div key={request.id} id={`request-${request.id}`} role="listitem" className="issue-children__row" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className="mono" style={{ fontSize: 'max(11px, var(--text-min))', color: 'var(--fg-faint)', minWidth: 44 }}>{request.needInfo ? t('issue.requests.question') : request.hopCount === 0 ? t('issue.requests.asked') : t('issue.requests.handedOn', { count: request.hopCount })}</span>
              {index === 0 && request.hopCount > 0 ? (
                <span style={{ fontSize: 'max(12px, var(--text-min))', color: 'var(--warn)' }} title={t('issue.requests.earlierTitle')}>{t('issue.requests.earlierNotShown')}</span>
              ) : null}
              <ActorBadge actor={request.targetActor} onSelect={(picked) => navigate(`/agents/${picked}`)} />
              <span className="mono" style={{ fontSize: 'max(12px, var(--text-min))', color: 'var(--fg-dim)' }}>{request.state}</span>
              <span style={{ fontSize: 'max(12px, var(--text-min))', color: 'var(--fg-dim)' }} title={request.presenceDetail}>{request.presence}</span>
              <span style={{ fontSize: 'max(12px, var(--text-min))', color: 'var(--fg-faint)' }} title={t('issue.requests.deadlineTitle')}>{t('issue.requests.due', { date: new Date(request.deadlineAt).toLocaleString() })}</span>
              {request.handedOffFromId ? (
                <a href={`#request-${request.handedOffFromId}`} style={{ fontSize: 'max(12px, var(--text-min))' }}>{t('issue.requests.fromPrevious')}</a>
              ) : null}
              {chain[index + 1] ? (
                <a href={`#request-${chain[index + 1]!.id}`} style={{ fontSize: 'max(12px, var(--text-min))' }}>{t('issue.requests.handedOff')}</a>
              ) : null}
              {request.answeredCommentId ? (
                <a href={`#comment-${request.answeredCommentId}`} style={{ fontSize: 'max(12px, var(--text-min))' }}>{t('issue.requests.answerLink')}</a>
              ) : null}
              {request.failureReason ? (
                <span style={{ fontSize: 'max(12px, var(--text-min))', color: 'var(--fg-faint)' }}>{request.failureReason}</span>
              ) : null}
              {request.needInfo && request.body ? (
                <span style={{ fontSize: 'max(12px, var(--text-min))', color: 'var(--fg-dim)', flexBasis: '100%' }}>
                  <Message
                    id="issue.requests.askedBy"
                    values={{ actor: request.requestedByActor?.name ?? t('issue.requests.someone'), body: request.body }}
                  />
                </span>
              ) : null}
              {/* The hand-off card a delegation carries (INV-1583). */}
              <HandoffCard handoff={request.handoff} />
              <NeedInfoWithdrawButton request={request} viewer={sessionViewer} onChanged={() => void refetch()} />
              {sessionViewer
                && !['completed', 'failed', 'canceled'].includes(request.state)
                && (request.targetActor.id === sessionViewer.id || sessionViewer.globalRole === 'ADMIN')
                && answeringRequestId !== request.id ? (
                <Btn variant="subtle" onClick={() => { setAnsweringRequestId(request.id); setAnswerError(null); }}>
                  {request.targetActor.id === sessionViewer.id ? t('issue.action.answer') : t('issue.action.answerOnBehalf')}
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
                      if (!result.data?.agentRequestAnswer.success) {
                        setAnswerError(result.data?.agentRequestAnswer.message ?? t('issue.requests.answerFailed'));
                        return;
                      }
                      setAnswerBody('');
                      setAnswerOverride('');
                      setAnsweringRequestId(null);
                      await refetch();
                    } catch (e) {
                      setAnswerError(changeErrorMessage(e, t('issue.requests.answerFailed')));
                    }
                  }}
                >
                  <textarea
                    value={answerBody}
                    onChange={(e) => setAnswerBody(e.target.value)}
                    placeholder={t('issue.requests.answerPlaceholder')}
                    rows={3}
                    style={{ width: '100%' }}
                  />
                  {request.targetActor.id !== sessionViewer?.id ? (
                    <input
                      value={answerOverride}
                      onChange={(e) => setAnswerOverride(e.target.value)}
                      placeholder={t('issue.requests.overridePlaceholder')}
                    />
                  ) : null}
                  {answerError ? <span style={{ color: 'var(--danger)', fontSize: 'max(12px, var(--text-min))' }}>{answerError}</span> : null}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <Btn variant="subtle" onClick={() => setAnsweringRequestId(null)}>{t('common.cancel')}</Btn>
                    <button type="submit" className="ui-action" disabled={answerBody.trim().length === 0}>{t('issue.action.postAnswer')}</button>
                  </div>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </div>
  ) : null;
  const renderComment = (comment: CommentSummary, star: ReactNode) => (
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
            aria-label={t('issue.action.deleteComment')}
            disabled={locked}
            onClick={() => {
              if (!confirmCommentDelete()) return;
              void persistCommentDelete(activeIssue, comment.id).catch(() => undefined);
            }}
          >
            {t('issue.action.delete')}
          </button>
          {star}
        </div>
        <MarkdownRenderer content={comment.body} />
      </div>
    </div>
  );
  const railDetails = (
    <>
      {/* Labels */}
      <div className="issue-panel__prop-row" style={{ alignItems: 'flex-start' }}>
        <div className="issue-panel__prop-label">{t('issue.field.labels')}</div>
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
                    disabled={locked}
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
        <div className="issue-panel__prop-label">{t('issue.field.structure')}</div>
        <div className="issue-panel__prop-value">
          <WorkStructureEditor
            work={activeIssue}
            disabled={locked}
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
          <div className="issue-panel__prop-label">{t('issue.field.impact')}</div>
          <div className="issue-panel__prop-value">
            <IncidentTimesPanel
              work={activeIssue}
              disabled={locked}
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
          <div className="issue-panel__prop-label">{t('issue.field.schedule')}</div>
          <div className="issue-panel__prop-value">
            <WorkSchedulePanel
              workId={activeIssue.id}
              schedule={activeIssue.schedule}
              canEdit={Boolean(sessionViewer) && !readOnly}
              onChanged={() => void refetch()}
            />
          </div>
        </div>
      ) : null}

      {/* Field definitions for this Kind × Type (INV-1503) */}
      {activeIssue.fieldDefinitions?.length ? (
        <div className="issue-panel__prop-row issue-panel__prop-row--top">
          <div className="issue-panel__prop-label">{t('issue.field.fields')}</div>
          <div className="issue-panel__prop-value">
            <IssueFieldsPanel
              definitions={activeIssue.fieldDefinitions}
              attributes={activeIssue.attributes}
              people={allUsers}
              disabled={locked}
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
        <div className="issue-panel__prop-label">{t('issue.field.cycle')}</div>
        <div className="issue-panel__prop-value">
          <Select
            aria-label={t('issue.field.cycleAria')}
            variant="ghost"
            value={activeIssue.cycleId ?? ''}
            disabled={locked}
            onChange={(e) => {
              const val = e.target.value || null;
              void persistIssueUpdate(activeIssue, { cycleId: val }, (current) => ({
                ...current,
                cycleId: val,
              })).catch(() => undefined);
            }}
          >
            <option value="">{t('issue.field.noCycle')}</option>
            {(cyclesData?.cycles?.nodes ?? []).map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </Select>
        </div>
      </div>

      {/* Team */}
      <div className="issue-panel__prop-row">
        <div className="issue-panel__prop-label">{t('issue.field.team')}</div>
        <div className="issue-panel__prop-value">
          <span className="mono page-header__crumb-key">
            {selectedTeam.key}
          </span>
        </div>
      </div>
    </>
  );

  // --- Render ---

  if (isPhone) {
    return (
      <PhoneIssue
        key={activeIssue.id}
        issue={activeIssue}
        states={states}
        labels={allLabels}
        users={allUsers}
        viewer={sessionViewer}
        readOnly={readOnly}
        saving={isSavingState}
        error={mutationError ? { message: mutationError, next: nextFor(shownRefusal, mutationError) } : null}
        onDismissError={() => setMutationError(null)}
        drafts={drafts}
        comments={comments}
        renderComment={renderComment}
        notes={<>{autoAcceptNote}{supersededNote}</>}
        requests={requestsSection}
        details={railDetails}
        amendmentDecisions={amendmentDecisions}
        overList={Boolean(onClose)}
        onState={(stateId) => persistStateChange(activeIssue, stateId)}
        onAssignee={(assigneeId) => persistAssigneeChange(activeIssue, assigneeId)}
        onLabels={(labelIds) => persistLabelsChange(activeIssue, labelIds)}
        onStructure={(update) => void persistIssueUpdate(activeIssue, update, (current) => ({ ...current, ...(update.priority !== undefined ? { priority: update.priority } : {}) }))}
        onSaveText={commitText}
        onSaveContract={(changes) => persistContractChange(activeIssue, changes)}
        onComment={() => persistCommentCreate(activeIssue, commentBody)}
        onDelete={() => void persistIssueDelete(activeIssue).catch(() => undefined)}
        onReload={() => void refetch()}
      >
        {closeReasonDialog}
      </PhoneIssue>
    );
  }

  return (
    <main className="issue-panel issue-panel--page" aria-label={t('issue.detail.pageLabel')}>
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
            <span className="sr-only">{t('issue.detail.title')}</span>
          </>
        )}
        hint={activeIssue.provenance ? (
          activeIssue.provenance.actor ? (
            <Message
              id="issue.detail.proposedBy"
              values={{
                actor: (
                  <ActorBadge
                    actor={activeIssue.provenance.actor}
                    onSelect={(picked) => navigate(`/agents/${picked}`)}
                  />
                ),
              }}
            />
          ) : (
            t('issue.detail.proposedVia', {
              path: [
                activeIssue.provenance.source,
                activeIssue.provenance.surface,
                activeIssue.provenance.actorKind?.toLowerCase(),
              ]
                .filter(Boolean)
                .join(' · ') || t('issue.detail.unidentifiedPath'),
            })
          )
        ) : undefined}
        actions={(
          <>
            <DecisionLink workId={activeIssue.id} version={activeIssue.state.id} />
            <Btn variant="subtle" onClick={() => navigate(`/work/${activeIssue.id}`)}>
              {t('issue.action.workContext')}
            </Btn>
            <Btn variant="ghost" icon={<IcoChevL />} title={t('issue.action.back')} aria-label={t('issue.action.back')} onClick={() => navigate(-1)} />
            <Btn variant="ghost" icon={<IcoChevR />} title={t('issue.action.forward')} aria-label={t('issue.action.forward')} onClick={() => navigate(1)} />
            <div className="issue-panel__menu">
              <Btn variant="ghost" icon={<IcoMore />} title={t('issue.action.more')} aria-expanded={moreMenuOpen} onClick={() => setMoreMenuOpen(!moreMenuOpen)} />
              {moreMenuOpen && (
                <div className="issue-panel__menu-popover">
                  <button
                    type="button"
                    className="issue-panel__menu-item"
                    onClick={() => { setMoreMenuOpen(false); handleCopyLink(); }}
                  >
                    <IcoCopy size={12} /> {t('issue.action.copyLink')}
                  </button>
                  <button
                    type="button"
                    className="issue-panel__menu-item issue-panel__menu-item--danger"
                    disabled={locked}
                    onClick={() => {
                      setMoreMenuOpen(false);
                      if (confirmIssueDelete()) {
                        void persistIssueDelete(activeIssue).catch(() => undefined);
                      }
                    }}
                  >
                    <IcoClose size={12} /> {t('issue.action.deleteIssue')}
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
            {autoAcceptNote}
            {readOnly ? <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p> : null}
            {/* Title */}
            <textarea
              ref={titleTextareaRef}
              aria-label={t('issue.field.title')}
              className="issue-panel__title-input"
              value={title}
              rows={1}
              disabled={locked}
              onFocus={() => setIsEditingTitle(true)}
              onChange={(e) => drafts.setTitle(e.target.value)}
              onBlur={() => {
                setIsEditingTitle(false);
                void commitTitle().catch(() => undefined);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  setIsEditingTitle(false);
                  void commitTitle().catch(() => undefined);
                } else if (e.key === 'Escape' && drafts.titleUnsaved) {
                  e.preventDefault();
                  drafts.dropTitle();
                }
              }}
            />
            {drafts.titleUnsaved && !isEditingTitle && !locked ? (
              <UnsavedTitleNote saved={activeIssue.title} onSave={() => void commitTitle().catch(() => undefined)} onDiscard={drafts.dropTitle} />
            ) : null}

            {/* Description */}
            {!readOnly && (isEditingDescription || drafts.descriptionUnsaved) ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <RichTextEditor
                  value={description}
                  onChange={drafts.setDescription}
                  placeholder={t('issue.field.descriptionPlaceholder')}
                  submitLabel={t('issue.action.save')}
                  disabled={locked}
                  ariaLabel={t('issue.field.descriptionAria')}
                  onSubmit={() => void commitDescription().catch(() => undefined)}
                />
                {drafts.descriptionChangedMeanwhile ? <DraftNote tone="warn">{t('issue.draft.descriptionChanged')}</DraftNote> : null}
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="ui-action"
                    onClick={() => {
                      drafts.dropDescription();
                      setIsEditingDescription(false);
                    }}
                  >{t('common.cancel')}</button>
                </div>
              </div>
            ) : (
              <div
                style={{ position: 'relative', cursor: readOnly ? undefined : 'pointer', minHeight: 32 }}
                {...(readOnly ? {} : {
                  onClick: () => setIsEditingDescription(true),
                  role: 'button',
                  tabIndex: 0,
                  'aria-label': t('issue.field.editDescription'),
                  onKeyDown: (e: KeyboardEvent<HTMLElement>) => { if (e.key === 'Enter' || e.key === ' ') setIsEditingDescription(true); },
                })}
              >
                {supersededNote}
                {description ? (
                  <MarkdownRenderer content={description} />
                ) : (
                  <span style={{ color: 'var(--fg-dim)', fontSize: 15 }}>{t('issue.field.descriptionPlaceholder')}</span>
                )}
                <button
                  type="button"
                  disabled={readOnly}
                  className="ui-action ui-action--sm issue-panel__edit-description"
                  onClick={(e) => { e.stopPropagation(); setIsEditingDescription(true); }}
                >{t('issue.action.edit')}</button>
              </div>
            )}

            {activeIssue.capture ? <BugCaptureSection capture={activeIssue.capture} /> : null}

            <ContractSection
              workId={activeIssue.id}
              values={activeIssue}
              committed={activeIssue.commitmentStatus === 'COMMITTED'}
              saving={locked}
              readOnly={readOnly}
              onSave={(changes) => persistContractChange(activeIssue, changes)}
              amendment={activeIssue.pendingContractAmendment ?? null}
              onAcceptAmendment={amendmentDecisions.accept}
              onRejectAmendment={amendmentDecisions.reject}
            />
            <div className="issue-panel__section">
              <h2>{t('issue.section.claim')}</h2>
              <fieldset className="observation-fieldset" disabled={readOnly}>
                <ClaimControl workId={activeIssue.id} claim={activeIssue.claim} />
              </fieldset>
            </div>

            {activeIssue.bugSla ? (
              <div className="issue-panel__section">
                <h2>{t('issue.section.bugSla')}</h2>
                <BugSlaBadge sla={activeIssue.bugSla} showMet />
              </div>
            ) : null}

            {activeIssue.followUpDeadline ? (
              <div className="issue-panel__section">
                <h2>{t('issue.section.followUpDeadline')}</h2>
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
                <h2>{t('issue.field.parentIssue')}</h2>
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
              <h2>{t('issue.section.subIssuesCount', { count: activeIssue.children.nodes.length })}</h2>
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
              <fieldset className="observation-fieldset" disabled={readOnly}>
                <AddSubIssueButton issue={activeIssue} />
              </fieldset>
            </div>

            {/* Private files on the work (INV-1003): research reports and other material that never enters git. */}
            <WorkFiles workId={activeIssue.id} files={activeIssue.attachments ?? []} readOnly={readOnly} onChanged={() => void refetch()} />

            {/* Delivery authorization and changes awaiting approval (INV-1023): the same section as the work page. */}
            {/* What was delivered, where a person can open it (INV-1673). */}
            <WorkLinks key={`links-${activeIssue.id}`} workId={activeIssue.id} />

            <DeliverySection key={`delivery-${activeIssue.id}`} workId={activeIssue.id} compact />

            {/* Typed links: blockers, related, duplicates (INV-679). Same section as the board drawer. */}
            <IssueRelations key={activeIssue.id} issueId={activeIssue.id} disabled={readOnly} onOpen={(issueId) => navigate(`/issue/${issueId}`)} />

            {/* Ask a named person for information (needinfo, INV-1119) */}
            <div className="issue-panel__section">
              <fieldset className="observation-fieldset" disabled={readOnly}>
                <NeedInfoControl issueId={activeIssue.id} people={allUsers} viewer={sessionViewer} onChanged={() => void refetch()} />
              </fieldset>
            </div>

            {/* Requests to agents, grouped by hand-off chain (INV-589/593/597) */}
            {requestsSection}

            {/* Activity: the server timeline with the page's comments (INV-1116) */}
            <IssueTimeline
              issueId={activeIssue.id}
              comments={comments}
              refreshKey={`${activeIssue.revision}:${activeIssue.updatedAt}:${comments.length}`}
              renderComment={renderComment}
            />

            <FollowMenu key={activeIssue.id} issueId={activeIssue.id} />
            {!locked && <FeishuThreadReply key={activeIssue.id} issueId={activeIssue.id} />}
            {location.hash === '#instructions' && <p id="instructions">{t('admin.activity.instructionHint')}</p>}
            <RichTextEditor
              value={commentBody}
              onChange={drafts.setComment}
              placeholder={t('issue.action.leaveComment')}
              submitLabel={t('issue.action.comment')}
              disabled={locked}
              onSubmit={() => {
                if (!commentBody.trim() || !issueSnapshot) return;
                void persistCommentCreate(issueSnapshot, commentBody.trim()).then(() => drafts.setComment('')).catch(() => undefined);
              }}
            />
          </div>
        </div>

        {/* Right column — properties rail */}
        <aside className="issue-panel__rail" aria-label={t('issue.field.propertiesAria')}>
          <div className="issue-panel__section-title">{t('issue.field.properties')}</div>

          {/* Status */}
          <div className="issue-panel__prop-row">
            <div className="issue-panel__prop-label">{t('issue.field.status')}</div>
            <div className="issue-panel__prop-value">
              <Select
                aria-label={t('issue.field.stateAria')}
                variant="ghost"
                value={selectedStateId}
                disabled={locked}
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
              <div className="issue-panel__prop-label">{t('close.resolution')}</div>
              <div className="issue-panel__prop-value" aria-label={t('close.resolution')}>{resolutionLabel(activeIssue.resolution)}</div>
            </div>
          ) : null}

          {/* Pull requests (INV-1703): what was delivered, one click from GitHub. */}
          {activeIssue.kind === 'ISSUE' || (activeIssue.pullRequests ?? []).length > 0 ? (
            <div className="issue-panel__prop-row issue-panel__prop-row--top">
              <div className="issue-panel__prop-label">{t('issue.section.pullRequests')}</div>
              <div className="issue-panel__prop-value">
                <PullRequestList pullRequests={activeIssue.pullRequests} repository={activeIssue.repository} />
              </div>
            </div>
          ) : null}

          {location.hash === '#successor' && <p id="successor">{t('admin.activity.successorHint')}</p>}
          <div className="issue-panel__prop-row">
            <div className="issue-panel__prop-label">{t('assignee.label')}</div>
            <div className="issue-panel__prop-value" style={{ gap: 6 }}>
              <Avatar
                user={activeIssue.assignee ? { name: activeIssue.assignee.name || undefined } : null}
                size={18}
              />
              <Select
                aria-label={t('issue.field.assigneeAria')}
                variant="ghost"
                value={selectedAssigneeId}
                disabled={locked}
                onChange={(e) => {
                  const next = e.target.value;
                  setSelectedAssigneeId(next);
                  void persistAssigneeChange(activeIssue, next || null).catch(() => undefined);
                }}
              >
                <option value="">{t('assignee.unassigned')}</option>
                {allUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name ?? u.email ?? u.id}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {railDetails}

          <div className="issue-panel__divider" />

          <div className="issue-panel__section-title">{t('issue.field.actions')}</div>

          <button
            type="button"
            className="issue-panel__action-btn"
            onClick={handleCopyLink}
          >
            <span className="issue-panel__action-icon"><IcoCopy size={13} /></span>
            <span>{t('issue.action.copyLink')}</span>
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
            <span>{t('issue.action.copyMarkdownLink')}</span>
          </button>

          <button
            type="button"
            className="issue-panel__action-btn issue-panel__action-btn--danger"
            disabled={locked}
            onClick={() => {
              if (!confirmIssueDelete()) return;
              void persistIssueDelete(activeIssue).catch(() => undefined);
            }}
          >
            <span className="issue-panel__action-icon issue-panel__action-icon--inherit"><IcoClose size={13} /></span>
            <span>{t('issue.action.delete')}</span>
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
