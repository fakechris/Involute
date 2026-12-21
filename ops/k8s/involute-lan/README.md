# Involute on Kubernetes — LAN instance (IP address, DingTalk)

Kubernetes manifests for a **LAN instance** of Involute: Postgres 16 + GraphQL
API server + nginx web front-end, reached by **IP address and port** — no
domain, no Ingress — and initialised through the first-run guide with
**DingTalk** sign-in.

> **Nothing to prepare.** You apply these files on a cluster that has nothing
> on it yet, and the instance asks for what it needs in the browser: the setup
> code is in the server log, and the DingTalk application details are typed
> into the guide. No Secret to create, no password to invent, no file to edit
> before the first `kubectl apply`.

> **Independence.** This deployment is completely independent of any other
> Involute host. It has its own namespace, its own database, its own secrets
> and its own services.

### Names, and what is unique where

A **namespace name is unique across the whole cluster** — everything else is
unique only *inside* its namespace. So two installations in one cluster must
have two namespaces, and everything else can keep its natural name.

| | namespace | resource names |
|---|---|---|
| private deployment (`../involute-private/`) | `involute` | `involute-server`, `involute-db`, … |
| this LAN deployment | `involute-lan` | `involute-server`, `involute-db`, … |

With the same namespace, a second `kubectl apply` would **overwrite** the
first installation's Deployments, Secrets and ConfigMaps — same names, same
namespace, silently replaced. Different namespaces; same names inside.

One more cluster-wide number: the **NodePort** (`30421`) must be free in the
cluster, whatever the namespace. Change it in `30-involute-web.yaml` if
something else already holds it.

---

## Contents

| File | Resources | Applied by default |
|---|---|---|
| `00-namespace.yaml` | Namespace `involute-lan` | yes |
| `10-postgres.yaml` | StatefulSet `involute-db`, Service (5432), PVC `data` (20Gi) | yes |
| `20-involute-server.yaml` | ConfigMap `involute-config`, Deployment `involute-server` (init container `migrate`), Service (4200), PVC `involute-uploads` (5Gi) | yes |
| `30-involute-web.yaml` | Deployment `involute-web`, Service `involute-web` (NodePort **30421**) | yes |
| `45-dingtalk-org-sync-cronjob.yaml` | ConfigMap `involute-dingtalk-org-mapping`, CronJob `dingtalk-org-sync` (hourly) | **no** — optional, see §6 |

Cluster API version targeted: **k8s 1.16** (`apps/v1`, `batch/v1`, `v1` only).

There is **no Secret file** here on purpose. The deployment generates the
secrets it signs with (API token, setup secret, sealing key) on first boot and
keeps them in its database; the account system's application details are typed
into the first-run guide. Both are described in §5.

---

## 1. Prerequisites

* `kubectl` with a context pointing at the target cluster.
* **At least one node joined and `Ready`** — it is the address this deployment
  answers on (§4, step 2).
* A StorageClass for the Postgres and uploads volumes. This manifest does
  **not** pin one (it uses the cluster default); if the cluster has no
  default, add `storageClassName:` to both volume claims. The private
  deployment in `../involute-private/` uses `local`.
* The three images pullable from the cluster:
  * `docker.io/fakechris/involute-server:sha-256a7998d4f8`
  * `docker.io/fakechris/involute-web:sha-256a7998d4f8`
  * `docker.io/fakechris/involute-cli:sha-256a7998d4f8` (only for the
    optional organisation sync)

### Image tags

The manifests are pinned to the build merged in PR #398 — the one that
carries the first-run guide and the application details typed into it:

| Image | Tag | Digest (linux/amd64) |
|---|---|---|
| `docker.io/fakechris/involute-server` | `sha-256a7998d4f8` | `sha256:2265c91b1642b94b862bb21ede58ad228f2d31813dd303445edd72f56cf93b3d` |
| `docker.io/fakechris/involute-web` | `sha-256a7998d4f8` | `sha256:ddd0ea83e03d6dc316d82995bbf44939560a075db3b89e8b50915ef317dfa4a7` |
| `docker.io/fakechris/involute-cli` | `sha-256a7998d4f8` | `sha256:f1834a46e74bb3450f8065197b09995da5106d16beb90b69372a89c51a1f79fc` |

Tags are immutable `sha-<12 hex>` strings, so a rollout always runs a known
build. To roll forward, edit the tag in the manifests and re-apply. Never
reuse a tag for a different build.

