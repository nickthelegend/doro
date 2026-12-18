# Doro: CKBoost answers, one per field

Campaign: https://ckboost.netlify.app/campaign/0x279c0e333974713deec12ddb210bb787ae07ae54b884cbc141d26fe9f03ca450
Quest 2 is "Share your project details" (15 fields). Quest 3 is "Project submission" (4 fields).
CKBoost says "Do not submit unedited AI generated content": change the wording into your own before pasting.

---

## Quest 2: Share your project details

### 1. Team update
N/A. I am building alone (Nivesh "Nick" Gajengi): product, code, design and the demo film. Telegram and X: Nickthelegend88.

### 2. Team name
Doro

### 3. Project overview
Doro is event ticketing where the ticket is the Fiber payment. When you pay for a seat, your node gets the payment's secret, and that secret is your ticket. The door phone checks it with no signal, no account and no server. It's for organisers of meetups, club nights and festivals, and for buyers who don't want another account to attend one event.

### 4. Problem or pain point
Three things go wrong at real event doors. The gate has no signal just when the queue is longest, so online scanners stall. People pay and the ticket email never arrives. And screenshots of tickets get shared or resold. Today organisers deal with it using paper lists, extra staff, and ticket apps that need an account and a server.

### 5. Value proposition
Paying is getting the ticket, and the door can check it offline in milliseconds, so the queue keeps moving and a screenshot doesn't get anyone in.

### 6. Target audience
- Organisers of small and mid-size events with bad signal at the gate: meetups, club nights, festivals, conference side events, community sports.
- Crypto communities that already hold CKB and don't want to collect emails.
Not for: large stadium events that already run their own ticketing apps and hardware.

### 7. Market research and size
Research: pretix's scanner can already check tickets offline from a synced list, and Ticketmaster's SafeTix uses rotating codes against screenshots, but both need an account and a ticket database. NFT ticketing puts tickets on a chain and needs a network at the door. I found no Fiber project doing ticketing (checked the fiber.world showcase).
Sizes below are my own rough estimates, not measured:
- TAM: global event ticketing, tens of billions of USD a year.
- SAM: small and mid-size independent events, assume about 20%.
- SOM: crypto community events (meetups, hackathon parties, side events) in year one, a few hundred events.
Notes: https://github.com/nickthelegend/doro

### 8. Competition and differentiation
Alternatives: Eventbrite, Luma, pretix, Ticketmaster, NFT ticket platforms. Fiber makes now the right time: payments in about a second for a fraction of a cent, and the buyer gets a cryptographic proof of payment (the preimage) that an offline door can check. Hard to copy: the ticket is the payment itself, bound to a key on the buyer's phone, with a QR that re-signs every 10 seconds.

### 9. Product-market fit
Assumption: organisers who've had a door fail on bad Wi-Fi will switch for the next event, because it costs them only a phone. Signals I'd watch: organisers running a second event, door check times, and how many tickets fail the screenshot check.

### 10. Validation and traction
No real event yet. What I tested: everything runs live on CKB testnet with real Fiber payments, including a Fiber node inside the buyer's browser tab. Scripted tests against the hosted app (pnpm e2e, e2e:browser, door-offline with the door phone actually offline) all pass; details in TESTING.md in the repo.

### 11. User experience, onboarding and go-to-market
Buyer: open the event link, pick a seat, pay with the demo wallet or the Fiber node in your own browser tab; the ticket appears the moment the payment lands. Organiser: create the event, load the door app on a phone before doors open, and scan offline. Go-to-market: start with Nervos and Fiber community meetups and hackathon parties, then crypto conference side events, then venues with bad signal once there's a fiat on-ramp into Fiber.

### 12. Revenue model and sustainability
A small fee per ticket, collected over Fiber in the same payment route, with a free tier for small events. No token, no incentives. Costs: one small server and a Fiber node per organiser (or a shared provider for liquidity later).

### 13. Fiber use and system design
Each seat is a Fiber invoice with a preimage chosen in advance; its hash is in a list the organiser signs. The buyer pays over a multi-hop route; their node gets the preimage when the payment succeeds, and that preimage goes into the ticket QR. The buyer's phone holds a key that can't be exported; the organiser signs the seat to that key, and the QR is re-signed every 10 seconds. At the gate the door app checks, offline: was the seat paid (sha256 of the preimage), is it this person's, is it this gate, is it fresh, was it already used. It syncs the used list when back online. A browser Fiber node (fiber-js, WASM) lets the buyer pay from their own node in the tab, so our server never holds their money.
Proof: https://github.com/nickthelegend/doro

### 14. Technical implementation and roadmap
Stack: two fnn v0.10.1 nodes on CKB testnet, Node API (Hono, SQLite), React PWA on Vercel, fiber-js (WASM) browser node, Ed25519 for the organiser, WebCrypto P-256 for buyers. Fiber features used: invoices with chosen preimages, multi-hop and trampoline routing, invoice polling and cancel, keysend rebalancing. Works now: buying, tickets, rotating QR, the offline door, a browser node that pays itself. Mocked: nothing in payment or checking; the "Demo wallet" is a real second Fiber node and "Builders Night" is a demo event. Next: a real meetup on testnet, refunds, ticket transfer, then mainnet with stablecoin prices and multi-gate sync.

### 15. Security, regulation and key risks
Security: tickets can't be forged without the preimage and the organiser's signature; screenshots expire in 20 seconds; the door never needs a network. Risks: two offline gates can't see each other, so each seat is tied to one gate; the organiser creates the preimages, so buyers trust the organiser; the browser node has no watchtower yet. Regulation: ticket resale and consumer refund rules differ by country; I'd need advice before selling tickets for paid events on mainnet.

---

## Quest 3: Project submission

### 1. Project pitch
Doro is event ticketing where your Fiber payment is your ticket. The door checks it offline in milliseconds, with no account, no app install and no signal, and a forwarded screenshot stops working in 20 seconds. It's for meetups and events whose door Wi-Fi always fails at the worst moment.

### 2. Demo video
https://doro-fiber.vercel.app/film/doro-film.mp4 (2:56). Live takes on CKB testnet, Dec 17: a buyer pays for a seat over Fiber and gets the ticket in about a second, the door phone goes offline and still admits the right ticket, then refuses a friend's screenshot 31 s later (code expired) and the real ticket a second time (already used). Back online, it syncs every scan to the organiser. Nothing is mocked; the demo wallet is a real Fiber node and is labelled in the app.

### 3. Hosted demo and testing instructions
- App: https://doro-fiber.vercel.app
- Demo event: https://doro-fiber.vercel.app/e/auuxbyu9
- Live nodes and channels: https://doro.201-18-198-162.sslip.io/api/health
- Code: https://github.com/nickthelegend/doro
To try: open the demo event, pick a seat, pay with the demo wallet (or the browser node), then open the door view on a second device, turn off its Wi-Fi, and scan the ticket.

### 4. What works now and what comes next
Works now, live on CKB testnet: buying seats over Fiber, the preimage as the ticket, a QR that re-signs every 10 seconds, an offline door, and a Fiber node in the buyer's browser. Nothing is mocked. Limits: testnet only, one gate per seat, and the organiser creates the preimages (in this demo the Doro server is the organiser for every event). Next: sell and scan a real community meetup, refunds and ticket transfer, then mainnet with stablecoin prices and gates that sync with each other.
