import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { FollowMenu, PERSONAL_FOLLOW_MUTATION, PERSONAL_QUERY, PersonalTabs } from './PersonalWork';

afterEach(cleanup);

it('follows privately, refreshes and offers unfollow', async () => {
  const request = { query: PERSONAL_QUERY, variables: { view: 'following', team: null, issueId: 'work', after: null } };
  const item = {
    rowId: 'work', id: 'work', identifier: 'TEST-1', title: 'Task', repository: null, priority: 0, state: { id: 's', name: 'Ready', type: 'UNSTARTED' },
    owner: null, target: null, response: null, respondedAt: null, following: true, revisitAt: null,
  };
  render(<MockedProvider mocks={[
    { request, result: { data: { personalWork: { nodes: [], next: null, dueCount: 0 } } } },
    { request: { query: PERSONAL_FOLLOW_MUTATION, variables: { issueId: 'work', action: 'follow' } },
      result: { data: { personalFollow: { success: true, message: null, following: true, revisitAt: null } } } },
    { request, error: new Error('Refresh failed') },
    { request, result: { data: { personalWork: { nodes: [item], next: null, dueCount: 0 } } } },
  ]}><FollowMenu issueId="work" /></MockedProvider>);
  fireEvent.click(screen.getByText('Follow-up settings'));
  fireEvent.click(await screen.findByText('Follow'));
  fireEvent.click(await screen.findByText('Retry'));
  expect(await screen.findByText('Unfollow')).toBeTruthy();
  expect(screen.getByText('Changes saved')).toBeTruthy();
});

it('opens due items from the reminder count', async () => {
  render(<MemoryRouter><MockedProvider mocks={[
    { request: { query: PERSONAL_QUERY, variables: { view: 'count', team: null } },
      result: { data: { personalWork: { nodes: [], next: null, dueCount: 2 } } } },
  ]}><PersonalTabs team={null} /></MockedProvider></MemoryRouter>);
  fireEvent.click(await screen.findByText('Due for follow-up (2)'));
  expect(screen.getByRole('combobox')).toHaveValue('due');
});

it('retries loading in place and displays a refused save reason', async () => {
  const request = { query: PERSONAL_QUERY, variables: { view: 'following', team: null, issueId: 'work', after: null } };
  render(<MockedProvider mocks={[
    { request, error: new Error('Offline') },
    { request, result: { data: { personalWork: { nodes: [], next: null, dueCount: 0 } } } },
    { request: { query: PERSONAL_FOLLOW_MUTATION, variables: { issueId: 'work', action: 'follow' } },
      result: { data: { personalFollow: { success: false, message: 'Session expired', following: false, revisitAt: null } } } },
  ]}><FollowMenu issueId="work" /></MockedProvider>);
  fireEvent.click(screen.getByText('Follow-up settings'));
  fireEvent.click(await screen.findByText('Retry'));
  fireEvent.click(await screen.findByText('Follow'));
  expect(await screen.findByText(/Session expired/)).toBeTruthy();
});
