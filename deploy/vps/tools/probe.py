import json, os, sys, time, hashlib, urllib.request
def rpc(port, m, p=None):
    body = json.dumps({"jsonrpc":"2.0","id":1,"method":m,"params":[] if p is None else [p]}).encode()
    r = json.load(urllib.request.urlopen(urllib.request.Request(f"http://127.0.0.1:{port}", data=body, headers={"Content-Type":"application/json"})))
    if "error" in r: raise SystemExit(f"{m}: {r['error']}")
    return r["result"]
if len(sys.argv) > 1:
    h = sys.argv[1]
    print("buyer payment", {k: v for k, v in rpc(8277, "get_payment", {"payment_hash": h}).items() if k != "payment_preimage"})
    print("org invoice", rpc(8267, "get_invoice", {"payment_hash": h})["status"])
    raise SystemExit
pre = os.urandom(32); h = "0x" + hashlib.sha256(pre).hexdigest()
inv = rpc(8267, "new_invoice", {"amount": hex(10**8), "currency": "Fibt", "description": "doro probe", "expiry": "0x258", "payment_preimage": "0x" + pre.hex(), "hash_algorithm": "sha256"})
print("hash ok", inv["invoice"]["data"]["payment_hash"] == h)
t0 = time.time(); rpc(8277, "send_payment", {"invoice": inv["invoice_address"]})
while True:
    r = rpc(8277, "get_payment", {"payment_hash": h})
    if r["status"] in ("Success", "Failed"): break
    time.sleep(0.02)
print(r["status"], f"{(time.time()-t0)*1000:.0f} ms", "preimage matches", r["payment_preimage"] == "0x" + pre.hex(), "fee", int(r["fee"], 16), r["failed_error"], h)
print("org invoice", rpc(8267, "get_invoice", {"payment_hash": h})["status"])
