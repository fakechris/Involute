import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const graphqlUrl = `http://127.0.0.1:${process.env.E2E_SERVER_PORT ?? '4300'}/graphql`;
const authToken = process.env.E2E_AUTH_TOKEN ?? 'e2e-auth-token';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

async function gql<T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const response = await request.post(graphqlUrl, { data: { query, variables }, headers: { authorization: `Bearer ${authToken}` } });
  const body = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (!response.ok() || body.errors?.length) throw new Error(`GraphQL HTTP ${response.status()}: ${JSON.stringify(body.errors ?? body)}`);
  return body.data as T;
}

interface State { id: string; name: string }

/** A project of its own, so the counts on the page are this test's. */
async function seed(request: APIRequestContext) {
  const { teams } = await gql<{ teams: { nodes: Array<{ id: string; key: string; states: { nodes: State[] } }> } }>(request, '{ teams { nodes { id key states { nodes { id name } } } } }');
  const team = teams.nodes.find((candidate) => candidate.key === 'INV') ?? teams.nodes[0]!;
  const state = (name: string) => team.states.nodes.find((candidate) => candidate.name === name)!.id;
  const create = async (input: Record<string, unknown>) =>
    (await gql<{ issueCreate: { issue: { id: string; identifier: string } } }>(
      request,
      'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { id identifier } } }',
      { input: { teamId: team.id, ...input } },
    )).issueCreate.issue;
  const repository = `e2e/phone-${Date.now().toString(36)}`;
  const project = await create({ title: repository, kind: 'PROJECT', repository });
  const low = await create({ title: 'Reword the receipt', parentId: project.id, stateId: state('Ready'), priority: 4 });
  const urgent = await create({ title: 'Refund goes to the wrong card', parentId: project.id, stateId: state('Ready'), priority: 1 });
  return { repository, low, urgent };
}

const status = (page: Page, name: RegExp) => page.getByRole('group', { name: 'Status' }).getByRole('button', { name });
const titles = (page: Page) => page.getByRole('list', { name: /^(Backlog|Ready|In Progress)$/ }).getByRole('button', { name: /receipt|Refund/ });

// INV-1385: a phone's Work page, from picking a project to undoing a change of status.
test('works through one project on a phone, one status at a time', async ({ page, request }) => {
  const { repository, low, urgent } = await seed(request);
  await page.goto('/');

  await page.getByRole('button', { name: 'All projects' }).tap();
  const projects = page.getByRole('dialog', { name: 'Project' });
  await projects.getByRole('button', { name: new RegExp(repository) }).tap();
  await expect(page.getByRole('heading', { name: repository.split('/')[1]! })).toBeVisible();

  await status(page, /^Ready 2$/).tap();
  await expect(titles(page)).toHaveText([/Refund/, /receipt/]);

  // A filter from the sheet, its number on the chip, and Clear.
  await page.getByRole('button', { name: 'Filter', exact: true }).tap();
  const filter = page.getByRole('dialog', { name: 'Filter' });
  await filter.getByRole('button', { name: 'High' }).tap();
  await filter.getByRole('button', { name: 'Urgent' }).tap();
  await filter.getByRole('button', { name: 'Show 1 issue' }).tap();
  await expect(page.getByRole('button', { name: 'Filter, 2 chosen' })).toBeVisible();
  await expect(titles(page)).toHaveText([/Refund/]);
  await page.getByRole('button', { name: 'Clear', exact: true }).tap();

  // Clear lets go of the project too.
  await expect(page.getByRole('button', { name: 'All projects' })).toBeVisible();
  await page.getByRole('button', { name: 'All projects' }).tap();
  await projects.getByRole('button', { name: new RegExp(repository) }).tap();
  await expect(titles(page)).toHaveText([/Refund/, /receipt/]);

  // The circle changes the status; the server has it, and Undo takes it back.
  const stateOf = async () => (await gql<{ issue: { state: State } }>(request, 'query($id: String!) { issue(id: $id) { state { id name } } }', { id: urgent.id })).issue.state.name;
  await page.getByRole('button', { name: `Change status: Ready, ${urgent.identifier}` }).tap();
  await page.getByRole('dialog', { name: 'Change status' }).getByRole('button', { name: 'In Progress' }).tap();
  await expect(titles(page)).toHaveText([/receipt/]);
  await expect(status(page, /^In Progress 1$/)).toBeVisible();
  await expect.poll(stateOf).toBe('In Progress');
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect(titles(page)).toHaveText([/Refund/, /receipt/]);
  await expect.poll(stateOf).toBe('Ready');

  // Back leaves the issue, not the page.
  await titles(page).nth(1).tap();
  const drawer = page.getByRole('dialog', { name: 'Issue detail drawer' });
  await expect(drawer).toContainText(low.identifier);
  await page.goBack();
  await expect(drawer).toHaveCount(0);
  await expect(status(page, /^Ready 2$/)).toHaveAttribute('aria-pressed', 'true');

  // Another tab and back: the page is as it was left.
  const tabs = page.getByRole('navigation', { name: 'Main pages' });
  await tabs.getByRole('link', { name: 'More' }).tap();
  await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
  await tabs.getByRole('link', { name: 'Work' }).tap();
  await expect(titles(page)).toHaveText([/Refund/, /receipt/]);
});

test('Backlog and My Issues are the Work page on a phone', async ({ page }) => {
  await page.goto('/backlog');
  await expect(status(page, /^Backlog/)).toHaveAttribute('aria-pressed', 'true');

  await page.getByRole('link', { name: 'More' }).tap();
  await page.getByRole('link', { name: 'My Issues' }).tap();
  await expect(page.getByRole('button', { name: 'Assigned to me' })).toHaveAttribute('aria-pressed', 'true');

  // One more person beside me: both stay chosen.
  await page.getByRole('button', { name: 'Filter', exact: true }).tap();
  const filter = page.getByRole('dialog', { name: 'Filter' });
  await filter.getByRole('button', { name: 'Unassigned' }).tap();
  await expect(filter.getByRole('group', { name: 'Assignee' }).getByRole('button', { pressed: true })).toHaveCount(2);
  await filter.getByRole('button', { name: /^Show/ }).tap();
  await expect(page.getByRole('button', { name: 'Filter, 2 chosen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Assigned to me' })).toHaveAttribute('aria-pressed', 'false');

  await page.goBack();
  await expect(page.getByRole('heading', { name: 'More' })).toBeVisible();
});
