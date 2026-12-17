# Doro

**Film (2:56):** https://doro-fiber.vercel.app/film/doro-film.mp4

**Your ticket is the payment.** Buy a seat over Fiber Network. The secret your payment reveals is the ticket, bound to a key that never leaves your phone. The door checks it with no signal, no account and no server.

Built for "Show Me the Use Case: Fiber Network Product Hackathon" (Dec 2026). CKB testnet only.

## Try it

| What | Where |
| --- | --- |
| Web app (PWA) | https://doro-fiber.vercel.app |
| Demo event "Builders Night" (10 seats, 5 CKB, gate A) | https://doro-fiber.vercel.app/e/auuxbyu9 |
| API health (live node and channel state) | https://doro.201-18-198-162.sslip.io/api/health |

A two-phone run takes about two minutes:

1. **Organiser** (`/o`): create an event. The dashboard shows a "Load scanner" QR and a live sales list.
2. **Door phone** (`/door`): scan the "Load scanner" QR. The door checks the organiser's signature on the seat manifest and stores it. Now turn on airplane mode.
3. **Buyer phone** (`/e/<id>`): tap "Buy seat". The phone makes its own key, reserves a seat and gets a Fiber invoice. Pay it one of three ways:
   - **My browser node**: a real Fiber node (fnn 0.10.1, WASM) runs in the tab. Set it up once in "Fiber wallet": a faucet claim and one channel to the public node bottle. Measured setup: 88 s and 140 s.
   - **Any Fiber wallet**: copy the invoice; the ticket unlocks when you paste the preimage your wallet shows, or when the organiser node sees the invoice paid.
   - **Demo wallet** (labelled): our second Fiber node on the VPS pays for you, so you can try it in one tap.
4. **My tickets** (`/t`): the ticket QR re-signs itself every 10 s. Show it to the door phone: big green **ADMIT**. Show it again: **REFUSED, already used at 10:39**. Show a screenshot 30 s later: **REFUSED, code expired**.
5. Turn the door phone's network back on and tap **Sync**. The organiser's door log shows the admits.

No camera? The door has "Paste a code" and "Scan a photo".

## How it works

1. **The ticket is the payment's preimage.** Each seat is a Fiber invoice created with a random 32-byte preimage. The buyer learns that preimage only when the payment settles. Paying and getting the ticket are one step: there is no "paid, but no ticket" gap and no account or email.
2. **It's yours, not a screenshot.** At purchase the buyer's phone makes a P-256 key with WebCrypto, marked non-extractable and stored in IndexedDB. The organiser signs `(event, seat, payment hash, buyer key, gate)` with Ed25519. The ticket QR carries the preimage, that signature and a fresh signature from the buyer's key over the current time. The door accepts a code for 20 s.
3. **The door needs no signal.** Before doors open, the scanner downloads a manifest signed by the organiser. It lists every seat, its gate and three pre-committed payment hashes per seat, so tickets sold after the door went offline still verify. At the gate it checks, all on the phone:
   1. the event matches;
   2. the hash is in the manifest;
   3. `sha256(preimage) == hash`;
   4. the organiser's binding signature is valid;
   5. the gate is right;
   6. the buyer's signature is fresh;
   7. the ticket has not been used.

   It then burns the ticket locally and uploads the used list when back online.

## How it uses Fiber

| Fiber feature | Where in Doro | Why it matters |
| --- | --- | --- |
| `new_invoice` with `payment_preimage` + `hash_algorithm: sha256` | API, per reservation (`packages/api/src/fnn.ts`) | The preimage is the ticket secret. The payment hash is pre-committed in the signed manifest, so an offline door can check `sha256(preimage)`. |
| `send_payment` → `get_payment.payment_preimage` | Browser node (`packages/web/src/lib/fiber.ts`) and demo wallet | The payer's own node hands over the preimage the moment the payment settles. That is the atomic "pay = receive ticket" step. |
| Multi-hop routing through a public node | Every payment: payer → bottle → doro-organiser | No direct channel to the organiser is needed. The route and fee are shown on the ticket. |
| Trampoline routing (`allow_trampoline_routing` on invoices, `trampoline_hops: [bottle]` from the browser) | Browser node payments | A fresh WASM node hasn't synced the whole gossip graph, so it lets bottle find the rest of the path. Measured over 8 payments: 0.6–0.8 s, once 2.0 s. |
| `@nervosnetwork/fiber-js` (fnn in WASM, Web Workers, IndexedDB) | `/wallet`, "My browser node" | The buyer runs a full Fiber node in the tab, with its own keys and its own channel. Our server never holds the buyer's money. |
| `connect_peer` over WSS, `open_channel` (public, 600 CKB) | Browser node setup | One channel to bottle. Measured: ChannelReady 56 s and 68 s after the open. |
| `get_invoice` polling, `cancel_invoice` | API watcher (700 ms) | Sales land on the organiser dashboard live (SSE). Unpaid seats are cancelled after 10 min and burned, and the seat moves to its next pre-committed hash. |
| Keysend (`send_payment` with `keysend: true`) | API rebalancer | When the organiser's inbound liquidity drops below 60 CKB, it keysends 100 CKB of its takings back to the demo buyer through bottle, so the demo keeps working. |

