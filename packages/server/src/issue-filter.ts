import type { CommitmentStatus, Prisma, WorkflowStateType, WorkKind } from '@prisma/client';

export interface StringComparatorInput {
  eq?: string | null;
  in?: string[] | null;
  nin?: string[] | null;
  isNull?: boolean | null;
}

export interface BooleanComparatorInput {
  eq?: boolean | null;
}

export interface IntComparatorInput {
  eq?: number | null;
}

export interface DateTimeComparatorInput {
  gte?: Date | null;
}

export interface TeamFilterInput {
  key?: StringComparatorInput | null;
}

export interface WorkflowStateFilterRefInput {
  name?: StringComparatorInput | null;
  type?: { eq?: WorkflowStateType | null } | null;
}

export interface UserFilterRefInput {
  isMe?: BooleanComparatorInput | null;
}

export interface IssueLabelFilterRefInput {
  name?: StringComparatorInput | null;
}

export interface IssueLabelRelationFilterInput {
  every?: IssueLabelFilterRefInput | null;
  some?: IssueLabelFilterRefInput | null;
}

export interface IssueFilterInput {
  includeSuperseded?: boolean | null;
  and?: IssueFilterInput[] | null;
  text?: string | null;
  stateIds?: string[] | null;
  assigneeIds?: string[] | null;
  labelIds?: string[] | null;
  assignee?: UserFilterRefInput | null;
  commitmentStatus?: CommitmentStatus | null;
  kind?: WorkKind | null;
  labels?: IssueLabelRelationFilterInput | null;
  priority?: IntComparatorInput | null;
  repository?: StringComparatorInput | null;
  state?: WorkflowStateFilterRefInput | null;
  team?: TeamFilterInput | null;
  updatedAt?: DateTimeComparatorInput | null;
  /** An item (identifier or id) and everything below it; resolved to `ids` by resolveUnderFilter. */
  under?: string | null;
  /** Not in the API: what `under` covers. */
  ids?: string[];
}

/** `1979` or `INV-1979`: a person looking for one item by its number. */
const IDENTIFIER_QUERY = /^(?:[A-Za-z]+-)?\d+$/;

/** Whether this filter, or any filter it is ANDed with, looks an item up by its number. */
function searchesIdentifier(filter: IssueFilterInput | null | undefined): boolean {
  const text = filter?.text?.trim();
  return Boolean(text && IDENTIFIER_QUERY.test(text)) || (filter?.and ?? []).some(searchesIdentifier);
}

