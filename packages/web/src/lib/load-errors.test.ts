import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { resetLocaleForTests, setLocale, t } from '../i18n';

import { CombinedGraphQLErrors } from '@apollo/client/errors';
import { IssueUpdateRefused } from './refusal';
import { changeErrorMessage, getBoardBootstrapErrorMessage, loadErrorMessage, readOnlyTeamMessage } from './load-errors';

/**
 * The failures several pages share (INV-3524). The text moved into the
 * message catalogs, so English has to read word for word as it did, and
 * Chinese has to read as Chinese.
 */

function signInWith(refusal?: string): void {
  window.localStorage.clear();
  window.history.replaceState({}, '', refusal ? `/?authError=${refusal}` : '/');
}

describe('the failures several pages share (INV-3524)', () => {
  beforeEach(() => {
    resetLocaleForTests();
    setLocale('en');
    signInWith();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('says in English, word for word, what it said before', () => {
    expect(loadErrorMessage(new Error('not authenticated'))).toBe('Your session ended.');
    expect(loadErrorMessage(new Error('not authenticated'), undefined, 'Delivery changes')).toBe(
      'Delivery changes did not load. Sign in again to see it.',
    );
    expect(readOnlyTeamMessage()).toBe('You can view this work but not change it. Ask a team owner for edit access.');
  });

  it('says in Chinese when the app shows Chinese', () => {
    setLocale('zh-CN');

    expect(loadErrorMessage(new Error('not authenticated'))).toBe('会话已结束。');
    expect(loadErrorMessage(new Error('not authenticated'), undefined, '交付变更')).toBe('交付变更未加载。请重新登录后再看。');
    expect(readOnlyTeamMessage()).toBe('你可以查看这份工作，但不能修改。请向团队负责人申请编辑权限。');
    expect(changeErrorMessage(new Error('offline'), 'We could not save the issue changes. Please try again.')).toBe(
      'We could not save the issue changes. Please try again.',
    );
  });

  it('names the reason the board could not start, in the language of the app', () => {
    // Outside development the board has no token of its own: a visitor without
    // one is asked to sign in, and the sign-in callback says why it refused.
    vi.stubEnv('DEV', false);

    signInWith('not_invited');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).title).toBe('This workspace is invite-only');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).description).toBe(
      'The Google account you used has not been invited. Ask an admin to invite it, or sign in with the account you were invited with.',
    );
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).action?.label).toBe('Sign in with another account');

    signInWith('suspended');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).title).toBe('This account is suspended');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).description).toBe(
      'An admin has suspended this account. Ask them to reactivate it.',
    );

    expect(getBoardBootstrapErrorMessage(new Error('the API is unreachable')).title).toBe('Board unavailable');
    expect(getBoardBootstrapErrorMessage(new Error('the API is unreachable')).description).toBe(
      'We could not load the board right now. Please confirm the API server is running and try again.',
    );

    setLocale('zh-CN');

    signInWith('not_invited');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).title).toBe('此工作区仅限受邀成员加入');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).description).toBe(
      '你使用的 Google 账号尚未被邀请。请让管理员邀请该账号，或改用受邀账号登录。',
    );
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).action?.label).toBe('换个账号登录');

    signInWith('suspended');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).title).toBe('此账号已被停用');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).description).toBe('管理员已停用此账号。请联系管理员恢复。');

    expect(getBoardBootstrapErrorMessage(new Error('the API is unreachable')).title).toBe('看板不可用');
    expect(getBoardBootstrapErrorMessage(new Error('the API is unreachable')).description).toBe('现在无法加载看板。请确认服务端正在运行后重试。');
  });

  it('names a token the API rejected, in the language of the app', () => {
    // A token the server refused: the board says so instead of asking to sign in.
    window.localStorage.setItem('involute.authToken', 'a-token');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).title).toBe('Authentication failed');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).description).toBe(
      'The board sent a runtime auth token, but the API rejected it. Confirm the configured token matches the server and reload.',
    );

    setLocale('zh-CN');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).title).toBe('登录失败');
    expect(getBoardBootstrapErrorMessage(new Error('Not authenticated')).description).toBe(
      '看板发送的运行时认证令牌被服务端拒绝。请确认配置的令牌与服务端一致后重新加载。',
    );
  });

  it('gives the server’s own reason for a refused change, whichever way it was refused', () => {
    const thrown = (code: string, message: string) => new CombinedGraphQLErrors({ data: null, errors: [{ message, extensions: { code } }] });
    const fallback = 'We could not save the change. Please try again.';

    expect(changeErrorMessage(new IssueUpdateRefused('This milestone is finished.'), fallback)).toBe('This milestone is finished.');
    expect(changeErrorMessage(thrown('BAD_USER_INPUT', 'Choose a project first.'), fallback)).toBe('Choose a project first.');
    expect(changeErrorMessage(thrown('NOT_FOUND', 'Issue not found.'), fallback)).toBe('Issue not found.');
    // A permission reads the same everywhere; any other forbidden step says what it is about.
    expect(changeErrorMessage(thrown('FORBIDDEN', 'You do not have edit access to this team.'), fallback)).toBe(readOnlyTeamMessage());
    expect(changeErrorMessage(thrown('FORBIDDEN', 'Only a person can do this.'), fallback)).toBe('Only a person can do this.');
    // A conflict names the protocol field: people are told what happened instead.
    expect(changeErrorMessage(new IssueUpdateRefused('Work revision does not match expected_revision.'), fallback)).toBe(
      'Not saved: someone changed this after you opened it. Check the latest version, then try again.',
    );
    expect(changeErrorMessage(new TypeError('Failed to fetch'), fallback)).toBe(t('common.save.unreachable'));
    expect(changeErrorMessage(new Error('something internal'), fallback)).toBe(fallback);
  });
});
