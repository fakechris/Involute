import { gql } from '@apollo/client';

// Everything a candidate card shows and commits with; shared by Candidates and Needs you (INV-1092).
export const CANDIDATE_WORK_FIELDS = gql`
  fragment CandidateWorkFields on Issue {
    id
    identifier
    title
    description
    commitmentStatus
    hasPendingDeliveryChange
    commitBlockers {
      code
      message
    }
    # The card edits required fields before commit (INV-1505); without these it could not clear MISSING_FIELDS (INV-2193).
    attributes
    fieldDefinitions { key label description type required searchable defaultValue options { value label archived } }
    kind
    revision
    outcome
    scope
    constraints
    acceptance
    verification
    repository
    snoozedUntil
    source
    priority
    labels {
      nodes {
        id
        name
      }
    }
    createdAt
    parent {
      id
      identifier
      title
      kind
    }
    dependencyHints
    viewerCanWrite
    # A research candidate's report is a private file; whoever commits it opens it from the card (INV-2482).
    attachments {
      id
      filename
      mimeType
      size
      url
    }
    team {
      id
      key
    }
    assignee {
      id
      name
      email
      actorKind
    }
    proposedByActor {
      id
      name
      email
      handle
      actorKind
      owner {
        id
        name
        email
        actorKind
      }
    }
    state {
      id
      name
      type
      position
    }
  }
`;

export const CANDIDATES_PAGE_QUERY = gql`
  query CandidatesPage($first: Int!, $after: String, $filter: IssueFilter, $teamFilter: TeamFilter, $query: String) {
    candidateSummary(teamFilter: $teamFilter) {
      totalCount
      noRepositoryCount
      projects {
        repository
        totalCount
      }
    }
    teams(filter: $teamFilter) {
      nodes {
        id
        key
        name
        issueCount
        states {
          nodes {
            id
            name
            type
          }
        }
        memberships {
          nodes {
            id
            user {
              id
              name
              email
              actorKind
            }
          }
        }
      }
    }
    issues(first: $first, after: $after, filter: $filter, query: $query) {
      nodes {
        ...CandidateWorkFields
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
  ${CANDIDATE_WORK_FIELDS}
`;

// Which projects have work waiting in Review, for the project switcher (INV-1076).
export const IN_REVIEW_PROJECTS_QUERY = gql`
  query InReviewProjects($filter: IssueFilter, $query: String) {
    issues(first: 200, filter: $filter, query: $query) {
      nodes {
        id
        repository
      }
      pageInfo {
        hasNextPage
      }
    }
  }
`;

export const IN_REVIEW_PAGE_QUERY = gql`
  query InReviewPage($first: Int!, $after: String, $filter: IssueFilter, $query: String) {
    issues(first: $first, after: $after, filter: $filter, query: $query) {
      nodes {
        id
        deliveryRootId
        identifier
        title
        description
        commitmentStatus
        kind
        revision
        outcome
        scope
        constraints
        acceptance
        verification
        repository
        attributes
        fieldDefinitions { key label description type required searchable defaultValue options { value label archived } }
        pendingContractAmendment {
          id
        }
        autoAccept {
          outcome
          reasons
          accepted
          createdAt
        }
        reviewWait {
          since
          waitMs
          overdue
        }
        createdAt
        viewerCanWrite
        team {
          id
          key
        }
        assignee {
          id
          name
          email
          actorKind
        }
        state {
          id
          name
          type
          position
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

// The /graph page (INV-681): pick a project, then read its whole work graph
// in one request resolved server-side, instead of paging issues and
// filtering them in the browser.
export const GRAPH_PROJECTS_QUERY = gql`
  query GraphProjects($teamFilter: TeamFilter) {
    projectSummary(teamFilter: $teamFilter) {
      totalCount
      projects {
        repository
        name
        identifier
        totalCount
      }
      projectsWithoutRepository {
        identifier
        name
        totalCount
      }
    }
  }
`;

export const PROJECT_WORK_GRAPH_QUERY = gql`
  query ProjectWorkGraph($project: String!, $includeCandidates: Boolean) {
    workGraph(project: $project, includeCandidates: $includeCandidates) {
      repository
      truncated
      root {
        id
        identifier
        title
      }
      nodes {
        id
        identifier
        title
        kind
        commitmentStatus
        state {
          id
          name
          type
        }
        assignee {
          id
          name
        }
      }
      externalNodes {
        id
        identifier
        title
        kind
        commitmentStatus
        state {
          id
          name
          type
        }
        assignee {
          id
          name
        }
      }
      edges {
        id
        type
        fromId
        toId
      }
    }
  }
