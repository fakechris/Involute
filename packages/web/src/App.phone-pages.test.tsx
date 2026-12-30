import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useLocation } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';

import { apolloMocks, boardQueryResult, mockSessionState, renderApp } from './test/app-test-helpers';
import { App } from './App';
import { onAPhone } from './test/phone-screen';

function AppWithLocation() {
  const location = useLocation();
  return <><App /><output data-testid="where">{location.pathname + location.search}</output></>;
}
const where = () => screen.getByTestId('where').textContent;

function signIn(globalRole: 'ADMIN' | 'USER' = 'ADMIN') {
  mockSessionState({ authMode: 'session', authenticated: true, googleOAuthConfigured: true, viewer: { id: 'user-1', email: 'admin@example.com', name: 'Admin', globalRole } });
}

const team = (viewerCanManage = true) => ({
  viewer: { id: 'user-1' },
  teams: {
    nodes: [{
      id: 'team-1', key: 'INV', name: 'Involute', visibility: 'PRIVATE', archivedAt: null, viewerCanManage, viewerCanJoin: false, viewerIsMember: true,
      memberships: {
        nodes: [
          { id: 'm-1', role: 'OWNER', user: { id: 'user-1', name: 'Admin', email: 'admin@example.com', globalRole: 'ADMIN', accessStatus: 'ACTIVE' } },
          { id: 'm-2', role: 'EDITOR', user: { id: 'user-2', name: 'Bo', email: 'bo@example.com', globalRole: 'GUEST', accessStatus: 'ACTIVE' } },
        ],
      },
    }],
  },
});

function mutations() {
  const calls: Record<string, ReturnType<typeof vi.fn>> = {};
  apolloMocks.useMutation.mockImplementation((document: { loc?: { source: { body: string } } }) => {
    const name = /mutation (\w+)/.exec(document?.loc?.source.body ?? String(document))?.[1] ?? 'unknown';
    calls[name] ??= vi.fn().mockResolvedValue({ data: { [name.charAt(0).toLowerCase() + name.slice(1)]: { success: true, message: null } } });
    return [calls[name], { loading: false }];
  });
  return calls;
}

