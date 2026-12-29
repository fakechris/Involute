import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@apollo/client/react';
import { Badge } from './status';

import { ContractSection, type ContractValues } from './ContractSection';
import type { CommentSummary, ContractAmendmentSummary, FieldDefinitionSummary, FieldValue, IssueSummary, RefusalNext, TeamSummary, UserSummary } from '../board/types';
import { Message, useT } from '../i18n';
import { IssueFieldsPanel } from './IssueFieldsPanel';
import { MarkdownRenderer } from './MarkdownRenderer';
import { ActorBadge } from './ActorBadge';
import { DecisionLink } from './DecisionLink';
import { DeliverySection } from './DeliveryPanel';
import { WorkLinks } from './WorkLinks';
import { WorkFiles } from './WorkFiles';
import { IssueTimeline } from './IssueTimeline';
import { PullRequestList } from './PullRequestLinks';
import { IssueRelations } from './IssueRelations';
import { IssueNeighbourhood } from './graph/IssueNeighbourhood';
import { AddSubIssueButton } from './AddSubIssueButton';
import { BugSlaBadge, FollowUpDeadlineBadge } from './BugSlaBadge';
import { ClaimControl } from './ClaimControl';
import { ProjectBadge } from './ProjectBadge';
import { RefusalNotice } from './RefusalNotice';
import { WorkStructureEditor, type StructureUpdate } from './WorkStructureEditor';
import { toggleLabelId } from '../work/labels';
import { readOnlyTeamMessage } from '../lib/load-errors';
import { DraftNote, UnsavedTitleNote } from './DraftNote';
import { RichTextEditor } from './RichTextEditor';
import { useIssueDrafts } from './useIssueDrafts';
import { AGENTS_QUERY, ISSUE_DETAIL_QUERY } from '../board/queries';
import { useContractAmendmentDecisions } from './ContractAmendmentPanel';
import { Select } from './controls';
import { SessionEndedNotice } from './SessionEndedNotice';

interface IssueDetailDrawerProps {
  issue: IssueSummary | null;
  team: TeamSummary | null;
  labels: Array<{
    id: string;
    name: string;
  }>;
  users: Array<{
    id: string;
    name: string | null;
    email: string | null;
  }>;
  savingState: boolean;
  errorMessage: string | null;
  /** Where to do a refused save instead (INV-1535). */
  errorNext?: RefusalNext | null | undefined;
  onClose: () => void;
  returnFocusFallback?: RefObject<HTMLElement | null> | undefined;
  onStateChange: (issue: IssueSummary, stateId: string) => Promise<void>;
  /** These throw when nothing was saved, so the text stays where it was typed. */
  onTitleSave: (issue: IssueSummary, title: string) => Promise<void>;
  onDescriptionSave: (issue: IssueSummary, description: string) => Promise<void>;
  /** Saves contract fields (outcome … verification); absent where the drawer is read-only. */
  onContractSave?: (issue: IssueSummary, changes: ContractValues) => Promise<void>;
  onLabelsChange: (issue: IssueSummary, labelIds: string[]) => Promise<void>;
  /** Placement, priority and kind (INV-791). */
  onStructureChange?: (issue: IssueSummary, update: StructureUpdate) => Promise<void>;
  /** Field values (INV-1514): partial, null clears a key. */
  onFieldsChange?: (issue: IssueSummary, attributes: Record<string, FieldValue | null>) => Promise<void>;
  onAssigneeChange: (issue: IssueSummary, assigneeId: string | null) => Promise<void>;
  onCommentCreate: (issue: IssueSummary, body: string) => Promise<void>;
  onCommentDelete: (issue: IssueSummary, commentId: string) => Promise<void>;
  onIssueDelete: (issue: IssueSummary) => Promise<void>;
  layout?: 'drawer' | 'page';
  nextIssue?: IssueSummary | null;
  onNextIssue?: () => void;
  onPreviousIssue?: () => void;
  previousIssue?: IssueSummary | null;
}

