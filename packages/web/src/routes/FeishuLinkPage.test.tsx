import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';

import { FeishuLinkPage } from './FeishuLinkPage';
import { FEISHU_LINK_PREVIEW_QUERY, FEISHU_USER_LINK_CONFIRM_MUTATION } from './feishu-queries';

afterEach(cleanup);

describe('FeishuLinkPage', () => {
  it('previews a signed Feishu link token and confirms linking the signed-in person', async () => {
    render(
      <MemoryRouter initialEntries={['/feishu/link?token=signed-feishu-tok']}>
        <MockedProvider
          mocks={[
            {
              request: {
                query: FEISHU_LINK_PREVIEW_QUERY,
                variables: { token: 'signed-feishu-tok' },
              },
              result: {
                data: {
                  feishuLinkPreview: {
                    feishuAppId: 'cli_abc',
                    appName: 'Involute Feishu',
                    feishuOpenId: 'ou_user_99',
                  },
                },
              },
            },
            {
              request: {
                query: FEISHU_USER_LINK_CONFIRM_MUTATION,
                variables: { token: 'signed-feishu-tok' },
              },
              result: {
                data: {
                  feishuUserLinkConfirm: {
                    success: true,
                    message: null,
                    link: {
                      id: 'link-99',
                      appName: 'Involute Feishu',
                      feishuOpenId: 'ou_user_99',
                    },
                  },
                },
              },
            },
          ]}
        >
          <FeishuLinkPage />
        </MockedProvider>
      </MemoryRouter>,
    );

    await screen.findByText(/ou_user_99/);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Feishu link' }));
    await waitFor(() => expect(screen.getByText(/Linked to Involute Feishu/)).toBeTruthy());
  });
});
