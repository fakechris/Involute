import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSitePick, saveSitePick } from './settings';

describe('the last team and project per site', () => {
  beforeEach(() => {
    const stored: Record<string, unknown> = {};
    vi.stubGlobal('chrome', {
      storage: { local: {
        get: async (key: string) => ({ [key]: stored[key] }),
        set: async (patch: Record<string, unknown>) => void Object.assign(stored, patch),
      } },
    });
  });

  it('is shared by the pages of a site and kept apart from other sites and ports', async () => {
    await saveSitePick('https://app.example.com/orders?id=7', { team: 't1', project: 'INV-3' });
    await saveSitePick('http://localhost:5173/', { team: 't2', project: '' });
    expect(await loadSitePick('https://app.example.com/')).toEqual({ team: 't1', project: 'INV-3' });
    expect(await loadSitePick('http://localhost:5173/x')).toEqual({ team: 't2', project: '' });
    expect(await loadSitePick('http://localhost:5174/')).toBeNull();
  });

  it('keeps the latest choice, and nothing without a site or a team', async () => {
    await saveSitePick('https://app.example.com', { team: 't1', project: 'INV-3' });
    await saveSitePick('https://app.example.com', { team: 't1', project: 'INV-4' });
    await saveSitePick('https://app.example.com', { team: '', project: '' });
    await saveSitePick('chrome://extensions', { team: 't1', project: 'INV-3' });
    expect(await loadSitePick('https://app.example.com')).toEqual({ team: 't1', project: 'INV-4' });
    expect(await loadSitePick('chrome://extensions')).toBeNull();
    expect(await loadSitePick(null)).toBeNull();
  });
});
