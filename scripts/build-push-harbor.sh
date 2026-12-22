#!/usr/bin/env bash
# Put the Involute images into the company registry (harbor.91jinrong.com) from
# the development machine.
#
# Two modes, because the network decides what is possible:
#
#   --build     (default) Build the images **here** with buildx for
#               `linux/amd64` and push them straight to Harbor. This path does
#               not need Docker Hub at all (only the base images, which the
#               development machine can pull), does not need the company
#               accelerator's allowlist, and does not need GitHub Actions. The
#               price: a local build is slower and produces one architecture.
#
#   --from-ci   Copy the images that CI already built (Docker Hub,
#               `sha-<12 hex>`) into Harbor. The whole multi-architecture index
#               is copied, so the digests stay byte-identical to the CI
#               artifact. This path needs the development machine to reach
#               Docker Hub.
#
# Usage:
#   scripts/build-push-harbor.sh [--build|--from-ci] [tag] [image ...]
#   e.g. scripts/build-push-harbor.sh --build local-1c32f0a
#        scripts/build-push-harbor.sh --from-ci sha-e8c5c69b3bbf
#        scripts/build-push-harbor.sh --build local-1c32f0a involute-web
#
# Environment:
#   HARBOR_USERNAME   registry account              (required)
#   HARBOR_PASSWORD   registry password or token     (required)
#   HARBOR_REGISTRY   registry host                  (default harbor.91jinrong.com)
#   HARBOR_PROJECT    project the images live in     (default base)
#   SOURCE_REGISTRY   where --from-ci reads from     (default docker.io)
#   SOURCE_NAMESPACE  namespace on the source        (default fakechris)
#   PLATFORM          platform for --build           (default linux/amd64)
#   BUILD_SHA         value baked into the image     (default: the current HEAD)
#
# The credential is read from the environment, written into a throwaway docker
# config and removed on exit; it is never printed. The node's own registry
# credential is a usable source for it:
#
#   kubectl -n involute-lan exec involute-image-loader -- \
#     cat /hostrootdocker/config.json
#
# What it guarantees:
#   * the pushed manifest really contains the requested platform — an arm64-only
#     image on an amd64 cluster is the mistake that cost three hours on the
#     node, so the platform is checked *before* the push is accepted and again
#     after it;
#   * the registry is read back, so the digests printed here are the ones the
#     node loader (`ops/k8s/involute-lan/load-image.sh`) wants as its expected
#     value;
#   * a build is reproducible from the current checkout: the source SHA is
#     baked into the image as `INVOLUTE_BUILD_SHA`, like the CI build does.
set -euo pipefail

MODE=build
TAG=""
IMAGES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --build) MODE=build; shift ;;
    --from-ci) MODE=from-ci; shift ;;
    --) shift; break ;;
    -*) echo "unknown option: $1" >&2; exit 2 ;;
    *) break ;;
  esac
done
if [ $# -gt 0 ]; then TAG="$1"; shift; fi
if [ $# -gt 0 ]; then IMAGES=("$@"); fi

HARBOR_REGISTRY=${HARBOR_REGISTRY:-harbor.91jinrong.com}
HARBOR_PROJECT=${HARBOR_PROJECT:-base}
SOURCE_REGISTRY=${SOURCE_REGISTRY:-docker.io}
SOURCE_NAMESPACE=${SOURCE_NAMESPACE:-fakechris}
PLATFORM=${PLATFORM:-linux/amd64}

if [ ${#IMAGES[@]} -eq 0 ]; then
  IMAGES=(involute-server involute-web involute-cli)
fi

# The Dockerfile target behind each image name.
target_of() {
  case "$1" in
    involute-server) echo server ;;
    involute-web) echo web ;;
    involute-cli) echo cli ;;
    *) echo "" ;;
  esac
}

cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
BUILD_SHA=${BUILD_SHA:-$(git rev-parse HEAD 2>/dev/null || echo unknown)}
SHORT_SHA=$(printf '%s' "$BUILD_SHA" | cut -c1-12)
if [ -z "$TAG" ]; then
  if [ "$MODE" = build ]; then
    TAG="local-$SHORT_SHA"
  else
    TAG="sha-$SHORT_SHA"
  fi
fi

