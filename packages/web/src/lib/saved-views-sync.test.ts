import type { ApolloClient } from '@apollo/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readSavedBoardViews, writeSavedBoardViews, type BoardViewState } from '../board/views';
import { NO_WORK_FILTERS } from '../work/work-filters';
import { SAVED_VIEW_DELETE_MUTATION, SAVED_VIEW_UPSERT_MUTATION } from '../work/queries';
import { setSavedViewsAccount, takeUnsyncedSavedViews } from './saved-views-account';
import { SAVED_VIEWS_MIGRATED_KEY, startSavedViewsSync } from './saved-views-sync';
import { isViewUuid } from './view-id';

type ServerView = { id: string; ownerId: string; name: string; kind: string; visibility: 'PRIVATE' | 'TEAM'; stateJson: string };

const BOARD_STATE: BoardViewState = { assigneeIds: [], groupBy: 'status', labelIds: [], query: '', sortDirection: 'desc', sortField: 'updatedAt', stateIds: [], viewMode: 'board', projectKey: null, workFilters: NO_WORK_FILTERS };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const serverView = (id: string, name: string): ServerView => ({ id, ownerId: 'user-a', name, kind: 'board', visibility: 'PRIVATE', stateJson: JSON.stringify(BOARD_STATE) });
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A stand-in for Apollo: savedViews returns `server`; upsert creates (fresh UUID) or refuses names over 120 characters like the server does. */
function fakeClient(server: ServerView[]) {
  let next = 100;
  const mutate = vi.fn(async ({ mutation, variables }: { mutation: unknown; variables: { input?: { id?: string; name: string }; id?: string } }) => {
    if (mutation === SAVED_VIEW_UPSERT_MUTATION) {
      const input = variables.input!;
      if (input.name.length > 120) return { data: { savedViewUpsert: { success: false, message: 'A saved view needs a name (1–120 characters)', view: null } } };
      const view = serverView(input.id ?? uuid(next++), input.name);
      server.push(view);
      return { data: { savedViewUpsert: { success: true, view } } };
    }
    if (mutation === SAVED_VIEW_DELETE_MUTATION) {
      const index = server.findIndex((view) => view.id === variables.id);
      if (index >= 0) server.splice(index, 1);
      return { data: { savedViewDelete: { success: true, id: variables.id } } };
    }
    throw new Error('unexpected mutation');
  });
  const query = vi.fn(async () => ({ data: { savedViews: server.map((view) => ({ ...view })) } }));
  return { client: { mutate, query } as unknown as ApolloClient, mutate, query };
}

const upsertCalls = (mutate: ReturnType<typeof vi.fn>) => mutate.mock.calls.filter(([options]) => (options as { mutation: unknown }).mutation === SAVED_VIEW_UPSERT_MUTATION);
const deleteCalls = (mutate: ReturnType<typeof vi.fn>) => mutate.mock.calls.filter(([options]) => (options as { mutation: unknown }).mutation === SAVED_VIEW_DELETE_MUTATION);

