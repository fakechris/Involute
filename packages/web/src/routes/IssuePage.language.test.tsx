import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { boardQueryResult, renderApp } from '../test/app-test-helpers';
import { App } from '../App';
import { LOCALE_STORAGE_KEY, resetLocaleForTests, setLocale } from '../i18n';

// INV-3480: the issue drawer and page read in 简体中文 too. The drawer must
// render again in the new language while it is open.

afterEach(() => {
  window.localStorage.removeItem(LOCALE_STORAGE_KEY);
  resetLocaleForTests();
});

describe('the issue drawer in Chinese', () => {
  it('switches an open drawer to Chinese at once, and back again', async () => {
    renderApp(App, { data: boardQueryResult, loading: false }, ['/']);
    fireEvent.click(await screen.findByRole('button', { name: 'Open INV-1' }));
    const drawer = await screen.findByRole('dialog', { name: 'Issue detail drawer' });
    expect(within(drawer).getByLabelText('Issue title')).toHaveValue('Backlog item');

    act(() => setLocale('zh-CN'));

    const chinese = screen.getByRole('dialog', { name: '工单详情抽屉' });
    expect(within(chinese).getByLabelText('工单标题')).toHaveValue('Backlog item');
    expect(within(chinese).getByRole('button', { name: '关闭工单详情抽屉' })).toBeInTheDocument();
    expect(within(chinese).getByRole('button', { name: '删除工单' })).toBeInTheDocument();
    expect(within(chinese).getByRole('button', { name: '关闭' })).toBeInTheDocument();
    expect(within(chinese).getByText('没有上级工单。')).toBeInTheDocument();
    expect(within(chinese).getByText('没有子工单。')).toBeInTheDocument();
    expect(within(chinese).getByText('描述')).toBeInTheDocument();

    act(() => setLocale('en'));
    expect(screen.getByRole('dialog', { name: 'Issue detail drawer' })).toBeInTheDocument();
  });

  it('reads the issue page in Chinese', async () => {
    setLocale('zh-CN');
    renderApp(App, { data: boardQueryResult, loading: false }, ['/issue/issue-1']);

    expect(await screen.findByRole('heading', { name: '合同' })).toBeInTheDocument();
    expect(screen.getByText('认领')).toBeInTheDocument();
    expect(screen.getByText('属性')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '复制链接' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除' })).toBeInTheDocument();
  });
});
