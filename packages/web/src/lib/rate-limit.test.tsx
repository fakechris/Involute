import { ServerError } from '@apollo/client/errors';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RateLimitNotice } from '../components/RateLimitNotice';
import { resetLocaleForTests, setLocale } from '../i18n';
import { changeErrorMessage } from './load-errors';
import { rateLimitRetryAfterSeconds, reportRateLimited, resetRateLimited, saveFailureMessage } from './rate-limit';

// INV-2406: a save the server refused for too many requests said only "We
// could not save the issue changes"; it now says so, with the wait.

function tooManyRequests(retryAfter: string | null) {
  const headers = new Headers(retryAfter ? { 'retry-after': retryAfter } : {});
  return new ServerError('Response not successful: Received status code 429', {
    response: new Response('{"error":"Rate limit exceeded. Retry later."}', { status: 429, headers }),
    bodyText: '{"error":"Rate limit exceeded. Retry later."}',
  });
}

afterEach(() => {
  cleanup();
  resetRateLimited();
  vi.useRealTimers();
  resetLocaleForTests();
});

beforeEach(() => {
  resetLocaleForTests();
  setLocale('en');
});

describe('a request refused for too many requests (INV-2406)', () => {
  it('says the save was refused and how long to wait, instead of the page\'s general failure', () => {
    expect(rateLimitRetryAfterSeconds(tooManyRequests('7'))).toBe(7);
    expect(rateLimitRetryAfterSeconds(tooManyRequests(null))).toBe(1);
    expect(rateLimitRetryAfterSeconds(new Error('offline'))).toBeNull();
    const general = 'We could not save the issue changes. Please try again.';
    expect(saveFailureMessage(tooManyRequests('7'), general)).toBe(
      'Not saved: this browser sent too many requests, so the server refuses them for now. Try again in 7 seconds.',
    );
    expect(saveFailureMessage(new Error('offline'), general)).toBe(general);
    expect(changeErrorMessage(tooManyRequests('1'), general)).toMatch(/Try again in a second\.$/);
  });

  it('shows a notice on every page that counts down and goes when the wait ends', () => {
    vi.useFakeTimers();
    render(<RateLimitNotice />);
    expect(screen.queryByRole('status')).toBeNull();
    act(() => reportRateLimited(3));
    expect(screen.getByRole('status')).toHaveTextContent('The server refuses them for 3 more seconds.');
    act(() => vi.advanceTimersByTime(1_000));
    expect(screen.getByRole('status')).toHaveTextContent('for 2 more seconds');
    act(() => vi.advanceTimersByTime(2_100));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says it in Chinese when the app shows Chinese (INV-3524)', () => {
    setLocale('zh-CN');
    const general = 'We could not save the issue changes. Please try again.';
    expect(saveFailureMessage(tooManyRequests('7'), general)).toBe(
      '未保存：此浏览器发送了过多请求，服务端暂时拒绝这些请求。请在 7 秒后重试。',
    );
    expect(changeErrorMessage(tooManyRequests('1'), general)).toBe(
      '未保存：此浏览器发送了过多请求，服务端暂时拒绝这些请求。请在 1 秒后重试。',
    );

    vi.useFakeTimers();
    render(<RateLimitNotice />);
    act(() => reportRateLimited(3));
    expect(screen.getByRole('status')).toHaveTextContent('此浏览器发送了过多请求。服务端将在 3 秒内继续拒绝这些请求。此时的更改不会被保存。');
  });
});
