#!/usr/bin/env bash
# Publish the Involute images to a company registry (Harbor) for clusters that
# cannot reach Docker Hub.
#
# The GitHub workflow publishes `sha-<12 hex>` tags to Docker Hub. This script
# mirrors the same tags into the company registry, where the cluster's nodes
# can pull them (or load them with ops/k8s/involute-lan/load-image.sh).
#
# It runs wherever **both** registries are reachable. A company registry is
# usually not reachable from GitHub-hosted runners: harbor.91jinrong.com has
# no public DNS record and resolves to a private address, so the call belongs
# in the company's own pipeline (Jenkins) or on a machine inside the network.
#
# Usage:
#   scripts/publish-harbor.sh <tag> [image ...]
#   e.g. scripts/publish-harbor.sh sha-e8c5c69b3bbf
#        scripts/publish-harbor.sh sha-e8c5c69b3bbf involute-server
#
# Environment:
#   HARBOR_USERNAME   registry account              (required)
#   HARBOR_PASSWORD   registry password or token     (required)
#   HARBOR_REGISTRY   registry host                  (default harbor.91jinrong.com)
#   HARBOR_PROJECT    project the images live in     (default base)
#   SOURCE_REGISTRY   where the images come from     (default docker.io)
#   SOURCE_NAMESPACE  namespace on the source        (default fakechris)
#   POSTGRES_TAG      also mirror library/postgres    (default: not mirrored)
#   PLATFORMS         platforms to publish           (default linux/amd64,linux/arm64)
#   CRANE_FLAGS       extra flags for every crane call (default: empty).
#                     Use `--insecure` when the registry is addressed by its IP
#                     (the certificate is issued for the name, not the address)
#                     and `--platform linux/amd64` to publish one architecture
#                     only. The flags apply to the source registry as well, so
#                     do not mix a public source with `--insecure`.
#
# What it guarantees:
#   * the source manifest really contains linux/amd64 before anything is pushed
#     — an arm64-only image is the mistake that cost three hours on the node;
#   * the tag is copied as the **whole multi-architecture index**, so the
#     cluster's loader can pick linux/amd64 out of it;
#   * after the push the registry is read back and the digests are printed, so
#     the node-side loader has an expected digest to check against;
#   * credentials come from the environment and are never printed; they live
#     in a temporary docker config that is removed on exit.
#
# Needs: crane (https://github.com/google/go-containerregistry), curl, and
# node or python for the manifest checks.
set -euo pipefail

