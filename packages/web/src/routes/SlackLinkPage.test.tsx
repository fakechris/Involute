import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { SlackLinkPage } from './SlackLinkPage';
import { SLACK_LINK_PREVIEW_QUERY, SLACK_USER_LINK_CONFIRM_MUTATION } from './slack-queries';

afterEach(cleanup);

describe('SlackLinkPage', () => {
  it('previews a signed Slack link token and confirms linking the signed-in person', async () => {
    render(
      <MemoryRouter initialEntries={['/slack/link?token=signed-tok']}>
        <MockedProvider
          mocks={[
            {
              request: { query: SLACK_LINK_PREVIEW_QUERY, variables: { token: 'signed-tok' } },
              result: {
                data: {
                  slackLinkPreview: {
                    __typename: 'SlackLinkPreview',
                    slackTeamId: 'T_ALPHA',
                    slackTeamName: 'Alpha Workspace',
                    slackUserId: 'U_ALICE',
                  },
                },
              },
            },
            {
              request: { query: SLACK_USER_LINK_CONFIRM_MUTATION, variables: { token: 'signed-tok' } },
              result: {
                data: {
                  slackUserLinkConfirm: {
                    __typename: 'SlackUserLinkPayload',
                    success: true,
                    message: null,
                    link: {
                      __typename: 'SlackUserLinkInfo',
                      id: 'link-1',
                      slackTeamId: 'T_ALPHA',
                      slackTeamName: 'Alpha Workspace',
                      slackUserId: 'U_ALICE',
                    },
                  },
                },
              },
            },
          ]}
        >
          <SlackLinkPage />
        </MockedProvider>
      </MemoryRouter>,
    );

    const button = await screen.findByRole('button', { name: 'Confirm Slack link' });
    fireEvent.click(button);
    expect(await screen.findByText('Linked to Alpha Workspace. You can return to Slack now.')).toBeTruthy();
  });
});
