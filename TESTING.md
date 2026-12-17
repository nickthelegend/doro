# Testing Doro

Every result below comes from a real run on CKB testnet against the hosted stack: https://doro-fiber.vercel.app and https://doro.201-18-198-162.sslip.io. The raw output of each run is in `runs/`. Nothing in these tests mocks Fiber. If a node, route or signature check fails, the test fails and prints the node's error.

Each script creates a fresh event. The API allows 12 event creations per IP per hour, so leave about 5 minutes between runs if you loop them.

## What each test proves

| Command | What it does | Proves |
| --- | --- | --- |
| `pnpm test` | Unit tests for `packages/core` (node:test). | The manifest is pinned to the organiser key and refused if tampered with. Every door decision code is covered: admit, not_doro, wrong_event, unknown_ticket, not_paid, forged, wrong_gate, not_your_ticket, expired, clock_ahead, already_used, seat_used. |
| `pnpm e2e` (`scripts/e2e.ts`) | Creates an event (3 seats, 5 CKB, gates A and B). Fetches the signed manifest and verifies it against the organiser key from `/api/health`. Makes a WebCrypto buyer key and reserves a seat, then verifies the organiser's binding signature. Pays through the demo buyer node → bottle → organiser and checks `sha256(preimage) == payment hash`. Reserves a second seat and leaves it unpaid. Runs six door decisions. Uploads the scans with door sync. | The whole server-side path on real Fiber. Six door cases: unpaid → `not_paid`, 25 s-old screenshot → `expired`, code re-signed by another phone → `not_your_ticket`, other gate → `wrong_gate`, valid → `admit`, re-scan → `already_used`. |
| `pnpm e2e:browser` (`scripts/e2e-browser-node.ts`) | In headless Chromium: sets up a Fiber node in `/wallet` (first run only: faucet + channel). Buys a seat on `/e/<id>` with "My browser node" and reads the ticket QR on `/t`. Checks it with the door verifier. Opens the door PWA in a second tab and scans a picture of the on-screen QR with "Scan a photo". | The WASM node pays over Fiber, and the preimage comes from that node's own `get_payment`. The organiser sees the seat paid with payer = browser. The QR the app renders decodes with the door's QR library. The door PWA admits once and refuses the second scan. |
| `pnpm door-offline` (`scripts/door-offline.ts`) | In headless Chromium: loads `/door` from the load link and checks the manifest is verified. Cuts the network with `context.setOffline(true)` and reloads. A seat is then bought over Fiber, after the door went offline. The offline door checks the fresh code, a re-scan and a 30 s-old code. Then the network comes back and the door syncs. | The service worker serves the door with no network, and the manifest and used list survive the reload. A ticket sold after the door went offline is admitted, because its hash was pre-committed. Re-scan → `Already used`, stale → `Code expired`. After sync the organiser sees 1 admitted, 2 refused. |

## Results

### `pnpm e2e`: 9 of 9 passed

The runs at 06:40:38 and 06:40:41 passed back to back, and so did 07:07:02 and 07:07:04. All payments were 5 CKB, routed doro-demo-buyer → bottle → doro-organiser, with a fee of 500000 shannons (0.005 CKB).

