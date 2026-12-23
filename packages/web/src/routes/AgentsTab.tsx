import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { Link } from 'react-router-dom';

import { AGENTS_QUERY, AGENT_OWNER_CANDIDATES_QUERY } from '../board/queries';
import type { UserSummary } from '../board/types';
import { readStoredTeamKey } from '../board/utils';

import { Checkbox, Field, Select, TextInput } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { DialogShell } from '../components/DialogShell';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { getGraphqlUrl } from '../lib/apollo';
import { copyText } from '../lib/clipboard';
import { formatDate, Message, useT, type PlainMessageKey } from '../i18n';

import { AGENT_CLIENTS, ANY_CLIENT_ID, mcpAddress } from './agent-connect';

// Mirrors the server's AGENT_SCOPES; `answer` was missing here, so UI-issued agents could not reply to requests (INV-606).
const AGENT_SCOPES = ['read', 'propose', 'claim', 'report', 'update', 'link', 'answer'] as const;

const HANDLE_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const EMAIL_SHAPE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The per-client guide the dialog's entries are drawn from. */
const AGENT_SETUP_GUIDE_URL = '/docs/agent-setup.md';

function deriveHandle(name: string): string {
  return name.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32);
}

const SCOPE_DESCRIPTIONS: Record<string, PlainMessageKey> = {
  read: 'settings.agents.scope.read',
  propose: 'settings.agents.scope.propose',
  claim: 'settings.agents.scope.claim',
  report: 'settings.agents.scope.report',
  update: 'settings.agents.scope.update',
  link: 'settings.agents.scope.link',
  answer: 'settings.agents.scope.answer',
};

interface AgentCredentialSummary {
  id: string;
  name: string;
  scopes: string[];
  createdAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
  user: { id: string; name: string; email: string; handle: string | null; deactivatedAt: string | null; owner: { id: string; name: string | null; handle: string | null } | null };
}

interface AgentsQueryData {
  teams: { nodes: Array<{ id: string; key: string; name: string; viewerCanManage?: boolean }> };
  agentCredentials: AgentCredentialSummary[];
}

/** The token of a credential just issued. It lives here until the dialog closes, and nowhere else. */
interface IssuedCredential {
  token: string;
  name: string;
  handle: string | null;
  scopes: string[];
  expiresAt: string | null;
}

const AGENTS_TAB_QUERY = gql`
  query AgentsTab($teamId: String!) {
    teams {
      nodes {
        id
        key
        name
      }
    }
    agentCredentials(teamId: $teamId) {
      id
      name
      scopes
      createdAt
      expiresAt
      revokedAt
      user {
        id
        name
        email
        handle
        deactivatedAt
        owner {
          id
          name
          handle
        }
      }
    }
  }
`;

const AGENT_CREATE_MUTATION = gql`
  mutation AgentCredentialCreate($input: AgentCredentialCreateInput!) {
    agentCredentialCreate(input: $input) {
      success
      message
      token
      credential {
        id
        name
        scopes
        expiresAt
        user { id handle }
      }
    }
  }
`;

const AGENT_REVOKE_MUTATION = gql`
  mutation AgentCredentialRevoke($id: String!) {
    agentCredentialRevoke(id: $id) {
      success
    }
  }
`;

type CopyOutcome = 'idle' | 'copied' | 'failed';

/**
 * A copy with a visible outcome: "copied" clears itself after a moment; a
 * failure stays until the next try, so the person sees it either way.
 */
function useCopy() {
  const [outcome, setOutcome] = useState<CopyOutcome>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback(async (text: string) => {
    window.clearTimeout(timer.current);
    if (await copyText(text)) {
      setOutcome('copied');
      timer.current = window.setTimeout(() => setOutcome('idle'), 2400);
    } else {
      setOutcome('failed');
    }
  }, []);
  return { outcome, copy };
}

function CopyOutcomeNote({ outcome }: { outcome: CopyOutcome }) {
  const t = useT();
  return (
    <span
      className={['agents-issued__copy-state', outcome === 'copied' ? 'agents-issued__copy-state--copied' : null, outcome === 'failed' ? 'agents-issued__copy-state--failed' : null].filter(Boolean).join(' ')}
      role="status"
    >
      {outcome === 'copied' ? t('settings.agents.copy.copied') : outcome === 'failed' ? t('settings.agents.copy.failed') : ''}
    </span>
  );
}

