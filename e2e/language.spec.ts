import { expect, test } from '@playwright/test';

// INV-3475: the interface reads in English or 简体中文. A browser set to Chinese gets
// Chinese without a choice; Settings → Preferences → Language switches, and the choice is
// kept for the next visit (manual: Settings, "Choose the language").
test.describe('the language of the interface', () => {
  test.use({ locale: 'zh-CN' });

  test('follows a Chinese browser, then keeps the language chosen in Preferences', async ({ page }) => {
    // The session request names the language too. A server that leaves that
    // header out of its preflight answer makes the browser fail the request,
    // which the app reads as a workspace nobody has to sign in to.
    const sessionResponse = page.waitForResponse((response) => new URL(response.url()).pathname === '/auth/session');
    await page.goto('/');
    const session = await sessionResponse;
    expect(session.request().headers()['x-involute-locale']).toBe('zh-CN');
    // 401: this stack signs in with a token, not a session cookie.
    expect([200, 401]).toContain(session.status());

    const sidebar = page.getByRole('complementary', { name: '工作区导航' });
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByRole('link', { name: /^看板/ })).toHaveAttribute('title', '前往看板 · G B');
    await expect(sidebar.getByRole('link', { name: /^评审中/ })).toHaveAttribute('href', '/in-review');
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');

    await page.goto('/settings?tab=preferences');
    await page.getByRole('group', { name: '语言' }).getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('group', { name: 'Language' })).toBeVisible();
    await expect(page.getByText('Customize how Involute feels.')).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Workspace navigation' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // The choice is kept for the next visit, and set before the first paint.
    await page.reload();
    await expect(page.getByText('Customize how Involute feels.')).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('switches from the tweaks panel, and the shortcuts sheet reads in the new language', async ({ page }) => {
    await page.goto('/');
    // A Chinese browser got Chinese first, so the panel is named in Chinese.
    await page.getByRole('button', { name: '界面调整' }).click();
    await page.getByRole('region', { name: '界面调整' }).getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('region', { name: 'Interface tweaks' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await page.getByRole('region', { name: 'Interface tweaks' }).getByRole('button', { name: '简体中文' }).click();
    await expect(page.getByRole('region', { name: '界面调整' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
    // The panel closes with the sidebar button that opened it.
    await page.getByRole('button', { name: '界面调整' }).click();
    await expect(page.getByRole('region', { name: '界面调整' })).toHaveCount(0);

    await page.keyboard.press('?');
    const sheet = page.getByRole('dialog', { name: '键盘快捷键' });
    await expect(sheet.getByText('前往（先按 G，再按一个键）')).toBeVisible();
    await sheet.getByRole('textbox', { name: '搜索键盘快捷键' }).fill('候选');
    await expect(sheet.getByText('前往候选')).toBeVisible();
    await expect(sheet.getByText('前往看板')).toHaveCount(0);
  });

  test('reads the board in Chinese, and reads it in English again after a switch (INV-3479)', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: '全部工单', exact: true })).toBeVisible();
    const board = page.getByRole('region', { name: '看板', exact: true });
    // A state still called by its default English name reads in Chinese; the identifier stays.
    await expect(board.getByRole('region', { name: '就绪列', exact: true })).toBeVisible();
    await expect(board.getByRole('heading', { name: '进行中', exact: true })).toBeVisible();
    await expect(board.getByRole('region', { name: '就绪列', exact: true }).getByRole('heading', { name: '就绪', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '新建工单', exact: true })).toBeVisible();

    await page.getByRole('button', { name: '新建工单', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: '新建工单抽屉' });
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel('工单标题', { exact: true })).toBeVisible();
    await expect(drawer.getByPlaceholder('描述它；粘贴或拖入截图')).toBeVisible();
    // Other specs create projects in this stack, so the picker may be there or the note that asks for one.
    await expect(drawer.getByRole('combobox', { name: '工作类型' }).locator('option:checked')).toHaveText('工单');
    await page.keyboard.press('Escape');
    await expect(drawer).toHaveCount(0);

    // The switch reaches what the page computed before: column titles come from the catalog too.
    await page.getByRole('button', { name: '界面调整' }).click();
    await page.getByRole('region', { name: '界面调整' }).getByRole('button', { name: 'English' }).click();
    await expect(page.getByRole('heading', { name: 'All issues', exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Ready column', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Create issue', exact: true })).toBeVisible();
  });

  test('reads Needs you, Candidates, In Review and Activity in Chinese (INV-3477)', async ({ page }) => {
    // What each page always shows: its name, its views and its standing controls.
    // Other specs fill this stack, so what waits in it is not asserted here.
    await page.goto('/todo');
    await expect(page.getByRole('heading', { name: '需要你', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: '按类别' })).toBeVisible();
    await expect(page.getByRole('tab', { name: '按工作树' })).toBeVisible();

    await page.goto('/candidates');
    await expect(page.getByRole('heading', { name: '候选', exact: true })).toBeVisible();
    await expect(page.getByText('智能体提议的工作先放在这里，直到有人承诺它。')).toBeVisible();
    await expect(page.getByRole('button', { name: '已拒绝', exact: true })).toBeVisible();

    await page.goto('/in-review');
    await expect(page.getByRole('heading', { name: '评审中', exact: true })).toBeVisible();
    await expect(page.getByText('接受或退回完成的工作。只有人才能把工作移到已完成。')).toBeVisible();
    await expect(page.getByLabel('评审中筛选查询')).toBeVisible();
    await expect(page.getByRole('button', { name: '重置为评审中', exact: true })).toBeVisible();

    await page.goto('/inbox');
    await expect(page.getByRole('heading', { name: '动态', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: '全部', exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: '未读', exact: true })).toBeVisible();
    await expect(page.locator('main').getByRole('link', { name: '需要你', exact: true })).toHaveAttribute('href', '/todo');
  });
});
