/**
 * InvoluteBundle v1 — Native full-fidelity work-graph export/import format.
 *
 * Designed for lossless cross-instance migration and incremental catch-up:
 * - Preserves work-graph hierarchy, contract fields, all WorkLink edges,
 *   comment reply threads, FieldDefinitions (including WORK_REF / USER_REF),
 *   attachments with SHA-256 digests, and optional WorkRun/WorkEvidence summaries.
 * - Explicitly excludes the deprecated legacy `Project` table (`Issue.projectId`).
 */

export const INVOLUTE_BUNDLE_SCHEMA_VERSION = 1 as const;

export const BUNDLE_FILE_NAMES = {
  manifest: 'manifest.json',
  teams: 'teams.json',
  states: 'states.json',
  labels: 'labels.json',
  users: 'users.json',
  fieldDefinitions: 'field_definitions.json',
  issues: 'issues.json',
  links: 'links.json',
  comments: 'comments.json',
  attachments: 'attachments.json',
  runsEvidence: 'runs_evidence.json',
} as const;

export type BundleScope =
  | {
      kind: 'team';
      teamId: string;
      teamKey: string;
    }
  | {
      kind: 'subtree';
      rootId: string;
      rootIdentifier: string;
      teamId: string;
      teamKey: string;
    };

export interface BundleCounts {
  teams: number;
  states: number;
  labels: number;
  users: number;
  fieldDefinitions: number;
  issues: number;
  links: number;
  comments: number;
  attachments: number;
  runs: number;
  evidence: number;
}

export interface BundleManifest {
  schemaVersion: typeof INVOLUTE_BUNDLE_SCHEMA_VERSION;
  sourceOrigin: string;
  exportedAt: string;
  since: string | null;
  includeRuns: boolean;
  scope: BundleScope;
  counts: BundleCounts;
  checksums: Record<string, string>;
}

export interface BundleTeam {
  id: string;
  key: string;
  name: string;
}

export interface BundleWorkflowState {
  id: string;
  teamId: string;
  name: string;
  type: string;
  position: number;
}

export interface BundleLabel {
  id: string;
  name: string;
}

export interface BundleUser {
  id: string;
  name: string;
  email: string;
  actorKind: string;
  handle: string | null;
  avatarUrl: string | null;
}

export interface BundleFieldDefinition {
  id: string;
  scope: string;
  scopeId: string;
  key: string;
  label: string;
  description: string | null;
  type: string;
  options: unknown;
  appliesTo: unknown;
  required: boolean;
  defaultValue: unknown;
  searchable: boolean;
  active: boolean;
  version: number;
  previousKey: string | null;
  createdAt: string;
}

