#!/usr/bin/env bash
# usage: rpc.sh org|buyer METHOD ['{json params object}']
set -euo pipefail
case "$1" in org) port=8267;; buyer) port=8277;; *) echo "node must be org|buyer" >&2; exit 2;; esac
m=$2; p=${3:-}
if [ -z "$p" ]; then params='[]'; else params="[$p]"; fi
curl -s -X POST "http://127.0.0.1:$port" -H 'Content-Type: application/json' \
  -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$m\",\"params\":$params}"
echo
