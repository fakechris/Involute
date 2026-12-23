import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppApolloProvider } from '../lib/apollo';
import { IssuePage } from './IssuePage';

function LocationProbe() {
  const loc = useLocation();
  return <div data-testid="loc">{`${loc.pathname}${loc.search}${loc.hash}`}</div>;
}

const mockIssuePayload = (id: string, identifier: string) => ({
  id,
  identifier,
  autoAccept: null,
  schedule: null,
  revision: 1,
  title: 'Migrated item',
  description: 'Hello',
  priority: 2,
  severity: null,
  impactStartedAt: null,
  detectedAt: null,
  mitigatedAt: null,
  resolvedAt: null,
  reproducibility: null,
  foundInSha: null,
  kind: 'ISSUE',
  repository: 'fakechris/cangkuyi',
  capture: null,
  claim: null,
  commitmentStatus: 'COMMITTED',
  snoozedUntil: null,
  commitBlockers: [],
  resolution: null,
  supersededBy: null,
  bugSla: null,
  followUpDeadline: null,
  outcome: null,
  scope: null,
  constraints: null,
  acceptance: 'Done',
  verification: null,
  attributes: [],
  fieldDefinitions: [],
  autonomy: null,
  hasPendingDeliveryChange: false,
  viewerCanWrite: true,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
  state: { id: 'state-1', name: 'Ready', type: 'UNSTARTED', color: '#999', position: 0 },
  team: {
    id: 'team-1',
    key: 'YSH',
    name: 'YSH',
    viewerCanWrite: true,
    viewerCanManage: true,
    states: { nodes: [{ id: 'state-1', name: 'Ready', type: 'UNSTARTED', color: '#999', position: 0 }] },
    labels: { nodes: [] },
    memberships: { nodes: [] },
  },
  labels: { nodes: [] },
  assignee: null,
  creator: null,
  parent: null,
  children: { nodes: [] },
  outgoingLinks: [],
  incomingLinks: [],
  comments: { nodes: [] },
  attachments: [],
  runs: [],
  evidence: [],
  reviewDecisions: [],
  pendingContractAmendment: null,
  pullRequests: [],
  projectId: null,
  cycleId: null,
  contractAmendments: [],
  agentRequests: [],
  audits: [],
  timeline: [],
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('IssuePage historical identifier redirect (INV-3489)', () => {
  it('replaces /issue/OLD-1026 with /issue/YSH-18 preserving search and hash', async () => {
    vi.stubGlobal('fetch', vi.fn(async (req: string, init?: RequestInit) => {
      if (req.endsWith('/auth/session')) {
        return Response.json({
          authMode: 'session',
          authenticated: true,
          viewer: { id: 'u-1', email: 'a@b.test', name: 'A', globalRole: 'ADMIN' },
          authProviders: [],
          googleOAuthConfigured: false,
        });
      }
      const { operationName } = JSON.parse(String(init?.body ?? '{}'));
      if (operationName === 'IssuePage') {
        return Response.json({
          data: {
            issue: mockIssuePayload('uuid-issue-18', 'YSH-18'),
            issueLabels: { nodes: [] },
            users: { nodes: [] },
            teams: { nodes: [] },
          },
        });
      }
      return Response.json({ data: { projects: { nodes: [] }, cycles: { nodes: [] } } });
    }));

    const { getByTestId } = render(
      <AppApolloProvider>
        <MemoryRouter initialEntries={['/issue/OLD-1026?tab=activity#comment-1']}>
          <LocationProbe />
          <Routes>
            <Route path="/issue/:id" element={<IssuePage />} />
          </Routes>
        </MemoryRouter>
      </AppApolloProvider>,
    );

    await waitFor(() => {
      expect(getByTestId('loc').textContent).toBe('/issue/YSH-18?tab=activity#comment-1');
    });
  });

  it('does not redirect when accessed by canonical UUID', async () => {
    vi.stubGlobal('fetch', vi.fn(async (req: string, init?: RequestInit) => {
      if (req.endsWith('/auth/session')) {
        return Response.json({
          authMode: 'session',
          authenticated: true,
          viewer: { id: 'u-1', email: 'a@b.test', name: 'A', globalRole: 'ADMIN' },
          authProviders: [],
          googleOAuthConfigured: false,
        });
      }
      const { operationName } = JSON.parse(String(init?.body ?? '{}'));
      if (operationName === 'IssuePage') {
        return Response.json({
          data: {
            issue: mockIssuePayload('uuid-issue-18', 'YSH-18'),
            issueLabels: { nodes: [] },
            users: { nodes: [] },
            teams: { nodes: [] },
          },
        });
      }
      return Response.json({ data: { projects: { nodes: [] }, cycles: { nodes: [] } } });
    }));

    const { getByTestId } = render(
      <AppApolloProvider>
        <MemoryRouter initialEntries={['/issue/uuid-issue-18']}>
          <LocationProbe />
          <Routes>
            <Route path="/issue/:id" element={<IssuePage />} />
          </Routes>
        </MemoryRouter>
      </AppApolloProvider>,
    );

    await waitFor(() => {
      expect(getByTestId('loc').textContent).toBe('/issue/uuid-issue-18');
    });
  });
});
