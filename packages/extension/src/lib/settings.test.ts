import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isLocalOrigin, loadSitePicks, saveSitePick } from './settings';

const a = { team: 't1', project: 'INV-3' };
const b = { team: 't2', project: 'INV-4' };

describe('the last team and project per site', () => {
  beforeEach(() => {
    const stored: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: { local: {
        get: async (keys: string[]) => Object.fromEntries(keys.filter((key) => key in stored).map((key) => [key, stored[key]])),
        set: async (patch: Record<string, unknown>) => void Object.assign(stored, patch),
      } },
    });
  });

  it('is shared by the pages of a site and kept apart from other sites and ports', async () => {
    await saveSitePick('https://app.example.com/orders?id=7', a);
    expect(await loadSitePicks('https://app.example.com/')).toEqual([a]);
    expect(await loadSitePicks('https://app.example.com:8443/')).toEqual([]);
    expect(await loadSitePicks('http://localhost:5173/')).toEqual([]);
  });

  it('keeps the latest choice, and nothing without a site or a team', async () => {
    await saveSitePick('https://app.example.com', a);
    await saveSitePick('https://app.example.com', b);
    await saveSitePick('https://app.example.com', { team: '', project: '' });
    await saveSitePick('chrome://extensions', a);
    expect(await loadSitePicks('https://app.example.com')).toEqual([b]);
    expect(await loadSitePicks('chrome://extensions')).toEqual([]);
    expect(await loadSitePicks(null)).toEqual([]);
  });

  it('follows a local app to another port or loopback name, preferring the exact address', async () => {
    await saveSitePick('http://localhost:5173/', a);
    expect(await loadSitePicks('http://127.0.0.1:5174/')).toEqual([a]);
    await saveSitePick('http://127.0.0.1:3000/', b);
    expect(await loadSitePicks('http://localhost:5173/')).toEqual([a, b]);
    expect(await loadSitePicks('http://localhost:9999/')).toEqual([b]);
    expect(await loadSitePicks('https://app.example.com/')).toEqual([]);
  });

  it('counts only this machine as local', () => {
    for (const origin of ['http://localhost:1', 'http://shop.localhost', 'http://127.0.0.1:3000', 'http://127.1.2.3', 'http://[::1]:80', 'http://0.0.0.0:8080']) expect(isLocalOrigin(origin)).toBe(true);
    for (const origin of ['https://localhost.example.com', 'https://127.0.0.1.example.com', 'http://192.168.1.5:3000', 'https://notlocalhost']) expect(isLocalOrigin(origin)).toBe(false);
  });
});
