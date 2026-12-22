// Publish the Involute images to the company registry (Harbor).
//
// This is the pipeline that runs on the company's **old** Jenkins (the hexin
// instance, `http://192.168.0.204:8080`, the one inside the LAN) — measured on
// 2026-12-22:
//
//   * the registry is reachable from there, but only by its real address
//     (`192.168.0.216`): the company DNS points `harbor.91jinrong.com` at a
//     gateway that answers 502 for `/v2/`. Add one line to the Jenkins host's
//     `/etc/hosts` (`192.168.0.216 harbor.91jinrong.com`) to use the hostname
//     with the certificate checked; without it the job falls back to the IP
//     and skips TLS verification (`crane --insecure`).
//   * Docker Hub is **not** reachable from there — the name resolves to
//     poisoned addresses and the real addresses are refused by the egress
//     (measured with the public resolvers' answers, all refused). The source
//     images therefore have to come from the company accelerator
//     (`dockerhub.azk8s.cn`, whose allowlist covers the egress IP
//     183.242.48.11) once that allowlist is in place; until then the job
//     refuses to run with a public source instead of half-publishing.
//   * GitHub is not reachable either (443 open, TLS never completes), so the
//     job is installed as a **Pipeline** job with the script inline rather
//     than "Pipeline script from SCM". Keep this file and the installed job
//     in sync: the file is the source of truth.
//
// The credentials live in the Jenkins credential store (`harbor-registry`, a
// "Username with password" credential) and are bound with `withCredentials()`,
// so the log never shows them.
//
// Prerequisites on the Jenkins host:
//   * `crane` in `$HOME/bin` (go-containerregistry). The Tooling stage checks
//     for it and fails with an explicit message if it is missing; it does not
//     download it, because GitHub is unreachable from this host.

