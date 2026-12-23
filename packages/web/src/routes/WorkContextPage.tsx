import { HandoffCard } from '../components/HandoffCard';
import { CoverageHints } from '../components/CoverageHints';
import { DeliverySection } from '../components/DeliveryPanel';
import { useQuery } from '@apollo/client/react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { MarkdownRenderer } from '../components/MarkdownRenderer';

import { IcoChevL } from '../components/Icons';
import { Btn } from '../components/Primitives';
import { EvidenceVerificationStatus, RetractEvidence, RunBinding } from '../components/ReviewEvidence';
import { ClaimControl } from '../components/ClaimControl';
import { ContractAmendmentPanel, useContractAmendmentDecisions } from '../components/ContractAmendmentPanel';
import { AgentRequestActions } from '../components/AgentRequestActions';
import { RespondToAgent } from '../components/RespondToAgent';
import { EvidenceAttachForm } from '../components/EvidenceAttachForm';
import { fetchSessionState, type SessionViewer } from '../lib/session';
import { WORK_CONTEXT_PAGE_QUERY } from '../work/queries';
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
import { WorkReferenceText } from '../components/WorkReference';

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
  return (
    <section className="work-context__section">
      <h2>{label}</h2>
      {items.length === 0 ? (
        <EmptyState size="inline" title="None" />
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
  const amendmentDecisions = useContractAmendmentDecisions(() => refetch());
  // The agent that ran it most recently: who a decision it asked for goes back to (INV-794).
  // Runs arrive newest first.
  const latestAgent = (bundle?.runs ?? [])
    .map((run) => run.actor)
    .find((actor) => actor && actor.actorKind === 'AGENT' && actor.handle) ?? null;

  if (loading && !bundle) {
    return (
      <div className="observation-page">
        <PageHeader title="Work context" />
        <PageBody width="default">
          <LoadingState>Loading work context…</LoadingState>
        </PageBody>
      </div>
    );
  }

  if (error && !keepAfterSignOut) {
    return (
      <div className="observation-page">
        <PageHeader title="Work context" />
        <PageBody width="default">
          <div role="alert">
            <EmptyState
              title="Could not load work context"
              body="The page did not load. The item may still exist. Try again."
              action={<Btn variant="subtle" onClick={() => void refetch()}>Retry</Btn>}
            />
          </div>
        </PageBody>
      </div>
    );
  }

  if (!bundle) {
    return (
      <div className="observation-page">
        <PageHeader title="Work context" />
        <PageBody width="default">
          <EmptyState title="Work not found" body="Check the identifier, for example INV-123." />
        </PageBody>
      </div>
    );
  }

  const work = bundle.work;

  return (
    <div className="observation-page">
      <PageHeader
        back={(
          <>
            <Btn variant="ghost" icon={<IcoChevL size={12} />} onClick={() => navigate(-1)}>
              Back
            </Btn>
            <span className="mono">{work.identifier}</span>
          </>
        )}
        title={work.title}
        hint={(
          <>
            <Badge tone="accent">{work.commitmentStatus.toLowerCase()}</Badge>
            {' '}
            <span className="observation-card__meta">{work.state.name}</span>
            {' · '}
            <span className="observation-card__meta">rev {work.revision}</span>
          </>
        )}
        actions={(
          <Btn variant="subtle" onClick={() => navigate(`/issue/${work.id}`)}>
            Open issue page
          </Btn>
        )}
      />
      <PageBody width="default" className="work-context">
        <DeliverySection workId={work.id} />
        {work.commitmentStatus === 'CANDIDATE' ? (
          <section className="work-context__section">
            <h2>Candidate</h2>
            <p>Nobody has committed to this yet. Committing or declining it happens in the candidate queue.</p>
            <Link
              className="ui-action ui-action--accent"
              to={(work.labels?.nodes ?? []).some((label) => label.name.toLowerCase() === 'bug') ? '/candidates?type=bug' : '/candidates'}
            >
              Triage this candidate
            </Link>
          </section>
        ) : null}
        <section className="work-context__section">
          <div className="work-context__section-head">
            <h2>Contract</h2>
            <Btn variant="subtle" onClick={() => navigate(`/issue/${work.id}#contract`)}>
              Edit contract
            </Btn>
          </div>
          {/* Decide a proposed change before reviewing against the old terms (INV-869). */}
          {work.pendingContractAmendment ? (
            <ContractAmendmentPanel
              amendment={work.pendingContractAmendment}
              onAccept={amendmentDecisions.accept}
              onReject={amendmentDecisions.reject}
            />
          ) : null}
          <dl className="observation-contract observation-contract--stack">
            <ContractField label="Kind" value={work.kind.toLowerCase()} />
            <ContractField label="Outcome" value={work.outcome} markdown />
            <ContractField label="Scope" value={work.scope} markdown />
            <ContractField label="Constraints" value={work.constraints} markdown />
            <ContractField label="Acceptance" value={work.acceptance} markdown />
            <ContractField label="Verification" value={work.verification} markdown />
            <ContractField label="Repository" value={work.repository} />
            <ContractField label="Owner" value={work.assignee?.name ?? work.assignee?.email} />
          </dl>
        </section>
        <RelatedList label="Parents" items={bundle.ancestors} onOpen={(workId) => navigate(`/work/${workId}`)} />
        <RelatedList label="Blocked by" items={bundle.blockedBy} onOpen={(workId) => navigate(`/work/${workId}`)} />
        <RelatedList label="Blocks" items={bundle.blocks} onOpen={(workId) => navigate(`/work/${workId}`)} />
        <section className="work-context__section">
          <h2>Claim</h2>
          <ClaimControl workId={bundle.work.id} claim={bundle.claim} />
        </section>
        {work.deliveryRootId ? <Link to={`/work/${work.deliveryRootId}`}>Review the delivery package</Link> : null}
        {work.state.type === 'REVIEW' && !work.deliveryRootId ? (
          <HumanReviewSection work={work} onReviewed={() => refetch()} />
        ) : null}
        <section className="work-context__section">
          <h2>Runs</h2>
          {latestAgent ? <RespondToAgent workId={bundle.work.id} agent={latestAgent} /> : null}
          {bundle.runs.length === 0 ? (
            <EmptyState size="inline" title="No runs" />
          ) : (
            <ul className="work-context__timeline">
              {bundle.runs.map((run) => (
                <li key={run.id}>
                  <strong className="mono">{run.publicId}</strong>
                  <span>{run.status.toLowerCase()}</span>
                  {run.scheduleRound ? <span className="mono" title="A scheduled run of this item">scheduled run {run.scheduleRound}</span> : null}
                  {run.presence === 'stale' ? (
                    <span className="work-context__stale" title="No report, evidence or comment from the agent for a long time">stale</span>
                  ) : null}
                  {run.status === 'RUNNING' && run.lastActivityAt ? (
                    <span className="observation-card__meta">last activity {formatWhen(run.lastActivityAt)}</span>
                  ) : null}
                  {run.phase ? <span>{run.phase}</span> : null}
                  {run.summary ? <MarkdownRenderer content={run.summary} size="sm" className="work-context__summary" /> : null}
                  {/* What the run left behind (INV-1231). */}
                  {run.followups ? (
                    <span className="observation-card__meta" data-testid={`run-followups-${run.publicId}`}>
                      {run.followups.noneReason != null ? (
                        <>No follow-ups: {run.followups.noneReason}</>
                      ) : (
                        <>Follow-ups: <WorkReferenceText text={run.followups.identifiers.join(', ')} /></>
                      )}
                    </span>
                  ) : null}
                  <span className="observation-card__meta">base rev {run.baseRevision ?? '—'}</span>
                  <span className="observation-card__meta">claim {run.claimId ?? '—'}</span>
                  <span className="observation-card__meta">actor {run.actorId ?? '—'}</span>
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
          <h2>Evidence</h2>
          <CoverageHints key={`${bundle.work.id}:${bundle.work.contractDigest}:${bundle.evidence.map(e => `${e.id}:${e.retractedAt}`).join(',')}:${bundle.runs.map(r => `${r.id}:${r.commitSha}:${r.pullRequestNumber}`).join(',')}`} workId={bundle.work.id} />
          <EvidenceAttachForm workId={bundle.work.id} />
          {bundle.evidence.length === 0 ? (
            <EmptyState size="inline" title="No evidence" />
          ) : (
            <ul className="work-context__timeline">
              {bundle.evidence.map((item) => (
                <li key={item.id} style={item.retractedAt ? { opacity: 0.6 } : undefined}>
                  <strong>{item.kind.toLowerCase()}</strong>
                  <a href={item.url} target="_blank" rel="noreferrer" style={item.retractedAt ? { textDecoration: 'line-through' } : undefined}>
                    {item.url}
                  </a>
                  {item.retractedAt ? (
                    <span title={item.retractReason ?? undefined}>
                      retracted by {item.retractedBy?.handle ? `@${item.retractedBy.handle}` : item.retractedBy?.name ?? 'someone'} {formatWhen(item.retractedAt)}
                      {item.supersededByWork ? <> · belongs to <a href={`/issue/${item.supersededByWork.identifier}`}>{item.supersededByWork.identifier}</a></> : null}
                      {item.retractReason ? ` — ${item.retractReason}` : ''}
                    </span>
                  ) : null}
                  {item.summary ? <MarkdownRenderer content={item.summary} size="sm" className="work-context__summary" /> : null}
                  {item.retractedAt ? null : <EvidenceVerificationStatus evidence={item} />}
                  <RetractEvidence evidence={item} onRetracted={() => void refetch()} />
                  <span className="observation-card__meta">run {item.runId ?? '—'}</span>
                  <span className="observation-card__meta">actor {item.actorId ?? '—'}</span>
                  <span className="observation-card__meta">{formatWhen(item.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="work-context__section">
          <h2>Review decisions</h2>
          {bundle.reviewDecisions.length === 0 ? (
            <EmptyState size="inline" title="No review decisions" />
          ) : (
            <ul className="work-context__timeline">
              {bundle.reviewDecisions.map((decision) => (
                <li key={decision.id}>
                  <strong>{decision.decision.toLowerCase()}</strong>
                  <span>{decision.reviewer.name ?? decision.reviewer.email ?? decision.reviewer.id}</span>
                  <span>rev {decision.fromRevision} → {decision.toRevision}</span>
                  {decision.run ? <span className="mono">{decision.run.publicId}</span> : null}
                  {decision.reason ? <span>{decision.reason}</span> : null}
                  <span className="observation-card__meta">{formatWhen(decision.createdAt)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="work-context__section">
          <h2>Requests</h2>
          {(bundle.work.agentRequests ?? []).length === 0 ? (
            <EmptyState size="inline" title="No requests to agents" />
          ) : (
            <ul className="work-context__timeline">
              {[...(bundle.work.agentRequests ?? [])]
                .sort((a, b) => (a.rootRequestId ?? a.id).localeCompare(b.rootRequestId ?? b.id) || a.hopCount - b.hopCount)
                .map((request) => (
                  <li key={request.id} id={`request-${request.id}`} className="observation-card">
                    <span className="mono">{request.hopCount === 0 ? 'asked' : `hop ${request.hopCount}`}</span>
                    <span>{request.targetActor.handle ? `@${request.targetActor.handle}` : request.targetActor.name}</span>
                    <span className="mono">{request.state}</span>
                    <span>{request.presence}</span>
                    {request.handedOffFromId ? <a href={`#request-${request.handedOffFromId}`}>← from previous</a> : null}
                    {request.failureReason ? <span>{request.failureReason}</span> : null}
                    <span className="observation-card__meta">due {formatWhen(request.deadlineAt)}</span>
                    {request.body ? <p className="observation-card__body">{request.body}</p> : null}
                    <HandoffCard handoff={request.handoff} />
                    <AgentRequestActions request={request} viewer={viewer} />
                  </li>
                ))}
            </ul>
          )}
        </section>
        <section className="work-context__section">
          <h2>Audits</h2>
          {bundle.audits.length === 0 ? (
            <EmptyState size="inline" title="No audits" />
          ) : (
            <ul className="work-context__timeline">
              {bundle.audits.map((audit) => (
                <li key={audit.id} id={`audit-${audit.id}`}>
                  <strong>rev {audit.revision}</strong>
                  <span>{audit.actorKind.toLowerCase()}</span>
                  {audit.actor?.name || audit.actor?.email ? (
                    <span>{audit.actor.name ?? audit.actor.email}</span>
                  ) : null}
                  {audit.surface ? <span>{audit.surface}</span> : null}
                  {audit.reason ? <span>{audit.reason}</span> : null}
                  {audit.claimGeneration != null ? <span>gen {audit.claimGeneration}</span> : null}
                  <span className="observation-card__meta">{formatWhen(audit.createdAt)}</span>
                  {audit.receipt ? (
                    <details className="decision-receipt">
                      <summary>
                        Receipt — claimed by {audit.receipt.actor.handle ? `@${audit.receipt.actor.handle}` : audit.receipt.actor.name}
                        {audit.receipt.sessionId ? ` in session ${audit.receipt.sessionId}` : ''}
                        {audit.receipt.runtime ? ` on ${audit.receipt.runtime}` : ''}
                        {` at ${formatWhen(audit.receipt.createdAt)}`}
                      </summary>
                      <p className="decision-receipt__reasoning">{audit.receipt.reasoning}</p>
                      {[['Relied on', audit.receipt.evidence], ['Read', audit.receipt.inputs]].map(([label, refs]) =>
                        (refs as ReceiptReferenceSummary[]).length > 0 ? (
                          <div key={label as string} className="decision-receipt__refs">
                            <span className="observation-card__meta">{label as string}</span>
                            <ul>
                              {(refs as ReceiptReferenceSummary[]).map((ref, index) => (
                                <li key={`${ref.kind}-${ref.ref}-${index}`}>
                                  <code>{ref.kind}</code> {ref.ref}
                                  {ref.version ? ` @ ${ref.version}` : ''}
                                  {ref.preserved ? null : (
                                    <span className="decision-receipt__unpreserved" title="A bare pointer: what was seen at the time cannot be reconstructed from it.">
                                      {' '}not preserved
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
                        This is the actor's own statement, saved at the time. It is not a verified account.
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
