import { mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  RunnerSession,
  WAKE_REPORT_REFRESH_MS,
  readInbox,
  readRegistrations,
  removeRegistration,
  runRunner,
  spawnWake,
  writeRegistration,
  type RunnerDeps,
  type RunnerInbox,
  type RunnerRegistration,
} from './runner.js';

const registration: RunnerRegistration = {
  version: 1,
  name: 'involute-claude',
  repository: 'owner/repo',
  cwd: '/work/repo',
  command: ['/usr/bin/true'],
};
const decision = (id: string) => ({ id, type: 'work.committed', work_identifier: 'INV-1' });

function harness(pages: RunnerInbox[], exits: Array<number | Error> = []) {
  const stdins: string[] = [];
  const events: Array<Record<string, unknown>> = [];
  const releases: Array<() => void> = [];
  let hold = false;
  const deps: RunnerDeps = {
    inbox: async () => pages.length > 1 ? pages.shift()! : pages[0]!,
    wake: async (_registration, stdin) => {
      stdins.push(stdin);
      if (hold) await new Promise<void>((resolve) => releases.push(resolve));
      const exit = exits.shift() ?? 0;
      if (exit instanceof Error) throw exit;
      return exit;
    },
    log: (event) => events.push(event),
  };
  return { deps, events, stdins, holdWakes: () => { hold = true; }, release: () => releases.shift()?.() };
}

