import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// First: it registers the Apollo mocks the shell renders under.
import { boardQueryResult, mockSessionState, renderApp } from './test/app-test-helpers';
import { App } from './App';
import { SignInPage } from './app/SignInPage';
import { DialogShell } from './components/DialogShell';
import { LOCALE_STORAGE_KEY, resetLocaleForTests } from './i18n';
import type { SessionState } from './lib/session';

// INV-3475: the interface reads in English or 简体中文. Every other test runs
// in English; these follow a person who reads Chinese.

function setBrowserLanguages(...languages: string[]) {
  Object.defineProperty(navigator, 'language', { configurable: true, value: languages[0] });
  Object.defineProperty(navigator, 'languages', { configurable: true, value: languages });
  resetLocaleForTests();
}

function chooseChinese() {
  window.localStorage.setItem(LOCALE_STORAGE_KEY, 'zh-CN');
  resetLocaleForTests();
}

function openPalette() {
  fireEvent.keyDown(window, { key: 'k', metaKey: true });
  return screen.findByRole('dialog', { name: /^(Command palette|命令面板)$/ });
}

beforeEach(() => {
  mockSessionState({ authMode: 'session', authenticated: true, googleOAuthConfigured: true, viewer: { id: 'user-1', email: 'admin@example.com', name: 'Admin', globalRole: 'ADMIN' } });
});

afterEach(() => {
  cleanup();
  setBrowserLanguages('en-US', 'en');
});

describe('the language of the interface', () => {
  it('follows a Chinese browser: the shell reads in Chinese and the page says so', async () => {
    setBrowserLanguages('zh-CN', 'zh', 'en-US');
    renderApp();

    expect(await screen.findByRole('heading', { name: '全部工单' })).toBeInTheDocument();
    expect(document.documentElement.lang).toBe('zh-CN');
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBeNull();
    expect(screen.getByRole('complementary', { name: '工作区导航' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^看板/ })).toHaveAttribute('title', '前往看板 · G B');
    expect(screen.getByRole('link', { name: /^评审中/ })).toHaveAttribute('href', '/in-review');
    expect(screen.queryByRole('link', { name: /^Board/ })).not.toBeInTheDocument();
    // The board follows the shell (INV-3479); a page translated later keeps its English until then.
    expect(screen.getByRole('heading', { name: '全部工单' })).toBeInTheDocument();
  });

  it('says the page is English until the browser or the person says otherwise', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'All issues' });

    expect(document.documentElement.lang).toBe('en');
    expect(screen.getByRole('complementary', { name: 'Workspace navigation' })).toBeInTheDocument();
  });

  it('switches from the tweaks panel; the open panel and the rest of the shell follow at once', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'All issues' });

    fireEvent.click(screen.getByRole('button', { name: 'Tweaks' }));
    const panel = screen.getByRole('region', { name: 'Interface tweaks' });
    fireEvent.click(within(panel).getByRole('button', { name: '简体中文' }));

    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
    expect(document.documentElement.lang).toBe('zh-CN');
    // The panel that made the change reads in the new language too.
    expect(screen.getByRole('region', { name: '界面调整' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: '界面调整' })).getByText('语言')).toBeInTheDocument();
    // A screen reader hears which language is on, the way it does for the other options.
    const language = within(screen.getByRole('region', { name: '界面调整' })).getByRole('group', { name: '语言' });
    expect(within(language).getByRole('button', { name: '简体中文' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(language).getByRole('button', { name: 'English' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '界面调整' })).toBeInTheDocument();
    expect(screen.getByRole('complementary', { name: '工作区导航' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '退出登录' })).toBeInTheDocument();
  });

  it('switches in Settings → Preferences, and keeps the choice for the next visit', async () => {
    renderApp(App, { data: boardQueryResult, loading: false }, ['/settings?tab=preferences']);
    expect(await screen.findByText('Customize how Involute feels.')).toBeInTheDocument();

    fireEvent.click(within(screen.getByRole('group', { name: 'Language' })).getByRole('button', { name: '简体中文' }));

    expect(screen.getByText('调整 Involute 的外观与手感。')).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '语言' })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: '密度' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '个人资料' })).toBeInTheDocument();

    // What was chosen is what the next page load shows.
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('zh-CN');
  });

  it('switches from the command palette, both ways', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'All issues' });

    fireEvent.click(within(await openPalette()).getByRole('button', { name: /Switch language/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('complementary', { name: '工作区导航' })).toBeInTheDocument();

    fireEvent.click(within(await openPalette()).getByRole('button', { name: /切换语言/ }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('complementary', { name: 'Workspace navigation' })).toBeInTheDocument();
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
  });

  it('names recent views in the language shown now, not the one shown when they were visited', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'All issues' });
    fireEvent.click(screen.getAllByRole('link', { name: /^Candidates/ })[0]!);
    expect(await screen.findByRole('heading', { name: 'Candidates' })).toBeInTheDocument();
    // The visit joins the list after the page is drawn.
    expect(await within(await screen.findByRole('navigation', { name: 'Recent views' })).findByText('Candidates')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tweaks' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Interface tweaks' })).getByRole('button', { name: '简体中文' }));

    const recent = screen.getByRole('navigation', { name: '最近的视图' });
    expect(within(recent).getByText('候选')).toBeInTheDocument();
    expect(within(recent).getByText('看板')).toBeInTheDocument();
  });

  it('offers the switch on the sign-in page, before there is an account to remember it', () => {
    const session: SessionState = {
      authMode: 'none',
      authenticated: false,
      authProviders: [{ id: 'google', name: 'Google', label: 'Sign in with Google', startUrl: '/auth/google/start' }],
      googleOAuthConfigured: true,
      onboardingRequired: false,
      selectedProvider: 'google',
      viewer: null,
    };
    render(<SignInPage session={session} authError={null} />);
    expect(screen.getByRole('heading', { name: 'Sign in to continue' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '简体中文' }));

    expect(screen.getByRole('heading', { name: '登录后继续' })).toBeInTheDocument();
    expect(screen.getByText('此工作区为私有。登录后即可返回此页面。')).toBeInTheDocument();
    // What the server sends about the provider is data, and stays as sent.
    expect(screen.getByRole('link', { name: 'Sign in with Google' })).toBeInTheDocument();
  });

  it('reads the shortcuts sheet and searches it in Chinese', async () => {
    chooseChinese();
    renderApp();
    await screen.findByRole('heading', { name: '全部工单' });

    fireEvent.keyDown(window, { key: '?' });
    const dialog = await screen.findByRole('dialog', { name: '键盘快捷键' });
    expect(within(dialog).getByText('前往（先按 G，再按一个键）')).toBeInTheDocument();
    expect(within(dialog).getByText('操作')).toBeInTheDocument();

    const search = within(dialog).getByRole('textbox', { name: '搜索键盘快捷键' });
    fireEvent.change(search, { target: { value: '候选' } });
    expect(within(dialog).getByText('前往候选')).toBeInTheDocument();
    expect(within(dialog).queryByText('前往看板')).not.toBeInTheDocument();

    fireEvent.change(search, { target: { value: '不存在的快捷键' } });
    expect(within(dialog).getByText('没有与“不存在的快捷键”匹配的快捷键')).toBeInTheDocument();
  });

  it('names the Close of every dialog in the language shown, without each page saying so', () => {
    chooseChinese();
    render(
      <DialogShell variant="modal" title="New credential" onClose={() => undefined}>
        body
      </DialogShell>,
    );

    expect(screen.getByRole('button', { name: '关闭' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭New credential' })).toBeInTheDocument();
  });
});
