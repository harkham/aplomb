#!/usr/bin/env bash
# Connects the server's Codex to ChatGPT. Run it from your computer, then open the link it prints in your browser: the
# answer (localhost:1455) is passed on to the container.
set -euo pipefail
source "$(dirname "$0")/config.sh"
ssh -t -o ExitOnForwardFailure=yes -L 1455:127.0.0.1:1455 "$APLOMB_SSH_HOST" "export KUBECONFIG=~/.kube/config
  kubectl -n $APLOMB_NAMESPACE port-forward deploy/aplomb 1455:1455 >/dev/null 2>&1 & trap \"kill \$!\" EXIT
  kubectl -n $APLOMB_NAMESPACE exec -it deploy/aplomb -- sh -c 'mkdir -p /data/codex && codex login'"
