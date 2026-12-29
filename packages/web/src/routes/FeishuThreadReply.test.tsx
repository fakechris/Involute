import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { FeishuThreadReply } from './FeishuThreadReply';
import { FEISHU_REPLY_OPTIONS, FEISHU_THREAD_REPLY_MUTATION } from './feishu-queries';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

it('requires an explicit destination and confirmation for the separate reply', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  const options = {
    request: { query: FEISHU_REPLY_OPTIONS, variables: { issueId: 'work' } },
    result: { data: { feishuReplyOptions: { threads: [{ id: 'thread', label: 'Team · group · topic', version: 'v1' }], receipts: [] } } },
  };
  const result = vi.fn(() => ({ data: { feishuThreadReply: {
    success: true, message: null,
    receipt: { id: 'request', threadId: 'thread', status: 'sent', messageId: 'out', updatedAt: '2026-01-01' },
  } } }));
  render(<MockedProvider mocks={[options, options, {
    request: { query: FEISHU_THREAD_REPLY_MUTATION, variables: (vars: Record<string, unknown>) => {
      expect(vars.input).toMatchObject({ issueId: 'work', threadId: 'thread', text: 'Public update', version: 'v1' });
      return true;
    } }, result,
  }]}><FeishuThreadReply issueId="work" /></MockedProvider>);
  fireEvent.click(screen.getByText('Reply to a Feishu group'));
  fireEvent.change(await screen.findByLabelText('External reply'), { target: { value: 'Public update' } });
  const send = screen.getByText('Send reply to group');
  fireEvent.click(send);
  expect(confirm).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText('Group and original thread'), { target: { value: 'thread' } });
  fireEvent.click(send);
  expect(result).not.toHaveBeenCalled();
  fireEvent.click(send);
  expect(await screen.findByText('Reply delivered')).toBeTruthy();
  expect(result).toHaveBeenCalledOnce();
});