function CopyValue({ copyLabel, value, multiline }: { copyLabel: string; value: string; multiline?: boolean }) {
  const { outcome, copy } = useCopy();
  return (
    <div className="agents-issued__value">
      {multiline ? <pre className="agents-issued__snippet">{value}</pre> : <code>{value}</code>}
      <Btn variant="subtle" size="sm" onClick={() => void copy(value)}>{copyLabel}</Btn>
      <CopyOutcomeNote outcome={outcome} />
    </div>
  );
}

export function AgentsTab({ teamKey: fixedTeamKey }: { teamKey?: string } = {}) {
  const t = useT();
  const teamsQuery = useQuery<{ teams: AgentsQueryData['teams'] }>(gql`
    query AgentsTeams {
      teams {
        nodes {
          id
          key
          name
          viewerCanManage
        }
      }
    }
  `);
  // Issuing and revoking credentials is managing a team (OWNER or ADMIN);
  // only teams the server says this viewer manages are offered here.
  const teams = (teamsQuery.data?.teams.nodes ?? []).filter((team) => team.viewerCanManage);
  const storedKey = readStoredTeamKey();
  const [teamKey, setTeamKey] = useState('');
  const manageableKeys = new Set(teams.map((team) => team.key));
  // On a team's settings page the team is fixed; in Settings it can be chosen.
  const effectiveKey = [fixedTeamKey, teamKey, storedKey, teams[0]?.key].find((key): key is string => Boolean(key && manageableKeys.has(key))) ?? '';

  const { data, loading, refetch } = useQuery<AgentsQueryData>(AGENTS_TAB_QUERY, {
    variables: { teamId: effectiveKey },
    skip: !effectiveKey,
  });
  const [runCreate] = useMutation<
    { agentCredentialCreate: { success: boolean; message?: string | null; token: string | null; credential: { id: string; name: string; scopes: string[]; expiresAt: string | null; user: { id: string; handle: string | null } } | null } },
    { input: { team: string; name: string; email?: string; scopes: string[]; expiresAt?: string; handle?: string; ownerId?: string; runtime?: string; description?: string; agentCardUrl?: string } }
  >(AGENT_CREATE_MUTATION);
  // What already exists, so the form can say "this handle is taken" or
  // "this will add a credential to X" before the server has to.
  const directory = useQuery<{ agents: UserSummary[] }>(AGENTS_QUERY, { variables: { teamKey: null } });
  const owners = useQuery<{ viewer: { id: string } | null; users: { nodes: Array<Pick<UserSummary, 'id' | 'name' | 'email' | 'actorKind' | 'deactivatedAt'>> } }>(AGENT_OWNER_CANDIDATES_QUERY);
  const viewerId = owners.data?.viewer?.id ?? null;
  const [runRevoke] = useMutation<{ agentCredentialRevoke: { success: boolean } }, { id: string }>(AGENT_REVOKE_MUTATION);

  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [handleTouched, setHandleTouched] = useState(false);
  const [email, setEmail] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [runtime, setRuntime] = useState('');
  const [description, setDescription] = useState('');
  const [agentCardUrl, setAgentCardUrl] = useState('');
  const [scopes, setScopes] = useState<string[]>(['read', 'propose', 'claim', 'report', 'answer']);
  const [expiresAt, setExpiresAt] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  // The dialog has two steps: the form, then the token of what it issued. The
  // token is shown in the dialog and nowhere else, so it is in reach the
  // moment the button is pressed however long the table is (INV-3419).
  const [dialog, setDialog] = useState<'closed' | 'form' | 'token'>('closed');
  const [issued, setIssued] = useState<IssuedCredential | null>(null);
  const copyTokenRef = useRef<HTMLButtonElement | null>(null);
  // The launcher, which takes focus back once the dialog is gone (see below).
  const issueButtonRef = useRef<HTMLButtonElement | null>(null);
  const dialogWasOpen = useRef(false);

  const credentials = useMemo(() => data?.agentCredentials ?? [], [data]);
  const agents = useMemo(() => directory.data?.agents ?? [], [directory.data]);
  const humans = useMemo(
    () => (owners.data?.users.nodes ?? []).filter((user) => user.actorKind === 'HUMAN' && !user.deactivatedAt),
    [owners.data],
  );
  const effectiveOwnerId = ownerId || viewerId || '';
  const effectiveHandle = handleTouched ? handle.trim().toLowerCase() : deriveHandle(name);
  const trimmedEmail = email.trim().toLowerCase();
  const existingByEmail = trimmedEmail ? agents.find((agent) => agent.email?.toLowerCase() === trimmedEmail) ?? null : null;
  const handleOwner = effectiveHandle ? agents.find((agent) => agent.handle === effectiveHandle) ?? null : null;
  const handleTaken = Boolean(handleOwner && (!existingByEmail || handleOwner.id !== existingByEmail.id));
  const handleInvalid = Boolean(effectiveHandle) && !HANDLE_PATTERN.test(effectiveHandle);
  const emailInvalid = Boolean(trimmedEmail) && !EMAIL_SHAPE.test(trimmedEmail);
  const canSubmit = Boolean(name.trim() && effectiveKey && !pending && !handleTaken && !handleInvalid && !emailInvalid);

  // The token step takes focus with its Copy button: the form's controls are
  // gone by then, and focus must not fall back outside the dialog.
  useEffect(() => {
    if (dialog === 'token') copyTokenRef.current?.focus();
  }, [dialog]);

  // Focus returns to the launcher once the dialog is gone, after DialogShell's
  // own attempt: that one aims at what was focused when the dialog mounted,
  // which on the token step is a control of the form step, unmounted with it.
  useEffect(() => {
    if (dialog !== 'closed') {
      dialogWasOpen.current = true;
      return;
    }
    if (!dialogWasOpen.current) return;
    dialogWasOpen.current = false;
    issueButtonRef.current?.focus();
  }, [dialog]);

  function toggleScope(scope: string) {
    if (scope === 'read') return;
    setScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  }

  function resetForm() {
    setName('');
    setHandle('');
    setHandleTouched(false);
    setEmail('');
    setRuntime('');
    setDescription('');
    setAgentCardUrl('');
  }

  function openDialog() {
    resetForm();
    setError(null);
    setDialog('form');
  }

  function closeDialog(tokenSaved = false) {
    // Escape, the backdrop and the header button all land here. While the
    // credential is being issued nothing closes the form: the answer carries
    // the one-time token, and the form step turns into the token step when it
    // arrives. On the token step a slip would lose the token for good, so it
    // asks first.
    if (dialog === 'form' && pending) return;
    if (dialog === 'token' && !tokenSaved && !window.confirm(t('settings.agents.confirmHide'))) return;
    setDialog('closed');
    setIssued(null);
    setError(null);
  }

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) return;
    const issuedName = name.trim();
    setError(null);
    setPending(true);
    try {
      const result = await runCreate({
        variables: {
          input: {
            team: effectiveKey,
            name: issuedName,
            ...(trimmedEmail ? { email: trimmedEmail } : {}),
            ...(effectiveHandle ? { handle: effectiveHandle } : {}),
            ...(effectiveOwnerId ? { ownerId: effectiveOwnerId } : {}),
            ...(runtime.trim() ? { runtime: runtime.trim() } : {}),
            ...(description.trim() ? { description: description.trim() } : {}),
            ...(agentCardUrl.trim() ? { agentCardUrl: agentCardUrl.trim() } : {}),
            scopes,
            ...(expiresAt ? { expiresAt: new Date(expiresAt).toISOString() } : {}),
          },
        },
      });
      const payload = result.data?.agentCredentialCreate;
      if (!payload?.success || !payload?.token) {
        setError(payload?.message || t('settings.agents.error.create'));
        return;
      }
      setIssued({
        token: payload.token,
        name: payload.credential?.name ?? issuedName,
        handle: payload.credential?.user.handle ?? null,
        scopes: payload.credential?.scopes ?? scopes,
        expiresAt: payload.credential?.expiresAt ?? null,
      });
      resetForm();
      setDialog('token');
      await Promise.all([refetch(), directory.refetch()]);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('settings.agents.error.createShort'));
    } finally {
      setPending(false);
    }
  }

  async function handleRevoke(id: string) {
    if (!window.confirm(t('settings.agents.confirmRevoke'))) return;
    setError(null);
    try {
      await runRevoke({ variables: { id } });
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('settings.agents.error.revoke'));
    }
  }

  if (!teamsQuery.loading && teams.length === 0) {
    return (
      <>
        <SettingsSectionHeader title={t('settings.agents.title')}>
          {t('settings.agents.noTeam')}
        </SettingsSectionHeader>
      </>
    );
  }

  const issuedLink = issued?.handle ? `/agents/${issued.handle}` : null;
  const client = dialog === 'token' && issued ? <IssuedCredentialSetup credential={issued} copyTokenRef={copyTokenRef} /> : null;

  return (
    <>
      <SettingsSectionHeader
        title={t('settings.agents.title')}
        actions={<Btn variant="accent" size="md" ref={issueButtonRef} onClick={openDialog}>{t('settings.agents.issue')}</Btn>}
      >
        <Message id="settings.agents.intro" values={{ endpoint: <span className="mono"> {t('settings.agents.mcpPath')} </span> }} />
      </SettingsSectionHeader>

      {teams.length > 1 && !fixedTeamKey && (
        <div className="form-stack agents-tab__team">
          <Field label={t('settings.agents.team')}>
            <Select value={effectiveKey} onChange={(e) => setTeamKey(e.target.value)}>
              {teams.map((team) => (
                <option key={team.id} value={team.key}>{team.name}</option>
              ))}
            </Select>
          </Field>
        </div>
      )}

      {error && dialog === 'closed' ? <p role="alert" className="dialog-shell__error">{error}</p> : null}

      {loading ? (
        <p role="status" className="field__hint">{t('settings.agents.loading')}</p>
      ) : (
        <DataTable
          label={t('settings.agents.table.label')}
          rows={credentials}
          rowKey={(cred) => cred.id}
          empty={t('settings.agents.table.empty')}
          rowClassName={(cred) => (cred.revokedAt ? 'data-table__row--muted' : undefined)}
          columns={[
            {
              key: 'credential',
              header: t('settings.agents.table.credential'),
              render: (cred) => (
                <span className="data-table__primary">
                  <span>{cred.name}</span>
                  <span className="data-table__secondary">
                    <Link to={`/agents/${cred.user.handle ?? cred.user.id}`}>
                      {cred.user.handle ? `@${cred.user.handle}` : cred.user.name || cred.user.email}
                    </Link>
                    {cred.user.owner ? t('settings.agents.table.owner', { name: cred.user.owner.name ?? cred.user.owner.handle ?? cred.user.owner.id }) : t('settings.agents.table.noOwner')}
                    {cred.user.deactivatedAt ? t('settings.agents.table.deactivated') : ''}
                  </span>
                </span>
              ),
            },
            {
              key: 'scopes',
              header: t('settings.agents.table.scopes'),
              render: (cred) => <span className="mono data-table__secondary agents-tab__scopes">{cred.scopes.join(', ')}</span>,
            },
            {
              key: 'actions',
              header: '',
              align: 'end',
              render: (cred) => (cred.revokedAt
                ? <span className="data-table__secondary">{t('settings.agents.table.revoked')}</span>
                : <Btn variant="danger" onClick={() => void handleRevoke(cred.id)}>{t('settings.agents.revoke')}</Btn>),
            },
          ]}
        />
      )}

      {dialog === 'form' ? (
        <DialogShell
          variant="modal"
          title={t('settings.agents.dialog.title')}
          backdropLabel={t('settings.agents.dialog.backdrop')}
          onClose={() => closeDialog()}
          onSubmit={(event) => void handleCreate(event)}
          footer={
            <>
              <div className="dialog-shell__footer-start">
                {error ? <p role="alert" className="dialog-shell__error">{error}</p> : null}
              </div>
              <Btn variant="ghost" size="md" disabled={pending} onClick={() => closeDialog()}>{t('common.cancel')}</Btn>
              <Btn type="submit" variant="accent" size="md" disabled={!canSubmit} loading={pending}>
                {pending ? t('settings.agents.dialog.issuing') : t('settings.agents.issue')}
              </Btn>
            </>
          }
        >
          <div className="form-stack">
            <Field label={t('settings.agents.form.name')}>
              <TextInput aria-label={t('settings.agents.form.name')} placeholder={t('settings.agents.form.namePlaceholder')} value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field
              label={t('settings.agents.form.handle')}
              hint={t('settings.agents.form.handleHint')}
              error={handleTaken
                ? t('settings.agents.form.handleTaken', { handle: effectiveHandle, name: handleOwner?.name ?? handleOwner?.email ?? t('settings.agents.form.anotherActor') })
                : handleInvalid ? t('settings.agents.form.handleInvalid') : undefined}
            >
              <TextInput
                aria-label={t('settings.agents.form.handle')}
                placeholder={t('settings.agents.form.handlePlaceholder')}
                value={effectiveHandle}
                onChange={(e) => { setHandleTouched(true); setHandle(e.target.value); }}
              />
            </Field>
            <Field
              label={t('settings.agents.form.email')}
              error={emailInvalid ? t('settings.agents.form.emailInvalid') : undefined}
              hint={!emailInvalid && existingByEmail
                ? t('settings.agents.form.emailExisting', { name: existingByEmail.name ?? existingByEmail.email ?? '', handle: existingByEmail.handle ? ` (@${existingByEmail.handle})` : '' })
                : t('settings.agents.form.emailOptional')}
            >
              <TextInput aria-label={t('settings.agents.form.email')} placeholder={t('settings.agents.form.emailPlaceholder')} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label={t('settings.agents.form.owner')} htmlFor="agent-owner">
              <Select value={effectiveOwnerId} onChange={(e) => setOwnerId(e.target.value)}>
                {humans.length === 0 ? <option value="">{owners.loading ? t('settings.agents.form.loadingPeople') : t('settings.agents.form.you')}</option> : null}
                {humans.map((user) => (
                  <option key={user.id} value={user.id}>{user.name ?? user.email ?? user.id}{user.id === viewerId ? t('settings.agents.form.youSuffix') : ''}</option>
                ))}
              </Select>
            </Field>
            <Field label={t('settings.agents.form.runtime')}>
              <TextInput aria-label={t('settings.agents.form.runtime')} placeholder={t('settings.agents.form.runtimePlaceholder')} value={runtime} onChange={(e) => setRuntime(e.target.value)} />
            </Field>
            <Field label={t('settings.agents.form.description')} hint={t('settings.agents.form.descriptionHint')}>
              <TextInput aria-label={t('settings.agents.form.description')} placeholder={t('settings.agents.form.descriptionPlaceholder')} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <Field label={t('settings.agents.form.cardUrl')}>
              <TextInput aria-label={t('settings.agents.form.cardUrl')} placeholder={t('settings.agents.form.optional')} value={agentCardUrl} onChange={(e) => setAgentCardUrl(e.target.value)} />
            </Field>
            <div className="field">
              <span className="field__label">{t('settings.agents.form.scopes')}</span>
              <div className="checkbox-group">
                {AGENT_SCOPES.map((scope) => (
                  <Checkbox
                    key={scope}
                    title={SCOPE_DESCRIPTIONS[scope] ? t(SCOPE_DESCRIPTIONS[scope]!) : undefined}
                    label={<span className="mono">{scope}</span>}
                    checked={scopes.includes(scope)}
                    disabled={scope === 'read'}
                    onChange={() => toggleScope(scope)}
                  />
                ))}
              </div>
            </div>
            <Field label={t('settings.agents.form.expiry')}>
              <TextInput type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} aria-label={t('settings.agents.form.expiry')} />
            </Field>
          </div>
        </DialogShell>
      ) : null}

      {dialog === 'token' && issued ? (
        <DialogShell
          variant="modal"
          title={t('settings.agents.token.title')}
          eyebrow={[issued.name, issued.handle ? `@${issued.handle}` : null].filter(Boolean).join(' · ')}
          ariaLabel={t('settings.agents.token.ariaLabel')}
          closeLabel={t('settings.agents.token.hide')}
          backdropLabel={t('settings.agents.token.hide')}
          onClose={() => closeDialog()}
          footer={
            <>
              <div className="dialog-shell__footer-start">
                <span className="observation-hint">{t('settings.agents.token.revokeAnyTime')}</span>
              </div>
              <Btn variant="accent" size="md" onClick={() => closeDialog(true)}>{t('settings.agents.token.closeSaved')}</Btn>
            </>
          }
        >
          {client}
        </DialogShell>
      ) : null}
    </>
  );
}

