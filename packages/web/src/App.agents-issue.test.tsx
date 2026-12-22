import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getGraphqlUrl } from './lib/apollo';
import { AGENT_CLIENTS, mcpAddress } from './routes/agent-connect';
import { boardQueryResult, lifecycleMutationMocks, mockSessionState, renderApp } from './test/app-test-helpers';

const existingAgents = [
  { id: 'agent-iris', name: 'Iris', email: 'agent-iris@agents.involute.local', handle: 'iris', actorKind: 'AGENT', owner: { id: 'user-1', name: 'Admin', handle: null } },
];

const TOKEN = 'inv_agent_test-token';

type ClipboardStub = { writeText: (text: string) => Promise<void> };

/** What the browser offers for copying; `undefined` clipboard is a plain-HTTP page. */
function setClipboard(writeText: ClipboardStub | undefined) {
  Object.defineProperty(navigator, 'clipboard', { value: writeText, configurable: true });
}

function setExecCommand(implementation: (() => boolean) | undefined) {
  Object.defineProperty(document, 'execCommand', { value: implementation, configurable: true, writable: true });
}

async function openAgentsTab() {
  mockSessionState({ authMode: 'session', authenticated: true, googleOAuthConfigured: true, viewer: { id: 'user-1', email: 'admin@example.com', name: 'Admin', globalRole: 'ADMIN' } });
  // Credentials are issued from the team's own settings (INV-850).
  renderApp({ data: boardQueryResult, agentsData: { agents: existingAgents }, loading: false }, ['/teams/INV/settings?section=agents']);
  await screen.findByRole('button', { name: 'Issue credential' });
}

async function openIssueDialog() {
  await openAgentsTab();
  fireEvent.click(screen.getByRole('button', { name: 'Issue credential' }));
  return screen.findByRole('dialog', { name: 'Issue a credential' });
}

/** Fills the name and presses the dialog's own submit button (the page behind it has one with the same name). */
async function issueNamed(dialog: HTMLElement, agentName: string) {
  fireEvent.change(within(dialog).getByLabelText('Agent name'), { target: { value: agentName } });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Issue credential' }));
  return screen.findByRole('dialog', { name: 'Issued credential' });
}

