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
| `kustomization.yaml` | the same four default resources as one set (`kubectl apply -k .`) | — |
| `load-image.sh` | loads an image from a private registry into a node's docker, see §8 | — |

The company-registry variant of these manifests lives next to this directory:
`../involute-lan-harbor/` (overlay, loader pod). See §8.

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
  * `docker.io/fakechris/involute-server:sha-e8c5c69b3bbf`
  * `docker.io/fakechris/involute-web:sha-e8c5c69b3bbf`
  * `docker.io/fakechris/involute-cli:sha-e8c5c69b3bbf` (only for the
    optional organisation sync)

  On a cluster that cannot reach Docker Hub, these come from a company
  registry instead — §8 has that route, measured and ready.

### Image tags

The manifests are pinned to the build merged in PR #403 (`sha-e8c5c69b3bbf`)
— the same application code as PR #398, rebuilt, and the one the cluster
runs today:

| Image | Tag | Digest (linux/amd64) |
|---|---|---|
| `docker.io/fakechris/involute-server` | `sha-e8c5c69b3bbf` | `sha256:962cd49c3b42d6bf3ef09cc7bdddb6923e08b6cc084cbf1a474f147a37e66c81` |
| `docker.io/fakechris/involute-web` | `sha-e8c5c69b3bbf` | `sha256:302db72c442497caeb81c10fc4975a83ef2b9f485603b5163e3890c1dcaf1f38` |
| `docker.io/fakechris/involute-cli` | `sha-e8c5c69b3bbf` | `sha256:e49ef1563e0b15641fd433f0378258f159fa563cbd32774383178fbfeb719f84` |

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

The same four files are also one set:

```bash
kubectl apply -k ops/k8s/involute-lan
```

On a cluster that cannot reach Docker Hub, apply the company-registry variant
instead — §8.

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

---

## 8. Company registry (Harbor): deploying where Docker Hub is unreachable

This section is the route this LAN instance was actually installed with. It is
for clusters where the nodes cannot pull from Docker Hub — the situation on the
company cluster this deployment came from, where **every** pull path was
measured first and only one of them worked.

### 8.1 What the measurements were

| Path | Result |
|---|---|
| `registry-1.docker.io` from a node | ✗ the company DNS resolves it to a polluted address; TCP 443 does not connect. Other pods in this cluster have been in `ImagePullBackOff` for months for the same reason |
| the mirror the nodes are configured with (`dockerhub.azk8s.cn`, in `/etc/systemd/system/docker.service.d/docker-options.conf`) | ✗ **403** for these nodes — their egress IP is not on the accelerator's allowlist. This is the root cause, and it is an allowlist question, not a network one |
| public accelerators (`docker.1panel.live`, `docker.mybacc.com`, …) | ✗ about **24 KB/s** on the node, and `docker.mybacc.com` serves a `postgres:16-alpine` whose digest does not match the official one |
| the company registry (`harbor.91jinrong.com`) | ✓ reachable from the node and from inside the network, credentials for the `base` project work for pulling and pushing — but it has **no public DNS record** and resolves to a private address, so a GitHub-hosted runner can neither resolve nor reach it |
| `docker pull` **of the registry** on the node | ✗ the daemon's own puller stalls on big blobs: the same blob that `curl` fetches at **40 MB/s** from the same machine crawls at about **1 KB/s** through dockerd 18.09 |

The last row is the reason for `load-image.sh`: the network is fine, the
daemon's downloader is not.

### 8.2 The route

```
publish-harbor.sh ──▶ harbor.91jinrong.com/base/ ──load-image.sh──▶ node's docker
```

