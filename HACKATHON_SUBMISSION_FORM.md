# Doro: CKBoost submission (draft)

> Draft for Nick. Rewrite it in your own words before submitting: the rules say "Do not submit unedited AI generated content."

## Project name

Doro

## One line

Your ticket is the payment: buy a seat over Fiber, and the door checks it with no signal, no account and no server.

## Project summary

Doro is event ticketing where the ticket *is* the Fiber payment.

- **Buying is getting the ticket.** Each seat is a Fiber invoice. When the buyer pays, their node learns the invoice's secret (the preimage), and that secret is the ticket. There is no "paid, but the ticket email never came" gap, no account and no email.
- **A screenshot doesn't work.** The buyer's phone makes a key that can't be exported. The organiser signs the seat to that key, and the ticket QR re-signs itself every 10 seconds, so a forwarded copy stops working within 20 seconds.
- **The door works offline.** The door is a web app that loads a signed seat list before doors open. At the gate it checks everything on the phone with no signal: was this seat paid, is it this person's, is it this gate, was it already used. Then it syncs the used list when it's back online.

It is live on CKB testnet with real Fiber payments, including a Fiber node that runs inside the buyer's browser tab.

## Target audience

- **Organisers of small and mid-size events where the gate has bad signal:** meetups, club nights, festivals, conference side events, community sports. Phones at the door lose signal exactly when the queue is longest.
- **Crypto-native communities** that already hold CKB or Fiber balances and want tickets without collecting emails, such as hackathon parties and DAO meetups.
- **Buyers** who don't want another account just to attend one event.

## Market research

- **Offline door scanning already exists.** pretix's scanner app, pretixSCAN, can check tickets offline from a synced list. So "works offline" alone is not new, and we say so in the app. Those systems still trust a ticket database: the ticket is a code the server issued after a separate payment.
- **Screenshot and resale fraud is a known problem.** Ticketmaster's SafeTix answers it with a rotating barcode inside their app and account. Doro does the same with no app install and no account: the rotating code is signed by a key on the buyer's phone.
- **Crypto and NFT ticketing** puts the ticket on a chain. The door then needs a network, or a list synced from the chain, plus a wallet signature. Doro's ticket is an off-chain Fiber payment that settles in about a second, and the door needs neither.
- **What we haven't found elsewhere:** the ticket being the payment preimage itself, bound to the buyer's key and verified offline. We found no existing Fiber project doing ticketing (we checked the fiber.world showcase).

## Product-market fit

- **The pain is concrete.** Three things go wrong at real doors: no signal at the gate, "I paid but have no ticket", and shared screenshots. Doro removes each one structurally rather than with support staff.
- **Fiber is what makes it work.** Instant, cheap, off-chain payments where the payer gets a secret only when the money lands are exactly what a ticket needs. A card payment can't give the buyer a cryptographic proof of payment that an offline door can check.
- **Low switching cost.** The organiser needs a Fiber node and a phone for the door. Buyers need nothing but a browser, or any Fiber wallet.
- **Honest gaps:** buyers need CKB on Fiber today, and mainnet Fiber liquidity is early. The first users are crypto-native events.

## User acquisition strategy

1. **Nervos and Fiber community events first:** meetups, hackathon parties, Fiber workshops. Use Doro for the event's own tickets, so every attendee becomes a Fiber user at the door.
2. **Organiser-led growth.** Every event page is a shareable link with a QR. Each buyer sees "paid over Fiber in 0.9 s" and the route and fee, which shows off Fiber itself.
3. **Hackathon and conference side events** in the wider crypto space, where buyers already hold wallets and the door Wi-Fi is famously bad.
4. **Partner with Fiber wallets** so "Pay with any Fiber wallet" becomes one tap: invoice in, preimage back.

## Team

Nick: product, design and engineering.

## Hosted product

- Web app: https://doro-fiber.vercel.app
- Demo event: https://doro-fiber.vercel.app/e/auuxbyu9
- API health (live nodes and channels): https://doro.201-18-198-162.sslip.io/api/health

## Video demo

https://doro-fiber.vercel.app/film/doro-film.mp4 (2:56, live takes on CKB testnet, Dec 17). The file is `marketing/doro-film/doro-film-v2.mp4`. If Nick re-voices it, `deploy/deploy-web.sh` ships the new file to the same link.

## Technical breakdown (including how it uses Fiber)

**Stack**

