import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useQuery } from '@apollo/client/react';
import { Link, useLocation, useNavigate } from 'react-router-dom';

import { openCreateIssueSurface } from '../app/shellStorage';
import { AGENTS_QUERY } from '../board/queries';
import { severityLabel } from '../board/severity';
import type { CommentSummary, IssueSummary, LabelSummary, RefusalNext, UserSummary, WorkflowStateSummary } from '../board/types';
import { FeishuThreadReply } from '../routes/FeishuThreadReply';
import { FollowMenu } from '../routes/PersonalWork';
import { kindLabel, priorityLabel, stateLabel, useT, workTypeLabel } from '../i18n';
import { dropSent, readDraft, writeDraft } from '../lib/drafts';
import { readOnlyTeamMessage } from '../lib/load-errors';
import type { SessionViewer } from '../lib/session';
import { criteria } from '../work/review-text';
import { isTypeLabel, toggleLabelId } from '../work/labels';
import { childPlacement, placementProjectKey, placementProjects } from '../work/placement';
import { GRAPH_PROJECTS_QUERY } from '../work/queries';
import type { GraphProjectsQueryData } from '../work/types';
import { BugCaptureSection } from './BugCaptureSection';
import { BugSlaBadge, FollowUpDeadlineBadge } from './BugSlaBadge';
import { ClaimControl } from './ClaimControl';
import { ContractAmendmentPanel, type useContractAmendmentDecisions } from './ContractAmendmentPanel';
import { CONTRACT_FIELDS, ContractSection, type ContractValues } from './ContractSection';
import { Field, TextArea } from './controls';
import { DecisionLink } from './DecisionLink';
import { DeliverySection } from './DeliveryPanel';
import { DialogShell } from './DialogShell';
import { DraftNote } from './DraftNote';
import { IssueNeighbourhood } from './graph/IssueNeighbourhood';
import { IcoCheck, IcoChevD, IcoClose, IcoCopy, IcoGraph, IcoLabel, IcoMore, IcoPlus, IcoProject } from './Icons';
import { IssueRelations } from './IssueRelations';
import { IssueTimeline } from './IssueTimeline';
import { PageHeader } from './layout';
import { MarkdownRenderer } from './MarkdownRenderer';
import { NeedInfoControl } from './NeedInfoControl';
import { OptionSheet, type SheetChoice } from './PhoneSheet';
import { Avatar, Btn, PriorityIcon } from './Primitives';
import { ProjectBadge, projectShortName } from './ProjectBadge';
import { PullRequestList } from './PullRequestLinks';
import { RefusalNotice } from './RefusalNotice';
import { RichTextEditor } from './RichTextEditor';
import { InlineError, QueryErrorState } from './status';
import { StatusIcon } from './StatusIcon';
import type { useIssueDrafts } from './useIssueDrafts';
import { WorkFiles } from './WorkFiles';
import { WorkLinks } from './WorkLinks';
import type { StructureUpdate } from './WorkStructureEditor';

const PRIORITIES = [1, 2, 3, 4, 0];

export interface PhoneIssueProps {
  issue: IssueSummary;
  states: readonly WorkflowStateSummary[];
  labels: LabelSummary[];
  users: UserSummary[];
  viewer: SessionViewer | null;
  readOnly: boolean;
  saving: boolean;
  error: { message: string; next: RefusalNext | null } | null;
  onDismissError: () => void;
  drafts: ReturnType<typeof useIssueDrafts>;
  /** Oldest first. */
  comments: CommentSummary[];
  renderComment: (comment: CommentSummary, star: ReactNode) => ReactNode;
  /** What the page says first: accepted automatically, superseded. */
  notes: ReactNode;
  /** Requests to agents and people; null when there are none. */
  requests: ReactNode;
  /** The properties without a chip of their own. */
  details: ReactNode;
  amendmentDecisions: ReturnType<typeof useContractAmendmentDecisions>;
  /** Over a list (`?issue=`): another issue opens here too, and Back leads through them to the list. */
  overList: boolean;
  onState: (stateId: string) => Promise<void>;
  onAssignee: (assigneeId: string | null) => Promise<void>;
  onLabels: (labelIds: string[]) => Promise<void>;
  onStructure: (update: StructureUpdate) => void;
  /** Saves the title and description drafts; false when they were not saved. */
  onSaveText: () => Promise<boolean>;
  onSaveContract: (changes: ContractValues) => Promise<void>;
  /** Posts the comment draft; throws when it was not posted. */
  onComment: () => Promise<void>;
  onDelete: () => void;
  onReload: () => void;
  children?: ReactNode;
}

