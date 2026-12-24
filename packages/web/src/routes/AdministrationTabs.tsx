import { useMutation, useQuery } from '@apollo/client/react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import {
  ADMIN_MEMBERS_QUERY,
  TEAM_MEMBERSHIP_REMOVE_MUTATION,
  TEAM_MEMBERSHIP_UPSERT_MUTATION,
  ADMIN_TEAMS_QUERY,
  SHELL_TEAMS_QUERY,
  TEAM_ARCHIVE_MUTATION,
  TEAM_CREATE_MUTATION,
  TEAM_UNARCHIVE_MUTATION,
  USER_INVITE_MUTATION,
  USER_INVITE_REVOKE_MUTATION,
  USER_REACTIVATE_MUTATION,
  USER_SUSPEND_MUTATION,
  WORKSPACE_SECURITY_QUERY,
  WORKSPACE_SETTINGS_UPDATE_MUTATION,
} from '../board/queries';
import { loadErrorMessage } from '../lib/load-errors';
import { USER_SET_GLOBAL_ROLE_MUTATION, type Refusable } from './settings-queries';
import { NoticeLine, useAttempt, type Notice } from './WorkspaceSettingsTabs';
import { Checkbox, Field, Select, TextArea, TextInput } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { EmptyState, InlineError, LoadingState } from '../components/status';
import type { TeamSummary } from '../board/types';
import { Message, useT, type Translate } from '../i18n';

// Settings → Administration (INV-849, docs/permissions.md §7). Admins only;
// the server refuses everyone else, so these tabs are shown to admins.

type WorkspaceRole = 'ADMIN' | 'USER' | 'GUEST';
type TeamRole = 'VIEWER' | 'EDITOR' | 'OWNER';

const ROLE_KEYS: Record<WorkspaceRole, 'shell.role.admin' | 'shell.role.member' | 'shell.role.guest'> = {
  ADMIN: 'shell.role.admin', USER: 'shell.role.member', GUEST: 'shell.role.guest',
};
const TEAM_ROLE_KEYS: Record<TeamRole, 'admin.common.teamRoleViewer' | 'admin.common.teamRoleEditor' | 'admin.common.teamRoleOwner'> = {
  VIEWER: 'admin.common.teamRoleViewer', EDITOR: 'admin.common.teamRoleEditor', OWNER: 'admin.common.teamRoleOwner',
};
const STATUS_KEYS: Record<string, 'admin.adminMembers.statusActive' | 'admin.adminMembers.statusPending' | 'admin.adminMembers.statusSuspended'> = {
  ACTIVE: 'admin.adminMembers.statusActive', PENDING: 'admin.adminMembers.statusPending', SUSPENDED: 'admin.adminMembers.statusSuspended',
};

function roleLabel(role: WorkspaceRole, t: Translate): string {
  return t(ROLE_KEYS[role]);
}

function teamRoleLabel(role: TeamRole, t: Translate): string {
  return t(TEAM_ROLE_KEYS[role]);
}

interface AdminPerson {
  id: string;
  name: string | null;
  email: string | null;
  actorKind: 'HUMAN' | 'AGENT' | 'SERVICE';
  globalRole: WorkspaceRole;
  accessStatus: 'ACTIVE' | 'PENDING' | 'SUSPENDED';
  lastSeenAt: string | null;
  invitedAt: string | null;
  teamMemberships: Array<{ role: TeamRole; team: { id: string; key: string; name: string } }>;
}

interface TeamOption { id: string; key: string; name: string }

function sectionIntro(title: string, text: string) {
  return <SettingsSectionHeader title={title}>{text}</SettingsSectionHeader>;
}

function formatDate(iso: string | null): string {
  return iso ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(iso)) : '—';
}

// --- Members ---------------------------------------------------------------

