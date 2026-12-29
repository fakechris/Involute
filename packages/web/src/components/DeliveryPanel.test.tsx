import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DeliveryChangeQueue, DeliveryPanel } from './DeliveryPanel';

let response: Record<string, unknown>;
let loadError: Error | undefined;
vi.mock('@apollo/client/react', () => ({
  useQuery: () => ({ data: response, error: loadError, refetch: vi.fn(), fetchMore: vi.fn(), loading: false }),
  useMutation: () => [vi.fn(), { loading: false }],
}));
afterEach(() => {
  cleanup();
  loadError = undefined;
});
const work = { id: 'root', identifier: 'INV-1', title: 'Package', revision: 1, acceptance: 'One criterion', repository: 'test/repo' };
function context(grant: unknown) {
  response = { deliveryContext: { work, grant, viewerCanWrite: true, authorizationValid: false, authorizationMessage: 'Pending', units: [] } };
}
describe('delivery approval boundaries', () => {
  it('leaves sign-in guidance to the page but reports other queue failures', () => {
    loadError = new Error('Not authenticated');
    const view = render(<DeliveryChangeQueue />);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    loadError = new Error('Network unavailable');
    view.rerender(<DeliveryChangeQueue />);
    expect(screen.getByRole('alert')).toHaveTextContent('Delivery changes could not be loaded');
  });

  it('keeps a malformed policy from crashing the work page', () => {
    context({ revision: 1, policyJson: '{' });
    render(<MemoryRouter><DeliveryPanel workId="root" /></MemoryRouter>);
    expect(screen.getByRole('alert').textContent).toContain('policy could not be read');
  });
  it('keeps one malformed change from crashing the candidate queue', () => {
    response = { deliveryChanges: { nodes: [{ id: 'change', work, viewerCanDecide: true, reason: 'Clarify', changesJson: '{', beforeJson: '{}' }], pageInfo: { hasNextPage: false } } };
    render(<MemoryRouter><DeliveryChangeQueue /></MemoryRouter>);
    expect(screen.getByRole('alert').textContent).toContain('change could not be read');
  });
  it('refuses to submit an incomplete or fractional workflow check', () => {
    context(null);
    render(<MemoryRouter><DeliveryPanel workId="root" /></MemoryRouter>);
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Approve bounded unit' } });
    fireEvent.click(screen.getByLabelText('Propose implementation authority'));
    fireEvent.click(screen.getByRole('button', { name: 'Add implementation' }));
    fireEvent.click(screen.getByRole('button', { name: 'Add CI check' }));
    const submit = screen.getByRole('button', { name: 'Propose delivery change' });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('GitHub workflow ID'), { target: { value: '1.5' } });
    fireEvent.change(screen.getByLabelText('Exact CI job name'), { target: { value: 'tests' } });
    expect(submit).toBeDisabled();
    fireEvent.change(screen.getByLabelText('GitHub workflow ID'), { target: { value: '42' } });
    expect(submit).not.toBeDisabled();
  });
});

it('shows partial evidence by criterion and never carries receipts across invalidation', () => {
  const policy = { environments: ['staging', 'live'], units: ['a', 'b'].map(key => ({
    key, title: key, criteria: [0], paths: [], checks: [], dependsOn: [], actions: ['merge', 'deploy'],
  })) };
  const units = policy.units.map(({ key }, i) => ({
    issue: { id: key, deliveryUnitKey: key, title: key, state: { name: 'Ready' } }, technicalReady: false,
    proof: { responsible: 'Reader', repository: 'test/repo', head: 'head', pr: i + 1, merged: i ? null : 'merge',
      environments: [{ environment: 'staging', measured: 'merge' }, { environment: 'live', measured: i ? null : 'other', mismatch: !i }] },
  }));
  const deliveryContext = { work, grant: { revision: 1, policyJson: JSON.stringify(policy) }, authorizationValid: true, units };
  response = { deliveryContext };
  const view = render(<MemoryRouter><DeliveryPanel workId="root" /></MemoryRouter>);
  expect(screen.getByText(/PR: 1$/)).toBeTruthy();
  expect(screen.getByText(/PR: 2$/)).toBeTruthy();
  expect(screen.getByText('No merge receipt')).toBeTruthy();
  expect(screen.getByText('No deployed version reported')).toBeTruthy();
  expect(screen.getByText(/Reported version differs/)).toBeTruthy();
  response = { deliveryContext: { ...deliveryContext, authorizationValid: false } };
  view.rerender(<MemoryRouter><DeliveryPanel workId="root" /></MemoryRouter>);
  expect(screen.queryByText(/PR: 1$/)).toBeNull();
  expect(screen.getByText(/no longer current/)).toBeTruthy();
});