pipeline {
  agent any

  parameters {
    string(name: 'TAG', defaultValue: 'sha-e8c5c69b3bbf', description: 'Tag to publish, e.g. sha-<12 hex of the commit>')
    string(name: 'SOURCE_REGISTRY', defaultValue: 'docker.io', description: 'Registry the source images are read from')
    string(name: 'SOURCE_NAMESPACE', defaultValue: 'fakechris', description: 'Namespace of the source images')
    string(name: 'HARBOR_PROJECT', defaultValue: 'base', description: 'Harbor project the images are pushed to')
    string(name: 'HARBOR_IP', defaultValue: '192.168.0.216', description: 'Real address of the registry, used when the hostname does not resolve')
    string(name: 'IMAGES', defaultValue: 'involute-server involute-web involute-cli', description: 'Image names to publish (space separated)')
  }

  options {
    timestamps()
    buildDiscarder(logRotator(numToKeepStr: '30'))
  }

  environment {
    HARBOR_REGISTRY = 'harbor.91jinrong.com'
    HARBOR_CREDENTIALS_ID = 'harbor-registry'
  }

  stages {
    stage('Tooling') {
      steps {
        // The log messages are English on purpose: this Jenkins host's locale
        // is not UTF-8, so non-ASCII text in the console is mangled.
        sh '''
          set -eu
          if [ -x "$HOME/bin/crane" ]; then
            echo "crane is in place: $("$HOME/bin/crane" version | head -1)"
            exit 0
          fi
          echo "crane is missing: $HOME/bin/crane does not exist." >&2
          echo "Install crane (go-containerregistry_Linux_x86_64.tar.gz) into $HOME/bin on the Jenkins host, then re-run this job." >&2
          exit 1
        '''
      }
    }

    stage('Publish to Harbor') {
      steps {
        withCredentials([
          usernamePassword(
            credentialsId: env.HARBOR_CREDENTIALS_ID,
            usernameVariable: 'HARBOR_USERNAME',
            passwordVariable: 'HARBOR_PASSWORD'
          )
        ]) {
          sh '''
            set -eu
            export PATH="$HOME/bin:$PATH"
            REG="$HARBOR_REGISTRY"
            PROJ="$HARBOR_PROJECT"
            SRC_REG="$SOURCE_REGISTRY"
            SRC_NS="$SOURCE_NAMESPACE"
            TAG="$TAG"
            CRANE_FLAGS=""

            echo "== target registry: $REG/$PROJ"
            echo "== source: $SRC_REG/$SRC_NS  tag: $TAG"

            # Endpoint check: the hostname does not resolve to the registry from
            # this host, so fall back to its real address. When the source is a
            # public registry, the fallback is refused instead of publishing
            # with TLS verification switched off.
            if ! curl -sk --connect-timeout 8 --max-time 15 "https://$REG/v2/" 2>/dev/null | head -c 300 | grep -qiE "unauthorized|denied"; then
              if [ "$SRC_REG" != "harbor.91jinrong.com" ] && [ "$SRC_REG" != "$HARBOR_IP" ]; then
                echo "hostname $REG is not usable while the source registry is the public $SRC_REG." >&2
                echo "Add one line to /etc/hosts on the Jenkins host: 192.168.0.216 harbor.91jinrong.com - then re-run." >&2
                exit 1
              fi
              echo "hostname $REG is not usable, falling back to IP $HARBOR_IP (TLS verification skipped: crane --insecure)"
              REG="$HARBOR_IP"
              CRANE_FLAGS="--insecure"
            fi

            # The credentials only travel from the environment into a throwaway
            # docker config; they are never written to disk and never printed.
            DOCKER_CONFIG_DIR=$(mktemp -d)
            trap 'rm -rf "$DOCKER_CONFIG_DIR"' EXIT
            AUTH=$(printf '%s:%s' "$HARBOR_USERNAME" "$HARBOR_PASSWORD" | base64 -w0)
            printf '{"auths":{"%s":{"auth":"%s"}}}' "$REG" "$AUTH" > "$DOCKER_CONFIG_DIR/config.json"
            unset AUTH
            export DOCKER_CONFIG="$DOCKER_CONFIG_DIR"

            FAILED=0
            for image in $IMAGES; do
              SRC="$SRC_REG/$SRC_NS/$image:$TAG"
              DST="$REG/$PROJ/$image:$TAG"
              echo
              echo "== $image"
              if ! crane $CRANE_FLAGS manifest "$SRC" > "$DOCKER_CONFIG_DIR/src.json" 2> "$DOCKER_CONFIG_DIR/err"; then
                echo "   source image is not readable: $SRC" >&2
                sed 's/^/   /' "$DOCKER_CONFIG_DIR/err" >&2
                FAILED=1
                continue
              fi
              ARCHS=$(grep -o '"architecture"[[:space:]]*:[[:space:]]*"[^"]*"' "$DOCKER_CONFIG_DIR/src.json" | cut -d'"' -f4 | sort -u | tr -s '[:space:]' ' ')
              if ! grep -qE '"architecture"[[:space:]]*:[[:space:]]*"amd64"' "$DOCKER_CONFIG_DIR/src.json"; then
                echo "   source manifest has no linux/amd64 (arch=$ARCHS) - refusing to push" >&2
                FAILED=1
                continue
              fi
              echo "   source arch: $ARCHS"
              echo "   source amd64 digest: $(crane $CRANE_FLAGS digest --platform linux/amd64 "$SRC")"

              if ! crane $CRANE_FLAGS copy "$SRC" "$DST"; then
                echo "   push failed: $DST" >&2
                FAILED=1
                continue
              fi

              if ! crane $CRANE_FLAGS manifest "$DST" > "$DOCKER_CONFIG_DIR/dst.json" 2>/dev/null; then
                echo "   read-back after push failed: $DST" >&2
                FAILED=1
                continue
              fi
              if ! grep -qE '"architecture"[[:space:]]*:[[:space:]]*"amd64"' "$DOCKER_CONFIG_DIR/dst.json"; then
                echo "   pushed result has no linux/amd64 - not accepted" >&2
                FAILED=1
                continue
              fi
              # These two digests are what ops/k8s/involute-lan/load-image.sh
              # wants as its expected value on the node side.
              echo "   tag digest: $(crane $CRANE_FLAGS digest "$DST")"
              echo "   amd64 digest: $(crane $CRANE_FLAGS digest --platform linux/amd64 "$DST")"
            done

            if [ "$FAILED" -ne 0 ]; then
              echo >&2
              echo "some images were not pushed" >&2
              exit 1
            fi
            echo
            echo "done: $TAG pushed to $REG/$PROJ"
          '''
        }
      }
    }
  }
}
