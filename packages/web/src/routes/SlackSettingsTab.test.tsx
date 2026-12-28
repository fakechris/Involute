import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { SlackSettingsTab } from './SlackSettingsTab';
import {
  SLACK_CHANNEL_ROUTE_REMOVE_MUTATION,
  SLACK_CHANNEL_ROUTE_UPSERT_MUTATION,
  SLACK_INSTALL_START_MUTATION,
  SLACK_INSTALLATION_DISCONNECT_MUTATION,
  SLACK_SETUP_QUERY,
  SLACK_USER_LINK_REMOVE_MUTATION,
} from './slack-queries';

const setupMock = (extra: Record<string, unknown> = {}) => ({
  request: { query: SLACK_SETUP_QUERY },
  result: {
    data: {
      slackSetup: {
        __typename: 'SlackSetup',
        configured: true,
        secretKeyConfigured: true,
        canInstallWorkspace: true,
        eventsUrl: 'https://involute.example.com/api/slack/events',
        interactionsUrl: 'https://involute.example.com/api/slack/interactions',
        commandsUrl: 'https://involute.example.com/api/slack/commands',
        callbackUrl: 'https://involute.example.com/auth/slack/callback',
        installations: [
          {
            __typename: 'SlackInstallationInfo',
            id: 'inst-1',
            slackTeamId: 'T_ALPHA',
            slackTeamName: 'Alpha Workspace',
            botUserId: 'B1',
            scopes: ['commands', 'chat:write'],
            status: 'ACTIVE',
            lastError: null,
            routeCount: 1,
            userLinkCount: 1,
            createdAt: '2026-12-28T00:00:00.000Z',
            updatedAt: '2026-12-28T00:00:00.000Z',
          },
          {
            __typename: 'SlackInstallationInfo',
            id: 'inst-2',
            slackTeamId: 'T_BETA',
            slackTeamName: 'Beta Workspace',
            botUserId: 'B2',
            scopes: ['commands', 'chat:write'],
            status: 'ACTIVE',
            lastError: null,
            routeCount: 0,
            userLinkCount: 0,
            createdAt: '2026-12-28T00:00:00.000Z',
            updatedAt: '2026-12-28T00:00:00.000Z',
          },
        ],
        routes: [
          {
            __typename: 'SlackChannelRouteInfo',
            id: 'route-1',
            installationId: 'inst-1',
            slackTeamName: 'Alpha Workspace',
            teamId: 'team-1',
            teamKey: 'INV',
            teamName: 'Involute',
            teamVisibility: 'PUBLIC',
            projectId: null,
            channelId: 'C_ENG',
            channelName: '#engineering',
            eventTypes: ['bug.reported'],
            filterQuery: null,
            allowPrivateSummary: false,
            enabled: true,
          },
        ],
        myLinks: [
          {
            __typename: 'SlackUserLinkInfo',
            id: 'link-1',
            installationId: 'inst-1',
            slackTeamId: 'T_ALPHA',
            slackTeamName: 'Alpha Workspace',
            slackUserId: 'U_ALICE',
            createdAt: '2026-12-28T00:00:00.000Z',
          },
        ],
        manageableTeams: [
          { __typename: 'SlackTeamRef', id: 'team-1', key: 'INV', name: 'Involute', visibility: 'PUBLIC' },
          { __typename: 'SlackTeamRef', id: 'team-2', key: 'SEC', name: 'Security', visibility: 'PRIVATE' },
        ],
        ...extra,
      },
    },
  },
});

afterEach(cleanup);

describe('SlackSettingsTab', () => {
  it('renders multiple connected workspaces and initiates OAuth install', async () => {
    const go = vi.fn();
    render(
      <MemoryRouter>
        <MockedProvider
          mocks={[
            setupMock(),
            {
              request: { query: SLACK_INSTALL_START_MUTATION },
              result: {
                data: {
                  slackInstallStart: {
                    __typename: 'SlackInstallStartPayload',
                    success: true,
                    message: null,
                    url: 'https://slack.com/oauth/v2/authorize?state=abc',
                  },
                },
              },
            },
          ]}
        >
          <SlackSettingsTab go={go} />
        </MockedProvider>
      </MemoryRouter>,
    );

    expect(await screen.findAllByText('Alpha Workspace')).not.toHaveLength(0);
    expect(screen.getAllByText('Beta Workspace')).not.toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Connect Slack workspace' }));
    await waitFor(() => expect(go).toHaveBeenCalledWith('https://slack.com/oauth/v2/authorize?state=abc'));
  });

  it('disconnects a workspace, saves/removes a channel route, and unlinks personal account', async () => {
    render(
      <MemoryRouter>
        <MockedProvider
          mocks={[
            setupMock(),
            {
              request: { query: SLACK_INSTALLATION_DISCONNECT_MUTATION, variables: { id: 'inst-1' } },
              result: {
                data: {
                  slackInstallationDisconnect: {
                    __typename: 'SlackInstallationPayload',
                    success: true,
                    message: null,
                    installation: { __typename: 'SlackInstallationInfo', id: 'inst-1', status: 'DISCONNECTED' },
                  },
                },
              },
            },
            setupMock(),
            {
              request: {
                query: SLACK_CHANNEL_ROUTE_UPSERT_MUTATION,
                variables: {
                  input: {
                    installationId: 'inst-1',
                    teamId: 'team-1',
                    channelId: 'C_BUGS',
                    channelName: '#bugs',
                    eventTypes: ['bug.reported', 'incident.declared', 'work.review_submitted', 'work.accepted'],
                    allowPrivateSummary: false,
                    enabled: true,
                  },
                },
              },
              result: {
                data: {
                  slackChannelRouteUpsert: {
                    __typename: 'SlackChannelRoutePayload',
                    success: true,
                    message: null,
                    route: { __typename: 'SlackChannelRouteInfo', id: 'route-2' },
                  },
                },
              },
            },
            setupMock(),
            {
              request: { query: SLACK_CHANNEL_ROUTE_REMOVE_MUTATION, variables: { id: 'route-1' } },
              result: {
                data: {
                  slackChannelRouteRemove: {
                    __typename: 'SlackDeletePayload',
                    success: true,
                    message: null,
                    removed: true,
                  },
                },
              },
            },
            setupMock(),
            {
              request: { query: SLACK_USER_LINK_REMOVE_MUTATION, variables: { id: 'link-1' } },
              result: {
                data: {
                  slackUserLinkRemove: {
                    __typename: 'SlackDeletePayload',
                    success: true,
                    message: null,
                    removed: true,
                  },
                },
              },
            },
            setupMock(),
          ]}
        >
          <SlackSettingsTab />
        </MockedProvider>
      </MemoryRouter>,
    );

    const disconnectButtons = await screen.findAllByRole('button', { name: 'Disconnect workspace' });
    fireEvent.click(disconnectButtons[0]!);
    expect(await screen.findByText('Slack workspace disconnected.')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('Channel ID'), { target: { value: 'C_BUGS' } });
    fireEvent.change(screen.getByLabelText('Channel name'), { target: { value: '#bugs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save channel route' }));
    expect(await screen.findByText('Channel route saved.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Remove route' }));
    expect(await screen.findByText('Channel route removed.')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Unlink account' }));
    expect(await screen.findByText('Slack account unlinked.')).toBeTruthy();
  });
});