export function buildIssueWhere(
  filter: IssueFilterInput | null | undefined,
  viewerId: string | null,
  identifierSearch = searchesIdentifier(filter),
): Prisma.IssueWhereInput | undefined {
  const clauses: Prisma.IssueWhereInput[] = [];
  const text = filter?.text?.trim();
  // Lists hide tasks merged into a delivery package (INV-941), and only those: the
  // approved merge marks them (INV-2005). An item marked as replaced by other work
  // (INV-1498), or linked DUPLICATE_OF by a person or an agent, stays listed until a
  // person closes it (INV-1515). Searching for an item by its number finds it either way.
  if (filter?.commitmentStatus && !filter.includeSuperseded && !identifierSearch) {
    clauses.push({ OR: [{ supersededById: null }, { deliveryMergedAt: null }] });
  }
  if (text) {
    if (/^\d+$/.test(text)) {
      // The numeric part starts immediately after the team prefix.
      clauses.push({ identifier: { contains: `-${text}` } });
    } else {
      const contains = { contains: text, mode: 'insensitive' as const };
      clauses.push({ OR: [
        { identifier: contains }, { title: contains }, { description: contains },
        { parent: { is: { OR: [{ title: contains }, { identifier: contains }] } } },
        { project: { is: { name: contains } } },
        // The repository is where a project's name (e.g. meituan_analyse)
        // often only lives; issues whose title is Chinese must still be found.
        { repository: contains },
      ] });
    }
  }
  if (filter?.ids) clauses.push({ id: { in: filter.ids } });
  if (filter?.stateIds?.length) clauses.push({ stateId: { in: filter.stateIds } });
  if (filter?.assigneeIds?.length) {
    clauses.push({ OR: [
      { assigneeId: { in: filter.assigneeIds.filter((id) => id !== 'unassigned') } },
      ...(filter.assigneeIds.includes('unassigned') ? [{ assigneeId: null }] : []),
    ] });
  }
  for (const id of filter?.labelIds ?? []) clauses.push({ labels: { some: { id } } });

  if (filter?.and) {
    for (const nestedFilter of filter.and) {
      const nestedWhere = buildIssueWhere(nestedFilter, viewerId, identifierSearch || searchesIdentifier(nestedFilter));

      if (nestedWhere) {
        clauses.push(nestedWhere);
      }
    }
  }

  const teamKey = filter?.team?.key?.eq;

  if (teamKey !== undefined && teamKey !== null) {
    clauses.push({
      team: {
        is: {
          key: teamKey,
        },
      },
    });
  }

  const stateType = filter?.state?.type?.eq;

  if (stateType !== undefined && stateType !== null) {
    clauses.push({ state: { is: { type: stateType } } });
  }

  const stateName = filter?.state?.name?.eq;

  if (stateName !== undefined && stateName !== null) {
    clauses.push({
      state: {
        is: {
          name: stateName,
        },
      },
    });
  }

  const assigneeIsMe = filter?.assignee?.isMe?.eq;

  if (assigneeIsMe === true) {
    clauses.push(
      viewerId
        ? {
            assigneeId: viewerId,
          }
        : {
            id: {
              in: [],
            },
          },
    );
  } else if (assigneeIsMe === false && viewerId) {
    clauses.push({
      NOT: {
        assigneeId: viewerId,
      },
    });
  }

  const someLabelNames = filter?.labels?.some?.name?.in;

  if (someLabelNames !== undefined && someLabelNames !== null) {
    clauses.push({
      labels: {
        some: {
          name: {
            in: someLabelNames,
          },
        },
      },
    });
  }

  const excludedLabelNames = filter?.labels?.every?.name?.nin;

  if (excludedLabelNames !== undefined && excludedLabelNames !== null) {
    clauses.push({
      labels: {
        every: {
          name: {
            notIn: excludedLabelNames,
          },
        },
      },
    });
  }

  if (filter?.kind) {
    clauses.push({
      kind: filter.kind,
    });
  }

  if (filter?.commitmentStatus) {
    clauses.push({
      commitmentStatus: filter.commitmentStatus,
    });
  }

  const priorityEq = filter?.priority?.eq;

  if (priorityEq !== undefined && priorityEq !== null) {
    clauses.push({
      priority: priorityEq,
    });
  }

  const repositoryEq = filter?.repository?.eq;

  if (repositoryEq !== undefined && repositoryEq !== null) {
    clauses.push({
      repository: repositoryEq,
    });
  }

  const repositoryIn = filter?.repository?.in;

  if (repositoryIn !== undefined && repositoryIn !== null) {
    clauses.push({
      repository: {
        in: repositoryIn,
      },
    });
  }

  const repositoryNin = filter?.repository?.nin;

  if (repositoryNin !== undefined && repositoryNin !== null) {
    clauses.push({
      repository: {
        notIn: repositoryNin,
      },
    });
  }

  const repositoryIsNull = filter?.repository?.isNull;

  if (repositoryIsNull === true) {
    clauses.push({
      repository: null,
    });
  } else if (repositoryIsNull === false) {
    clauses.push({
      repository: {
        not: null,
      },
    });
  }

  const updatedAtGte = filter?.updatedAt?.gte;

  if (updatedAtGte) {
    clauses.push({
      updatedAt: {
        gte: updatedAtGte,
      },
    });
  }

  if (clauses.length === 0) {
    return undefined;
  }

  if (clauses.length === 1) {
    return clauses[0];
  }

  return {
    AND: clauses,
  };
}
