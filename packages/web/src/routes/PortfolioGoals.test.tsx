import { MockedProvider } from '@apollo/client/testing/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it } from 'vitest';
import { GOALS, PortfolioGoals, SAVE_GOAL_MUTATION } from './PortfolioGoals';

afterEach(cleanup);
const choices = ['Shipping', 'Billing'].map((title, i) => ({ id: String(i), title, identifier: 'TEST-' + (i + 1), repository: null }));
const members = choices.map(project => ({ project, owner: 'Morgan', health: 'unknown', stale: false, note: null, author: null, at: null, startsOn: null, endsOn: null }));
const goal = { id: 'goal', title: 'Launch', revision: 1, owner: 'Sam', members, dependencies: [{
  from: choices[0], to: choices[1], finish: '2026-01-05', start: '2026-01-01', conflict: true, overdue: true,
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
  expect(screen.getByText('TEST-1 Shipping')).toHaveAttribute('href', '/work/0');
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
