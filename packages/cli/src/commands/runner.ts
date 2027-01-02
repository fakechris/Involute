/**
 * The local runner (INV-4028): while an agent's session is closed, a decision
 * a person made, an expired claim or a request waits in `agent_inbox` until
 * somebody opens a session again. The runner reads that inbox on a timer and
 * runs the registered wake command with what is waiting on stdin.
 *
 * One registration is one agent session in one project folder. It holds no
 * token: the runner reads the inbox with the CLI's configured credential, and
 * the woken session authenticates the way it always does.
 */
import type { Command } from 'commander';
import { spawn } from 'node:child_process';
import { appendFile, chmod, mkdir, open, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export interface RunnerRegistration {
  version: 1;
  name: string;
  repository: string;
  cwd: string;
  command: string[];
}
export interface RunnerInbox {
  notifications: Array<Record<string, unknown>>;
  requests: Array<Record<string, unknown>>;
  /** True when more rows wait than this read returned: a row missing from it may still be unread. */
  truncated?: boolean;
}
/** What a session keeps across a runner restart. */
export interface SessionState {
  attempts: Record<string, number>;
  failures: number;
  /** The server was told (or may have been told) that this session is failing. */
  toldFailing: boolean;
}
export interface RunnerDeps {
  inbox(repository: string): Promise<RunnerInbox>;
  /** Resolves with the wake command's exit code; rejects when it could not start. */
  wake(registration: RunnerRegistration, stdin: string): Promise<number>;
  log(event: Record<string, unknown>): void;
  /** Called whenever the kept state changes, so a restart neither delivers again nor forgets a failure streak. */
  persist?(): void;
  /** Tells the server whether this session can be woken; the owner sees a failing one in Needs you. */
  report?(registration: RunnerRegistration, report: WakeReport): Promise<void>;
  now?(): number;
}
export interface WakeReport { status: 'failing' | 'ok'; failures: number; reason: string | null }
export type TickResult =
  | { type: 'busy' | 'idle' | 'inbox-failed' }
  | { type: 'woken'; exitCode: number | null; keys: string[] };

/** A notification or request gets this many wake runs before the runner gives up on it. */
export const MAX_WAKE_ATTEMPTS = 2;
/** Failed wake runs in a row before the owner is told (the server's WAKE_FAILURE_THRESHOLD). */
export const WAKE_FAILURE_THRESHOLD = 2;
/** While a streak lasts the report is refreshed, so the server can tell a failing runner from a stopped one. */
export const WAKE_REPORT_REFRESH_MS = 30 * 60_000;

export class RunnerSession {
  attempts: Record<string, number>;
  failures = 0;
  private running = false;
  private readonly reported = new Set<string>();
  private lastReason: string | null = null;
  /**
   * When the server was last told this session is failing; null while it is
   * not. -Infinity means it may have been told (a report whose answer was
   * lost, or one made before a restart): refresh it, and clear it on recovery.
   */
  private toldFailingAt: number | null = null;

  constructor(
    readonly registration: RunnerRegistration,
    private readonly deps: RunnerDeps,
    saved: Partial<SessionState> | Record<string, number> = {},
  ) {
    const state = 'attempts' in saved && typeof saved.attempts === 'object' ? saved as Partial<SessionState> : { attempts: saved as Record<string, number> };
    this.attempts = { ...(state.attempts ?? {}) };
    this.failures = state.failures ?? 0;
    if (state.toldFailing) this.toldFailingAt = Number.NEGATIVE_INFINITY;
  }

  get busy(): boolean { return this.running; }

  get state(): SessionState {
    return { attempts: this.attempts, failures: this.failures, toldFailing: this.toldFailingAt !== null };
  }

  async tick(): Promise<TickResult> {
    if (this.running) return { type: 'busy' };
    this.running = true;
    try {
      const result = await this.deliver();
      await this.reportHealth();
      return result;
    } finally {
      this.running = false;
    }
  }

  /** Forget what was given up on, so everything still waiting gets a new wake run (`runner redeliver`). */
  redeliver(): void {
    this.attempts = {};
    this.reported.clear();
    this.deps.persist?.();
    this.deps.log({ registration: this.registration.name, repository: this.registration.repository, type: 'redeliver' });
  }

  /** Clears the server's failing mark when this registration is removed. */
  async release(): Promise<void> {
    if (this.toldFailingAt === null) return;
    this.failures = 0;
    await this.reportHealth();
  }

  private async reportHealth(): Promise<void> {
    const { deps, registration } = this;
    if (!deps.report) return;
    const now = (deps.now ?? Date.now)();
    const failing = this.failures >= WAKE_FAILURE_THRESHOLD;
    const due = failing ? this.toldFailingAt === null || now - this.toldFailingAt >= WAKE_REPORT_REFRESH_MS : this.toldFailingAt !== null;
    if (!due) return;
    try {
      await deps.report(registration, { status: failing ? 'failing' : 'ok', failures: this.failures, reason: failing ? this.lastReason : null });
      this.toldFailingAt = failing ? now : null;
      deps.persist?.();
    } catch (error) {
      // The answer was lost, so the server may or may not know: the next tick
      // tries again, and a recovery still clears what may have been stored.
      if (failing && this.toldFailingAt === null) { this.toldFailingAt = Number.NEGATIVE_INFINITY; deps.persist?.(); }
      deps.log({ registration: registration.name, repository: registration.repository, type: 'report-failed', error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async deliver(): Promise<TickResult> {
    const { deps, registration } = this;
    const base = { registration: registration.name, repository: registration.repository };
    let inbox: RunnerInbox;
    try {
      inbox = await deps.inbox(registration.repository);
    } catch (error) {
      deps.log({ ...base, type: 'inbox-failed', error: error instanceof Error ? error.message : String(error) });
      return { type: 'inbox-failed' };
    }
    const keyed = [
      ...inbox.notifications.map((item) => ({ key: `notification:${String(item.id)}`, kind: 'notifications' as const, item })),
      ...inbox.requests.map((item) => ({ key: `request:${String(item.id)}`, kind: 'requests' as const, item })),
    ];
    // What is no longer waiting was acknowledged or answered: forget it. A
    // read that did not return everything proves nothing about a missing row.
    const waiting = new Set(keyed.map((entry) => entry.key));
    const before = JSON.stringify(this.attempts);
    if (!inbox.truncated) {
      for (const key of Object.keys(this.attempts)) if (!waiting.has(key)) { delete this.attempts[key]; this.reported.delete(key); }
    }

    const undelivered = keyed.filter((entry) => (this.attempts[entry.key] ?? 0) >= MAX_WAKE_ATTEMPTS && !this.reported.has(entry.key));
    if (undelivered.length > 0) {
      for (const entry of undelivered) this.reported.add(entry.key);
      deps.log({ ...base, type: 'undelivered', keys: undelivered.map((entry) => entry.key), reason: `still unacknowledged after ${MAX_WAKE_ATTEMPTS} wake runs` });
    }
    const eligible = keyed.filter((entry) => (this.attempts[entry.key] ?? 0) < MAX_WAKE_ATTEMPTS);
    if (eligible.length === 0) {
      if (JSON.stringify(this.attempts) !== before) deps.persist?.();
      return { type: 'idle' };
    }
    for (const entry of eligible) this.attempts[entry.key] = (this.attempts[entry.key] ?? 0) + 1;
    deps.persist?.();

    const keys = eligible.map((entry) => entry.key);
    const stdin = JSON.stringify({
      repository: registration.repository,
      notifications: eligible.filter((entry) => entry.kind === 'notifications').map((entry) => entry.item),
      requests: eligible.filter((entry) => entry.kind === 'requests').map((entry) => entry.item),
    });
    deps.log({ ...base, type: 'wake-run-start', keys });
    let exitCode: number | null = null;
    let startError: string | null = null;
    try {
      exitCode = await deps.wake(registration, stdin);
    } catch (error) {
      startError = error instanceof Error ? error.message : String(error);
    }
    if (exitCode === 0) {
      if (this.failures > 0) deps.log({ ...base, type: 'recovered', after: this.failures });
      this.failures = 0;
      deps.persist?.();
      deps.log({ ...base, type: 'exit', exitCode, keys });
    } else {
      this.failures += 1;
      this.lastReason = startError ? `wake command could not start: ${startError}` : `wake command exited ${exitCode}`;
      deps.persist?.();
      deps.log({ ...base, type: 'wake-failed', exitCode, failures: this.failures, keys, ...(startError ? { error: startError } : {}) });
    }
    return { type: 'woken', exitCode, keys };
  }
}

export function getRunnerDir(): string {
  return process.env.INVOLUTE_RUNNER_DIR ?? join(homedir(), '.involute', 'runner');
}

function assertRegistration(value: RunnerRegistration): void {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(value.name)) throw new Error('A registration name is lowercase letters, digits and hyphens, at most 63 characters.');
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.repository)) throw new Error('The repository must be owner/name.');
  if (!isAbsolute(value.cwd)) throw new Error('The folder must be an absolute path.');
  if (!Array.isArray(value.command) || value.command.length === 0 || !value.command.every((word) => typeof word === 'string' && word.length > 0)) {
    throw new Error('Give the wake command after --, for example: -- claude -p --resume <session id>.');
  }
  if (value.command.some((word) => /inv_agent_/i.test(word))) {
    throw new Error('The wake command carries an agent token. A registration holds no token: the woken session uses its own credential.');
  }
}

export async function writeRegistration(dir: string, registration: RunnerRegistration): Promise<string> {
  assertRegistration(registration);
  const folder = join(dir, 'registrations');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, `${registration.name}.json`);
  const temp = `${path}.${process.pid}.tmp`;
  const { version, name, repository, cwd, command } = registration;
  await writeFile(temp, `${JSON.stringify({ version, name, repository, cwd, command }, null, 2)}\n`, { mode: 0o600 });
  await rename(temp, path);
  await chmod(path, 0o600);
  return path;
}

export async function readRegistrations(dir: string, onSkipped?: (file: string, error: string) => void): Promise<RunnerRegistration[]> {
  let files: string[];
  try {
    files = (await readdir(join(dir, 'registrations'))).filter((file) => file.endsWith('.json')).sort();
  } catch {
    return [];
  }
  const registrations: RunnerRegistration[] = [];
  for (const file of files) {
    try {
      const value = JSON.parse(await readFile(join(dir, 'registrations', file), 'utf8')) as RunnerRegistration;
      if (value.version !== 1) throw new Error('Unsupported registration version.');
      assertRegistration(value);
      registrations.push(value);
    } catch (error) {
      // A half-written or damaged file must not stop the other registrations.
      onSkipped?.(file, error instanceof Error ? error.message : String(error));
    }
  }
  return registrations;
}

export async function removeRegistration(dir: string, name: string): Promise<boolean> {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error('A registration name is lowercase letters, digits and hyphens, at most 63 characters.');
  try {
    await rm(join(dir, 'registrations', `${name}.json`));
    return true;
  } catch {
    return false;
  }
}

/** Runs the wake command with no shell; its output goes to `outputPath`, never to the event log. */
export async function spawnWake(registration: RunnerRegistration, stdin: string, outputPath: string): Promise<number> {
  const output = await open(outputPath, 'a', 0o600);
  try {
    return await new Promise<number>((resolve, reject) => {
      const [command, ...args] = registration.command;
      const child = spawn(command!, args, {
        cwd: registration.cwd,
        env: { ...process.env, INVOLUTE_WAKE_RUN: '1' },
        shell: false,
        stdio: ['pipe', output.fd, output.fd],
      });
      child.once('error', reject);
      child.once('close', (code) => resolve(code ?? 1));
      child.stdin?.on('error', () => { /* the command may exit without reading stdin */ });
      child.stdin?.end(stdin);
    });
  } finally {
    await output.close();
  }
}

type StateFile = Record<string, SessionState>;

/** `runner redeliver <name>` leaves a marker the running runner picks up on its next read. */
export async function requestRedeliver(dir: string, name: string): Promise<void> {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(name)) throw new Error('A registration name is lowercase letters, digits and hyphens, at most 63 characters.');
  await mkdir(join(dir, 'redeliver'), { recursive: true, mode: 0o700 });
  await writeFile(join(dir, 'redeliver', name), '', { mode: 0o600 });
}