`;

// One item's neighbourhood (INV-1496): the chain above it, its children, its
// siblings and the BLOCKS chain around it. `depth` is how many BLOCKS steps
// the read may follow from the focus; the client asks again when the reader
// widens the lens.
export const ISSUE_GRAPH_QUERY = gql`
  query IssueGraph($id: String!, $depth: Int) {
    issueGraph(id: $id, depth: $depth) {
      truncated
      omitted {
        siblings
        children
        blockers
        dependents
        ancestors
        rollups
      }
      focus {
        id
        identifier
        title
        kind
        commitmentStatus
        updatedAt
        state {
          id
          name
          type
        }
        assignee {
          id
          name
        }
      }
      nodes {
        id
        identifier
        title
        kind
        commitmentStatus
        updatedAt
        state {
          id
          name
          type
        }
        assignee {
          id
          name
        }
      }
      ancestors {
        id
        identifier
        title
        kind
        commitmentStatus
        updatedAt
        state {
          id
          name
          type
        }
        assignee {
          id
          name
        }
      }
      edges {
        id
        type
        fromId
        toId
      }
      rollups {
        id
        identifier
        title
        kind
        total
        completed
        inProgress
        blocked
        canceled
      }
    }
  }
`;

// The Timeline view needs the graph and the audit trail together. Two queries
// meant the server resolved the whole project twice (INV-1445), so the timeline
// view reads both in one request; the outline and dependency views keep the
// lighter document that carries no audit trail.
export const PROJECT_WORK_GRAPH_TIMELINE_QUERY = gql`
  query ProjectWorkGraphTimeline($project: String!, $includeCandidates: Boolean) {
    workGraph(project: $project, includeCandidates: $includeCandidates) {
      repository
      truncated
      root {
        id
        identifier
        title
      }
      nodes {
        id
        identifier
        title
        kind
        commitmentStatus
        state {
          id
          name
          type
        }
        assignee {
          id
          name
        }
      }
      externalNodes {
        id
        identifier
        title
        kind
        commitmentStatus
        state {
          id
          name
          type
        }
        assignee {
          id
          name
        }
      }
      edges {
        id
        type
        fromId
        toId
      }
      timeline {
        workId
        committedAt
        startedAt
        reviewAt
        completedAt
        canceledAt
        history
        transitions {
          at
          stateName
          stateType
        }
      }
      cycles {
        id
        name
        number
        startsAt
        endsAt
      }
    }
  }
`;

export const WORK_CONTEXT_PAGE_QUERY = gql`
  query WorkContextPage($id: String!) {
    workContext(id: $id) {
      work {
        viewerCanWrite
        deliveryRootId
        agentRequests(first: 200) {
          id
          state
          presence
          deadlineAt
          hopCount
          handoff { baseCommit inputs allowedActions acceptance exceededActions }
          rootRequestId
          handedOffFromId
          failureReason
          answeredCommentId
          body
          requestedByActor { id name handle actorKind }
          targetActor { id name handle actorKind }
        }
        labels {
          nodes {
            id
            name
          }
        }
        id
        identifier
        title
        description
        kind
        commitmentStatus
        revision
        pendingContractAmendment {
          id
          reason
          stale
          proposedByClaimant
          createdAt
          proposedBy {
            id
            name
            email
          }
          changes {
            field
            before
            after
          }
        }
        outcome
        scope
        constraints
        acceptance
        verification
        repository
        repositoryProvider
        repositoryHost
        contractDigest
        state {
          id
          name
          type
          position
        }
        team {
          id
          key
          name
        }
        assignee {
          id
          name
          email
        }
      }
      ancestors {
        id
        identifier
        title
      }
      blockedBy {
        id
        identifier
        title
      }
      blocks {
        id
        identifier
        title
      }
      claim {
        leaseUntil
        executionId
        createdAt
        actor {
          id
          name
          email
        }
      }
      runs {
        executionId
        executionRevokedAt
        id
        publicId
        actorId
        claimId
        baseRevision
        status
        phase
        summary
        actor { id name handle actorKind }
        externalUrl
        startedAt
        endedAt
        lastActivityAt
        staleNotifiedAt
        presence
        followups { identifiers noneReason }
        scheduleRound
        repository
        commitSha
        noCommitReason
        pullRequestNumber
        contractRevision
      }
      evidence {
        id
        actorId
        runId
        kind
        url
        summary
        createdAt
        retractedAt
        retractReason
        retractedBy { id name handle }
        supersededByWork { id identifier }
        verifications { id status failureCode observedAt }
      }
      reviewDecisions {
        id
        decision
        reason
        fromRevision
        toRevision
        createdAt
        reviewer { id name email }
        run { id publicId status startedAt endedAt }
      }
      audits {
        id
        revision
        actorKind
        surface
        reason
        sessionId
        claimGeneration
        createdAt
        actor {
          id
          name
          email
          handle
          actorKind
        }
        receipt {
          id
          reasoning
          runtime
          sessionId
          contractRevision
          createdAt
          actor { id name handle }
          evidence { kind ref version digest excerpt preserved }
          inputs { kind ref version digest excerpt preserved }
        }
      }
    }
  }
