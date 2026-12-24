import type { OperationData, OperationName, PlacementNode, ProjectNode, Team } from '../api/operations';
import { AnnotationModel } from '../lib/annotations';
import { assembleCapture } from '../lib/capture';
import { normalizeOrigin } from '../lib/connect';
import { buildBugReportInput, defaultSteps, validateForm, type BugForm, type Location, type Severity } from '../lib/form';
import { ask, type CaptureResult, type CaptureStartedMessage, type PickerMessage, type ReportFiledMessage } from '../lib/messages';
import { loadSitePicks, saveSitePick, type ConnectionStatus } from '../lib/settings';
import type { PageInfo, PickedElement, RecorderSnapshot } from '../lib/types';
import { ScreenshotEditor } from './editor';

/**
 * The side panel (INV-1147): screenshot editor, element picker and the bug
 * form. It is opened for one tab (`?tab=<id>`, set by the background when the
 * toolbar button or shortcut opens it); "Open larger" opens the same page in a
 * tab with the same draft. Every request to Involute goes through the
 * background, which holds the token.
 */
const TRIAGE = '__triage';
const params = new URLSearchParams(location.search);
const tabId = Number(params.get('tab'));
const wide = params.get('wide') === '1';
const draftKey = `draft:${tabId}`;

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  connection: $<HTMLSpanElement>('connection'),
  notice: $<HTMLParagraphElement>('notice'),
  canvas: $<HTMLCanvasElement>('canvas'),
  shotStatus: $<HTMLParagraphElement>('shot-status'),
  undo: $<HTMLButtonElement>('undo'),
  redo: $<HTMLButtonElement>('redo'),
  colors: $<HTMLDivElement>('colors'),
  pick: $<HTMLButtonElement>('pick'),
  retake: $<HTMLButtonElement>('retake'),
  larger: $<HTMLButtonElement>('larger'),
  picked: $<HTMLParagraphElement>('picked'),
  form: $<HTMLFormElement>('form'),
  title: $<HTMLInputElement>('title'),
  similar: $<HTMLUListElement>('similar'),
  steps: $<HTMLTextAreaElement>('steps'),
  description: $<HTMLTextAreaElement>('description'),
  priority: $<HTMLSelectElement>('priority'),
  severity: $<HTMLSelectElement>('severity'),
  team: $<HTMLSelectElement>('team'),
  project: $<HTMLSelectElement>('project'),
  location: $<HTMLSelectElement>('location'),
  formError: $<HTMLParagraphElement>('form-error'),
  submit: $<HTMLButtonElement>('submit'),
  result: $<HTMLParagraphElement>('result'),
};

const state: {
  connection: ConnectionStatus | null;
  page: PageInfo | null;
  recorder: RecorderSnapshot | null;
  screenshot: string | null;
  element: PickedElement | null;
  stepsTouched: boolean;
  teams: Team[];
  projects: ProjectNode[];
  placements: PlacementNode[];
} = { connection: null, page: null, recorder: null, screenshot: null, element: null, stepsTouched: false, teams: [], projects: [], placements: [] };

/** The report on screen was filed: the next capture starts a new one. */
let reported = false;
let submission: Promise<void> = Promise.resolve();

/** The reported tab's address, for when there is no capture to take it from. */
let tabUrl: string | null = null;

/** The form as kept in the draft. */
interface DraftForm {
  title: string;
  steps: string;
  description: string;
  stepsTouched: boolean;
  priority: string;
  severity: string;
  team: string;
  project: string;
  location: string;
}

const editor = new ScreenshotEditor(ui.canvas, () => {
  refreshHistoryButtons();
  void saveDraft();
});

function gql<Name extends OperationName>(name: Name, variables: Record<string, unknown> = {}): Promise<OperationData[Name]> {
  return ask<OperationData[Name]>({ type: 'graphql', name, variables });
}

function show(element: HTMLElement, text: string | null): void {
  element.hidden = !text;
  element.textContent = text ?? '';
}

function option(value: string, label: string): HTMLOptionElement {
  const element = document.createElement('option');
  element.value = value;
  element.textContent = label;
  return element;
}

function refreshHistoryButtons(): void {
  ui.undo.disabled = !editor.model.canUndo;
  ui.redo.disabled = !editor.model.canRedo;
}

// ---- Draft: survives reopening the panel and "Open larger" ------------------

