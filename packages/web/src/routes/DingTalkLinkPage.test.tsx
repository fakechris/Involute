import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { DingTalkLinkPage } from './DingTalkLinkPage';
import {
  DINGTALK_LINK_PREVIEW_QUERY,
  DINGTALK_USER_LINK_CONFIRM_MUTATION,
} from './dingtalk-queries';

afterEach(cleanup);

describe('DingTalkLinkPage', () => {
  it('previews a signed DingTalk link token and confirms linking the signed-in person', async () => {
    render(
      <MemoryRouter initialEntries={['/dingtalk/link?token=signed-ding-tok']}>
        <MockedProvider
          mocks={[
            {
              request: {
                query: DINGTALK_LINK_PREVIEW_QUERY,
                variables: { token: 'signed-ding-tok' },
              },
              result: {
                data: {
                  dingTalkLinkPreview: {
                    corpId: 'ding-corp-1',
                    corpName: 'Test Org',
                    botName: '旺财',
                    openDingTalkId: 'open_user_99',
                  },
                },
              },
            },
            {
              request: {
                query: DINGTALK_USER_LINK_CONFIRM_MUTATION,
                variables: { token: 'signed-ding-tok' },
              },
              result: {
                data: {
                  dingTalkUserLinkConfirm: {
                    success: true,
                    message: null,
                    link: {
                      id: 'link-99',
                      corpName: 'Test Org',
                      openDingTalkId: 'open_user_99',
                    },
                  },
                },
              },
            },
          ]}
        >
          <DingTalkLinkPage />
        </MockedProvider>
      </MemoryRouter>,
    );

    await screen.findByText(/open_user_99/);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm DingTalk link' }));
    await waitFor(() => expect(screen.getByText(/Linked to Test Org/)).toBeTruthy());
  });
});
