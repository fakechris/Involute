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

interface Saved {
  title: string;
  description: string | null;
  acceptance: string | null;
  priority: number;
  state: { name: string };
  labels: { nodes: Array<{ name: string }> };
  comments: { nodes: Array<{ body: string }> };
}

async function seed(request: APIRequestContext) {
  const { teams } = await gql<{ teams: { nodes: Array<{ id: string; key: string; states: { nodes: Array<{ id: string; name: string }> } }> } }>(request, '{ teams { nodes { id key states { nodes { id name } } } } }');
  const team = teams.nodes.find((candidate) => candidate.key === 'INV') ?? teams.nodes[0]!;
  const ready = team.states.nodes.find((state) => state.name === 'Ready')!.id;
  const create = async (input: Record<string, unknown>) =>
    (await gql<{ issueCreate: { issue: { id: string; identifier: string } } }>(
      request,
      'mutation($input: IssueCreateInput!) { issueCreate(input: $input) { issue { id identifier } } }',
      { input: { teamId: team.id, ...input } },
    )).issueCreate.issue;
  const repository = `e2e/phone-issue-${Date.now().toString(36)}`;
  const project = await create({ title: repository, kind: 'PROJECT', repository });
  const parent = await create({ title: 'Refund goes to the wrong card', description: 'It shows after a second payment.', parentId: project.id, stateId: ready, priority: 2 });
  const child = await create({ title: 'Read every payment on the order', parentId: parent.id, stateId: ready });
  return { repository, parent, child };
}

const property = (page: Page, name: string) => page.getByRole('group', { name: 'Properties' }).getByRole('button', { name: new RegExp(`^${name}:`) });

