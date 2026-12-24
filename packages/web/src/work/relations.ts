import type { IssueRelationEnd, IssueRelationsQueryData, WorkLinkType } from '../board/types';
import { DEFAULT_LOCALE, getLocale, type Locale } from '../i18n/locale';
import { translate, type PlainMessageKey } from '../i18n/messages';

export type RelationDirection = 'outgoing' | 'incoming' | 'either';

/**
 * How a typed link reads from the open issue's side. A link is stored once,
 * `from --type--> to`, so the same edge is "Blocked by" on one end and
 * "Blocking" on the other. CONTAINS is left out: the parent and sub-issues
 * already have their own places in the panel, and removing a CONTAINS edge
 * here would bypass the parent projection.
 */
export const RELATION_GROUPS: ReadonlyArray<{ key: string; labelKey: PlainMessageKey; type: WorkLinkType; direction: RelationDirection }> = [
  { key: 'blocked-by', labelKey: 'relation.blockedBy', type: 'BLOCKS', direction: 'incoming' },
  { key: 'blocking', labelKey: 'relation.blocking', type: 'BLOCKS', direction: 'outgoing' },
  { key: 'related', labelKey: 'relation.related', type: 'RELATED_TO', direction: 'either' },
  { key: 'duplicate-of', labelKey: 'relation.duplicateOf', type: 'DUPLICATE_OF', direction: 'outgoing' },
  { key: 'duplicated-by', labelKey: 'relation.duplicatedBy', type: 'DUPLICATE_OF', direction: 'incoming' },
  { key: 'regressed-by', labelKey: 'relation.regressedBy', type: 'REGRESSED_BY', direction: 'outgoing' },
  { key: 'regressions', labelKey: 'relation.regressions', type: 'REGRESSED_BY', direction: 'incoming' },
  { key: 'derived-from', labelKey: 'relation.derivedFrom', type: 'DERIVED_FROM', direction: 'outgoing' },
  { key: 'derivations', labelKey: 'relation.derivedInto', type: 'DERIVED_FROM', direction: 'incoming' },
  { key: 'discovered-during', labelKey: 'relation.discoveredDuring', type: 'DISCOVERED_DURING', direction: 'outgoing' },
  { key: 'discoveries', labelKey: 'relation.discoveredHere', type: 'DISCOVERED_DURING', direction: 'incoming' },
];

/** Relations a person can add from this issue; `reverse` means the target is the link's `from`. */
export const ADDABLE_RELATIONS: ReadonlyArray<{ key: string; labelKey: PlainMessageKey; type: WorkLinkType; reverse: boolean }> = [
  { key: 'blocked-by', labelKey: 'relation.blockedBy', type: 'BLOCKS', reverse: true },
  { key: 'blocking', labelKey: 'relation.blocking', type: 'BLOCKS', reverse: false },
  { key: 'related', labelKey: 'relation.relatedTo', type: 'RELATED_TO', reverse: false },
  { key: 'duplicate-of', labelKey: 'relation.duplicateOf', type: 'DUPLICATE_OF', reverse: false },
  { key: 'regressed-by', labelKey: 'relation.regressedBy', type: 'REGRESSED_BY', reverse: false },
  { key: 'derived-from', labelKey: 'relation.derivedFrom', type: 'DERIVED_FROM', reverse: false },
  { key: 'discovered-during', labelKey: 'relation.discoveredDuring', type: 'DISCOVERED_DURING', reverse: false },
];

export interface RelationRow {
  linkId: string;
  other: IssueRelationEnd;
}

type RelationLink = NonNullable<NonNullable<IssueRelationsQueryData['issue']>['links']>['nodes'][number];

export interface RelationGroup {
  key: string;
  /** The message that names the group, for code that needs the English words (the undo bar). */
  labelKey: PlainMessageKey;
  label: string;
  type: WorkLinkType;
  rows: RelationRow[];
}

/** The groups of a relation panel, each named in the language the app shows; only those with a row in them. */
export function groupRelations(issueId: string, links: RelationLink[], locale: Locale = getLocale()): RelationGroup[] {
  return RELATION_GROUPS.map((group) => {
    const rows: RelationRow[] = [];
    for (const link of links) {
      if (link.type !== group.type) continue;
      const outgoing = link.from.id === issueId;
      const incoming = link.to.id === issueId;
      if (group.direction === 'outgoing' && outgoing) rows.push({ linkId: link.id, other: link.to });
      else if (group.direction === 'incoming' && incoming) rows.push({ linkId: link.id, other: link.from });
      else if (group.direction === 'either' && (outgoing || incoming)) {
        rows.push({ linkId: link.id, other: outgoing ? link.to : link.from });
      }
    }
    return { key: group.key, labelKey: group.labelKey, label: translate(locale, group.labelKey), type: group.type, rows };
  }).filter((group) => group.rows.length > 0);
}

/** A relation's name in the language the app shows. */
export function relationLabel(relation: { labelKey: PlainMessageKey }, locale: Locale = getLocale()): string {
  return translate(locale, relation.labelKey);
}

/**
 * The undo bar's sentence for a link between two items, as it has always
 * read: English, small words between the two identifiers.
 */
export function relationSummary(self: string, relation: { labelKey: PlainMessageKey }, other: string): string {
  return `${self} ${translate(DEFAULT_LOCALE, relation.labelKey).toLowerCase()} ${other}`;
}

/** Same rule the ready queue applies: a committed blocker that is neither Done nor Canceled. */
export function isOpenBlocker(end: IssueRelationEnd): boolean {
  return (
    (end.commitmentStatus ?? 'COMMITTED') === 'COMMITTED' &&
    end.state?.type !== 'COMPLETED' &&
    end.state?.type !== 'CANCELED'
  );
}