describe('saved views sync', () => {
  let stop: (() => void) | null = null;
  beforeEach(() => { window.localStorage.clear(); setSavedViewsAccount('user-a'); });
  afterEach(() => { stop?.(); stop = null; setSavedViewsAccount(null); window.localStorage.clear(); });

  // INV-1192: a view made in the browser (id view-<time>) gets a server UUID on its first upsert.
  it('keeps a newly created view on the server instead of deleting its new UUID in the same round', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    const server: ServerView[] = [];
    const { client, mutate } = fakeClient(server);
    stop = startSavedViewsSync(client, 'INV', 'user-a');
    await flush();

    writeSavedBoardViews('INV', [{ id: 'view-1700000000000', name: 'Mine', state: BOARD_STATE }]);
    await vi.waitFor(() => expect(upsertCalls(mutate)).toHaveLength(1));
    await flush();

    expect(deleteCalls(mutate)).toHaveLength(0);
    expect(server.map((view) => view.id)).toEqual([uuid(100)]);
    expect(readSavedBoardViews('INV').map((view) => view.id)).toEqual([uuid(100)]);
  });

  // INV-2157: in token sign-in the account is known only after a GraphQL round trip; a view saved before that is kept.
  it('keeps a view saved before the account was known and uploads it once the account is known', async () => {
    setSavedViewsAccount(null);
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'Early', state: BOARD_STATE }]);
    expect(readSavedBoardViews('INV').map((view) => view.name)).toEqual(['Early']);

    setSavedViewsAccount('user-a');
    expect(readSavedBoardViews('INV').map((view) => view.name)).toEqual(['Early']);
    const server: ServerView[] = [serverView(uuid(1), 'Other device')];
    const { client, mutate } = fakeClient(server);
    stop = startSavedViewsSync(client, 'INV', 'user-a');

    await vi.waitFor(() => expect(readSavedBoardViews('INV').map((view) => view.name).sort()).toEqual(['Early', 'Other device']));
    expect(upsertCalls(mutate)).toHaveLength(1);
    expect(deleteCalls(mutate)).toHaveLength(0);
    expect(server.map((view) => view.name).sort()).toEqual(['Early', 'Other device']);
  });

  it('uploads a view saved before the account was known once on a first sync', async () => {
    setSavedViewsAccount(null);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'Early', state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');
    // The early view gets its fixed UUID when the account is known (INV-2157).
    const adopted = readSavedBoardViews('INV').map((view) => view.id);
    expect(adopted.every(isViewUuid)).toBe(true);
    const server: ServerView[] = [];
    const { client, mutate } = fakeClient(server);
    stop = startSavedViewsSync(client, 'INV', 'user-a');

    await vi.waitFor(() => expect(readSavedBoardViews('INV').map((view) => view.id)).toEqual(adopted));
    expect(upsertCalls(mutate)).toHaveLength(1);
    expect(server.map((view) => view.name)).toEqual(['Early']);
  });

  it('keeps a refused view saved before the account was known and retries it on the next pull', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    setSavedViewsAccount(null);
    const tooLong = 'x'.repeat(121);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: tooLong, state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');
    // The early view gets its fixed UUID when the account is known (INV-2157).
    const adopted = readSavedBoardViews('INV').map((view) => view.id);
    expect(adopted.every(isViewUuid)).toBe(true);
    const server: ServerView[] = [];
    const first = fakeClient(server);
    stop = startSavedViewsSync(first.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(upsertCalls(first.mutate)).toHaveLength(1));
    await flush();
    expect(readSavedBoardViews('INV').map((view) => view.id)).toEqual(adopted);
    stop();

    // A reload: the next pull retries the view instead of replacing it with the server's empty list.
    const second = fakeClient(server);
    stop = startSavedViewsSync(second.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(upsertCalls(second.mutate)).toHaveLength(1));
    await flush();
    expect(readSavedBoardViews('INV').map((view) => view.id)).toEqual(adopted);
  });

  it('retries only the refused early view, so a view deleted on another device does not come back', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    setSavedViewsAccount(null);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'x'.repeat(121), state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');
    // The early view gets its fixed UUID when the account is known (INV-2157).
    const adopted = readSavedBoardViews('INV').map((view) => view.id);
    expect(adopted.every(isViewUuid)).toBe(true);
    const server: ServerView[] = [serverView(uuid(1), 'Deleted elsewhere')];
    const first = fakeClient(server);
    stop = startSavedViewsSync(first.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(readSavedBoardViews('INV')).toHaveLength(2));
    stop();

    server.splice(0, 1);
    const second = fakeClient(server);
    stop = startSavedViewsSync(second.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(upsertCalls(second.mutate)).toHaveLength(1));
    await flush();
    expect(upsertCalls(second.mutate)[0]![0]).toMatchObject({ variables: { input: { name: 'x'.repeat(121) } } });
    expect(server).toHaveLength(0);
    expect(readSavedBoardViews('INV').map((view) => view.id)).toEqual(adopted);
  });

  it('does not retry a refused early view that was deleted in this browser', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    setSavedViewsAccount(null);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'x'.repeat(121), state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');
    const server: ServerView[] = [];
    const first = fakeClient(server);
    stop = startSavedViewsSync(first.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(upsertCalls(first.mutate)).toHaveLength(1));
    await flush();
    stop();
    writeSavedBoardViews('INV', []);

    const second = fakeClient(server);
    stop = startSavedViewsSync(second.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(second.query).toHaveBeenCalled());
    await flush();
    expect(upsertCalls(second.mutate)).toHaveLength(0);
    expect(readSavedBoardViews('INV')).toEqual([]);
  });

  it('keeps a refused early view for the next pull when a retry is interrupted', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    setSavedViewsAccount(null);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'x'.repeat(121), state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');
    // The early view gets its fixed UUID when the account is known (INV-2157).
    const adopted = readSavedBoardViews('INV').map((view) => view.id);
    expect(adopted.every(isViewUuid)).toBe(true);
    const server: ServerView[] = [];
    const first = fakeClient(server);
    stop = startSavedViewsSync(first.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(upsertCalls(first.mutate)).toHaveLength(1));
    await flush();
    stop();

    const hanging = fakeClient(server);
    hanging.mutate.mockImplementation(() => new Promise(() => {}));
    stop = startSavedViewsSync(hanging.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(hanging.mutate).toHaveBeenCalledTimes(1));
    stop();

    const third = fakeClient(server);
    stop = startSavedViewsSync(third.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(upsertCalls(third.mutate)).toHaveLength(1));
    await flush();
    expect(readSavedBoardViews('INV').map((view) => view.id)).toEqual(adopted);
  });

  // A reload drops what the page held in memory; storage is what survives it.
  const reload = () => { takeUnsyncedSavedViews('board', 'INV', 'user-a'); takeUnsyncedSavedViews('backlog', 'INV', 'user-a'); };
  const upsertedNames = (mutate: ReturnType<typeof vi.fn>) => upsertCalls(mutate).map(([options]) => (options as { variables: { input: { name: string } } }).variables.input.name);

  it('keeps an early view across a reload after the account is known and before the first sync answers (INV-2157)', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    setSavedViewsAccount(null);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'Early', state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');
    reload();

    const server: ServerView[] = [serverView(uuid(1), 'Original')];
    const { client, mutate } = fakeClient(server);
    stop = startSavedViewsSync(client, 'INV', 'user-a');
    await vi.waitFor(() => expect(readSavedBoardViews('INV').map((view) => view.name).sort()).toEqual(['Early', 'Original']));
    expect(upsertedNames(mutate)).toEqual(['Early']);
    expect(server.filter((view) => view.name === 'Early')).toHaveLength(1);
    expect(server.find((view) => view.name === 'Original')).toEqual(serverView(uuid(1), 'Original'));
  });

  it('uploads an early view once when a reload follows the server accepting it (INV-2157)', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    setSavedViewsAccount(null);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'Early', state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');

    const server: ServerView[] = [serverView(uuid(1), 'Original')];
    const first = fakeClient(server);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const accept = first.mutate.getMockImplementation()!;
    first.mutate.mockImplementation(async (options) => { const answer = await accept(options); await gate; return answer; });
    stop = startSavedViewsSync(first.client, 'INV', 'user-a');
    // The server stored the view; the page reloads before the sync records that.
    await vi.waitFor(() => expect(server.some((view) => view.name === 'Early')).toBe(true));
    stop();
    release();
    await flush();
    reload();

    const second = fakeClient(server);
    stop = startSavedViewsSync(second.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(second.query).toHaveBeenCalled());
    await flush();
    await flush();
    expect(server.filter((view) => view.name === 'Early')).toHaveLength(1);
    expect(readSavedBoardViews('INV').map((view) => view.name).sort()).toEqual(['Early', 'Original']);
    expect(server.find((view) => view.name === 'Original')).toEqual(serverView(uuid(1), 'Original'));
  });

  it('gives a view saved before sign-in to nobody else once an account signs out', () => {
    setSavedViewsAccount(null);
    writeSavedBoardViews('INV', [{ id: 'view-early', name: 'Early', state: BOARD_STATE }]);
    setSavedViewsAccount('user-a');
    setSavedViewsAccount(null);
    expect(readSavedBoardViews('INV')).toEqual([]);
  });

  it('still deletes a server view that was removed locally', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    const server: ServerView[] = [serverView(uuid(1), 'Keep'), serverView(uuid(2), 'Drop')];
    const { client, mutate } = fakeClient(server);
    stop = startSavedViewsSync(client, 'INV', 'user-a');
    await vi.waitFor(() => expect(readSavedBoardViews('INV')).toHaveLength(2));

    writeSavedBoardViews('INV', readSavedBoardViews('INV').filter((view) => view.name === 'Keep'));
    await vi.waitFor(() => expect(deleteCalls(mutate)).toHaveLength(1));
    expect(deleteCalls(mutate)[0]![0]).toMatchObject({ variables: { id: uuid(2) } });
    expect(server.map((view) => view.name)).toEqual(['Keep']);
  });

  // INV-1193: an upsert the server refuses (success=false) must not cost the only copy of the view.
  it('keeps local views the server refused during the first migration and retries them without duplicates', async () => {
    const tooLong = 'x'.repeat(121);
    writeSavedBoardViews('INV', [
      { id: 'view-ok', name: 'Fine', state: BOARD_STATE },
      { id: 'view-long', name: tooLong, state: BOARD_STATE },
    ]);
    const server: ServerView[] = [];
    const first = fakeClient(server);
    stop = startSavedViewsSync(first.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(upsertCalls(first.mutate)).toHaveLength(2));
    await flush();

    // Not declared done; the refused view is still here, the accepted one now carries its server id.
    expect(window.localStorage.getItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'))).toBeNull();
    expect(readSavedBoardViews('INV').map((view) => [view.id, view.name])).toEqual([[uuid(100), 'Fine'], ['view-long', tooLong]]);
    stop();

    // The person shortens the name; the next start uploads only that view.
    window.localStorage.setItem('involute.board.savedViews.user-a.INV', JSON.stringify(readSavedBoardViews('INV').map((view) => (view.id === 'view-long' ? { ...view, name: 'Shorter' } : view))));
    const second = fakeClient(server);
    stop = startSavedViewsSync(second.client, 'INV', 'user-a');
    await vi.waitFor(() => expect(window.localStorage.getItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'))).not.toBeNull());

    expect(upsertCalls(second.mutate).map(([options]) => (options as { variables: { input: { name: string } } }).variables.input.name)).toEqual(['Shorter']);
    expect(server.map((view) => view.name)).toEqual(['Fine', 'Shorter']);
    expect(readSavedBoardViews('INV').map((view) => view.name)).toEqual(['Fine', 'Shorter']);
  });

  // INV-1194: the browser's copy belongs to one account.
  it('drops a pull still in flight for the previous account instead of writing it into the next account\'s copy', async () => {
    window.localStorage.setItem(SAVED_VIEWS_MIGRATED_KEY('user-a', 'INV'), 'done');
    let answer: (value: unknown) => void = () => {};
    const query = vi.fn(() => new Promise((resolve) => { answer = resolve; }));
    const mutate = vi.fn();
    stop = startSavedViewsSync({ query, mutate } as unknown as ApolloClient, 'INV', 'user-a');

    setSavedViewsAccount('user-b');
    answer({ data: { savedViews: [serverView(uuid(1), 'A private')] } });
    await flush();

    expect(readSavedBoardViews('INV')).toEqual([]);
    expect(Object.keys(window.localStorage).some((key) => key.includes('user-b'))).toBe(false);
    setSavedViewsAccount('user-a');
    expect(readSavedBoardViews('INV')).toEqual([]);
  });

  it('shows the next account nothing of the previous one when its own pull fails', async () => {
    writeSavedBoardViews('INV', [{ id: uuid(1), name: 'A private', state: BOARD_STATE, visibility: 'PRIVATE', ownerId: 'user-a' }]);
    setSavedViewsAccount('user-b');
    const query = vi.fn(async () => { throw new Error('offline'); });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    stop = startSavedViewsSync({ query, mutate: vi.fn() } as unknown as ApolloClient, 'INV', 'user-b');
    await flush();

    expect(readSavedBoardViews('INV')).toEqual([]);
    setSavedViewsAccount('user-a');
    expect(readSavedBoardViews('INV').map((view) => view.name)).toEqual(['A private']);
  });

  it('gives every view of a copy saved before views were kept per account to the first account, and none to the next', () => {
    setSavedViewsAccount(null);
    window.localStorage.setItem('involute.board.savedViews.INV', JSON.stringify([
      { id: 'view-1', name: 'Nobody knows whose', state: BOARD_STATE },
      { id: uuid(2), name: 'Shared', state: BOARD_STATE, visibility: 'TEAM', ownerId: 'user-a' },
      { id: uuid(3), name: 'Private', state: BOARD_STATE, visibility: 'PRIVATE', ownerId: 'user-c' },
    ]));
    window.localStorage.setItem('involute.views.migrated.INV', 'done');

    setSavedViewsAccount('user-b');

    expect(readSavedBoardViews('INV').map((view) => view.name)).toEqual(['Nobody knows whose', 'Shared', 'Private']);
    expect(window.localStorage.getItem('involute.board.savedViews.INV')).toBeNull();
    expect(window.localStorage.getItem('involute.views.migrated.INV')).toBeNull();
    setSavedViewsAccount('user-a');
    expect(readSavedBoardViews('INV')).toEqual([]);
  });
});