| Run (UTC, Dec 17) | Payment hash | Node send → Success | API pay round trip | Reserve → ticket |
| --- | --- | --- | --- | --- |
| 05:46:07 | `0x6360a554043f1ff1ab78517bd567f6a851fd9a60f40e93a53d70313a70a3a88c` | 946 ms | 995 ms | 1053 ms |
| 06:40:38 | `0x4d2717fd0359ebb88dd3c8e88106876688e21ae38cd90a14af727309dacaaa3c` | 1056 ms | 1120 ms | 1190 ms |
| 06:40:41 | `0x9cc0ef80b976e67655e57a31dacfeeea5e475dcc22f3ca6e6b75223741d56521` | 1075 ms | 1129 ms | 1304 ms |
| 06:45:21 | `0x99b7cb84647ae8d62410f7b4f5950a71354c1239bc4d6ff3c013892a2ca06fe4` | 980 ms | 1033 ms | 1097 ms |
| 07:07:02 | `0x1af1b560bdf0e3341a3e21d9fecb80a89f4f83343ccb75cbc20291d2fecee6a6` | 961 ms | 1014 ms | 1076 ms |
| 07:07:04 | `0x099bb5ecc3a23bc22c7fff2c5953262bcc53a6b871727bfbf59b27314672da26` | 953 ms | 1005 ms | 1075 ms |
| 07:08:14 | `0x38aed3ca38c89f9012cab3682b9de4d75f8a1a8ee4c3efbf6d198dd501d3863a` | 969 ms | 1020 ms | 1083 ms |
| 08:08:03 (API at `9822131`) | `0xe3a61d02557de8420132bc3cde746018b90de52e0ed428054646a99c4343de85` | 979 ms | 1372 ms | 1436 ms |
| 08:39:47 (after the web redesign) | `0x9feffb7e05ff23e8f00fb920921e1b6cf1df0bb2fb26f943543829b6fffe88b8` | 971 ms | 1024 ms | 1079 ms |

Each door decision took between 0.3 and 6 ms on a laptop. Door sync stored 6 scans each time: 1 admitted, 5 refused.

### `pnpm e2e:browser`

18 runs in total, 7 passed. **The last three passed (08:05:53, 08:07:05, and 08:39:52 against the redesigned web app)** with the full flow, door PWA and sync included. Every failure was a test-script or app bug, found and fixed; see "Bugs the tests found" below. None was a failed Fiber payment, apart from `max outbound liquidity 0` right after the node starts, which is now retried.

The node is the WASM fnn node `0250985b73c1…` in the headless profile. Its channel to bottle was opened on the first run (setup 88 s), with funding tx `0xf623f7eb…ba9fd54c`. Every payment is 5 CKB, routed browser node → bottle (trampoline) → doro-organiser, with a fee of 0.05 CKB. "Click → ticket" includes downloading and starting the 16.7 MB node bundle when the tab had not cached it yet.

| Run (UTC) | Payment hash | Node send → Success | Click → ticket on screen | Door PWA photo scan + sync |
| --- | --- | --- | --- | --- |
| 07:00:57 | `0xf3b97abd24a0fc5b3384deb667ba84123e48eefa235fb62d7a8fc1a0f7735877` | 712 ms | 3.8 s | not yet in the script |
| 07:06:20 | `0xe522dcd78f54638be1a7b07fd9ea2e0ee6752f554ee2d6b3e3ea980b8f399e07` | 636 ms | 12.9 s (cold bundle) | not yet in the script |
| 07:06:48 | `0x8ed3d29137ff907ddb3a4879f258186a3e4e57d5b0fc5bb9aa0a5916466e5278` | 645 ms | 3.9 s | not yet in the script |
| 07:10:42 | `0xbdf63f353a1534149034d2ff1ad9c0650cebf6228e98f21ab60caed2559103c4` | 717 ms | 4.3 s | ADMIT, then Already used (no sync step yet) |
| 08:05:53 | `0x770664092040e9343c523616160602789a7bdba554e60622d9cb0785cf234352` | 2002 ms | 38.6 s (cold bundle on a slow link) | ADMIT, Already used, synced: 1 admitted, 1 refused |
| 08:07:05 | `0x4ca2a90f203e653ae1eaa2e901f2199bbcb620d84ae01afff360487d206e1e4b` | 802 ms | 3.9 s | ADMIT, Already used, synced: 1 admitted, 1 refused |
| 08:39:52 (redesign) | `0x35b6c1d5568c0b1deb1022ebf12b982d609a998c0ced5fc08f8945acc7373e96` | 2337 ms | 22.5 s (node restart after the redeploy) | ADMIT, Already used, synced: 1 admitted, 1 refused |

Two failed runs still paid over Fiber before the script stopped:

