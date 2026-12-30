import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';

import {
  TEAM_ARCHIVE_MUTATION,
  TEAM_JOIN_MUTATION,
  TEAM_LEAVE_MUTATION,
  TEAM_MEMBERSHIP_REMOVE_MUTATION,
  TEAM_MEMBERSHIP_UPSERT_MUTATION,
  TEAM_PAGE_QUERY,
  TEAM_UNARCHIVE_MUTATION,
  TEAM_UPDATE_MUTATION,
} from '../board/queries';
import { usePhoneScreen } from '../lib/phone-screen';
import { loadErrorMessage } from '../lib/load-errors';
import { writeStoredTeamKey } from '../board/utils';
import { AgentsTab } from './AgentsTab';
import { TeamAutonomySection } from './AutonomyTab';
import { TeamFieldsSection } from './FieldsTab';
import { BugTriageTab } from './BugTriageTab';
import type { Refusable } from './settings-queries';
import { NoticeLine, WorkflowStatesTab, useAttempt, type Notice } from './WorkspaceSettingsTabs';
import { Field, Select, TextInput } from '../components/controls';
import { DataTable } from '../components/DataTable';
import { DialogShell } from '../components/DialogShell';
import { IcoClose, IcoPlus } from '../components/Icons';
import { ListRow } from '../components/list';
import { OptionSheet } from '../components/PhoneSheet';
import { Avatar, Btn } from '../components/Primitives';
import { SettingsSectionHeader, SettingsShell } from '../components/SettingsShell';
import { PageBody, PageHeader } from '../components/layout';
import { EmptyState, InlineError, LoadingState } from '../components/status';
import { Message, useT, type Translate } from '../i18n';

// A team's own pages (INV-850, docs/permissions.md §7): its roster and its
// settings live under the team, not scattered across the workspace.

type TeamRole = 'VIEWER' | 'EDITOR' | 'OWNER';
const TEAM_ROLE_KEYS: Record<TeamRole, 'admin.common.teamRoleViewer' | 'admin.common.teamRoleEditor' | 'admin.common.teamRoleOwner'> = {
  VIEWER: 'admin.common.teamRoleViewer', EDITOR: 'admin.common.teamRoleEditor', OWNER: 'admin.common.teamRoleOwner',
};

function teamRoleLabel(role: TeamRole, t: Translate): string {
  return t(TEAM_ROLE_KEYS[role]);
}

interface TeamPageTeam {
  id: string;
  key: string;
  name: string;
  visibility: 'PRIVATE' | 'PUBLIC';
  archivedAt: string | null;
  viewerCanManage: boolean;
  viewerCanJoin: boolean;
  viewerIsMember: boolean;
  memberships: {
    nodes: Array<{
      id: string;
      role: TeamRole;
      user: { id: string; name: string | null; email: string | null; globalRole: 'ADMIN' | 'USER' | 'GUEST'; accessStatus: string };
    }>;
  };
}

interface TeamPageData {
  teams: { nodes: TeamPageTeam[] };
  viewer: { id: string } | null;
}

function useTeamPage() {
  const { key = '' } = useParams<{ key: string }>();
  const query = useQuery<TeamPageData>(TEAM_PAGE_QUERY, { variables: { key: key.toUpperCase() } });
  const team = query.data?.teams.nodes[0] ?? null;
  // Opening a team's page makes it the current team, as the sidebar does.
  useEffect(() => {
    if (team) writeStoredTeamKey(team.key);
  }, [team?.key]);
  return { key: key.toUpperCase(), query, team, viewerId: query.data?.viewer?.id ?? null };
}
function TeamHeader({ team, current }: { team: TeamPageTeam; current: 'members' | 'settings' }) {
  const t = useT();
  return (
    <PageHeader
      crumbs={<span className="mono team-page__key">{team.key}</span>}
      title={team.name}
      hint={`${t(team.visibility === 'PUBLIC' ? 'admin.team.publicTeam' : 'admin.team.privateTeam')}${team.archivedAt ? t('admin.team.archivedReadOnly') : ''}`}
      actions={(
        <nav aria-label={t('admin.team.teamPages')} className="team-page__nav">
          {current === 'members' ? <strong>{t('settings.tab.members')}</strong> : <Link to={`/teams/${team.key}/members`}>{t('settings.tab.members')}</Link>}
          {team.viewerCanManage
            ? (current === 'settings' ? <strong>{t('shell.nav.settings')}</strong> : <Link to={`/teams/${team.key}/settings`}>{t('shell.nav.settings')}</Link>)
            : null}
        </nav>
      )}
    />
  );
}