1. **Push to the company registry** — from a machine that can reach Docker Hub
   *and* the company registry (the registry itself cannot pull from Docker Hub:
   its core API is behind the gateway, so projects are created in the UI and
   images are pushed with an account that has write access to the project):

   ```bash
   export HARBOR_USERNAME=… HARBOR_PASSWORD=…
   scripts/publish-harbor.sh sha-e8c5c69b3bbf
   ```

   The script mirrors the same `sha-<12 hex>` tags the Docker Hub workflow
   publishes, and it is deliberately strict about the two things that go
   wrong:

   * it refuses to push when the source manifest does not contain
     `linux/amd64`. On an ARM workstation a plain `docker pull` + `docker push`
     produces an **arm64** image, which loads onto an x86 node without any
     complaint and then fails with `exec format error` when it runs. It
     happened here: the CLI image was arm64 on the node for three hours before
     anyone noticed.
   * it copies the **whole multi-architecture index**, so the registry keeps
     both platforms, and it reads the registry back afterwards and prints the
     tag digest and the `linux/amd64` manifest digest — the digest the node
     loader can check against.

   Credentials come from the environment and never reach the output; the
   script writes them to a temporary docker config that is removed on exit.
   To have this run by itself after every merge, see §8.5.

   **Where it runs.** Not in GitHub Actions: `harbor.91jinrong.com` has no
   public DNS record and resolves to a private address, and this repository's
   workflows all run on GitHub-hosted runners, which can neither resolve nor
   reach it. The call belongs to the company's own pipeline (Jenkins) or to a
   machine inside the network. The script is CI-agnostic on purpose: it can
   become a workflow step as soon as a runner that can see the registry
   exists.

2. **Load the image onto the node** — the node's own docker, without touching
   its configuration and without restarting it:

   ```bash
   kubectl apply -f ops/k8s/involute-lan-harbor/loader-pod.yaml
   kubectl -n involute-lan exec -i involute-image-loader -- \
     env DOCKER_CFG=/hostrootdocker/config.json bash -s \
     base/involute-server sha-e8c5c69b3bbf < ops/k8s/involute-lan/load-image.sh
   ```

   The script fetches the manifest, the config blob and every layer with
   `curl`, unpacks them into a legacy docker-archive, hands it to the daemon
   over `/var/run/docker.sock` (`POST /images/load`) and then checks what the
   node ended up with. It refuses to continue when the registry served a
   different digest than expected, and it refuses to finish when the loaded
   image is not the node's architecture. Both checks exist because both
   mistakes happened here.

   The optional third argument is the digest to expect:

   ```bash
   … bash -s base/involute-server sha-e8c5c69b3bbf \
       sha256:962cd49c3b42d6bf3ef09cc7bdddb6923e08b6cc084cbf1a474f147a37e66c81 \
       < ops/k8s/involute-lan/load-image.sh
   ```

   Measured on the node this was written for: **8 s** for `postgres:16-alpine`
   (292 MB), **22 s** for `involute-server` (1.05 GB). The tag has to be
   **fully qualified** (`harbor.91jinrong.com/base/…`) — that is how the
   kubelet recognises "the image is already on this machine".

3. **Apply the variant** — same manifests, different registry:

   ```bash
   kubectl apply -k ops/k8s/involute-lan-harbor
   ```

   The overlay (`../involute-lan-harbor/kustomization.yaml`) changes the
   registry and nothing else; the tags stay whatever the base manifests say,
   so a new build is rolled forward by editing one tag in one file. After the
   apply, no workload references `docker.io` any more.

   Two things to know about this apply:

   * it resets `APP_ORIGIN` to the empty value the manifests carry — if you
     pinned the address (§3), patch it back:
     ```bash
     kubectl -n involute-lan patch configmap involute-config --type merge \
       -p '{"data":{"APP_ORIGIN":"http://10.20.30.40:30421"}}'
     ```
   * on a cluster whose API server rejects schema validation for an unrelated
     broken CRD, add `--validate=false`.

   The optional organisation sync is not part of the overlay: apply
   `45-dingtalk-org-sync-cronjob.yaml` and point its image at the company
   registry as well:

   ```bash
   kubectl apply -f 45-dingtalk-org-sync-cronjob.yaml
   kubectl -n involute-lan set image cronjob/dingtalk-org-sync \
     sync=harbor.91jinrong.com/base/involute-cli:sha-e8c5c69b3bbf
   ```

### 8.3 Things that bite on this route

* **The registry must be resolvable inside a pod.** The node resolves it
  through `/etc/hosts`, which a pod does not inherit; the loader pod therefore
  carries a `hostAliases` entry. Without it the script fails with "could not
  resolve host".
* **Architecture is not checked by the registry, and not by `docker load`.**
  Both the loader script and `crane copy --platform` exist for this.
* **A pod cannot start an image the node does not have.** The loader pod runs
  the image this deployment already runs, because it has what the script needs
  (bash, curl, tar, gunzip, node). A node with no image on it at all has
  nothing to start that pod from: load the first image from the node itself.