async function takeRedeliverRequests(dir: string): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(join(dir, 'redeliver'));
  } catch {
    return [];
  }
  for (const name of names) await rm(join(dir, 'redeliver', name), { force: true });
  return names;
}

async function readState(dir: string): Promise<StateFile> {
  try {
    return JSON.parse(await readFile(join(dir, 'state.json'), 'utf8')) as StateFile;
  } catch {
    return {};
  }
}

export interface RunnerOptions {
  dir: string;
  intervalMs: number;
  inbox: RunnerDeps['inbox'];
  report?: RunnerDeps['report'];
  signal: AbortSignal;
  print(line: string): void;
}

/** Ticks every registration until aborted, picking up registrations added or removed meanwhile. */
export async function runRunner(options: RunnerOptions): Promise<void> {
  const { dir, signal } = options;
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const saved = await readState(dir);
  const sessions = new Map<string, RunnerSession>();
  const inFlight = new Set<Promise<unknown>>();
  /** The tick each session is in, so a removed or replaced session finishes before anything follows it. */
  const ticking = new Map<RunnerSession, Promise<unknown>>();
  const track = (work: Promise<unknown>) => { inFlight.add(work); void work.finally(() => inFlight.delete(work)); };
  let writing = Promise.resolve();
  const log = (event: Record<string, unknown>) => {
    const line = JSON.stringify({ at: new Date().toISOString(), ...event });
    options.print(line);
    writing = writing.then(() => appendFile(join(dir, 'events.jsonl'), `${line}\n`, { mode: 0o600 })).catch(() => undefined);
  };
  const persist = () => {
    const state: StateFile = {};
    for (const [name, session] of sessions) state[name] = session.state;
    writing = writing.then(() => writeFile(join(dir, 'state.json'), JSON.stringify(state), { mode: 0o600 })).catch(() => undefined);
  };

  log({ type: 'runner-start', intervalMs: options.intervalMs });
  while (!signal.aborted) {
    const registrations = await readRegistrations(dir, (file, error) => log({ type: 'registration-skipped', file, error }));
    const names = new Set(registrations.map((registration) => registration.name));
    for (const [name, session] of [...sessions]) {
      if (names.has(name)) continue;
      sessions.delete(name);
      log({ type: 'unregister', registration: name });
      // A wake run in progress finishes first; only then is the failing mark cleared, so it cannot come back.
      track((ticking.get(session) ?? Promise.resolve()).then(() => session.release()).catch(() => undefined));
    }
    for (const registration of registrations) {
      const current = sessions.get(registration.name);
      // A changed registration takes effect once the wake run in progress has ended: never two at once.
      if (current?.busy) continue;
      if (!current || JSON.stringify(current.registration) !== JSON.stringify(registration)) {
        const runs = join(dir, 'runs', registration.name);
        sessions.set(registration.name, new RunnerSession(registration, {
          inbox: options.inbox,
          log,
          persist,
          ...(options.report ? { report: options.report } : {}),
          wake: async (target, stdin) => {
            await mkdir(runs, { recursive: true, mode: 0o700 });
            return spawnWake(target, stdin, join(runs, `${new Date().toISOString().replace(/[:.]/g, '-')}.log`));
          },
        }, current?.state ?? saved[registration.name]));
        if (!current) log({ type: 'connect', registration: registration.name, repository: registration.repository });
      }
    }
    for (const name of await takeRedeliverRequests(dir)) sessions.get(name)?.redeliver();
    for (const session of sessions.values()) {
      if (session.busy) continue;
      const run = session.tick().catch((error: unknown) => log({ type: 'tick-failed', registration: session.registration.name, error: error instanceof Error ? error.message : String(error) }));
      ticking.set(session, run);
      void run.finally(() => { if (ticking.get(session) === run) ticking.delete(session); });
      track(run);
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, options.intervalMs);
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
    });
  }
  // Drain: a wake run in progress finishes; what it leaves unacknowledged wakes on the next start.
  await Promise.all(inFlight);
  log({ type: 'runner-stop' });
  await writing;
}

