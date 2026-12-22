#!/bin/bash
# Load one image from a private registry into a node's docker, without `docker pull`.
#
# Why not `docker pull`: on the node this was written for (CentOS 7, docker
# 18.09.7) the daemon's own puller stalls on large blobs — `curl` fetches the
# same blob from the same machine at tens of MB/s while dockerd crawls at about
# 1 KB/s. This script fetches the layers with curl, unpacks them into a legacy
# docker-archive and hands it to the daemon over its unix socket
# (`POST /images/load`). It does not change the daemon configuration and does
# not restart it, so nothing else on the node is disturbed.
#
# Usage:
#   load-image.sh <project/repo> <tag> [expected-digest]
#   e.g. load-image.sh base/involute-server sha-e8c5c69b3bbf sha256:2265c91b...
#
# The optional third argument is the digest the registry reported for the tag or
# for the linux/amd64 manifest; the script refuses to continue when neither
# matches what the registry served.
#
# Environment (all optional):
#   REGISTRY     registry host                 (default harbor.91jinrong.com)
#   DOCKER_CFG   docker config.json that holds (default /root/.docker/config.json)
#                the registry credentials
#   DOCKER_SOCK  docker unix socket            (default /var/run/docker.sock)
#   DOCKER_API   docker API version            (default v1.39)
#   WORKDIR      scratch directory             (default /tmp/imgload-<repo>)
#
# Needs: bash, curl, tar, gunzip and node. Credentials are read at run time from
# the docker config file; nothing secret is stored in this script or in the
# image archive it writes.
#
# The script is idempotent: running it again for the same tag reloads the same
# content and leaves running containers alone.
set -eu

REPO=${1:?usage: load-image.sh <project/repo> <tag> [expected-digest]}
TAG=${2:?usage: load-image.sh <project/repo> <tag> [expected-digest]}
EXPECTED=${3:-}
REG=${REGISTRY:-harbor.91jinrong.com}
CFGFILE=${DOCKER_CFG:-/root/.docker/config.json}
SOCK=${DOCKER_SOCK:-/var/run/docker.sock}
API=${DOCKER_API:-v1.39}
W=${WORKDIR:-/tmp/imgload-$REPO}

for tool in node curl tar gunzip; do
  command -v "$tool" >/dev/null 2>&1 || { echo "缺少 $tool" >&2; exit 1; }
done

mkdir -p "$W/layers"
cd "$W"

cat > reg.js <<'JS'
'use strict';
// Small helper: JSON handling and unix-socket HTTP to the docker daemon.
const fs = require('fs');
const http = require('http');

const cmd = process.argv[2];
const args = process.argv.slice(3);

function readStdin() {
  return new Promise((resolve) => {
    let d = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => (d += c));
    process.stdin.on('end', () => resolve(d));
  });
}

function daemon(sock, path, options) {
  options = options || {};
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        socketPath: sock,
        path,
        method: options.method || 'GET',
        headers: options.headers || {},
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () =>
          resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') })
        );
      }
    );
    req.on('error', reject);
    if (options.stream) options.stream.pipe(req);
    else req.end();
  });
}

async function main() {
  if (cmd === 'creds') {
    const cfg = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    const entry = (cfg.auths || {})[args[1]] || {};
    process.stdout.write(Buffer.from(entry.auth || '', 'base64').toString());
    return;
  }
  if (cmd === 'token') {
    const d = JSON.parse(await readStdin());
    process.stdout.write(d.token || '');
    return;
  }
  if (cmd === 'digest') {
    for (const line of fs.readFileSync(args[0], 'utf8').split('\n')) {
      if (line.toLowerCase().startsWith('docker-content-digest:')) {
        process.stdout.write(line.split(':').slice(1).join(':').trim());
        return;
      }
    }
    return;
  }
  if (cmd === 'pick') {
    const d = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    if (!d.manifests) return; // single-architecture manifest
    const hit = d.manifests.find(
      (m) => m.platform && m.platform.architecture === 'amd64' && m.platform.os === 'linux'
    );
    if (hit) process.stdout.write(hit.digest);
    return;
  }
  if (cmd === 'config') {
    const d = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    process.stdout.write(d.config.digest);
    return;
  }
  if (cmd === 'layers') {
    const d = JSON.parse(fs.readFileSync(args[0], 'utf8'));
    for (const l of d.layers) process.stdout.write(l.digest + ' ' + l.size + '\n');
    return;
  }
  if (cmd === 'archive') {
    const n = Number(args[0]);
    const repo = args[1];
    const tag = args[2];
    const reg = args[3];
    const layers = [];
    for (let k = 1; k <= n; k += 1) layers.push('layers/l' + k + '/layer.tar');
    // a docker-archive manifest.json must be a JSON array
    fs.writeFileSync(
      'manifest.json',
      JSON.stringify([{ Config: 'config.json', RepoTags: [reg + '/' + repo + ':' + tag], Layers: layers }])
    );
    return;
  }
  if (cmd === 'load') {
    const [sock, api, tar] = args;
    const size = fs.statSync(tar).size;
    const res = await daemon(sock, '/' + api + '/images/load?nocache=false', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-tar', 'Content-Length': String(size) },
      stream: fs.createReadStream(tar),
    });
    process.stdout.write('load HTTP ' + res.status + ' ' + res.body.slice(0, 200) + '\n');
    process.exit(res.status < 300 ? 0 : 1);
  }
  if (cmd === 'verify') {
    const [sock, api, want] = args;
    const info = JSON.parse((await daemon(sock, '/' + api + '/info')).body || '{}');
    const nodeArch = { x86_64: 'amd64', aarch64: 'arm64', amd64: 'amd64', arm64: 'arm64' }[
      info.Architecture
    ];
    const images = JSON.parse((await daemon(sock, '/' + api + '/images/json')).body || '[]');
    const tags = images.flatMap((i) => i.RepoTags || []);
    if (!tags.includes(want)) {
      process.stdout.write('节点上没有标签 ' + want + '\n');
      process.exit(1);
    }
    const detail = JSON.parse(
      (await daemon(sock, '/' + api + '/images/' + encodeURIComponent(want) + '/json')).body || '{}'
    );
    process.stdout.write(
      '节点镜像：' + want + '  id=' + String(detail.Id || '').replace('sha256:', '').slice(0, 12) +
        '  arch=' + detail.Architecture + '/' + detail.Os + '\n'
    );
    if (nodeArch && detail.Architecture && detail.Architecture !== nodeArch) {
      process.stdout.write(
        '架构不符：节点是 ' + nodeArch + '，镜像是 ' + detail.Architecture + '\n'
      );
      process.exit(1);
    }
    return;
  }
  process.stderr.write('unknown command: ' + cmd + '\n');
  process.exit(2);
}

