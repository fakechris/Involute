# Permissions

Who can get in, what they can see, what they can change, and where in the
product each of those is decided. This document is the rule; code and tests
follow it. Decisions recorded here were made on 2026-09-28.

## 1. Who can sign in

A workspace signs in with **one account system**: Google, DingTalk, Feishu, or (later)
another one the deployment supports. The workspace picks it during the
first-run guide; until then, every configured line is offered.

A line that is offered but has no credentials is not a dead end: the operator
types the account system's application details into the guide (§1.1), and the
line becomes ready. The environment still wins — a deployment that carries
`DINGTALK_APP_KEY` and `DINGTALK_APP_SECRET` uses exactly those.

The email a DingTalk sign-in uses is the one on the organisation's directory
record first (`org_email`, or the directory `email` when the record carries a
single address — it needs the app permission `qyapi_get_member`), falling back
to the person's personal email from `contact/users/me`. An account with
neither is refused at the callback with `authError=email_required`, which the
guide and the sign-in page say plainly (INV-3411).

Of these, only `org_email` is the mailbox the organisation opened for the
person. DingTalk's documentation does not say that the other two are verified,
so they serve people whose DingTalk identity is already linked. A first
sign-in that has nothing else is refused with `authError=email_unverified`,
except the one that sets the workspace up with the setup code. An organisation
that does not use DingTalk mailboxes can set
`DINGTALK_TRUST_DIRECTORY_EMAIL=true`: whoever can edit the directory `email`
then decides which not yet linked account a person opens. Turn it on only when
that is acceptable. The personal email never counts for a first sign-in. The
setting covers sign-in and the organisation sync, so give it to both; without
it the sync reports people who have only a directory `email`, and that address
adds or links nobody. People whose DingTalk identity is already linked still
follow their department, and `--prune` keeps the members such an address names.

The email a Feishu sign-in uses is the organisation's mailbox
(`enterprise_email`), from `authen/v1/user_info` or, when the profile does not
carry it, from the directory record read with the app's tenant token
(`contact/v3/users/:union_id`). Both need the app permission
`contact:user.employee:readonly`. The identity is the `union_id`, not the
per-app `open_id`. An account with no address is refused with
`authError=email_required`, as for DingTalk.

Feishu also has a contact address (`email`, permission
`contact:user.email:readonly`). Feishu's documentation says that the person
has not verified it and that it should not be used to sign in as it is. An
address opens the account that carries it, administrators included, so a
person who has only a contact address is refused with
`authError=email_unverified`. An organisation that does not use Feishu Mail
can set `FEISHU_TRUST_CONTACT_EMAIL=true`: whoever can edit contact addresses
in the Feishu admin console (or members, where the console lets them edit their
own) can then decide which not yet linked account a person opens. Turn it on
only when that is acceptable. The setting covers sign-in and the organisation
sync, so give it to both.

Set `AUTH_PROVIDERS=feishu`,
`FEISHU_APP_ID`, `FEISHU_APP_SECRET` and `FEISHU_REDIRECT_URI` (ending in
`/auth/feishu/callback`); `FEISHU_DOMAIN=larksuite.com` switches to Lark, and
`FEISHU_SCOPES` adds OAuth scopes.

An account gets in when **one** of these is true, checked in this order:

1. A user row already exists for the email and is not suspended. This covers
   everyone who has signed in before and everyone who was **invited** (an
   invite creates the row before the person first signs in).
2. The email's domain is in the workspace's **approved domains**
   (Settings → Administration → Security). The person joins as a Member and
   is added to the **default teams**.
3. The email is in `ADMIN_EMAIL_ALLOWLIST`. This exists to bootstrap the first
   admin of a fresh server; see §2.3.

Anyone else is refused at the callback with "This workspace is invite-only.
Ask an admin to invite you." No row is created for them.

A suspended person (§2.4) is refused even though their row exists.

### 1.1 The first administrator (INV-3348)

A workspace that never had an administrator has nobody to ask for an
invitation, so the first-run guide at `/onboarding` opens the door exactly
once:

1. The operator proves they own the deployment with the **setup code** — a
   value derived from `ONBOARDING_SETUP_SECRET` (or `VIEWER_ASSERTION_SECRET`),
   or set outright with `ONBOARDING_SETUP_CODE`. It is printed in the server
   log while the workspace has no administrator.
2. They type the **application details** of the account system they want the
   workspace to sign in with (the AppKey and AppSecret of a DingTalk
   application). The guide shows the address to register in the account
   system's console. The details are stored in the deployment's database with
   the secret half sealed; the environment still wins over them.