async function saveDraft(): Promise<void> {
  if (reported) return; // filed: do not bring its draft back
  try {
    await chrome.storage.session.set({
      [draftKey]: {
        screenshot: state.screenshot,
        page: state.page,
        recorder: state.recorder,
        element: state.element,
        annotations: editor.model.toJSON(),
        form: {
          title: ui.title.value,
          steps: ui.steps.value,
          description: ui.description.value,
          stepsTouched: state.stepsTouched,
          priority: ui.priority.value,
          severity: ui.severity.value,
          team: ui.team.value,
          project: ui.project.value,
          location: ui.location.value,
        } satisfies DraftForm,
      },
    });
  } catch {
    // A very large screenshot may not fit session storage; the panel itself keeps working.
  }
}

/** Restores the draft and returns its form (the placement needs the lists loaded), or null without one. */
async function loadDraft(): Promise<Partial<DraftForm> | null> {
  const stored = ((await chrome.storage.session.get(draftKey).catch(() => ({}))) as Record<string, unknown>)[draftKey] as
    | { screenshot: string | null; page: PageInfo | null; recorder: RecorderSnapshot | null; element: PickedElement | null; annotations: unknown; form?: Partial<DraftForm> }
    | undefined;
  if (!stored?.screenshot || !stored.page) return null;
  state.recorder = stored.recorder;
  state.element = stored.element;
  ui.title.value = stored.form?.title ?? '';
  ui.steps.value = stored.form?.steps ?? '';
  ui.description.value = stored.form?.description ?? '';
  state.stepsTouched = Boolean(stored.form?.stepsTouched);
  ui.priority.value = stored.form?.priority ?? '';
  ui.severity.value = stored.form?.severity ?? '';
  await showScreenshot(stored.screenshot, stored.page, () => {
    editor.setModel(AnnotationModel.fromJSON(stored.annotations as { history?: unknown; index?: unknown }));
  });
  refreshHistoryButtons();
  describePicked();
  return stored.form ?? {};
}

// ---- Screenshot -------------------------------------------------------------

async function showScreenshot(screenshot: string, page: PageInfo, commit?: () => void): Promise<void> {
  await editor.load(screenshot, page.viewport.dpr, () => {
    state.screenshot = screenshot;
    state.page = page;
    commit?.();
  });
  show(ui.shotStatus, null);
}

async function applyCapture(result: CaptureResult, commit?: () => void): Promise<void> {
  await showScreenshot(result.screenshot, result.page, () => {
    commit?.();
    state.recorder = result.recorder;
  });
  if (!state.stepsTouched) ui.steps.value = defaultSteps(result.page.url, state.element);
  await saveDraft();
}

async function retake(): Promise<void> {
  show(ui.shotStatus, 'Taking the screenshot…');
  show(ui.notice, null);
  try {
    await applyCapture(await ask<CaptureResult>({ type: 'capture.take', tabId }));
  } catch (error) {
    show(ui.shotStatus, editor.hasImage ? null : 'No screenshot.');
    show(ui.notice, (error as Error).message);
  }
}

/** The report was filed: clear it, so the next capture starts a new one. */
function startNewReport(): void {
  reported = false;
  state.element = null;
  state.recorder = null;
  state.stepsTouched = false;
  ui.form.reset();
  ui.similar.hidden = true;
  editor.setModel(new AnnotationModel());
  refreshHistoryButtons();
  describePicked();
  show(ui.formError, null);
  show(ui.result, null);
  ui.form.hidden = false;
}

/** Same address, whatever the fragment. */
function samePage(a: string, b: string): boolean {
  return a.split('#')[0] === b.split('#')[0];
}

/** The toolbar button or shortcut was pressed while this panel was open. */
async function collectStartedCapture(): Promise<void> {
  try {
    const started = await ask<CaptureResult | null>({ type: 'capture.get', tabId });
    if (!started) return; // init already took it
    await submission; // one begun while the capture was fetched
    show(ui.notice, null);
    const before = state.page?.url ?? null;
    const fresh = reported;
    await applyCapture(started, () => {
      if (fresh) startNewReport();
      else if (before && !samePage(before, started.page.url)) {
        // The element was picked on the page before this one.
        state.element = null;
        if (editor.model.shapes.some((shape) => shape.kind === 'element')) editor.model.setElementBox(null);
        describePicked();
        refreshHistoryButtons();
      }
    });
    if (fresh) {
      await loadTeams();
      await loadProjects();
    }
    if (fresh || normalizeOrigin(before) !== normalizeOrigin(started.page.url)) await preselectProject(started.page.url);
    await saveDraft();
  } catch (error) {
    show(ui.notice, (error as Error).message);
  }
}

// ---- Element picker ---------------------------------------------------------