export function AdminMembersTab() {
  const t = useT();
  const attempt = useAttempt();
  const { data, loading, error, refetch } = useQuery<{ users: { nodes: AdminPerson[] }; teams: { nodes: TeamOption[] }; viewer: { id: string } | null }>(ADMIN_MEMBERS_QUERY);
  const [runInvite] = useMutation<{ userInvite: Refusable<{ emailSent?: boolean | null; emailNote?: string | null; signInUrl?: string | null }> }>(USER_INVITE_MUTATION);
  const [lastInvite, setLastInvite] = useState<{ email: string; emailSent: boolean; emailNote: string | null; signInUrl: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [runRevoke] = useMutation<{ userInviteRevoke: Refusable<object> }>(USER_INVITE_REVOKE_MUTATION);
  const [runSuspend] = useMutation<{ userSuspend: Refusable<object> }>(USER_SUSPEND_MUTATION);
  const [runReactivate] = useMutation<{ userReactivate: Refusable<object> }>(USER_REACTIVATE_MUTATION);
  const [runSetRole] = useMutation<{ userSetGlobalRole: Refusable<object> }>(USER_SET_GLOBAL_ROLE_MUTATION);
  const [runTeamUpsert] = useMutation<{ teamMembershipUpsert: Refusable<object> }>(TEAM_MEMBERSHIP_UPSERT_MUTATION);
  const [runTeamRemove] = useMutation<{ teamMembershipRemove: Refusable<object> }>(TEAM_MEMBERSHIP_REMOVE_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('USER');
  const [inviteTeams, setInviteTeams] = useState<Record<string, TeamRole | ''>>({});

  const people = useMemo(
    () => (data?.users.nodes ?? [])
      .filter((user) => user.actorKind === 'HUMAN')
      .sort((a, b) => (a.name ?? a.email ?? '').localeCompare(b.name ?? b.email ?? '')),
    [data],
  );
  const teams = data?.teams.nodes ?? [];
  const viewerId = data?.viewer?.id ?? null;

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.adminMembers.loadError', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;

  const who = (user: AdminPerson) => user.name ?? user.email ?? t('admin.adminMembers.thisPerson');
  const refreshOn = (ok: boolean) => { if (ok) void refetch(); };

  function changeRole(user: AdminPerson, role: WorkspaceRole) {
    const phrase = role === 'ADMIN' ? t('admin.adminMembers.roleAdminPhrase') : role === 'USER' ? t('admin.adminMembers.roleMemberPhrase') : t('admin.adminMembers.roleGuestPhrase');
    const reason = window.prompt(t('admin.adminMembers.rolePrompt', { name: who(user), role: phrase }));
    if (reason === null) return;
    void attempt(
      () => runSetRole({ variables: { userId: user.id, role, reason: reason.trim() || null } }),
      (d) => d.userSetGlobalRole,
      t('admin.adminMembers.roleChanged', { name: who(user), role: roleLabel(role, t) }),
      setNotice,
    ).then(refreshOn);
  }

  function changeTeamRole(user: AdminPerson, team: { id: string; key: string }, role: TeamRole) {
    void attempt(
      () => runTeamUpsert({ variables: { input: { teamId: team.id, email: user.email ?? '', role } } }),
      (d) => d.teamMembershipUpsert,
      t('admin.adminMembers.teamRoleChanged', { name: who(user), role: teamRoleLabel(role, t), team: team.key }),
      setNotice,
    ).then(refreshOn);
  }

  // Adding someone who is already in the workspace to a team is one choice
  // from their row; teammates are Members by default, guests Viewers.
  function addToTeam(user: AdminPerson, team: TeamOption) {
    changeTeamRole(user, team, user.globalRole === 'GUEST' ? 'VIEWER' : 'EDITOR');
  }

  function removeFromTeam(user: AdminPerson, team: { id: string; key: string }) {
    if (!window.confirm(t('admin.adminMembers.removeFromTeamPrompt', { name: who(user), team: team.key }))) return;
    void attempt(
      () => runTeamRemove({ variables: { input: { teamId: team.id, userId: user.id } } }),
      (d) => d.teamMembershipRemove,
      t('admin.adminMembers.removedFromTeam', { name: who(user), team: team.key }),
      setNotice,
    ).then(refreshOn);
  }

  function suspend(user: AdminPerson) {
    const reason = window.prompt(t('admin.adminMembers.suspendPrompt', { name: who(user) }));
    if (reason === null) return;
    void attempt(() => runSuspend({ variables: { id: user.id, reason: reason.trim() || null } }), (d) => d.userSuspend, t('admin.adminMembers.suspendedNotice', { name: who(user) }), setNotice).then(refreshOn);
  }

  function reactivate(user: AdminPerson) {
    void attempt(() => runReactivate({ variables: { id: user.id } }), (d) => d.userReactivate, t('admin.adminMembers.reactivatedNotice', { name: who(user) }), setNotice).then(refreshOn);
  }

  function revoke(user: AdminPerson) {
    if (!window.confirm(t('admin.adminMembers.revokeInvitePrompt', { email: user.email ?? '' }))) return;
    void attempt(() => runRevoke({ variables: { id: user.id } }), (d) => d.userInviteRevoke, t('admin.adminMembers.inviteRevokedNotice', { email: user.email ?? '' }), setNotice).then(refreshOn);
  }

  function invite() {
    const email = inviteEmail.trim();
    if (!email) return;
    const chosen = Object.entries(inviteTeams)
      .filter((entry): entry is [string, TeamRole] => Boolean(entry[1]))
      .map(([teamId, role]) => ({ role, teamId }));
    setLastInvite(null);
    setCopied(false);
    // Someone already in the workspace cannot be invited again; put them on the
    // chosen teams instead of failing with "already in the workspace".
    const existing = people.find((person) => person.email?.trim().toLowerCase() === email.toLowerCase());
    if (existing) {
      if (chosen.length === 0) {
        setNotice({ ok: false, text: t('admin.adminMembers.alreadyInWorkspace', { email }) });
        return;
      }
      void (async () => {
        const added: string[] = [];
        for (const entry of chosen) {
          const team = teams.find((candidate) => candidate.id === entry.teamId);
          if (!team) continue;
          const ok = await attempt(
            () => runTeamUpsert({ variables: { input: { teamId: team.id, email, role: entry.role } } }),
            (d) => d.teamMembershipUpsert,
            t('admin.adminMembers.alreadyAdded', { email, team: team.key, role: teamRoleLabel(entry.role, t) }),
            setNotice,
          );
          if (!ok) return;
          added.push(t('admin.adminMembers.teamRolePhrase', { team: team.key, role: teamRoleLabel(entry.role, t) }));
        }
        setNotice({ ok: true, text: t('admin.adminMembers.alreadyAddedList', { email, teams: added.join(', ') }) });
        setInviteEmail('');
        setInviteTeams({});
        void refetch();
      })();
      return;
    }
    void (async () => {
      let payload: { emailSent?: boolean | null; emailNote?: string | null; signInUrl?: string | null } | undefined;
      const ok = await attempt(
        async () => {
          const result = await runInvite({ variables: { input: { email, role: inviteRole, teams: chosen } } });
          payload = result.data?.userInvite ?? undefined;
          return result;
        },
        (d) => d.userInvite,
        t('admin.adminMembers.invitedNotice', { email }),
        setNotice,
      );
      if (!ok) return;
      // Say exactly what happened: an email left the server, or it did not and the link has to be sent by hand.
      setLastInvite({
        email,
        emailNote: payload?.emailNote ?? null,
        emailSent: Boolean(payload?.emailSent),
        signInUrl: payload?.signInUrl ?? window.location.origin,
      });
      setInviteEmail('');
      setInviteTeams({});
      void refetch();
    })();
  }

  return (
    <section aria-label={t('settings.tab.members')}>
      {sectionIntro(t('settings.tab.members'), t('admin.adminMembers.intro'))}
      <NoticeLine notice={notice} />

      {lastInvite ? (
        <div role="status" className="admin-invite__result">
          {lastInvite.emailSent ? (
            <p><Message id="admin.adminMembers.inviteEmailSent" values={{ email: <strong>{lastInvite.email}</strong> }} /></p>
          ) : (
            <>
              <p>
                <Message
                  id="admin.adminMembers.canSignIn"
                  values={{ email: <strong>{lastInvite.email}</strong>, note: lastInvite.emailNote ?? t('admin.adminMembers.noEmailSent') }}
                />
              </p>
              <p>
                <Message id="admin.adminMembers.inviteLink" values={{ email: lastInvite.email }} />{' '}
                <span className="mono">{lastInvite.signInUrl}</span>{' '}
                <Btn
                  variant="subtle"
                  onClick={() => {
                    void navigator.clipboard?.writeText(`Sign in to Involute with Google as ${lastInvite.email}: ${lastInvite.signInUrl}`);
                    setCopied(true);
                  }}
                >{copied ? t('admin.adminMembers.copied') : t('admin.adminMembers.copyInviteMessage')}</Btn>
              </p>
            </>
          )}
        </div>
      ) : null}

      <div className="admin-invite" aria-label={t('admin.adminMembers.inviteHeading')}>
        <h3 className="settings-section__title">{t('admin.adminMembers.inviteHeading')}</h3>
        <div className="inline-form">
          <Field label={t('admin.adminMembers.email')}>
            <TextInput aria-label={t('admin.adminMembers.inviteEmail')} type="email" placeholder={t('admin.common.emailPlaceholder')} value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
          </Field>
          <Field label={t('admin.adminMembers.workspaceRole')} className="inline-form__narrow">
            <Select aria-label={t('admin.adminMembers.inviteRole')} value={inviteRole} onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}>
              <option value="USER">{t('shell.role.member')}</option>
              <option value="GUEST">{t('shell.role.guest')}</option>
              <option value="ADMIN">{t('shell.role.admin')}</option>
            </Select>
          </Field>
          <Btn variant="accent" size="md" disabled={!inviteEmail.trim()} onClick={invite}>{t('admin.adminMembers.sendInvite')}</Btn>
        </div>
        <p className="field__hint">
          <Message
            id="admin.adminMembers.teamRoleHint"
            values={{
              guest: <strong>{t('shell.role.guest')}</strong>,
              projects: <Link to="/projects">{t('admin.common.projects')}</Link>,
            }}
          />
        </p>
        {teams.length > 0 ? (
          <div className="admin-invite__teams">
            <span className="field__label">{t('admin.adminMembers.addToTeams')}</span>
            {teams.map((team) => (
              <label key={team.id} className="admin-invite__team">
                <span className="mono">{team.key}</span>
                <Select
                  size="sm"
                  aria-label={t('admin.adminMembers.roleInTeam', { team: team.key })}
                  value={inviteTeams[team.id] ?? ''}
                  onChange={(e) => setInviteTeams((current) => ({ ...current, [team.id]: e.target.value as TeamRole | '' }))}
                >
                  <option value="">—</option>
                  <option value="VIEWER">{t('admin.common.teamRoleViewer')}</option>
                  <option value="EDITOR">{t('admin.common.teamRoleMemberOption')}</option>
                  {inviteRole !== 'GUEST' ? <option value="OWNER">{t('admin.common.teamRoleOwner')}</option> : null}
                </Select>
              </label>
            ))}
          </div>
        ) : null}
      </div>

      <DataTable
        label={t('admin.adminMembers.peopleTable')}
        className="admin-members"
        rows={people}
        rowKey={(user) => user.id}
        columns={[
          {
            key: 'person',
            header: t('admin.common.person'),
            width: 'minmax(160px, 1.2fr)',
            render: (user) => (
              <span className="data-table__primary">
                <span>{user.name ?? user.email}</span>
                <span className="data-table__secondary">{user.email}</span>
              </span>
            ),
          },
          {
            key: 'teams',
            header: t('shell.nav.teams'),
            width: 'minmax(140px, 1fr)',
            render: (user) => {
              const joinedTeamIds = new Set(user.teamMemberships.map((m) => m.team.id));
              const addableTeams = teams.filter((team) => !joinedTeamIds.has(team.id));
              return (
                <span className="admin-members__teams">
                  {user.teamMemberships.length === 0 ? <span className="data-table__secondary">{t('admin.adminMembers.noTeam')}</span> : null}
                  {/* Team access is edited here too, so changing someone's reach is one place (INV-853). */}
                  {user.teamMemberships.map((m) => (
                    <span key={m.team.id} className="admin-members__team">
                      <span className="mono">{m.team.key}</span>
                      <Select
                        size="sm"
                        aria-label={t('admin.adminMembers.personRoleInTeam', { name: who(user), team: m.team.key })}
                        value={m.role}
                        onChange={(e) => changeTeamRole(user, m.team, e.target.value as TeamRole)}
                      >
                        <option value="VIEWER">{t('admin.common.teamRoleViewer')}</option>
                        <option value="EDITOR">{t('admin.common.teamRoleMemberOption')}</option>
                        {user.globalRole !== 'GUEST' ? <option value="OWNER">{t('admin.common.teamRoleOwner')}</option> : null}
                      </Select>
                      <Btn
                        variant="ghost"
                        aria-label={t('admin.adminMembers.removePersonFromTeam', { name: who(user), team: m.team.key })}
                        onClick={() => removeFromTeam(user, m.team)}
                      >×</Btn>
                    </span>
                  ))}
                  {user.email && addableTeams.length > 0 ? (
                    <Select
                      size="sm"
                      aria-label={t('admin.adminMembers.addPersonToTeam', { name: who(user) })}
                      value=""
                      onChange={(e) => {
                        const team = teams.find((candidate) => candidate.id === e.target.value);
                        if (team) addToTeam(user, team);
                      }}
                    >
                      <option value="">{t('admin.adminMembers.addToTeamOption')}</option>
                      {addableTeams.map((team) => (
                        <option key={team.id} value={team.id}>{team.key}</option>
                      ))}
                    </Select>
                  ) : null}
                  {user.globalRole === 'GUEST' && user.teamMemberships.length > 0 ? (
                    <span className="admin-members__warning">{t('admin.adminMembers.guestWarning')}</span>
                  ) : null}
                </span>
              );
            },
          },
          {
            key: 'status',
            header: t('admin.common.status'),
            width: '112px',
            render: (user) => (
              <span className="data-table__primary">
                <span className={user.accessStatus === 'ACTIVE' ? 'data-table__secondary' : 'admin-members__warning'}>
                  {t(STATUS_KEYS[user.accessStatus] ?? 'admin.adminMembers.statusActive')}
                </span>
                <span className="data-table__secondary">
                  {user.accessStatus === 'PENDING' ? t('admin.adminMembers.invitedAt', { date: formatDate(user.invitedAt) }) : t('admin.adminMembers.seenAt', { date: formatDate(user.lastSeenAt) })}
                </span>
              </span>
            ),
          },
          {
            key: 'role',
            header: t('admin.common.role'),
            width: '108px',
            render: (user) => (
              <Select
                size="sm"
                aria-label={t('admin.adminMembers.workspaceRoleFor', { name: who(user) })}
                value={user.globalRole}
                disabled={user.id === viewerId}
                title={user.id === viewerId ? t('admin.adminMembers.anotherAdminRole') : undefined}
                onChange={(e) => changeRole(user, e.target.value as WorkspaceRole)}
              >
                <option value="ADMIN">{t('shell.role.admin')}</option>
                <option value="USER">{t('shell.role.member')}</option>
                <option value="GUEST">{t('shell.role.guest')}</option>
              </Select>
            ),
          },
          {
            key: 'actions',
            header: '',
            align: 'end',
            render: (user) => (user.accessStatus === 'PENDING' ? (
              <Btn variant="subtle" onClick={() => revoke(user)}>{t('admin.adminMembers.revokeInvite')}</Btn>
            ) : user.accessStatus === 'SUSPENDED' ? (
              <Btn variant="subtle" onClick={() => reactivate(user)}>{t('admin.adminMembers.reactivate')}</Btn>
            ) : user.id !== viewerId ? (
              <Btn variant="danger" onClick={() => suspend(user)}>{t('admin.adminMembers.suspend')}</Btn>
            ) : null),
          },
        ]}
      />
    </section>
  );
}

// --- Teams -----------------------------------------------------------------

interface AdminTeam {
  id: string;
  key: string;
  name: string;
  visibility: 'PRIVATE' | 'PUBLIC';
  archivedAt: string | null;
  memberships: { nodes: Array<{ role: TeamRole; user: { id: string; name: string | null; email: string | null } }> };
}

export function AdminTeamsTab() {
  const t = useT();
  const attempt = useAttempt();
  const { data, loading, error, refetch } = useQuery<{ teams: { nodes: AdminTeam[] } }>(ADMIN_TEAMS_QUERY);
  const [runCreate] = useMutation<{ teamCreate: Refusable<object> }>(TEAM_CREATE_MUTATION);
  const [runArchive] = useMutation<{ teamArchive: Refusable<object> }>(TEAM_ARCHIVE_MUTATION);
  const [runUnarchive] = useMutation<{ teamUnarchive: Refusable<object> }>(TEAM_UNARCHIVE_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [key, setKey] = useState('');
  const [name, setName] = useState('');
  const [visibility, setVisibility] = useState<'PRIVATE' | 'PUBLIC'>('PRIVATE');

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.adminTeams.loadError', { message: error.message }))}</p>;
  if (loading && !data) return <p role="status">{t('common.loading')}</p>;
  const teams = data?.teams.nodes ?? [];
  const refreshOn = (ok: boolean) => { if (ok) void refetch(); };

  function create() {
    void attempt(
      () => runCreate({ variables: { input: { key: key.trim(), name: name.trim(), visibility } } }),
      (d) => d.teamCreate,
      t('admin.adminTeams.teamCreated', { team: key.trim().toUpperCase() }),
      setNotice,
    ).then((ok) => {
      if (!ok) return;
      setKey('');
      setName('');
      void refetch();
    });
  }

  return (
    <section aria-label={t('shell.nav.teams')}>
      {sectionIntro(t('shell.nav.teams'), t('admin.adminTeams.intro'))}
      <NoticeLine notice={notice} />

      <div className="inline-form" role="group" aria-label={t('admin.adminTeams.createTeam')}>
        <Field label={t('admin.common.key')} className="inline-form__narrow">
          <TextInput aria-label={t('admin.adminTeams.teamKey')} placeholder={t('admin.adminTeams.teamKeyPlaceholder')} value={key} onChange={(e) => setKey(e.target.value.toUpperCase())} />
        </Field>
        <Field label={t('admin.common.name')}>
          <TextInput aria-label={t('admin.adminTeams.teamName')} placeholder={t('admin.adminTeams.teamName')} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('admin.common.visibility')} className="inline-form__narrow">
          <Select aria-label={t('admin.adminTeams.teamVisibility')} value={visibility} onChange={(e) => setVisibility(e.target.value as 'PRIVATE' | 'PUBLIC')}>
            <option value="PRIVATE">{t('admin.common.private')}</option>
            <option value="PUBLIC">{t('admin.common.public')}</option>
          </Select>
        </Field>
        <Btn variant="accent" size="md" disabled={!key.trim() || !name.trim()} onClick={create}>{t('admin.adminTeams.createTeam')}</Btn>
      </div>

      <DataTable
        label={t('admin.adminTeams.teamList')}
        rows={teams}
        rowKey={(team) => team.id}
        rowClassName={(team) => (team.archivedAt ? 'data-table__row--muted' : undefined)}
        columns={[
          { key: 'key', header: t('admin.common.key'), width: 'max-content', render: (team) => <span className="mono">{team.key}</span> },
          {
            key: 'team',
            header: t('admin.common.team'),
            render: (team) => {
              const owners = team.memberships.nodes.filter((m) => m.role === 'OWNER').map((m) => m.user.name ?? m.user.email);
              return (
                <span className="data-table__primary">
                  <span>{team.name}</span>
                  <span className="data-table__secondary">
                    {t(team.visibility === 'PUBLIC' ? 'admin.common.public' : 'admin.common.private')} · {t.plural('admin.adminTeams.memberCount', team.memberships.nodes.length)}
                    {owners.length > 0 ? t('admin.adminTeams.teamOwner', { owners: owners.join(', ') }) : t('admin.adminTeams.teamNoOwner')}
                    {team.archivedAt ? t('admin.adminTeams.teamArchived', { date: formatDate(team.archivedAt) }) : ''}
                  </span>
                </span>
              );
            },
          },
          {
            key: 'actions',
            header: '',
            align: 'end',
            render: (team) => (
              <>
                <Link className="ui-action ui-action--ghost ui-action--sm" to={`/teams/${encodeURIComponent(team.key)}/members`}>{t('settings.tab.members')}</Link>
                <Link className="ui-action ui-action--ghost ui-action--sm" to={`/teams/${encodeURIComponent(team.key)}/settings`}>{t('shell.nav.settings')}</Link>
                {team.archivedAt ? (
                  <Btn variant="subtle" onClick={() => void attempt(() => runUnarchive({ variables: { teamId: team.id } }), (d) => d.teamUnarchive, t('admin.adminTeams.teamActiveAgain', { team: team.key }), setNotice).then(refreshOn)}>{t('admin.adminTeams.unarchive')}</Btn>
                ) : (
                  <Btn
                    variant="subtle"
                    onClick={() => {
                      if (!window.confirm(t('admin.adminTeams.archivePrompt', { team: team.key }))) return;
                      void attempt(() => runArchive({ variables: { teamId: team.id } }), (d) => d.teamArchive, t('admin.adminTeams.teamArchivedNotice', { team: team.key }), setNotice).then(refreshOn);
                    }}
                  >{t('admin.adminTeams.archive')}</Btn>
                )}
              </>
            ),
          },
        ]}
      />
    </section>
  );
}

// --- Agents ----------------------------------------------------------------

/**
 * Settings → Administration → Agents (INV-1385): agents are created and
 * revoked per team, in team settings. This entry only lists the teams the
 * viewer can manage and links to each team's Agents section; no new mutation.
 */
export function AdminAgentsTab() {
  const t = useT();
  const { data, loading, error } = useQuery<{ teams: { nodes: TeamSummary[] } }>(SHELL_TEAMS_QUERY, { fetchPolicy: 'cache-and-network' });
  if (error) return <InlineError>{loadErrorMessage(error, t('admin.adminAgents.loadError', { message: error.message }))}</InlineError>;
  if (loading && !data) return <LoadingState>{t('admin.adminAgents.loadingTeams')}</LoadingState>;
  const teams = (data?.teams.nodes ?? []).filter((team) => team.viewerCanManage);

  return (
    <section aria-label={t('shell.nav.agents')}>
      {sectionIntro(t('shell.nav.agents'), t('admin.adminAgents.intro'))}
      {teams.length === 0 ? (
        <EmptyState size="inline" title={t('admin.adminAgents.noManagedTeam')} body={t('admin.adminAgents.body')} />
      ) : (
        <DataTable
          label={t('admin.adminAgents.managedTeamsLabel')}
          rows={teams}
          rowKey={(team) => team.id}
          columns={[
            { key: 'key', header: t('admin.common.key'), width: 'max-content', render: (team) => <span className="mono">{team.key}</span> },
            { key: 'team', header: t('admin.common.team'), render: (team) => team.name },
            {
              key: 'actions',
              header: '',
              align: 'end',
              render: (team) => (
                <Link
                  className="ui-action ui-action--ghost ui-action--sm"
                  to={`/teams/${encodeURIComponent(team.key)}/settings?section=agents`}
                  aria-label={t('admin.adminAgents.teamAgents', { team: team.key })}
                >
                  {t('shell.nav.agents')}
                </Link>
              ),
            },
          ]}
        />
      )}
    </section>
  );
}

// --- Security --------------------------------------------------------------

interface SecurityData {
  workspaceSettings: { approvedDomains: string[]; defaultTeams: Array<{ id: string }>; membersCanInvite: boolean; membersCanCreateTeams: boolean };
  teams: { nodes: TeamOption[] };
}

export function AdminSecurityTab() {
  const t = useT();
  const { data, loading, error, refetch } = useQuery<SecurityData>(WORKSPACE_SECURITY_QUERY);
  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.adminSecurity.loadError', { message: error.message }))}</p>;
  if (loading || !data) return <p role="status">{t('common.loading')}</p>;
  return <SecurityForm key={JSON.stringify(data.workspaceSettings)} data={data} onSaved={() => void refetch()} />;
}

function SecurityForm({ data, onSaved }: { data: SecurityData; onSaved: () => void }) {
  const t = useT();
  const attempt = useAttempt();
  const [runUpdate] = useMutation<{ workspaceSettingsUpdate: Refusable<object> }>(WORKSPACE_SETTINGS_UPDATE_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [domains, setDomains] = useState(data.workspaceSettings.approvedDomains.join('\n'));
  const [defaultTeamIds, setDefaultTeamIds] = useState<string[]>(data.workspaceSettings.defaultTeams.map((team) => team.id));
  const [membersCanInvite, setMembersCanInvite] = useState(data.workspaceSettings.membersCanInvite);
  const [membersCanCreateTeams, setMembersCanCreateTeams] = useState(data.workspaceSettings.membersCanCreateTeams);

  function save() {
    const approvedDomains = domains.split(/[\s,]+/).map((d) => d.trim()).filter(Boolean);
    void attempt(
      () => runUpdate({ variables: { input: { approvedDomains, defaultTeamIds, membersCanCreateTeams, membersCanInvite } } }),
      (d) => d.workspaceSettingsUpdate,
      t('admin.adminSecurity.saved'),
      setNotice,
    ).then((ok) => { if (ok) onSaved(); });
  }

  return (
    <section aria-label={t('settings.tab.security')}>
      {sectionIntro(t('settings.tab.security'), t('admin.adminSecurity.intro'))}
      <NoticeLine notice={notice} />
      <div className="form-stack">
        <Field
          label={t('admin.adminSecurity.approvedDomains')}
          hint={t('admin.adminSecurity.approvedDomainsHint')}
        >
          <TextArea aria-label={t('admin.adminSecurity.approvedDomains')} rows={3} value={domains} onChange={(e) => setDomains(e.target.value)} />
        </Field>
        <fieldset className="settings-fieldset">
          <legend className="field__label">{t('admin.adminSecurity.defaultTeams')}</legend>
          <span className="field__hint">{t('admin.adminSecurity.defaultTeamsHint')}</span>
          <div className="checkbox-group">
            {data.teams.nodes.map((team) => (
              <Checkbox
                key={team.id}
                label={`${team.key} · ${team.name}`}
                checked={defaultTeamIds.includes(team.id)}
                onChange={(e) => setDefaultTeamIds((ids) => (e.target.checked ? [...ids, team.id] : ids.filter((id) => id !== team.id)))}
              />
            ))}
          </div>
        </fieldset>
        <Checkbox
          label={t('admin.adminSecurity.membersCanInvite')}
          checked={membersCanInvite}
          onChange={(e) => setMembersCanInvite(e.target.checked)}
        />
        <Checkbox
          label={t('admin.adminSecurity.membersCanCreateTeams')}
          checked={membersCanCreateTeams}
          onChange={(e) => setMembersCanCreateTeams(e.target.checked)}
        />
        <div>
          <Btn variant="accent" size="md" onClick={save}>{t('admin.adminSecurity.save')}</Btn>
        </div>
      </div>
    </section>
  );
}