3. They choose the **account system** the workspace signs in with.
4. The first person who signs in through it becomes the **administrator**.

Without the setup code, a sign-in on such a workspace is refused with "This
workspace has no administrator yet" — the guide is the only way in. A
deployment that carries no signing secret makes one for itself on first boot
and keeps it, so the guide always has a code to ask for; a deployment that
wants no code says so with `ONBOARDING_SETUP_MODE=open`, and the server says
so in its log.

Once the workspace has an administrator, the guide is closed and the
invite-only rule above applies to everybody, exactly as before. A sign-in
through an account system the workspace did not choose is refused with "This
workspace signs in with a different account system."

`ADMIN_EMAIL_ALLOWLIST` still works and still wins: it names administrators
before they ever sign in.

## 2. Workspace roles

| Role | Stored as | Sees | Can |
|---|---|---|---|
| **Admin** | `globalRole = ADMIN` | everything, including private teams | everything below, plus the Administration settings |
| **Member** | `globalRole = USER` | public teams, the teams they belong to, projects shared with them | work in their teams per team role (§3); join public teams; create teams when allowed (§5) |
| **Guest** | `globalRole = GUEST` | only the teams they were added to and projects shared with them — never public teams by default | work per team role; never a team Owner; cannot create teams or issue agent credentials |

The stored value `USER` is displayed as "Member" everywhere.

### 2.1 Changing a role

Only an Admin changes someone's workspace role, from Settings →
Administration → Members. The last active Admin cannot be demoted or
suspended. Every change is written to `ActorAudit` with who made it.

### 2.2 Inviting

Admins invite from Settings → Administration → Members. A Member may invite
only when "Members can invite" is on (Security); Members can invite Members
and Guests, never Admins. An invite names an email, a workspace role and the
teams (with team roles) the person joins. It creates the user row with no
Google identity yet: that row is the invite, shown as **Pending** until the
person first signs in. Revoking a pending invite suspends that row, so its
email is refused at sign-in; the invite and its revocation stay in the audit
trail. Inviting the same email again brings it back.

A team Owner can also add an existing workspace member to their team from the
team's Members page; adding a brand-new email there is an invite and follows
the rules above.

### 2.3 The admin allowlist

`ADMIN_EMAIL_ALLOWLIST` makes a person Admin **only when their row is
created** by sign-in, and as a recovery path when the workspace has no active
Admin at all. It no longer re-promotes on every sign-in: an Admin who was
demoted in the UI stays demoted.

### 2.4 Suspending

An Admin can suspend a person (Members → ⋯ → Suspend). Suspension sets
`deactivatedAt`, deletes their sessions (they are signed out at once) and
refuses future sign-in. Their history, assignments and authored work stay.
Reactivation clears the flag; team memberships are kept throughout. The last
active Admin cannot be suspended. Agents and services keep their own
lifecycle (see `docs/actor-model.md`).

## 3. Team roles

| Team role | Shown as | Can |
|---|---|---|
| `VIEWER` | Viewer | read the team's work |
| `EDITOR` | Editor | also create and edit work, comment, claim, commit and review |
| `OWNER` | Owner | also manage the team: members and roles, name, visibility, archive, workflow states, triage rotation, agent credentials, webhooks, project sharing |

Admins act as Owner of every team without being on the roster.

Rules:

- A team always keeps at least one Owner.
- Guests cannot be Owners.
- Every member of a team sees the whole roster with roles; only Owners and
  Admins change it.
- Any member can **leave** a team, except its last Owner.
- A Member (workspace role) can **join a public team** themself as a team
  Editor (`EDITOR`). Private teams are joined only by being added.

## 4. Visibility

- **Public team**: every workspace Member can see it and its work, and join it.
  Guests cannot see it unless added.
- **Private team**: only its members and Admins.
- **Shared project** (`docs/project-sharing.md`): a person or agent given a
  project sees that project, what it contains and the team's issues on its
  repository, and nothing else in the team.
- People: you see yourself, members of teams you can see, agents you own and
  agents bound to teams you can see. A person on no team sees only themself.

