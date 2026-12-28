import { expect, test } from '@playwright/test';

// Journeys from docs/manual, walked as written. See docs/acceptance-scenarios.md.
test.describe('manual journeys', () => {
  test('getting started: new project, first issue with C, found on Backlog and in Search', async ({ page }) => {
    const suffix = Date.now().toString(36);
    const projectName = `E2E onboarding ${suffix}`;
    const issueTitle = `First issue ${suffix}`;

    // Step 2: select the team first. Other specs import a second team whose workflow has no Backlog.
    await page.goto('/');
    await page.locator('a[href="/?team=INV"]').first().click();
    await expect(page.getByText('Workflow overview for Involute.')).toBeVisible();

    await page.goto('/projects');
    await page.getByRole('button', { name: 'New project' }).first().click();
    const projectDialog = page.getByRole('dialog', { name: 'New project' });
    await projectDialog.getByPlaceholder('Project name').fill(projectName);
    await projectDialog.getByRole('button', { name: 'Create', exact: true }).click();
    await expect(projectDialog).toBeHidden();
    await expect(page.getByText(projectName, { exact: true }).first()).toBeVisible();

    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'All issues', exact: true })).toBeVisible();
    await expect(page.getByTestId('column-Backlog')).toBeVisible();
    await page.locator('body').press('c');
    const createDrawer = page.getByRole('dialog', { name: 'Create issue drawer' });
    await expect(createDrawer).toBeVisible();
    await createDrawer.getByLabel('Issue title').fill(issueTitle);
    await createDrawer.getByLabel('Issue description').fill('Created by walking the Getting started chapter.');
    const projectSelect = createDrawer.getByLabel('Project', { exact: true });
    await expect(projectSelect.locator('option', { hasText: projectName })).toBeAttached({ timeout: 15_000 });
    await projectSelect.selectOption({ label: projectName });
    await expect(createDrawer.getByLabel('Location').locator('option:checked')).toHaveText('No milestone');
    await createDrawer.locator('form').getByRole('button', { name: 'Create issue', exact: true }).click();

    const issueDrawer = page.getByRole('dialog', { name: 'Issue detail drawer' });
    await expect(issueDrawer.getByLabel('Issue title')).toHaveValue(issueTitle, { timeout: 15_000 });

    await page.goto('/backlog');
    await expect(page.getByText(issueTitle, { exact: true }).first()).toBeVisible({ timeout: 15_000 });

    await page.goto('/search');
    await page.getByLabel('Search all work').fill(issueTitle);
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(page.getByText(issueTitle, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  });

  // Projects need no repository (INV-1918), and work moves between them from the editor (INV-791).
  test('projects without a repository: filter the board, add a sub-issue, move the issue there and back', async ({ page }) => {
    const suffix = Date.now().toString(36);
    const first = `E2E loyalty ${suffix}`;
    const second = `E2E refunds ${suffix}`;
    const title = `Points on refund ${suffix}`;

    await page.goto('/');
    await page.locator('a[href="/?team=INV"]').first().click();
    await expect(page.getByText('Workflow overview for Involute.')).toBeVisible();
    await page.goto('/projects');
    for (const name of [first, second]) {
      await page.getByRole('button', { name: 'New project' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'New project' });
      await dialog.getByPlaceholder('Project name').fill(name);
      await dialog.getByRole('button', { name: 'Create', exact: true }).click();
      await expect(dialog).toBeHidden();
    }

    await page.goto('/');
    await expect(page.getByTestId('column-Backlog')).toBeVisible();
    await page.locator('body').press('c');
    const create = page.getByRole('dialog', { name: 'Create issue drawer' });
    await create.getByLabel('Issue title').fill(title);
    await create.getByLabel('Project', { exact: true }).selectOption({ label: first });
    await create.locator('form').getByRole('button', { name: 'Create issue', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: 'Issue detail drawer' });
    await expect(drawer.getByLabel('Issue title')).toHaveValue(title, { timeout: 15_000 });

    // Twice, so that the second move starts from what the first one saved.
    const project = drawer.getByLabel('Project', { exact: true });
    for (const name of [second, first]) {
      await project.selectOption({ label: name });
      await expect(drawer.getByTestId('issue-panel-project')).toHaveText(name, { timeout: 15_000 });
      await expect(project.locator('option:checked')).toHaveText(name);
    }
    await expect(page.getByRole('alert')).toHaveCount(0);

    await drawer.getByRole('button', { name: /^Add sub-issue/ }).click();
    await create.getByLabel('Issue title').fill(`Rounding ${suffix}`);
    await expect(create.getByLabel('Location').locator('option:checked')).toContainText('Sub-issue of');
    await create.locator('form').getByRole('button', { name: 'Create issue', exact: true }).click();
    await expect(drawer.getByLabel('Issue title')).toHaveValue(`Rounding ${suffix}`, { timeout: 15_000 });

    // The other page: the project's own board, reached from its card.
    await page.goto('/projects');
    await page.getByTitle(`Open ${first} on board`).click();
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(`Rounding ${suffix}`, { exact: true }).first()).toBeVisible();
    await page.goto('/projects');
    await page.getByTitle(`Open ${second} on board`).click();
    await expect(page.getByRole('heading', { name: second, level: 1 })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(title, { exact: true })).toHaveCount(0);
  });
});
