import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BUNDLE_FILE_NAMES,
  INVOLUTE_BUNDLE_SCHEMA_VERSION,
  type BundleManifest,
  type InvoluteBundlePayload,
} from '@lumenopen/involute-shared/bundle-format';
import { runBundleExport, runBundleImport, runBundleRollback } from './bundle.js';

describe('involute bundle export (CLI)', () => {
  const dirsToClean: string[] = [];

  afterEach(() => {
    while (dirsToClean.length > 0) {
      rmSync(dirsToClean.pop()!, { recursive: true, force: true });
    }
  });

  it('writes bundle JSON files, downloads attachments with Bearer auth, and verifies sha256 checksums', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'involute-cli-bundle-'));
    dirsToClean.push(outDir);

    const fileBytes = Buffer.from('# Attached research report\n');
    const fileSha = createHash('sha256').update(fileBytes).digest('hex');

    const payload: InvoluteBundlePayload = {
      manifest: {
        schemaVersion: INVOLUTE_BUNDLE_SCHEMA_VERSION,
        sourceOrigin: 'https://source.example.com',
        exportedAt: '2026-12-23T12:00:00.000Z',
        since: null,
        includeRuns: false,
        scope: {
          kind: 'subtree',
          rootId: 'root-1',
          rootIdentifier: 'INV-10',
          teamId: 'team-1',
          teamKey: 'INV',
        },
        counts: {
          teams: 1,
          states: 1,
          labels: 0,
          users: 1,
          fieldDefinitions: 0,
          issues: 1,
          links: 0,
          comments: 0,
          attachments: 1,
          runs: 0,
          evidence: 0,
        },
        checksums: {},
      },
      teams: [{ id: 'team-1', key: 'INV', name: 'Core' }],
      states: [{ id: 's-1', teamId: 'team-1', name: 'Ready', type: 'UNSTARTED', position: 0 }],
      labels: [],
      users: [{ id: 'u-1', name: 'Alice', email: 'alice@example.com', actorKind: 'HUMAN', handle: null, avatarUrl: null }],
      fieldDefinitions: [],
      issues: [
        {
          id: 'root-1',
          identifier: 'INV-10',
          previousIdentifiers: [],
          title: 'Root',
          description: null,
          priority: 2,
          kind: 'PROJECT',
          commitmentStatus: 'COMMITTED',
          stateId: 's-1',
          stateName: 'Ready',
          stateType: 'UNSTARTED',
          teamId: 'team-1',
          parentId: null,
          assigneeId: 'u-1',
          labelIds: [],
          outcome: null,
          scope: null,
          constraints: null,
          acceptance: 'Done',
          verification: null,
          resolution: null,
          severity: null,
          reproducibility: null,
          foundInSha: null,
          impactStartedAt: null,
          detectedAt: null,
          mitigatedAt: null,
          resolvedAt: null,
          repository: 'org/repo',
          repositoryProvider: 'GITHUB',
          repositoryHost: null,
          alias: null,
          supersededById: null,
          attributes: null,
          source: null,
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
      links: [],
      comments: [],
      attachments: [
        {
          id: 'att-1',
          filename: 'report.md',
          mimeType: 'text/markdown',
          size: fileBytes.length,
          originalUrl: '/uploads/abc-report.md',
          bundlePath: 'attachments/att-1-report.md',
          sha256: fileSha,
          issueId: 'root-1',
          commentId: null,
          uploaderId: 'u-1',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    };

    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      requestedUrls.push(url);
      expect((init?.headers as Record<string, string>)?.authorization).toBe('Bearer secret-tok');

      if (url.includes('/api/bundle/export')) {
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (url.endsWith('/uploads/abc-report.md')) {
        return new Response(fileBytes, { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    const result = await runBundleExport({
      serverUrl: 'https://source.example.com/graphql',
      token: 'secret-tok',
      root: 'INV-10',
      since: '2026-12-01T00:00:00.000Z',
      output: outDir,
      fetchImpl: mockFetch,
    });

    expect(result.downloadedAttachments).toBe(1);
    expect(requestedUrls[0]).toContain('/api/bundle/export?root=INV-10&since=2026-12-01T00%3A00%3A00.000Z');

    const manifest = JSON.parse(readFileSync(join(outDir, BUNDLE_FILE_NAMES.manifest), 'utf8')) as BundleManifest;
    expect(manifest.checksums['attachments/att-1-report.md']).toBe(fileSha);
    expect(manifest.checksums[BUNDLE_FILE_NAMES.issues]).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(join(outDir, 'attachments/att-1-report.md'), 'utf8')).toBe('# Attached research report\n');
  });

  it('fails fast on attachment sha256 mismatch', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'involute-cli-bundle-bad-'));
    dirsToClean.push(outDir);

    const payload: InvoluteBundlePayload = {
      manifest: {
        schemaVersion: INVOLUTE_BUNDLE_SCHEMA_VERSION,
        sourceOrigin: 'https://source.example.com',
        exportedAt: '2026-12-23T12:00:00.000Z',
        since: null,
        includeRuns: false,
        scope: { kind: 'team', teamId: 't1', teamKey: 'INV' },
        counts: {
          teams: 0,
          states: 0,
          labels: 0,
          users: 0,
          fieldDefinitions: 0,
          issues: 0,
          links: 0,
          comments: 0,
          attachments: 1,
          runs: 0,
          evidence: 0,
        },
        checksums: {},
      },
      teams: [],
      states: [],
      labels: [],
      users: [],
      fieldDefinitions: [],
      issues: [],
      links: [],
      comments: [],
      attachments: [
        {
          id: 'att-bad',
          filename: 'bad.bin',
          mimeType: 'application/octet-stream',
          size: 4,
          originalUrl: '/uploads/bad.bin',
          bundlePath: 'attachments/att-bad-bad.bin',
          sha256: '0'.repeat(64),
          issueId: null,
          commentId: null,
          uploaderId: 'u-1',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    };

    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/bundle/export')) {
        return new Response(JSON.stringify(payload), { status: 200 });
      }
      return new Response(Buffer.from('corrupt'), { status: 200 });
    };

    await expect(
      runBundleExport({
        serverUrl: 'https://source.example.com',
        token: 'secret-tok',
        team: 'INV',
        output: outDir,
        fetchImpl: mockFetch,
      }),
    ).rejects.toThrow(/SHA-256 mismatch/);
  });

  it('reads an exported bundle directory and posts payload + base64 attachments to /api/bundle/import and /api/bundle/rollback', async () => {
    const outDir = mkdtempSync(join(tmpdir(), 'involute-cli-bundle-roundtrip-'));
    dirsToClean.push(outDir);

    const fileBytes = Buffer.from('hello-attachment');
    const fileSha = createHash('sha256').update(fileBytes).digest('hex');

    const payload: InvoluteBundlePayload = {
      manifest: {
        schemaVersion: INVOLUTE_BUNDLE_SCHEMA_VERSION,
        sourceOrigin: 'https://source.example.com',
        exportedAt: '2026-12-23T12:00:00.000Z',
        since: null,
        includeRuns: false,
        scope: { kind: 'team', teamId: 't1', teamKey: 'INV' },
        counts: {
          teams: 0,
          states: 0,
          labels: 0,
          users: 0,
          fieldDefinitions: 0,
          issues: 0,
          links: 0,
          comments: 0,
          attachments: 1,
          runs: 0,
          evidence: 0,
        },
        checksums: {},
      },
      teams: [],
      states: [],
      labels: [],
      users: [],
      fieldDefinitions: [],
      issues: [],
      links: [],
      comments: [],
      attachments: [
        {
          id: 'att-rt',
          filename: 'note.txt',
          mimeType: 'text/plain',
          size: fileBytes.length,
          originalUrl: '/uploads/note.txt',
          bundlePath: 'attachments/att-rt-note.txt',
          sha256: fileSha,
          issueId: null,
          commentId: null,
          uploaderId: 'u-1',
          createdAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    };

    await runBundleExport({
      serverUrl: 'https://source.example.com',
      token: 'tok',
      team: 'INV',
      output: outDir,
      fetchImpl: async (input) => {
        const url = typeof input === 'string' ? input : input.toString();
        if (url.includes('/api/bundle/export')) return new Response(JSON.stringify(payload), { status: 200 });
        return new Response(fileBytes, { status: 200 });
      },
    });

    let postedImportBody: Record<string, unknown> | null = null;
    const importRes = await runBundleImport({
      serverUrl: 'https://target.example.com/graphql',
      token: 'admin-tok',
      file: outDir,
      targetTeam: 'YSH',
      under: 'YSH-1',
      mode: 'delta',
      dryRun: true,
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('https://target.example.com/api/bundle/import');
        postedImportBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ batchId: 'batch-1', dryRun: true, counts: {} }), { status: 200 });
      },
    });
    expect(importRes.batchId).toBe('batch-1');
    expect((postedImportBody as unknown as { attachmentsByPath: Record<string, string> }).attachmentsByPath['attachments/att-rt-note.txt']).toBe(
      fileBytes.toString('base64'),
    );

    const rbRes = await runBundleRollback({
      serverUrl: 'https://target.example.com',
      token: 'admin-tok',
      batchId: 'batch-1',
      fetchImpl: async (input, init) => {
        expect(String(input)).toBe('https://target.example.com/api/bundle/rollback');
        expect(JSON.parse(String(init?.body))).toEqual({ batchId: 'batch-1' });
        return new Response(JSON.stringify({ batchId: 'batch-1', status: 'ROLLED_BACK', deleted: { issues: 1 } }), { status: 200 });
      },
    });
    expect(rbRes.status).toBe('ROLLED_BACK');
  });
});