// INV-1385: one issue on a phone, from the list to a comment and back.
test('reads and changes an issue on a phone, over the list it came from', async ({ page, request }) => {
  const { repository, parent, child } = await seed(request);
  const saved = async () => (await gql<{ issue: Saved }>(
    request,
    'query($id: String!) { issue(id: $id) { title description acceptance priority state { name } labels { nodes { name } } comments(first: 10) { nodes { body } } } }',
    { id: parent.id },
  )).issue;

  await page.goto('/?status=ready');
  await page.getByRole('button', { name: 'All projects' }).tap();
  await page.getByRole('dialog', { name: 'Project' }).getByRole('button', { name: new RegExp(repository) }).tap();
  await page.getByRole('group', { name: 'Status' }).getByRole('button', { name: /^Ready/ }).tap();
  await page.getByRole('link', { name: /Refund goes/ }).tap();
  const issue = page.getByRole('dialog', { name: 'Issue detail drawer' });
  await expect(issue.getByRole('heading', { name: 'Refund goes to the wrong card' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main pages' })).toBeHidden();

  // Two properties, each from a sheet.
  await property(page, 'Priority').tap();
  await page.getByRole('dialog', { name: 'Priority' }).getByRole('button', { name: /Urgent/ }).tap();
  await expect(property(page, 'Priority')).toContainText('Urgent');
  await property(page, 'Type').tap();
  await page.getByRole('dialog', { name: 'Type' }).getByRole('button', { name: 'Bug' }).tap();
  await expect(property(page, 'Type')).toContainText('Bug');
  await expect.poll(async () => [(await saved()).priority, (await saved()).labels.nodes.map((label) => label.name)]).toEqual([1, ['Bug']]);

  // The text and the contract, each in a form of its own.
  await issue.getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('button', { name: 'Edit title and description' }).tap();
  await page.getByLabel('Title', { exact: true }).fill('Refund goes to the first card');
  await page.getByRole('textbox', { name: 'Issue description' }).fill('It shows after **every** second payment.');
  await page.getByRole('button', { name: 'Save', exact: true }).tap();
  await expect(issue.getByRole('heading', { name: 'Refund goes to the first card' })).toBeVisible();
  await issue.getByRole('button', { name: 'Add acceptance' }).tap();
  await page.getByLabel('Contract Acceptance').fill('- The card that paid gets the refund\n- The receipt names it');
  await page.getByRole('button', { name: 'Save contract' }).tap();
  await expect(issue.getByRole('listitem').filter({ hasText: 'The receipt names it' })).toBeVisible();
  await expect.poll(saved).toMatchObject({ title: 'Refund goes to the first card', description: 'It shows after **every** second payment.', acceptance: '- The card that paid gets the refund\n- The receipt names it' });

  // A comment, from the field at the bottom.
  await issue.getByRole('textbox', { name: 'Comment body' }).fill('Seen again today');
  await issue.getByRole('button', { name: 'Comment', exact: true }).tap();
  await expect(issue.getByRole('list', { name: 'Issue comments' }).getByText('Seen again today')).toBeInViewport();
  await expect(issue.getByRole('textbox', { name: 'Comment body' })).toHaveValue('');
  await expect.poll(async () => (await saved()).comments.nodes.map((comment) => comment.body)).toEqual(['Seen again today']);

  // Its sub-issue opens over the same list; Back takes one step at a time.
  await issue.getByRole('button', { name: /Read every payment/ }).tap();
  await expect(issue.getByRole('heading', { name: 'Read every payment on the order' })).toBeVisible();
  await expect(issue.getByRole('button', { name: new RegExp(`Part of ${parent.identifier}`) })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`issue=${child.identifier}`));
  await issue.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(issue.getByRole('heading', { name: 'Refund goes to the first card' })).toBeVisible();

  // The status, taken back with Undo; the list under it follows.
  await property(page, 'Status').tap();
  await page.getByRole('dialog', { name: 'Status' }).getByRole('button', { name: 'In Progress' }).tap();
  await expect(property(page, 'Status')).toContainText('In Progress');
  // Undo is still the last change's until this one is saved.
  await expect(page.locator('.status-undo-toast')).toContainText('In Progress');
  await page.getByRole('button', { name: 'Undo' }).tap();
  await expect(property(page, 'Status')).toContainText('Ready');
  await expect.poll(async () => (await saved()).state.name).toBe('Ready');
  await page.goBack();
  await expect(issue).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Refund goes to the first card/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Main pages' })).toBeVisible();
});

test('is the same page on its own address, and nothing is lost when a form is closed', async ({ page, request }) => {
  const { parent, child } = await seed(request);
  await page.goto(`/issue/${child.identifier}`);
  await expect(page.getByRole('heading', { name: 'Read every payment on the order' })).toBeVisible();
  await page.getByRole('button', { name: new RegExp(`Part of ${parent.identifier}`) }).tap();
  await expect(page).toHaveURL(new RegExp(`/issue/${parent.identifier}$`));

  await page.getByRole('button', { name: 'More', exact: true }).tap();
  await page.getByRole('button', { name: 'Edit title and description' }).tap();
  await page.getByLabel('Title', { exact: true }).fill('Half a title');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).tap();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Refund goes to the wrong card' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue' }).tap();
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Half a title');
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).tap();
  await page.getByRole('button', { name: 'Discard' }).tap();
  await expect(page.getByRole('button', { name: 'Continue' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(page.getByRole('heading', { name: 'Read every payment on the order' })).toBeVisible();
});

test('a save that answers late changes only the issue it is about', async ({ page, request }) => {
  const { parent, child } = await seed(request);
  let answer = () => {};
  const held = new Promise<void>((resolve) => { answer = resolve; });
  await page.route('**/graphql', async (route) => {
    if (/mutation IssueUpdate/.test(route.request().postData() ?? '')) await held;
    await route.fallback();
  });
  await page.goto(`/issue/${parent.identifier}`);
  await property(page, 'Priority').tap();
  await page.getByRole('dialog', { name: 'Priority' }).getByRole('button', { name: /Low/ }).tap();
  await page.getByRole('button', { name: /Read every payment/ }).tap();
  await expect(page.getByRole('heading', { name: 'Read every payment on the order' })).toBeVisible();
  await expect(property(page, 'Priority')).toBeDisabled();
  answer();
  await expect(property(page, 'Priority')).toBeEnabled();
  await expect(property(page, 'Priority')).toContainText('No priority');
  await expect(page.getByRole('heading', { name: child.identifier })).toBeVisible();
  await page.getByRole('button', { name: 'Back', exact: true }).tap();
  await expect(property(page, 'Priority')).toContainText('Low');
});