/**
 * The token step of the dialog: the token, what it belongs to, and the way to
 * connect a client with it. A credential is shown once, so this is the only
 * moment to hand over the address and the client's configuration.
 */
function IssuedCredentialSetup({ credential, copyTokenRef }: { credential: IssuedCredential; copyTokenRef: RefObject<HTMLButtonElement | null> }) {
  const t = useT();
  const { outcome, copy } = useCopy();
  const [clientId, setClientId] = useState(ANY_CLIENT_ID);
  const url = mcpAddress(getGraphqlUrl(), window.location.origin);
  const recipe = AGENT_CLIENTS.find((candidate) => candidate.id === clientId);
  const agentPage = credential.handle ? `/agents/${credential.handle}` : null;

  return (
    <div className="agents-issued">
      <p className="agents-issued__warning" role="alert">
        <strong className="agents-issued__warning-title">{t('settings.agents.issued.copyNow')}</strong>
        {t('settings.agents.issued.warning')}
      </p>

      <Field label={t('settings.agents.issued.token')} hint={t('settings.agents.issued.tokenHint')}>
        <div className="agents-issued__value agents-issued__value--secret">
          <code>{credential.token}</code>
          <Btn variant="accent" size="md" ref={copyTokenRef} onClick={() => void copy(credential.token)}>{t('settings.agents.issued.copyToken')}</Btn>
          <CopyOutcomeNote outcome={outcome} />
        </div>
      </Field>

      <dl className="agents-issued__facts">
        <div>
          <dt>{t('settings.agents.issued.agent')}</dt>
          <dd>
            {agentPage ? (
              // A new tab: leaving this page would unmount the dialog and its one-time token.
              <Link to={agentPage} target="_blank" rel="noreferrer" title={t('settings.agents.issued.opensNewTab')}>{t('settings.agents.issued.openPage', { name: credential.name })}</Link>
            ) : credential.name}
          </dd>
        </div>
        <div>
          <dt>{t('settings.agents.issued.scopes')}</dt>
          <dd><span className="mono agents-tab__scopes">{credential.scopes.join(', ')}</span></dd>
        </div>
        {credential.expiresAt ? (
          <div>
            <dt>{t('settings.agents.issued.expires')}</dt>
            <dd>{formatDate(credential.expiresAt)}</dd>
          </div>
        ) : null}
      </dl>

      <section className="agents-issued__section">
        <h3 className="agents-issued__section-title">{t('settings.agents.issued.connect')}</h3>
        <Field label={t('settings.agents.issued.serverAddress')} hint={t('settings.agents.issued.serverAddressHint')}>
          <CopyValue copyLabel={t('settings.agents.issued.copyAddress')} value={url} />
        </Field>
        <Field label={t('settings.agents.issued.client')} hint={t('settings.agents.issued.clientHint')}>
          <Select aria-label={t('settings.agents.issued.client')} value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value={ANY_CLIENT_ID}>{t('settings.agents.issued.anyClient')}</option>
            {AGENT_CLIENTS.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>{candidate.label}</option>
            ))}
          </Select>
        </Field>
        {recipe ? (
          <>
            <Field
              label={t('settings.agents.issued.configuration')}
              hint={<Message id="settings.agents.issued.configHint" values={{ file: <code>{recipe.file}</code>, key: <code>{recipe.key}</code> }} />}
            >
              {/* Keyed by client: a copy result belongs to the value that was copied, not to the next client's entry. */}
              <CopyValue key={recipe.id} copyLabel={t('settings.agents.issued.copyConfiguration')} value={recipe.entry({ token: credential.token, url })} multiline />
            </Field>
            {recipe.command ? (
              <Field label={t('settings.agents.issued.command')} hint={recipe.note ? t(recipe.note) : undefined}>
                <CopyValue key={`${recipe.id}-command`} copyLabel={t('settings.agents.issued.copyCommand')} value={recipe.command({ token: credential.token, url })} multiline />
              </Field>
            ) : null}
          </>
        ) : (
          <Field label={t('settings.agents.issued.header')} hint={t('settings.agents.issued.headerHint')}>
            <CopyValue copyLabel={t('settings.agents.issued.copyHeader')} value={`Authorization: Bearer ${credential.token}`} />
          </Field>
        )}
        <p className="field__hint">
          {t('settings.agents.issued.guidePrefix')}{' '}
          <a href={AGENT_SETUP_GUIDE_URL} target="_blank" rel="noreferrer">{t('settings.agents.issued.guideLink')}</a>{t('settings.agents.issued.guideStop')}
        </p>
      </section>
    </div>
  );
}
