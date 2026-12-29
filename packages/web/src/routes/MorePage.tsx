import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { Avatar } from '../components/Primitives';
import {
  IcoBell, IcoBug, IcoCheck, IcoChevR, IcoCycle, IcoFilter, IcoGraph, IcoHistory, IcoIssues, IcoList, IcoPlus, IcoProject, IcoSettings, IcoTeam, IcoViews,
} from '../components/Icons';
import { PageBody, PageHeader } from '../components/layout';
import { useT, type PlainMessageKey } from '../i18n';
import type { AppShellTeamSummary } from '../lib/app-shell-state';
import { getGoogleLoginUrl, getProviderLoginUrl, rememberSignInReturn, type SessionState } from '../lib/session';

export interface MorePageProps {
  session: SessionState | null | undefined;
  /** The viewer's workspace role in words, when it has one. */
  role: string | null;
  /** Why the session could not be loaded or ended. */
  sessionError: string | null;
  teams: AppShellTeamSummary[];
  activeTeamKey: string | null;
  onPickTeam: (key: string) => void;
  recentViews: ReadonlyArray<{ path: string; label: string }>;
  onSignOut: () => void;
}

/** Every page without a tab of its own, on a phone (INV-1385). A computer has the sidebar. */
export function MorePage({ session, role, sessionError, teams, activeTeamKey, onPickTeam, recentViews, onSignOut }: MorePageProps) {
  const t = useT();
  const viewer = session?.authenticated ? session.viewer : null;
  const team = teams.find((candidate) => candidate.key === activeTeamKey) ?? teams[0] ?? null;
  const ofTeam = (path: string) => (team ? `${path}?team=${encodeURIComponent(team.key)}` : path);
  const teamPath = team ? `/teams/${encodeURIComponent(team.key)}` : null;

  return (
    <main className="observation-page" aria-label={t('shell.phone.more')}>
      <PageHeader title={t('shell.phone.more')} />
      <PageBody width="narrow">
        {sessionError ? <p role="alert">{sessionError}</p> : null}
        {viewer ? (
          <div className="more-page__viewer">
            <Avatar user={viewer.name ? { name: viewer.name } : null} size={44} />
            <div>
              <strong>{viewer.name ?? viewer.email ?? t('shell.footer.signedInViewer')}</strong>
              {role ? <span>{role}</span> : null}
            </div>
          </div>
        ) : null}

        <Section title={t('shell.nav.work')}>
          <Row to="/my-issues" icon={<IcoIssues size={18} />} name="shell.nav.myIssues" />
          <Row to="/my-issues?personal=following" icon={<IcoList size={18} />} name="shell.phone.followUps" />
          <Row to="/candidates" icon={<IcoCheck size={18} />} name="shell.nav.candidates" />
          <Row to="/in-review" icon={<IcoFilter size={18} />} name="shell.nav.inReview" />
          <Row to={ofTeam('/projects')} icon={<IcoProject size={18} />} name="shell.nav.projects" />
          <Row to={ofTeam('/cycles')} icon={<IcoCycle size={18} />} name="shell.nav.milestones" />
          <Row to="/views" icon={<IcoViews size={18} />} name="shell.nav.views" />
        </Section>

        {/* One team needs no choice: the pages above are its pages already. */}
        {teams.length > 1 ? (
          <Section title={t('shell.nav.teams')}>
            {teams.map((entry) => (
              <li key={entry.id}>
                <Link
                  to={`/?team=${encodeURIComponent(entry.key)}`}
                  className="more-page__row"
                  aria-current={entry.key === team?.key ? 'true' : undefined}
                  onClick={() => onPickTeam(entry.key)}
                >
                  <span className="mono team-page__key">{entry.key}</span>
                  <span className="more-page__name">{entry.name}</span>
                  {entry.key === team?.key ? <IcoCheck size={18} /> : <IcoChevR size={18} />}
                </Link>
              </li>
            ))}
          </Section>
        ) : null}

        <Section title={t('shell.nav.quality')}>
          <Row to="/bugs" icon={<IcoBug size={18} />} name="shell.nav.bugs" />
          <Row to="/incidents" icon={<IcoBell size={18} />} name="shell.nav.incidents" />
          <Row to="/" state={{ openReport: 'bug' }} icon={<IcoPlus size={18} />} name="board.page.reportBug" />
          <Row to="/" state={{ openReport: 'incident' }} icon={<IcoPlus size={18} />} name="board.page.reportIncident" />
          <Row to="/hygiene" icon={<IcoCheck size={18} />} name="shell.nav.hygiene" />
        </Section>

        <Section title={t('shell.nav.workspace')}>
          {teamPath ? <Row to={`${teamPath}/members`} icon={<IcoTeam size={18} />} name="shell.nav.members" /> : null}
          {teamPath && team?.viewerCanManage ? <Row to={`${teamPath}/settings`} icon={<IcoSettings size={18} />} name="shell.phone.teamSettings" /> : null}
          <Row to="/agents" icon={<IcoTeam size={18} />} name="shell.nav.agents" />
          <Row to="/settings" icon={<IcoSettings size={18} />} name="shell.nav.workspaceSettings" />
        </Section>

        <Section title={t('shell.phone.largeScreen')}>
          <Row to="/graph" icon={<IcoGraph size={18} />} name="shell.nav.graph" />
          <Row to="/delivery" icon={<IcoCycle size={18} />} name="shell.nav.delivery" />
          {viewer?.globalRole === 'ADMIN' ? <Row to="/ops" icon={<IcoSettings size={18} />} name="shell.nav.operations" /> : null}
        </Section>

        {recentViews.length > 0 ? (
          <Section title={t('shell.nav.recent')}>
            {recentViews.map((view) => (
              <li key={view.path}>
                <Link to={view.path} className="more-page__row">
                  <span className="more-page__icon"><IcoHistory size={18} /></span>
                  <span className="more-page__name">{view.label}</span>
                  <IcoChevR size={18} />
                </Link>
              </li>
            ))}
          </Section>
        ) : null}

        <SessionActions session={session} onSignOut={onSignOut} />
      </PageBody>
    </main>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="more-page__section" aria-label={title}>
      <h2>{title}</h2>
      <ul className="more-page__list">{children}</ul>
    </section>
  );
}

function Row({ to, state, icon, name }: { to: string; state?: unknown; icon: ReactNode; name: PlainMessageKey }) {
  const t = useT();
  return (
    <li>
      <Link to={to} state={state} className="more-page__row">
        <span className="more-page__icon">{icon}</span>
        <span className="more-page__name">{t(name)}</span>
        <IcoChevR size={18} />
      </Link>
    </li>
  );
}

function SessionActions({ session, onSignOut }: Pick<MorePageProps, 'session' | 'onSignOut'>) {
  const t = useT();
  if (session?.authenticated && session.viewer) {
    return <button type="button" className="app-shell__session-action" onClick={onSignOut}>{t('shell.session.signOut')}</button>;
  }
  if (session?.authProviders && session.authProviders.length > 0) {
    return session.authProviders.map((provider) => (
      <a key={provider.id} className="app-shell__session-action" href={getProviderLoginUrl(provider.startUrl)} onClick={rememberSignInReturn}>{provider.label}</a>
    ));
  }
  return session?.googleOAuthConfigured
    ? <a className="app-shell__session-action" href={getGoogleLoginUrl()} onClick={rememberSignInReturn}>{t('auth.signIn.google')}</a>
    : null;
}