export function IssueDetailDrawer({
  issue,
  team,
  labels,
  users,
  savingState: isSaving,
  errorMessage,
  errorNext,
  onClose,
  returnFocusFallback,
  onStateChange,
  onTitleSave,
  onDescriptionSave,
  onContractSave,
  onLabelsChange,
  onStructureChange,
  onFieldsChange,
  onAssigneeChange,
  onCommentCreate,
  onCommentDelete,
  onIssueDelete,
  layout = 'drawer',
  nextIssue = null,
  onNextIssue,
  onPreviousIssue,
  previousIssue = null,
}: IssueDetailDrawerProps) {
  const t = useT();
  const navigate = useNavigate();
  const [selectedStateId, setSelectedStateId] = useState<string>('');
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [selectedAssigneeId, setSelectedAssigneeId] = useState('');
  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [isEditingDescription, setIsEditingDescription] = useState(false);
  const isSavingTitleRef = useRef(false);
  const titleTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const cancelTitleRef = useRef(false);
  const frameRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const drawerOpen = layout === 'drawer' && Boolean(issue);
  useLayoutEffect(() => {
    if (!drawerOpen) return;
    const opener = document.activeElement;
    closeButtonRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) {
        opener.focus({ preventScroll: true });
        if (document.activeElement === opener) return;
      }
      returnFocusFallback?.current?.focus({ preventScroll: true });
    };
  }, [drawerOpen, returnFocusFallback]);
  // The same directory the server resolves `@handle` against, so what you can
  // pick is exactly what will resolve (INV-573). Fetched only once someone
  // actually types `@` — opening an issue should not cost an extra round trip.
  const [wantsMentions, setWantsMentions] = useState(false);
  const { data: agentsData } = useQuery<{ agents: UserSummary[] }>(AGENTS_QUERY, {
    variables: { teamKey: team?.key ?? null },
    skip: !team || !wantsMentions,
    fetchPolicy: 'cache-first',
  });
  const mentionables = agentsData?.agents ?? [];
  // The open issue's own contract, its description and any amendment an agent
  // proposed to it (INV-896, INV-1470): the board list carries none of them,
  // and this is where people open work.
  const { data: detailData, loading: detailLoading, refetch: refetchContract } = useQuery<
    { issue: (ContractValues & { id: string; description?: string | null; viewerCanWrite?: boolean; commitmentStatus?: IssueSummary['commitmentStatus']; pendingContractAmendment?: ContractAmendmentSummary | null; attributes?: Record<string, FieldValue> | null; fieldDefinitions?: FieldDefinitionSummary[]; attachments?: IssueSummary['attachments'] }) | null },
    { id: string }
  >(ISSUE_DETAIL_QUERY, {
    variables: { id: issue?.id ?? '' },
    // The description belongs to the open issue whether or not the contract
    // editor is on screen, so the query does not wait for it (INV-1470).
    skip: !issue,
    fetchPolicy: 'cache-and-network',
  });
  const amendmentDecisions = useContractAmendmentDecisions(() => refetchContract());
  // The description the drawer shows: the caller's own copy when it has one
  // (the issue page), otherwise the one the open-issue query brought. The
  // board list does not carry descriptions (INV-1470). No issue on screen yet
  // means no description either — the query has not answered.
  const detailIssue = detailData?.issue ?? null;
  const fetchedDescription =
    detailIssue && detailIssue.id === issue?.id ? detailIssue.description ?? '' : '';
  // The body is still on its way: nobody has it yet (INV-1470).
  const descriptionPending = !fetchedDescription && issue?.description === undefined && detailLoading;
  // The caller's own copy is the authority: the issue page always carries one,
  // and the board grows one after a save. Otherwise the body arrives with the
  // open issue's own query, and what the reader is writing outranks it (INV-1470).
  const savedDescription = (issue?.description !== undefined ? issue.description : fetchedDescription) ?? '';
  const drafts = useIssueDrafts(issue?.id ?? null, { title: issue?.title ?? '', description: savedDescription });
  const { title, description, comment: commentBody } = drafts;

  useEffect(() => {
    setSelectedStateId(issue?.state.id ?? '');
  }, [issue?.id, issue?.state.id]);

  useEffect(() => {
    setIsEditingTitle(false);
    setIsEditingDescription(false);
  }, [issue?.id]);

  useEffect(() => {
    setSelectedLabelIds(issue?.labels.nodes.map((label) => label.id) ?? []);
  }, [issue?.id, issue?.labels]);

  useEffect(() => {
    setSelectedAssigneeId(issue?.assignee?.id ?? '');
  }, [issue?.id, issue?.assignee?.id]);

  const states = useMemo(() => team?.states.nodes ?? [], [team]);

  const comments = useMemo(
    () =>
      issue
        ? [...issue.comments.nodes].sort(
            (left, right) => new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
          )
        : [],
    [issue],
  );
  if (!issue) {
    return null;
  }

  const activeIssue = issue;
  // A team Viewer reads this and cannot change it: every control says so by being
  // disabled, instead of failing after the person has done the work.
  const readOnly = (detailIssue?.id === activeIssue.id ? detailIssue.viewerCanWrite : undefined) === false || (team ? team.viewerCanWrite === false : false);
  const savingState = isSaving || readOnly;
  // Only the contract of the issue on screen: a query still answering for the previous one is ignored.
  const contract = detailData?.issue?.id === activeIssue.id ? detailData.issue : null;

  async function commitTitle() {
    if (isSavingTitleRef.current) {
      return;
    }

    const nextTitle = title.trim();

    if (!nextTitle || nextTitle === activeIssue.title) {
      drafts.dropTitle();
      return;
    }

    isSavingTitleRef.current = true;

    try {
      // A refused save throws: the title stays in the field, marked as unsaved.
      await onTitleSave(activeIssue, nextTitle);
      drafts.dropTitle();
    } finally {
      isSavingTitleRef.current = false;
    }
  }

  /** A refused save can mean someone else saved first: read their text, so the form says what a second save would replace. */
  async function showingLatest<T>(saving: Promise<T>): Promise<T> {
    try {
      return await saving;
    } catch (failure) {
      await Promise.resolve(refetchContract()).catch(() => undefined);
      throw failure;
    }
  }

  async function commitDescription() {
    if (description !== savedDescription) await showingLatest(onDescriptionSave(activeIssue, description));
    drafts.dropDescription();
    setIsEditingDescription(false);
  }

  const parentSummary = activeIssue.parent
    ? `${activeIssue.parent.identifier} — ${activeIssue.parent.title}`
    : t('issue.detail.noParent');

  function formatCommentTimestamp(createdAt: string) {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(createdAt));
  }

  function confirmIssueDelete(): boolean {
    return window.confirm(t('issue.confirm.deleteIssue', { identifier: activeIssue.identifier }));
  }

  function confirmCommentDelete(): boolean {
    return window.confirm(t('issue.confirm.deleteComment'));
  }

  function cancelDescription() {
    drafts.dropDescription();
    setIsEditingDescription(false);
  }

  function handleDrawerKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || !(event.target instanceof HTMLElement) || !event.currentTarget.contains(event.target)) return;
    const target = event.target;
    if (event.key === 'Escape') {
      if (target.closest('textarea, select, input:not([type="checkbox"]):not([type="radio"]), [contenteditable="true"]')) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'Tab' && frameRef.current) {
      const frame = frameRef.current;
      const tabbable = Array.from(frame.querySelectorAll<HTMLElement>(
        'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]',
      )).filter((element) => (element.tabIndex >= 0 || (element.isContentEditable && !element.hasAttribute('tabindex'))) &&
        !element.matches(':disabled') && !element.closest('[hidden], [inert]') &&
        (element.checkVisibility?.({ visibilityProperty: true }) ?? true));
      const first = tabbable[0];
      const last = tabbable[tabbable.length - 1];
      if (!tabbable.includes(target) || (event.shiftKey ? target === first : target === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  }

  return (
    <aside
      className={`issue-panel${layout === 'page' ? ' issue-panel--page' : ''}`}
      aria-label={layout === 'page' ? t('issue.detail.pageLabel') : t('issue.detail.drawerLabel')}
      aria-modal={layout === 'drawer' ? 'true' : undefined}
      role={layout === 'drawer' ? 'dialog' : undefined}
      onKeyDown={layout === 'drawer' ? handleDrawerKeyDown : undefined}
    >
      {layout === 'drawer' ? (
        <button
          type="button"
          className="issue-panel__backdrop"
          aria-label={t('issue.detail.closeDrawer')}
          tabIndex={-1}
          onClick={onClose}
        />
      ) : null}
      <section ref={frameRef} className={`issue-panel__frame${layout === 'page' ? ' issue-panel__frame--page' : ''}`}>
        {layout === 'drawer' ? <SessionEndedNotice /> : null}
        <div className="issue-panel__header">
          <div className="issue-panel__title-row">
            {team ? <Badge tone="accent" mono>{team.key}</Badge> : null}
            {/* Which project this is, at a glance (INV-1536). */}
            <ProjectBadge
              repository={activeIssue.repository}
              name={activeIssue.workProject?.title ?? (activeIssue.parent?.kind === 'PROJECT' ? activeIssue.parent.title : null)}
              emptyLabel={t('project.none')}
              data-testid="issue-panel-project"
            />
            <span className="mono issue-panel__identifier">{activeIssue.identifier}</span>
            {activeIssue.provenance ? (
              <span className="issue-panel__provenance">
                {activeIssue.provenance.actor ? (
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
                  // No actor was recorded (internal/service writes). Say what
                  // did happen rather than showing nothing, which reads as a bug.
                  t('issue.detail.proposedVia', {
                    path: [
                      activeIssue.provenance.source,
                      activeIssue.provenance.surface,
                      activeIssue.provenance.actorKind?.toLowerCase(),
                    ]
                      .filter(Boolean)
                      .join(' · ') || t('issue.detail.unidentifiedPath'),
                  })
                )}
              </span>
            ) : null}
          </div>
          <div className="issue-panel__header-actions">
            {layout === 'drawer' && (previousIssue || nextIssue) ? (
              <div className="issue-panel__nav-actions" aria-label={t('issue.detail.navigation')}>
                <button
                  type="button"
                  className="ui-action ui-action--subtle"
                  aria-label={t('issue.detail.previousIssue')}
                  disabled={!previousIssue || isSaving}
                  onClick={onPreviousIssue}
                >
                  {t('issue.detail.prev')}
                </button>
                <button
                  type="button"
                  className="ui-action ui-action--subtle"
                  aria-label={t('issue.detail.nextIssue')}
                  disabled={!nextIssue || isSaving}
                  onClick={onNextIssue}
                >
                  {t('issue.detail.next')}
                </button>
              </div>
            ) : null}
            {layout === 'drawer' ? (
              <Link className="ui-action ui-action--subtle" to={`/issue/${encodeURIComponent(activeIssue.identifier)}`}>
                {t('issue.detail.openFullPage')}
              </Link>
            ) : null}
            <button
              type="button"
              className="issue-panel__delete"
              disabled={savingState}
              onClick={() => {
                if (!confirmIssueDelete()) {
                  return;
                }

                void onIssueDelete(activeIssue).catch(() => undefined);
              }}
            >
              {t('issue.action.deleteIssue')}
            </button>
            <button ref={closeButtonRef} type="button" className="issue-panel__close" onClick={onClose}>
              {t('common.close')}
            </button>
          </div>
        </div>

        {/* A refused save says why right under the header, where the person just acted (INV-1534). */}
        {errorMessage ? <RefusalNotice placement="panel" message={errorMessage} next={errorNext} /> : null}
        {readOnly ? <p className="page-note page-note--wrap page-note--panel" role="note">{readOnlyTeamMessage()}</p> : null}

        <div className="issue-panel__body">
          <div className="issue-panel__main">
            {/*
              Auto-grows via CSS: the wrapper's ::after mirrors the text in the
              same grid cell, so the box is always as tall as its content. No
              measurement, so nothing goes stale when the font finishes loading
              or the panel changes width.
            */}
            <div className="issue-panel__title-autogrow" data-title={title}>
            <textarea
              ref={titleTextareaRef}
              aria-label={t('issue.field.title')}
              className="issue-panel__title-input"
              value={title}
              rows={1}
              disabled={savingState}
              onFocus={() => setIsEditingTitle(true)}
              onChange={(event) => drafts.setTitle(event.target.value)}
              onBlur={() => {
                setIsEditingTitle(false);
                if (cancelTitleRef.current) return;
                void commitTitle().catch(() => undefined);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Escape' && layout === 'drawer') {
                  event.preventDefault();
                  cancelTitleRef.current = true;
                  drafts.dropTitle();
                  closeButtonRef.current?.focus();
                  cancelTitleRef.current = false;
                } else if (event.key === 'Enter' && !event.shiftKey) {
                  event.preventDefault();
                  setIsEditingTitle(false);
                  void commitTitle().catch(() => undefined);
                }
              }}
            />
            </div>
            <span className="issue-panel__inline-hint" aria-live="polite">
              {readOnly ? null : isEditingTitle ? t('issue.detail.titleHintEdit') : t('issue.detail.titleHintEditable')}
            </span>
            {drafts.titleUnsaved && !isEditingTitle && !savingState ? (
              <UnsavedTitleNote saved={activeIssue.title} onSave={() => void commitTitle().catch(() => undefined)} onDiscard={drafts.dropTitle} />
            ) : null}

            <div className="issue-panel__section">
              <label className="issue-panel__label">{t('issue.field.description')}</label>
              {!readOnly && (isEditingDescription || drafts.descriptionUnsaved) ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }} onKeyDown={(event) => {
                  if (event.key !== 'Escape' || event.defaultPrevented || layout !== 'drawer') return;
                  event.preventDefault();
                  // A changed description is not thrown away on one key press (INV-2144).
                  if (drafts.descriptionUnsaved && !window.confirm(t('issue.detail.discardDescription'))) return;
                  cancelDescription();
                  closeButtonRef.current?.focus();
                }}>
                  <RichTextEditor
                    value={description}
                    onChange={drafts.setDescription}
                    placeholder={t('issue.field.descriptionPlaceholder')}
                    submitLabel={t('issue.action.save')}
                    disabled={savingState}
                    ariaLabel={t('issue.field.descriptionAria')}
                    onSubmit={() => void commitDescription().catch(() => undefined)}
                  />
                  {drafts.descriptionChangedMeanwhile ? <DraftNote tone="warn">{t('issue.draft.descriptionChanged')}</DraftNote> : null}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="ui-action ui-action--subtle"
                      onClick={cancelDescription}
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
                  {description ? (
                    <MarkdownRenderer content={description} />
                  ) : (
                    <span style={{ color: 'var(--fg-dim)', fontSize: 15 }}>
                      {/* The body is on its way: the board list does not carry it
                          (INV-1470). Do not invite a description that may
                          already be there. */}
                      {descriptionPending ? t('issue.detail.loadingDescription') : t('issue.field.descriptionPlaceholder')}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* The contract is what a claim is checked against, so it is edited here,
                where people actually open work; runs, evidence and audit stay on the full page. */}
            {onContractSave ? (
              <ContractSection
                workId={activeIssue.id}
                values={contract ?? activeIssue}
                committed={(contract?.commitmentStatus ?? activeIssue.commitmentStatus) === 'COMMITTED'}
                saving={savingState}
                readOnly={readOnly}
                onSave={(changes) => showingLatest(onContractSave(activeIssue, changes))}
                amendment={contract?.pendingContractAmendment ?? null}
                onAcceptAmendment={amendmentDecisions.accept}
                onRejectAmendment={amendmentDecisions.reject}
              />
            ) : null}
            {/* Delivery authorization and changes awaiting approval (INV-1023), same as the issue and work pages. */}
            <WorkFiles
              key={`files-${activeIssue.id}`}
              workId={activeIssue.id}
              files={(detailIssue && detailIssue.id === activeIssue.id ? detailIssue.attachments : null) ?? activeIssue.attachments ?? []}
              readOnly={readOnly}
              onChanged={() => void refetchContract()}
            />
            {/* What was delivered, where a person can open it (INV-1673). */}
            <WorkLinks key={`links-${activeIssue.id}`} workId={activeIssue.id} />

            <DeliverySection key={`delivery-${activeIssue.id}`} workId={activeIssue.id} compact />
            <div className="issue-panel__section" style={{ display: 'flex', gap: 6 }}>
              <DecisionLink key={`decision-${activeIssue.id}`} workId={activeIssue.id} version={activeIssue.state.id} />
              {onContractSave ? null : (
                <button
                  type="button"
                  className="ui-action ui-action--subtle"
                  onClick={() => navigate(`/issue/${activeIssue.id}#contract`)}
                >{t('issue.contract.title')}</button>
              )}
              <button
                type="button"
                className="ui-action ui-action--subtle"
                onClick={() => navigate(`/work/${activeIssue.id}`)}
              >{t('issue.action.workContext')}</button>
            </div>

            {/*
                The neighbourhood comes before the lists it summarises: it is the
                orientation — where this item sits, how its milestone is going,
                what it waits on — and "Sub-issues" and "Relations" are the
                detail under it (INV-1496).
            */}
            <IssueNeighbourhood
              key={`neighbourhood-${activeIssue.id}`}
              issueId={activeIssue.id}
              issueIdentifier={activeIssue.identifier}
              issueRepository={activeIssue.repository}
              onOpen={(issueId) => navigate(`/issue/${issueId}`)}
            />

            {activeIssue.children.nodes.length > 0 ? (
              <div className="issue-panel__section">
                <h2>{t('issue.section.subIssuesCount', { count: activeIssue.children.nodes.length })}</h2>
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
              </div>
            ) : null}

            <IssueRelations
              key={activeIssue.id}
              issueId={activeIssue.id}
              disabled={savingState}
              onOpen={(issueId) => navigate(`/issue/${issueId}`)}
            />

            {/*
                Activity: the server's timeline, so a delivery is visible here too —
                runs and evidence included, not only the fields (INV-3501).
                Comments stay in their own section below.
            */}
            <IssueTimeline
              issueId={activeIssue.id}
              comments={[]}
              refreshKey={`${activeIssue.revision}:${activeIssue.updatedAt}:${comments.length}`}
              renderComment={() => null}
            />

            <div className="issue-panel__section">
              <span className="issue-panel__label">{t('issue.section.comments')}</span>
              {comments.length > 0 ? (
                <ol className="discussion-list" aria-label={t('issue.section.commentsAria')}>
                  {comments.map((comment) => (
                    <li key={comment.id} className="discussion-entry">
                      <div className="discussion-entry__meta">
                        <ActorBadge
                          actor={comment.user}
                          onSelect={(picked) => navigate(`/agents/${picked}`)}
                        />
                        <div className="discussion-entry__actions">
                          <time dateTime={comment.createdAt}>
                            {formatCommentTimestamp(comment.createdAt)}
                          </time>
                          <button
                            type="button"
                            className="discussion-entry__delete"
                            aria-label={t('issue.action.deleteComment')}
                            disabled={savingState}
                            onClick={() => {
                              if (!confirmCommentDelete()) {
                                return;
                              }

                              void onCommentDelete(activeIssue, comment.id).catch(() => undefined);
                            }}
                          >
                            {t('issue.action.deleteComment')}
                          </button>
                        </div>
                      </div>
                      <MarkdownRenderer content={comment.body} className="discussion-entry__body" />
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="discussion-empty">{t('issue.section.noComments')}</p>
              )}

              <RichTextEditor
                value={commentBody}
                onChange={drafts.setComment}
                mentionables={mentionables}
                onMentionStart={() => setWantsMentions(true)}
                placeholder={t('issue.action.commentPlaceholder')}
                ariaLabel={t('issue.action.commentBody')}
                submitLabel={t('issue.action.addComment')}
                disabled={savingState}
                onSubmit={() => {
                  const nextBody = commentBody.trim();
                  if (!nextBody) return;
                  void onCommentCreate(activeIssue, nextBody).then(() => drafts.setComment('')).catch(() => undefined);
                }}
              />
            </div>
          </div>

          <aside className="issue-panel__rail" aria-label={t('issue.field.propertiesAria')}>
            <div className="issue-panel__properties">
              <div className="issue-panel__property-group">
                <label className="field-stack">
                  <span>{t('issue.field.state')}</span>
                  <Select
                    aria-label={t('issue.field.stateAria')}
                    value={selectedStateId}
                    disabled={savingState}
                    onChange={(event) => {
                      const nextStateId = event.target.value;
                      setSelectedStateId(nextStateId);
                      void onStateChange(activeIssue, nextStateId).catch(() => undefined);
                    }}
                  >
                    {states.map((state) => (
                      <option key={state.id} value={state.id}>
                        {state.name}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>

              {activeIssue.kind === 'ISSUE' || (activeIssue.pullRequests ?? []).length > 0 ? (
                <div className="issue-panel__property-group">
                  <span className="issue-panel__label">{t('issue.section.pullRequests')}</span>
                  <PullRequestList pullRequests={activeIssue.pullRequests} repository={activeIssue.repository} />
                </div>
              ) : null}

              <div className="issue-panel__property-group">
                <label className="field-stack">
                  <span>{t('assignee.label')}</span>
                  <Select
                    aria-label={t('issue.field.assigneeAria')}
                    value={selectedAssigneeId}
                    disabled={savingState}
                    onChange={(event) => {
                      const nextAssigneeId = event.target.value;
                      setSelectedAssigneeId(nextAssigneeId);
                      void onAssigneeChange(activeIssue, nextAssigneeId || null).catch(() => undefined);
                    }}
                  >
                    <option value="">{t('assignee.unassigned')}</option>
                    {users.map((user) => (
                      <option key={user.id} value={user.id}>
                        {user.name ?? user.email ?? user.id}
                      </option>
                    ))}
                  </Select>
                </label>
              </div>

              <div className="issue-panel__property-group">
                <span className="issue-panel__label">{t('issue.field.labels')}</span>
                <div className="issue-panel__chips" aria-label={t('issue.field.labelsAria')}>
                  {labels.length === 0 && (
                    <p className="issue-panel__empty-hint">{t('issue.field.noLabels')}</p>
                  )}
                  {labels.map((label) => {
                    const checked = selectedLabelIds.includes(label.id);

                    return (
                      <label key={label.id} className="issue-panel__checkbox">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={savingState}
                          onChange={(event) => {
                            // One Type per item (INV-749): turning a Type on replaces the other.
                            const nextLabelIds = toggleLabelId(selectedLabelIds, label.id, event.target.checked, labels);

                            setSelectedLabelIds(nextLabelIds);
                            void onLabelsChange(activeIssue, nextLabelIds).catch(() => undefined);
                          }}
                        />
                        <span>{label.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="issue-panel__property-group">
                <span className="issue-panel__label">{t('issue.field.parent')}</span>
                <p>{parentSummary}</p>
              </div>

              {onStructureChange ? (
                <div className="issue-panel__property-group">
                  <span className="issue-panel__label">{t('issue.field.structure')}</span>
                  <WorkStructureEditor
                    work={activeIssue}
                    disabled={savingState}
                    onUpdate={(update) => void onStructureChange(activeIssue, update).catch(() => undefined)}
                  />
                </div>
              ) : null}

              {/* Field definitions for this Kind × Type (INV-1514); the board list carries the values, the open-issue query the definitions. */}
              {onFieldsChange && detailIssue?.id === activeIssue.id && detailIssue.fieldDefinitions?.length ? (
                <div className="issue-panel__property-group">
                  <span className="issue-panel__label">{t('issue.field.fields')}</span>
                  <IssueFieldsPanel
                    definitions={detailIssue.fieldDefinitions}
                    attributes={activeIssue.attributes ?? detailIssue.attributes}
                    people={users}
                    disabled={savingState}
                    onUpdate={(update) => void onFieldsChange(activeIssue, update.attributes).catch(() => undefined)}
                  />
                </div>
              ) : null}

              <div className="issue-panel__property-group">
                <span className="issue-panel__label">{t('issue.section.claim')}</span>
                <fieldset className="observation-fieldset" disabled={readOnly}>
                  <ClaimControl workId={activeIssue.id} claim={activeIssue.claim} />
                </fieldset>
              </div>

              {activeIssue.bugSla ? (
                <div className="issue-panel__property-group">
                  <span className="issue-panel__label">{t('issue.section.bugSla')}</span>
                  <p>
                    <BugSlaBadge sla={activeIssue.bugSla} showMet />
                  </p>
                </div>
              ) : null}

              {activeIssue.followUpDeadline ? (
                <div className="issue-panel__property-group">
                  <span className="issue-panel__label">{t('issue.section.followUpDeadline')}</span>
                  <p>
                    <FollowUpDeadlineBadge deadline={activeIssue.followUpDeadline} showMet />
                  </p>
                </div>
              ) : null}

              <div className="issue-panel__property-group">
                <span className="issue-panel__label">{t('issue.section.subIssues')}</span>
                <p>
                  {activeIssue.children.nodes.length > 0
                    ? t.plural('issue.section.childCount', activeIssue.children.nodes.length)
                    : t('issue.section.noChildren')}
                </p>
                <fieldset className="observation-fieldset" disabled={readOnly}>
                  <AddSubIssueButton issue={activeIssue} />
                </fieldset>
              </div>
            </div>
          </aside>
        </div>

      </section>
    </aside>
  );
}