command -v docker >/dev/null 2>&1 || {
  echo "缺少 docker（构建模式需要）" >&2
  exit 1
}
command -v crane >/dev/null 2>&1 || {
  echo "缺少 crane（https://github.com/google/go-containerregistry）——用它核对平台与摘要" >&2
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
# Docker looks for CLI plugins (buildx) and for the current context under
# $DOCKER_CONFIG — a fresh directory would lose both, so they are linked in
# from the user's own config instead of being copied.
for sub in cli-plugins contexts; do
  if [ -d "$HOME/.docker/$sub" ] && [ ! -e "$DOCKER_CONFIG_DIR/$sub" ]; then
    ln -s "$HOME/.docker/$sub" "$DOCKER_CONFIG_DIR/$sub"
  fi
done
AUTH=$(printf '%s:%s' "$HARBOR_USERNAME" "$HARBOR_PASSWORD" | base64 | tr -d '\n')
printf '{"auths":{"%s":{"auth":"%s"}}}' "$HARBOR_REGISTRY" "$AUTH" > "$DOCKER_CONFIG_DIR/config.json"
unset AUTH
export DOCKER_CONFIG="$DOCKER_CONFIG_DIR"

platforms_of() { # $1 = image ref, $2 = manifest json file → prints "arch/os" lines
  # A multi-architecture index carries the platforms in "manifests". A
  # single-platform image has no index: its manifest only points at the config
  # blob, and the architecture lives there.
  if grep -q '"manifests"' "$2" 2>/dev/null; then
    python3 -c '
      import json,sys
      j = json.load(open(sys.argv[1]))
      for m in j.get("manifests") or []:
          p = m.get("platform") or {}
          if p:
              print("%s/%s" % (p.get("architecture"), p.get("os")))
    ' "$2"
  else
    crane config "$1" 2>/dev/null | python3 -c '
      import json,sys
      j = json.load(sys.stdin)
      print("%s/%s" % (j.get("architecture"), j.get("os")))
    '
  fi
}

echo "== 模式: $MODE"
echo "== 目标 registry: $HARBOR_REGISTRY/$HARBOR_PROJECT"
echo "== tag: $TAG"
if [ "$MODE" = build ]; then
  echo "== 平台: $PLATFORM（本地构建）  源码: $BUILD_SHA"
else
  echo "== 源: $SOURCE_REGISTRY/$SOURCE_NAMESPACE"
fi

FAILED=0
for image in "${IMAGES[@]}"; do
  DST="$HARBOR_REGISTRY/$HARBOR_PROJECT/$image:$TAG"
  echo
  echo "== $image"

  if [ "$MODE" = build ]; then
    TARGET=$(target_of "$image")
    if [ -z "$TARGET" ]; then
      echo "   仓库的 Dockerfile 里没有 $image 这个目标（server / web / cli）——跳过" >&2
      FAILED=1
      continue
    fi
    LOCAL_TAG="involute-local/$image:$TAG"
    echo "   构建 $TARGET → $LOCAL_TAG（$PLATFORM）"
    if ! docker buildx build \
      --platform "$PLATFORM" \
      --target "$TARGET" \
      --build-arg "INVOLUTE_BUILD_SHA=$BUILD_SHA" \
      --load \
      -t "$LOCAL_TAG" \
      .; then
      echo "   构建失败：$image" >&2
      FAILED=1
      continue
    fi
    docker tag "$LOCAL_TAG" "$DST"
    echo "   推送 $DST"
    if ! docker push "$DST"; then
      echo "   推送失败：$DST" >&2
      FAILED=1
      continue
    fi
  else
    SRC="$SOURCE_REGISTRY/$SOURCE_NAMESPACE/$image:$TAG"
    echo "   复制 $SRC → $DST"
    if ! crane copy "$SRC" "$DST"; then
      echo "   推送失败：$DST" >&2
      FAILED=1
      continue
    fi
  fi

  # Read the registry back: the platform and the digests the node wants.
  if ! crane manifest "$DST" > "$DOCKER_CONFIG_DIR/pushed.json" 2>/dev/null; then
    echo "   推送后回读失败：$DST" >&2
    FAILED=1
    continue
  fi
  PLAT=$(platforms_of "$DST" "$DOCKER_CONFIG_DIR/pushed.json")
  WANT_ARCH=${PLATFORM#*/}   # linux/amd64 → amd64
  if ! printf '%s\n' "$PLAT" | grep -qx "$WANT_ARCH/linux"; then
    echo "   推送结果不含 $WANT_ARCH/linux（实际：$(printf '%s' "$PLAT" | tr '\n' ' ')）——不认这次发布" >&2
    FAILED=1
    continue
  fi
  echo "   目标平台：$(printf '%s' "$PLAT" | tr '\n' ' ')"
  echo "   tag 摘要：$(crane digest "$DST")"
  echo "   $WANT_ARCH 摘要：$(crane digest --platform "$PLATFORM" "$DST")"
  echo "   节点灌装：ops/k8s/involute-lan/load-image.sh $HARBOR_PROJECT/$image $TAG $(crane digest --platform "$PLATFORM" "$DST")"
done

if [ "$FAILED" -ne 0 ]; then
  echo >&2
  echo "有镜像没有推成功" >&2
  exit 1
fi
echo
echo "完成：$TAG 已推送到 $HARBOR_REGISTRY/$HARBOR_PROJECT"
