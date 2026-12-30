import { HandoffCard } from '../components/HandoffCard';
import { CoverageHints } from '../components/CoverageHints';
import { DeliverySection } from '../components/DeliveryPanel';
import { useQuery } from '@apollo/client/react';
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

import { usePhoneScreen } from '../lib/phone-screen';
import { IcoChevL } from '../components/Icons';
import { Btn } from '../components/Primitives';
import { EvidenceVerificationStatus, RetractEvidence, RunBinding } from '../components/ReviewEvidence';
import { ClaimControl } from '../components/ClaimControl';
import { ContractAmendmentPanel, useContractAmendmentDecisions } from '../components/ContractAmendmentPanel';
import { AgentRequestActions } from '../components/AgentRequestActions';
import { RespondToAgent } from '../components/RespondToAgent';
import { EvidenceAttachForm } from '../components/EvidenceAttachForm';
import { readOnlyTeamMessage } from '../lib/load-errors';
import { fetchSessionState, type SessionViewer } from '../lib/session';
import { WORK_CONTEXT_PAGE_QUERY } from '../work/queries';
import { DecisionLink } from '../components/DecisionLink';
import { HumanReviewSection } from '../components/HumanReviewSection';
import { PageBody, PageHeader } from '../components/layout';
import { Badge, EmptyState, LoadingState } from '../components/status';
import type {
  ReceiptReferenceSummary,
  WorkContextPageQueryData,
  WorkContextPageQueryVariables,
  WorkRef,
} from '../work/types';
import { isAuthenticationError } from '../lib/apollo';
import { kindLabel, Message, useT } from '../i18n';
import { WorkReferenceText } from '../components/WorkReference';
import { useUndoRefresh } from '../undo/useUndoRefresh';

/** The values the page prints as they are, in the language the app shows. */
const COMMITMENT_MESSAGE = {
  CANDIDATE: 'graph.context.commitmentCandidate',
  COMMITTED: 'graph.context.commitmentCommitted',
  REJECTED: 'graph.context.commitmentRejected',
} as const;

const RUN_STATUS_MESSAGE = {
  QUEUED: 'graph.context.runStatusQueued',
  RUNNING: 'graph.context.runStatusRunning',
  BLOCKED: 'graph.context.runStatusBlocked',
  COMPLETED: 'graph.context.runStatusCompleted',
  FAILED: 'graph.context.runStatusFailed',
} as const;

const ACTOR_KIND_MESSAGE = {
  HUMAN: 'graph.context.actorKindHuman',
  AGENT: 'graph.context.actorKindAgent',
  SERVICE: 'graph.context.actorKindService',
} as const;

const EVIDENCE_KIND_MESSAGE = {
  PR: 'graph.context.evidenceKindPr',
  TEST: 'graph.context.evidenceKindTest',
  LOG: 'graph.context.evidenceKindLog',
  SCREENSHOT: 'graph.context.evidenceKindScreenshot',
  ARTIFACT: 'graph.context.evidenceKindArtifact',
  DECISION: 'graph.context.evidenceKindDecision',
} as const;

function formatWhen(value: string | null | undefined): string {
  if (!value) {
    return '—';
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }
  return parsed.toLocaleString();
}

/** `markdown` for written contract text (outcome, scope, acceptance …); plain for short values. */
function ContractField({ label, value, markdown = false }: { label: string; value?: string | null | undefined; markdown?: boolean }) {
  return (
    <div className="observation-contract__item">
      <dt>{label}</dt>
      <dd>{value?.trim() ? (markdown ? <MarkdownRenderer content={value} size="sm" /> : value) : '—'}</dd>
    </div>
  );
}

