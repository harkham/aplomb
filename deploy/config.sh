# Sourced by the other scripts: reads your values from the environment, then from deploy/config.env (see config.env.example).
KEYS=(APLOMB_SSH_HOST APLOMB_DOMAIN APLOMB_NAMESPACE APLOMB_ISSUER APLOMB_AUTH APLOMB_HEADERS APLOMB_REDIRECT)
CONFIG="$(dirname "${BASH_SOURCE[0]}")/config.env"

# Read line by line rather than sourced: the environment takes precedence, and nothing in the file is run.
if [ -f "$CONFIG" ]; then
  while IFS='=' read -r key value || [ -n "$key" ]; do
    for known in "${KEYS[@]}"; do
      [ "$key" = "$known" ] && [ -z "${!key:-}" ] && printf -v "$key" '%s' "$value"
    done
  done < "$CONFIG"
fi

for key in "${KEYS[@]}"; do
  # These values end up in a remote command and in a YAML file.
  [[ "${!key:-}" =~ ^[A-Za-z0-9.@_-]+$ ]] || { echo "$key is missing or invalid: set it in deploy/config.env (see deploy/config.env.example)." >&2; exit 1; }
done

# deploy/k8s.yaml with your values. The image tag is the first argument.
manifest() {
  sed -e "s/IMAGE_TAG/$1/" -e "s/APLOMB_DOMAIN/$APLOMB_DOMAIN/" -e "s/APLOMB_NAMESPACE/$APLOMB_NAMESPACE/" -e "s/APLOMB_ISSUER/$APLOMB_ISSUER/" \
    -e "s/APLOMB_AUTH/$APLOMB_AUTH/" -e "s/APLOMB_HEADERS/$APLOMB_HEADERS/" -e "s/APLOMB_REDIRECT/$APLOMB_REDIRECT/" "$(dirname "$CONFIG")/k8s.yaml"
}