* **`node` is the one dependency the script has** (JSON and the unix-socket
  call to the daemon). CentOS 7 ships python2, not node, so running the
  script straight on such a host needs node installed — the pod route above
  needs nothing.

### 8.4 The cheaper route is closed: the accelerator is not ours to allowlist

The route above — the node's egress IP added to the `dockerhub.azk8s.cn`
allowlist, after which the mirror that is **already configured on every node**
(`/etc/systemd/system/docker.service.d/docker-options.conf` on each node,
which sets `--registry-mirror=https://dockerhub.azk8s.cn`) starts working and
`docker pull` replaces both the registry and `load-image.sh` — is **not
available**: the accelerator is not a registry we control, so the allowlist
entry cannot be obtained (confirmed 2026-12-22).

The same day, every other way out of the network was measured and closed as
well:

| Way out | Measured |
|---|---|
| Harbor fetches from Docker Hub itself (a pull-through proxy cache) | ❌ creating a registry endpoint fails with `the registry is unhealthy` — the registry's own egress is blocked too |
| The nodes have a second mirror configured | ❌ `dockerhub.azk8s.cn` is the only one, and it answers **403** |
| Harbor has a public entry, so a hosted CI could push to it | ❌ `external_url` is `:433` and that port is closed everywhere; the public 443 is the gateway that answers 502; there is no public DNS record |
| The old Jenkins master can read Docker Hub | ❌ the name resolves to poisoned addresses and the addresses the public resolvers return are refused by the egress |

**⇒ The development machine is the only machine in the company that can read
Docker Hub.** The image therefore enters Harbor from there, and Harbor is not
a shortcut on the way to Docker Hub but the **only** registry the cluster can
use. What that costs, measured:

* one extra hop and one more machine that has to be awake at build time
  (the build cannot happen on the Jenkins master or on a node);
* the node-side loader step stays — `load-image.sh` (§8.2) is not replaced by
  a plain `docker pull`;
* the images built that way are `linux/amd64` only, so the multi-architecture
  artifact for the public deployment keeps coming from CI;
* the manifests have to name the Harbor reference, not the Docker Hub one, or
  the node will try to pull an image it cannot reach.

### 8.5 Publishing from Jenkins

The registry is only reachable **inside the network**, so whoever publishes to
it has to be inside the network too. That is the company's **old** Jenkins —
the hexin instance on `http://192.168.0.204:8080` (`wjk.91jinrong.com`, the
one whose 84 jobs cover the 91jinrong and xianzhi systems) — and not the newer
production publishing platform (`139.198.4.46:8443`, `deploy-yunikong…`), which
lives on a cloud segment and cannot reach the registry at all.

The job is installed there as **`involute-publish-harbor`**, a *Pipeline* job
with the script inline (`Pipeline script from SCM` is not an option: GitHub is
unreachable from that host, see below). The script itself is in the repository
and is the source of truth for both forms:

`ops/jenkins/publish-harbor.Jenkinsfile`

| Parameter | Default | Meaning |
|---|---|---|
| `TAG` | `sha-e8c5c69b3bbf` | tag to publish, `sha-<12 hex of the merge commit>` |
| `SOURCE_REGISTRY` | `docker.io` | registry the source images are read from |
| `SOURCE_NAMESPACE` | `fakechris` | namespace of the source images |
| `HARBOR_PROJECT` | `base` | Harbor project the images are pushed to |
| `HARBOR_IP` | `192.168.0.216` | the registry's real address, used when the hostname does not resolve |
| `IMAGES` | `involute-server involute-web involute-cli` | images to publish |

The credential is a global **"Username with password"** credential with the id
`harbor-registry`; it is bound with `withCredentials()`, so the log shows the
tag digest and the `linux/amd64` manifest digest of every image and never the
password. The digests it prints are exactly what `load-image.sh` wants as its
expected value on the node side.

**What the old Jenkins master can reach** (measured 2026-12-22 with throwaway
probe jobs on `192.168.0.204`, and then with the real job):

