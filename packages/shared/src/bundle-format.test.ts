import { describe, expect, it } from 'vitest';
import {
  buildAttachmentBundlePath,
  INVOLUTE_BUNDLE_SCHEMA_VERSION,
  validateBundlePayload,
  type InvoluteBundlePayload,
} from './bundle-format.js';

function makeValidBundle(): InvoluteBundlePayload {
  return {
    manifest: {
      schemaVersion: INVOLUTE_BUNDLE_SCHEMA_VERSION,
      sourceOrigin: 'https://involute.example.com',
      exportedAt: '2026-12-23T12:00:00.000Z',
      since: null,
      includeRuns: false,
      scope: {
        kind: 'subtree',
        rootId: 'issue-root',
        rootIdentifier: 'INV-100',
        teamId: 'team-1',
        teamKey: 'INV',
      },
      counts: {
        teams: 1,
        states: 1,
        labels: 0,
        users: 1,
        fieldDefinitions: 1,
        issues: 1,
        links: 0,
        comments: 0,
        attachments: 0,
        runs: 0,
        evidence: 0,
      },
      checksums: {},
    },
    teams: [{ id: 'team-1', key: 'INV', name: 'Engineering' }],
    states: [{ id: 'state-1', teamId: 'team-1', name: 'Ready', type: 'UNSTARTED', position: 0 }],
    labels: [],
    users: [{ id: 'user-1', name: 'Alice', email: 'alice@example.com', actorKind: 'HUMAN', handle: null, avatarUrl: null }],
    fieldDefinitions: [
      {
        id: 'fd-1',
        scope: 'TEAM',
        scopeId: 'team-1',
        key: 'linked_work',
        label: 'Linked Work',
        description: null,
        type: 'WORK_REF',
        options: null,
        appliesTo: { kinds: ['ISSUE'], types: 'any' },
        required: false,
        defaultValue: null,
        searchable: false,
        active: true,
        version: 1,
        previousKey: null,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ],
    issues: [
      {
        id: 'issue-root',
        identifier: 'INV-100',
        previousIdentifiers: ['OLD-1'],
        title: 'Root Project',
        description: 'Description',
        priority: 2,
        kind: 'PROJECT',
        commitmentStatus: 'COMMITTED',
        stateId: 'state-1',
        stateName: 'Ready',
        stateType: 'UNSTARTED',
        teamId: 'team-1',
        parentId: null,
        assigneeId: 'user-1',
        labelIds: [],
        outcome: 'Outcome',
        scope: 'Scope',
        constraints: null,
        acceptance: 'Acceptance',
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
        alias: 'ORG',
        supersededById: null,
        attributes: { linked_work: 'INV-100' },
        source: null,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
      },
    ],
    links: [],
    comments: [],
    attachments: [],
  };
}

describe('bundle-format', () => {
  it('validates a well-formed InvoluteBundle v1 payload', () => {
    const res = validateBundlePayload(makeValidBundle());
    expect(res.valid).toBe(true);
    expect(res.errors).toEqual([]);
  });

  it('rejects unsupported schema versions and count mismatches', () => {
    const bad = makeValidBundle();
    (bad.manifest as { schemaVersion: number }).schemaVersion = 99;
    bad.manifest.counts.issues = 5;
    const res = validateBundlePayload(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('schemaVersion'))).toBe(true);
    expect(res.errors.some((e) => e.includes('Count mismatch for issues'))).toBe(true);
  });

  it('rejects payloads that leak deprecated legacy projectId on issues', () => {
    const bad = makeValidBundle();
    (bad.issues[0] as unknown as Record<string, unknown>).projectId = 'legacy-project';
    const res = validateBundlePayload(bad);
    expect(res.valid).toBe(false);
    expect(res.errors.some((e) => e.includes('projectId'))).toBe(true);
  });

  it('sanitizes attachment bundle paths deterministically', () => {
    expect(buildAttachmentBundlePath('att-1', '../dir/my screenshot (1).png')).toBe(
      'attachments/att-1-.._dir_my_screenshot__1_.png',
    );
  });
});