export interface BundleIssue {
  id: string;
  identifier: string;
  previousIdentifiers: string[];
  title: string;
  description: string | null;
  priority: number;
  kind: string;
  commitmentStatus: string;
  stateId: string;
  stateName: string;
  stateType: string;
  teamId: string;
  parentId: string | null;
  assigneeId: string | null;
  labelIds: string[];
  outcome: string | null;
  scope: string | null;
  constraints: string | null;
  acceptance: string | null;
  verification: string | null;
  resolution: string | null;
  severity: string | null;
  reproducibility: string | null;
  foundInSha: string | null;
  impactStartedAt: string | null;
  detectedAt: string | null;
  mitigatedAt: string | null;
  resolvedAt: string | null;
  repository: string | null;
  repositoryProvider: string | null;
  repositoryHost: string | null;
  alias: string | null;
  supersededById: string | null;
  attributes: Record<string, unknown> | null;
  source: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BundleLink {
  id: string;
  fromId: string;
  toId: string;
  type: string;
  createdAt: string;
}

export interface BundleComment {
  id: string;
  issueId: string;
  parentCommentId: string | null;
  body: string;
  userId: string;
  authorName: string;
  authorEmail: string;
  authorActorKind: string;
  createdAt: string;
  updatedAt: string;
}

export interface BundleAttachment {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
  originalUrl: string;
  bundlePath: string | null;
  sha256: string | null;
  issueId: string | null;
  commentId: string | null;
  uploaderId: string;
  createdAt: string;
}

export interface BundleRun {
  id: string;
  publicId: string;
  issueId: string;
  actorId: string | null;
  status: string;
  phase: string | null;
  summary: string | null;
  externalUrl: string | null;
  commitSha: string | null;
  prNumber: number | null;
  startedAt: string;
  completedAt: string | null;
  updatedAt: string;
}

export interface BundleEvidence {
  id: string;
  issueId: string;
  runId: string | null;
  actorId: string | null;
  kind: string;
  url: string;
  summary: string | null;
  createdAt: string;
  retractedAt: string | null;
}

export interface BundleRunsEvidence {
  runs: BundleRun[];
  evidence: BundleEvidence[];
}

export interface InvoluteBundlePayload {
  manifest: BundleManifest;
  teams: BundleTeam[];
  states: BundleWorkflowState[];
  labels: BundleLabel[];
  users: BundleUser[];
  fieldDefinitions: BundleFieldDefinition[];
  issues: BundleIssue[];
  links: BundleLink[];
  comments: BundleComment[];
  attachments: BundleAttachment[];
  runsEvidence?: BundleRunsEvidence;
}

export interface BundleValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Sanitize an attachment filename into a deterministic bundle relative path.
 */
export function buildAttachmentBundlePath(id: string, filename: string): string {
  const safeName = filename
    .replace(/[/\\]/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 120);
  return `attachments/${id}-${safeName || 'file'}`;
}

/**
 * Validate an InvoluteBundle v1 payload structure and manifest counts.
 */
export function validateBundlePayload(payload: unknown): BundleValidationResult {
  const errors: string[] = [];
  if (!payload || typeof payload !== 'object') {
    return { valid: false, errors: ['Bundle payload must be an object.'] };
  }
  const b = payload as Partial<InvoluteBundlePayload>;
  if (!b.manifest || typeof b.manifest !== 'object') {
    errors.push('Missing manifest.');
  } else {
    if (b.manifest.schemaVersion !== INVOLUTE_BUNDLE_SCHEMA_VERSION) {
      errors.push(`Unsupported schemaVersion: ${String(b.manifest.schemaVersion)}. Expected 1.`);
    }
    if (!b.manifest.exportedAt || Number.isNaN(Date.parse(b.manifest.exportedAt))) {
      errors.push('manifest.exportedAt must be a valid ISO timestamp.');
    }
    if (b.manifest.since !== null && Number.isNaN(Date.parse(b.manifest.since))) {
      errors.push('manifest.since must be null or a valid ISO timestamp.');
    }
    if (!b.manifest.scope || (b.manifest.scope.kind !== 'team' && b.manifest.scope.kind !== 'subtree')) {
      errors.push('manifest.scope.kind must be "team" or "subtree".');
    }
  }

  const requiredArrays: Array<keyof InvoluteBundlePayload> = [
    'teams',
    'states',
    'labels',
    'users',
    'fieldDefinitions',
    'issues',
    'links',
    'comments',
    'attachments',
  ];
  for (const key of requiredArrays) {
    if (!Array.isArray(b[key])) {
      errors.push(`Missing or invalid array: ${key}.`);
    }
  }

  const arraysPresent = requiredArrays.every((key) => Array.isArray(b[key]));
  if (b.manifest?.counts && arraysPresent) {
    const c = b.manifest.counts;
    if (c.issues !== b.issues!.length) errors.push(`Count mismatch for issues: manifest=${c.issues}, actual=${b.issues!.length}.`);
    if (c.links !== b.links!.length) errors.push(`Count mismatch for links: manifest=${c.links}, actual=${b.links!.length}.`);
    if (c.comments !== b.comments!.length) errors.push(`Count mismatch for comments: manifest=${c.comments}, actual=${b.comments!.length}.`);
    if (c.attachments !== b.attachments!.length) errors.push(`Count mismatch for attachments: manifest=${c.attachments}, actual=${b.attachments!.length}.`);
    if (c.fieldDefinitions !== b.fieldDefinitions!.length) {
      errors.push(`Count mismatch for fieldDefinitions: manifest=${c.fieldDefinitions}, actual=${b.fieldDefinitions!.length}.`);
    }
  }

  // Ensure deprecated legacy Project table field is never leaked into BundleIssue
  if (Array.isArray(b.issues)) {
    for (const issue of b.issues) {
      if ('projectId' in (issue as unknown as Record<string, unknown>)) {
        errors.push(`Issue ${issue.identifier ?? issue.id} must not include deprecated legacy projectId.`);
        break;
      }
    }
  }

  return { valid: errors.length === 0, errors };
}
