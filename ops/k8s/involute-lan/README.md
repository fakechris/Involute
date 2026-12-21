# Involute on Kubernetes — LAN instance (IP address, DingTalk)

Kubernetes manifests for a **LAN instance** of Involute: Postgres 16 + GraphQL
API server + nginx web front-end, reached by **IP address and port** — no
domain, no Ingress — and initialised through the first-run guide with
**DingTalk** sign-in.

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
something else already holds it, and put the same port in `APP_ORIGIN` and
in the DingTalk redirect URL.

---

## Contents

| File | Resources | Applied by default |
|---|---|---|
| `00-namespace.yaml` | Namespace `involute-lan` | yes |
| `10-postgres.yaml` | StatefulSet `involute-db`, Service (5432), PVC `data` (20Gi) | yes |
| `20-involute-server.yaml` | ConfigMap `involute-config`, Deployment `involute-server` (init container `migrate`), Service (4200), PVC `involute-uploads` (5Gi) | yes |
| `30-involute-web.yaml` | Deployment `involute-web`, Service `involute-web` (NodePort **30421**) | yes |
| `45-dingtalk-org-sync-cronjob.yaml` | ConfigMap `involute-dingtalk-org-mapping`, CronJob `dingtalk-org-sync` (hourly) | **no** — optional, see §6 |
| `50-secrets.example.yaml` | Secret **template** — empty placeholders only | never (create the Secrets by hand) |

Cluster API version targeted: **k8s 1.16** (`apps/v1`, `batch/v1`, `v1` only).

---

## 1. The address: IP and port, and what it costs you

The app is reached at `http://<node-lan-ip>:30421`. The web Service is a
**NodePort** (30421) and `APP_ORIGIN` is set to the same address, so the
browser, the API and the sign-in callback all live on **one origin** — which
is what the server checks against.

**Involute itself does not need a domain.** What does need care is the
**DingTalk console**:

| Thing | Where | Requirement |
|---|---|---|
| Redirect URL | DingTalk console → your app → 安全设置 → 重定向URL | Must match `DINGTALK_REDIRECT_URI` **byte for byte**: protocol, host, port, path, trailing slash |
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

1. **Try the IP first.** Register
   `http://<node-lan-ip>:30421/auth/dingtalk/callback` exactly as the console
   wants it and see what it says. Everything on the Involute side can be
   verified with the IP alone: the guide, the setup code, the account-system
   choice, the callback route.
2. **If DingTalk refuses the IP**, give the address a name. Either add a
   record to the LAN DNS (`involute.lan.example.com → 10.20.30.40`) or use a
   public wildcard-DNS service such as `sslip.io`
   (`involute.10-20-30-40.sslip.io` resolves to that IP). Then register
   `http://involute.10-20-30-40.sslip.io:30421/auth/dingtalk/callback` and
   put the same string in `APP_ORIGIN` and in the `redirectUri` secret.
   **All three must be the same string**, and the browser must resolve it.

   A **LAN DNS name has one advantage over an IP**: you can decide it *before*
   the node exists. If the cluster is still coming up, or the node gets its
   address by DHCP, the name stays valid and the console registration never
   has to be redone — you point the DNS at the node once it joins.

The name matters to DingTalk, not to Involute: Involute only needs the origin
the browser actually uses.

---

## 2. Prerequisites

* `kubectl` with a context pointing at the target cluster.
* **At least one node joined and `Ready`.** Its IP is the address this
  deployment answers on, so it is the first thing to read (§3, step 2).
* A StorageClass for the Postgres and uploads volumes. This manifest does
  **not** pin one (it uses the cluster default); if the cluster has no
  default, add `storageClassName:` to both volume claims. The private
  deployment in `../involute-private/` uses `local`.
* A DingTalk enterprise app (AppKey + AppSecret) and a redirect URL that the
  console accepts — see §1 for what to do when it refuses a bare IP.
* The three images pullable from the cluster:
  * `docker.io/fakechris/involute-server:sha-9c25b41d7b12`
  * `docker.io/fakechris/involute-web:sha-9c25b41d7b12`
  * `docker.io/fakechris/involute-cli:sha-9c25b41d7b12` (only for the
    optional organisation sync)

### Image tags

The manifests are pinned to the build merged in PR #394 — the one that
carries the first-run guide:

| Image | Tag | Digest (linux/amd64) |
|---|---|---|
| `docker.io/fakechris/involute-server` | `sha-9c25b41d7b12` | `sha256:4cfd35881c4b5392e73067c776a422983b3d8ec0877aaad86d0e5059463a9473` |
| `docker.io/fakechris/involute-web` | `sha-9c25b41d7b12` | `sha256:d77360290828a53886c66d8bdf20d34bee7169e3adf3fa4ba21ca69a279c7e29` |
| `docker.io/fakechris/involute-cli` | `sha-9c25b41d7b12` | `sha256:a18c14d849d45f154730e190c80ca53245483d3a77a9f5d1ffc54be98a97e8f7` |

Tags are immutable `sha-<12 hex>` strings, so a rollout always runs a known
build. To roll forward, edit the tag in the manifests and re-apply. Never
reuse a tag for a different build.

---

## 3. The order of operations

The order matters, and it is **not** "deploy the cluster, then configure the
console". Three real dependencies fix it:

