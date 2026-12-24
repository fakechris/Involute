import { DEFAULT_SERVER, isLive, normalizeOrigin } from './connect';
import type { Connection } from './types';

/** What the extension keeps in chrome.storage.local (INV-1147). */
export interface Settings {
  server: string;
  connection: Connection | null;
  /** Origins (scheme://host[:port]) whose pages run the context recorder. */
  managedOrigins: string[];
}

export async function loadSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(['server', 'connection', 'managedOrigins']);
  const server = normalizeOrigin(typeof stored.server === 'string' ? stored.server : null) ?? DEFAULT_SERVER;
  const connection = stored.connection as Connection | undefined;
  const managedOrigins = Array.isArray(stored.managedOrigins)
    ? (stored.managedOrigins as unknown[]).map((value) => normalizeOrigin(String(value))).filter((value): value is string => Boolean(value))
    : [];
  return {
    server,
    // A connection for another server, or an expired one, is no connection.
    connection: isLive(connection) && connection.server === server ? connection : null,
    managedOrigins: [...new Set(managedOrigins)],
  };
}

export async function saveSettings(patch: Partial<Settings>): Promise<void> {
  await chrome.storage.local.set(patch);
}

/** Public view of the connection: the token never leaves the background. */
export interface ConnectionStatus {
  server: string;
  connected: boolean;
  person: Connection['person'] | null;
  expiresAt: string | null;
  managedOrigins: string[];
}

export function connectionStatus(settings: Settings): ConnectionStatus {
  return {
    server: settings.server,
    connected: Boolean(settings.connection),
    person: settings.connection?.person ?? null,
    expiresAt: settings.connection?.expiresAt ?? null,
    managedOrigins: settings.managedOrigins,
  };
}

/** The team and project a person last chose for one site; project is '' when only a team was chosen. */
export interface SitePick {
  team: string;
  project: string;
}

/** One key per site, so choices made on two sites at once cannot overwrite each other. */
const sitePickKey = (origin: string) => `sitePick:${origin}`;

/** The last choice on any local address: a dev server's port changes between runs. */
const LOCAL_PICK_KEY = 'sitePick:local';

/** This machine: localhost (and its subdomains), 127.x.x.x, [::1], 0.0.0.0. */
export function isLocalOrigin(origin: string): boolean {
  const { hostname } = new URL(origin);
  return hostname === 'localhost' || hostname.endsWith('.localhost') || hostname === '[::1]' || hostname === '0.0.0.0' || /^127(\.\d+){3}$/.test(hostname);
}

/** What to preselect on this page, best first: this exact address, then, on a local one, any local address. */
export async function loadSitePicks(url: string | null): Promise<SitePick[]> {
  const origin = normalizeOrigin(url);
  if (!origin) return [];
  const keys = [sitePickKey(origin), ...(isLocalOrigin(origin) ? [LOCAL_PICK_KEY] : [])];
  const stored = (await chrome.storage.local.get(keys)) as Record<string, Partial<SitePick> | undefined>;
  return keys.flatMap((key) => {
    const pick = stored[key];
    if (typeof pick?.team !== 'string' || !pick.team) return [];
    return [{ team: pick.team, project: typeof pick.project === 'string' ? pick.project : '' }];
  });
}

export async function saveSitePick(url: string | null, pick: SitePick): Promise<void> {
  const origin = normalizeOrigin(url);
  if (!origin || !pick.team) return;
  await chrome.storage.local.set({ [sitePickKey(origin)]: pick, ...(isLocalOrigin(origin) ? { [LOCAL_PICK_KEY]: pick } : {}) });
}
