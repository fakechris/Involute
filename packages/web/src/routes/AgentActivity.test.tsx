import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { ACTIVITY, AgentActivity } from './AgentActivity';

afterEach(cleanup);

it('groups current attempts and links to the exact work and request', async () => {
  const row = { workId: 'a', actor: 'Sam', actorId: '1', title: 'Work', identifier: 'TEST-1', project: { id: 'p', title: 'First', identifier: 'TEST-2', repository: 'test/demo' },
    reason: 'stopping', detail: null, external: true, requestId: null, at: new Date().toISOString(), acknowledgedAt: null };
  const nodes = [row, { ...row, workId: 'b', project: { ...row.project, id: 'q', title: 'Second' }, actor: 'Lee', actorId: '2', requestId: 'c', reason: 'input', external: false }];
  render(<MemoryRouter><MockedProvider mocks={[
    { request: { query: ACTIVITY, variables: { after: null } }, result: { data: { agentActivity: { next: null, nodes } } } },
  ]}><AgentActivity /></MockedProvider></MemoryRouter>);
  expect(await screen.findByText('Stop requested, awaiting confirmation (1)')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'actor' } });
  expect(screen.getByText('Sam (1)')).toBeTruthy();
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'project' } });
  expect(screen.getByText('First (1)')).toBeTruthy();
  expect(screen.getByText('Second (1)')).toBeTruthy();
  expect(screen.getByText('Reply to request')).toHaveAttribute('href', '/work/b#request-c');
  expect(screen.getByText('Stop or recover')).toHaveAttribute('href', '/work/a#execution');
  expect(screen.getByText('Write instructions')).toHaveAttribute('href', '/issue/a#instructions');
  expect(screen.getAllByText('Review claim and hand off')[0]).toHaveAttribute('href', '/work/a#claim');
});
