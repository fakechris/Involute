import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { DingTalkSettingsTab } from './DingTalkSettingsTab';
import {
  DINGTALK_CHAT_ROUTE_REMOVE_MUTATION,
  DINGTALK_CHAT_ROUTE_UPSERT_MUTATION,
  DINGTALK_INSTALLATION_CONNECT_MUTATION,
  DINGTALK_INSTALLATION_DISCONNECT_MUTATION,
  DINGTALK_INSTALLATION_ROTATE_SECRET_MUTATION,
  DINGTALK_SETUP_QUERY,
  DINGTALK_USER_LINK_REMOVE_MUTATION,
} from './dingtalk-queries';

afterEach(cleanup);

const baseSetup = {
  secretKeyConfigured: true,
  canManageApps: true,
  receipts: [{ id: 'receipt', installationId: 'inst-1', phase: 'uncertain', eventId: 'event-123', receivedAt: '2026-12-28T00:00:00.000Z', identifiers: [] }],
  bridgeEventsUrl: 'https://involute.test/api/integrations/dingtalk/bridge/events',
  installations: [
    {
      id: 'inst-1',
      corpId: 'ding-corp-1',
      corpName: 'Test Org',
      botName: '旺财',
      dwsProfile: 'ding-corp-1:1001',
      botOpenDingTalkId: 'open-bot-1',
      mode: 'DWS_BRIDGE',
      allowedChatIds: ['cid-1'],
      status: 'ACTIVE',
      lastHeartbeatAt: '2026-12-28T00:00:00.000Z',
      profileExpiresAt: '2027-01-27T00:00:00.000Z',
      lastError: null,
      createdAt: '2026-12-28T00:00:00.000Z',
      updatedAt: '2026-12-28T00:00:00.000Z',
    },
  ],
  routes: [
    {
      id: 'route-1',
      installationId: 'inst-1',
      corpName: 'Test Org',
      teamId: 'team-1',
      teamKey: 'INV',
      teamName: 'Involute',
      teamIsPrivate: false,
      chatId: 'cid-1',
      chatName: 'Test Group',
      eventTypes: ['bug.reported'],
      allowPrivateSummary: false,
      enabled: true,
    },
  ],
  myLinks: [
    {
      id: 'link-1',
      installationId: 'inst-1',
      corpId: 'ding-corp-1',
      corpName: 'Test Org',
      openDingTalkId: 'open-user-1',
      createdAt: '2026-12-28T00:00:00.000Z',
    },
  ],
  manageableTeams: [{ id: 'team-1', key: 'INV', name: 'Involute', visibility: 'PUBLIC' }],
};

