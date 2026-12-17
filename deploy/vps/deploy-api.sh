#!/usr/bin/env bash
# Build doro-api on the Mac and install it on the VPS as systemd unit hk-doro-api,
# listening on the coolify bridge gateway 10.0.1.1:8795 (reachable only from Traefik),
# routed by Traefik's file provider at https://doro.201-18-198-162.sslip.io.
# The fnn RPCs stay on 127.0.0.1. Secrets are generated on the VPS and never leave it.
set -euo pipefail
cd "$(dirname "$0")/../.."
VPS=root@201.18.198.162
SSH="ssh -i $HOME/.ssh/hackathon_vps"
SCP="scp -q -i $HOME/.ssh/hackathon_vps"
REV=$(git rev-parse --short HEAD)$(git diff --quiet HEAD -- packages || echo "+dirty")

pnpm --filter @doro/api build
$SCP packages/api/dist/server.mjs "$VPS:/opt/hk/doro/server.mjs.new"
$SCP deploy/vps/doro-traefik.yaml "$VPS:/opt/hk/doro/doro-traefik.yaml"

$SSH "$VPS" REV="$REV" bash -s <<'REMOTE'
set -euo pipefail
ROOT=/opt/hk/doro
id doro >/dev/null 2>&1 || useradd --system --home-dir $ROOT/data --shell /usr/sbin/nologin doro
mkdir -p $ROOT/app $ROOT/data $ROOT/runtime
chown doro:doro $ROOT/data && chmod 700 $ROOT/data

# Node 22 runtime (official tarball, checksum verified)
if [ ! -x $ROOT/runtime/node/bin/node ]; then
  cd $ROOT/runtime
  curl -fsSLO https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt
  F=$(grep -o 'node-v22[^ ]*-linux-x64.tar.xz' SHASUMS256.txt | head -1)
  curl -fsSLO "https://nodejs.org/dist/latest-v22.x/$F"
  grep " $F\$" SHASUMS256.txt | sha256sum -c -
  tar xJf "$F" && rm -f "$F" && ln -sfn "${F%.tar.xz}" node
fi
$ROOT/runtime/node/bin/node --version

# organiser signing key (Ed25519 seed), generated here, readable only by the doro user
if [ ! -f $ROOT/secrets/organiser.key ]; then
  openssl rand -hex 32 > $ROOT/secrets/organiser.key
fi
install -o doro -g doro -m 600 $ROOT/secrets/organiser.key $ROOT/data/organiser.key

mv $ROOT/server.mjs.new $ROOT/app/server.mjs
chmod 644 $ROOT/app/server.mjs

cat > /etc/systemd/system/hk-doro-api.service <<UNIT
[Unit]
Description=doro-api (Doro tickets on Fiber)
After=network-online.target docker.service hk-doro-org.service hk-doro-buyer.service
Wants=network-online.target

[Service]
Type=simple
User=doro
Group=doro
WorkingDirectory=$ROOT/data
Environment=NODE_ENV=production
Environment=DORO_HOST=10.0.1.1
Environment=DORO_PORT=8795
Environment=DORO_DB=$ROOT/data/doro.sqlite
Environment=DORO_ORGANISER_KEY_FILE=$ROOT/data/organiser.key
Environment=DORO_ORG_RPC=http://127.0.0.1:8267
Environment=DORO_BUYER_RPC=http://127.0.0.1:8277
Environment=DORO_WEB_URL=https://doro-fiber.vercel.app
Environment=DORO_VERSION=$REV
ExecStart=$ROOT/runtime/node/bin/node --disable-warning=ExperimentalWarning $ROOT/app/server.mjs
Restart=always
RestartSec=3
MemoryMax=300M
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=$ROOT/data
PrivateTmp=true

[Install]
WantedBy=multi-user.target
UNIT

ufw status | grep -q "8795/tcp on br-8c111903d29e" || ufw allow in on br-8c111903d29e from 10.0.1.40 to 10.0.1.1 port 8795 proto tcp comment 'doro api via traefik' >/dev/null
install -m 644 $ROOT/doro-traefik.yaml /data/coolify/proxy/dynamic/doro.yaml

systemctl daemon-reload
systemctl enable hk-doro-api >/dev/null 2>&1
systemctl restart hk-doro-api
sleep 2
systemctl --no-pager --lines=5 status hk-doro-api | sed -n '1,4p;/doro-api/p' | tail -6
curl -s --max-time 5 http://10.0.1.1:8795/api/health | head -c 400; echo
REMOTE
