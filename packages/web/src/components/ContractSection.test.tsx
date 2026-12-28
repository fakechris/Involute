import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ContractSection, type ContractValues } from './ContractSection';

const ONE: ContractValues = { outcome: 'One ships', scope: 'One scope', constraints: '', acceptance: 'One is accepted', verification: '' };
const TWO: ContractValues = { outcome: 'Two ships', scope: 'Two scope', constraints: '', acceptance: 'Two is accepted', verification: '' };

function section(workId: string, values: ContractValues, onSave = vi.fn().mockResolvedValue(undefined), extra: { readOnly?: boolean } = {}) {
  return <ContractSection workId={workId} values={values} committed saving={false} onSave={onSave} {...extra} />;
}

afterEach(cleanup);

describe('ContractSection', () => {
  it('shows and saves the next issue’s own contract, not the one just being edited', async () => {
    const saveOne = vi.fn().mockResolvedValue(undefined);
    const saveTwo = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(section('one', ONE, saveOne));
    fireEvent.click(screen.getByRole('button', { name: 'Edit contract' }));
    fireEvent.change(screen.getByLabelText('Contract Outcome'), { target: { value: 'One ships sooner' } });

    // Prev / Next replaces the issue in the same open drawer.
    rerender(section('two', TWO, saveTwo));
    expect(screen.queryByLabelText('Contract Outcome')).not.toBeInTheDocument();
    expect(screen.getByText('Two ships')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Edit contract' }));
    expect(screen.getByLabelText('Contract Outcome')).toHaveValue('Two ships');
    expect(screen.getByLabelText('Contract Acceptance')).toHaveValue('Two is accepted');
    fireEvent.change(screen.getByLabelText('Contract Scope'), { target: { value: 'Two scope, smaller' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save contract' }));
    await waitFor(() => expect(saveTwo).toHaveBeenCalledWith({ scope: 'Two scope, smaller' }));
    expect(saveOne).not.toHaveBeenCalled();

    // The first issue still has what was typed for it.
    rerender(section('one', ONE, saveOne));
    expect(screen.getByLabelText('Contract Outcome')).toHaveValue('One ships sooner');
  });

  it('keeps the text when the save is refused, and drops it on Cancel', async () => {
    const refused = vi.fn().mockRejectedValue(new Error('no'));
    render(section('one', ONE, refused));
    fireEvent.click(screen.getByRole('button', { name: 'Edit contract' }));
    fireEvent.change(screen.getByLabelText('Contract Outcome'), { target: { value: 'Typed with care' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save contract' }));
    await waitFor(() => expect(refused).toHaveBeenCalled());
    expect(screen.getByLabelText('Contract Outcome')).toHaveValue('Typed with care');

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('One ships')).toBeInTheDocument();
  });

  it('leaves fields nobody touched to whoever changed them, and warns about the one it would replace', async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(section('one', ONE, save));
    fireEvent.click(screen.getByRole('button', { name: 'Edit contract' }));
    fireEvent.change(screen.getByLabelText('Contract Outcome'), { target: { value: 'Mine' } });

    rerender(section('one', { ...ONE, scope: 'Their scope' }, save));
    expect(screen.getByLabelText('Contract Scope')).toHaveValue('Their scope');
    expect(screen.queryByText(/after you started writing/)).not.toBeInTheDocument();

    rerender(section('one', { ...ONE, scope: 'Their scope', outcome: 'Their outcome' }, save));
    expect(screen.getByText(/after you started writing: Outcome/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save contract' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ outcome: 'Mine' }));
  });

  it('is read only for someone who may not change it', () => {
    render(section('one', ONE, undefined, { readOnly: true }));
    expect(screen.getByRole('button', { name: 'Edit contract' })).toBeDisabled();
  });
});