type Open = 'menu' | 'state' | 'priority' | 'assignee' | 'project' | 'type' | 'text' | 'contract';

/**
 * An issue on a phone (INV-1385): one page that scrolls, with no column beside
 * it and no box that scrolls inside it. What changes the issue opens from the
 * bottom of the screen, what is read less often is folded, and the comment
 * field stays at the bottom. The same page over a list and on its own address.
 */
export function PhoneIssue(props: PhoneIssueProps) {
  const { issue, states, labels, users, viewer, readOnly, saving, error, drafts, comments, amendmentDecisions } = props;
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState<Open | null>(null);
  const [copied, setCopied] = useState(false);
  // The contract's draft is read from where it is kept, so dropping it asks for another look.
  const [, setDiscarded] = useState(0);
  const close = () => setOpen(null);
  const locked = saving || readOnly;
  const committed = issue.commitmentStatus === 'COMMITTED';
  const commentsRef = useRef<HTMLElement | null>(null);
  const acceptanceRef = useRef<HTMLElement | null>(null);

  // "/issue/:id#contract" (Work context, a decision) lands on the terms.
  useEffect(() => {
    if (location.hash === '#contract') acceptanceRef.current?.scrollIntoView?.({ block: 'start' });
  }, [location.hash, issue.id]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  function openIssue(work: { id: string; identifier?: string | undefined }) {
    const ref = work.identifier ?? work.id;
    if (!props.overList) {
      navigate(`/issue/${encodeURIComponent(ref)}`);
      return;
    }
    const params = new URLSearchParams(location.search);
    params.set('issue', ref);
    navigate({ pathname: location.pathname, search: `?${params.toString()}` });
  }

  const type = issue.labels.nodes.find((label) => isTypeLabel(label.name));
  const typeKey = (label: LabelSummary) => label.name.trim().toLowerCase();
  // "Bug" and "bug" are one type: offer it once, as the issue has it.
  const types = labels.filter((label) => isTypeLabel(label.name) && (label.id === type?.id
    || (typeKey(label) !== (type && typeKey(type)) && labels.find((other) => typeKey(other) === typeKey(label)) === label)));
  const isBug = type?.name.trim().toLowerCase() === 'bug';
  const project = issue.repository ? projectShortName(issue.repository) : issue.workProject?.title ?? (issue.parent?.kind === 'PROJECT' ? issue.parent.title : null);
  const assignee = issue.assignee ? issue.assignee.name ?? issue.assignee.email ?? issue.assignee.id : null;
  const above = issue.parent && issue.parent.kind !== 'PROJECT' ? issue.parent : null;
  const acceptance = criteria(issue.acceptance);
  const children = issue.children.nodes;
  const done = children.filter((child) => child.state?.type === 'COMPLETED').length;
  const canceled = states.find((state) => state.type === 'CANCELED');
  const placement = childPlacement(issue);
  const contractDraft = `contract:${issue.id}`;
  const hasContractDraft = !readOnly && readDraft<object | null>(contractDraft, null) !== null;
  const textUnsaved = !readOnly && (drafts.titleUnsaved || drafts.descriptionUnsaved);
  const addSubIssue = placement && !readOnly
    ? () => openCreateIssueSurface(navigate, location.pathname, placement, location.search)
    : null;

  function copyLink() {
    void navigator.clipboard?.writeText(`${window.location.origin}/issue/${encodeURIComponent(issue.identifier)}`).then(() => setCopied(true)).catch(() => undefined);
  }

  const chip = (kind: Open, name: string, value: string, icon?: ReactNode, shown?: ReactNode) => (
    <button key={kind} type="button" className="phone-chip" aria-haspopup="dialog" aria-label={t('issue.phone.property', { name, value })} disabled={locked} onClick={() => setOpen(kind)}>
      {icon}
      <span>{shown ?? value}</span>
    </button>
  );
  const pick = (key: string, label: string, chosen: boolean, onPick: () => Promise<void> | void, icon?: ReactNode): SheetChoice => ({
    key, label, icon, chosen, onPick: () => void Promise.resolve(onPick()).catch(() => undefined),
  });
  const eyebrow = <><span className="mono">{issue.identifier}</span> {issue.title}</>;

  // Me first, then everyone in the order the server gives.
  const people = [...users.filter((user) => user.id === viewer?.id), ...users.filter((user) => user.id !== viewer?.id)];
  const menu: SheetChoice[] = [
    ...(readOnly ? [] : [
      { key: 'text', label: t('issue.phone.editText'), icon: <IcoLabel size={18} />, onPick: () => setOpen('text') },
      { key: 'contract', label: t('issue.contract.edit'), icon: <IcoCheck size={18} />, onPick: () => setOpen('contract') },
    ]),
    ...(addSubIssue ? [{ key: 'sub', label: t('misc.subIssue.add'), icon: <IcoPlus size={18} />, onPick: addSubIssue }] : []),
    { key: 'copy', label: t('issue.action.copyLink'), icon: <IcoCopy size={18} />, onPick: copyLink },
    { key: 'work', label: t('issue.action.workContext'), icon: <IcoGraph size={18} />, onPick: () => navigate(`/work/${issue.id}`) },
    ...(readOnly || !canceled || issue.state.type === 'CANCELED' ? [] : [
      { key: 'cancel', label: t('issue.phone.cancelIssue'), icon: <IcoClose size={18} />, onPick: () => void props.onState(canceled.id).catch(() => undefined) },
    ]),
    ...(readOnly ? [] : [{
      key: 'delete',
      label: t('issue.action.deleteIssue'),
      icon: <IcoClose size={18} />,
      danger: true,
      onPick: () => { if (window.confirm(t('issue.phone.confirmDelete', { identifier: issue.identifier }))) props.onDelete(); },
    }]),
  ];

  const Root = props.overList ? 'div' : 'main';
  return (
    <Root className="phone-issue" aria-label={props.overList ? undefined : t('issue.detail.pageLabel')}>
      {props.children}
      <PageHeader
        title={<span className="mono">{issue.identifier}</span>}
        actions={<Btn className="phone-issue__menu" icon={<IcoMore size={20} />} aria-label={t('issue.action.more')} aria-haspopup="dialog" onClick={() => setOpen('menu')} />}
      />
      <div className="phone-issue__scroll" key={issue.id}>
        <article className="phone-issue__doc">
          <div className="phone-issue__head">
            {above || (issue.kind && issue.kind !== 'ISSUE') || issue.commitmentStatus === 'CANDIDATE' ? (
              <p className="phone-issue__above">
                {issue.commitmentStatus === 'CANDIDATE' ? <span>{t('issue.relations.candidate')}</span> : null}
                {issue.kind && issue.kind !== 'ISSUE' ? <span>{kindLabel(issue.kind)}</span> : null}
                {above ? (
                  <button type="button" onClick={() => openIssue(above)}>
                    {t('issue.phone.partOf', { identifier: above.identifier, title: above.title })}
                  </button>
                ) : null}
              </p>
            ) : null}
            <h2 className="phone-issue__title">{issue.title}</h2>
            <div className="phone-issue__chips" role="group" aria-label={t('issue.field.properties')}>
              {chip('state', t('issue.field.status'), stateLabel(issue.state), <StatusIcon stateName={issue.state.name} stateType={issue.state.type} size={18} />)}
              {chip('priority', t('misc.structure.priority'), priorityLabel(issue.priority), issue.priority > 0 ? <PriorityIcon level={issue.priority} size={16} /> : null)}
              {chip('assignee', t('assignee.label'), assignee ?? t('assignee.unassigned'), assignee ? <Avatar user={{ name: assignee }} size={24} /> : null)}
              {issue.kind === 'PROJECT' ? null : chip('project', t('board.phone.pickProject'), project ?? t('project.none'), <IcoProject size={18} />, project ? <ProjectBadge className="phone-issue__project" repository={issue.repository} name={project} /> : undefined)}
              {chip('type', t('issue.phone.type'), type ? workTypeLabel(type.name) : t('board.workFilter.noType'))}
            </div>
            {(isBug && issue.severity) || issue.bugSla || issue.followUpDeadline || issue.claim ? (
              <p className="phone-issue__facts">
                {isBug && issue.severity ? <span className="phone-issue__alert">{severityLabel(issue.severity)}</span> : null}
                {issue.bugSla ? <BugSlaBadge sla={issue.bugSla} showMet /> : null}
                {issue.followUpDeadline ? <FollowUpDeadlineBadge deadline={issue.followUpDeadline} showMet /> : null}
                {issue.claim ? <span>{t('issue.phone.claimedBy', { name: issue.claim.actor.name ?? issue.claim.actor.email ?? t('issue.claim.someone') })}</span> : null}
              </p>
            ) : null}
          </div>

          {readOnly ? <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p> : null}
          {props.notes}
          <DecisionLink key={`decision-${issue.id}`} workId={issue.id} version={issue.state.id} banner />
          {textUnsaved || hasContractDraft ? (
            <DraftNote
              tone="warn"
              actions={(
                <>
                  <Btn size="sm" variant="subtle" onClick={() => setOpen(textUnsaved ? 'text' : 'contract')}>{t('issue.phone.continueEditing')}</Btn>
                  <Btn
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (textUnsaved) {
                        drafts.dropTitle();
                        drafts.dropDescription();
                      } else {
                        writeDraft<object | null>(contractDraft, null, null);
                        setDiscarded((count) => count + 1);
                      }
                    }}
                  >
                    {t('issue.draft.discard')}
                  </Btn>
                </>
              )}
            >
              {textUnsaved ? t('issue.phone.textUnsaved') : t('issue.phone.contractUnsaved')}
            </DraftNote>
          ) : null}

          <section>
            <h2>{t('issue.field.description')}</h2>
            {issue.description?.trim() ? <MarkdownRenderer content={issue.description} /> : (
              <Nothing text={t('issue.phone.noDescription')} action={readOnly ? null : { label: t('issue.phone.addDescription'), run: () => setOpen('text') }} />
            )}
          </section>
          {issue.capture ? <BugCaptureSection capture={issue.capture} /> : null}

          <section ref={acceptanceRef}>
            <h2>{t('issue.contract.acceptance')}</h2>
            {issue.pendingContractAmendment ? (
              <fieldset className="observation-fieldset" disabled={readOnly}>
                <ContractAmendmentPanel key={issue.pendingContractAmendment.id} amendment={issue.pendingContractAmendment} onAccept={amendmentDecisions.accept} onReject={amendmentDecisions.reject} />
              </fieldset>
            ) : null}
            {acceptance.length > 0 ? (
              <ol className="phone-issue__criteria">
                {acceptance.map((line, index) => <li key={index}><MarkdownRenderer content={line} /></li>)}
              </ol>
            ) : issue.acceptance?.trim() ? <MarkdownRenderer content={issue.acceptance} /> : (
              <Nothing text={committed ? t('issue.phone.noAcceptance') : t('issue.phone.nothingWritten')} action={readOnly ? null : { label: t('issue.contract.addAcceptance'), run: () => setOpen('contract') }} />
            )}
          </section>

          {children.length > 0 || addSubIssue ? (
            <section>
              <h2>{t('issue.section.subIssues')} {children.length > 0 ? <small>{t('issue.phone.doneOf', { done, total: children.length })}</small> : null}</h2>
              {children.length > 0 ? (
                <ul className="phone-issue__box">
                  {children.map((child) => (
                    <li key={child.id}>
                      <button type="button" className="phone-issue__child" onClick={() => openIssue(child)}>
                        <span role="img" aria-label={child.state ? stateLabel(child.state) : undefined}><StatusIcon stateName={child.state?.name ?? ''} stateType={child.state?.type} size={20} /></span>
                        <span className="phone-issue__child-text">
                          <span>{child.title}</span>
                          <span className="mono">{child.identifier}</span>
                        </span>
                        {child.assignee ? <Avatar user={{ name: child.assignee.name ?? undefined }} size={28} /> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {addSubIssue ? <button type="button" className="phone-issue__link" onClick={addSubIssue}>{t('misc.subIssue.add')}</button> : null}
            </section>
          ) : null}

          {(issue.pullRequests ?? []).length > 0 || issue.repository ? (
            <section>
              <h2>{t('issue.section.pullRequests')}</h2>
              <PullRequestList pullRequests={issue.pullRequests} repository={issue.repository} />
            </section>
          ) : null}
          <IssueRelations key={`relations-${issue.id}`} issueId={issue.id} disabled={readOnly} onOpen={(id) => openIssue({ id })} />
          {props.requests}

          <div className="phone-issue__folds">
            <Fold title={t('issue.phone.restOfContract')} startOpen={location.hash === '#contract'}>
              <dl className="observation-contract observation-contract--stack">
                {CONTRACT_FIELDS.filter(({ key }) => key !== 'acceptance').map(({ key, labelKey }) => (
                  <div key={key} className="observation-contract__item">
                    <dt>{t(labelKey)}</dt>
                    <dd>{issue[key]?.trim() ? <MarkdownRenderer content={issue[key]!} /> : <span className="phone-issue__none">{t('issue.phone.nothingWritten')}</span>}</dd>
                  </div>
                ))}
              </dl>
              {readOnly ? null : <button type="button" className="phone-issue__link" onClick={() => setOpen('contract')}>{t('issue.contract.edit')}</button>}
            </Fold>
            <Fold title={t('issue.phone.details')} startOpen={location.hash === '#successor'}>
              {location.hash === '#successor' ? <p id="successor">{t('admin.activity.successorHint')}</p> : null}
              <div className="phone-issue__details">
                {props.details}
                <div className="issue-panel__prop-row issue-panel__prop-row--top">
                  <div className="issue-panel__prop-label">{t('issue.section.claim')}</div>
                  <div className="issue-panel__prop-value">
                    <fieldset className="observation-fieldset" disabled={readOnly}><ClaimControl workId={issue.id} claim={issue.claim} /></fieldset>
                  </div>
                </div>
              </div>
            </Fold>
            <Fold title={t('issue.phone.delivery')} note={issue.attachments?.length ? t.plural('issue.phone.fileCount', issue.attachments.length) : undefined}>
              <WorkFiles workId={issue.id} files={issue.attachments ?? []} readOnly={readOnly} onChanged={props.onReload} />
              <WorkLinks workId={issue.id} />
              <DeliverySection workId={issue.id} compact />
            </Fold>
            <Fold title={t('issue.phone.around')}>
              <IssueNeighbourhood issueId={issue.id} issueIdentifier={issue.identifier} issueRepository={issue.repository} onOpen={(id) => openIssue({ id })} />
            </Fold>
            <Fold title={t('issue.phone.history')}>
              <IssueTimeline
                issueId={issue.id}
                comments={comments}
                refreshKey={`${issue.revision}:${issue.updatedAt}:${comments.length}`}
                renderComment={(comment, star) => (
                  <div className="issue-activity__event">
                    <span className="phone-issue__said"><strong className="issue-timeline__actor">{comment.user?.name ?? comment.user?.email ?? t('actor.unknown')}</strong> {comment.body}</span>
                    {star}
                  </div>
                )}
              />
            </Fold>
          </div>

          <section ref={commentsRef}>
            <h2>{t('issue.section.comments')} {comments.length > 0 ? <small>{comments.length}</small> : null}</h2>
            {comments.length > 0 ? (
              <ol className="phone-issue__comments" aria-label={t('issue.section.commentsAria')}>
                {comments.map((comment) => <li key={comment.id}>{props.renderComment(comment, null)}</li>)}
              </ol>
            ) : <p className="phone-issue__none">{t('issue.phone.noComments')}</p>}
          </section>
          <div className="phone-issue__asks">
            <fieldset className="observation-fieldset" disabled={readOnly}>
              <NeedInfoControl issueId={issue.id} people={users} viewer={viewer} onChanged={props.onReload} />
            </fieldset>
            <FollowMenu key={`follow-${issue.id}`} issueId={issue.id} />
            {locked ? null : <FeishuThreadReply key={`feishu-${issue.id}`} issueId={issue.id} />}
          </div>
          {location.hash === '#instructions' ? <p id="instructions">{t('admin.activity.instructionHint')}</p> : null}
        </article>
      </div>

      {readOnly ? null : (
        <CommentBar
          key={`comment-${issue.id}`}
          teamKey={issue.team.key}
          value={drafts.comment}
          onChange={drafts.setComment}
          disabled={saving}
          onSubmit={async () => {
            const sent = drafts.comment;
            await props.onComment();
            drafts.setComment(dropSent(sent, ''));
            // The new comment is the last one: show that it is there.
            window.setTimeout(() => commentsRef.current?.scrollIntoView?.({ block: 'end' }), 60);
          }}
        />
      )}

      {/* While a form is open it says itself what was refused. */}
      {error && open !== 'text' && open !== 'contract' ? (
        <RefusalNotice placement="floating" message={error.message} next={error.next} onDismiss={props.onDismissError} />
      ) : null}
      {copied ? <section className="page-notice page-notice--floating" role="status"><p className="page-notice__text">{t('issue.phone.copied')}</p></section> : null}

      {open === 'menu' ? <OptionSheet title={issue.identifier} choices={menu} onClose={close} /> : null}
      {open === 'state' ? (
        <OptionSheet
          title={t('issue.field.status')}
          eyebrow={eyebrow}
          onClose={close}
          choices={states.map((state) => pick(state.id, stateLabel(state), state.id === issue.state.id, () => props.onState(state.id), <StatusIcon stateName={state.name} stateType={state.type} size={18} />))}
        />
      ) : null}
      {open === 'priority' ? (
        <OptionSheet
          title={t('misc.structure.priority')}
          eyebrow={eyebrow}
          onClose={close}
          choices={PRIORITIES.map((level) => pick(String(level), priorityLabel(level), level === issue.priority, () => { if (level !== issue.priority) props.onStructure({ priority: level }); }, <PriorityIcon level={level} size={18} />))}
        />
      ) : null}
      {open === 'assignee' ? (
        <OptionSheet
          title={t('assignee.label')}
          eyebrow={eyebrow}
          onClose={close}
          choices={[
            ...people.map((user) => {
              const name = user.name ?? user.email ?? user.id;
              return pick(user.id, user.id === viewer?.id ? t('issue.phone.you', { name }) : name, user.id === issue.assignee?.id, () => props.onAssignee(user.id), <Avatar user={{ name }} size={26} />);
            }),
            pick('', t('assignee.unassigned'), !issue.assignee, () => props.onAssignee(null), <Avatar user={null} size={26} />),
          ]}
        />
      ) : null}
      {open === 'type' ? (
        <OptionSheet
          title={t('issue.phone.type')}
          eyebrow={eyebrow}
          onClose={close}
          choices={[
            ...types.map((label) => pick(label.id, workTypeLabel(label.name), label.id === type?.id, () => props.onLabels(toggleLabelId(issue.labels.nodes.map((entry) => entry.id), label.id, true, labels)))),
            pick('', t('board.workFilter.noType'), !type, () => props.onLabels(issue.labels.nodes.filter((label) => !isTypeLabel(label.name)).map((label) => label.id))),
          ]}
        />
      ) : null}
      {open === 'project' ? <ProjectSheet issue={issue} eyebrow={eyebrow} onPick={props.onStructure} onClose={close} /> : null}
      {open === 'text' ? (
        <TextForm drafts={drafts} saving={saving} error={error?.message ?? null} onSave={props.onSaveText} onClose={close} />
      ) : null}
      {open === 'contract' ? (
        <DialogShell variant="side" title={t('issue.contract.edit')} onClose={close}>
          {error ? <InlineError>{error.message}</InlineError> : null}
          <ContractSection workId={issue.id} values={issue} committed={committed} saving={saving} onSave={props.onSaveContract} onDone={close} />
        </DialogShell>
      ) : null}
    </Root>
  );
}

function Nothing({ text, action }: { text: string; action: { label: string; run: () => void } | null }) {
  return (
    <>
      <p className="phone-issue__none">{text}</p>
      {action ? <button type="button" className="phone-issue__link" onClick={action.run}>{action.label}</button> : null}
    </>
  );
}

/** What is read less often. Its content, and what that asks the server for, waits until it is opened. */
function Fold({ title, note, startOpen = false, children }: { title: string; note?: string | undefined; startOpen?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <section className="phone-issue__fold">
      <h2>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span>{title}</span>
          {note ? <small>{note}</small> : null}
          <IcoChevD size={18} />
        </button>
      </h2>
      {open ? <div className="phone-issue__folded">{children}</div> : null}
    </section>
  );
}

function ProjectSheet({ issue, eyebrow, onPick, onClose }: { issue: IssueSummary; eyebrow: ReactNode; onPick: (update: StructureUpdate) => void; onClose: () => void }) {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<GraphProjectsQueryData>(GRAPH_PROJECTS_QUERY, { variables: { teamFilter: { key: { eq: issue.team.key } } } });
  const projects = placementProjects(data?.projectSummary).filter((project) => project.identifier);
  const isCurrent = (project: (typeof projects)[number]) =>
    issue.repository ? project.repository === issue.repository : !project.repository && project.identifier === (issue.workProject?.identifier ?? issue.parent?.identifier);
  return (
    <OptionSheet
      title={t('board.phone.pickProject')}
      eyebrow={eyebrow}
      onClose={onClose}
      empty={loading ? t('common.loading') : error && !data ? (
        <QueryErrorState title={t('issue.phone.projectsFailed')} onRetry={() => refetch()} />
      ) : (
        <Link to="/projects">{t('placement.createProject')}</Link>
      )}
      choices={projects.map((project) => ({
        key: placementProjectKey(project),
        label: project.name,
        icon: <IcoProject size={18} />,
        chosen: isCurrent(project),
        // Directly under the project; a milestone is picked under Details.
        onPick: () => {
          if (isCurrent(project)) return;
          const repository = project.repository || null;
          onPick({ parentId: project.identifier, ...(repository !== (issue.repository || null) ? { repository, cascadeRepository: true } : {}) });
        },
      }))}
    />
  );
}

/** The title and the description, on the whole screen. What is typed stays as a draft when it is closed or refused. */
function TextForm({ drafts, saving, error, onSave, onClose }: { drafts: PhoneIssueProps['drafts']; saving: boolean; error: string | null; onSave: () => Promise<boolean>; onClose: () => void }) {
  const t = useT();
  const [noTitle, setNoTitle] = useState(false);
  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (saving) return;
    if (!drafts.title.trim()) {
      setNoTitle(true);
      return;
    }
    if (await onSave()) onClose();
  }
  return (
    <DialogShell
      variant="side"
      title={t('issue.phone.editText')}
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      footer={<Btn type="submit" variant="accent" size="md" disabled={saving}>{t('issue.action.save')}</Btn>}
    >
      {error ? <InlineError>{error}</InlineError> : null}
      <Field label={t('issue.phone.title')} error={noTitle && !drafts.title.trim() ? t('issue.phone.needTitle') : undefined}>
        <TextArea rows={2} value={drafts.title} disabled={saving} onChange={(event) => drafts.setTitle(event.target.value.replace(/\n/g, ' '))} />
      </Field>
      <div className="phone-issue__write">
        <span className="field__label" aria-hidden="true">{t('issue.field.description')}</span>
        <RichTextEditor
          value={drafts.description}
          onChange={drafts.setDescription}
          placeholder={t('issue.field.descriptionPlaceholder')}
          ariaLabel={t('issue.field.descriptionAria')}
          onSubmit={() => void submit()}
          disabled={saving}
          hideSubmit
        />
      </div>
      {drafts.descriptionChangedMeanwhile ? <DraftNote tone="warn">{t('issue.phone.descriptionChanged')}</DraftNote> : null}
    </DialogShell>
  );
}

/** One line at the bottom of the screen; its formatting, files and mentions come with the keyboard. */
function CommentBar({ teamKey, value, onChange, disabled, onSubmit }: { teamKey: string; value: string; onChange: PhoneIssueProps['drafts']['setComment']; disabled: boolean; onSubmit: () => Promise<void> }) {
  const t = useT();
  const ref = useRef<HTMLDivElement | null>(null);
  const [writing, setWriting] = useState(false);
  const [wantsMentions, setWantsMentions] = useState(false);
  const { data } = useQuery<{ agents: UserSummary[] }>(AGENTS_QUERY, { variables: { teamKey }, skip: !wantsMentions, fetchPolicy: 'cache-first' });

  // It folds when the person turns to the page, not when the field loses the focus: on an
  // iPhone a press on one of its own buttons takes the focus away first.
  useEffect(() => {
    if (!writing) return;
    const onPress = (event: PointerEvent) => {
      if (event.target instanceof Node && !ref.current?.contains(event.target)) setWriting(false);
    };
    document.addEventListener('pointerdown', onPress);
    return () => document.removeEventListener('pointerdown', onPress);
  }, [writing]);

  return (
    <div ref={ref} className={`phone-issue__bar${writing || value.trim() ? ' phone-issue__bar--open' : ''}`} onFocus={() => setWriting(true)}>
      <RichTextEditor
        value={value}
        onChange={onChange}
        mentionables={data?.agents ?? []}
        onMentionStart={() => setWantsMentions(true)}
        placeholder={t('issue.phone.writeComment')}
        ariaLabel={t('issue.action.commentBody')}
        submitLabel={t('issue.action.comment')}
        disabled={disabled}
        onSubmit={() => {
          if (!value.trim()) return;
          void onSubmit().then(() => setWriting(false)).catch(() => undefined);
        }}
      />
    </div>
  );
}