`;

/** What a person reads beside the work context before deciding finished work: the conversation, what blocks it, its pull requests. */
export const FINISHED_WORK_QUERY = gql`
  query FinishedWork($id: String!, $after: String) {
    issue(id: $id) {
      id
      viewerCanWrite
      openBlockers {
        id
        identifier
        title
      }
      pullRequests {
        repository
        number
        url
        title
        state
        mergeSha
        updatedAt
      }
      comments(first: 100, after: $after, orderBy: createdAt) {
        nodes {
          id
          body
          createdAt
          user {
            id
            name
            email
          }
          mentions {
            id
            actor {
              id
            }
          }
        }
        pageInfo {
          hasNextPage
          endCursor
        }
      }
    }
    # A delivery package takes its parts with it, so its decision is final.
    deliveryContext(id: $id) {
      grant {
        revision
      }
    }
  }
`;

export const WORK_COMMIT_MUTATION = gql`
  mutation WorkCommit($id: String!, $input: WorkCommitInput!) {
    workCommit(id: $id, input: $input) {
      success
      message
      issue {
        id
        identifier
        revision
        commitmentStatus
      }
    }
  }
`;

export const CONTRACT_AMENDMENT_REOPEN_MUTATION = gql`
  mutation ContractAmendmentReopen($input: ContractAmendmentReopenInput!) {
    contractAmendmentReopen(input: $input) {
      success
      message
    }
  }
`;

export const WORK_UNCOMMIT_MUTATION = gql`
  mutation WorkUncommit($id: String!, $expectedRevision: Int!) {
    workUncommit(id: $id, expectedRevision: $expectedRevision) {
      success
      message
      issue {
        id
        identifier
        revision
        commitmentStatus
      }
    }
  }
`;

export const WORK_REJECT_MUTATION = gql`
  mutation WorkReject($id: String!, $input: WorkRejectInput!) {
    workReject(id: $id, input: $input) {
      success
      message
      issue {
        id
        identifier
        revision
        commitmentStatus
      }
    }
  }
`;

export const WORK_REVIEW_MUTATION = gql`
  mutation WorkReview($id: String!, $input: WorkReviewInput!) {
    workReview(id: $id, input: $input) {
      success
      message
      issue {
        id
        identifier
        revision
      }
      undoStateId
      decision {
        id
        decision
      }
    }
  }
`;

export const WORK_LINK_MUTATION = gql`
  mutation WorkLink($fromId: String!, $toId: String!, $type: WorkLinkType!) {
    workLink(fromId: $fromId, toId: $toId, type: $type) {
      success
      message
      link {
        id
        type
      }
    }
  }
`;

/**
 * Closing a proposal as a duplicate needs to know how the proposal ended up.
 * No other link asks for that: the answer goes into the cache, where a newer
 * revision under older text lets the next save pass over an agent's edit.
 */
export const CLOSE_AS_DUPLICATE_MUTATION = gql`
  mutation CloseAsDuplicate($fromId: String!, $toId: String!, $expectedRevision: Int!) {
    workLink(fromId: $fromId, toId: $toId, type: DUPLICATE_OF, expectedRevision: $expectedRevision) {
      success
      message
      link {
        id
        type
        from {
          id
          revision
          commitmentStatus
        }
        to {
          id
          identifier
        }
      }
    }
  }
`;

export const ISSUE_SNOOZE_MUTATION = gql`
  mutation IssueSnooze($id: String!, $input: IssueUpdateInput!) {
    issueUpdate(id: $id, input: $input) {
      success
      issue {
        id
        revision
        snoozedUntil
      }
    }
  }
