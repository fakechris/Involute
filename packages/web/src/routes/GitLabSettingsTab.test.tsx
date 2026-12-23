import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GitLabSettingsTab } from './GitLabSettingsTab';
import { GITLAB_CONNECTION_CONNECT_MUTATION, GITLAB_CONNECTION_REMOVE_MUTATION, GITLAB_SETUP_QUERY } from './settings-queries';

const team = (extra: Record<string, unknown> = {}) => ({
  __typename: 'GitLabTeamSetup',
  team: { __typename: 'Team', id: 't1', key: 'INV', name: 'Involute' },
  viewerCanManage: true,
  connections: [],
  repositories: [],
  ...extra,
});

const connection = {
  __typename: 'GitLabConnectionInfo',
  id: 'g1',
  baseUrl: 'https://github.91jinrong.com',
  host: 'github.91jinrong.com',
  accountLogin: 'cangkuyi-bot',
  status: 'ACTIVE',
  lastError: null,
  lastCheckedAt: null,
  webhookSecret: 'whsec_test',
  createdAt: '2026-12-21T00:00:00.000Z',
};

const setup = (extra: Record<string, unknown> = {}) => ({
  request: { query: GITLAB_SETUP_QUERY },
  result: {
    data: {
      gitlabSetup: {
        __typename: 'GitLabSetup',
        secretKeyConfigured: true,
        webhookUrl: 'https://involute.example.com/api/webhooks/gitlab',
        envWebhookSecret: false,
        envToken: false,
        lastDeliveryAt: null,
        teams: [],
        ...extra,
      },
    },
  },
});

function renderTab(mocks: unknown[]) {
  render(
    <MockedProvider mocks={mocks as never}>
      <MemoryRouter initialEntries={['/settings?tab=gitlab']}>
        <GitLabSettingsTab />
      </MemoryRouter>
    </MockedProvider>,
  );
}

describe('Settings → GitLab (INV-3494)', () => {
  afterEach(cleanup);

  it('a team Owner connects a self-hosted GitLab instance with its URL and token', async () => {
    const connectResult = {
      request: {
        query: GITLAB_CONNECTION_CONNECT_MUTATION,
        variables: { input: { teamId: 't1', baseUrl: 'https://github.91jinrong.com', token: 'glpat-test' } },
      },
      result: {
        data: {
          gitlabConnectionConnect: {
            __typename: 'GitLabConnectionPayload',
            success: true,
            message: null,
            connection: { __typename: 'GitLabConnectionInfo', id: 'g1' },
          },
        },
      },
    };
    renderTab([
      setup({ teams: [team()] }),
      connectResult,
      setup({ teams: [team({ connections: [connection] })] }),
    ]);

    fireEvent.change(await screen.findByLabelText('GitLab URL'), { target: { value: 'https://github.91jinrong.com' } });
    fireEvent.change(screen.getByLabelText('GitLab token'), { target: { value: 'glpat-test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect GitLab' }));

    await waitFor(() => expect(screen.getByText(/Connected\./)).toBeInTheDocument());
    expect(await screen.findByText('whsec_test')).toBeInTheDocument();
    expect(screen.getByText(/Merge request events and push events/)).toBeInTheDocument();
  });

  it('shows a refusal from the server and keeps the form', async () => {
    renderTab([
      setup({ teams: [team()] }),
      {
        request: {
          query: GITLAB_CONNECTION_CONNECT_MUTATION,
          variables: { input: { teamId: 't1', baseUrl: 'https://github.91jinrong.com', token: 'glpat-bad' } },
        },
        result: {
          data: {
            gitlabConnectionConnect: {
              __typename: 'GitLabConnectionPayload',
              success: false,
              message: 'GitLab refused the token for this instance.',
              connection: null,
            },
          },
        },
      },
    ]);

    fireEvent.change(await screen.findByLabelText('GitLab URL'), { target: { value: 'https://github.91jinrong.com' } });
    fireEvent.change(screen.getByLabelText('GitLab token'), { target: { value: 'glpat-bad' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect GitLab' }));

    expect(await screen.findByText('GitLab refused the token for this instance.')).toBeInTheDocument();
  });

  it('disconnects a connection and reports repository health', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderTab([
      setup({
        teams: [
          team({
            connections: [connection],
            repositories: [
              {
                __typename: 'GitLabRepositoryHealth',
                repository: 'caiwu/cangkuyi',
                host: 'github.91jinrong.com',
                project: { __typename: 'Issue', id: 'p1', identifier: 'YSH-1' },
                syncedThrough: null,
                lastSyncAt: null,
                deadLetters: 0,
                credential: 'team-token',
              },
            ],
          }),
        ],
      }),
      {
        request: { query: GITLAB_CONNECTION_REMOVE_MUTATION, variables: { id: 'g1' } },
        result: {
          data: {
            gitlabConnectionRemove: { __typename: 'GitLabConnectionRemovePayload', success: true, message: null, removed: true },
          },
        },
      },
      setup({ teams: [team()] }),
    ]);

    expect(await screen.findByText('github.91jinrong.com/caiwu/cangkuyi')).toBeInTheDocument();
    expect(screen.getByText('read by team token')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect GitLab' }));

    await waitFor(() => expect(confirm).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('whsec_test')).not.toBeInTheDocument());
    confirm.mockRestore();
  });
});
