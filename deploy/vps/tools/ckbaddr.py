#!/usr/bin/env python3
"""Print the ckt1 (testnet, full format, bech32m) address of a node's default_funding_lock_script.
usage: ckbaddr.py org|buyer"""
import json, sys, urllib.request
PORT = {"org": 8267, "buyer": 8277}[sys.argv[1]]
CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l"
def polymod(values):
    gen = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
    chk = 1
    for v in values:
        b = chk >> 25
        chk = (chk & 0x1ffffff) << 5 ^ v
        for i in range(5):
            chk ^= gen[i] if ((b >> i) & 1) else 0
    return chk
def hrp_expand(h): return [ord(x) >> 5 for x in h] + [0] + [ord(x) & 31 for x in h]
def convertbits(data, frm, to):
    acc = bits = 0; ret = []; maxv = (1 << to) - 1
    for v in data:
        acc = (acc << frm) | v; bits += frm
        while bits >= to:
            bits -= to; ret.append((acc >> bits) & maxv)
    if bits: ret.append((acc << (to - bits)) & maxv)
    return ret
def bech32m(hrp, data):
    d = convertbits(data, 8, 5)
    pm = polymod(hrp_expand(hrp) + d + [0] * 6) ^ 0x2bc830a3
    chk = [(pm >> 5 * (5 - i)) & 31 for i in range(6)]
    return hrp + "1" + "".join(CHARSET[x] for x in d + chk)
req = urllib.request.Request(f"http://127.0.0.1:{PORT}", data=json.dumps({"jsonrpc":"2.0","id":1,"method":"node_info","params":[]}).encode(), headers={"Content-Type":"application/json"})
info = json.load(urllib.request.urlopen(req))["result"]
s = info["default_funding_lock_script"]
ht = {"data": 0, "type": 1, "data1": 2, "data2": 4}[s["hash_type"]]
payload = b"\x00" + bytes.fromhex(s["code_hash"][2:]) + bytes([ht]) + bytes.fromhex(s["args"][2:])
print(bech32m("ckt", payload))