describe('runner session', () => {
  it('runs the wake command with the waiting notification on stdin', async () => {
    const { deps, stdins } = harness([{ notifications: [decision('n1')], requests: [] }]);
    const result = await new RunnerSession(registration, deps).tick();
    expect(result.type).toBe('woken');
    expect(JSON.parse(stdins[0]!)).toEqual({ repository: 'owner/repo', notifications: [decision('n1')], requests: [] });
  });

  it('starts nothing when the inbox is empty', async () => {
    const { deps, stdins } = harness([{ notifications: [], requests: [] }]);
    expect((await new RunnerSession(registration, deps).tick()).type).toBe('idle');
    expect(stdins).toHaveLength(0);
  });

  it('does not start a second wake while one is running', async () => {
    const h = harness([{ notifications: [decision('n1')], requests: [] }, { notifications: [decision('n1'), decision('n2')], requests: [] }]);
    h.holdWakes();
    const session = new RunnerSession(registration, h.deps);
    const first = session.tick();
    await new Promise((resolve) => setImmediate(resolve));
    expect((await session.tick()).type).toBe('busy');
    expect(h.stdins).toHaveLength(1);
    h.release();
    expect((await first).type).toBe('woken');
  });

  it('gives an unacknowledged notification one more wake, then stops and says so once', async () => {
    const { deps, events, stdins } = harness([{ notifications: [decision('n1')], requests: [] }]);
    const session = new RunnerSession(registration, deps);
    expect((await session.tick()).type).toBe('woken');
    expect((await session.tick()).type).toBe('woken');
    expect((await session.tick()).type).toBe('idle');
    expect((await session.tick()).type).toBe('idle');
    expect(stdins).toHaveLength(2);
    expect(events.filter((event) => event.type === 'undelivered')).toEqual([
      expect.objectContaining({ keys: ['notification:n1'], registration: 'involute-claude' }),
    ]);
  });

  it('forgets a notification once it is acknowledged, and wakes for a new one', async () => {
    const { deps, stdins } = harness([
      { notifications: [decision('n1')], requests: [] },
      { notifications: [], requests: [{ id: 'r1', body: 'Which one?' }] },
    ]);
    const session = new RunnerSession(registration, deps);
    await session.tick();
    expect((await session.tick()).type).toBe('woken');
    expect(JSON.parse(stdins[1]!).requests).toEqual([{ id: 'r1', body: 'Which one?' }]);
    expect(session.attempts).toEqual({ 'request:r1': 1 });
  });

  it('counts a failure streak and ends it on the next success', async () => {
    const { deps, events } = harness(
      [{ notifications: [decision('n1')], requests: [] }, { notifications: [decision('n1')], requests: [] }, { notifications: [decision('n2')], requests: [] }],
      [3, new Error('spawn ENOENT'), 0],
    );
    const session = new RunnerSession(registration, deps);
    await session.tick();
    await session.tick();
    expect(session.failures).toBe(2);
    expect(events.filter((event) => event.type === 'wake-failed').map((event) => event.failures)).toEqual([1, 2]);
    await session.tick();
    expect(session.failures).toBe(0);
    expect(events.some((event) => event.type === 'recovered')).toBe(true);
  });

  it('tells the server after two failures in a row, once, and again when a wake run succeeds', async () => {
    const h = harness(
      [{ notifications: [decision('n1')], requests: [] }, { notifications: [decision('n1')], requests: [] }, { notifications: [decision('n1')], requests: [] }, { notifications: [decision('n2')], requests: [] }],
      [3, 3, 0],
    );
    const reports: Array<Record<string, unknown>> = [];
    let clock = 0;
    h.deps.report = async (_registration, report) => { reports.push({ ...report }); };
    h.deps.now = () => clock;
    const session = new RunnerSession(registration, h.deps);
    await session.tick();
    expect(reports).toEqual([]);
    await session.tick();
    expect(reports).toEqual([{ status: 'failing', failures: 2, reason: 'wake command exited 3' }]);
    // Nothing left to try: the streak stands, and is not reported again until the refresh is due.
    await session.tick();
    expect(reports).toHaveLength(1);
    clock = WAKE_REPORT_REFRESH_MS;
    await session.tick();
    expect(reports.map((report) => report.status)).toEqual(['failing', 'ok']);
  });

  it('refreshes a standing failure, and clears it when the registration is removed', async () => {
    const h = harness([{ notifications: [decision('n1')], requests: [] }], [1, 1]);
    const reports: string[] = [];
    let clock = 0;
    h.deps.report = async (_registration, report) => { reports.push(report.status); };
    h.deps.now = () => clock;
    const session = new RunnerSession(registration, h.deps);
    await session.tick();
    await session.tick();
    clock = WAKE_REPORT_REFRESH_MS;
    await session.tick();
    expect(reports).toEqual(['failing', 'failing']);
    await session.release();
    expect(reports).toEqual(['failing', 'failing', 'ok']);
  });

  it('tries the report again when the server could not be told', async () => {
    const h = harness([{ notifications: [decision('n1')], requests: [] }], [1, 1]);
    let refuse = true;
    const reports: string[] = [];
    h.deps.report = async (_registration, report) => { if (refuse) throw new Error('503'); reports.push(report.status); };
    const session = new RunnerSession(registration, h.deps);
    await session.tick();
    await session.tick();
    expect(h.events.some((event) => event.type === 'report-failed')).toBe(true);
    refuse = false;
    await session.tick();
    expect(reports).toEqual(['failing']);
  });

  it('gives what it gave up on a new wake run after redeliver', async () => {
    const h = harness([{ notifications: [decision('n1')], requests: [] }]);
    const session = new RunnerSession(registration, h.deps);
    await session.tick();
    await session.tick();
    expect((await session.tick()).type).toBe('idle');
    session.redeliver();
    expect((await session.tick()).type).toBe('woken');
    expect(h.stdins).toHaveLength(3);
  });

  it('does not take a row missing from an incomplete read for an acknowledged one', async () => {
    const h = harness([
      { notifications: [decision('n1')], requests: [] },
      { notifications: [decision('n1')], requests: [] },
      { notifications: [decision('n9')], requests: [], truncated: true },
      { notifications: [decision('n1')], requests: [] },
    ]);
    const session = new RunnerSession(registration, h.deps);
    await session.tick();
    await session.tick();
    await session.tick();
    expect(session.attempts['notification:n1']).toBe(2);
    expect((await session.tick()).type).toBe('idle');
    expect(h.stdins.filter((stdin) => stdin.includes('"n1"'))).toHaveLength(2);
  });

  it('keeps a failure streak across a restart, and clears a mark left before it', async () => {
    const first = harness([{ notifications: [decision('n1')], requests: [] }], [1]);
    const before = new RunnerSession(registration, first.deps);
    await before.tick();
    expect(before.state).toMatchObject({ failures: 1, toldFailing: false });

    const second = harness([{ notifications: [decision('n1')], requests: [] }, { notifications: [decision('n2')], requests: [] }], [1, 0]);
    const reports: string[] = [];
    second.deps.report = async (_registration, report) => { reports.push(report.status); };
    const after = new RunnerSession(registration, second.deps, before.state);
    await after.tick();
    expect(reports).toEqual(['failing']);
    // A third process starts from "told": the first success clears the server's mark.
    const third = harness([{ notifications: [decision('n2')], requests: [] }], [0]);
    third.deps.report = async (_registration, report) => { reports.push(report.status); };
    const resumed = new RunnerSession(registration, third.deps, { attempts: {}, failures: 2, toldFailing: true });
    await resumed.tick();
    expect(reports).toEqual(['failing', 'ok']);
  });

  it('clears a failing report whose answer was lost', async () => {
    const h = harness([{ notifications: [decision('n1')], requests: [] }, { notifications: [decision('n1')], requests: [] }, { notifications: [decision('n2')], requests: [] }], [1, 1, 0]);
    const reports: string[] = [];
    let lose = true;
    h.deps.report = async (_registration, report) => { if (lose) { lose = false; throw new Error('socket hang up'); } reports.push(report.status); };
    const session = new RunnerSession(registration, h.deps);
    await session.tick();
    await session.tick();
    await session.tick();
    expect(reports).toEqual(['ok']);
  });

  it('keeps going when the inbox cannot be read', async () => {
    const { deps, events } = harness([{ notifications: [], requests: [] }]);
    deps.inbox = async () => { throw new Error('503'); };
    expect((await new RunnerSession(registration, deps).tick()).type).toBe('inbox-failed');
    expect(events[0]).toMatchObject({ type: 'inbox-failed' });
  });

  it('resumes from saved attempts after a restart', async () => {
    const { deps, stdins } = harness([{ notifications: [decision('n1')], requests: [] }]);
    const session = new RunnerSession(registration, deps, { 'notification:n1': 2 });
    expect((await session.tick()).type).toBe('idle');
    expect(stdins).toHaveLength(0);
  });
});

