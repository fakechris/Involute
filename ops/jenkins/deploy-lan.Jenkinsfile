// Load an image from the company registry onto a cluster node and roll the
// deployment out — the second half of the release path, on the company's old
// Jenkins (hexin, `http://192.168.0.204:8080`).
//
// It is installed there as the job `involute-deploy-lan`, as a *Pipeline* job
// with the script inline: GitHub is unreachable from that host (443 open, TLS
// never completes), so "Pipeline script from SCM" is not an option. This file
// is the source of truth for that job — keep the two in sync.
//
// What the job needs on the Jenkins host:
//
//   * `kubectl` (1.16.7, matching the cluster) in `$HOME/bin`
//   * `crane` (go-containerregistry) in `$HOME/bin`
//   * the cluster CA certificate at `$HOME/.kube/ca.crt`
//   * the credential `involute-k8s-token`: the token of the ServiceAccount
//     `involute-deployer` in the namespace `involute-lan`. That account may
//     read pods, create/delete pods and open `pods/exec`, and patch
//     deployments — nothing else. The kubeconfig is assembled inside the
//     build from the token and the CA file and deleted when the build ends.
//
// The image is loaded onto the node with `ops/k8s/involute-lan/load-image.sh`
// (embedded below, so the job does not need the repository): the daemon on
// that node stalls on large blobs, while `curl` fetches the same layers at
// tens of MB/s. The loader pod runs the image the server deployment
// *currently* uses, because that one is already on the node — the image being
// loaded is not there yet.
//
// The log messages are English on purpose: that host's locale is not UTF-8.

