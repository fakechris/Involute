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

const choose = async (page: Page, name: string, option: string) => {
  await page.getByRole('list', { name: 'Properties' }).getByRole('button', { name: new RegExp(`^${name}`) }).tap();
  await page.getByRole('dialog', { name, exact: true }).getByRole('button', { name: option, exact: true }).tap();
};

// INV-1385: an issue created on a phone, started on another page, left half written and finished.
test('creates an issue on a phone, and keeps a half-written one', async ({ page, request }) => {
  const { teams } = await gql<{ teams: { nodes: Array<{ id: string; key: string }> } }>(request, '{ teams { nodes { id key } } }');
  const team = teams.nodes.find((candidate) => candidate.key === 'INV') ?? teams.nodes[0]!;
  const stamp = Date.now().toString(36);
  const project = `Refunds ${stamp}`;
  await gql(request, 'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { id } } }', { input: { teamId: team.id, title: project, kind: 'PROJECT', repository: `e2e/phone-create-${stamp}` } });
  const title = `Refund goes to the first card ${stamp}`;
  const form = page.getByRole('dialog', { name: 'Create issue drawer' });

  await page.goto('/more');
  await page.getByRole('navigation', { name: 'Main pages' }).getByRole('button', { name: 'Create issue' }).tap();
  await expect(form.getByRole('textbox', { name: 'Issue title' })).toBeFocused();
  await form.getByRole('textbox', { name: 'Issue title' }).fill(title);
  await choose(page, 'Priority', 'High');

  // Back leaves it, to the page it was opened from; what was written is there the next time.
  await page.goBack();
  await expect(page.getByRole('main', { name: 'More' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Main pages' }).getByRole('button', { name: 'Create issue' }).tap();
  await expect(form.getByRole('textbox', { name: 'Issue title' })).toHaveValue(title);
  await expect(form.getByRole('button', { name: /^Priority/ })).toContainText('High');

  await form.getByRole('textbox', { name: 'Issue description' }).fill('It shows after a second payment.');
  await page.getByRole('list', { name: 'Properties' }).getByRole('button', { name: /^Project/ }).tap();
  await page.getByRole('dialog', { name: 'Project', exact: true }).getByRole('button', { name: new RegExp(stamp) }).tap();
  await choose(page, 'Status', 'Ready');
  await choose(page, 'Type', 'Feature');
  await form.getByRole('button', { name: 'Create issue', exact: true }).tap();

  const issue = page.getByRole('dialog', { name: 'Issue detail drawer' });
  await expect(issue.getByRole('heading', { name: title })).toBeVisible();
  await expect(form).toBeHidden();
  const identifier = new URL(page.url()).searchParams.get('issue');
  const saved = await gql<{ issue: Record<string, unknown> }>(request, 'query($id: String!) { issue(id: $id) { title description priority repository state { name } labels { nodes { name } } } }', { id: identifier });
  expect(saved.issue).toMatchObject({ title, description: 'It shows after a second payment.', priority: 2, repository: `e2e/phone-create-${stamp}`, state: { name: 'Ready' }, labels: { nodes: [{ name: 'Feature' }] } });

  await page.goBack();
  await expect(page.getByRole('main', { name: 'More' })).toBeVisible();
});