function RelatedList({
  label,
  items,
  onOpen,
}: {
  label: string;
  items: WorkRef[];
  onOpen: (id: string) => void;
}) {
  const t = useT();
  return (
    <section className="work-context__section">
      <h2>{label}</h2>
      {items.length === 0 ? (
        <EmptyState size="inline" title={t('graph.context.none')} />
      ) : (
        <ul className="work-context__links">
          {items.map((item) => (
            <li key={item.id}>
              <button type="button" className="observation-card__id" onClick={() => onOpen(item.id)}>
                {item.identifier}
              </button>
              <span>{item.title}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function WorkContextPage() {
  const navigate = useNavigate();
  const { id } = useParams();
  const t = useT();
  const isPhone = usePhoneScreen();
  // Who is looking decides which request actions apply (INV-794).
  const [viewer, setViewer] = useState<SessionViewer | null>(null);
  useEffect(() => {
    fetchSessionState()
      .then((session) => setViewer(session.viewer))
      .catch(() => setViewer(null));
  }, []);
  const { data: liveData, previousData, error, loading, refetch } = useQuery<WorkContextPageQueryData, WorkContextPageQueryVariables>(
    WORK_CONTEXT_PAGE_QUERY,
    {
      skip: !id,
      variables: { id: id ?? '' },
    },
  );
  // A session that ends while the page is open keeps what was loaded (INV-2143).
  const keptWork = previousData?.workContext?.work ?? null;
  const keepAfterSignOut = isAuthenticationError(error) && Boolean(keptWork) && (keptWork?.id === id || keptWork?.identifier === id);
  const data = liveData ?? (keepAfterSignOut ? previousData : undefined);
  const bundle = data?.workContext ?? null;
  const { hash } = useLocation();
  useEffect(() => {
    if (bundle && /^#(claim|execution|request-[a-f0-9-]+)$/i.test(hash)) document.getElementById(hash.slice(1))?.scrollIntoView?.();
  }, [hash, bundle?.work.id]);
  useUndoRefresh(refetch);
  const amendmentDecisions = useContractAmendmentDecisions(() => refetch());
  // The agent that ran it most recently: who a decision it asked for goes back to (INV-794).
  // Runs arrive newest first.
  const latestAgent = (bundle?.runs ?? [])
    .map((run) => run.actor)
    .find((actor) => actor && actor.actorKind === 'AGENT' && actor.handle) ?? null;

  if (loading && !bundle) {
    return (
      <div className="observation-page">
        <PageHeader title={t('graph.context.title')} />
        <PageBody width="default">
          <LoadingState>{t('graph.context.loading')}</LoadingState>
        </PageBody>
      </div>
    );
  }

  if (error && !keepAfterSignOut) {
    return (
      <div className="observation-page">
        <PageHeader title={t('graph.context.title')} />
        <PageBody width="default">
          <div role="alert">
            <EmptyState
              title={t('graph.context.loadFailed')}
              body={t('graph.context.loadFailedBody')}
              action={<Btn variant="subtle" onClick={() => void refetch()}>{t('common.retry')}</Btn>}
            />
          </div>
        </PageBody>
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="observation-page">
        <PageHeader title={t('graph.context.title')} />
        <PageBody width="default">
          <EmptyState title={t('graph.context.notFound')} body={t('graph.context.notFoundBody')} />
        </PageBody>
      </div>
    );
  }

  const work = bundle.work;
  const readOnly = work.viewerCanWrite === false;

  return (
    <div className="observation-page">
      <PageHeader
        back={isPhone ? undefined : (
          <>
            <Btn variant="ghost" icon={<IcoChevL size={12} />} onClick={() => navigate(-1)}>
              {t('graph.context.back')}
            </Btn>
            <span className="mono">{work.identifier}</span>
          </>
        )}
        title={isPhone ? t('graph.context.title') : work.title}
        hint={(
          <>
            <Badge tone="accent">{t(COMMITMENT_MESSAGE[work.commitmentStatus])}</Badge>
            {' '}
            <span className="observation-card__meta">{work.state.name}</span>
            {' · '}
            <span className="observation-card__meta">{t('graph.context.revision', { revision: work.revision })}</span>
          </>
        )}
        actions={isPhone ? undefined : (
          <>
            <DecisionLink workId={work.id} version={work.revision} />
            <Btn variant="subtle" onClick={() => navigate(`/issue/${work.id}`)}>
              {t('graph.context.openIssuePage')}
            </Btn>
          </>
        )}
      />
      <PageBody width="default" className="work-context">
        {isPhone ? (
          <header className="work-context__head">
            <h2>{work.title}</h2>
            <p>
              <Link className="mono" to={`/issue/${work.id}`} aria-label={t('graph.context.openIssuePage')}>{work.identifier}</Link>
              <span>{t(COMMITMENT_MESSAGE[work.commitmentStatus])}</span>
              <span>{work.state.name}</span>
              <span>{t('graph.context.revision', { revision: work.revision })}</span>
            </p>
            <DecisionLink workId={work.id} version={work.revision} banner />
          </header>
        ) : null}
        {readOnly ? <p className="page-note page-note--wrap" role="note">{readOnlyTeamMessage()}</p> : null}
        <div id="execution"><DeliverySection workId={work.id} /></div>
        {work.commitmentStatus === 'CANDIDATE' ? (
          <section className="work-context__section">
            <h2>{t('issue.relations.candidate')}</h2>
            <p>{t('graph.context.candidateBody')}</p>
            <Link
              className="ui-action ui-action--accent"
              to={(work.labels?.nodes ?? []).some((label) => label.name.toLowerCase() === 'bug') ? '/candidates?type=bug' : '/candidates'}
            >
              {t('graph.context.triageCandidate')}
            </Link>
          </section>
        ) : null}
        <section className="work-context__section">
          <div className="work-context__section-head">
            <h2>{t('issue.contract.title')}</h2>
            <Btn variant="subtle" onClick={() => navigate(`/issue/${work.id}#contract`)}>
              {t('issue.contract.edit')}
            </Btn>
          </div>
          {/* Decide a proposed change before reviewing against the old terms (INV-869). */}
          {work.pendingContractAmendment ? (
            <fieldset className="observation-fieldset" disabled={readOnly}>
              <ContractAmendmentPanel
                amendment={work.pendingContractAmendment}
                onAccept={amendmentDecisions.accept}
                onReject={amendmentDecisions.reject}
              />
            </fieldset>
          ) : null}
          <dl className="observation-contract observation-contract--stack">
            <ContractField label={t('graph.context.kind')} value={kindLabel(work.kind)} />
            <ContractField label={t('issue.contract.outcome')} value={work.outcome} markdown />
            <ContractField label={t('issue.contract.scope')} value={work.scope} markdown />
            <ContractField label={t('issue.contract.constraints')} value={work.constraints} markdown />
            <ContractField label={t('issue.contract.acceptance')} value={work.acceptance} markdown />
            <ContractField label={t('issue.contract.verification')} value={work.verification} markdown />
            <ContractField label={t('graph.context.repository')} value={work.repository} />
            <ContractField label={t('graph.context.owner')} value={work.assignee?.name ?? work.assignee?.email} />
          </dl>
        </section>
        <RelatedList label={t('graph.context.parents')} items={bundle.ancestors} onOpen={(workId) => navigate(`/work/${workId}`)} />
        <RelatedList label={t('relation.blockedBy')} items={bundle.blockedBy} onOpen={(workId) => navigate(`/work/${workId}`)} />
        <RelatedList label={t('graph.context.blocks')} items={bundle.blocks} onOpen={(workId) => navigate(`/work/${workId}`)} />
        <section id="claim" className="work-context__section">
          <h2>{t('issue.section.claim')}</h2>
          <fieldset className="observation-fieldset" disabled={readOnly}>
            <ClaimControl workId={bundle.work.id} claim={bundle.claim} />
            {hash === '#claim' && !readOnly && <p>
              {bundle.claim ? t('admin.activity.release') : work.deliveryRootId
                ? <Link to={`/work/${work.deliveryRootId}#execution`}>{t('admin.activity.changeExecutor')}</Link>
                : <Link to={`/issue/${work.id}#successor`}>{t('admin.activity.choose')}</Link>}
            </p>}
          </fieldset>
        </section>
        {work.deliveryRootId ? <Link to={`/work/${work.deliveryRootId}`}>{t('graph.context.reviewDelivery')}</Link> : null}
        {work.state.type === 'REVIEW' && !work.deliveryRootId ? (
          <fieldset className="observation-fieldset" disabled={readOnly}>
            <HumanReviewSection work={work} onReviewed={() => refetch()} />
          </fieldset>
        ) : null}
        <section className="work-context__section">
          <h2>{t('graph.context.runs')}</h2>
          {latestAgent ? (
            <fieldset className="observation-fieldset" disabled={readOnly}>
              <RespondToAgent workId={bundle.work.id} agent={latestAgent} />
            </fieldset>
          ) : null}
          {bundle.runs.length === 0 ? (
            <EmptyState size="inline" title={t('graph.context.noRuns')} />
          ) : (
            <ul className="work-context__timeline">
              {bundle.runs.map((run) => (
                <li key={run.id}>
                  <strong className="mono">{run.publicId}</strong>
                  <span>{t(RUN_STATUS_MESSAGE[run.status] ?? 'graph.context.runStatusQueued')}</span>
                  {run.scheduleRound ? (
                    <span className="mono" title={t('graph.context.scheduledRunTitle')}>{t('graph.context.scheduledRun', { round: run.scheduleRound })}</span>
                  ) : null}
                  {run.presence === 'stale' ? (
                    <span className="work-context__stale" title={t('graph.context.staleTitle')}>{t('graph.context.stale')}</span>
                  ) : null}
                  {run.status === 'RUNNING' && run.lastActivityAt ? (
                    <span className="observation-card__meta">{t('graph.context.lastActivity', { when: formatWhen(run.lastActivityAt) })}</span>
                  ) : null}
                  {run.phase ? <span>{run.phase}</span> : null}
                  {run.summary ? <MarkdownRenderer content={run.summary} size="sm" className="work-context__summary" /> : null}
                  {/* What the run left behind (INV-1231). */}
                  {run.followups ? (
                    <span className="observation-card__meta" data-testid={`run-followups-${run.publicId}`}>
                      {run.followups.noneReason != null ? (
                        <Message id="graph.context.noFollowups" values={{ reason: run.followups.noneReason }} />
                      ) : (
                        <Message id="graph.context.followups" values={{ list: <WorkReferenceText text={run.followups.identifiers.join(', ')} /> }} />
                      )}
                    </span>
                  ) : null}
                  <span className="observation-card__meta">{t('graph.context.baseRevision', { revision: run.baseRevision ?? '—' })}</span>
                  <span className="observation-card__meta">{t('graph.context.claimId', { id: run.claimId ?? '—' })}</span>
                  <span className="observation-card__meta">{t('graph.context.actorId', { id: run.actorId ?? '—' })}</span>
                  <span className="observation-card__meta">
                    {formatWhen(run.startedAt)} → {formatWhen(run.endedAt)}
                  </span>
                  {run.externalUrl ? (
                    <a href={run.externalUrl} target="_blank" rel="noreferrer">
                      {run.externalUrl}
                    </a>
                  ) : null}
                  <RunBinding
                    run={run}
                    contractDigest={bundle.work.contractDigest ?? null}
                    repositoryProvider={bundle.work.repositoryProvider}
                    repositoryHost={bundle.work.repositoryHost}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="work-context__section">
          <h2>{t('graph.context.evidence')}</h2>
          <CoverageHints key={`${bundle.work.id}:${bundle.work.contractDigest}:${bundle.evidence.map(e => `${e.id}:${e.retractedAt}`).join(',')}:${bundle.runs.map(r => `${r.id}:${r.commitSha}:${r.pullRequestNumber}`).join(',')}`} workId={bundle.work.id} />
          <EvidenceAttachForm workId={bundle.work.id} />
          {bundle.evidence.length === 0 ? (
            <EmptyState size="inline" title={t('graph.context.noEvidence')} />
          ) : (
            <ul className="work-context__timeline">
              {bundle.evidence.map((item) => (
                <li key={item.id} style={item.retractedAt ? { opacity: 0.6 } : undefined}>
                  <strong>{t(EVIDENCE_KIND_MESSAGE[item.kind] ?? 'graph.context.evidenceKindArtifact')}</strong>
                  <a href={item.url} target="_blank" rel="noreferrer" style={item.retractedAt ? { textDecoration: 'line-through' } : undefined}>
                    {item.url}
                  </a>
                  {item.retractedAt ? (
                    <span title={item.retractReason ?? undefined}>
                      {t('graph.context.retractedBy', {
                        who: item.retractedBy?.handle ? `@${item.retractedBy.handle}` : item.retractedBy?.name ?? t('graph.context.someone'),
                        when: formatWhen(item.retractedAt),
                      })}
                      {item.supersededByWork ? (
                        <Message
                          id="graph.context.belongsTo"
                          values={{
                            identifier: <a href={`/issue/${item.supersededByWork.identifier}`}>{item.supersededByWork.identifier}</a>,
                          }}
                        />
                      ) : null}
                      {item.retractReason ? ` — ${item.retractReason}` : ''}
                    </span>
                  ) : null}
                  {item.summary ? <MarkdownRenderer content={item.summary} size="sm" className="work-context__summary" /> : null}
                  {item.retractedAt ? null : <EvidenceVerificationStatus evidence={item} />}
                  <fieldset className="observation-fieldset" disabled={readOnly}>
                    <RetractEvidence evidence={item} onRetracted={() => void refetch()} />
                  </fieldset>
                  <span className="observation-card__meta">{t('graph.context.runId', { id: item.runId ?? '—' })}</span>
                  <span className="observation-card__meta">{t('graph.context.actorId', { id: item.actorId ?? '—' })}</span>
                  <span className="observation-card__meta">{formatWhen(item.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="work-context__section">
          <h2>{t('graph.context.reviewDecisions')}</h2>
          {bundle.reviewDecisions.length === 0 ? (
            <EmptyState size="inline" title={t('graph.context.noReviewDecisions')} />
          ) : (
            <ul className="work-context__timeline">
              {bundle.reviewDecisions.map((decision) => (
                <li key={decision.id}>
                  <strong>{decision.decision === 'ACCEPTED' ? t('graph.context.decisionAccepted') : t('graph.context.decisionRejected')}</strong>
                  <span>{decision.reviewer.name ?? decision.reviewer.email ?? decision.reviewer.id}</span>
                  <span>{t('graph.context.revisionRange', { from: decision.fromRevision, to: decision.toRevision })}</span>
                  {decision.run ? <span className="mono">{decision.run.publicId}</span> : null}
                  {decision.reason ? <span>{decision.reason}</span> : null}
                  <span className="observation-card__meta">{formatWhen(decision.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="work-context__section">
          <h2>{t('graph.context.requests')}</h2>
          {(bundle.work.agentRequests ?? []).length === 0 ? (
            <EmptyState size="inline" title={t('graph.context.noRequests')} />
          ) : (
            <ul className="work-context__timeline">
              {[...(bundle.work.agentRequests ?? [])]
                .sort((a, b) => (a.rootRequestId ?? a.id).localeCompare(b.rootRequestId ?? b.id) || a.hopCount - b.hopCount)
                .map((request) => (
                  <li key={request.id} id={`request-${request.id}`} className="observation-card">
                    <span className="mono">{request.hopCount === 0 ? t('graph.context.asked') : t('graph.context.hop', { count: request.hopCount })}</span>
                    <span>{request.targetActor.handle ? `@${request.targetActor.handle}` : request.targetActor.name}</span>
                    <span className="mono">{request.state}</span>
                    <span>{request.presence}</span>
                    {request.handedOffFromId ? <a href={`#request-${request.handedOffFromId}`}>{t('graph.context.fromPrevious')}</a> : null}
                    {request.failureReason ? <span>{request.failureReason}</span> : null}
                    <span className="observation-card__meta">{t('graph.context.due', { when: formatWhen(request.deadlineAt) })}</span>
                    {request.body ? <p className="observation-card__body">{request.body}</p> : null}
                    <HandoffCard handoff={request.handoff} />
                    <AgentRequestActions request={request} viewer={viewer} />
                  </li>
                ))}
            </ul>
          )}
        </section>
        <section className="work-context__section">
          <h2>{t('graph.context.audits')}</h2>
          {bundle.audits.length === 0 ? (
            <EmptyState size="inline" title={t('graph.context.noAudits')} />
          ) : (
            <ul className="work-context__timeline">
              {bundle.audits.map((audit) => (
                <li key={audit.id} id={`audit-${audit.id}`}>
                  <strong>{t('graph.context.revision', { revision: audit.revision })}</strong>
                  <span>{t(ACTOR_KIND_MESSAGE[audit.actorKind] ?? 'graph.context.actorKindHuman')}</span>
                  {audit.actor?.name || audit.actor?.email ? (
                    <span>{audit.actor.name ?? audit.actor.email}</span>
                  ) : null}
                  {audit.surface ? <span>{audit.surface}</span> : null}
                  {audit.reason ? <span>{audit.reason}</span> : null}
                  {audit.claimGeneration != null ? <span>{t('graph.context.generation', { generation: audit.claimGeneration })}</span> : null}
                  <span className="observation-card__meta">{formatWhen(audit.createdAt)}</span>
                  {audit.receipt ? (
                    <details className="decision-receipt">
                      <summary>
                        {t('graph.context.receiptClaimedBy', { who: audit.receipt.actor.handle ? `@${audit.receipt.actor.handle}` : audit.receipt.actor.name ?? '' })}
                        {audit.receipt.sessionId ? t('graph.context.receiptSession', { session: audit.receipt.sessionId }) : ''}
                        {audit.receipt.runtime ? t('graph.context.receiptRuntime', { runtime: audit.receipt.runtime }) : ''}
                        {t('graph.context.receiptAt', { when: formatWhen(audit.receipt.createdAt) })}
                      </summary>
                      <p className="decision-receipt__reasoning">{audit.receipt.reasoning}</p>
                      {[[t('graph.context.receiptReliedOn'), audit.receipt.evidence], [t('graph.context.receiptRead'), audit.receipt.inputs]].map(([label, refs]) =>
                        (refs as ReceiptReferenceSummary[]).length > 0 ? (
                          <div key={label as string} className="decision-receipt__refs">
                            <span className="observation-card__meta">{label as string}</span>
                            <ul>
                              {(refs as ReceiptReferenceSummary[]).map((ref, index) => (
                                <li key={`${ref.kind}-${ref.ref}-${index}`}>
                                  <code>{ref.kind}</code> {ref.ref}
                                  {ref.version ? ` @ ${ref.version}` : ''}
                                  {ref.preserved ? null : (
                                    <span className="decision-receipt__unpreserved" title={t('graph.context.notPreservedTitle')}>
                                      {' '}{t('graph.context.notPreserved')}
                                    </span>
                                  )}
                                  {ref.excerpt ? <blockquote>{ref.excerpt}</blockquote> : null}
                                </li>
                              ))}
                            </ul>
                          </div>
                        ) : null,
                      )}
                      <p className="observation-card__meta">
                        {t('graph.context.receiptNote')}
                      </p>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </PageBody>
    </div>
  );
}