function describePicked(): void {
  const element = state.element;
  show(ui.picked, element ? `Element: ${element.selector}${element.text ? ` — “${element.text.slice(0, 80)}”` : ''}` : null);
}

chrome.runtime.onMessage.addListener((message: PickerMessage, sender) => {
  if (sender.tab?.id !== tabId) return;
  if (message.type === 'picker.picked') {
    state.element = message.element;
    describePicked();
    if (!state.stepsTouched) ui.steps.value = defaultSteps(state.page?.url ?? null, state.element);
    // Retake so the box and the screenshot show the same moment, then draw the box.
    void retake().then(() => {
      editor.model.setElementBox(message.element.box);
      editor.draw();
      refreshHistoryButtons();
      void saveDraft();
    });
    ui.pick.disabled = false;
  } else if (message.type === 'picker.cancelled') {
    ui.pick.disabled = false;
    show(ui.notice, null);
  }
});

async function startPicker(): Promise<void> {
  try {
    ui.pick.disabled = true;
    await ask({ type: 'picker.start', tabId });
    show(ui.notice, 'Click the element on the page. Esc cancels.');
  } catch (error) {
    ui.pick.disabled = false;
    show(ui.notice, (error as Error).message);
  }
}

// ---- Where the bug goes -----------------------------------------------------

/** The person's last choice on this site wins; without a usable one, the project whose web origins include it. */
async function preselectProject(url: string): Promise<void> {
  const origin = normalizeOrigin(url);
  if (!origin || !state.connection?.connected) return;
  try {
    for (const last of await loadSitePicks(url)) {
      if (!state.teams.some((team) => team.id === last.team)) continue;
      ui.team.value = last.team;
      await loadProjects(last.project || null);
      // A project since closed or no longer shared falls through to the next choice.
      if (!last.project || ui.project.value === last.project) return;
    }
    const { projectForOrigin } = await gql('ProjectForOrigin', { origin });
    if (!projectForOrigin) return;
    ui.team.value = projectForOrigin.team.id;
    await loadProjects(projectForOrigin.identifier);
  } catch {
    /* the person chooses by hand */
  }
}

function rememberPick(): void {
  void saveSitePick(state.page?.url ?? tabUrl, { team: ui.team.value, project: ui.project.value }).catch(() => undefined);
}

/** Put a restored draft's team, project and location back; false when it had none. */
async function restorePlacement(form: Partial<DraftForm>): Promise<boolean> {
  if (!form.team || !state.teams.some((team) => team.id === form.team)) return false;
  ui.team.value = form.team;
  await loadProjects(form.project || null);
  if ([...ui.location.options].some((entry) => entry.value === form.location)) ui.location.value = form.location!;
  return true;
}

async function loadTeams(): Promise<void> {
  const { teams } = await gql('Teams');
  state.teams = teams.nodes;
  ui.team.replaceChildren(option('', 'Choose a team…'), ...teams.nodes.map((team) => option(team.id, `${team.name} (${team.key})`)));
  if (teams.nodes.length === 1) ui.team.value = teams.nodes[0]!.id;
}

async function loadProjects(selectIdentifier: string | null = null): Promise<void> {
  const team = state.teams.find((candidate) => candidate.id === ui.team.value);
  state.projects = [];
  if (team) state.projects = (await gql('TeamProjects', { teamKey: team.key })).issues.nodes;
  ui.project.replaceChildren(
    option('', state.projects.length ? 'Choose a project…' : 'No project'),
    ...state.projects.map((project) => option(project.identifier, project.repository ? `${project.title} — ${project.repository}` : project.title)),
  );
  if (selectIdentifier && state.projects.some((project) => project.identifier === selectIdentifier)) ui.project.value = selectIdentifier;
  await loadPlacements();
}

async function loadPlacements(): Promise<void> {
  const project = state.projects.find((candidate) => candidate.identifier === ui.project.value);
  state.placements = [];
  if (project?.repository) {
    const data = await gql('PlacementOptions', { repository: project.repository });
    const open = (node: PlacementNode) => node.state?.type !== 'COMPLETED' && node.state?.type !== 'CANCELED';
    state.placements = [...data.milestones.nodes.filter(open), ...data.epics.nodes.filter(open)];
  }
  const options = [option(TRIAGE, 'Not sure — send to triage')];
  if (project) {
    options.unshift(
      option(project.identifier, 'No milestone'),
      ...state.placements.map((node) => option(node.identifier, `${node.kind === 'EPIC' ? 'Epic · ' : ''}${node.title}`)),
    );
  } else {
    options.unshift(option('', 'Choose a project, or send to triage'));
  }
  ui.location.replaceChildren(...options);
  ui.location.value = project ? project.identifier : '';
}

