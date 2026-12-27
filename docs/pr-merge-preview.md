# PR merge preview

The advisory workflow runs on the default branch after a pull request's CI run finishes.
Open **Actions → PR merge preview → Summary** for the decision, PR number, evaluated head SHA,
CI run ID, change counts and reasons. A successful workflow means the preview ran.
Both ELIGIBLE and MANUAL still require a person to decide whether to merge.
The workflow has read access only. It does not accept work or change branch protection.

## Running the trial

Use the existing `bug` label for a confirmed defect. A repository maintainer can create
two additional labels for this trial. Apply `low-risk` after confirming the fix restores
existing behavior without changing permissions, shared behavior or business rules.
Apply `tested` after verifying the affected environment and recording the result in the PR.
Remove these labels when the scope or test evidence changes. Labels are human declarations
and can persist across pushes. They never authorize a merge. Missing labels yield MANUAL.

Version web-bug-v1 only considers same-repository, open, mergeable, non-draft PRs to main,
with at most eight files and 300 added plus deleted lines. The trial covers ordinary
route components and styles. It excludes sensitive filenames, deleted files, missing
patches and moves from outside the allowed paths. Block or urgency labels such as
`do-not-merge` and `P0` override positive labels. Review the actual diff for semantic risks
even when the filenames look safe.

CI must be successful on the current head. All expected jobs, including each test shard,
must succeed. Update the required job list and tests together with any CI matrix change.
Incomplete results, an ambiguous PR, unavailable data or a changed head require review.
A failed preview is never a positive decision.

The report is a snapshot. After a label edit, draft change or other metadata update,
use **Actions → PR merge preview → Run workflow** on main and enter the numeric CI run ID
from the CI run URL. After a push, wait for the new CI run. Always compare the reported
SHA to the current PR before acting.

## Local validation

Run `node --test scripts/pr-merge-preview.test.mjs` with Node 22 or later.
To read a real CI run from a trusted checkout with the GitHub CLI signed in, run

```sh
GITHUB_REPOSITORY=fakechris/Involute GH_TOKEN="$(gh auth token)" node scripts/pr-merge-preview.mjs <run-id>
```

Replace `<run-id>` with the numeric CI run ID. Historical closed PRs produce MANUAL.
