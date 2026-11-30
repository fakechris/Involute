import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminRateLimitsTab, type RateLimitDiagnostics } from './RateLimitsTab';

// INV-2406: Settings → Rate limits — the limits in force, changeable without a
// restart, and who used the allowance over the last minutes.

const diagnostics: RateLimitDiagnostics = {
  enabled: true,
  burst: 300,
  refillPerMinute: 120,
  defaultBurst: 300,
  defaultRefillPerMinute: 120,
  savedBurst: null,
  savedRefillPerMinute: null,
  windowMinutes: 15,
  maxWindowMinutes: 60,
  since: '2026-11-29T23:15:00.000Z',
  timeline: [
    { at: '2026-11-29T23:15:00.000Z', accepted: 120, refused: 480 },
    { at: '2026-11-29T23:16:00.000Z', accepted: 5, refused: 0 },
  ],
  identities: [
    {
      kind: 'SESSION',
      label: 'Chris <chris@example.com>',
      keyPrefix: '931d2a27',
      accepted: 120,
      refused: 480,
      lastRefusedAt: '2026-11-29T23:15:59.000Z',
      remaining: 0,
      operations: [
        { name: 'BoardColumnIssues', accepted: 119, refused: 478 },
        { name: 'IssueUpdate', accepted: 1, refused: 2 },
      ],
    },
    { kind: 'TOKEN', label: null, keyPrefix: 'abcd0123', accepted: 5, refused: 0, lastRefusedAt: null, remaining: 295, operations: [{ name: 'MCP', accepted: 5, refused: 0 }] },
  ],
};

const refetch = vi.fn().mockResolvedValue(undefined);
const update = vi.fn();
const queries: Array<unknown> = [];

vi.mock('@apollo/client/react', () => ({
  useQuery: vi.fn((_doc, options) => {
    queries.push(options?.variables);
    return { data: { rateLimitDiagnostics: diagnostics }, loading: false, error: undefined, refetch };
  }),
  useMutation: vi.fn(() => [update, { loading: false }]),
}));

afterEach(() => cleanup());
beforeEach(() => {
  update.mockReset();
  refetch.mockClear();
  queries.length = 0;
});

describe('Settings → Rate limits (INV-2406)', () => {
  it('shows the limits in force and who used the allowance, by operation', () => {
    render(<AdminRateLimitsTab />);
    expect(screen.getByText('In force now: a burst of 300 requests, then 120 more each minute.')).toBeInTheDocument();
    expect(screen.getByText(/125 requests accepted and 480 refused since/)).toBeInTheDocument();

    const table = screen.getByRole('table', { name: 'Requests by session or token' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(within(rows[0]!).getByText('Chris <chris@example.com> · 931d2a27')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('480')).toBeInTheDocument();
    expect(within(rows[0]!).getByText('BoardColumnIssues 597 (478 refused), IssueUpdate 3 (2 refused)')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Token · abcd0123')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Requests per minute' }).querySelectorAll('g')).toHaveLength(2);
    expect(screen.getByRole('img', { name: 'Requests per minute' }).querySelectorAll('.rate-limits__bar-refused')).toHaveLength(1);
  });

  it('saves new limits, an empty box going back to the server default, and reads the counts again', async () => {
    update.mockResolvedValue({ data: { rateLimitSettingsUpdate: { success: true, message: null } } });
    render(<AdminRateLimitsTab />);
    fireEvent.change(screen.getByLabelText('Burst size'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save rate limits' }));
    await waitFor(() => expect(update).toHaveBeenCalledWith({ variables: { input: { burst: 1000, refillPerMinute: null } } }));
    expect(await screen.findByText('Rate limits saved. They apply to the next request.')).toBeInTheDocument();
    expect(refetch).toHaveBeenCalled();
  });

  it('shows why the server refused the limits', async () => {
    update.mockResolvedValue({ data: { rateLimitSettingsUpdate: { success: false, message: 'Burst must be a whole number from 30 to 100000.' } } });
    render(<AdminRateLimitsTab />);
    fireEvent.change(screen.getByLabelText('Burst size'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save rate limits' }));
    expect(await screen.findByText('Burst must be a whole number from 30 to 100000.')).toBeInTheDocument();
  });

  it('asks for another period', () => {
    render(<AdminRateLimitsTab />);
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: '60' } });
    expect(queries.at(-1)).toEqual({ minutes: 60 });
  });
});
