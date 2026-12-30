import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { boardQueryResult, mockSessionState, renderApp } from './test/app-test-helpers';

// INV-797: workspace settings tabs are for admins; the server refuses everyone else.
const session = (globalRole: 'ADMIN' | 'USER') =>
  mockSessionState({
    authMode: 'session',
    authenticated: true,
    googleOAuthConfigured: true,
    viewer: { email: 'someone@involute.local', globalRole, id: 'user-1', name: 'Someone' },
  });

describe('workspace settings tabs', () => {
  it('shows the Administration group to admins (INV-849)', async () => {
    session('ADMIN');
    renderApp({ data: boardQueryResult, loading: false }, ['/settings']);
    for (const name of ['Members', 'Teams', 'Security', 'Service actors', 'Labels', 'Server features']) {
      expect(await screen.findByRole('button', { name })).toBeInTheDocument();
    }
  });

  it('does not offer them to other people', async () => {
    session('USER');
    renderApp({ data: boardQueryResult, loading: false }, ['/settings']);
    expect(await screen.findByRole('button', { name: 'Preferences' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Security' })).not.toBeInTheDocument());
  });
});

it('groups the sections beside the open one and responds to theme shortcuts', async () => {
  session('ADMIN');
  renderApp({ data: boardQueryResult, loading: false }, ['/settings?tab=preferences']);
  await screen.findByRole('button', { name: 'Security' });
  const nav = within(screen.getByRole('navigation', { name: 'Workspace settings sections' }));
  expect(nav.getByRole('button', { name: 'Preferences' })).toHaveAttribute('aria-current', 'page');
  expect(nav.getAllByRole('group').map((group) => group.getAttribute('aria-label'))).toEqual(['Personal', 'Integrations', 'Administration', 'Workflow', 'Advanced']);
  fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
  expect(document.documentElement.dataset.theme).toBe('dark');
  fireEvent.keyDown(window, { key: 't' });
  expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(nav.getByRole('button', { name: 'Profile' }));
  expect(await screen.findByRole('heading', { name: 'Profile' })).toBeVisible();
});
