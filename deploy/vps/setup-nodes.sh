#!/usr/bin/env bash
# Doro: two fnn v0.10.1 testnet nodes on the VPS, in /opt/hk/doro/.
#   org   = organiser node  RPC 127.0.0.1:8267  P2P 8268
#   buyer = demo-buyer node RPC 127.0.0.1:8277  P2P 8278
# Keys are generated here and never printed. Idempotent: re-running skips what exists.
set -euo pipefail

ROOT=/opt/hk/doro
FNN_VER=v0.10.1
FNN_TGZ=fnn_${FNN_VER}-x86_64-linux-portable.tar.gz
FNN_SHA=a60206ba5f7056ba939cb889c9468f9892f9279c4e735ff3cdd555a692586bd7

umask 077
mkdir -p "$ROOT"/{bin,dl,secrets,results,tools}
chmod 700 "$ROOT/bin" "$ROOT/secrets"

if [ ! -x "$ROOT/bin/fnn" ]; then
  cd "$ROOT/dl"
  curl -fsSL -o "$FNN_TGZ" "https://github.com/nervosnetwork/fiber/releases/download/${FNN_VER}/${FNN_TGZ}"
  echo "${FNN_SHA}  ${FNN_TGZ}" | sha256sum -c -
  rm -rf x && mkdir x && tar xzf "$FNN_TGZ" -C x
  install -m 700 x/fnn x/fnn-cli "$ROOT/bin/"
fi
"$ROOT/bin/fnn" --version

mknode() {
  local name=$1 rpc=$2 p2p=$3 alias=$4
  local dir="$ROOT/node-$name"
  mkdir -p "$dir/ckb"
  chmod 700 "$dir"
  if [ ! -f "$dir/config.yml" ]; then
    sed -e "s#/ip4/0.0.0.0/tcp/8228#/ip4/0.0.0.0/tcp/${p2p}#" \
        -e "s#127.0.0.1:8227#127.0.0.1:${rpc}#" \
        -e "s#announce_listening_addr: true#announce_listening_addr: false#" \
        "$ROOT/dl/x/config/testnet/config.yml" > "$dir/config.yml"
    # node alias shown in the graph (the shipped config has it commented out)
    sed -i -e "s|^  # announced_node_name: \"my-fiber-node\"|  announced_node_name: \"${alias}\"|" "$dir/config.yml"
  fi
  grep -q "tcp/${p2p}" "$dir/config.yml"
  grep -q "127.0.0.1:${rpc}" "$dir/config.yml"
  if [ ! -f "$dir/ckb/key" ]; then
    openssl rand -hex 32 > "$dir/ckb/key"
    chmod 600 "$dir/ckb/key"
  fi
  if [ ! -f "$ROOT/secrets/node-$name.env" ]; then
    printf 'FIBER_SECRET_KEY_PASSWORD=%s\nRUST_LOG=info\n' "$(openssl rand -hex 24)" > "$ROOT/secrets/node-$name.env"
    chmod 600 "$ROOT/secrets/node-$name.env"
  fi
  cat > "/etc/systemd/system/hk-doro-$name.service" <<UNIT
[Unit]
Description=Doro Fiber testnet node $name (fnn ${FNN_VER})
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$dir
EnvironmentFile=$ROOT/secrets/node-$name.env
ExecStart=$ROOT/bin/fnn -c $dir/config.yml -d $dir
Restart=always
RestartSec=5
MemoryMax=600M
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
UNIT
}

mknode org 8267 8268 doro-organiser
mknode buyer 8277 8278 doro-demo-buyer
systemctl daemon-reload
systemctl enable --now hk-doro-org hk-doro-buyer
sleep 6
systemctl --no-pager --lines=0 status hk-doro-org hk-doro-buyer | grep -E "Active|Memory"
