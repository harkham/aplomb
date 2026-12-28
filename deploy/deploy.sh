#!/usr/bin/env bash
# Puts the current files online, committed or not: sends the code to a k3s server, builds the image there, tries it on its
# own, then applies deploy/k8s.yaml with your values (deploy/config.env, see deploy/README.md). Online projects are not touched.
# Usage: deploy/deploy.sh
#        deploy/deploy.sh --try   builds and tries the image, without putting anything online
set -euo pipefail
cd "$(dirname "$0")/.."
source deploy/config.sh

case "${1:-}" in '' | --try) ;; *) echo "Unknown option: $1" >&2; exit 1 ;; esac
TAG="$(node -p 'require("./package.json").version')-$(date +%Y%m%d-%H%M%S)"
# Shown in the settings: left out when the files differ from the commit.
COMMIT="$([ -n "$(git status --porcelain)" ] || git rev-parse HEAD)"

# The list says everything that leaves: never data/, where the photos are, nor your own values.
COPYFILE_DISABLE=1 tar --no-xattrs --exclude=deploy/config.env -czf - .dockerignore package.json package-lock.json tsconfig.json vite.config.ts assets server shared web deploy \
  | ssh "$APLOMB_SSH_HOST" 'rm -rf ~/aplomb-build && mkdir ~/aplomb-build && tar xzf - -C ~/aplomb-build'
[ "${1:-}" = --try ] || manifest "$TAG" | ssh "$APLOMB_SSH_HOST" 'cat > ~/aplomb-build/manifest.yaml'

ssh "$APLOMB_SSH_HOST" "set -e; export KUBECONFIG=~/.kube/config; cd ~/aplomb-build
  # Kubernetes stops applications when the disk is almost full.
  [ \$(df --output=avail -B1G / | tail -1) -ge 7 ] || { echo 'Less than 7 GB free on the server: nothing was built.' >&2; exit 1; }
  docker build -q -f deploy/Dockerfile --build-arg APLOMB_COMMIT=$COMMIT -t localhost:5000/aplomb:$TAG .
  # The stage used to build stays on the disk, without a name. Its label avoids touching other projects.
  while left=\$(docker images -q --filter dangling=true --filter label=aplomb.stage=build) && [ -n \"\$left\" ]; do
    docker rmi \$left >/dev/null || break
  done
  # Tried alone first, with the same limits: a version that does not start never replaces the one online.
  T=\$(docker run -d --rm --read-only --tmpfs /tmp --tmpfs /data:uid=1000,gid=1000 --cap-drop ALL --memory 2g localhost:5000/aplomb:$TAG)
  for i in 1 2 3 4 5 6 7 8 9 10; do
    docker exec \$T node -e 'fetch(\"http://127.0.0.1:8080/api/projects\").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' && OK=1 && break; sleep 1
  done
  docker stop -t 5 \$T >/dev/null; [ \"\${OK:-}\" = 1 ] || { echo 'This version does not start: nothing changed online.' >&2; exit 1; }
  [ '${1:-}' != --try ] || { echo 'It works: localhost:5000/aplomb:$TAG'; exit 0; }
  docker push -q localhost:5000/aplomb:$TAG
  # Images being created would be lost: let them finish, 10 minutes at most.
  for i in \$(seq 60); do
    kubectl -n $APLOMB_NAMESPACE get deploy aplomb >/dev/null 2>&1 || break
    kubectl -n $APLOMB_NAMESPACE exec -i deploy/aplomb -- node --input-type=module - < deploy/idle.mjs 2>/dev/null && break
    [ \$i != 1 ] || echo 'Images are being created: waiting for them.'
    sleep 10
  done
  kubectl apply -f manifest.yaml
  kubectl -n $APLOMB_NAMESPACE rollout status deploy/aplomb --timeout=240s
  echo 'Online: https://$APLOMB_DOMAIN/ ($TAG)'"