describe('DingTalkSettingsTab', () => {
  it('renders bridge endpoint, connected bridges, routes, links, and executes all mutations', async () => {
    render(
      <MockedProvider
        mocks={[
          { request: { query: DINGTALK_SETUP_QUERY }, result: { data: { dingTalkSetup: baseSetup } } },
          {
            request: {
              query: DINGTALK_INSTALLATION_CONNECT_MUTATION,
              variables: {
                input: {
                  corpId: 'ding-corp-2',
                  corpName: 'Second Org',
                  botName: '旺财',
                  dwsProfile: 'ding-corp-2:2002',
                  allowedChatIds: ['cid-test'],
                },
              },
            },
            result: {
              data: {
                dingTalkInstallationConnect: {
                  success: true,
                  message: null,
                  bridgeSecret: 'inv_dt_secret_once',
                  installation: {
                    id: 'inst-2',
                    corpId: 'ding-corp-2',
                    corpName: 'Second Org',
                    botName: '旺财',
                    dwsProfile: 'ding-corp-2:2002',
                    allowedChatIds: ['cid-test'],
                    status: 'ACTIVE',
                  },
                },
              },
            },
          },
          { request: { query: DINGTALK_SETUP_QUERY }, result: { data: { dingTalkSetup: baseSetup } } },
          {
            request: { query: DINGTALK_INSTALLATION_ROTATE_SECRET_MUTATION, variables: { id: 'inst-1' } },
            result: {
              data: {
                dingTalkInstallationRotateSecret: {
                  success: true,
                  message: null,
                  bridgeSecret: 'inv_dt_rotated_secret',
                  installation: { id: 'inst-1', status: 'ACTIVE' },
                },
              },
            },
          },
          { request: { query: DINGTALK_SETUP_QUERY }, result: { data: { dingTalkSetup: baseSetup } } },
          {
            request: { query: DINGTALK_INSTALLATION_DISCONNECT_MUTATION, variables: { id: 'inst-1' } },
            result: {
              data: {
                dingTalkInstallationDisconnect: {
                  success: true,
                  message: null,
                  installation: { id: 'inst-1', status: 'DISCONNECTED' },
                },
              },
            },
          },
          { request: { query: DINGTALK_SETUP_QUERY }, result: { data: { dingTalkSetup: baseSetup } } },
          {
            request: {
              query: DINGTALK_CHAT_ROUTE_UPSERT_MUTATION,
              variables: {
                input: {
                  installationId: 'inst-1',
                  teamId: 'team-1',
                  chatId: 'cid-2',
                  chatName: 'Alerts',
                  eventTypes: ['bug.reported', 'incident.declared', 'work.review_submitted', 'work.accepted'],
                  allowPrivateSummary: false,
                  enabled: true,
                },
              },
            },
            result: {
              data: {
                dingTalkChatRouteUpsert: {
                  success: true,
                  message: null,
                  route: { id: 'route-2', chatId: 'cid-2', chatName: 'Alerts' },
                },
              },
            },
          },
          { request: { query: DINGTALK_SETUP_QUERY }, result: { data: { dingTalkSetup: baseSetup } } },
          {
            request: { query: DINGTALK_CHAT_ROUTE_REMOVE_MUTATION, variables: { id: 'route-1' } },
            result: { data: { dingTalkChatRouteRemove: { success: true, message: null } } },
          },
          { request: { query: DINGTALK_SETUP_QUERY }, result: { data: { dingTalkSetup: baseSetup } } },
          {
            request: { query: DINGTALK_USER_LINK_REMOVE_MUTATION, variables: { id: 'link-1' } },
            result: { data: { dingTalkUserLinkRemove: { success: true, message: null } } },
          },
          { request: { query: DINGTALK_SETUP_QUERY }, result: { data: { dingTalkSetup: baseSetup } } },
        ]}
      >
        <DingTalkSettingsTab />
      </MockedProvider>,
    );

    await screen.findByDisplayValue('https://involute.test/api/integrations/dingtalk/bridge/events');

    expect(screen.getByText('Check outcome')).toBeTruthy();
    expect(screen.getByText('event-123')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Organization ID'), { target: { value: 'ding-corp-2' } });
    fireEvent.change(screen.getByLabelText('Organization name'), { target: { value: 'Second Org' } });
    fireEvent.change(screen.getByLabelText('Bridge profile'), { target: { value: 'ding-corp-2:2002' } });
    fireEvent.change(screen.getByLabelText('Allowed chat IDs (optional)'), { target: { value: 'cid-test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect DingTalk bridge' }));
    await waitFor(() => expect(screen.getByDisplayValue('inv_dt_secret_once')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Rotate bridge secret' }));
    await waitFor(() => expect(screen.getByDisplayValue('inv_dt_rotated_secret')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect DingTalk bridge' }));
    await waitFor(() => expect(screen.getByText('DingTalk bridge disconnected.')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Chat ID'), { target: { value: 'cid-2' } });
    fireEvent.change(screen.getByLabelText('Chat name'), { target: { value: 'Alerts' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save chat route' }));
    await waitFor(() => expect(screen.getByText('Chat route saved.')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Remove route' }));
    await waitFor(() => expect(screen.getByText('Chat route removed.')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Unlink account' }));
    await waitFor(() => expect(screen.getByText('DingTalk account unlinked.')).toBeTruthy());
  });
});
