import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';
import { formatNotificationType } from '../work/notification-labels';
import { NotificationsBell } from './NotificationsBell';

// INV-3477: a notification that names no work (an operations alert, a claim that
// ran out) says what happened, from the facts its payload holds, in the language
// of the app. Its type is already named beside it; naming it again said nothing.

interface BellItem {
  actionable?: boolean;
  resolvedAt?: string | null;
  createdAt: string;
  id: string;
  payload: Record<string, unknown> | null;
  readAt: string | null;
  type: string;
  work: { id: string; identifier: string; title: string } | null;
}

let items: BellItem[] = [];

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((doc: { definitions: Array<{ name?: { value: string } }> }) => {
    // The bell asks for the unread count, then for the panel's list.
    if (doc.definitions[0]?.name?.value === 'NotificationPanel') return { data: { notifications: { nodes: items } }, loading: false };
    return { data: { unreadNotificationCount: items.filter((item) => !item.readAt).length }, loading: false };
  }),
  useMutation: vi.fn(() => [vi.fn(), { loading: false }]),
}));

beforeEach(() => {
  setLocale('en');
});

afterEach(() => {
  cleanup();
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

function item(id: string, type: string, payload: Record<string, unknown> | null, work: BellItem['work'] = null): BellItem {
  return { createdAt: '2026-10-01T09:00:00.000Z', id, payload, readAt: null, type, work };
}

function openPanel() {
  render(<MemoryRouter><NotificationsBell authenticated /></MemoryRouter>);
  fireEvent.click(screen.getByTestId('notifications-bell'));
  return within(screen.getByRole('dialog'));
}

function Address() {
  return <output data-testid="address">{useLocation().pathname}</output>;
}

function titleOf(row: HTMLElement): string | null | undefined {
  return row.querySelector('.notif-bell__item-title')?.textContent;
}

describe('the notification bell', () => {
  it('says what happened for a notification that names no work, in the language of the app', () => {
    items = [item('n1', 'work.claim_expired', { closedRuns: 1, overdueMinutes: 35, returnedToReady: true })];

    let panel = openPanel();
    const english = panel.getByRole('listitem');
    expect(titleOf(english)).toBe('Claim expired 35 min ago · 1 run failed · work returned to Ready');
    expect(english.querySelector('.notif-bell__item-type')).toHaveTextContent(formatNotificationType('work.claim_expired'));

    cleanup();
    setLocale('zh-CN');
    panel = openPanel();
    expect(titleOf(panel.getByRole('listitem'))).toBe('认领在 35 分钟前到期 · 1 个运行被判为失败 · 工作已退回就绪');
  });

  it('opens the decision a notification asks for, and the work for one that only tells (INV-1092)', () => {
    const work = { id: 'w1', identifier: 'INV-7', title: 'Ship it' };
    for (const [actionable, path] of [[true, '/todo/INV-7'], [false, '/work/w1']] as const) {
      items = [{ ...item('n1', 'run.completed', null, work), actionable, resolvedAt: null }];
      render(<MemoryRouter><NotificationsBell authenticated /><Address /></MemoryRouter>);
      fireEvent.click(screen.getByTestId('notifications-bell'));
      fireEvent.click(screen.getByText('[INV-7] Ship it'));
      expect(screen.getByTestId('address')).toHaveTextContent(path);
      cleanup();
    }
  });

  it('names the type of a notification that carries no facts, and the work of one that does', () => {
    items = [item('n1', 'ops.github.dead_letter', null), item('n2', 'run.completed', null, { id: 'w1', identifier: 'INV-7', title: 'Ship it' })];

    const panel = openPanel();
    const [alert, run] = panel.getAllByRole('listitem').map(titleOf);
    expect(alert).toBe(formatNotificationType('ops.github.dead_letter'));
    expect(run).toBe('[INV-7] Ship it');
  });
});
