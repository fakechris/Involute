import { resolutionLabel } from '../components/CloseReasonDialog';
import type { IssueSummary, IssueUpdateMutationVariables } from '../board/types';
import { t, type PlainMessageKey } from '../i18n';

/**
 * One gesture's field edits, recorded for the session undo stack (INV-839).
 * A patch is whatever the gesture sent to issueUpdate; its reverse is the
 * same keys with the values the issue had before. Both carry the names a
 * toast needs, so undo can say "INV-12 priority set to High" without
 * looking anything up later.
 */
export type IssueFieldPatch = Omit<IssueUpdateMutationVariables['input'], 'expectedRevision'> & { snoozedUntil?: string | null };

export interface FieldUndoChange {
  issueId: string;
  identifier: string;
  /** What the gesture wrote. */
  after: IssueFieldPatch;
  /** What to write to take it back. */
  before: IssueFieldPatch;
  /** Revision after this gesture; the reverse write sends it as expectedRevision. */
  revision: number;
  /** "priority set to High" — how the gesture reads when undone/redone. */
  summary: string;
  reverseSummary: string;
}

export interface FieldNames {
  stateName?: (id: string) => string | undefined;
  userName?: (id: string | null) => string | undefined;
  labelNames?: (ids: string[]) => string[];
}

const PRIORITY_NAMES: Record<number, PlainMessageKey> = {
  0: 'priority.none',
  1: 'priority.urgent',
  2: 'priority.high',
  3: 'priority.medium',
  4: 'priority.low',
};

/** The patch's keys, read from the issue as it was before the gesture. */
export function beforePatch(issue: IssueSummary, after: IssueFieldPatch): IssueFieldPatch {
  const before: IssueFieldPatch = {};
  for (const key of Object.keys(after) as Array<keyof IssueFieldPatch>) {
    switch (key) {
      case 'stateId': before.stateId = issue.state.id; break;
      case 'priority': before.priority = issue.priority; break;
      case 'severity': before.severity = issue.severity ?? null; break;
      case 'impactStartedAt': case 'detectedAt': case 'mitigatedAt': case 'resolvedAt':
        before[key] = issue[key] ?? null; break;
      case 'reproducibility': before.reproducibility = issue.reproducibility ?? null; break;
      case 'foundInSha': before.foundInSha = issue.foundInSha ?? null; break;
      case 'assigneeId': before.assigneeId = issue.assignee?.id ?? null; break;
      case 'labelIds': before.labelIds = issue.labels.nodes.map((label) => label.id); break;
      case 'title': before.title = issue.title; break;
      case 'description': before.description = issue.description ?? null; break;
      case 'parentId': before.parentId = issue.parent?.id ?? null; break;
      // Moving to another project can change the repository with it, for the work under it too.
      case 'repository':
        before.repository = issue.repository ?? null;
        if (after.cascadeRepository) before.cascadeRepository = true;
        break;
      case 'kind': if (issue.kind) before.kind = issue.kind as NonNullable<IssueFieldPatch['kind']>; break;
      case 'snoozedUntil': before.snoozedUntil = (issue as { snoozedUntil?: string | null }).snoozedUntil ?? null; break;
      // Undoing a cancel reopens the work, which clears its resolution (INV-1118).
      case 'resolution': if (issue.resolution) before.resolution = issue.resolution; break;
      // Only the keys this save touched: undo restores each one, or clears it (INV-1503).
      case 'attributes':
        before.attributes = Object.fromEntries(Object.keys(after.attributes ?? {}).map((field) => [field, issue.attributes?.[field] ?? null]));
        break;
      case 'outcome': case 'scope': case 'constraints': case 'acceptance': case 'verification':
        before[key] = ((issue as unknown as Record<string, unknown>)[key] as string | null | undefined) ?? null; break;
      default: break;
    }
  }
  return before;
}