- 06:57:43: `0x7a25c457f8b3d4e8d9ec7b90b6fed74021edcf172f886169378f19cb11bda54a`, 617 ms. The script then failed on the ticket picker.
- 07:15:17: `0x900ffe5dec73a682f61c66e44a82138f195fd74f4203435c8779c6c338634356`, 766 ms. The script then failed on the door's "replace unsynced scans?" prompt.

One run, at 07:00:00, ended with "Target crashed": the headless renderer died while loading the event page. It did not happen again in the next 13 runs, and we have no cause for it.

### `pnpm door-offline`: 4 of 4 passed

| Run | Event | Payment hash (bought after the door went offline) | Fiber |
| --- | --- | --- | --- |
| 06:54:11 | `37sb6y4a` | `0xb7f6e5bfa320be62db233b2073d1f2706e94e21687f0125fd19f630f9b32572b` | 975 ms |
| 07:07:06 | `uczeh26m` | `0x235619f511943316f0229837e89939d1b4cad1bd08736197ac0e64c30b6f6a2a` | 971 ms |
| 08:39:33 (redesign) | `p28mkr4e` | `0xa72f5782c5dafed21612a6ee490e763d2f2d9812f1123edccfb60923ed51f64d` | 970 ms |
| 08:49:19 (final web deploy) | `w76pgfpg` | `0xe2e63b7152d2459d2d51676bdf0f49dd0a4d5d047b226e961c9f3731e5404fd8` | 1403 ms |

Screenshots of each step are in `runs/door-offline-<ts>/`:

1. loaded online
2. reloaded offline
3. ADMIT
4. Already used
5. Code expired
6. Synced

### Manual run in a real browser (hosted app, Dec 17)

This was done in a Chromium browser pane against the production URLs.

1. **Organiser.** `/o` → created "Builders Night" (10 seats, 5 CKB, gate A): event `auuxbyu9`. The dashboard connected to the live SSE feed and showed 143 CKB of inbound room.
2. **Door.** Opened the "Load scanner" link → "10 seats, 30 committed payment hashes", manifest verified.
3. **Demo wallet.** Seat 1, gate A, paid with the demo wallet. The page showed "0.95 s from pay to ticket" and a route fee of 0.005 CKB. Payment `0x7ea93a58…bbccd2d4`.
4. **Ticket.** `/t` showed the rotating QR (a 336-character code), re-signed every 10 s.
5. **Door decisions.** Pasted the ticket code at the door → **ADMIT** "Seat 1 · gate A". Pasted it again → **REFUSED** "Already used at 10:39". After waiting → **REFUSED** "Code expired, signed 24 s ago".
6. **Sync.** "Synced 3 scans. The organiser now sees 1 admitted, 2 refused".
7. **Service worker.** The precache held 26 entries (app shell, JS/CSS, the qr-scanner worker, fonts). The 16.7 MB browser-node chunk is correctly left out.
8. **Browser node setup** (`/wallet`):
   - Node started in 2.1 s.
   - Connected to bottle over WSS.
   - Faucet claim → 10,000 CKB on chain 23 s later.
   - `open_channel` 600 CKB → ChannelReady 68 s later; funding tx `0xcbe78ebc…bc831ef`.
   - Setup took 140 s in all.
9. **Browser-node payments.**
   - The first try failed with `no path found`, because the new node's gossip graph had 497 channels but not the organiser's. That led to the trampoline fallback (see below).
   - After the fix, seat 3 paid in 1466 ms: `0x719eb9f3…3f3e030130`.
   - Seat 4 paid in 948 ms ("0.95 s from pay to ticket"): `0x8deb3c1e…4c125d2d9d`.
   - Seat 3's ticket was admitted at the door.