pipeline {
  agent any

  parameters {
    string(name: 'TAG', defaultValue: 'local-20f745c430d2', description: 'Tag in the company registry to deploy')
    string(name: 'IMAGES', defaultValue: 'involute-web', description: 'Images to load onto the node and roll out (space separated)')
    string(name: 'HARBOR_PROJECT', defaultValue: 'base', description: 'Harbor project the images live in')
    string(name: 'NODE', defaultValue: 'node2', description: 'Cluster node the image is loaded onto')
    string(name: 'ROLLOUT', defaultValue: 'true', description: 'Roll the deployments out after the load (true/false)')
  }

  options {
    timestamps()
    buildDiscarder(logRotator(numToKeepStr: '30'))
  }

  environment {
    HARBOR_REGISTRY = 'harbor.91jinrong.com'
    HARBOR_IP = '192.168.0.216'
    K8S_CREDENTIALS_ID = 'involute-k8s-token'
    NAMESPACE = 'involute-lan'
    K8S_SERVER = 'https://192.168.0.191:6443'
  }

  stages {
    stage('Tooling') {
      steps {
        sh '''
          set -eu
          for t in kubectl crane; do
            if [ ! -x "$HOME/bin/$t" ]; then
              echo "$t is missing: $HOME/bin/$t does not exist." >&2
              exit 1
            fi
          done
          echo "kubectl: $("$HOME/bin/kubectl" version --client 2>/dev/null | head -1 | cut -c1-80)"
          echo "crane:   $("$HOME/bin/crane" version | head -1)"
          if [ ! -f "$HOME/.kube/ca.crt" ]; then
            echo "cluster CA is missing: $HOME/.kube/ca.crt does not exist." >&2
            exit 1
          fi
        '''
      }
    }

    stage('Load and roll out') {
      steps {
        withCredentials([
          string(credentialsId: env.K8S_CREDENTIALS_ID, variable: 'K8S_TOKEN'),
          usernamePassword(
            credentialsId: 'harbor-registry',
            usernameVariable: 'HARBOR_USERNAME',
            passwordVariable: 'HARBOR_PASSWORD'
          )
        ]) {
          sh '''
            set -eu
            export PATH="$HOME/bin:$PATH"
            REG="$HARBOR_REGISTRY"
            PROJ="$HARBOR_PROJECT"
            TAG="$TAG"

            KUBECONFIG_FILE=$(mktemp)
            LOADER_SCRIPT=$(mktemp)
            DOCKER_CONFIG_DIR=$(mktemp -d)
            cleanup() { rm -f "$KUBECONFIG_FILE" "$LOADER_SCRIPT"; rm -rf "$DOCKER_CONFIG_DIR"; }
            trap cleanup EXIT

            # crane needs the registry credential; it lives in a throwaway
            # docker config, never in a file that outlives the build.
            AUTH=$(printf '%s:%s' "$HARBOR_USERNAME" "$HARBOR_PASSWORD" | base64 | tr -d '\n')
            printf '{"auths":{"%s":{"auth":"%s"}}}' "$REG" "$AUTH" > "$DOCKER_CONFIG_DIR/config.json"
            unset AUTH
            export DOCKER_CONFIG="$DOCKER_CONFIG_DIR"

            cat > "$KUBECONFIG_FILE" <<EOF
apiVersion: v1
kind: Config
clusters:
- cluster:
    certificate-authority: $HOME/.kube/ca.crt
    server: $K8S_SERVER
  name: lan
contexts:
- context:
    cluster: lan
    namespace: $NAMESPACE
    user: deployer
  name: lan
current-context: lan
users:
- name: deployer
  user:
    token: $K8S_TOKEN
EOF
            chmod 600 "$KUBECONFIG_FILE"
            export KUBECONFIG="$KUBECONFIG_FILE"
            kubectl -n "$NAMESPACE" get pods -o name | head -3

            echo "== 灌装脚本 (from ops/k8s/involute-lan/load-image.sh) =="
            printf '%s' 'LOADER_B64_PLACEHOLDER' | base64 -d > "$LOADER_SCRIPT"
            chmod +x "$LOADER_SCRIPT"
            echo "   $(head -1 "$LOADER_SCRIPT")"

            # The loader pod runs the image the server deployment currently uses:
            # that one is already on the node, so the pod starts even when the
            # image we are about to load is not there yet.
            LOADER_IMAGE=$(kubectl -n "$NAMESPACE" get deployment involute-server -o jsonpath='{.spec.template.spec.containers[0].image}')
            echo "== loader pod image: $LOADER_IMAGE"

            for image in $IMAGES; do
              REPO="$PROJ/$image"
              echo
              echo "== $REPO:$TAG"
              DIGEST=$(crane digest --platform linux/amd64 "$REG/$REPO:$TAG")
              echo "   registry amd64 digest: $DIGEST"

              kubectl -n "$NAMESPACE" delete pod involute-image-loader --ignore-not-found=true >/dev/null 2>&1 || true
              cat <<EOF | kubectl apply -f - --validate=false >/dev/null
apiVersion: v1
kind: Pod
metadata:
  name: involute-image-loader
  namespace: $NAMESPACE
spec:
  nodeName: $NODE
  restartPolicy: Never
  hostAliases:
    - ip: $HARBOR_IP
      hostnames:
        - $REG
  containers:
    - name: loader
      image: $LOADER_IMAGE
      imagePullPolicy: IfNotPresent
      command: ["sleep", "600"]
      volumeMounts:
        - name: docker-socket
          mountPath: /var/run/docker.sock
        - name: docker-config
          mountPath: /hostrootdocker
          readOnly: true
  volumes:
    - name: docker-socket
      hostPath:
        path: /var/run/docker.sock
        type: Socket
    - name: docker-config
      hostPath:
        path: /root/.docker
        type: Directory
EOF
              kubectl -n "$NAMESPACE" wait --for=condition=Ready pod/involute-image-loader --timeout=300s

              kubectl -n "$NAMESPACE" exec -i involute-image-loader -- \
                env DOCKER_CFG=/hostrootdocker/config.json REGISTRY="$REG" \
                bash -s "$REPO" "$TAG" "$DIGEST" < "$LOADER_SCRIPT"

              kubectl -n "$NAMESPACE" delete pod involute-image-loader --ignore-not-found=true >/dev/null 2>&1 || true
            done

            if [ "$ROLLOUT" = "true" ]; then
              echo
              echo "== 滚动更新 =="
              for image in $IMAGES; do
                case "$image" in
                  involute-server) DEPLOY=involute-server; CONTAINER=server ;;
                  involute-web) DEPLOY=involute-web; CONTAINER=web ;;
                  *) echo "   unknown deployment for $image - skipped" >&2; continue ;;
                esac
                NEW="$REG/$PROJ/$image:$TAG"
                kubectl -n "$NAMESPACE" set image "deployment/$DEPLOY" "$CONTAINER=$NEW"
                for init in $(kubectl -n "$NAMESPACE" get "deployment/$DEPLOY" -o jsonpath='{.spec.template.spec.initContainers[*].name}'); do
                  kubectl -n "$NAMESPACE" set image "deployment/$DEPLOY" "$init=$NEW"
                done
              done
              kubectl -n "$NAMESPACE" rollout status deployment/involute-server --timeout=300s || true
              kubectl -n "$NAMESPACE" rollout status deployment/involute-web --timeout=300s || true
            fi

            echo
            echo "== 集群状态 =="
            kubectl -n "$NAMESPACE" get pods -o wide
            kubectl -n "$NAMESPACE" get deployment -o jsonpath='{range .items[*]}{.metadata.name}{" -> "}{range .spec.template.spec.containers[*]}{.image}{" "}{end}{"\n"}{end}'
            echo "== 健康检查 =="
            curl -sS --connect-timeout 8 --max-time 20 "http://192.168.0.190:30421/health" || true
            echo
          '''
        }
      }
    }
  }
}
""".replace("LOADER_B64_PLACEHOLDER", LOADER_B64)

def esc(s):
    return (s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
             .replace('"', "&quot;").replace("'", "&apos;"))

def param(name, default, desc):
    return f"""      <hudson.model.StringParameterDefinition>
        <name>{name}</name>
        <description>{esc(desc)}</description>
        <defaultValue>{esc(default)}</defaultValue>
      </hudson.model.StringParameterDefinition>
