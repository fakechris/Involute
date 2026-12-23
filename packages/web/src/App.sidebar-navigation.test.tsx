import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { boardQueryResult, mockSessionState, renderApp } from './test/app-test-helpers';
import { App } from './App';

function renderSignedIn(initialEntries: string[] = ['/']) {
  mockSessionState({
    authMode: 'session',
    authenticated: true,
    googleOAuthConfigured: true,
    viewer: { id: 'user-1', email: 'a@x.com', name: 'A', globalRole: 'ADMIN' },
  });
  return renderApp({ data: boardQueryResult, loading: false }, initialEntries);
}

describe('sidebar navigation layout', () => {
  it('puts Teams before Workspace and keeps workspace-only destinations there', async () => {
    renderSignedIn();

    const nav = await screen.findByRole('complementary', { name: 'Workspace navigation' });
    expect(await within(nav).findByText('Teams')).toBeInTheDocument();
    expect(within(nav).getByText('Workspace')).toBeInTheDocument();

    const labels = Array.from(nav.querySelectorAll('.app-shell__section-label')).map((el) => el.textContent);
    expect(labels.indexOf('Teams')).toBeLessThan(labels.indexOf('Workspace'));

    // Workspace is workspace-wide only: Projects belongs to a team.
    expect(within(nav).getByRole('link', { name: 'Agents' })).toHaveAttribute('href', '/agents');
    expect(within(nav).getByRole('link', { name: /Workspace settings/ })).toHaveAttribute('href', '/settings');
    expect(within(nav).getByRole('link', { name: 'Operations' })).toHaveAttribute('href', '/ops');
    expect(within(nav).queryByRole('link', { name: 'Projects' })).not.toBeInTheDocument();
  });

  it('lists Projects, Members and Settings under an expanded team', async () => {
    renderSignedIn();

    const nav = await screen.findByRole('complementary', { name: 'Workspace navigation' });
    expect(await within(nav).findByText('Teams')).toBeInTheDocument();
    const teamLink = await within(nav).findByRole('link', { name: /^INV/ });
    fireEvent.click(teamLink.querySelector('.app-shell__team-caret')!);

    const projects = await within(nav).findByRole('link', { name: 'Projects' });
    expect(projects).toHaveAttribute('href', '/projects?team=INV');
    expect(within(nav).getByRole('link', { name: 'Members' })).toHaveAttribute('href', '/teams/INV/members');
    expect(within(nav).getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/teams/INV/settings');
  });
});
