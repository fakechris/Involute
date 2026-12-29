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

it('drops a selected file when the account is unlinked and reconnected', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const request = { query: FEISHU_REPLY_OPTIONS, variables: { issueId: 'work' } };
  const linked = { request, result: { data: { feishuReplyOptions: {
    threads: [{ id: 'thread', label: 'Team · group · topic', version: 'v1' }], receipts: [],
  } } } };
  const unlinked = { request, result: { data: { feishuReplyOptions: { threads: [], receipts: [] } } } };
  render(<MockedProvider mocks={[linked, unlinked, linked]}><FeishuThreadReply issueId="work" /></MockedProvider>);
  fireEvent.click(screen.getByText('Reply to a Feishu group'));
  fireEvent.change(await screen.findByLabelText('Group and original thread'), { target: { value: 'thread' } });
  fireEvent.change(screen.getByLabelText(/Attach PNG/), { target: { files: [new File(['test'], 'private.png', { type: 'image/png' })] } });
  fireEvent.click(screen.getByText('Send reply to group'));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('private.png'));
  fireEvent.click(screen.getByText('Refresh replies'));
  await screen.findByText('No verified group threads for your linked account.');
  fireEvent.click(screen.getByText('Refresh replies'));
  fireEvent.change(await screen.findByLabelText('Group and original thread'), { target: { value: 'thread' } });
  fireEvent.click(screen.getByText('Send reply to group'));
  expect(confirm).toHaveBeenCalledTimes(1);
  fireEvent.change(screen.getByLabelText('External reply'), { target: { value: 'Text only' } });
  fireEvent.click(screen.getByText('Send reply to group'));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(confirm.mock.calls[1]?.[0]).not.toContain('private.png');
});