describe('settings on a phone (INV-1385)', () => {
  onAPhone();

  it('are a list, each section of which opens as a page of its own with a way back', async () => {
    signIn();
    renderApp(AppWithLocation, { data: boardQueryResult, loading: false }, ['/settings']);
    const list = await screen.findByRole('navigation', { name: 'Workspace settings sections' });
    await waitFor(() => expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Personal', 'Integrations', 'Administration', 'Workflow', 'Advanced']));
    expect(screen.queryByRole('combobox')).toBeNull();

    // Profile too: without its name in the address, the address is the list.
    fireEvent.click(within(list).getByRole('button', { name: 'Profile' }));
    expect(await screen.findByDisplayValue('Admin')).toBeInTheDocument();
    expect(where()).toBe('/settings?tab=profile');
    expect(screen.getAllByRole('heading', { name: 'Profile' })).toHaveLength(1);
    expect(screen.queryByRole('navigation', { name: 'Workspace settings sections' })).toBeNull();
  });

  it('lead back to the list from a section that a link opened', async () => {
    signIn();
    renderApp(AppWithLocation, { data: boardQueryResult, loading: false }, ['/settings?tab=preferences']);
    expect(await screen.findByRole('heading', { name: 'Preferences', level: 1 })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('navigation', { name: 'Workspace settings sections' })).toBeInTheDocument();
    expect(where()).toBe('/settings');
  });

  it('show the list for a section that the person may not open', async () => {
    signIn('USER');
    renderApp(AppWithLocation, { data: boardQueryResult, loading: false }, ['/settings?tab=members']);
    const list = await screen.findByRole('navigation', { name: 'Workspace settings sections' });
    expect(within(list).queryByRole('button', { name: 'Members' })).toBeNull();
  });
});

describe('a team on a phone (INV-1385)', () => {
  onAPhone();

  it('lists its settings, then one section', async () => {
    signIn();
    mutations();
    renderApp(AppWithLocation, { data: boardQueryResult, teamPageData: team(), loading: false }, ['/teams/INV/settings']);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Team settings sections' })).getByRole('button', { name: 'General' }));
    expect(await screen.findByLabelText('Team name')).toHaveValue('Involute');
    expect(where()).toBe('/teams/INV/settings?section=general');
    // Which team it is stays in sight.
    expect(within(screen.getByRole('heading', { name: 'General' }).closest('header')!).getByText('INV')).toBeInTheDocument();
  });

  it('changes a role, removes a person and adds one from sheets', async () => {
    signIn();
    const calls = mutations();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderApp({ data: boardQueryResult, teamPageData: team(), loading: false }, ['/teams/INV/members']);
    const list = await screen.findByRole('list', { name: 'Team members' });

    fireEvent.click(within(list).getByRole('button', { name: 'Bo' }));
    const role = screen.getByRole('dialog', { name: 'Role' });
    // A guest is never offered Owner.
    expect(within(role).queryByRole('button', { name: 'Owner' })).toBeNull();
    fireEvent.click(within(role).getByRole('button', { name: 'Viewer' }));
    await waitFor(() => expect(calls.TeamMembershipUpsert).toHaveBeenCalledWith({ variables: { input: { teamId: 'team-1', email: 'bo@example.com', role: 'VIEWER' } } }));

    fireEvent.click(within(list).getByRole('button', { name: 'Bo' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Role' })).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(calls.TeamMembershipRemove).toHaveBeenCalledWith({ variables: { input: { teamId: 'team-1', userId: 'user-2' } } }));

    fireEvent.click(screen.getByRole('button', { name: 'Add member' }));
    const add = screen.getByRole('dialog', { name: 'Add member' });
    fireEvent.change(within(add).getByLabelText('Member email'), { target: { value: 'dee@example.com' } });
    fireEvent.click(within(add).getByRole('button', { name: 'Add to team' }));
    await waitFor(() => expect(calls.TeamMembershipUpsert).toHaveBeenCalledWith({ variables: { input: { teamId: 'team-1', email: 'dee@example.com', role: 'EDITOR' } } }));
  });

  it('lets a member who manages nothing only leave', async () => {
    signIn('USER');
    mutations();
    renderApp({ data: boardQueryResult, teamPageData: team(false), loading: false }, ['/teams/INV/members']);
    const list = await screen.findByRole('list', { name: 'Team members' });
    expect(within(list).queryByRole('button', { name: 'Bo' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add member' })).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: 'Admin (you)' }));
    expect(within(screen.getByRole('dialog', { name: 'Role' })).getAllByRole('listitem')).toHaveLength(1);
  });
});

describe('search on a phone (INV-1385)', () => {
  onAPhone();

  it('has its field in the bar and its filters in a sheet, and shows a query that a link brought', async () => {
    renderApp(AppWithLocation, { data: boardQueryResult, loading: false, searchData: { search: [] } }, ['/search?q=refund&iql=assignee%3Ame']);
    const field = await screen.findByLabelText('Search all work');
    expect(field.closest('header')).not.toBeNull();
    expect(screen.queryByLabelText('Filter query')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: assignee:me' }));
    fireEvent.click(screen.getByRole('button', { name: 'Filter' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Epic' }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Filter' })).getByRole('button', { name: 'Show results' }));
    expect(where()).toBe('/search?q=refund&kind=EPIC');
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    await waitFor(() => expect(where()).toBe('/search'));
  });

  it('says what a filter query without words needs', async () => {
    renderApp(AppWithLocation, { data: boardQueryResult, loading: false, searchData: { search: [] } }, ['/search?iql=kind%3AEPIC']);
    expect(await screen.findByRole('link', { name: /Backlog/ })).toHaveAttribute('href', expect.stringContaining('/backlog?query='));
  });
});
