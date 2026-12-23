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

const SCOPE_DESCRIPTIONS: Record<string, string> = {
  read: 'Search, read context, list ready work',
  propose: 'Create candidate work',
  claim: 'Claim committed work',
  report: 'Report runs and attach evidence',
  update: 'Update non-contract fields',
  link: 'Create typed work links',
  answer: 'Answer requests addressed to this actor',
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
  return (
    <span
      className={['agents-issued__copy-state', outcome === 'copied' ? 'agents-issued__copy-state--copied' : null, outcome === 'failed' ? 'agents-issued__copy-state--failed' : null].filter(Boolean).join(' ')}
      role="status"
    >
      {outcome === 'copied' ? 'Copied.' : outcome === 'failed' ? 'Could not copy. Select the text and copy it.' : ''}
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
    if (dialog === 'token' && !tokenSaved && !window.confirm('Hide the token? Involute cannot show it again. If it is lost, revoke the credential and issue a new one.')) return;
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
        setError(payload?.message || 'Could not issue the credential. Check the handle and email, and that you may manage this team.');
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
      setError(e instanceof Error ? e.message : 'Could not issue the credential.');
    } finally {
      setPending(false);
    }
  }

  async function handleRevoke(id: string) {
    if (!window.confirm('Revoke this credential? Connected agents lose access immediately.')) return;
    setError(null);
    try {
      await runRevoke({ variables: { id } });
      await refetch();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not revoke the credential.');
    }
  }

  if (!teamsQuery.loading && teams.length === 0) {
    return (
      <>
        <SettingsSectionHeader title="Agent credentials">
          Only a team owner can issue or revoke agent credentials. You do not manage any team.
        </SettingsSectionHeader>
      </>
    );
  }

  const issuedLink = issued?.handle ? `/agents/${issued.handle}` : null;
  const client = dialog === 'token' && issued ? <IssuedCredentialSetup credential={issued} copyTokenRef={copyTokenRef} /> : null;

  return (
    <>
      <SettingsSectionHeader
        title="Agent credentials"
        actions={<Btn variant="accent" size="md" ref={issueButtonRef} onClick={openDialog}>Issue credential</Btn>}
      >
        Issue revocable MCP tokens for AI agents. Tokens are shown once and work on
        <span className="mono"> /mcp </span> only. Only team owners can manage them.
      </SettingsSectionHeader>

      {teams.length > 1 && !fixedTeamKey && (
        <div className="form-stack agents-tab__team">
          <Field label="Team">
            <Select value={effectiveKey} onChange={(e) => setTeamKey(e.target.value)}>
              {teams.map((t) => (
                <option key={t.id} value={t.key}>{t.name}</option>
              ))}
            </Select>
          </Field>
        </div>
      )}

      {error && dialog === 'closed' ? <p role="alert" className="dialog-shell__error">{error}</p> : null}

      {loading ? (
        <p role="status" className="field__hint">Loading agents…</p>
      ) : (
        <DataTable
          label="Agent credentials"
          rows={credentials}
          rowKey={(cred) => cred.id}
          empty="No agent credentials yet."
          rowClassName={(cred) => (cred.revokedAt ? 'data-table__row--muted' : undefined)}
          columns={[
            {
              key: 'credential',
              header: 'Credential · actor',
              render: (cred) => (
                <span className="data-table__primary">
                  <span>{cred.name}</span>
                  <span className="data-table__secondary">
                    <Link to={`/agents/${cred.user.handle ?? cred.user.id}`}>
                      {cred.user.handle ? `@${cred.user.handle}` : cred.user.name || cred.user.email}
                    </Link>
                    {cred.user.owner ? ` · owner ${cred.user.owner.name ?? cred.user.owner.handle ?? cred.user.owner.id}` : ' · no owner'}
                    {cred.user.deactivatedAt ? ' · actor deactivated' : ''}
                  </span>
                </span>
              ),
            },
            {
              key: 'scopes',
              header: 'Scopes',
              render: (cred) => <span className="mono data-table__secondary agents-tab__scopes">{cred.scopes.join(', ')}</span>,
            },
            {
              key: 'actions',
              header: '',
              align: 'end',
              render: (cred) => (cred.revokedAt
                ? <span className="data-table__secondary">revoked</span>
                : <Btn variant="danger" onClick={() => void handleRevoke(cred.id)}>Revoke</Btn>),
            },
          ]}
        />
      )}

      {dialog === 'form' ? (
        <DialogShell
          variant="modal"
          title="Issue a credential"
          backdropLabel="Close without issuing"
          onClose={() => closeDialog()}
          onSubmit={(event) => void handleCreate(event)}
          footer={
            <>
              <div className="dialog-shell__footer-start">
                {error ? <p role="alert" className="dialog-shell__error">{error}</p> : null}
              </div>
              <Btn variant="ghost" size="md" disabled={pending} onClick={() => closeDialog()}>Cancel</Btn>
              <Btn type="submit" variant="accent" size="md" disabled={!canSubmit} loading={pending}>
                {pending ? 'Issuing…' : 'Issue credential'}
              </Btn>
            </>
          }
        >
          <div className="form-stack">
            <Field label="Agent name">
              <TextInput aria-label="Agent name" placeholder="e.g. Codex review" value={name} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field
              label="Handle"
              hint="Mention as @handle."
              error={handleTaken
                ? `@${effectiveHandle} already belongs to ${handleOwner?.name ?? handleOwner?.email ?? 'another actor'}. Pick another handle.`
                : handleInvalid ? 'Handles are 1–32 characters of a-z, 0-9, _ or -.' : undefined}
            >
              <TextInput
                aria-label="Handle"
                placeholder="handle"
                value={effectiveHandle}
                onChange={(e) => { setHandleTouched(true); setHandle(e.target.value); }}
              />
            </Field>
            <Field
              label="Email"
              error={emailInvalid ? 'That is not an email address.' : undefined}
              hint={!emailInvalid && existingByEmail
                ? `This adds a credential to the existing actor ${existingByEmail.name ?? existingByEmail.email}${existingByEmail.handle ? ` (@${existingByEmail.handle})` : ''}; no new actor is created.`
                : 'Optional; generated if blank.'}
            >
              <TextInput aria-label="Email" placeholder="agent@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label="Accountable owner" htmlFor="agent-owner">
              <Select value={effectiveOwnerId} onChange={(e) => setOwnerId(e.target.value)}>
                {humans.length === 0 ? <option value="">{owners.loading ? 'Loading people…' : 'You'}</option> : null}
                {humans.map((user) => (
                  <option key={user.id} value={user.id}>{user.name ?? user.email ?? user.id}{user.id === viewerId ? ' (you)' : ''}</option>
                ))}
              </Select>
            </Field>
            <Field label="Runtime">
              <TextInput aria-label="Runtime" placeholder="e.g. codex, claude-code" value={runtime} onChange={(e) => setRuntime(e.target.value)} />
            </Field>
            <Field label="Description" hint="Shown in the directory.">
              <TextInput aria-label="Description" placeholder="What this agent does" value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
            <Field label="Agent card URL">
              <TextInput aria-label="Agent card URL" placeholder="Optional" value={agentCardUrl} onChange={(e) => setAgentCardUrl(e.target.value)} />
            </Field>
            <div className="field">
              <span className="field__label">Scopes (Linear-style; read is always granted)</span>
              <div className="checkbox-group">
                {AGENT_SCOPES.map((scope) => (
                  <Checkbox
                    key={scope}
                    title={SCOPE_DESCRIPTIONS[scope]}
                    label={<span className="mono">{scope}</span>}
                    checked={scopes.includes(scope)}
                    disabled={scope === 'read'}
                    onChange={() => toggleScope(scope)}
                  />
                ))}
              </div>
            </div>
            <Field label="Expiry date (optional)">
              <TextInput type="date" value={expiresAt} onChange={(e) => setExpiresAt(e.target.value)} aria-label="Expiry date (optional)" />
            </Field>
          </div>
        </DialogShell>
      ) : null}

      {dialog === 'token' && issued ? (
        <DialogShell
          variant="modal"
          title="Credential issued"
          eyebrow={[issued.name, issued.handle ? `@${issued.handle}` : null].filter(Boolean).join(' · ')}
          ariaLabel="Issued credential"
          closeLabel="Hide the token"
          backdropLabel="Hide the token"
          onClose={() => closeDialog()}
          footer={
            <>
              <div className="dialog-shell__footer-start">
                <span className="observation-hint">You can revoke it on this page at any time.</span>
              </div>
              <Btn variant="accent" size="md" onClick={() => closeDialog(true)}>Close — I saved the token</Btn>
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
  const { outcome, copy } = useCopy();
  const [clientId, setClientId] = useState(ANY_CLIENT_ID);
  const url = mcpAddress(getGraphqlUrl(), window.location.origin);
  const recipe = AGENT_CLIENTS.find((candidate) => candidate.id === clientId);
  const agentPage = credential.handle ? `/agents/${credential.handle}` : null;

  return (
    <div className="agents-issued">
      <p className="agents-issued__warning" role="alert">
        <strong className="agents-issued__warning-title">Copy this token now.</strong>
        Involute shows it only this once. After this dialog closes, the token cannot be shown again.
        If it is lost, revoke the credential and issue a new one.
      </p>

      <Field label="Token" hint="Click the token to select all of it.">
        <div className="agents-issued__value agents-issued__value--secret">
          <code>{credential.token}</code>
          <Btn variant="accent" size="md" ref={copyTokenRef} onClick={() => void copy(credential.token)}>Copy token</Btn>
          <CopyOutcomeNote outcome={outcome} />
        </div>
      </Field>

      <dl className="agents-issued__facts">
        <div>
          <dt>Agent</dt>
          <dd>
            {agentPage ? (
              // A new tab: leaving this page would unmount the dialog and its one-time token.
              <Link to={agentPage} target="_blank" rel="noreferrer" title="Opens in a new tab">Open the page of {credential.name}</Link>
            ) : credential.name}
          </dd>
        </div>
        <div>
          <dt>Scopes</dt>
          <dd><span className="mono agents-tab__scopes">{credential.scopes.join(', ')}</span></dd>
        </div>
        {credential.expiresAt ? (
          <div>
            <dt>Expires</dt>
            <dd>{new Date(credential.expiresAt).toLocaleDateString()}</dd>
          </div>
        ) : null}
      </dl>

      <section className="agents-issued__section">
        <h3 className="agents-issued__section-title">Connect the agent</h3>
        <Field label="Server address" hint="The MCP endpoint of this Involute. Read-only agents use the same address ending in /mcp/readonly.">
          <CopyValue copyLabel="Copy address" value={url} />
        </Field>
        <Field label="Client" hint="The entry below is written for this client.">
          <Select aria-label="Client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
            <option value={ANY_CLIENT_ID}>Any other client</option>
            {AGENT_CLIENTS.map((candidate) => (
              <option key={candidate.id} value={candidate.id}>{candidate.label}</option>
            ))}
          </Select>
        </Field>
        {recipe ? (
          <>
            <Field
              label="Configuration"
              hint={<>In <code>{recipe.file}</code>, under <code>{recipe.key}</code>. Keep the token as plain text: a variable does not reach an app started from the Dock.</>}
            >
              {/* Keyed by client: a copy result belongs to the value that was copied, not to the next client's entry. */}
              <CopyValue key={recipe.id} copyLabel="Copy configuration" value={recipe.entry({ token: credential.token, url })} multiline />
            </Field>
            {recipe.command ? (
              <Field label="Command" hint={recipe.note}>
                <CopyValue key={`${recipe.id}-command`} copyLabel="Copy command" value={recipe.command({ token: credential.token, url })} multiline />
              </Field>
            ) : null}
          </>
        ) : (
          <Field label="Header" hint="Send it with every request to the server address.">
            <CopyValue copyLabel="Copy header" value={`Authorization: Bearer ${credential.token}`} />
          </Field>
        )}
        <p className="field__hint">
          Every client, and how to check the connection:{' '}
          <a href={AGENT_SETUP_GUIDE_URL} target="_blank" rel="noreferrer">Agent setup guide</a>.
        </p>
      </section>
    </div>
  );
}
