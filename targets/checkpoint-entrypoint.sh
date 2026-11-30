#!/bin/sh
set -eu

client=$1
shift

case "$client" in
  helios)
    if [ "${1:-}" != ethereum ] || [ -n "${CHECKPOINT:-}" ]; then
      exec "$client" "$@"
    fi
    ;;
  myotis-rpcd)
    if [ -z "${CHECKPOINT_RPC:-}" ]; then
      exec "$client" "$@"
    fi
    for arg in "$@"; do
      case "$arg" in
        --checkpoint-root|--checkpoint-root=*|--checkpoint-slot|--checkpoint-slot=*|--help|-h|--version|-V)
          exec "$client" "$@"
          ;;
      esac
    done
    ;;
esac

: "${CHECKPOINT_RPC:?Set CHECKPOINT_RPC to a trusted HTTPS Beacon REST endpoint}"
header=$(curl --fail --silent --show-error --location --max-time 15 \
  --proto '=https' --proto-redir '=https' \
  "${CHECKPOINT_RPC%/}/eth/v1/beacon/headers/finalized")
root=$(printf '%s\n' "$header" | jq -er '.data.root | select(test("^0x[0-9a-fA-F]{64}$"))')

if [ "$client" = helios ]; then
  export CHECKPOINT="$root"
else
  slot=$(printf '%s\n' "$header" | jq -er '.data.header.message.slot | select(test("^[0-9]+$"))')
  set -- --checkpoint-root "$root" --checkpoint-slot "$slot" "$@"
fi

exec "$client" "$@"
