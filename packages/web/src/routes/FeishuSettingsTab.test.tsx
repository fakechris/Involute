import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { FeishuSettingsTab } from './FeishuSettingsTab';
import {
  FEISHU_CHAT_ROUTE_REMOVE_MUTATION,
  FEISHU_CHAT_ROUTE_UPSERT_MUTATION,
  FEISHU_INSTALLATION_CONNECT_MUTATION,
  FEISHU_INSTALLATION_DISCONNECT_MUTATION,
  FEISHU_SETUP_QUERY,
  FEISHU_USER_LINK_REMOVE_MUTATION,
} from './feishu-queries';

afterEach(cleanup);

const baseSetup = {
  secretKeyConfigured: true,
  canManageApps: true,
  eventsWebhookUrl: 'https://involute.test/api/integrations/feishu/events',
  cardsWebhookUrl: 'https://involute.test/api/integrations/feishu/cards',
  installations: [
    {
      id: 'inst-1',
      appId: 'cli_abc',
      appName: 'Involute Feishu',
      domain: 'feishu.cn',
      botOpenId: 'ou_bot_1',
      status: 'ACTIVE',
      lastError: null,
      createdAt: '2026-12-28T00:00:00.000Z',
      updatedAt: '2026-12-28T00:00:00.000Z',
    },
  ],
  routes: [
    {
      id: 'route-1',
      installationId: 'inst-1',
      appName: 'Involute Feishu',
      teamId: 'team-1',
      teamKey: 'INV',
      teamName: 'Involute',
      teamIsPrivate: false,
      chatId: 'oc_123',
      chatName: 'Eng Alerts',
      eventTypes: ['bug.reported'],
      allowPrivateSummary: false,
      enabled: true,
    },
  ],
  myLinks: [
    {
      id: 'link-1',
      installationId: 'inst-1',
      feishuAppId: 'cli_abc',
      appName: 'Involute Feishu',
      feishuOpenId: 'ou_user_1',
      createdAt: '2026-12-28T00:00:00.000Z',
    },
  ],
  manageableTeams: [
    { id: 'team-1', key: 'INV', name: 'Involute', visibility: 'PUBLIC' },
  ],
};

describe('FeishuSettingsTab', () => {
  it('renders callback endpoints, connected apps, routes, links, and supports mutations', async () => {
    render(
      <MockedProvider
        mocks={[
          { request: { query: FEISHU_SETUP_QUERY }, result: { data: { feishuSetup: baseSetup } } },
          {
            request: {
              query: FEISHU_INSTALLATION_CONNECT_MUTATION,
              variables: {
                input: {
                  appId: 'cli_new',
                  appSecret: 'sec_new',
                  domain: 'feishu.cn',
                  verificationToken: null,
                  encryptKey: null,
                },
              },
            },
            result: {
              data: {
                feishuInstallationConnect: {
                  success: true,
                  message: null,
                  installation: { id: 'inst-2', appId: 'cli_new', appName: 'New App', domain: 'feishu.cn', status: 'ACTIVE' },
                },
              },
            },
          },
          { request: { query: FEISHU_SETUP_QUERY }, result: { data: { feishuSetup: baseSetup } } },
          {
            request: { query: FEISHU_INSTALLATION_DISCONNECT_MUTATION, variables: { id: 'inst-1' } },
            result: { data: { feishuInstallationDisconnect: { success: true, message: null, installation: { id: 'inst-1', status: 'DISCONNECTED' } } } },
          },
          { request: { query: FEISHU_SETUP_QUERY }, result: { data: { feishuSetup: baseSetup } } },
          {
            request: {
              query: FEISHU_CHAT_ROUTE_UPSERT_MUTATION,
              variables: {
                input: {
                  installationId: 'inst-1',
                  teamId: 'team-1',
                  chatId: 'oc_999',
                  chatName: 'oc_999',
                  eventTypes: ['bug.reported', 'incident.declared', 'work.review_submitted', 'work.accepted'],
                  allowPrivateSummary: false,
                  enabled: true,
                },
              },
            },
            result: {
              data: {
                feishuChatRouteUpsert: {
                  success: true,
                  message: null,
                  route: { id: 'route-2', chatId: 'oc_999', chatName: 'oc_999' },
                },
              },
            },
          },
          { request: { query: FEISHU_SETUP_QUERY }, result: { data: { feishuSetup: baseSetup } } },
          {
            request: { query: FEISHU_CHAT_ROUTE_REMOVE_MUTATION, variables: { id: 'route-1' } },
            result: { data: { feishuChatRouteRemove: { success: true, message: null } } },
          },
          { request: { query: FEISHU_SETUP_QUERY }, result: { data: { feishuSetup: baseSetup } } },
          {
            request: { query: FEISHU_USER_LINK_REMOVE_MUTATION, variables: { id: 'link-1' } },
            result: { data: { feishuUserLinkRemove: { success: true, message: null } } },
          },
          { request: { query: FEISHU_SETUP_QUERY }, result: { data: { feishuSetup: baseSetup } } },
        ]}
      >
        <FeishuSettingsTab />
      </MockedProvider>,
    );

    await screen.findByDisplayValue('https://involute.test/api/integrations/feishu/events');
    expect(screen.getByDisplayValue('https://involute.test/api/integrations/feishu/cards')).toBeTruthy();

    fireEvent.change(screen.getByLabelText('App ID'), { target: { value: 'cli_new' } });
    fireEvent.change(screen.getByLabelText('App Secret'), { target: { value: 'sec_new' } });
    fireEvent.click(screen.getByRole('button', { name: 'Connect Feishu app' }));
    await waitFor(() => expect(screen.getByText('Feishu application connected.')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Disconnect Feishu app' }));
    await waitFor(() => expect(screen.getByText('Feishu application disconnected.')).toBeTruthy());

    fireEvent.change(screen.getByLabelText('Chat ID'), { target: { value: 'oc_999' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save chat route' }));
    await waitFor(() => expect(screen.getByText('Chat route saved.')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Remove route' }));
    await waitFor(() => expect(screen.getByText('Chat route removed.')).toBeTruthy());

    fireEvent.click(screen.getByRole('button', { name: 'Unlink account' }));
    await waitFor(() => expect(screen.getByText('Feishu account unlinked.')).toBeTruthy());
    await new Promise((resolve) => setTimeout(resolve, 25));
  });
});
