import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { GOALS, PortfolioGoals, SAVE_GOAL_MUTATION } from './PortfolioGoals';

afterEach(cleanup);
const choices = ['Shipping', 'Billing'].map((title, i) => ({ id: String(i), title, identifier: 'TEST-' + (i + 1), repository: null }));
const members = choices.map(project => ({ project, owner: 'Morgan', health: 'unknown', stale: false, note: null, author: null, at: null, startsOn: null, endsOn: null }));
const goal = { id: 'goal', title: 'Launch', revision: 1, owner: 'Sam', members, dependencies: [{
  from: { id: 'parcel', identifier: 'TEST-3', title: 'Parcel' }, to: choices[1], finish: '2026-01-05', start: '2026-01-01', conflict: true, overdue: true,
  finishFromCycle: true, startFromCycle: true, owner: 'Morgan',
}] };
const read = (goals: unknown[]) => ({ request: { query: GOALS }, result: { data: { portfolioGoals: { choices, goals, editableIds: ['0', '1'] } } } });
const write = (input: object) => ({ request: { query: SAVE_GOAL_MUTATION, variables: { input } }, result: { data: { saveGoal: { success: true, message: null } } } });

it('creates a goal and follows its risk to the source work', async () => {
  render(<MemoryRouter><MockedProvider mocks={[
    read([]), write({ title: 'Launch', projectIds: ['0', '1'] }), read([goal]),
  ]}><PortfolioGoals /></MockedProvider></MemoryRouter>);
  fireEvent.click(await screen.findByText('New goal'));
  fireEvent.change(screen.getByLabelText('Goal title'), { target: { value: 'Launch' } });
  for (const checkbox of screen.getAllByRole('checkbox')) fireEvent.click(checkbox);
  fireEvent.click(screen.getByText('Create goal'));
  expect(await screen.findByText('Schedule conflict')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Parcel' })).toHaveAttribute('href', '/work/parcel');
});

it('posts a versioned update from the project card', async () => {
  render(<MemoryRouter><MockedProvider mocks={[
    read([goal]), write({ goalId: 'goal', revision: 1, projectId: '0', note: 'Delayed', health: 'atRisk', startsOn: null, endsOn: null }),
    read([{ ...goal, revision: 2, members: [{ ...members[0], health: 'atRisk', note: 'Delayed' }, members[1]] }]),
  ]}><PortfolioGoals /></MockedProvider></MemoryRouter>);
  fireEvent.click((await screen.findAllByText('Report progress'))[0]!);
  fireEvent.change(screen.getAllByLabelText('Health')[0]!, { target: { value: 'atRisk' } });
  fireEvent.change(screen.getAllByLabelText('Progress and risks')[0]!, { target: { value: 'Delayed' } });
  fireEvent.click(screen.getAllByText('Post update')[0]!);
  expect(await screen.findByText('Delayed')).toBeTruthy();
});

it('requires fresh dates and health after an update expires without changing the revision', async () => {
  const current = { ...members[0], startsOn: '2026-01-01', health: 'onTrack' };
  render(<MemoryRouter><MockedProvider mocks={[
    read([{ ...goal, members: [current] }]),
    read([{ ...goal, members: [{ ...current, stale: true, health: 'unknown' }] }]),
  ]}><PortfolioGoals /></MockedProvider></MemoryRouter>);
  fireEvent.click(await screen.findByText('Report progress'));
  fireEvent.change(screen.getByLabelText('Progress and risks'), { target: { value: 'Draft' } });
  fireEvent.click(screen.getByText('Refresh list'));
  const reload = await screen.findByText(/Reload dates and health/);
  expect(screen.getByRole('button', { name: 'Post update' })).toBeDisabled();
  fireEvent.click(reload);
  expect(screen.getByLabelText('Health')).toHaveValue('unknown');
  expect(screen.getByLabelText('Planned start')).toHaveValue('');
  expect(screen.getByLabelText('Progress and risks')).toHaveValue('Draft');
});

it('hides old goal data on refresh failure and restores the draft on retry', async () => {
  render(<MemoryRouter><MockedProvider mocks={[
    read([goal]), { request: { query: GOALS }, error: new Error('Offline') }, read([goal]),
  ]}><PortfolioGoals /></MockedProvider></MemoryRouter>);
  fireEvent.click((await screen.findAllByText('Report progress'))[0]!);
  fireEvent.change(screen.getAllByLabelText('Progress and risks')[0]!, { target: { value: 'Keep this' } });
  fireEvent.click(screen.getByText('Refresh list'));
  const retry = await screen.findByText('Retry');
  expect(screen.queryByText('Schedule conflict')).toBeNull();
  fireEvent.click(retry);
  fireEvent.click((await screen.findAllByText('Report progress'))[0]!);
  expect(screen.getAllByLabelText('Progress and risks')[0]).toHaveValue('Keep this');
});

it('drops inaccessible selections but keeps the title when choosing a replacement project', async () => {
  const replacement = [choices[0], { id: '2', title: 'Support', identifier: 'TEST-3', repository: null }];
  const refreshed = { request: { query: GOALS }, result: { data: {
    portfolioGoals: { goals: [], choices: replacement, editableIds: ['0', '2'] },
  } } };
  render(<MemoryRouter><MockedProvider mocks={[
    read([]), refreshed, write({ title: 'Launch', projectIds: ['0', '2'] }), refreshed,
  ]}><PortfolioGoals /></MockedProvider></MemoryRouter>);
  fireEvent.click(await screen.findByText('New goal'));
  fireEvent.change(screen.getByLabelText('Goal title'), { target: { value: 'Launch' } });
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
  fireEvent.click(screen.getByText('Refresh list'));
  const next = await screen.findByRole('checkbox', { name: /Support/ });
  expect(screen.getByRole('button', { name: 'Create goal' })).toBeDisabled();
  expect(screen.getByLabelText('Goal title')).toHaveValue('Launch');
  fireEvent.click(next);
  fireEvent.click(screen.getByText('Create goal'));
  expect(await screen.findByDisplayValue('')).toBeTruthy();
});