describe('Team settings → Agents issuance (INV-606, INV-3419)', () => {
  afterEach(() => {
    setClipboard(undefined);
    setExecCommand(undefined);
    vi.restoreAllMocks();
  });

  it('keeps the issue button next to the heading, above the credential table, with the form behind it', async () => {
    await openAgentsTab();

    const button = screen.getByRole('button', { name: 'Issue credential' });
    const table = screen.getByRole('table', { name: 'Agent credentials' });
    // The button comes first in the document, so it is in reach before the table however long the table is.
    expect(button.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByLabelText('Agent name')).not.toBeInTheDocument();

    const dialog = await openIssueDialogFrom(button);
    expect(within(dialog).getByRole('heading', { name: 'Issue a credential' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Issue credential' })).toBeDisabled();
  });

  it('derives the handle from the name and sends the profile fields and the answer scope', async () => {
    const dialog = await openIssueDialog();

    fireEvent.change(within(dialog).getByLabelText('Agent name'), { target: { value: 'Codex Review' } });
    expect(within(dialog).getByLabelText('Handle')).toHaveValue('codex-review');
    fireEvent.change(within(dialog).getByLabelText('Runtime'), { target: { value: 'codex' } });
    fireEvent.change(within(dialog).getByLabelText('Description'), { target: { value: 'Reviews PRs' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Issue credential' }));

    await waitFor(() => {
      expect(lifecycleMutationMocks.agentCredentialCreate).toHaveBeenCalledWith({
        variables: {
          input: expect.objectContaining({
            team: 'INV',
            name: 'Codex Review',
            handle: 'codex-review',
            runtime: 'codex',
            description: 'Reviews PRs',
            scopes: expect.arrayContaining(['read', 'answer']),
          }),
        },
      });
    });
    const issued = await screen.findByRole('dialog', { name: 'Issued credential' });
    expect(await within(issued).findByText(TOKEN)).toBeInTheDocument();
    const agentPage = within(issued).getByRole('link', { name: 'Open the page of Codex review' });
    expect(agentPage).toHaveAttribute('href', '/agents/codex-review');
    // A new tab: leaving this page would unmount the dialog and its one-time token.
    expect(agentPage).toHaveAttribute('target', '_blank');
    // The form step is gone: one dialog, now on the token.
    expect(screen.queryByRole('dialog', { name: 'Issue a credential' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('refuses a handle that another actor already owns, and a non-email email', async () => {
    const dialog = await openIssueDialog();

    fireEvent.change(within(dialog).getByLabelText('Agent name'), { target: { value: 'Iris' } });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('@iris already belongs to Iris');
    expect(within(dialog).getByRole('button', { name: 'Issue credential' })).toBeDisabled();

    fireEvent.change(within(dialog).getByLabelText('Handle'), { target: { value: 'iris-2' } });
    expect(within(dialog).queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'primary agent' } });
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('not an email address');
    expect(within(dialog).getByRole('button', { name: 'Issue credential' })).toBeDisabled();
  });

  it('says when an email will add a credential to an existing actor instead of creating one', async () => {
    const dialog = await openIssueDialog();

    fireEvent.change(within(dialog).getByLabelText('Agent name'), { target: { value: 'Iris again' } });
    fireEvent.change(within(dialog).getByLabelText('Email'), { target: { value: 'agent-iris@agents.involute.local' } });
    expect(await within(dialog).findByText(/adds a credential to the existing actor Iris \(@iris\)/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Issue credential' })).not.toBeDisabled();
  });

  it('shows a refusal from the server inside the dialog and stays on the form', async () => {
    lifecycleMutationMocks.agentCredentialCreate.mockResolvedValueOnce({ data: { agentCredentialCreate: { success: false, message: 'That handle is taken.', token: null, credential: null } } });
    const dialog = await openIssueDialog();

    fireEvent.change(within(dialog).getByLabelText('Agent name'), { target: { value: 'Taken' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Issue credential' }));

    expect(await within(dialog).findByRole('alert')).toHaveTextContent('That handle is taken.');
    expect(screen.queryByRole('dialog', { name: 'Issued credential' })).not.toBeInTheDocument();
  });

  it('closes the form on Escape without asking anything', async () => {
    const confirm = vi.spyOn(window, 'confirm');
    const dialog = await openIssueDialog();

    fireEvent.keyDown(dialog, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(confirm).not.toHaveBeenCalled();
  });
});

async function openIssueDialogFrom(button: HTMLElement) {
  fireEvent.click(button);
  return screen.findByRole('dialog', { name: 'Issue a credential' });
}

describe('Team settings → Agents: the one-time token (INV-3419)', () => {
  afterEach(() => {
    setClipboard(undefined);
    setExecCommand(undefined);
    vi.restoreAllMocks();
  });

  it('warns that the token is shown once, and gives the address, the header and the guide', async () => {
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');

    expect(within(issued).getByRole('alert')).toHaveTextContent('Copy this token now');
    expect(within(issued).getByText(/cannot be shown again/)).toBeInTheDocument();
    expect(within(issued).getByText('read')).toBeInTheDocument();
    const address = mcpAddress(getGraphqlUrl(), window.location.origin);
    expect(within(issued).getByText(address)).toBeInTheDocument();
    // No client picked: the two things every client needs.
    expect(within(issued).getByText(`Authorization: Bearer ${TOKEN}`)).toBeInTheDocument();
    expect(within(issued).getByRole('link', { name: 'Agent setup guide' })).toHaveAttribute('href', '/docs/agent-setup.md');
  });

  it('writes the entry of the chosen client with the token and the address filled in', async () => {
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');
    const address = mcpAddress(getGraphqlUrl(), window.location.origin);

    fireEvent.change(within(issued).getByLabelText('Client'), { target: { value: 'claude-code' } });
    const claude = AGENT_CLIENTS.find((recipe) => recipe.id === 'claude-code')!;
    expect(within(issued).getByText('~/.claude.json')).toBeInTheDocument();
    expect(within(issued).getByText('mcpServers.involute')).toBeInTheDocument();
    const [entry, command] = Array.from(issued.querySelectorAll('pre')).map((node) => node.textContent);
    expect(entry).toBe(claude.entry({ token: TOKEN, url: address }));
    expect(JSON.parse(entry!)).toEqual({ type: 'http', url: address, headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(command).toBe(claude.command!({ token: TOKEN, url: address }));

    fireEvent.change(within(issued).getByLabelText('Client'), { target: { value: 'codex' } });
    expect(within(issued).getByText('~/.codex/config.toml')).toBeInTheDocument();
    const codexEntry = issued.querySelector('pre')!.textContent;
    expect(codexEntry).toContain(`url = "${address}"`);
    expect(codexEntry).toContain(`"Authorization" = "Bearer ${TOKEN}"`);
  });

  it('does not let a copy result pass for the next client\'s entry', async () => {
    setClipboard({ writeText: vi.fn().mockResolvedValue(undefined) });
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');

    fireEvent.change(within(issued).getByLabelText('Client'), { target: { value: 'claude-code' } });
    fireEvent.click(within(issued).getByRole('button', { name: 'Copy configuration' }));
    expect(await within(issued).findByText('Copied.')).toBeInTheDocument();

    // Codex's entry is another text, and nothing has copied it.
    fireEvent.change(within(issued).getByLabelText('Client'), { target: { value: 'codex' } });
    expect(within(issued).queryByText('Copied.')).not.toBeInTheDocument();
    fireEvent.click(within(issued).getByRole('button', { name: 'Copy configuration' }));
    expect(await within(issued).findByText('Copied.')).toBeInTheDocument();
  });

  it('stays open while the credential is being issued, so the answer is not lost', async () => {
    const answer = { data: { agentCredentialCreate: { success: true, token: TOKEN, credential: { id: 'cred-slow', name: 'Slow bot', scopes: ['read'], user: { id: 'agent-slow', handle: 'slow-bot' } } } } };
    let finishRequest: (value: typeof answer) => void = () => undefined;
    lifecycleMutationMocks.agentCredentialCreate.mockReturnValueOnce(new Promise<typeof answer>((resolve) => { finishRequest = resolve; }));
    const dialog = await openIssueDialog();
    fireEvent.change(within(dialog).getByLabelText('Agent name'), { target: { value: 'Slow bot' } });
    const callsBefore = lifecycleMutationMocks.agentCredentialCreate.mock.calls.length;
    fireEvent.click(within(dialog).getByRole('button', { name: 'Issue credential' }));
    // The mock keeps the calls of the earlier tests, so count from here.
    await waitFor(() => expect(lifecycleMutationMocks.agentCredentialCreate.mock.calls.length).toBe(callsBefore + 1));
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled();

    // Escape, the backdrop and the header button would each throw the answer away.
    fireEvent.keyDown(dialog, { key: 'Escape' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close without issuing' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog', { name: 'Issue a credential' })).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Agent name')).toHaveValue('Slow bot');

    finishRequest(answer);

    const issued = await screen.findByRole('dialog', { name: 'Issued credential' });
    expect(await within(issued).findByText(TOKEN)).toBeInTheDocument();
  });

  it('copies the token with the Clipboard API and says so', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');

    fireEvent.click(within(issued).getByRole('button', { name: 'Copy token' }));

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(TOKEN));
    expect(await within(issued).findByText('Copied.')).toBeInTheDocument();
    expect(within(issued).queryByText(/Could not copy/)).not.toBeInTheDocument();
  });

  it('still copies on a plain-HTTP page, where the Clipboard API does not exist', async () => {
    setClipboard(undefined);
    const execCommand = vi.fn(() => true);
    setExecCommand(execCommand);
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');

    fireEvent.click(within(issued).getByRole('button', { name: 'Copy token' }));

    await waitFor(() => expect(execCommand).toHaveBeenCalledWith('copy'));
    expect(await within(issued).findByText('Copied.')).toBeInTheDocument();
    expect(document.querySelector('textarea.clipboard-copy')).toBeNull();
  });

  it('says when it could not copy, so the token is copied by hand instead of believed lost', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')) });
    setExecCommand(() => false);
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');

    fireEvent.click(within(issued).getByRole('button', { name: 'Copy token' }));

    expect(await within(issued).findByText('Could not copy. Select the text and copy it.')).toBeInTheDocument();
    expect(within(issued).getByText(TOKEN)).toBeInTheDocument();
  });

  it('copies the address and the client entry too', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    setClipboard({ writeText });
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');
    const address = mcpAddress(getGraphqlUrl(), window.location.origin);

    fireEvent.click(within(issued).getByRole('button', { name: 'Copy address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(address));
    fireEvent.click(within(issued).getByRole('button', { name: 'Copy header' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(`Authorization: Bearer ${TOKEN}`));
  });

  it('asks before the token is hidden by a slip, and forgets it once the dialog is closed', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const dialog = await openIssueDialog();
    const issued = await issueNamed(dialog, 'Review bot');

    // Escape, the backdrop and the header button all mean "hide the token":
    // the backdrop comes first in the document, the header button after it.
    fireEvent.keyDown(issued, { key: 'Escape' });
    const hide = within(issued).getAllByRole('button', { name: 'Hide the token' });
    expect(hide).toHaveLength(2);
    fireEvent.click(hide[0]!);
    fireEvent.click(hide[1]!);
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(within(screen.getByRole('dialog', { name: 'Issued credential' })).getByText(TOKEN)).toBeInTheDocument();

    // The footer button says it was saved: it closes without asking.
    fireEvent.click(within(issued).getByRole('button', { name: 'Close — I saved the token' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(confirm).toHaveBeenCalledTimes(3);
    expect(screen.queryByText(TOKEN)).not.toBeInTheDocument();
    // The issue button is back for the next credential.
    expect(screen.getByRole('button', { name: 'Issue credential' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issue credential' })).toHaveFocus();
  });
});
