import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { expect, it, vi } from 'vitest';

import { useOpenRecord } from './PhoneRecord';

function setup(entries = ['/more', '/candidates?project=app']) {
  const onClosed = vi.fn();
  const { result } = renderHook(() => ({ record: useOpenRecord(onClosed), at: useLocation(), go: useNavigate() }), {
    wrapper: ({ children }: { children: ReactNode }) => <MemoryRouter initialEntries={entries}>{children}</MemoryRouter>,
  });
  return { result, onClosed, address: () => result.current.at.pathname + result.current.at.search };
}

it('opens over the list and goes back to it (INV-1385)', () => {
  const { result, onClosed, address } = setup();
  act(() => result.current.record.open('a'));
  expect(address()).toBe('/candidates?project=app&open=a');
  expect(onClosed).not.toHaveBeenCalled();
  act(() => result.current.record.close());
  expect(address()).toBe('/candidates?project=app');
  expect(onClosed).toHaveBeenCalledTimes(1);
});

it('closes to the list when the address was opened directly', () => {
  const { result, address } = setup(['/more', '/candidates?open=a']);
  act(() => result.current.record.close());
  expect(address()).toBe('/candidates');
});

it('leaves alone what was opened after the save that has just answered', () => {
  const { result, address } = setup();
  act(() => result.current.record.open('a'));
  const answer = result.current.record.closeIf;
  act(() => result.current.go(-1));
  act(() => answer('a'));
  expect(address()).toBe('/candidates?project=app');
  act(() => result.current.record.open('b'));
  act(() => answer('a'));
  expect(address()).toBe('/candidates?project=app&open=b');
  act(() => answer('b'));
  expect(address()).toBe('/candidates?project=app');
});
