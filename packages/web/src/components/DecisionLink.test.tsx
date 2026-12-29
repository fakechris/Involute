import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DecisionLink } from './DecisionLink';

let data: unknown;
const refetch = vi.fn().mockResolvedValue(undefined);
const fetchMore = vi.fn();
vi.mock('@apollo/client/react', () => ({ useQuery: () => ({ data, refetch, fetchMore }) }));
afterEach(cleanup);

const view = (version: number) => <MemoryRouter><DecisionLink workId="w1" version={version} /></MemoryRouter>;

describe('the way from a work item to its decision (INV-1092)', () => {
  it('links to the decision that waits on the viewer, and asks again when the work changes', () => {
    data = { attention: { nodes: [{ id: 'OPS:x', kind: 'OPS', work: null }, { id: 'WORK_REVIEW:w1', kind: 'WORK_REVIEW', work: { id: 'w1', identifier: 'INV-7' } }] } };
    const shown = render(view(1));
    expect(screen.getByRole('link', { name: 'Waits for your decision' })).toHaveAttribute('href', '/todo/INV-7');
    expect(refetch).not.toHaveBeenCalled();
    data = { attention: { nodes: [] } };
    shown.rerender(view(2));
    expect(refetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('looks past the first page of a long queue', async () => {
    data = { attention: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'c1' } } };
    fetchMore.mockResolvedValue({ data: { attention: { nodes: [{ id: 'WORK_REVIEW:w1', kind: 'WORK_REVIEW', work: { id: 'w1', identifier: 'INV-7' } }], pageInfo: { hasNextPage: false, endCursor: null } } } });
    render(view(1));
    expect(await screen.findByRole('link', { name: 'Waits for your decision' })).toHaveAttribute('href', '/todo/INV-7');
    expect(fetchMore).toHaveBeenCalledWith(expect.objectContaining({ variables: { after: 'c1' } }));
  });

  it('shows nothing before the answer is there', () => {
    data = undefined;
    render(view(1));
    expect(screen.queryByRole('link')).toBeNull();
  });
});