function describe(patch: IssueFieldPatch, names: FieldNames): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(patch) as Array<[keyof IssueFieldPatch, unknown]>) {
    switch (key) {
      case 'stateId': parts.push(t('issue.undo.movedTo', { state: names.stateName?.(String(value)) ?? t('issue.undo.anotherState') })); break;
      case 'priority': {
        const name = PRIORITY_NAMES[Number(value)];
        parts.push(t('issue.undo.prioritySet', { priority: name ? t(name) : String(value) }));
        break;
      }
      case 'severity': parts.push(value ? t('issue.undo.severitySet', { severity: String(value) }) : t('issue.undo.severityCleared')); break;
      case 'impactStartedAt': parts.push(t('issue.undo.impactStartChanged')); break;
      case 'detectedAt': parts.push(t('issue.undo.detectedChanged')); break;
      case 'mitigatedAt': parts.push(value ? t('issue.undo.mitigationSet') : t('issue.undo.mitigationCleared')); break;
      case 'resolvedAt': parts.push(value ? t('issue.undo.resolutionTimeSet') : t('issue.undo.resolutionTimeCleared')); break;
      case 'reproducibility': parts.push(value ? t('issue.undo.reproducibilitySet', { value: String(value).toLowerCase() }) : t('issue.undo.reproducibilityCleared')); break;
      case 'foundInSha': parts.push(value ? t('issue.undo.foundIn', { sha: String(value).slice(0, 12) }) : t('issue.undo.foundInCleared')); break;
      case 'assigneeId': parts.push(value ? t('issue.undo.assignedTo', { user: names.userName?.(String(value)) ?? t('issue.undo.someone') }) : t('issue.undo.unassigned')); break;
      case 'labelIds': {
        const labels = names.labelNames?.(value as string[]) ?? [];
        parts.push(labels.length ? t('issue.undo.labelsSet', { labels: labels.join(', ') }) : t('issue.undo.labelsCleared'));
        break;
      }
      case 'title': parts.push(t('issue.undo.titleUpdated')); break;
      case 'description': parts.push(t('issue.undo.descriptionUpdated')); break;
      case 'parentId': parts.push(value ? t('issue.undo.movedUnderParent') : t('issue.undo.parentRemoved')); break;
      case 'kind': parts.push(t('issue.undo.kindSet', { kind: String(value) })); break;
      case 'snoozedUntil': parts.push(value ? t('issue.undo.snoozed') : t('issue.undo.unsnoozed')); break;
      case 'resolution': parts.push(t('issue.undo.closedAs', { resolution: resolutionLabel(String(value)) ?? String(value) })); break;
      case 'reason': case 'cascadeRepository': break;
      // Said by the move under another parent that carries it.
      case 'repository': if (!('parentId' in patch)) parts.push(t('issue.undo.fieldUpdated', { field: t('review.page.repository') })); break;
      case 'attributes': parts.push(t('issue.undo.fieldUpdated', { field: Object.keys(value as Record<string, unknown>).join(', ') })); break;
      default: parts.push(t('issue.undo.fieldUpdated', { field: String(key) })); break;
    }
  }
  return parts.join(t('issue.undo.separator')) || t('issue.undo.updated');
}

/** One change entry for a gesture that just saved `after` on `issue`, now at `revision`. */
export function fieldChange(issue: IssueSummary, after: IssueFieldPatch, revision: number, names: FieldNames = {}): FieldUndoChange | null {
  const keys = Object.keys(after).filter((key) => key !== 'cascadeRepository');
  if (keys.length === 0) return null;
  const before = beforePatch(issue, after);
  return {
    issueId: issue.id,
    identifier: issue.identifier,
    after,
    before,
    revision,
    summary: describe(after, names),
    reverseSummary: describe(before, names),
  };
}

export function formatFieldChanges(changes: FieldUndoChange[]): string {
  if (changes.length === 0) return '';
  const ids = changes.map((change) => change.identifier);
  const shown = ids.slice(0, 3);
  const extra = ids.length - shown.length;
  const who = extra > 0 ? t('issue.undo.andMore', { list: shown.join(', '), count: extra }) : shown.join(', ');
  const summaries = [...new Set(changes.map((change) => change.summary))];
  return t('issue.undo.subjectChanged', { who, change: summaries.length === 1 ? summaries[0]! : t('issue.undo.updated') });
}