`;

// Where a candidate can be placed before commit (INV-719): committed containers
// in the candidate's repository, fetched per kind so a large project's issues
// cannot crowd them out of one page.
export const PLACEMENT_OPTIONS_QUERY = gql`
  query PlacementOptions($repository: String, $under: String) {
    projects: issues(first: 20, filter: { repository: { eq: $repository }, under: $under, kind: PROJECT, commitmentStatus: COMMITTED }) {
      nodes {
        id
        identifier
        title
        kind
      }
    }
    milestones: issues(first: 200, filter: { repository: { eq: $repository }, under: $under, kind: MILESTONE, commitmentStatus: COMMITTED }) {
      nodes {
        id
        identifier
        title
        kind
        state {
          type
        }
      }
    }
    epics: issues(first: 200, filter: { repository: { eq: $repository }, under: $under, kind: EPIC, commitmentStatus: COMMITTED }) {
      nodes {
        id
        identifier
        title
        kind
        state {
          type
        }
      }
    }
  }
`;

// Work-graph hygiene for one team (INV-721): what falls short of norm v1.
export const WORK_HYGIENE_QUERY = gql`
  query WorkHygiene($teamKey: String!) {
    workHygiene(teamKey: $teamKey) {
      unplacedCount
      unplaced {
        id
        identifier
        title
        kind
        repository
      }
      unlinkedMentionCount
      unlinkedMentions {
        from {
          id
          identifier
          title
        }
        to {
          id
          identifier
          title
        }
      }
      dependencyWithoutBlocksCount
      dependencyWithoutBlocks {
        from {
          id
          identifier
          title
        }
        to {
          id
          identifier
          title
        }
      }
      researchWithoutDownstreamCount
      researchWithoutDownstream {
        id
        identifier
        title
        repository
      }
      researchClosableCount
      researchClosable {
        id
        identifier
        title
        repository
      }
      researchWithoutAttachmentCount
      researchWithoutAttachment {
        id
        identifier
        title
        repository
      }
      reviewWithoutDeliveryLinksCount
      reviewWithoutDeliveryLinks {
        id
        identifier
        title
        repository
      }
      overdueFollowUpCount
      overdueFollowUps {
        id
        identifier
        title
        repository
      }
      incidentsWithoutDownstreamCount
      incidentsWithoutDownstream {
        id
        identifier
        title
        severity
      }
      incidentsWithoutPostmortemCount
      incidentsWithoutPostmortem {
        id
        identifier
        title
        severity
      }
    }
  }
`;

// Saved views on the server (INV-1005): the state travels as JSON text.
// Who GraphQL says is signed in, for keeping saved views in token sign-in mode (INV-2157).
export const SAVED_VIEWS_ACCOUNT_QUERY = gql`
  query SavedViewsAccount {
    viewer {
      id
    }
  }
`;

export const SAVED_VIEWS_QUERY = gql`
  query SavedViews($teamKey: String!) {
    savedViews(teamKey: $teamKey) {
      id
      teamId
      ownerId
      name
      kind
      visibility
      stateJson
      updatedAt
    }
  }
`;

export const SAVED_VIEW_UPSERT_MUTATION = gql`
  mutation SavedViewUpsert($input: SavedViewInput!) {
    savedViewUpsert(input: $input) {
      success
      message
      view {
        id
        name
        kind
        visibility
        ownerId
        stateJson
      }
    }
  }
`;

export const SAVED_VIEW_DELETE_MUTATION = gql`
  mutation SavedViewDelete($id: ID!) {
    savedViewDelete(id: $id) {
      success
      message
      id
    }
  }
`;

// A person marks evidence as wrongly attached (INV-598); exposed in the UI by INV-790.
export const EVIDENCE_RETRACT_MUTATION = gql`
  mutation EvidenceRetract($input: EvidenceRetractInput!) {
    evidenceRetract(input: $input) {
      success
      message
    }
  }
`;

// Rejected work, for people to review and restore (INV-792).
export const REJECTED_WORK_QUERY = gql`
  query RejectedWork($filter: IssueFilter) {
    issues(first: 100, filter: $filter) {
      nodes {
        id
        identifier
        title
        kind
        repository
        updatedAt
        revision
        rejectionReason
      }
    }
  }