* the node's IP exists only once the node has joined the cluster;
* the server refuses to start without the DingTalk credentials (it reads
  `DINGTALK_APP_KEY` at start-up and exits when `AUTH_PROVIDERS` lists
  `dingtalk` without them), so the Secret must exist **before** the Pod;
* the `redirectUri` inside that Secret must contain the final address, so the
  console comes **before** the Secret.

### Step 1 — the namespace

```bash
kubectl apply -f 00-namespace.yaml
```

Nothing below can be created before this exists.

### Step 2 — read the node's address

```bash
kubectl get nodes -o wide
```

Take the **Internal IP** of the node your browser will reach. A node that has
not joined yet has no IP — wait for `Ready`, or use a LAN DNS name (§1,
option 2) that you can decide now and point at the node later.

Check the NodePort is still free in this cluster (it is cluster-wide, not
per namespace):

```bash
kubectl get svc -A | grep 30421
```

The Involute application does not have to be running for you to know this
address: it is the node's address plus a port from the manifest.

### Step 3 — write the address into the manifest

One place, three consumers (the ConfigMap, the DingTalk console, the
`redirectUri` secret):

```bash
sed -i.bak 's|http://REPLACE_WITH_NODE_IP:30421|http://10.20.30.40:30421|' 20-involute-server.yaml
```

(`-i.bak` works the same on macOS and Linux; it leaves a
`20-involute-server.yaml.bak` behind — delete it, it must not be committed.)

`APP_ORIGIN` must be exactly what the browser will type. A mismatch shows up
as a refused sign-in, not as a crash.

### Step 4 — register the sign-in in the DingTalk console

Now that the address is fixed, register
`http://<node-lan-ip>:30421/auth/dingtalk/callback` as the redirect URL, grant
the permission for reading the person's own email, and take the **AppKey** and
**AppSecret** from the console. These two values are the only ones in this
whole deployment you cannot generate yourself.

### Step 5 — create the Secrets

The filled-in Secrets are **never** committed. Create them directly:

```bash
kubectl -n involute-lan create secret generic involute-auth \
  --from-literal=authToken="$(openssl rand -hex 32)" \
  --from-literal=viewerAssertionSecret="$(openssl rand -hex 32)" \
  --from-literal=adminEmailAllowlist="" \
  --from-literal=onboardingSetupSecret="$(openssl rand -hex 32)"

kubectl -n involute-lan create secret generic involute-db \
  --from-literal=postgresPassword="$(openssl rand -hex 24 | tr -dc 'A-Za-z0-9._~-')"

kubectl -n involute-lan create secret generic involute-dingtalk \
  --from-literal=appKey="<钉钉 AppKey>" \
  --from-literal=appSecret="<钉钉 AppSecret>" \
  --from-literal=redirectUri="http://<node-lan-ip>:30421/auth/dingtalk/callback"
```

The `redirectUri` must be the same string as `APP_ORIGIN` plus
`/auth/dingtalk/callback`.

### Step 6 — start the workloads

```bash
kubectl apply -f 10-postgres.yaml
kubectl apply -f 20-involute-server.yaml
kubectl apply -f 30-involute-web.yaml
```

### Step 7 — watch it come up

```bash
kubectl -n involute-lan get pods -w
kubectl -n involute-lan logs -f deploy/involute-server
```

Then §5: the setup code, the guide, and the first administrator.

If a Pod refuses to start, the most common cause is a Secret that does not
exist yet — the server stays in `CreateContainerConfigError` when
`involute-dingtalk` is missing, and the Pod stays `Pending` when
`involute-db` is missing.

---

## 4. What the order looks like at a glance

```text
node joins the cluster ──► read its IP ──► fix APP_ORIGIN ──► register in DingTalk
                                                                   │
                                     create the Secrets ◄──────────┘
                                              │
                          apply postgres ─► apply server ─► apply web
                                              │
                                    first administrator signs in
```

A shorter path exists if you would rather not deal with an IP at all: decide
on a LAN DNS name (`involute.lan.example.com`) **before** the node is even
provisioned, register that name in the DingTalk console, and put it in
`APP_ORIGIN`. The address then survives a DHCP change and the console
registration never has to be redone.

---

## 5. The first administrator (INV-3348)

This workspace starts empty: no administrator, no account system, no way in.
The guide at `/onboarding` is the way in.

1. The server prints the setup code in its log — once per start, while the
   workspace still has no administrator:

   ```bash
   kubectl -n involute-lan logs deploy/involute-server | grep onboarding
   ```

   The code is derived from `ONBOARDING_SETUP_SECRET` (falling back to
   `VIEWER_ASSERTION_SECRET`), so it is the same on every restart.

2. Open `http://<node-lan-ip>:30421/onboarding`, type the code, and choose
   the account system — **DingTalk** is the one this deployment offers.

3. Sign in with DingTalk. **That account is the administrator.** The guide
   then shows what to do next: open the board, invite the team, connect a
   repository.

From then on the workspace offers DingTalk only, and sign-in is
invite-only again: a colleague who has not been invited is refused with a
clear reason instead of being let in.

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

# The setup code, while the workspace has no administrator
kubectl -n involute-lan logs deploy/involute-server | grep onboarding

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
