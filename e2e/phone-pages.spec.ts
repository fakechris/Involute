import { expect, test, type APIRequestContext, type Locator } from '@playwright/test';

const graphqlUrl = `http://127.0.0.1:${process.env.E2E_SERVER_PORT ?? '4300'}/graphql`;
const authToken = process.env.E2E_AUTH_TOKEN ?? 'e2e-auth-token';

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

async function gql<T>(request: APIRequestContext, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  const response = await request.post(graphqlUrl, { data: { query, variables }, headers: { authorization: `Bearer ${authToken}` } });
  const body = (await response.json()) as { data?: T; errors?: Array<{ message: string }> };
  if (!response.ok() || body.errors?.length) throw new Error(`GraphQL HTTP ${response.status()}: ${JSON.stringify(body.errors ?? body)}`);
  return body.data as T;
}

const CREATE = 'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { id identifier } } }';
type Created = { issueCreate: { issue: { id: string; identifier: string } } };

async function inv(request: APIRequestContext) {
  const { teams } = await gql<{ teams: { nodes: Array<{ id: string; key: string; states: { nodes: Array<{ id: string; type: string }> } }> } }>(request, '{ teams { nodes { id key states { nodes { id type } } } } }');
  return teams.nodes.find((team) => team.key === 'INV') ?? teams.nodes[0]!;
}

// INV-1385: a list on a phone is rows; one opens as a page, and Back returns to the list where it was.
test('reads a project on a phone, and Back returns to the list', async ({ page, request }) => {
  const team = await inv(request);
  const stamp = Date.now().toString(36);
  const project = `Courier ${stamp}`;
  const { issueCreate } = await gql<Created>(request, CREATE, { input: { teamId: team.id, title: project, kind: 'PROJECT', repository: `e2e/phone-pages-${stamp}` } });
  const child = `Print the label ${stamp}`;
  await gql(request, CREATE, { input: { teamId: team.id, title: child, parentId: issueCreate.issue.id, repository: `e2e/phone-pages-${stamp}` } });

  await page.goto('/projects');
  await page.getByRole('button', { name: new RegExp(project) }).tap();
  const record = page.getByRole('dialog', { name: project });
  await expect(record.getByRole('link', { name: child })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('open')).toBe(issueCreate.issue.id);

  await record.getByRole('button', { name: 'Project actions' }).tap();
  await page.getByRole('dialog', { name: 'Project actions' }).getByRole('button', { name: 'Edit' }).tap();
  const form = page.getByRole('dialog', { name: 'Edit project' });
  const box = (await form.locator('.dialog-shell__frame').boundingBox())!;
  expect([box.width, box.height]).toEqual([390, 844]);
  await form.getByRole('button', { name: 'Cancel' }).tap();

  await page.goBack();
  await expect(record).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
});

test('accepts finished work from In Review on a phone', async ({ page, request }) => {
  const team = await inv(request);
  const stamp = Date.now().toString(36);
  const project = await gql<Created>(request, CREATE, { input: { teamId: team.id, title: `Review ${stamp}`, kind: 'PROJECT', repository: `e2e/phone-review-${stamp}` } });
  const title = `Checked twice ${stamp}`;
  const created = await gql<Created>(request, CREATE, { input: { teamId: team.id, title, parentId: project.issueCreate.issue.id, repository: `e2e/phone-review-${stamp}`, stateId: team.states.nodes.find((state) => state.type === 'REVIEW')!.id } });

  await page.goto(`/in-review?project=${encodeURIComponent(`e2e/phone-review-${stamp}`)}`);
  await page.getByRole('button', { name: title }).tap();
  const record = page.getByRole('dialog', { name: `${created.issueCreate.issue.identifier} in review` });
  await record.getByRole('button', { name: 'Accept', exact: true }).tap();
  await expect(record).toBeHidden();
  await expect(page.getByRole('button', { name: title })).toHaveCount(0);
  const saved = await gql<{ issue: { state: { type: string } } }>(request, 'query($id: String!) { issue(id: $id) { state { type } } }', { id: created.issueCreate.issue.id });
  expect(saved.issue.state.type).toBe('COMPLETED');
});

test('has settings as a list to tap through, and filters in a sheet', async ({ page }) => {
  await page.goto('/more');
  await page.getByRole('link', { name: 'Workspace settings' }).tap();
  const list = page.getByRole('navigation', { name: 'Workspace settings sections' });
  await list.getByRole('button', { name: 'Preferences' }).tap();
  await expect(page.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible();
  await expect(list).toBeHidden();
  await page.getByRole('button', { name: 'Back' }).tap();
  await expect(list).toBeVisible();

  await page.goto('/bugs');
  await page.getByRole('button', { name: 'Filter', exact: true }).tap();
  const sheet: Locator = page.getByRole('dialog', { name: 'Filter' });
  await sheet.getByRole('button', { name: 'High', exact: true }).tap();
  await sheet.getByRole('button', { name: 'Show results' }).tap();
  await expect(sheet).toBeHidden();
  expect(new URL(page.url()).searchParams.get('priority')).toBe('2');
  await expect(page.getByRole('button', { name: 'Filter, 1 chosen' })).toBeVisible();
});