---

## 2. The address: IP and port, and what it costs you

The app is reached at `http://<node-lan-ip>:30421`. The web Service is a
**NodePort** (30421), so no Ingress controller is needed and no domain has to
be bought.

**Involute itself does not need a domain.** What does need care is the
**DingTalk console**:

| Thing | Where | Requirement |
|---|---|---|
| Redirect URL | DingTalk console → your app → 安全设置 → 重定向URL | Must match the address the guide shows, byte for byte: protocol, host, port, path |
| Permissions | 权限管理 | `通讯录个人信息读权限` (reads the person's own email — without it the person cannot be admitted, because the workspace keys people by email) |

DingTalk's OAuth2 QR login is a **browser** flow: the browser gets the code
and is redirected back to your address. DingTalk's servers never call your
address, so a LAN-only address is fine for the flow itself.

The catch is the console's validation. DingTalk's own developer docs say the
redirect URL must be an HTTPS domain in production, and that IP addresses are
only tolerated for local debugging (`http://127.0.0.1:8000`). Whether a
**private LAN IP** is accepted depends on your organisation's DingTalk
configuration — it may be refused with `redirect_uri 非法`.

So, in order of how much work each option is:

1. **Try the IP first.** The guide shows the exact address to register
   (`http://<node-lan-ip>:30421/auth/dingtalk/callback`), and everything on
   the Involute side works with the IP alone: the guide, the setup code, the
   application details, the callback route.
2. **If DingTalk refuses the IP**, give the address a name. Either add a
   record to the LAN DNS (`involute.lan.example.com → 10.20.30.40`) or use a
   public wildcard-DNS service such as `sslip.io`
   (`involute.10-20-30-40.sslip.io` resolves to that IP). Open the guide
   through that name and register the address it shows.

   A **LAN DNS name has one advantage over an IP**: you can decide it *before*
   the node exists. If the cluster is still coming up, or the node gets its
   address by DHCP, the name stays valid and the console registration never
   has to be redone — you point the DNS at the node once it joins.

The name matters to DingTalk, not to Involute: Involute only needs the origin
the browser actually uses.

---

## 3. Apply

```bash
cd ops/k8s/involute-lan
kubectl apply -f 00-namespace.yaml
kubectl apply -f 10-postgres.yaml
kubectl apply -f 20-involute-server.yaml
kubectl apply -f 30-involute-web.yaml
```

That is the whole preparation. Watch it come up:

```bash
kubectl -n involute-lan get pods -w
kubectl -n involute-lan logs -f deploy/involute-server
```

The server applies its database migrations in an init container, so there is no
migration job to run by hand.

**The address.** Leave `APP_ORIGIN` in `20-involute-server.yaml` empty and the
guide learns the address from the browser that opened it, then remembers it. To
pin it instead, set it to exactly what the browser will type
(`http://<node-lan-ip>:30421`) and re-apply:

```bash
kubectl -n involute-lan patch configmap involute-config \
  --type merge -p '{"data":{"APP_ORIGIN":"http://10.20.30.40:30421"}}'
kubectl -n involute-lan rollout restart deploy/involute-server
```

---

## 4. The first administrator, from an empty cluster

This workspace starts empty: no administrator, no account system, no way in.
The guide at `/onboarding` is the way in, and it asks for what it needs.

### Step 1 — read the setup code from the log

The server generates a setup secret on first boot (it keeps it, so the code is
the same on every restart) and prints the code while the workspace has no
administrator:

```bash
kubectl -n involute-lan logs deploy/involute-server | grep onboarding
```

The same log carries the **API token** the MCP client and the CLI use — also
generated on first boot, also printed once:

```bash
kubectl -n involute-lan logs deploy/involute-server | grep "API token"
```

### Step 2 — open the guide

Open `http://<node-lan-ip>:30421/onboarding` and type the setup code.

### Step 3 — type the application details

The guide shows the address to register in the DingTalk console and two
fields: the **application key** (AppKey) and the **application secret**
(AppSecret). Create the application in the DingTalk console, register the
address the guide shows, and type the two values in.

They are stored in the deployment's database, with the secret half sealed; they
are never written into a file or a Kubernetes Secret. The environment still
wins: a deployment that carries `DINGTALK_APP_KEY` and `DINGTALK_APP_SECRET`
keeps using exactly those.

### Step 4 — sign in

Scan the code with DingTalk. **That account is the administrator.** The guide
then shows what to do next: open the board, invite the team, connect a
repository.

From then on the workspace offers DingTalk only, and sign-in is invite-only
again: a colleague who has not been invited is refused with a clear reason
instead of being let in.

---

## 5. What the deployment keeps for itself

| What | Where it comes from | Where it is |
|---|---|---|
| API token | generated on first boot | the database, printed in the log |
| Setup secret of the guide | generated on first boot | the database |
| Sealing key | generated on first boot | the database |
| DingTalk application details | typed into the guide | the database, sealed |
| The address | learned from the browser, or `APP_ORIGIN` | the database / the ConfigMap |

The environment always wins over the database. A deployment that must carry
its secrets in the environment (a cluster with a secret store, a policy that
says so) sets `AUTH_TOKEN`, `VIEWER_ASSERTION_SECRET`, `ONBOARDING_SETUP_SECRET`,
`INVOLUTE_SECRET_KEY`, `DINGTALK_APP_KEY`, `DINGTALK_APP_SECRET` and
`DINGTALK_REDIRECT_URI` and leaves the database empty.

One honest limit: without `INVOLUTE_SECRET_KEY` in the environment, the key
that seals the application secret lives in the same database as the secret it
seals — so database access means access to it. Set `INVOLUTE_SECRET_KEY` in the
environment when that boundary matters.

The database trusts the pods of its cluster (`trust`), so no password has to be
prepared. Its Service is a ClusterIP: nothing outside the cluster reaches it.

---

## 6. Organisation sync: off by default

Sign-in and organisation are two different questions:

| Question | Answered by |
|---|---|
| *Who is this person?* | The sign-in flow (`/auth/dingtalk/start`). |
| *Who is in the organisation, and where do they sit?* | The organisation import (`involute sync organization --provider dingtalk`). |

**With the sync off** (the default in this directory): colleagues are invited
by email, teams are created by hand, and each person's identity is created
the first time they sign in.

**With the sync on**: DingTalk **departments become Involute teams** and
their **members become members** — matched by **email**, with the DingTalk
identity (`unionId`) recorded ahead of time, so a colleague scans the code and
lands on the right account without being invited.

What it does **not** do:

* It does not make anybody an administrator. Synced people are ordinary
  members; the administrator is still the first person who signed in through
  the guide.
* It does not delete. The sync only adds; `--prune` is what removes
  memberships for people who left a department (and even then it never
  removes accounts).
* It does not guess. A colleague with **no email address** in DingTalk is
  reported (`peopleWithoutEmail`), not quietly dropped — and such a person
  cannot be admitted at all, because the workspace keys people by email.

The job reads the application details the guide stored, so the sign-in flow
and the directory sync always use one app and one identity.

To turn it on, you need the real `deptId` values from your DingTalk
organisation, then:

```bash
kubectl apply -f 45-dingtalk-org-sync-cronjob.yaml
```

Edit the ConfigMap first:

```bash
kubectl -n involute-lan edit configmap involute-dingtalk-org-mapping
```

A dry run reports what would change without writing anything:

```bash
kubectl -n involute-lan create job dingtalk-org-sync-dry --from=cronjob/dingtalk-org-sync
```

The CronJob runs hourly at minute 17.

---

## 7. Operations

```bash
# Health and readiness
kubectl -n involute-lan exec deploy/involute-web -- curl -sS http://involute-server:4200/health
kubectl -n involute-lan exec deploy/involute-web -- curl -sS http://involute-server:4200/ready

# The address this deployment answers on
kubectl -n involute-lan get svc involute-web

# The setup code and the API token, while the workspace has no administrator
kubectl -n involute-lan logs deploy/involute-server | grep onboarding
kubectl -n involute-lan logs deploy/involute-server | grep "API token"

# Run the organisation sync by hand
kubectl -n involute-lan create job dingtalk-org-sync-now --from=cronjob/dingtalk-org-sync
```

Known limits of this deployment:

* One Postgres replica, node-bound storage. Do not scale it out.
* Google OAuth is disabled (`AUTH_PROVIDERS=dingtalk`); this instance signs
  people in with DingTalk only.
* The administrator fallback is off: there is no email allowlist route to
  becoming an administrator. The guide is the only way in.
* The address is a **NodePort**, not an Ingress: the port on the node
  (30421) is part of the address and must be reachable from the browser.
