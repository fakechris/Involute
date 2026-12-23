import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';
import { useMutation, useQuery } from '@apollo/client/react';
import { AgentTrustPanel, type AgentTrustView } from '../components/AgentTrustPanel';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { AGENTS_QUERY, AGENT_CREDENTIAL_REVOKE_MUTATION, AGENT_PROFILE_QUERY } from '../board/queries';
import type { UserSummary } from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { ActorBadge } from '../components/ActorBadge';
import { ActorSuccessorControl } from '../components/ActorSuccessorControl';
import { AgentLifecycleActions } from '../components/AgentLifecycleActions';
import { Btn } from '../components/Primitives';
import { Checkbox } from '../components/controls';
import { PageBody, PageHeader } from '../components/layout';
import { EmptyState, InlineError, LoadingState, QueryErrorState } from '../components/status';

interface AgentTimelineEntry {
  at: string;
  kind: string;
  detail: string | null;
  workIdentifier: string | null;
}

interface AgentProfileData {
  agentProfile: {
    actor: UserSummary;
    counts: {
      proposedWork: number;
      openRequests: number;
      answeredRequests: number;
      runs: number;
      evidence: number;
    };
    trust?: AgentTrustView | null;
    credentials: AgentCredentialSummary[];
    receipts: AgentReceiptEntry[];
    timeline: AgentTimelineEntry[];
    viewerCanManage: boolean;
  } | null;
}

interface ReceiptReference { kind: string; ref: string; version: string | null; digest: string | null; excerpt: string | null; preserved: boolean }
interface AgentReceiptEntry {
  auditId: string;
  surface: string | null;
  work: { id: string; identifier: string; title: string };
  receipt: {
    id: string; reasoning: string; runtime: string | null; sessionId: string | null; contractRevision: number; createdAt: string;
    actor: { id: string; name: string | null; handle: string | null; actorKind: string };
    evidence: ReceiptReference[]; inputs: ReceiptReference[];
  };
}

interface AgentCredentialSummary {
  id: string;
  name: string;
  scopes: string[];
  teamKey: string | null;
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  issuedBy?: { id: string; name: string | null; handle: string | null } | null;
}

/**
 * The directory, and one agent's page.
 *
 * Until this existed the only way to see which agents are in the system was to
 * read the credential list in Settings, which answers "what tokens exist" and
 * not "who can I ask".
 */
export function AgentsPage() {
  const { handle } = useParams<{ handle?: string }>();

  return handle ? <AgentProfile handle={handle} /> : <AgentList />;
}

