# Current Status

Last reviewed on 2026-11-24 for the `npm-v0.3.0` release
([release notes](./releases/npm-v0.3.0.md)).

## Summary

Involute is a headless project-state and work-graph kernel that agents call
over MCP, with a web app where people plan, decide and review. The board is a
projection of committed work, not the destination.

It runs in production at <https://involute.lumenopen.com> on one VPS
(`oracle_5`), deployed by immutable `sha-<12>` image from `main`, with a
pre-deploy backup on every deploy and a daily verified backup with tiered
retention. The Involute repository itself, and several others, are tracked in
it day to day by people and agents.

## What is done

### Kernel and agent protocol (M5, K0–K6 and after)

- work graph with stable identifiers, delivery contracts and typed links;
  every committed item has exactly one parent (INV-718)
- propose → commit → claim → run → evidence → In Review → Done, with human
  gates; status is read from the server, never remembered (INV-1245)
- 21 grouped MCP tools at `/mcp` (read-only mirror `/mcp/readonly`), the
  protocol guide from `protocol_get_guide`, machine-readable docs at
  `/llms.txt`
- contract amendments, required acceptance and follow-ups, harness-issued
  branch names, PR traceability alerts and audit, project alias prefixes
- agent identity: profiles, owners, trust levels, push channels, hand-off
  chains, decision receipts
- autonomy policy L0–L3 per team and project
  ([autonomy-policy.md](./autonomy-policy.md))
- delivery packages and external executors
  ([external-executors.md](./external-executors.md)), scheduled rounds

### People's work

- Board, Backlog, Candidates, In Review, Needs you, Activity, Search, Graph,
  Projects, Milestones, Delivery, Bugs, Incidents, Hygiene, Ops and Settings —
  see the [user manual](./manual/README.md)
- bug flow with zero-bug triage, SLA and triage rotation; incident flow with
  severity, impact timestamps, postmortem and follow-up deadlines
- undo for common edits, custom fields, private files, saved views shared with
  the team, work-graph export / import
- one design system and a controlled on-screen vocabulary, both enforced in CI
  ([design-system.md](./design-system.md))

### Access and operations (M1, M2)

- Google OAuth sessions, invite-only sign-in with approved domains, workspace
  roles Admin / Member / Guest, team roles Viewer / Editor / Owner, project
  sharing ([permissions.md](./permissions.md))
- a first-run guide that picks the account system (Google, DingTalk or Feishu) and
  makes the first person who signs in the administrator
  ([permissions.md](./permissions.md) §1.1)
- a deployment that needs nothing prepared: the secrets it signs with are
  generated on first boot, and the account system's application details are
  typed into the first-run guide, so a fresh cluster can be applied and set up
  in the browser (`ops/k8s/involute-lan`)
- per-team GitHub connections through a GitHub App
  ([github-connection.md](./github-connection.md)), webhook intake with
  watermark reconciliation and dead-letter quarantine
- `scripts/deploy-prod.sh` (disk check, backup, rollback, prune), daily
  verified backup timer, restore drill, authenticated smoke
  ([ops.md](./ops.md))
- AIO single container, compose stacks, Ansible playbooks, a private
  Kubernetes deployment (`ops/k8s/involute-private`) and a LAN instance
  reached by IP address with DingTalk sign-in (`ops/k8s/involute-lan`)
- a company-registry route for clusters that cannot reach Docker Hub: the same
  manifests as a kustomize overlay with the registry changed
  (`ops/k8s/involute-lan-harbor`), plus a loader that puts an image into a
  node's docker without `docker pull` (`ops/k8s/involute-lan/load-image.sh`).
  The LAN instance runs from it on a cluster whose nodes cannot pull from
  Docker Hub at all: the mirror the nodes are configured with answers 403 for
  their egress IP, and the daemon's own puller stalls on large blobs where
  `curl` reaches 40 MB/s on the same machine.
- a publish script for that registry (`scripts/publish-harbor.sh`) that mirrors
  the `sha-<12 hex>` tags into the company registry, refuses to push an image
  without `linux/amd64` and reads the registry back for the digests. It runs
  inside the network, not in GitHub Actions: the registry has no public DNS
  record, so GitHub-hosted runners cannot reach it. The Jenkins pipeline that
  calls it is in the repository as well
  (`ops/jenkins/publish-harbor.Jenkinsfile`) and is installed on the company's
  **old** Jenkins (hexin, `http://192.168.0.204:8080`) as the job
  `involute-publish-harbor` with the credential id `harbor-registry`. Measured
  2026-12-22 on that master: the registry is reachable (by name, since the
  host now carries `192.168.0.216 harbor.91jinrong.com` in its `/etc/hosts`),
  so a real push through the job was verified and the digest it reported
  is byte-identical to the Docker Hub one.
- Docker Hub itself is reachable **only from the development machine**. The
  Jenkins master, the Harbor host and the cluster nodes are all blocked from
  it (measured: poisoned names and refused addresses on the master,
  `the registry is unhealthy` when Harbor is asked to fetch from Docker Hub, no
  public entry on the registry, and the company accelerator `dockerhub.azk8s.cn`
  answers 403 and is **not ours to allowlist**). So Harbor is not a shortcut on
  the way to Docker Hub but the **only** registry the cluster can use, and the
  image is built on the development machine and pushed to Harbor from there.
  The price of that route is recorded in `ops/k8s/involute-lan/README.md` §8.4:
  one more machine that has to be awake at build time, the node-side loader
  step stays (no plain `docker pull`), the images built that way are
  `linux/amd64` only, and the manifests must name the Harbor reference.
- The build and the deploy half of that route are in the repository as well:
  `scripts/build-push-harbor.sh --build` builds the image on the development
  machine for `linux/amd64` and pushes it to Harbor (the platform is checked
  before and after the push, the registry is read back, the credential only
  travels through a throwaway docker config), and the job `involute-deploy-lan`
  on the same old Jenkins (`ops/jenkins/deploy-lan.Jenkinsfile`) takes a tag
  from Harbor, loads it onto the node through the loader script and rolls the
  deployment out — the container and the init container together. It runs as
  the namespace-scoped ServiceAccount `involute-deployer` in `involute-lan`
  (read pods, create pods and `pods/exec`, patch deployments) whose token
  lives in the Jenkins credential `involute-k8s-token`. Measured 2026-12-22:
  the web image was rolled out from Harbor to the cluster that way, and the
  server image followed, which also removed an inconsistency where the
  init container still ran an older tag than the main container.
- On 2026-12-21 the `sha-e8c5c69b3bbf` images were published to the company
  registry and loaded onto the cluster node with the loader script; the
  registry digests are byte-identical to the Docker Hub ones, and the node
  keeps the previous tag as well so a rollback is one `docker tag` away.

## Open

- **Off-box backups**: daily backups stay on the VPS disk; a second copy
  off the box is not set up yet.
- **npm publishing**: the `npm-v0.2.0` publish was refused (E404); the
  `NPM_TOKEN` repository secret must be renewed for tag releases to reach npm.
- Frozen compatibility surfaces (Inbox, Cycles, My Issues, the legacy Project
  entity) are kept working but not extended.

## Deliberately not next

- Linear-clone Inbox / Cycle / dashboard product work
- AgentSession live UI or hosted coding sessions
- multi-team workspace import
- magic-link email auth
- Railway as a supported hosting path