// ---- Similar bugs while typing ----------------------------------------------

let similarTimer: ReturnType<typeof setTimeout> | undefined;
function scheduleSimilar(): void {
  clearTimeout(similarTimer);
  similarTimer = setTimeout(() => void loadSimilar(), 300);
}

async function loadSimilar(): Promise<void> {
  const title = ui.title.value.trim();
  if (!ui.team.value || title.length < 3) {
    ui.similar.hidden = true;
    return;
  }
  try {
    const { similarBugs } = await gql('SimilarBugs', { teamId: ui.team.value, title });
    const server = state.connection?.server ?? '';
    ui.similar.replaceChildren(
      ...similarBugs.map((bug) => {
        const item = document.createElement('li');
        const link = document.createElement('a');
        link.href = `${server}/issue/${bug.identifier}`;
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.textContent = `${bug.identifier} ${bug.title}`;
        item.append(link, document.createTextNode(bug.state ? ` · ${bug.state.name}` : ''));
        return item;
      }),
    );
    ui.similar.hidden = similarBugs.length === 0;
  } catch {
    ui.similar.hidden = true;
  }
}

// ---- Submit -----------------------------------------------------------------

function readForm(): BugForm {
  const location: Location = ui.location.value === TRIAGE
    ? { kind: 'triage' }
    : ui.location.value
      ? { kind: 'parent', parentId: ui.location.value }
      : { kind: 'none' };
  return {
    teamId: ui.team.value || null,
    title: ui.title.value,
    stepsToReproduce: ui.steps.value,
    description: ui.description.value,
    priority: ui.priority.value ? Number(ui.priority.value) : null,
    severity: (ui.severity.value || null) as Severity | null,
    location,
  };
}

/** This draft was filed, here or in the other view of it. */
function showFiled(identifier: string, title: string): void {
  const link = document.createElement('a');
  link.href = `${state.connection?.server ?? ''}/issue/${identifier}`;
  link.target = '_blank';
  link.rel = 'noreferrer';
  link.textContent = identifier;
  ui.result.replaceChildren(document.createTextNode('Reported '), link, document.createTextNode(`: ${title}`));
  ui.result.hidden = false;
  ui.form.hidden = true;
  reported = true;
}

async function submit(event: SubmitEvent): Promise<void> {
  event.preventDefault();
  show(ui.formError, null);
  show(ui.result, null);
  const form = readForm();
  const errors = validateForm(form);
  const first = Object.values(errors)[0];
  if (first) {
    show(ui.formError, first);
    return;
  }
  ui.submit.disabled = true;
  ui.submit.textContent = 'Reporting…';
  try {
    let screenshotAttachmentId: string | null = null;
    // Read together, before any wait: a new capture may arrive during the upload.
    const png = editor.exportPng();
    const { page, recorder, element } = state;
    if (png) {
      const upload = (await gql('UploadScreenshot', { input: { filename: 'screenshot.png', mimeType: 'image/png', content: png } })).fileUpload;
      if (!upload.success || !upload.attachment) throw new Error(upload.message ?? 'The screenshot could not be uploaded.');
      screenshotAttachmentId = upload.attachment.id;
    }
    const capture = assembleCapture({ page, recorder, element, screenshotAttachmentId });
    const report = (await gql('ReportBug', { input: buildBugReportInput(form, capture) })).bugReport;
    if (!report.success || !report.issue) throw new Error(report.message ?? 'The bug could not be reported.');
    const { identifier, title } = report.issue;
    showFiled(identifier, title);
    const filed: ReportFiledMessage = { type: 'report.filed', tabId, identifier, title };
    void chrome.runtime.sendMessage(filed).catch(() => undefined);
    await chrome.storage.session.remove(draftKey).catch(() => undefined);
  } catch (error) {
    show(ui.formError, (error as Error).message);
  } finally {
    ui.submit.disabled = false;
    ui.submit.textContent = 'Report bug';
  }
}

// ---- Wiring -----------------------------------------------------------------