/** Loading, failure and not-found states of a team page: one line in the body. */
function TeamPageState({ children }: { children: ReactNode }) {
  return (
    <div className="observation-page">
      <PageBody width="default">{children}</PageBody>
    </div>
  );
}

function NotFound({ teamKey }: { teamKey: string }) {
  const t = useT();
  return (
    <TeamPageState>
      <EmptyState size="inline" title={t('admin.team.notFound', { team: teamKey })} />
    </TeamPageState>
  );
}

// --- Members ---------------------------------------------------------------

export function TeamMembersPage() {
  const t = useT();
  const attempt = useAttempt();
  const { key, query, team, viewerId } = useTeamPage();
  const [runUpsert] = useMutation<{ teamMembershipUpsert: Refusable<object> }>(TEAM_MEMBERSHIP_UPSERT_MUTATION);
  const [runRemove] = useMutation<{ teamMembershipRemove: Refusable<object> }>(TEAM_MEMBERSHIP_REMOVE_MUTATION);
  const [runJoin] = useMutation<{ teamJoin: Refusable<object> }>(TEAM_JOIN_MUTATION);
  const [runLeave] = useMutation<{ teamLeave: Refusable<object> }>(TEAM_LEAVE_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<TeamRole>('EDITOR');
  const isPhone = usePhoneScreen();
  // On a phone: the form that adds a person, or what can be done with one.
  const [sheet, setSheet] = useState<'add' | TeamPageTeam['memberships']['nodes'][number] | null>(null);

  if (query.error) return <TeamPageState><InlineError>{loadErrorMessage(query.error, t('admin.team.loadError', { message: query.error.message }))}</InlineError></TeamPageState>;
  if (query.loading && !query.data) return <TeamPageState><LoadingState /></TeamPageState>;
  if (!team) return <NotFound teamKey={key} />;

  const canManage = team.viewerCanManage && !team.archivedAt;
  const refreshOn = (ok: boolean) => { if (ok) void query.refetch(); };
  const roster = [...team.memberships.nodes].sort((a, b) => (a.user.name ?? a.user.email ?? '').localeCompare(b.user.name ?? b.user.email ?? ''));

  function add() {
    const address = email.trim();
    if (!address) return;
    void attempt(
      () => runUpsert({ variables: { input: { teamId: team!.id, email: address, role } } }),
      (d) => d.teamMembershipUpsert,
      t('admin.team.addedNotice', { email: address, team: team!.key, role: teamRoleLabel(role, t), origin: window.location.origin }),
      setNotice,
    ).then((ok) => {
      if (!ok) return;
      setEmail('');
      void query.refetch();
    });
  }

  type Membership = (typeof roster)[number];
  const nameOf = (membership: Membership) => membership.user.name ?? membership.user.email ?? t('admin.team.someone');
  function changeRole(membership: Membership, next: TeamRole) {
    void attempt(
      () => runUpsert({ variables: { input: { teamId: team!.id, email: membership.user.email ?? '', role: next } } }),
      (d) => d.teamMembershipUpsert,
      t('admin.team.roleChanged', { name: nameOf(membership), role: teamRoleLabel(next, t) }),
      setNotice,
    ).then(refreshOn);
  }
  function leave() {
    if (!window.confirm(t('admin.team.leavePrompt', { team: team!.key }))) return;
    void attempt(() => runLeave({ variables: { teamId: team!.id } }), (d) => d.teamLeave, t('admin.team.leftNotice', { team: team!.key }), setNotice).then(refreshOn);
  }
  function remove(membership: Membership) {
    const name = nameOf(membership);
    if (!window.confirm(t('admin.team.removePrompt', { name, team: team!.key }))) return;
    void attempt(
      () => runRemove({ variables: { input: { teamId: team!.id, userId: membership.user.id } } }),
      (d) => d.teamMembershipRemove,
      t('admin.team.removedNotice', { name, team: team!.key }),
      setNotice,
    ).then(refreshOn);
  }
  const roleOptions: Array<[TeamRole, string]> = [
    ['VIEWER', t('admin.common.teamRoleViewer')],
    ['EDITOR', t('admin.common.teamRoleMemberOption')],
    ['OWNER', t('admin.common.teamRoleOwner')],
  ];
  const chosen = sheet !== 'add' ? sheet : null;

  return (
    <div className="observation-page">
      <TeamHeader team={team} current="members" />
      <PageBody width="default">
        <p className="team-page__lead">
          {t('admin.team.membersLead')}
        </p>
        <NoticeLine notice={notice} />

        {team.viewerCanJoin ? (
          <p>
            <Btn variant="accent" size="md" onClick={() => void attempt(() => runJoin({ variables: { teamId: team.id } }), (d) => d.teamJoin, t('admin.team.joinedNotice', { team: team.key }), setNotice).then(refreshOn)}>
              {t('admin.team.join', { team: team.key })}
            </Btn>
          </p>
        ) : null}

        {canManage && !isPhone ? (
          <div className="inline-form" role="group" aria-label={t('admin.team.addMember')}>
            <Field label={t('admin.team.email')}>
              <TextInput aria-label={t('admin.team.memberEmail')} type="email" placeholder={t('admin.common.emailPlaceholder')} value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <Field label={t('admin.team.role')} className="inline-form__narrow">
              <Select aria-label={t('admin.team.newMemberRole')} value={role} onChange={(e) => setRole(e.target.value as TeamRole)}>
                <option value="VIEWER">{t('admin.common.teamRoleViewer')}</option>
                <option value="EDITOR">{t('admin.common.teamRoleMemberOption')}</option>
                <option value="OWNER">{t('admin.common.teamRoleOwner')}</option>
              </Select>
            </Field>
            <Btn variant="accent" size="md" disabled={!email.trim()} onClick={add}>{t('admin.team.addToTeam')}</Btn>
          </div>
        ) : null}

        {isPhone ? (
          <>
            {canManage ? <Btn variant="accent" size="md" className="phone-list__add" icon={<IcoPlus size={16} />} onClick={() => setSheet('add')}>{t('admin.team.addMember')}</Btn> : null}
            {roster.length === 0 ? <EmptyState size="inline" title={t('admin.team.nobodyYet')} /> : (
              <ul className="list-rows" aria-label={t('admin.team.memberList')}>
                {roster.map((membership) => {
                  const person = membership.user;
                  const name = person.name ?? person.email ?? t('admin.team.someone');
                  return (
                    <ListRow
                      key={membership.id}
                      leading={<Avatar user={{ name }} size={36} />}
                      title={`${name}${person.id === viewerId ? t('admin.team.you') : ''}`}
                      detail={person.name && person.email ? <span className="list-row__note">{person.email}</span> : undefined}
                      meta={<span>{teamRoleLabel(membership.role, t)}{person.globalRole === 'GUEST' ? t('admin.team.guest') : ''}{person.accessStatus === 'PENDING' ? t('admin.team.invitedNotSignedIn') : ''}{person.accessStatus === 'SUSPENDED' ? t('admin.team.suspended') : ''}</span>}
                      onOpen={canManage || person.id === viewerId ? () => setSheet(membership) : undefined}
                    />
                  );
                })}
              </ul>
            )}
          </>
        ) : <DataTable
          label={t('admin.team.memberList')}
          rows={roster}
          rowKey={(membership) => membership.id}
          empty={t('admin.team.nobodyYet')}
          columns={[
            {
              key: 'person',
              header: t('admin.common.person'),
              render: (membership) => {
                const person = membership.user;
                return (
                  <span className="data-table__primary">
                    <span>{person.name ?? person.email ?? t('admin.team.someone')}{person.id === viewerId ? t('admin.team.you') : ''}</span>
                    <span className="data-table__secondary">
                      {person.email}
                      {person.globalRole === 'GUEST' ? t('admin.team.guest') : ''}
                      {person.accessStatus === 'PENDING' ? t('admin.team.invitedNotSignedIn') : ''}
                      {person.accessStatus === 'SUSPENDED' ? t('admin.team.suspended') : ''}
                    </span>
                  </span>
                );
              },
            },
            {
              key: 'role',
              header: t('admin.team.role'),
              width: '120px',
              render: (membership) => {
                const person = membership.user;
                const name = person.name ?? person.email ?? t('admin.team.someone');
                return canManage ? (
                  <Select
                    size="sm"
                    aria-label={t('admin.team.teamRoleFor', { name })}
                    value={membership.role}
                    onChange={(e) => changeRole(membership, e.target.value as TeamRole)}
                  >
                    <option value="VIEWER">{t('admin.common.teamRoleViewer')}</option>
                    <option value="EDITOR">{t('admin.common.teamRoleMemberOption')}</option>
                    {person.globalRole !== 'GUEST' ? <option value="OWNER">{t('admin.common.teamRoleOwner')}</option> : null}
                  </Select>
                ) : (
                  <span className="data-table__secondary">{teamRoleLabel(membership.role, t)}</span>
                );
              },
            },
            {
              key: 'actions',
              header: '',
              align: 'end',
              render: (membership) => {
                const person = membership.user;
                const name = person.name ?? person.email ?? t('admin.team.someone');
                if (person.id === viewerId) {
                  return (
                    <Btn
                      variant="subtle"
                      onClick={leave}
                    >{t('admin.team.leave')}</Btn>
                  );
                }
                return canManage ? (
                  <Btn
                    variant="danger"
                    onClick={() => remove(membership)}
                  >{t('admin.team.remove')}</Btn>
                ) : null;
              },
            },
          ]}
        />}
      </PageBody>
      {chosen ? (
        <OptionSheet
          title={t('admin.team.role')}
          eyebrow={nameOf(chosen)}
          onClose={() => setSheet(null)}
          choices={[
            ...(canManage ? roleOptions.filter(([value]) => value !== 'OWNER' || chosen.user.globalRole !== 'GUEST').map(([value, label]) => ({
              key: value, label, chosen: chosen.role === value, onPick: () => { if (chosen.role !== value) changeRole(chosen, value); },
            })) : []),
            chosen.user.id === viewerId
              ? { key: 'leave', label: t('admin.team.leave'), icon: <IcoClose size={18} />, danger: true, onPick: leave }
              : { key: 'remove', label: t('admin.team.remove'), icon: <IcoClose size={18} />, danger: true, onPick: () => remove(chosen) },
          ]}
        />
      ) : null}
      {sheet === 'add' ? (
        <DialogShell
          variant="sheet"
          title={t('admin.team.addMember')}
          onClose={() => setSheet(null)}
          onSubmit={(event) => { event.preventDefault(); setSheet(null); add(); }}
          footer={<Btn type="submit" variant="accent" size="md" disabled={!email.trim()}>{t('admin.team.addToTeam')}</Btn>}
        >
          <Field label={t('admin.team.email')}>
            <TextInput aria-label={t('admin.team.memberEmail')} type="email" placeholder={t('admin.common.emailPlaceholder')} value={email} onChange={(e) => setEmail(e.target.value)} />
          </Field>
          <Field label={t('admin.team.role')}>
            <Select aria-label={t('admin.team.newMemberRole')} value={role} onChange={(e) => setRole(e.target.value as TeamRole)}>
              {roleOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
        </DialogShell>
      ) : null}
    </div>
  );
}

// --- Settings --------------------------------------------------------------

type SettingsSection = 'general' | 'states' | 'triage' | 'autonomy' | 'fields' | 'agents';
type SectionLabelKey = 'admin.team.section.general' | 'admin.workspace.states' | 'admin.team.section.triage' | 'settings.tab.autonomy' | 'settings.tab.fields' | 'settings.agents.title';

const SECTIONS: Array<{ id: SettingsSection; label: SectionLabelKey }> = [
  { id: 'general', label: 'admin.team.section.general' },
  { id: 'states', label: 'admin.workspace.states' },
  { id: 'triage', label: 'admin.team.section.triage' },
  { id: 'autonomy', label: 'settings.tab.autonomy' },
  { id: 'fields', label: 'settings.tab.fields' },
  { id: 'agents', label: 'settings.agents.title' },
];

export function TeamSettingsPage() {
  const t = useT();
  const { key, query, team } = useTeamPage();
  const [searchParams, setSearchParams] = useSearchParams();
  const named = SECTIONS.find((s) => s.id === searchParams.get('section'))?.id;
  const section = named ?? 'general';
  const isPhone = usePhoneScreen();

  if (query.error) return <TeamPageState><InlineError>{loadErrorMessage(query.error, t('admin.team.loadError', { message: query.error.message }))}</InlineError></TeamPageState>;
  if (query.loading && !query.data) return <TeamPageState><LoadingState /></TeamPageState>;
  if (!team) return <NotFound teamKey={key} />;
  if (!team.viewerCanManage) {
    return (
      <div className="observation-page">
        <TeamHeader team={team} current="settings" />
        <PageBody width="default">
          <p className="team-page__lead">{t('admin.team.onlyOwners')}</p>
        </PageBody>
      </div>
    );
  }

  return (
      <SettingsShell
        header={<TeamHeader team={team} current="settings" />}
        navLabel={t('admin.team.settingsSections')}
        groups={[
          { label: t('settings.team'), ids: ['general'] },
          { label: t('settings.workflow'), ids: ['states', 'triage', 'fields'] },
          { label: t('settings.automation'), ids: ['agents', 'autonomy'] },
        ].map(({ label, ids }) => ({
          label,
          items: SECTIONS.filter((entry) => ids.includes(entry.id)).map((entry) => ({ id: entry.id, label: t(entry.label) })),
        }))}
        active={section}
        onSelect={(id) => setSearchParams(id === 'general' && !isPhone ? {} : { section: id })}
        phoneSection={named ?? null}
        phoneScope={team.key}
        onPhoneList={() => setSearchParams({}, { replace: true })}
      >
        {section === 'general' ? <TeamGeneral team={team} onSaved={() => void query.refetch()} /> : null}
        {section === 'states' ? <WorkflowStatesTab teamKey={team.key} /> : null}
        {section === 'triage' ? <BugTriageTab teamKey={team.key} /> : null}
        {section === 'autonomy' ? <TeamAutonomySection teamId={team.id} /> : null}
        {section === 'fields' ? <TeamFieldsSection teamId={team.id} teamKey={team.key} /> : null}
        {section === 'agents' ? <AgentsTab teamKey={team.key} /> : null}
      </SettingsShell>
  );
}

function TeamGeneral({ team, onSaved }: { team: TeamPageTeam; onSaved: () => void }) {
  const t = useT();
  const attempt = useAttempt();
  const [runUpdate] = useMutation<{ teamUpdate: Refusable<object> }>(TEAM_UPDATE_MUTATION);
  const [runArchive] = useMutation<{ teamArchive: Refusable<object> }>(TEAM_ARCHIVE_MUTATION);
  const [runUnarchive] = useMutation<{ teamUnarchive: Refusable<object> }>(TEAM_UNARCHIVE_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [name, setName] = useState(team.name);
  const [visibility, setVisibility] = useState(team.visibility);
  const refreshOn = (ok: boolean) => { if (ok) onSaved(); };

  return (
    <section aria-label={t('admin.team.general')}>
      <SettingsSectionHeader title={t('admin.team.general')} />
      <NoticeLine notice={notice} />
      <div className="form-stack">
        <Field label={t('admin.team.name')} hint={<Message id="admin.team.nameHint" values={{ key: <span className="mono">{team.key}</span> }} />}>
          <TextInput aria-label={t('admin.team.teamName')} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label={t('admin.team.visibility')}>
          <Select aria-label={t('admin.team.teamVisibility')} value={visibility} onChange={(e) => setVisibility(e.target.value as 'PRIVATE' | 'PUBLIC')}>
            <option value="PRIVATE">{t('admin.team.privateVisibility')}</option>
            <option value="PUBLIC">{t('admin.team.publicVisibility')}</option>
          </Select>
        </Field>
        <div>
          <Btn
            variant="accent"
            size="md"
            onClick={() => void attempt(
              () => runUpdate({ variables: { input: { teamId: team.id, name: name.trim(), visibility } } }),
              (d) => d.teamUpdate,
              t('admin.team.settingsSaved'),
              setNotice,
            ).then(refreshOn)}
          >{t('admin.team.saveSettings')}</Btn>
        </div>
      </div>

      <h3 className="settings-section__title settings-section__title--sub">{t('admin.team.archive')}</h3>
      <p className="settings-section__sub">
        {t('admin.team.archiveHint')}
      </p>
      {team.archivedAt ? (
        <Btn variant="subtle" size="md" onClick={() => void attempt(() => runUnarchive({ variables: { teamId: team.id } }), (d) => d.teamUnarchive, t('admin.team.activeAgain', { team: team.key }), setNotice).then(refreshOn)}>{t('admin.team.unarchiveTeam')}</Btn>
      ) : (
        <Btn
          variant="danger"
          size="md"
          onClick={() => {
            if (!window.confirm(t('admin.team.archivePrompt', { team: team.key }))) return;
            void attempt(() => runArchive({ variables: { teamId: team.id } }), (d) => d.teamArchive, t('admin.team.archivedNotice', { team: team.key }), setNotice).then(refreshOn);
          }}
        >{t('admin.team.archiveTeam')}</Btn>
      )}
    </section>
  );
}