| From the Jenkins master (CentOS 7, Jenkins 2.x, only node `master`, builds run as `jenkins`) | Result |
|---|---|
| `harbor.91jinrong.com` | the name resolves to `192.168.0.236`, a gateway that answers **502** for `/v2/`; the registry's real address `192.168.0.216` answers **401** (the registry's own auth challenge) |
| `192.168.0.216:443` | ✅ the registry — reachable, and reachable **by name** since the host got the line `192.168.0.216 harbor.91jinrong.com` in its `/etc/hosts` (the certificate is issued for `*.91jinrong.com`, so the name is what makes the certificate check out) |
| Docker Hub (`registry-1.docker.io`) | ❌ the name resolves to poisoned addresses, and the addresses the public resolvers return are refused by the egress (measured with `curl --resolve` on five of them: all `000`) — hard blocked, not just a DNS problem |
| `dockerhub.azk8s.cn` (company accelerator) | TCP open, but `/v2/` answers **403**: the egress IP is not in its allowlist — and the accelerator is not ours to allowlist (§8.4) |
| `github.com` | 443 open, TLS never completes (60 s, 0 bytes) — so no checkout and no release download |
| `github.91jinrong.com` / `gitlab.91jinrong.com` | reachable, but they have no mirror of this repository (the credential in the store gets "repository not found") |
| `docker` on the agent | present but unusable: `jenkins` is not in the `docker` group, so the socket is refused |
| `sudo` | a password is required — the job cannot install anything |
| `crane` | not present by default; it was installed once by hand into `$HOME/bin` |
| `k8s.io` API `192.168.0.191:6443` | ✅ TCP open — the cluster can be driven from here (see §8.7) |
| egress IP | `183.242.48.11` — the **same** address the cluster nodes use |

So the publish path on this Jenkins is:

* ✅ **Jenkins → registry**: works. The job was triggered and pushed a real
  image; the digest it reported (`sha256:37dc9bc9…` for the tag, `sha256:302db72c…`
  for `linux/amd64`) is byte-identical to the digest the same image has on
  Docker Hub — the copy preserves the whole multi-architecture index. With the
  `/etc/hosts` line in place the job reaches the registry **by name** and the
  certificate is checked; the fallback to `192.168.0.216` with `crane
  --insecure` stays in the job for a host without that line.
* ❌ **source images**: Docker Hub is unreachable from this egress, so the job
  cannot read the `sha-<12 hex>` images that CI built. It refuses to run with a
  public source instead of half-publishing (the log says exactly which line to
  add to `/etc/hosts`).
* ➜ **The image enters Harbor from the development machine** — the only machine
  in the company that can read Docker Hub (§8.4). The one line this host still
  needed is in place:
  `192.168.0.216 harbor.91jinrong.com` in `/etc/hosts`, so the job uses the
  hostname and the certificate is checked; without it the job falls back to the
  address and skips TLS verification, which is only acceptable because the
  source is the registry itself.

**⇒ The image enters Harbor from the development machine.** See §8.6.

**Installing `crane` on the Jenkins host** (once, by hand):

```bash
# on the Jenkins host, as the jenkins user
curl -fsSL -o /tmp/crane.tgz \
  https://github.com/google/go-containerregistry/releases/download/v0.22.1/go-containerregistry_Linux_x86_64.tar.gz
tar -xzf /tmp/crane.tgz -C /tmp crane && install -m 0755 /tmp/crane "$HOME/bin/crane"
```

(the release package is named after the *distribution* architecture —
`Linux_x86_64`, not `Linux_amd64` — and the host cannot download it itself,
so the file has to be brought over from a machine that can reach GitHub.)

When it fails:

| Message | Meaning |
|---|---|
| `crane is missing` | the agent has no `crane`; install it as shown above |
| `hostname ... is not usable` | `/etc/hosts` on the Jenkins host has no entry for the registry |
| `source image is not readable` | the source registry is unreachable from the agent (Docker Hub is blocked from this egress, and the accelerator is not ours to allowlist — §8.4) |
| `push failed` / `403` | the credential has no write access to that Harbor project |
| `source manifest has no linux/amd64` | the source tag is not a multi-architecture image with an amd64 manifest |

### 8.6 Building on the development machine and pushing to Harbor

Because Docker Hub is only reachable from the development machine (§8.4), the
image is **built there** and pushed straight to Harbor — no copy from Docker
Hub, no CI, no accelerator allowlist:

```bash
export HARBOR_USERNAME=... HARBOR_PASSWORD=...      # the registry account
scripts/build-push-harbor.sh --build local-$(git rev-parse --short=12 HEAD)
```