main().catch((err) => {
  process.stderr.write(String((err && err.stack) || err) + '\n');
  process.exit(1);
});
JS

# --- credentials and pull token -------------------------------------------
AUTH=$(node reg.js creds "$CFGFILE" "$REG")
[ -n "$AUTH" ] || { echo "在 $CFGFILE 里找不到 $REG 的凭据" >&2; exit 1; }
USER=${AUTH%%:*}
PASS=${AUTH#*:}
TOK=$(curl -s --max-time 20 -u "$USER:$PASS" \
  "https://$REG/service/token?service=harbor-registry&scope=repository:$REPO:pull" \
  | node reg.js token)
[ -n "$TOK" ] || { echo "取 pull token 失败" >&2; exit 1; }

ACCEPT="Accept: application/vnd.docker.distribution.manifest.list.v2+json,application/vnd.docker.distribution.manifest.v2+json,application/vnd.oci.image.manifest.v1+json,application/vnd.oci.image.index.v1+json"

# --- manifest: pick linux/amd64 out of a multi-architecture index ---------
curl -s --max-time 30 -D h-index.txt -H "Authorization: Bearer $TOK" -H "$ACCEPT" \
  "https://$REG/v2/$REPO/manifests/$TAG" -o index.json
DIGEST_INDEX=$(node reg.js digest h-index.txt)
MF=$(node reg.js pick index.json)
if [ -n "$MF" ]; then
  curl -s --max-time 30 -D h-man.txt -H "Authorization: Bearer $TOK" -H "$ACCEPT" \
    "https://$REG/v2/$REPO/manifests/$MF" -o manifest.json
  DIGEST_MAN=$(node reg.js digest h-man.txt)
else
  cp index.json manifest.json
  DIGEST_MAN="$DIGEST_INDEX"
fi
echo "tag 摘要:   ${DIGEST_INDEX:-未知}"
echo "镜像摘要:   ${DIGEST_MAN:-未知}"

if [ -n "$EXPECTED" ] && [ "$EXPECTED" != "$DIGEST_INDEX" ] && [ "$EXPECTED" != "$DIGEST_MAN" ]; then
  echo "摘要不符：期望 $EXPECTED" >&2
  exit 1
fi

CFG=$(node reg.js config manifest.json)
LAYERS=$(node reg.js layers manifest.json)
echo "config: $CFG"

# --- blobs: curl and gunzip, the daemon is not involved -------------------
curl -sL --max-time 180 -H "Authorization: Bearer $TOK" \
  "https://$REG/v2/$REPO/blobs/$CFG" -o config.json
i=0
while read -r dg sz; do
  [ -z "$dg" ] && continue
  i=$((i + 1))
  mkdir -p "layers/l$i"
  curl -sL --max-time 900 -H "Authorization: Bearer $TOK" \
    "https://$REG/v2/$REPO/blobs/$dg" -o "layers/l$i/l.gz"
  gunzip -c "layers/l$i/l.gz" > "layers/l$i/layer.tar"
  echo "  层 $i 完成（压缩 $sz）"
done <<< "$LAYERS"

node reg.js archive "$i" "$REPO" "$TAG" "$REG"
tar -cf image.tar manifest.json config.json layers
echo "tar: $(du -sh image.tar | cut -f1)"

# --- hand it to the daemon, then check what the node ended up with --------
node reg.js load "$SOCK" "$API" image.tar
node reg.js verify "$SOCK" "$API" "$REG/$REPO:$TAG"

rm -rf layers image.tar config.json manifest.json index.json h-index.txt h-man.txt
echo "完成：$REG/$REPO:$TAG"
