import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { phoneTabOf } from './app/phone-tab';
import { openCreateIssueSurface } from './app/shellStorage';
import { OPEN_CREATE_ISSUE_EVENT } from './board/utils';
import { PHONE_SCREEN } from './lib/phone-screen';
import { boardQueryResult, mockSessionState, renderApp } from './test/app-test-helpers';

/** What a phone answers to a media query; everything else is no. */
function screenIs(phone: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: phone && query === PHONE_SCREEN,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  })) as unknown as typeof window.matchMedia;
}

const open = (path: string) => renderApp({ data: boardQueryResult, loading: false }, [path]);
const tabs = () => screen.findByRole('navigation', { name: 'Main pages' });
const selected = (nav: HTMLElement) => within(nav).getByRole('link', { current: 'page' });

describe('bottom tabs on a phone (INV-1385)', () => {
  const before = window.matchMedia;
  beforeEach(() => screenIs(true));
  afterEach(() => {
    cleanup();
    window.matchMedia = before;
  });

  it('take the place of the sidebar and its menu', async () => {
    open('/');
    const nav = await tabs();
    expect(within(nav).getAllByRole('link').map((tab) => tab.getAttribute('href'))).toEqual(['/todo', '/', '/inbox', '/more']);
    for (const name of [/^Needs you/, 'Work', /^Activity/, 'More']) {
      expect(within(nav).getByRole('link', { name })).toBeInTheDocument();
    }
    expect(within(nav).getByRole('button', { name: 'Create issue' })).toBeInTheDocument();
    expect(selected(nav)).toHaveAccessibleName('Work');
    expect(screen.queryByRole('complementary', { name: 'Workspace navigation' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Menu' })).not.toBeInTheDocument();
  });

  it('are not on a computer or a tablet, where /more opens the board', async () => {
    screenIs(false);
    open('/more');
    expect(await screen.findByRole('heading', { name: 'All issues' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main pages' })).not.toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: 'Workspace navigation' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();
  });

  it('open More, which holds the pages without a tab, and those pages lead back to it', async () => {
    open('/');
    fireEvent.click(within(await tabs()).getByRole('link', { name: 'More' }));
    const more = await screen.findByRole('main', { name: 'More' });
    for (const name of ['My Issues', 'Delegated and following', 'Candidates', 'In Review', 'Projects', 'Milestones', 'Views', 'Bugs', 'Incidents', 'Report bug', 'Report incident', 'Work health', 'Members', 'Agents', 'Workspace settings', 'Graph', 'Delivery latency']) {
      expect(within(more).getByRole('link', { name }), name).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Back' })).not.toBeInTheDocument();

    fireEvent.click(within(more).getByRole('link', { name: 'Candidates' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Back' }));
    expect(await screen.findByRole('main', { name: 'More' })).toBeInTheDocument();
  });

  it('report an incident from More, which no other page of a phone does', async () => {
    open('/more');
    fireEvent.click(within(await screen.findByRole('main', { name: 'More' })).getByRole('link', { name: 'Report incident' }));
    expect(await screen.findByRole('dialog', { name: /Report incident/ })).toBeInTheDocument();
  });

  it('create an issue from any page', async () => {
    open('/more');
    fireEvent.click(within(await tabs()).getByRole('button', { name: 'Create issue' }));
    expect(await screen.findByRole('dialog', { name: /Create issue/ })).toBeInTheDocument();
    expect(selected(await tabs())).toHaveAccessibleName('Work');
  });

  it('keep a press on Create while the board is still loading, and the filters of its address', () => {
    const navigate = vi.fn();
    openCreateIssueSurface(navigate, '/', null, '?team=INV');
    expect(navigate).toHaveBeenCalledWith('/?team=INV', { state: { openCreateIssue: true } });

    navigate.mockClear();
    const board = (event: Event) => event.preventDefault();
    window.addEventListener(OPEN_CREATE_ISSUE_EVENT, board);
    openCreateIssueSurface(navigate, '/', null, '?team=INV');
    window.removeEventListener(OPEN_CREATE_ISSUE_EVENT, board);
    expect(navigate).not.toHaveBeenCalled();
  });

  it('leave the search to the header of the page', async () => {
    open('/');
    await tabs();
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByRole('dialog', { name: 'Command palette' })).toBeInTheDocument();
  });

  it('offer Operations to an admin only, and signing out to a signed-in person', async () => {
    mockSessionState({ authMode: 'session', authenticated: true, googleOAuthConfigured: true, viewer: { id: 'u1', email: 'a@example.test', name: 'Ada', globalRole: 'USER' } });
    open('/more');
    const more = await screen.findByRole('main', { name: 'More' });
    await waitFor(() => expect(within(more).getByText('Ada')).toBeInTheDocument());
    expect(within(more).getByText('Member')).toBeInTheDocument();
    expect(within(more).getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(within(more).queryByRole('link', { name: 'Operations' })).not.toBeInTheDocument();
  });

  it('offer the sign-in links to a visitor', async () => {
    mockSessionState({ authMode: 'none', authenticated: false, googleOAuthConfigured: true, viewer: null });
    open('/more');
    const more = await screen.findByRole('main', { name: 'More' });
    expect(await within(more).findByRole('link', { name: /Sign in/ })).toBeInTheDocument();
  });

  it.each([
    ['/todo', 'needsYou'], ['/todo/INV-1', 'needsYou'], ['/inbox', 'activity'],
    ['/', 'work'], ['/backlog', 'work'], ['/my-issues', 'work'], ['/issue/INV-1', 'work'], ['/work/INV-1', 'work'],
    ['/more', 'more'], ['/candidates', 'more'], ['/settings', 'more'], ['/teams/INV/members', 'more'], ['/issues-of-the-day', 'more'],
  ])('%s belongs to %s', (path, tab) => {
    expect(phoneTabOf(path)).toBe(tab);
  });
});