- Two fnn v0.10.1 nodes on a small VPS (organiser and demo buyer), each with a public channel to the testnet node bottle. The RPC listens on localhost only.
- An API (Node 22, Hono, SQLite) behind Traefik.
- A React PWA on Vercel.
- A shared protocol package that both the API and the offline door use.

**Fiber**

- **Invoices with chosen preimages.** `new_invoice` with `payment_preimage` (random 32 bytes per seat slot) and `hash_algorithm: sha256`. Each seat has three pre-committed payment hashes in the organiser-signed manifest, so a door loaded before the sale still recognises every ticket.
- **The preimage is the ticket.** The payer's node returns `payment_preimage` from `get_payment` when the payment succeeds. The ticket QR carries it, and the door checks `sha256(preimage)` against the manifest.
- **Multi-hop routing** through bottle for every purchase. The route and fee are shown on the ticket.
- **A browser node** (`@nervosnetwork/fiber-js`, fnn compiled to WASM). The buyer's own node in the tab connects to bottle over WSS, is funded from the testnet faucet, and opens its own 600 CKB channel. Then it pays and receives the preimage itself, so our server never holds the buyer's money. COOP/COEP headers are set only on the routes that need them.
- **Trampoline routing.** Invoices allow it, and a fresh browser node that hasn't synced the gossip graph pays with bottle as the trampoline hop.
- **Invoice lifecycle.** `get_invoice` polling drives the organiser's live sales feed (SSE). `cancel_invoice` frees seats whose 10-minute hold lapsed.
- **Keysend rebalancing.** When the organiser's inbound liquidity runs low, it keysends part of its takings back to the demo buyer through bottle.

**Cryptography**

- The organiser uses Ed25519: it signs the manifest and each seat binding `(event, seat, payment hash, buyer key, gate)`.
- The buyer uses WebCrypto ECDSA P-256, with the key non-extractable and kept in IndexedDB. The buyer signs each 10-second QR.
- The door runs `verifyAtDoor` offline. Its checks:
  1. event
  2. manifest hash
  3. preimage
  4. organiser binding
  5. gate
  6. buyer signature
  7. 20 s freshness
  8. used list

**Measured on testnet**

- Demo buyer node: payer node send → Success in about 0.95–1.08 s over 8 e2e runs. Fee 0.005 CKB on a 5 CKB seat.
- Browser node (WASM): send → Success in 0.6–0.8 s by trampoline over 8 payments, once 2.0 s. Fee 0.05 CKB.
- Door decisions: under 7 ms each.

**What is fully working:** everything above, on CKB testnet, tested by scripts that run against the hosted app (see `TESTING.md`):

- `pnpm e2e`
- `pnpm e2e:browser`
- `pnpm door-offline`, which takes the door offline in a real browser

**What is mocked or simulated:** nothing in the payment or verification path.

- The "Demo wallet" option is a real second Fiber node that pays for the visitor. It is labelled in the app.
- "Builders Night" is a demo event, not a real meetup.

**Known limits** (also listed in the app and the README):

- Two offline gates can't see each other, so each seat is assigned to one gate.
- The organiser issues the preimages.
- The browser node has no watchtower.
- Testnet only.

## Roadmap

1. **Next 2 weeks:** a real community meetup sold and scanned with Doro on testnet. Also: refunds via a new invoice to the buyer, "transfer my ticket" (re-binding to a new key, signed by the old one), and a printable door QR.
2. **Q1:** mainnet with CKB once Fiber mainnet is ready, and stablecoin (UDT) prices. Also: hold-invoice seat reservations (the buyer's payment locks until the organiser confirms the seat) and multi-gate sync over local Wi-Fi or Bluetooth between door phones.
3. **Q2:** organiser payouts and reports, Fiber wallet deep links ("pay with any wallet" in one tap), and an LSP for organisers so they don't need their own inbound channels.

## Go-to-market

- **Beachhead:** Nervos and Fiber community events, run by people who already have CKB. Use Doro for the next Fiber meetups and hackathon parties, so attendees meet Fiber at the door.
- **Next:** crypto conference side events, which suffer from bad door Wi-Fi and screenshot sharing, with a free tier for small events. The business model is a small per-ticket fee, collected over Fiber as part of the same payment route.
- **Later:** non-crypto venues with poor signal (festivals, outdoor sports), once a fiat on-ramp into Fiber exists, keeping the "no app, no account" promise.
