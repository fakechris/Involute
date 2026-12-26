import { fireEvent, screen } from '@testing-library/react';
import { print } from 'graphql';
import { describe, expect, it } from 'vitest';

import { PROJECT_ISSUES_QUERY } from './board/queries';
import { boardQueryResult, getIssue, renderApp } from './test/app-test-helpers';

const project = {
  ...getIssue('issue-1'),
  id: 'proj-1',
  identifier: 'INV-96',
  kind: 'PROJECT' as const,
  title: 'Project progress',
  children: { nodes: [] },
};

describe('project committed-work progress', () => {
  it('requests only committed children from the server', () => {
    expect(print(PROJECT_ISSUES_QUERY)).toContain('children(commitmentStatus: COMMITTED)');
  });

  it('counts and renders the returned children on the overview and detail', async () => {
    const ready = { ...getIssue('issue-1'), title: 'Committed ready child' };
    const done = {
      ...getIssue('issue-2'), title: 'Committed done child',
      state: { ...getIssue('issue-2').state!, name: 'Done', type: 'COMPLETED' as const },
    };
    const data = { ...boardQueryResult, issues: { ...boardQueryResult.issues, nodes: [
      { ...project, children: { nodes: [ready, done] } },
    ] } };
    renderApp({ data, loading: false }, ['/projects']);
    expect(await screen.findByText('50% complete')).toBeInTheDocument();
    expect(screen.getByText('1/2 direct items')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Project progress'));
    expect(await screen.findByText('Direct items · 2')).toBeInTheDocument();
    expect(screen.getByText('Committed ready child')).toBeInTheDocument();
    expect(screen.getByText('Committed done child')).toBeInTheDocument();
    expect(screen.getByText('50% complete')).toBeInTheDocument();
    expect(screen.getByText('1/2 direct items')).toBeInTheDocument();
  });

  it('shows an empty detail without progress when no committed children are returned', async () => {
    const data = { ...boardQueryResult, issues: { ...boardQueryResult.issues, nodes: [project] } };
    renderApp({ data, loading: false }, ['/projects']);
    fireEvent.click(await screen.findByText('Project progress'));
    expect(await screen.findByText('Direct items · 0')).toBeInTheDocument();
    expect(screen.getByText(/No committed work sits directly/)).toBeInTheDocument();
    expect(screen.queryByText(/% complete/)).not.toBeInTheDocument();
  });

  it('shows the query error instead of project progress', async () => {
    renderApp({ error: new Error('Project query failed'), loading: false }, ['/projects']);
    expect(await screen.findByRole('heading', { name: 'Could not load projects' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Retry' })).toBeVisible();
    expect(screen.queryByText(/% complete/)).not.toBeInTheDocument();
  });
});

it('includes canceled direct work in the denominator and legend', async () => {
  const canceled = { ...getIssue('issue-2'), state: { ...getIssue('issue-2').state!, type: 'CANCELED' as const, name: 'Canceled' } };
  const data = { ...boardQueryResult, issues: { ...boardQueryResult.issues, nodes: [
    { ...project, children: { nodes: [canceled] } },
  ] } };
  renderApp({ data, loading: false }, ['/projects']);
  expect(await screen.findByText('1 Canceled')).toBeVisible();
  expect(screen.getByText('0/1 direct items')).toBeVisible();
});