## Deployments (CKB testnet)

| Item | Value |
| --- | --- |
| Organiser node `doro-organiser` (fnn 0.10.1, VPS) | `02bc2c6121e3cb014181d2bad775d67530314b7ad3a6f4270a27062b5a6d626f2d` |
| Demo buyer node `doro-demo-buyer` (fnn 0.10.1, VPS) | `03bf9f6a4c84cbbc119467c77645d99f65c65fdb0956cf4e14076668ec115d771f` |
| Organiser ↔ bottle channel, 600 CKB | funding tx [`0xa971b97a…63de2a`](https://testnet.explorer.nervos.org/transaction/0xa971b97a745adf5204b9057b3025adcac385f8e52bf2dceeb7e666f1e463de2a), block 23413663 |
| Demo buyer ↔ bottle channel, 1000 CKB | funding tx [`0xe3bbcfd6…56734b`](https://testnet.explorer.nervos.org/transaction/0xe3bbcfd6a0b432fe680f00b06e17b7d9abe89b3697130e7c802ff92f9456734b), block 23413663 |
| Browser node (WASM, in the hosted app) ↔ bottle, 600 CKB | funding tx [`0xcbe78ebc…bc831ef`](https://testnet.explorer.nervos.org/transaction/0xcbe78ebcedad557d79974efbd88ea126b08246c50498b2bfd0d064dd1bc831ef), block 23414188 |
| Browser node (WASM, headless e2e) ↔ bottle, 600 CKB | funding tx [`0xf623f7eb…ba9fd54c`](https://testnet.explorer.nervos.org/transaction/0xf623f7ebd4756b04d2a1572fce2ab23884863cc1c4704717cb70ef04ba9fd54c), block 23414320 |
| Organiser signing key (Ed25519), fingerprint `6f29-2072-2ddf` | `36bc6c89f213f13bb65ff3c2b7705fda114e363f4450bd88874a282a9d7cffc6` |
| Peer hub | bottle `02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71` (public testnet node, fnn 0.11.0-rc2) |

Real ticket payments (off-chain, so no explorer link). All amounts are 5 CKB; full logs are in `runs/`.

| Payment hash | Payer | Node send → Success | Fee |
| --- | --- | --- | --- |
| `0x6360a554043f1ff1ab78517bd567f6a851fd9a60f40e93a53d70313a70a3a88c` | demo buyer node (e2e run 1) | 946 ms | 0.005 CKB |
| `0x4d2717fd0359ebb88dd3c8e88106876688e21ae38cd90a14af727309dacaaa3c` | demo buyer node (e2e) | 1056 ms | 0.005 CKB |
| `0x9cc0ef80b976e67655e57a31dacfeeea5e475dcc22f3ca6e6b75223741d56521` | demo buyer node (e2e) | 1075 ms | 0.005 CKB |
| `0x7ea93a5876567ac763e7cc803e7ce3e43870faa4fff89c7a1778b697bbccd2d4` | demo wallet, hosted app (Builders Night, seat 1) | 950 ms | 0.005 CKB |
| `0x719eb9f30e4969a4abd2ff5e612760fe9fd77020d6ff18380ebeee3f3e030130` | browser node in the hosted app (Builders Night, seat 3) | 1466 ms | 0.005 CKB |
| `0x8deb3c1e565dd38dab534a7b96657f90cf6fdc5638232d65f0ad0f4c125d2d9d` | browser node in the hosted app (Builders Night, seat 4) | 948 ms | 0.005 CKB |
| `0xe522dcd78f54638be1a7b07fd9ea2e0ee6752f554ee2d6b3e3ea980b8f399e07` | browser node, headless e2e (trampoline) | 636 ms | 0.05 CKB |
| `0x8ed3d29137ff907ddb3a4879f258186a3e4e57d5b0fc5bb9aa0a5916466e5278` | browser node, headless e2e (trampoline) | 645 ms | 0.05 CKB |
| `0x505d3c631cb541dc3b581ae01124c73309e49cc814192e33d6f03c8db9a7b16f` | "Any Fiber wallet": a separate fnn node paid the invoice shown on the page (Builders Night, seat 2) | 1078 ms | 0.005 CKB |
| `0xb7f6e5bfa320be62db233b2073d1f2706e94e21687f0125fd19f630f9b32572b` | demo buyer, bought after the door went offline | 975 ms | 0.005 CKB |
| `0x4fb5d8ebba982fb97b2e90e86f9dd33034b289b06a24b5363eeac36fbbc7f7a8` | rebalance keysend, organiser → demo buyer, 100 CKB | n/a | n/a |

## What is mocked

**Nothing in the payment or verification path.** Every ticket comes from a real Fiber payment on CKB testnet, and every door decision runs the real checks.

- The **demo wallet** is a second, real fnn node on our VPS that pays on the visitor's behalf. It is labelled in the app. With it, our server holds the payer's side, which is exactly what the browser-node option removes.
- **Builders Night** is a demo event, not a real meetup.
- Testnet CKB comes from the public faucet (`faucet-api.nervos.org`).

## Honest limits

- **Two offline gates can't see each other.** Each seat is assigned to one gate, and the other gate refuses it. A ticket can't be used twice at the same gate. Without signal, gate A can't know what gate B admitted until both sync.
- **pretixSCAN-style offline scanning exists; Doro's difference is the ticket = the payment, bound to the buyer's key.** We don't claim offline scanning is new. What's new is that there is no ticket database to forge or leak: the proof is the Fiber preimage, and it only works with the buyer's phone key.
- **The organiser issues the preimages.** The organiser could mint a ticket for itself. Buyers trust the organiser for that, as with any ticket seller.
- **In this demo, our server is the organiser.** Every event created on doro-fiber.vercel.app is sold by the one `doro-organiser` node and signed with the one organiser key; the API makes each seat's preimages when the event is created and keeps them in its SQLite database. A real deployment runs one API and node per organiser.
- **The browser node has no watchtower.** fiber-js runs without one, so keep small amounts in it and close the channel before clearing site data. It needs COOP/COEP headers (set only on `/e/*` and `/wallet`) and a one-time download of about 7 MB (brotli).
- **Fresh browser nodes pay by trampoline.** A new WASM node hasn't synced the gossip graph yet, so it routes through bottle as a trampoline. That costs a higher fee (0.05 vs 0.005 CKB on 5 CKB) and depends on bottle supporting trampoline routing (fnn 0.11.0-rc2).
- **Inbound liquidity.** A channel to bottle gives the organiser about 150 CKB of inbound. Seats are capped at 1–10 CKB, and the rebalancer moves takings back to the demo buyer. A real organiser would open more inbound or use an LSP.
- **Clocks.** The door trusts its own clock: a code is valid for 20 s, with 5 s of skew allowed. A door phone with a badly wrong clock refuses good tickets, and the refusal says why.
- **The load QR carries a door token.** Anyone holding it can upload scans to that event's door log. It can't create, sell or admit tickets.
- **Testnet only.** It depends on one public peer (bottle) and one small VPS.

## Repo layout

| Path | What |
| --- | --- |
| `packages/core` | Shared protocol: signed manifest, binding and presentation formats, `verifyAtDoor`. Unit tests in `core.test.ts`. |
| `packages/api` | Hono + node:sqlite API: events, reservations, invoices, watcher, demo wallet, receipts, door sync, SSE, faucet proxy, rebalancer. |
| `packages/web` | Vite + React PWA: Home, Organiser, Event, My tickets, Door (offline, service worker), Fiber wallet (fiber-js). |
| `deploy/vps` | fnn node setup (systemd, keys generated on the VPS), channel and probe tools, API deploy, Traefik route. |
| `deploy/deploy-web.sh` | Prebuilt Vercel deploy with per-route headers (`deploy/vercel-config.json`). |
| `scripts/` | `e2e.ts`, `e2e-browser-node.ts`, `door-offline.ts`; results go to `runs/`. |

## Run it

```bash
pnpm install
pnpm test            # protocol unit tests
pnpm e2e             # live testnet: create → reserve → pay over Fiber → six door decisions → door sync
pnpm e2e:browser     # live testnet: a WASM Fiber node in headless Chromium buys a seat, the door admits it once
pnpm door-offline    # hosted PWA with the network off: SW-served door admits a seat bought after it went offline
```

The scripts default to the hosted API and web app (`DORO_API`, `DORO_WEB` override them). To run your own stack, follow `deploy/vps/setup-nodes.sh`, `deploy/vps/deploy-api.sh` and `deploy/deploy-web.sh`. The fnn RPC ports bind to 127.0.0.1 only (the P2P ports are public). The API listens on the Docker bridge, and only Traefik can reach it.

See [TESTING.md](TESTING.md) for what each test proves and every run's results.

## Licence

MIT © Nivesh Gajengi