10. **"Any Fiber wallet".** Reserved seat 2 and chose "Any Fiber wallet". The page showed the invoice (410 characters) and its QR. That invoice was then paid from a separate fnn node, the demo-buyer node driven over its own RPC, acting as an outside wallet. Result: Success in 1078 ms, fee 0.005 CKB, payment `0x505d3c631cb541dc3b581ae01124c73309e49cc814192e33d6f03c8db9a7b16f`. Within about 4 s the page released the ticket, labelled "released by the organiser after its Fiber node saw the invoice Paid". The paste-the-preimage path wasn't run by hand. It does the same `sha256(preimage) == hash` check as the door.
11. **Rebalance.** Once the organiser's inbound dropped below 60 CKB, the API keysent 100 CKB back to the demo buyer through bottle. Payment `0x4fb5d8ebba982fb97b2e90e86f9dd33034b289b06a24b5363eeac36fbbc7f7a8`. The organiser's channel went from 587 out / 63 in to 492 out / 158 in.

### VPS probe (before the API existed)

`deploy/vps/tools/probe.py` made a sha256-preimage invoice on the organiser node and paid it from the demo buyer through bottle. It reached Success in 987 ms, and the preimage matched. Payment hash `0x9e6001e42dba92c8eb2cb99a7daf1066d2a5cb449893baefa189cec7fa8f2954`.

### Header checks (curl)

- COOP `same-origin` and COEP `require-corp` are present on `/e/<id>` and `/wallet` only. They are absent on `/`, `/door` and `/t`, so the camera and the service worker work as normal there.
- `sw.js`, the workbox files, the manifest and `index.html` are served `no-cache`. `/assets/*` is immutable.
- A missing `/assets/*` file returns 404 `no-store`, never the SPA's HTML.

## Bugs the tests found (and the fixes)

| Found by | Symptom | Cause | Fix |
| --- | --- | --- | --- |
| Manual browser-node payment | `PathFind error: no path found` | A fresh WASM node's gossip graph didn't yet contain the organiser's channel. | Invoices now set `allow_trampoline_routing`. On a route error the browser node retries with `trampoline_hops: [bottle]`. |
| `e2e:browser` | The organiser sometimes saw the seat paid with no payer | The payer learns the preimage a moment before the organiser's invoice turns Paid, so the receipt got a 409. | `/receipt` now waits up to 6 s for Paid, and the tab retries the receipt. |
| `e2e:browser` | "Expected a JavaScript module, got text/html" after a redeploy | A request for a new asset hit the old deployment, got the SPA fallback HTML with an immutable cache header, and the browser cached it. | Missing `/assets/*` now returns 404 `no-store`. `deploy-web.sh` warms the browser-node chunk on the edge. |
| `e2e:browser` | `max outbound liquidity 0` right after the node starts | The channel to bottle reports ChannelReady before it has re-established with the peer. | The pay step retries every 1.5 s, for up to 30 s, while outbound is 0. The latency shown only counts the successful send. |
| `e2e:browser` | The door load timed out on the second run | The door correctly asks before replacing a manifest that still has unsynced scans. The headless browser dismissed that prompt. | The script now syncs the door after scanning and accepts the prompt. |
| `e2e:browser` | `page.goto` timed out at 30 s | The 7 MB node bundle took over 20 s on a slow link, and `goto` waited for the page `load` event. | The script now waits for DOMContentLoaded and then for the node explicitly. In the app, the bundle downloads once and is then cached as immutable. |
| `e2e:browser` | The script couldn't find the ticket picker | The picker only shows when a phone holds more than one ticket. | The script now handles both cases. |
| Manual door test | Ghost buttons were unreadable on the dark door screen | A contrast bug. | Fixed in `tokens.css`. |

## Not covered by automation

- **The live camera.** The headless browser and the browser pane have no camera. The door's camera path uses the same `qr-scanner` library as "Scan a photo", and `e2e:browser` covers that path with a picture of the real on-screen QR. The film feeds the door's real camera path (getUserMedia + qr-scanner) from Chrome's fake-camera input and says so on screen; a real phone camera at a real door has not been filmed yet.
- **Two door phones at two gates.** That case is covered by unit tests (`wrong_gate`, `seat_used`), not by two devices.
- **Mainnet.** Doro is testnet only.
