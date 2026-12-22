// Publish the Involute images to the company registry (Harbor).
//
// This is the Jenkins counterpart of scripts/publish-harbor.sh: the script is
// the thing that does the work, this file is the pipeline that calls it. Copy
// it into a Jenkins "Pipeline script" job (or point a job at it with
// "Pipeline script from SCM"), adjust the two values marked below, and run it.
//
// Why it is not a GitHub Actions workflow: the company registry has no public
// DNS record and resolves to a private address, so a GitHub-hosted runner can
// neither resolve nor reach it. A Jenkins agent inside the network can.
//
// Prerequisites on the agent:
//   * access to Docker Hub and to the company registry (if Docker Hub needs a
//     proxy here, set HTTPS_PROXY / HTTP_PROXY — and NO_PROXY for the
//     registry, or the proxy will swallow it);
//   * permission to write to the registry project (the pipeline uses a
//     Jenkins credential, never a literal password).
//
// The pipeline never prints the credentials: they are bound by
// withCredentials() and masked in the log.

pipeline {
  agent any

  options {
    timestamps()
    buildDiscarder(logRotator(numToKeepStr: '30'))
  }

  environment {
    // ---- adjust these two for your registry -------------------------------
    HARBOR_REGISTRY = 'harbor.91jinrong.com'
    HARBOR_PROJECT = 'base'
    // The id of a Jenkins "Username with password" credential for that
    // registry. The credential itself lives in the Jenkins credential store.
    HARBOR_CREDENTIALS_ID = 'harbor-registry'
    // ----------------------------------------------------------------------
    CRANE_VERSION = '0.22.1'
  }

  stages {
    stage('Checkout') {
      steps {
        // The route to github.com from this agent is flaky: `git fetch` has
        // been seen failing with "GnuTLS recv error (-110): The TLS connection
        // was non-properly terminated", i.e. the transfer is cut mid-stream
        // rather than refused. A retry is the right medicine for that.
        retry(3) {
          checkout scm
        }
      }
    }

    stage('Tooling') {
      steps {
        // The publish script needs crane. Install it if the agent has none.
        //
        // The release asset is named after the *distribution* architecture
        // (x86_64), not the OCI platform name (amd64): asking for
        // go-containerregistry_Linux_amd64.tar.gz is a 404.
        //
        // It lands in $HOME/bin rather than /usr/local/bin: an agent account
        // has no business needing sudo to install a build tool. The publish
        // stage puts that directory on PATH for its own shell.
        sh '''
          set -eu
          if command -v crane >/dev/null 2>&1; then
            echo "crane already present: $(crane version | head -1)"
            exit 0
          fi
          if [ -x "$HOME/bin/crane" ]; then
            echo "crane already installed: $("$HOME/bin/crane" version | head -1)"
            exit 0
          fi
          case "$(uname -m)" in
            x86_64)  ARCH=x86_64 ;;
            aarch64) ARCH=arm64 ;;
            *) echo "unsupported architecture: $(uname -m)" >&2; exit 1 ;;
          esac
          TMP="$(mktemp -d)"
          URL="https://github.com/google/go-containerregistry/releases/download/v${CRANE_VERSION}/go-containerregistry_Linux_${ARCH}.tar.gz"
          # The same flaky route: a download has been seen ending with
          # "curl: (52) Empty reply from server". Retry the whole transfer
          # rather than relying on curl's --retry, whose error set differs
          # between versions.
          attempt=1
          until curl -fsSL --connect-timeout 15 --max-time 300 "$URL" -o "$TMP/crane.tgz"; do
            if [ "$attempt" -ge 3 ]; then
              echo "下载 crane 失败（已重试 $attempt 次）：$URL" >&2
              exit 1
            fi
            echo "下载 crane 第 $attempt 次失败，3 秒后重试" >&2
            attempt=$((attempt + 1))
            sleep 3
          done
          tar -xzf "$TMP/crane.tgz" -C "$TMP" crane
          mkdir -p "$HOME/bin"
          install -m 0755 "$TMP/crane" "$HOME/bin/crane"
          rm -rf "$TMP"
          "$HOME/bin/crane" version | head -1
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
          script {
            def sha = sh(script: 'git rev-parse HEAD', returnStdout: true).trim()
            def tag = "sha-${sha[0..11]}"
            echo "发布 ${tag}"
            sh '''
              set -eu
              export PATH="$HOME/bin:$PATH"
              ./scripts/publish-harbor.sh ''' + tag + '''
            '''
          }
        }
      }
    }
  }

  post {
    always {
      // The publish script prints the tag digest and the linux/amd64 manifest
      // digest of every image it pushed — keep them next to the build log.
      echo "摘要以 publish-harbor.sh 的输出为准；节点灌装时把它作为期望摘要传给 ops/k8s/involute-lan/load-image.sh"
    }
  }
}