function AgentList() {
  const navigate = useNavigate();
  const [showDeactivated, setShowDeactivated] = useState(false);
  const { data, loading, error, refetch } = useQuery<{ agents: UserSummary[] }>(AGENTS_QUERY, {
    variables: { teamKey: null, includeDeactivated: showDeactivated },
  });

  const agents = useMemo(() => data?.agents ?? [], [data]);
  const groups = useMemo(() => ([
    { key: 'agents', label: 'Agents', hint: 'Act through a credential; can propose, claim and answer.', rows: agents.filter((agent) => agent.actorKind !== 'SERVICE') },
    { key: 'services', label: 'Services', hint: 'Internal writers such as the GitHub webhook; no credential, never mentionable.', rows: agents.filter((agent) => agent.actorKind === 'SERVICE') },
  ]), [agents]);

  if (loading) {
    return <AgentsStatePage title="Agents"><LoadingState>Loading agents…</LoadingState></AgentsStatePage>;
  }

  if (error) {
    return <AgentsStatePage title="Agents"><QueryErrorState title="Could not load agents" onRetry={refetch} /></AgentsStatePage>;
  }

  return (
    <div className="observation-page">
      <PageHeader
        title="Agents"
        count={agents.length}
        actions={
          <Checkbox
            label="Show deactivated"
            checked={showDeactivated}
            onChange={(event) => setShowDeactivated(event.target.checked)}
          />
        }
      />
      <PageBody>
        <p className="agent-directory__meta">
          {agents.length} actor{agents.length === 1 ? '' : 's'}. Only agents with a handle can be
          mentioned. Credentials are issued by team owners in the team's <Link to={`/teams/${encodeURIComponent(readStoredTeamKey() ?? 'INV')}/settings?section=agents`}>Settings → Agent credentials</Link>.
        </p>

      {agents.length === 0 ? (
        <EmptyState size="inline" title="No agent actors yet." />
      ) : (
        groups.filter((group) => group.rows.length > 0).map((group) => (
          <section key={group.key} className="issue-panel__section" aria-label={group.label}>
            <span className="issue-panel__label">{group.label}</span>
            <p className="agent-directory__meta agent-directory__hint">{group.hint}</p>
            <ul className="agent-directory__list">
              {group.rows.map((agent) => (
                <li
                  key={agent.id}
                  className={`agent-directory__row${agent.deactivatedAt ? ' agent-directory__row--deactivated' : ''}`}
                >
                  <ActorBadge
                    actor={agent}
                    onSelect={(picked) => navigate(`/agents/${picked}`)}
                  />
                  {agent.description ? (
                    <span className="agent-directory__meta">{agent.description}</span>
                  ) : null}
                  <span className="agent-directory__meta">
                    {agent.owner
                      ? `owner: ${agent.owner.name ?? agent.owner.handle ?? agent.owner.id}`
                      : 'no owner recorded — nobody is accountable for this actor'}
                    {agent.credentialCounts
                      ? ` · ${agent.credentialCounts.active} live credential${agent.credentialCounts.active === 1 ? '' : 's'}${agent.credentialCounts.revoked ? `, ${agent.credentialCounts.revoked} revoked` : ''}`
                      : ''}
                    {agent.deactivatedAt ? ` · deactivated ${formatStamp(agent.deactivatedAt)}` : ''}
                  </span>
                  {!agent.handle && agent.actorKind === 'AGENT' ? (
                    <span className="agent-directory__meta">
                      No handle — cannot be mentioned. Issue it a new credential with a handle in Settings → Agent credentials.
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      </PageBody>
    </div>
  );
}

/** Header + body around a loading, error or not-found message. */
function AgentsStatePage({ title, back, children }: { title: string; back?: ReactNode; children: ReactNode }) {
  return (
    <div className="observation-page">
      <PageHeader title={title} back={back} />
      <PageBody>{children}</PageBody>
    </div>
  );
}

function formatStamp(iso: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));
}

function AgentProfile({ handle }: { handle: string }) {
  const navigate = useNavigate();
  const { data, loading, error, refetch } = useQuery<AgentProfileData>(AGENT_PROFILE_QUERY, {
    variables: { handle },
  });
  const [runRevoke] = useMutation<{ agentCredentialRevoke: { success: boolean } }, { id: string }>(AGENT_CREDENTIAL_REVOKE_MUTATION);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  async function revoke(id: string) {
    if (!window.confirm('Revoke this credential? Anything connected with it loses access immediately.')) return;
    setRevokeError(null);
    try {
      const result = await runRevoke({ variables: { id } });
      if (!result?.data?.agentCredentialRevoke.success) {
        setRevokeError('The server refused to revoke this credential.');
        return;
      }
      await refetch();
    } catch (caught) {
      setRevokeError(caught instanceof Error ? caught.message : 'Could not revoke the credential.');
    }
  }

  const backToAgents = <Btn variant="subtle" onClick={() => navigate('/agents')}>← Agents</Btn>;

  if (loading) {
    return <AgentsStatePage title="Agent" back={backToAgents}><LoadingState>Loading agent…</LoadingState></AgentsStatePage>;
  }

  if (error) {
    const codes = CombinedGraphQLErrors.is(error) ? error.errors.map(({ extensions }) => extensions?.code) : [];
    const status = ServerError.is(error) ? error.statusCode : null;
    const signedOut = codes.includes('UNAUTHENTICATED') || status === 401;
    const forbidden = codes.includes('FORBIDDEN') || status === 403;
    return (
      <AgentsStatePage title="Agent" back={backToAgents}>
        <InlineError>
          {signedOut ? 'Sign in to view this agent profile.'
            : forbidden ? 'You don’t have access to this agent profile. Return to Agents to see the agents you can access.'
              : 'Could not load this agent profile. Check your connection and try again.'}
        </InlineError>
        {!signedOut && !forbidden ? (
          <Btn variant="subtle" onClick={() => void refetch().catch(() => undefined)}>Retry</Btn>
        ) : null}
      </AgentsStatePage>
    );
  }

  const profile = data?.agentProfile;

  if (!profile) {
    return (
      <AgentsStatePage title="Agent" back={backToAgents}>
        <EmptyState
          title="Agent not found"
          body={`“${handle}” may no longer exist or you may not have access. Return to Agents to see the agents you can access.`}
          action={<Btn variant="subtle" onClick={() => navigate('/agents')}>Back to agents</Btn>}
        />
      </AgentsStatePage>
    );
  }

  const { actor, counts, credentials, receipts, timeline, viewerCanManage } = profile;

  return (
    <div className="observation-page">
      <PageHeader back={backToAgents} title={<ActorBadge actor={actor} />} />
      <PageBody>
      <div className="agent-profile__intro">
        {actor.description ? (
          <p className="agent-directory__meta">{actor.description}</p>
        ) : null}
        <p className="agent-directory__meta">
          {actor.owner
            ? `Accountable owner: ${actor.owner.name ?? actor.owner.handle ?? actor.owner.id}`
            : 'No owner recorded.'}
          {actor.deactivatedAt ? ` · Deactivated ${formatStamp(actor.deactivatedAt)}` : ''}
        </p>
        {actor.agentCardUrl ? (
          <p className="agent-directory__meta">
            Agent card: <code>{actor.agentCardUrl}</code>
          </p>
        ) : null}
      </div>

      {viewerCanManage ? (
        <>
          <AgentLifecycleActions actor={actor} onChanged={() => refetch()} />
          <ActorSuccessorControl actor={actor} onChanged={() => refetch()} />
        </>
      ) : null}
      {profile.trust ? <AgentTrustPanel actorId={actor.id} trust={profile.trust} canManage={viewerCanManage} onChanged={() => void refetch()} /> : null}

      <div className="agent-directory__counts" aria-label="Activity counts">
        <span>proposed {counts.proposedWork}</span>
        <span>open requests {counts.openRequests}</span>
        <span>answered {counts.answeredRequests}</span>
        <span>runs {counts.runs}</span>
        <span>evidence {counts.evidence}</span>
      </div>

      <section className="issue-panel__section">
        <span className="issue-panel__label">Origin</span>
        <p className="agent-directory__meta agent-directory__hint">
          Issue a new credential for this actor in a team's <Link to={`/teams/${encodeURIComponent(credentials[0]?.teamKey ?? readStoredTeamKey() ?? 'INV')}/settings?section=agents`}>Settings → Agent credentials</Link>.
        </p>
        {revokeError ? <p className="agent-lifecycle__error" role="alert">{revokeError}</p> : null}
        {credentials.length === 0 ? (
          <p className="discussion-empty">
            No credential on record — this actor cannot authenticate, so it can never answer.
          </p>
        ) : (
          <ul className="agent-directory__list">
            {credentials.map((credential) => (
              <li key={credential.id} className="agent-directory__row">
                <span>
                  <strong>{credential.name}</strong>
                  {credential.teamKey ? <span className="actor-badge__handle"> {credential.teamKey}</span> : null}
                  {credential.revokedAt ? <span className="actor-badge__kind"> REVOKED</span> : null}
                </span>
                <span className="agent-directory__meta">
                  issued {formatStamp(credential.createdAt)}
                  {credential.issuedBy ? ` by ${credential.issuedBy.name ?? (credential.issuedBy.handle ? `@${credential.issuedBy.handle}` : credential.issuedBy.id)}` : ' (issuer not recorded)'}
                  {credential.expiresAt ? ` · expires ${formatStamp(credential.expiresAt)}` : ''}
                </span>
                <span className="agent-directory__meta">scopes: {credential.scopes.join(', ')}</span>
                {viewerCanManage && !credential.revokedAt ? (
                  <span>
                    <Btn variant="ghost" size="md" onClick={() => void revoke(credential.id)}>Revoke</Btn>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="issue-panel__section">
        <span className="issue-panel__label">Decision receipts</span>
        <p className="discussion-empty agent-directory__hint">
          The actor's own account of what it knew and why it decided — a claim by the actor, bound to the audited write it explains. Not verified by the system.
        </p>
        {receipts.length === 0 ? (
          <p className="discussion-empty">No receipts recorded.</p>
        ) : (
          <ul className="agent-directory__list">
            {receipts.map((entry) => (
              <li key={entry.receipt.id} className="agent-directory__row" id={`receipt-${entry.receipt.id}`}>
                <details className="decision-receipt agent-directory__hint">
                  <summary>
                    <strong>Claimed by {entry.receipt.actor.handle ? `@${entry.receipt.actor.handle}` : entry.receipt.actor.name}</strong>
                    {entry.receipt.sessionId ? ` in session ${entry.receipt.sessionId}` : ' (no session recorded)'}
                    {entry.receipt.runtime ? ` on ${entry.receipt.runtime}` : ''}
                    {` at ${formatStamp(entry.receipt.createdAt)}`}
                    {' · '}
                    <button type="button" className="actor-badge__name--link" onClick={() => navigate(`/issue/${entry.work.identifier}`)}>{entry.work.identifier}</button>
                    {entry.surface ? <span className="agent-directory__meta"> · {entry.surface}</span> : null}
                    {' · '}
                    <button type="button" className="actor-badge__name--link" onClick={() => navigate(`/work/${entry.work.id}#audit-${entry.auditId}`)}>audit</button>
                    <span className="agent-directory__meta"> · contract rev {entry.receipt.contractRevision}</span>
                    {' — '}
                    <span>{entry.receipt.reasoning.length > 160 ? `${entry.receipt.reasoning.slice(0, 160)}…` : entry.receipt.reasoning}</span>
                  </summary>
                  <p className="decision-receipt__reasoning">{entry.receipt.reasoning}</p>
                  {([['Relied on (evidence)', entry.receipt.evidence], ['Read (inputs)', entry.receipt.inputs]] as const).map(([label, refs]) =>
                    refs.length > 0 ? (
                      <div key={label} className="decision-receipt__refs">
                        <strong>{label}</strong>
                        <ul>
                          {refs.map((ref, index) => (
                            <li key={`${ref.kind}-${ref.ref}-${index}`}>
                              <span className="mono">{ref.kind}</span> {ref.ref}
                              {ref.version ? ` @ ${ref.version}` : ''}
                              {ref.digest ? ` (${ref.digest})` : ''}
                              {' · '}
                              <span className="agent-directory__meta">{ref.preserved ? 'preserved' : 'pointer only — not frozen'}</span>
                              {ref.excerpt ? <blockquote>{ref.excerpt}</blockquote> : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null,
                  )}
                </details>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="issue-panel__section">
        <span className="issue-panel__label">Recent activity</span>
        {timeline.length === 0 ? (
          <p className="discussion-empty">Nothing recorded yet.</p>
        ) : (
          <ol className="agent-timeline">
            {timeline.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="agent-timeline__entry">
                <span className="agent-timeline__kind" title={entry.kind === 'decided' ? "The actor's own claim (decision receipt), not a verified fact" : undefined}>
                  {entry.kind === 'decided' ? 'claimed' : entry.kind}
                </span>
                {entry.workIdentifier ? (
                  <button
                    type="button"
                    className="actor-badge__name--link"
                    onClick={() => navigate(`/issue/${entry.workIdentifier}`)}
                  >
                    {entry.workIdentifier}
                  </button>
                ) : null}
                <span>{entry.detail}</span>
                <time dateTime={entry.at}>
                  {new Intl.DateTimeFormat(undefined, {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  }).format(new Date(entry.at))}
                </time>
              </li>
            ))}
          </ol>
        )}
      </section>
      </PageBody>
    </div>
  );
}
