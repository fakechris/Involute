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
});
