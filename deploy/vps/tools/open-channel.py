#!/usr/bin/env python3
"""Wait for on-chain funds, connect to bottle, open a public channel, wait for ChannelReady.
usage: open-channel.py org|buyer <funding_ckb>
Writes /opt/hk/doro/results/channel-<node>-<ts>.json. Never touches keys."""
import json, sys, time, urllib.request
NODE, CKB = sys.argv[1], int(sys.argv[2])
PORT = {"org": 8267, "buyer": 8277}[NODE]
BOTTLE_PUB = "02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71"
BOTTLE_ADDR = "/ip4/18.162.235.225/tcp/8119/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo"
CKB_RPC = "https://testnet.ckbapp.dev/"
def post(url, method, params):
    body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).encode()
    r = json.load(urllib.request.urlopen(urllib.request.Request(url, data=body, headers={"Content-Type": "application/json", "User-Agent": "doro-tools/1.0"}), timeout=30))
    if "error" in r: raise RuntimeError(f"{method}: {r['error']}")
    return r["result"]
def rpc(m, p=None): return post(f"http://127.0.0.1:{PORT}", m, [] if p is None else [p])
def log(*a): print(time.strftime("%H:%M:%S"), *a, flush=True)
info = rpc("node_info")
lock = info["default_funding_lock_script"]
need = (CKB + 100) * 10**8
while True:
    cap = int(post(CKB_RPC, "get_cells_capacity", [{"script": lock, "script_type": "lock"}])["capacity"], 16) if True else 0
    log(f"{NODE} on-chain {cap/1e8:.2f} CKB")
    if cap >= need: break
    time.sleep(10)
rpc("connect_peer", {"address": BOTTLE_ADDR, "save": True})
for _ in range(30):
    peers = rpc("list_peers")["peers"]
    if any(p["pubkey"].lower().lstrip("0x") == BOTTLE_PUB or p["pubkey"] == BOTTLE_PUB for p in peers): break
    time.sleep(1)
log("connected to bottle")
t0 = time.time()
r = rpc("open_channel", {"pubkey": BOTTLE_PUB, "funding_amount": hex(CKB * 10**8), "public": True})
log("open_channel", r)
ready = None
while time.time() - t0 < 900:
    for c in rpc("list_channels", {})["channels"]:
        if c["pubkey"] == BOTTLE_PUB and c["state"]["state_name"] == "ChannelReady" and int(c["local_balance"], 16) >= (CKB - 1) * 10**8 - 10**10:
            ready = c
    if ready: break
    time.sleep(3)
if not ready: sys.exit(f"no ChannelReady after {time.time()-t0:.0f}s")
dt = time.time() - t0
log(f"ChannelReady in {dt:.0f}s", ready["channel_id"], ready["channel_outpoint"])
out = {"node": NODE, "pubkey": info["pubkey"], "peer": BOTTLE_PUB, "funding_ckb": CKB, "temporary_channel_id": r.get("temporary_channel_id"),
       "channel_id": ready["channel_id"], "channel_outpoint": ready["channel_outpoint"], "funding_tx": ready["channel_outpoint"][:66],
       "local_balance": ready["local_balance"], "remote_balance": ready["remote_balance"], "open_to_ready_s": round(dt, 1), "at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())}
open(f"/opt/hk/doro/results/channel-{NODE}-{int(time.time())}.json", "w").write(json.dumps(out, indent=2))
print(json.dumps(out, indent=2))
