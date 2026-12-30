import { AgentActivity } from './AgentActivity';
import { CombinedGraphQLErrors, ServerError } from '@apollo/client/errors';
import { useMutation, useQuery } from '@apollo/client/react';
import { AgentTrustPanel, type AgentTrustView } from '../components/AgentTrustPanel';
import { useMemo, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import { AGENTS_QUERY, AGENT_CREDENTIAL_REVOKE_MUTATION, AGENT_PROFILE_QUERY } from '../board/queries';
import type { UserSummary } from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { ActorBadge, presenceLabel } from '../components/ActorBadge';
import { ActorSuccessorControl } from '../components/ActorSuccessorControl';
import { AgentLifecycleActions } from '../components/AgentLifecycleActions';
import { Btn } from '../components/Primitives';
import { Checkbox } from '../components/controls';
import { ListRow } from '../components/list';
import { usePhoneScreen } from '../lib/phone-screen';
import { PageBody, PageHeader, PageToolbar } from '../components/layout';
import { EmptyState, InlineError, LoadingState, QueryErrorState } from '../components/status';
import { Message, useT } from '../i18n';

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
  const t = useT();
  const isPhone = usePhoneScreen();
  const navigate = useNavigate();
  const [activity, setActivity] = useState(false);
  const [showDeactivated, setShowDeactivated] = useState(false);
  const { data, loading, error, refetch } = useQuery<{ agents: UserSummary[] }>(AGENTS_QUERY, {
    variables: { teamKey: null, includeDeactivated: showDeactivated },
  });

  const agents = useMemo(() => data?.agents ?? [], [data]);
  const groups = useMemo(() => ([
    { key: 'agents', label: t('shell.nav.agents'), hint: t('admin.agents.groupAgentsHint'), rows: agents.filter((agent) => agent.actorKind !== 'SERVICE') },
    { key: 'services', label: t('admin.agents.groupServices'), hint: t('admin.agents.groupServicesHint'), rows: agents.filter((agent) => agent.actorKind === 'SERVICE') },
  ]), [agents, t]);

  if (loading) {
    return <AgentsStatePage title={t('shell.nav.agents')}><LoadingState>{t('admin.agents.loading')}</LoadingState></AgentsStatePage>;
  }

  if (error) {
    return <AgentsStatePage title={t('shell.nav.agents')}><QueryErrorState title={t('admin.agents.loadError')} onRetry={refetch} /></AgentsStatePage>;
  }

  const deactivated = (
    <Checkbox
      label={t('admin.agents.showDeactivated')}
      checked={showDeactivated}
      onChange={(event) => setShowDeactivated(event.target.checked)}
    />
  );

  return (
    <div className="observation-page">
      <PageHeader title={t('shell.nav.agents')} count={agents.length} actions={isPhone ? undefined : deactivated} />
      {isPhone ? <PageToolbar filters={deactivated} /> : null}
      <PageBody>
        <Btn aria-expanded={activity} onClick={() => setActivity(!activity)}>{t('admin.activity.title')}</Btn>
        {activity && <AgentActivity />}
        <p className="agent-directory__meta">
          <Message
            id="admin.agents.intro"
            values={{
              count: t.plural('admin.agents.actorCount', agents.length),
              link: <Link to={`/teams/${encodeURIComponent(readStoredTeamKey() ?? 'INV')}/settings?section=agents`}>{t('admin.agents.settingsLink')}</Link>,
            }}
          />
        </p>

      {agents.length === 0 ? (
        <EmptyState size="inline" title={t('admin.agents.noneYet')} />
      ) : (
        groups.filter((group) => group.rows.length > 0).map((group) => (
          <section key={group.key} className="issue-panel__section" aria-label={group.label}>
            <span className="issue-panel__label">{group.label}</span>
            <p className="agent-directory__meta agent-directory__hint">{group.hint}</p>
            {isPhone ? (
              <ul className="list-rows">
                {group.rows.map((agent) => (
                  <ListRow
                    key={agent.id}
                    className={agent.deactivatedAt ? 'agent-directory__row--deactivated' : undefined}
                    title={agent.name ?? agent.email ?? t('actor.unknown')}
                    onOpen={() => navigate(`/agents/${agent.handle ?? agent.id}`)}
                    detail={agent.description ? <span className="list-row__note">{agent.description}</span> : undefined}
                    meta={(
                      <>
                        <span>{agent.handle ? `@${agent.handle}` : t('admin.agents.noHandle')}</span>
                        <span>{agent.owner ? t('admin.agents.owner', { name: agent.owner.name ?? agent.owner.handle ?? agent.owner.id }) : t('admin.agents.phone.noOwner')}</span>
                        {agent.deactivatedAt ? <span>{t('admin.agents.phone.deactivated')}</span> : <span>{presenceLabel(t, agent)}</span>}
                      </>
                    )}
                  />
                ))}
              </ul>
            ) : (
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
                      ? t('admin.agents.owner', { name: agent.owner.name ?? agent.owner.handle ?? agent.owner.id })
                      : t('admin.agents.noOwner')}
                    {agent.credentialCounts
                      ? t.plural('admin.agents.liveCredentials', agent.credentialCounts.active)
                        + (agent.credentialCounts.revoked ? t('admin.agents.revokedCredentials', { count: agent.credentialCounts.revoked }) : '')
                      : ''}
                    {agent.deactivatedAt ? t('admin.agents.deactivated', { date: formatStamp(agent.deactivatedAt) }) : ''}
                  </span>
                  {!agent.handle && agent.actorKind === 'AGENT' ? (
                    <span className="agent-directory__meta">
                      {t('admin.agents.noHandle')}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
            )}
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
  const t = useT();
  const isPhone = usePhoneScreen();
  const navigate = useNavigate();
  const { data, loading, error, refetch } = useQuery<AgentProfileData>(AGENT_PROFILE_QUERY, {
    variables: { handle },
  });
  const [runRevoke] = useMutation<{ agentCredentialRevoke: { success: boolean } }, { id: string }>(AGENT_CREDENTIAL_REVOKE_MUTATION);
  const [revokeError, setRevokeError] = useState<string | null>(null);

  async function revoke(id: string) {
    if (!window.confirm(t('admin.agents.revokePrompt'))) return;
    setRevokeError(null);
    try {
      const result = await runRevoke({ variables: { id } });
      if (!result?.data?.agentCredentialRevoke.success) {
        setRevokeError(t('admin.agents.revokeRefused'));
        return;
      }
      await refetch();
    } catch (caught) {
      setRevokeError(caught instanceof Error ? caught.message : t('admin.agents.revokeFailed'));
    }
  }

  const backToAgents = <Btn variant="subtle" onClick={() => navigate('/agents')}>{t('admin.agents.back')}</Btn>;

  if (loading) {
    return <AgentsStatePage title={t('common.agent')} back={backToAgents}><LoadingState>{t('admin.agents.loadingProfile')}</LoadingState></AgentsStatePage>;
  }

  if (error) {
    const codes = CombinedGraphQLErrors.is(error) ? error.errors.map(({ extensions }) => extensions?.code) : [];
    const status = ServerError.is(error) ? error.statusCode : null;
    const signedOut = codes.includes('UNAUTHENTICATED') || status === 401;
    const forbidden = codes.includes('FORBIDDEN') || status === 403;
    return (
      <AgentsStatePage title={t('common.agent')} back={backToAgents}>
        <InlineError>
          {signedOut ? t('admin.agents.signInToView')
            : forbidden ? t('admin.agents.noAccess')
              : t('admin.agents.loadFailed')}
        </InlineError>
        {!signedOut && !forbidden ? (
          <Btn variant="subtle" onClick={() => void refetch().catch(() => undefined)}>{t('common.retry')}</Btn>
        ) : null}
      </AgentsStatePage>
    );
  }

  const profile = data?.agentProfile;

  if (!profile) {
    return (
      <AgentsStatePage title={t('common.agent')} back={backToAgents}>
        <EmptyState
          title={t('admin.agents.notFound')}
          body={t('admin.agents.notFoundBody', { handle })}
          action={<Btn variant="subtle" onClick={() => navigate('/agents')}>{t('admin.agents.backToAgents')}</Btn>}
        />
      </AgentsStatePage>
    );
  }

  const { actor, counts, credentials, receipts, timeline, viewerCanManage } = profile;

  return (
    <div className="observation-page">
      {isPhone ? <PageHeader title={t('common.agent')} /> : <PageHeader back={backToAgents} title={<ActorBadge actor={actor} />} />}
      <PageBody>
      {isPhone ? <h2 className="agent-profile__name"><ActorBadge actor={actor} /></h2> : null}
      <div className="agent-profile__intro">
        {actor.description ? (
          <p className="agent-directory__meta">{actor.description}</p>
        ) : null}
        <p className="agent-directory__meta">
          {actor.owner
            ? t('admin.agents.accountableOwner', { name: actor.owner.name ?? actor.owner.handle ?? actor.owner.id })
            : t('admin.agents.noOwnerRecorded')}
          {actor.deactivatedAt ? t('admin.agents.deactivatedAt', { date: formatStamp(actor.deactivatedAt) }) : ''}
        </p>
        {actor.agentCardUrl ? (
          <p className="agent-directory__meta">
            <Message id="admin.agents.agentCard" values={{ url: <code>{actor.agentCardUrl}</code> }} />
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

      <div className="agent-directory__counts" aria-label={t('admin.agents.activityCounts')}>
        <span>{t('admin.agents.countProposed', { count: counts.proposedWork })}</span>
        <span>{t('admin.agents.countOpenRequests', { count: counts.openRequests })}</span>
        <span>{t('admin.agents.countAnswered', { count: counts.answeredRequests })}</span>
        <span>{t('admin.agents.countRuns', { count: counts.runs })}</span>
        <span>{t('admin.agents.countEvidence', { count: counts.evidence })}</span>
      </div>

      <section className="issue-panel__section">
        <span className="issue-panel__label">{t('admin.agents.origin')}</span>
        <p className="agent-directory__meta agent-directory__hint">
          <Message
            id="admin.agents.originHint"
            values={{ link: <Link to={`/teams/${encodeURIComponent(credentials[0]?.teamKey ?? readStoredTeamKey() ?? 'INV')}/settings?section=agents`}>{t('admin.agents.settingsLink')}</Link> }}
          />
        </p>
        {revokeError ? <p className="agent-lifecycle__error" role="alert">{revokeError}</p> : null}
        {credentials.length === 0 ? (
          <p className="discussion-empty">
            {t('admin.agents.noCredential')}
          </p>
        ) : (
          <ul className="agent-directory__list">
            {credentials.map((credential) => (
              <li key={credential.id} className="agent-directory__row">
                <span>
                  <strong>{credential.name}</strong>
                  {credential.teamKey ? <span className="actor-badge__handle"> {credential.teamKey}</span> : null}
                  {credential.revokedAt ? <span className="actor-badge__kind"> {t('admin.agents.revokedBadge')}</span> : null}
                </span>
                <span className="agent-directory__meta">
                  {t('admin.agents.issued', { date: formatStamp(credential.createdAt) })}
                  {credential.issuedBy ? t('admin.agents.issuedBy', { name: credential.issuedBy.name ?? (credential.issuedBy.handle ? `@${credential.issuedBy.handle}` : credential.issuedBy.id) }) : t('admin.agents.issuerNotRecorded')}
                  {credential.expiresAt ? t('admin.agents.expires', { date: formatStamp(credential.expiresAt) }) : ''}
                </span>
                <span className="agent-directory__meta">{t('admin.agents.scopes', { scopes: credential.scopes.join(', ') })}</span>
                {viewerCanManage && !credential.revokedAt ? (
                  <span>
                    <Btn variant="ghost" size="md" onClick={() => void revoke(credential.id)}>{t('admin.agents.revoke')}</Btn>
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="issue-panel__section">
        <span className="issue-panel__label">{t('admin.agents.receipts')}</span>
        <p className="discussion-empty agent-directory__hint">
          {t('admin.agents.receiptsHint')}
        </p>
        {receipts.length === 0 ? (
          <p className="discussion-empty">{t('admin.agents.noReceipts')}</p>
        ) : (
          <ul className="agent-directory__list">
            {receipts.map((entry) => (
              <li key={entry.receipt.id} className="agent-directory__row" id={`receipt-${entry.receipt.id}`}>
                <details className="decision-receipt agent-directory__hint">
                  <summary>
                    <strong>
                      <Message
                        id="admin.agents.claimedBy"
                        values={{ name: entry.receipt.actor.handle ? `@${entry.receipt.actor.handle}` : entry.receipt.actor.name ?? '' }}
                      />
                    </strong>
                    {entry.receipt.sessionId ? t('admin.agents.inSession', { session: entry.receipt.sessionId }) : t('admin.agents.noSession')}
                    {entry.receipt.runtime ? t('admin.agents.onRuntime', { runtime: entry.receipt.runtime }) : ''}
                    {t('admin.agents.atTime', { time: formatStamp(entry.receipt.createdAt) })}
                    {' · '}
                    <button type="button" className="actor-badge__name--link" onClick={() => navigate(`/issue/${entry.work.identifier}`)}>{entry.work.identifier}</button>
                    {entry.surface ? <span className="agent-directory__meta"> · {entry.surface}</span> : null}
                    {' · '}
                    <button type="button" className="actor-badge__name--link" onClick={() => navigate(`/work/${entry.work.id}#audit-${entry.auditId}`)}>{t('admin.agents.audit')}</button>
                    <span className="agent-directory__meta">{t('admin.agents.contractRevision', { revision: entry.receipt.contractRevision })}</span>
                    {' — '}
                    <span>{entry.receipt.reasoning.length > 160 ? `${entry.receipt.reasoning.slice(0, 160)}…` : entry.receipt.reasoning}</span>
                  </summary>
                  <p className="decision-receipt__reasoning">{entry.receipt.reasoning}</p>
                  {([[t('admin.agents.reliedOn'), entry.receipt.evidence], [t('admin.agents.read'), entry.receipt.inputs]] as const).map(([label, refs]) =>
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
                              <span className="agent-directory__meta">{ref.preserved ? t('admin.agents.preserved') : t('admin.agents.pointerOnly')}</span>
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
        <span className="issue-panel__label">{t('admin.agents.recentActivity')}</span>
        {timeline.length === 0 ? (
          <p className="discussion-empty">{t('admin.agents.nothingRecorded')}</p>
        ) : (
          <ol className="agent-timeline">
            {timeline.map((entry, index) => (
              <li key={`${entry.at}-${index}`} className="agent-timeline__entry">
                <span className="agent-timeline__kind" title={entry.kind === 'decided' ? t('admin.agents.claimedTitle') : undefined}>
                  {entry.kind === 'decided' ? t('admin.agents.claimed') : entry.kind}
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