describe('runRunner', () => {
  it('lets a wake run end before a changed registration takes effect, and never runs two at once', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'involute-runner-'));
    const marker = join(dir, 'marker');
    // Each wake appends a line, sleeps, appends another: an overlap would interleave starts.
    const script = 'const fs=require("fs");fs.appendFileSync(process.argv[1],"start "+process.argv[2]+"\\n");setTimeout(()=>fs.appendFileSync(process.argv[1],"end "+process.argv[2]+"\\n"),150)';
    await writeRegistration(dir, { ...registration, cwd: dir, command: [process.execPath, '-e', script, marker, 'first'] });
    const controller = new AbortController();
    const done = runRunner({ dir, intervalMs: 30, signal: controller.signal, print: () => undefined, inbox: async () => ({ notifications: [decision('n1')], requests: [] }) });
    await new Promise((resolve) => setTimeout(resolve, 80));
    await writeRegistration(dir, { ...registration, cwd: dir, command: [process.execPath, '-e', script, marker, 'second'] });
    await new Promise((resolve) => setTimeout(resolve, 400));
    controller.abort();
    await done;
    const lines = (await readFile(marker, 'utf8')).trim().split('\n');
    expect(lines.slice(0, 2)).toEqual(['start first', 'end first']);
    for (let index = 0; index < lines.length; index += 2) expect(lines[index + 1]).toBe(lines[index]!.replace('start', 'end'));
    expect(lines).toContain('start second');
    const state = JSON.parse(await readFile(join(dir, 'state.json'), 'utf8'));
    expect(state['involute-claude']).toMatchObject({ failures: 0, toldFailing: false });
  });
});

describe('readInbox', () => {
  it('follows the request cursor and says when the read is incomplete', async () => {
    const calls: object[] = [];
    const pages = [
      { cursor: 'c1', notifications: [decision('n1')], requests: [{ id: 'r1' }] },
      { cursor: null, notifications: [decision('n1')], requests: [{ id: 'r2' }] },
    ];
    const inbox = await readInbox({ call: async (_name, args) => { calls.push(args); return pages.shift(); } }, 'owner/repo');
    expect(inbox).toEqual({ notifications: [decision('n1')], requests: [{ id: 'r1' }, { id: 'r2' }], truncated: false });
    expect(calls).toEqual([{ repository: 'owner/repo', first: 50 }, { repository: 'owner/repo', first: 50, cursor: 'c1' }]);
    const full = await readInbox({ call: async () => ({ cursor: null, notifications: Array.from({ length: 50 }, (_, index) => decision(`n${index}`)), requests: [] }) }, 'owner/repo');
    expect(full.truncated).toBe(true);
  });
});

describe('runner registrations', () => {
  it('stores a private file holding no token', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'involute-runner-'));
    await writeRegistration(dir, registration);
    const [file] = await readdir(join(dir, 'registrations'));
    const path = join(dir, 'registrations', file!);
    expect((await stat(path)).mode & 0o077).toBe(0);
    expect(Object.keys(JSON.parse(await readFile(path, 'utf8'))).sort()).toEqual(['command', 'cwd', 'name', 'repository', 'version']);
    expect(await readRegistrations(dir)).toEqual([registration]);
    expect(await removeRegistration(dir, registration.name)).toBe(true);
    expect(await readRegistrations(dir)).toEqual([]);
  });

  it('refuses a wake command that carries an agent token', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'involute-runner-'));
    await expect(writeRegistration(dir, { ...registration, command: ['env', 'INVOLUTE_TOKEN=inv_agent_abc', 'claude'] }))
      .rejects.toThrow(/token/i);
  });

  it('refuses a relative folder, an empty command and a bad name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'involute-runner-'));
    await expect(writeRegistration(dir, { ...registration, cwd: 'repo' })).rejects.toThrow(/absolute/);
    await expect(writeRegistration(dir, { ...registration, command: [] })).rejects.toThrow(/command/);
    await expect(writeRegistration(dir, { ...registration, name: '../x' })).rejects.toThrow(/name/);
  });
});

describe('spawnWake', () => {
  it('runs the command without a shell and passes stdin through', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'involute-runner-'));
    const output = join(dir, 'out.log');
    const code = await spawnWake(
      { ...registration, cwd: dir, command: [process.execPath, '-e', 'process.stdin.pipe(process.stdout); process.stdout.write(process.env.INVOLUTE_WAKE_RUN + ";$HOME;")'] },
      '{"notifications":[]}',
      output,
    );
    expect(code).toBe(0);
    expect(await readFile(output, 'utf8')).toBe('1;$HOME;{"notifications":[]}');
  });

  it('reports a non-zero exit', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'involute-runner-'));
    expect(await spawnWake({ ...registration, cwd: dir, command: [process.execPath, '-e', 'process.exit(3)'] }, '{}', join(dir, 'out.log'))).toBe(3);
  });
});