export interface RunnerTransport { call(name: string, args: object): Promise<unknown> }

const INBOX_PAGE = 50;
const INBOX_MAX_PAGES = 5;

/** Reads the whole inbox of one project: requests page by cursor, notifications come 50 at a time. */
export async function readInbox(transport: RunnerTransport, repository: string): Promise<RunnerInbox> {
  type Page = { cursor?: string | null; notifications?: RunnerInbox['notifications']; requests?: RunnerInbox['requests'] };
  const first = await transport.call('agent_inbox', { repository, first: INBOX_PAGE }) as Page;
  const notifications = first.notifications ?? [];
  const requests = [...(first.requests ?? [])];
  let cursor = first.cursor ?? null;
  for (let page = 1; cursor && page < INBOX_MAX_PAGES; page += 1) {
    const next = await transport.call('agent_inbox', { repository, first: INBOX_PAGE, cursor }) as Page;
    requests.push(...(next.requests ?? []));
    cursor = next.cursor ?? null;
  }
  return { notifications, requests, truncated: notifications.length >= INBOX_PAGE || Boolean(cursor) };
}

export function registerRunnerCommand(program: Command, client: () => Promise<RunnerTransport>) {
  const runner = program.command('runner').description('Wake a closed agent session when something waits in its inbox');
  const fail = (error: unknown): never => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  };

  runner.command('register')
    .description('Register a wake command for one agent session in one project folder')
    .requiredOption('--name <name>', 'Name of this registration, such as involute-claude')
    .requiredOption('--repository <owner/name>', 'The project whose inbox wakes it')
    .option('--cwd <folder>', 'Folder the wake command runs in (default: the current folder)')
    .argument('<command...>', 'The wake command, after --')
    .action(async (command: string[], options: { name: string; repository: string; cwd?: string }) => {
      try {
        const file = await writeRegistration(getRunnerDir(), { version: 1, name: options.name, repository: options.repository, cwd: options.cwd ?? process.cwd(), command });
        process.stdout.write(`${JSON.stringify({ registered: options.name, file })}\n`);
      } catch (error) { fail(error); }
    });

  runner.command('unregister').description('Stop waking one registration').argument('<name>')
    .action(async (name: string) => {
      try { process.stdout.write(`${JSON.stringify({ removed: await removeRegistration(getRunnerDir(), name) })}\n`); } catch (error) { fail(error); }
    });

  runner.command('redeliver').description('Give what a registration gave up on a new wake run, once the cause is fixed').argument('<name>')
    .action(async (name: string) => {
      try { await requestRedeliver(getRunnerDir(), name); process.stdout.write(`${JSON.stringify({ redeliver: name })}\n`); } catch (error) { fail(error); }
    });

  runner.command('list').description('List registrations')
    .action(async () => { process.stdout.write(`${JSON.stringify({ dir: getRunnerDir(), registrations: await readRegistrations(getRunnerDir()) }, null, 2)}\n`); });

  runner.command('start')
    .description('Read each registration\'s inbox on a timer and run its wake command for what is waiting')
    .option('--interval <seconds>', 'Seconds between inbox reads', '20')
    .action(async (options: { interval: string }) => {
      try {
        const seconds = Number(options.interval);
        if (!Number.isFinite(seconds) || seconds < 5) throw new Error('--interval is a number of seconds, at least 5.');
        const transport = await client();
        const controller = new AbortController();
        for (const name of ['SIGINT', 'SIGTERM'] as const) process.once(name, () => controller.abort());
        await runRunner({
          dir: getRunnerDir(),
          intervalMs: seconds * 1000,
          signal: controller.signal,
          print: (line) => process.stdout.write(`${line}\n`),
          inbox: (repository) => readInbox(transport, repository),
          report: async (registration, report) => {
            await transport.call('agent_inbox', { repository: registration.repository, first: 1, wake_report: { registration: registration.name, status: report.status, failures: report.failures, ...(report.reason ? { reason: report.reason } : {}) } });
          },
        });
      } catch (error) { fail(error); }
    });
}