`;

export const WORK_RESTORE_MUTATION = gql`
  mutation WorkRestore($id: String!, $reason: String!, $expectedRevision: Int!) {
    workRestore(id: $id, reason: $reason, expectedRevision: $expectedRevision) {
      success
      message
      issue { id revision }
    }
  }
`;

// Free-text search across every readable item (INV-925); same as MCP work_search.
export const WORK_SEARCH_QUERY = gql`
  query WorkSearch($query: String!, $first: Int, $iql: String, $repository: String) {
    search(query: $query, first: $first, iql: $iql, repository: $repository) {
      matchedField
      snippet
      commentId
      attachmentFilename
      issue {
        id
        identifier
        title
        state {
          id
          name
          type
        }
        team {
          id
          key
        }
      }
    }
  }
`;

// What the work references in prose point at (INV-1466): the card a reader
// sees when they hover a reference, and the item a click lands on.
export const WORK_PREVIEWS_QUERY = gql`
  query WorkPreviews($identifiers: [String!]!) {
    issuePreviews(identifiers: $identifiers) {
      id
      reference
      identifier
      title
      stateName
      stateType
      commitmentStatus
      priority
      kind
      repository
      teamKey
      typeLabel
      excerpt
      updatedAt
    }
  }
`;

// Label choices for the search page's filter (INV-926).
export const SEARCH_LABELS_QUERY = gql`
  query SearchLabels {
    issueLabels {
      nodes {
        id
        name
      }
    }
  }
`;

// What the signed-in person is waiting to decide (INV-1091/1092). The work
// carries the candidate fields so a candidate is committed from the queue
// with the same card as on Candidates; teams give the card its owners and states.
export const ATTENTION_PAGE_QUERY = gql`
  query AttentionPage($first: Int, $after: String) {
    attentionSummary {
      total
      byKind {
        kind
        count
        oldestSince
      }
    }
    handledForYou(days: 7) {
      id
      gate
      reason
      at
      policyVersion
      amendmentId
      undone
      reversible
      work { id identifier title revision team { id } }
    }
    attention(first: $first, after: $after) {
      nodes {
        id
        kind
        subjectId
        actions
        reason
        since
        groupKey
        group {
          id
          identifier
          title
          kind
        }
        overdue
        unblocked
        reversibleReviewRevision
        wouldBeAutomatic
        waitingOn {
          id
          identifier
          title
        }
        work {
          ...CandidateWorkFields
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
    teams {
      nodes {
        id
        key
        states {
          nodes {
            id
            name
            type
          }
        }
        memberships {
          nodes {
            id
            user {
              id
              name
              email
              actorKind
            }
          }
        }
      }
    }
  }
  ${CANDIDATE_WORK_FIELDS}
`;

// The Needs you count in the sidebar: the only number in the app (INV-1093).
export const ATTENTION_SUMMARY_QUERY = gql`
  query AttentionSummary {
    attentionSummary {
      total
    }
  }
`;

/** What waits on the viewer, by work: a page about one item links to its decision (INV-1092). */
export const WAITING_DECISIONS_QUERY = gql`
  query WaitingDecisions($after: String) {
    attention(first: 200, after: $after) {
      nodes {
        id
        kind
        work {
          id
          identifier
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }
`;

/** What an address in Needs you is about when nothing waits there any more. */
export const DECIDED_WORK_QUERY = gql`
  query DecidedWork($id: String!, $question: Boolean!) {
    issue(id: $id) @skip(if: $question) { ...DecidedIssue }
    attentionQuestion(id: $id) @include(if: $question) {
      body
      work { ...DecidedIssue }
      replies { id body }
    }
  }
  fragment DecidedIssue on Issue {
    id
    identifier
    title
    state {
      id
      name
      type
    }
    assignee {
      id
      name
      email
    }
  }
`;

/** Set or replace the schedule on an item (INV-1582); a person's action. */
export const WORK_SCHEDULE_SET_MUTATION = gql`
  mutation WorkScheduleSet($input: WorkScheduleSetInput!) {
    workScheduleSet(input: $input) {
      success
      message
      schedule { id cron timezone active nextRunAt lastFiredAt round missedRounds agent { id name handle } }
    }
  }
`;

/** Remove the schedule from an item (INV-1582). */
export const WORK_SCHEDULE_CLEAR_MUTATION = gql`
  mutation WorkScheduleClear($workId: String!) {
    workScheduleClear(workId: $workId) {
      success
      message
      cleared
    }
  }
`;