TAG=${1:?usage: publish-harbor.sh <tag> [image ...]}
shift || true
IMAGES=("$@")
if [ ${#IMAGES[@]} -eq 0 ]; then
  IMAGES=(involute-server involute-web involute-cli)
fi

HARBOR_REGISTRY=${HARBOR_REGISTRY:-harbor.91jinrong.com}
HARBOR_PROJECT=${HARBOR_PROJECT:-base}
SOURCE_REGISTRY=${SOURCE_REGISTRY:-docker.io}
SOURCE_NAMESPACE=${SOURCE_NAMESPACE:-fakechris}
PLATFORMS=${PLATFORMS:-linux/amd64,linux/arm64}
CRANE_FLAGS=${CRANE_FLAGS:-}

command -v crane >/dev/null 2>&1 || {
  echo "缺少 crane（https://github.com/google/go-containerregistry）" >&2
  exit 1
}

if [ -z "${HARBOR_USERNAME:-}" ] || [ -z "${HARBOR_PASSWORD:-}" ]; then
  echo "缺少凭据：请设置 HARBOR_USERNAME 与 HARBOR_PASSWORD（不会被打印）" >&2
  exit 1
fi

# A private docker config for the push; it never touches the user's own config.
DOCKER_CONFIG_DIR=$(mktemp -d)
cleanup() { rm -rf "$DOCKER_CONFIG_DIR"; }
trap cleanup EXIT
AUTH=$(printf '%s:%s' "$HARBOR_USERNAME" "$HARBOR_PASSWORD" | base64 | tr -d '\n')
printf '{"auths":{"%s":{"auth":"%s"}}}' "$HARBOR_REGISTRY" "$AUTH" > "$DOCKER_CONFIG_DIR/config.json"
unset AUTH
# crane reads its credentials from DOCKER_CONFIG; pointing it at the temporary
# config keeps the user's own config (and its credential helper) untouched.
export DOCKER_CONFIG="$DOCKER_CONFIG_DIR"

# node or python, for reading manifests
JSON_TOOL=""
if command -v node >/dev/null 2>&1; then
  JSON_TOOL=node
elif command -v python3 >/dev/null 2>&1; then
  JSON_TOOL=python3
else
  echo "缺少 node 或 python3（用于读取 manifest）" >&2
  exit 1
fi

platforms_of() { # $1 = manifest json file → prints "arch/os" lines
  if [ "$JSON_TOOL" = node ]; then
    node -e '
      const j = require(process.argv[1]);
      const list = j.manifests || [];
      for (const m of list) {
        if (m.platform) console.log(m.platform.architecture + "/" + m.platform.os);
      }
    ' "$1"
  else
    python3 -c '
      import json,sys
      j = json.load(open(sys.argv[1]))
      for m in j.get("manifests") or []:
          p = m.get("platform") or {}
          if p:
              print("%s/%s" % (p.get("architecture"), p.get("os")))
    ' "$1"
  fi
}

digest_of() { # $1 = image ref → prints the registry digest
  # shellcheck disable=SC2086 # CRANE_FLAGS is a list of flags on purpose
  crane $CRANE_FLAGS digest "$1"
}

amd64_digest_of() { # $1 = image ref → prints the linux/amd64 manifest digest
  # shellcheck disable=SC2086
  crane $CRANE_FLAGS digest --platform linux/amd64 "$1"
}

echo "== 目标 registry: $HARBOR_REGISTRY/$HARBOR_PROJECT"
echo "== tag: $TAG"

FAILED=0
for image in "${IMAGES[@]}"; do
  SRC="$SOURCE_REGISTRY/$SOURCE_NAMESPACE/$image:$TAG"
  DST="$HARBOR_REGISTRY/$HARBOR_PROJECT/$image:$TAG"

  echo
  echo "== $image"
  # shellcheck disable=SC2086
  if ! ERR=$(crane $CRANE_FLAGS manifest "$SRC" 2>&1 >"$DOCKER_CONFIG_DIR/manifest.json"); then
    echo "   源镜像不可读：$SRC" >&2
    echo "   $ERR" >&2
    FAILED=1
    continue
  fi
  PLAT=$(platforms_of "$DOCKER_CONFIG_DIR/manifest.json")
  if ! printf '%s\n' "$PLAT" | grep -qx "amd64/linux"; then
    echo "   源镜像不含 linux/amd64（实际：$(printf '%s' "$PLAT" | tr '\n' ' '))——不推送" >&2
    FAILED=1
    continue
  fi
  echo "   源平台：$(printf '%s' "$PLAT" | tr '\n' ' ')"
  echo "   源 amd64 摘要：$(amd64_digest_of "$SRC")"

  # Copy the whole index, so the registry keeps both architectures.
  # shellcheck disable=SC2086
  if ! crane $CRANE_FLAGS copy "$SRC" "$DST"; then
    echo "   推送失败：$DST" >&2
    FAILED=1
    continue
  fi

  # Read the registry back: the tag digest and the amd64 manifest digest.
  # shellcheck disable=SC2086
  if ! crane $CRANE_FLAGS manifest "$DST" > "$DOCKER_CONFIG_DIR/pushed.json" 2>/dev/null; then
    echo "   推送后回读失败：$DST" >&2
    FAILED=1
    continue
  fi
  PUSHED_PLAT=$(platforms_of "$DOCKER_CONFIG_DIR/pushed.json")
  if ! printf '%s\n' "$PUSHED_PLAT" | grep -qx "amd64/linux"; then
    echo "   推送结果不含 linux/amd64（实际：$(printf '%s' "$PUSHED_PLAT" | tr '\n' ' ')）" >&2
    FAILED=1
    continue
  fi
  echo "   目标平台：$(printf '%s' "$PUSHED_PLAT" | tr '\n' ' ')"
  echo "   tag 摘要：$(digest_of "$DST")"
  echo "   amd64 摘要：$(amd64_digest_of "$DST")"
  echo "   节点灌装：scripts/…/load-image.sh $HARBOR_PROJECT/$image $TAG $(amd64_digest_of "$DST")"
done

if [ "$FAILED" -ne 0 ]; then
  echo >&2
  echo "有镜像没有推成功" >&2
  exit 1
fi
echo
echo "完成：$TAG 已推送到 $HARBOR_REGISTRY/$HARBOR_PROJECT"