| Mode | What it does | Needs |
|---|---|---|
| `--build` (default) | `docker buildx build --platform linux/amd64 --target <server\|web\|cli>`, the source SHA baked in as `INVOLUTE_BUILD_SHA`, then `docker push` to `harbor.91jinrong.com/base/involute-<x>:<tag>` | Docker Hub only for the **base images** (the development machine can pull them) |
| `--from-ci` | copies the images CI already built (`sha-<12 hex>`, the whole multi-architecture index) into Harbor — the digests stay byte-identical to the CI artifact | Docker Hub reachable from the development machine |

The tag defaults to `local-<12 hex of HEAD>` in `--build` mode and
`sha-<12 hex of HEAD>` in `--from-ci` mode; pass one explicitly to override.
The `local-` prefix keeps a locally built image from overwriting the digest of
the CI image with the same commit — different bytes under the same tag would
be the worst kind of confusion.

The script checks the platform **before and after** the push (a manifest that
does not contain `linux/amd64` is not accepted) and reads the registry back, so
the digests it prints are the ones `load-image.sh` wants as its expected
value. The credential only travels from the environment into a throwaway
docker config; the node's own registry credential is a usable source for it:

```bash
kubectl -n involute-lan exec involute-image-loader -- cat /hostrootdocker/config.json
```

A locally built image is `linux/amd64` only (the cluster is amd64); the
multi-architecture artifact for the public deployment keeps coming from CI.

### 8.7 Deploying to the cluster from Jenkins

The second half of the path — "a tag in Harbor → the node → the running
cluster" — is the job **`involute-deploy-lan`** on the same old Jenkins. Its
script is in the repository:

`ops/jenkins/deploy-lan.Jenkinsfile`

| Parameter | Default | Meaning |
|---|---|---|
| `TAG` | `local-20f745c430d2` | tag in Harbor to deploy |
| `IMAGES` | `involute-web` | images to load and roll out (space separated) |
| `HARBOR_PROJECT` | `base` | Harbor project the images live in |
| `NODE` | `node2` | cluster node the image is loaded onto |
| `ROLLOUT` | `true` | roll the deployments out after the load |

What it does:

1. **Self-check**: `kubectl`, `crane` and the cluster CA must exist, otherwise
   the job fails with a message that says which one is missing.
2. **Identity**: the kubeconfig is assembled inside the build from the token of
   the ServiceAccount `involute-deployer` (namespace `involute-lan`) — it may
   read pods, create and delete pods, open `pods/exec` and patch deployments,
   and nothing else — plus the CA file. Both are removed when the build ends.
3. **Load**: for every image it takes the expected `linux/amd64` digest from
   Harbor with `crane`, starts a loader pod (the node's docker socket and
   docker config, running the image the server deployment *currently* uses so
   the pod starts even before the new image is on the node), feeds
   `ops/k8s/involute-lan/load-image.sh` into it over stdin, and deletes the
   pod again.
4. **Roll out**: `kubectl set image` on the deployment — the container *and*
   the init container — then `kubectl rollout status`.
5. **Check**: it prints the pod list, the image field of every deployment and
   the result of `/health`.

What has to be installed on the Jenkins host (all one-off, by hand):

```bash
# kubectl matching the cluster (1.16.7) and crane
install -m 0755 kubectl-1.16.7 "$HOME/bin/kubectl"
install -m 0755 crane "$HOME/bin/crane"
# the cluster CA certificate
mkdir -p "$HOME/.kube" && install -m 0600 ca.crt "$HOME/.kube/ca.crt"
```

and two credentials in the Jenkins credential store:

| Id | Kind | Holds |
|---|---|---|
| `harbor-registry` | Username with password | the company registry account |
| `involute-k8s-token` | Secret text | the token of `involute-deployer` |

When it fails:

| Message | Meaning |
|---|---|
| `kubectl is missing` / `crane is missing` | the tool was not installed on the Jenkins host |
| `cluster CA is missing` | `$HOME/.kube/ca.crt` was not placed there |
| `Error from server (Forbidden)` | the ServiceAccount's role does not cover that operation |
| `摘要不符` (from the loader) | the registry served a different digest than the one the job computed — the image was replaced in between |
| `条件 met` never appears | the loader pod did not start; its image is not on the node |