Only the permission a screen needs is shown. Every create, invite, manage and
share control is rendered only when the server says the viewer may use it
(`Team.viewerCanWrite`, `Team.viewerCanManage`, `Issue.viewerCanShare`,
`AgentProfile.viewerCanManage`, the viewer's workspace role). The server
check is the rule; the UI never offers what the server would refuse.

## 5. Team lifecycle

| Action | Who | Notes |
|---|---|---|
| Create | Admin; Members too when "Members can create teams" is on | creator becomes Owner; the team gets the default workflow states |
| Rename, change visibility | team Owner, Admin | the key never changes: identifiers (`INV-123`) carry it |
| Archive / unarchive | team Owner, Admin | archived teams are read-only and hidden from the sidebar; nothing is deleted |
| Delete | nobody | identifiers, PR references and audit rows must keep resolving |

## 6. Agents

Unchanged from `docs/actor-model.md`: a credential is bound to one team and
carries scopes; issuing or revoking it is managing that team (Owner or Admin).
Guests cannot issue credentials. Agents never sign in to the web app and
never hold a workspace role.

## 7. Where each thing lives

**Settings → Account** (everyone): Profile, Preferences.

**Settings → Administration** (Admins only):

- **Members** — every person: role, teams, status (Active / Pending /
  Suspended), last seen. Invite, change role, suspend, reactivate, revoke
  a pending invite.
- **Teams** — every team including private and archived: members count,
  visibility, Owners. Create, archive and unarchive; open a team's members
  or settings.
- **Agents** — links to the Agents section of each team you can manage.
  Issue and revoke credentials in that team's settings.
- **Security** — approved domains, default teams for people who join by
  domain, "Members can invite", "Members can create teams".
- **Service actors** — provision a service identity (admins only).
- **Labels**, **Server features** (unchanged). Webhooks stay on the Ops page
  for admins; team-scoped webhooks can also be managed by team Owners
  through the API.

**Team → Members** (`/teams/<KEY>/members`, in the sidebar under each team):
the roster with roles. Owners and Admins add, change roles and remove;
members leave; non-members of a public team join.

**Team → Settings** (`/teams/<KEY>/settings`, Owners and Admins): General
(name, visibility, archive), Workflow states, Bug triage, Agents (credentials
for this team).

Retired: the "Members & access" and "Admins" settings tabs, and the workspace
Settings tabs for Bug triage and Workflow states (now per team). The legacy
addresses `/settings/access` and `/members` redirect to the current team's
settings and members pages respectively.

## 8. Where it is enforced

| Rule | Code |
|---|---|
| Sign-in admission, invites, suspension | `packages/server/src/workspace-access.ts` |
| Team create, archive, join, leave | `packages/server/src/team-lifecycle.ts` |
| Read and write scope (teams, issues, people, guests, archived teams) | `packages/server/src/access-control.ts` |
| Project shares | `packages/server/src/project-sharing.ts` (`docs/project-sharing.md`) |
| Every person's action has a screen | `packages/server/src/human-surface.ts` and its test |

Tests that pin these rules: `workspace-access.test.ts`,
`team-lifecycle.test.ts`, `project-sharing.test.ts`,
`viewer-without-access.test.ts` (server) and `App.team-pages.test.tsx`,
`AdministrationTabs.test.tsx`, `App.viewer-without-access.test.tsx` (web).

## Feishu organisation sync

`involute sync organization --provider feishu --mapping departments.json`
turns Feishu departments into teams, exactly as the DingTalk source does (the
engine is shared). The mapping names departments by `open_department_id`
(`od-...`; `0` is the whole organisation, always with every sub-department):

```json
{
  "departments": [
    { "departmentId": "od-xxxx", "teamKey": "CORE", "role": "EDITOR", "includeSubDepartments": true }
  ]
}
```

The app needs `contact:department.base:readonly`, `contact:user.base:readonly`
and `contact:user.employee:readonly` (the organisation mailbox, and whether
somebody has resigned), plus `contact:user.email:readonly` when
`FEISHU_TRUST_CONTACT_EMAIL=true`, and its contact permission range must cover
the mapped departments (`0` needs the whole organisation). People who have
resigned are skipped; people with no `union_id` or no email are reported, not
invented.

`--prune` removes the members a complete list no longer names. A reply that is
cut short stops the sync before anything is written, and somebody who is listed
but cannot be admitted (no email, or an id and an email that belong to two
accounts) keeps the access they have. A contact address that is not trusted
adds or links nobody, but `--prune` keeps the member it names. People whose
Feishu identity is already linked follow their department by that identity.

One workspace follows one Feishu organisation. The root is `0` in every
organisation, so a mapping of `0` stays bound to its team even if the
application is replaced by one from another organisation. Before you point a
workspace at another organisation, delete the `feishu` rows of
`ExternalOrganizationRef`, and look at `--dry-run` first.

Credentials come from `FEISHU_APP_ID` / `FEISHU_APP_SECRET` or the
first-run guide.