for (const button of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) {
  button.addEventListener('click', () => {
    editor.tool = button.dataset.tool as typeof editor.tool;
    for (const other of document.querySelectorAll<HTMLButtonElement>('[data-tool]')) other.setAttribute('aria-pressed', String(other === button));
    // Invisible, not gone: the image must not move when the tool changes.
    ui.colors.style.visibility = editor.tool === 'cover' || editor.tool === 'blur' ? 'hidden' : '';
  });
}
for (const button of ui.colors.querySelectorAll<HTMLButtonElement>('[data-color]')) {
  button.style.backgroundColor = button.dataset.color!;
  button.addEventListener('click', () => {
    editor.color = button.dataset.color!;
    for (const other of ui.colors.querySelectorAll('[data-color]')) other.setAttribute('aria-pressed', String(other === button));
  });
}
ui.undo.addEventListener('click', () => editor.undo());
ui.redo.addEventListener('click', () => editor.redo());
document.addEventListener('keydown', (event) => {
  const field = event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement;
  if (field || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'z') return;
  event.preventDefault();
  if (event.shiftKey) editor.redo();
  else editor.undo();
});
ui.pick.addEventListener('click', () => void startPicker());
ui.retake.addEventListener('click', () => void retake());
ui.larger.addEventListener('click', () => {
  void saveDraft().then(() => chrome.tabs.create({ url: chrome.runtime.getURL(`sidepanel.html?tab=${tabId}&wide=1`) }));
});
ui.steps.addEventListener('input', () => {
  state.stepsTouched = true;
});
ui.title.addEventListener('input', scheduleSimilar);
for (const field of [ui.title, ui.steps, ui.description, ui.priority, ui.severity, ui.location]) field.addEventListener('change', () => void saveDraft());
ui.team.addEventListener('change', () => {
  ui.project.value = ''; // the old team's project does not belong to the new one
  rememberPick();
  void loadProjects().then(scheduleSimilar).then(saveDraft);
});
ui.project.addEventListener('change', () => {
  rememberPick();
  void loadPlacements().then(saveDraft);
});
ui.form.addEventListener('submit', (event) => {
  submission = submit(event);
});

async function init(): Promise<void> {
  if (!Number.isInteger(tabId) || tabId <= 0) {
    show(ui.notice, 'Open Involute Capture from the toolbar button on the page you want to report.');
    show(ui.shotStatus, null);
    return;
  }
  if (wide) {
    ui.larger.hidden = true;
    document.body.classList.add('wide');
  }
  state.connection = await ask<ConnectionStatus>({ type: 'connection.get' });
  if (state.connection.connected) {
    ui.connection.textContent = state.connection.person?.name ?? state.connection.person?.email ?? 'Connected';
    await loadTeams().catch((error: Error) => show(ui.notice, error.message));
    await loadProjects().catch(() => undefined);
  } else {
    const link = document.createElement('a');
    link.href = chrome.runtime.getURL('options.html');
    link.target = '_blank';
    link.textContent = 'Connect to Involute';
    ui.connection.replaceChildren(link);
    show(ui.notice, 'Connect the extension to Involute in Options before reporting.');
  }

  // A capture the toolbar button or shortcut just started wins over an old draft:
  // it is what the person asked for. Without one, a draft (reopened panel,
  // "Open larger") comes back as it was; else a screenshot is taken now.
  let started: CaptureResult | null = null;
  let captureError: string | null = null;
  try {
    // "Open larger" continues the draft; a waiting capture belongs to the panel.
    if (!wide) started = await ask<CaptureResult | null>({ type: 'capture.get', tabId });
  } catch (error) {
    captureError = (error as Error).message;
  }
  const restored = started || captureError ? null : await loadDraft();
  if (!restored) await chrome.storage.session.remove(draftKey).catch(() => undefined);

  // The tab's address (readable under activeTab) routes the report even if the screenshot fails.
  tabUrl = started?.page.url ?? state.page?.url ?? (await chrome.tabs.get(tabId).catch(() => null))?.url ?? null;
  if (tabUrl) {
    if (!state.stepsTouched && !ui.steps.value) ui.steps.value = defaultSteps(tabUrl, state.element);
    const placed = restored ? await restorePlacement(restored).catch(() => false) : false;
    if (!placed) await preselectProject(tabUrl);
  }
  if (restored) return;
  try {
    if (started) await applyCapture(started);
    else if (captureError) throw new Error(captureError);
    else await retake();
  } catch (error) {
    show(ui.shotStatus, 'No screenshot.');
    show(ui.notice, (error as Error).message);
  }
}

const ready = init();
chrome.runtime.onMessage.addListener((message: CaptureStartedMessage | ReportFiledMessage) => {
  if (message.type === 'report.filed' && message.tabId === tabId) showFiled(message.identifier, message.title);
  if (wide || message.type !== 'capture.started' || message.tabId !== tabId) return;
  // After init and any submission under way, so neither sees the page change beneath it.
  void ready.catch(() => undefined).then(() => submission).then(collectStartedCapture);
});
