import { useEffect, useState } from 'react';
import { API, api, fmtCkb, short, type Health, type PublicEvent } from '../lib/api.ts';
import { TopBar } from '../App.tsx';
import { DateChip, Icon, Mark, State, fmtClock, fmtDay } from '../lib/ui.tsx';

export function Home() {
  const [events, setEvents] = useState<PublicEvent[] | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [healthErr, setHealthErr] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<{ events: PublicEvent[] }>('/api/events')
      .then((r) => setEvents(r.events))
      .catch((e) => setErr(e.message));
    api<Health>('/api/health')
      .then(setHealth)
      .catch(() => setHealthErr(true));
  }, []);
  const orgCh = health?.organiserNode.channels?.find((c) => c.peer === 'bottle');
  const demoCh = health?.demoBuyerNode.channels?.find((c) => c.peer === 'bottle');
  const next = events?.find((e) => e.available > 0) ?? events?.[0];
  const sold = events?.reduce((a, e) => a + e.sold, 0) ?? 0;
  const seats = events?.reduce((a, e) => a + e.seats, 0) ?? 0;

  return (
    <div>
      <div className="stage on-night">
        <TopBar dark />
        <section className="wrap hero">
          <div>
            <span className="pill pink" style={{ background: 'var(--night-3)', color: 'var(--pink-2)' }}>
              <Icon name="bolt" /> Paid over Fiber Network
            </span>
            <h1 style={{ marginTop: 'var(--s5)' }}>
              Your ticket <em>is the payment.</em>
            </h1>
            <p className="lede">
              Buy a seat over Fiber Network. The secret your payment reveals is the ticket, bound to a key that never leaves your phone. The door checks it
              with no signal, no account and no server.
            </p>
            <div className="ctas">
              {next ? (
                <a className="btn accent big" href={`/e/${next.id}`}>
                  Get a seat at {next.name} <Icon name="arrow" />
                </a>
              ) : (
                <a className="btn accent big" href="/o">
                  Create an event <Icon name="arrow" />
                </a>
              )}
              <a className="btn ghost big" href="/door">
                Open the door scanner
              </a>
            </div>
            <p className="liveline">
              <span className="dot" style={{ color: health ? (health.organiserNode.ok ? 'var(--admit-glow)' : 'var(--refuse-glow)') : healthErr ? 'var(--refuse-glow)' : 'var(--on-night-2)' }} />
              <span>
                {health
                  ? `Organiser node ${health.organiserNode.ok ? 'online' : 'down'}${health.organiserNode.version ? ` · fnn ${health.organiserNode.version}` : ''} · peer hub bottle`
                  : healthErr
                    ? "Can't reach the Doro API right now."
                    : 'Checking the organiser node…'}
              </span>
            </p>
          </div>

          <div className="livecard" aria-live="polite">
            {err ? (
              <div className="error">Couldn't load events: {err}</div>
            ) : !events ? (
              <>
                <div className="skeleton" style={{ height: 180, borderRadius: 20 }} />
                <div className="skeleton" style={{ height: 20, width: '60%' }} />
                <div className="skeleton" style={{ height: 48, borderRadius: 999 }} />
              </>
            ) : !next ? (
              <State icon="calendar" title="No open events" action={<a className="btn accent" href="/o">Create one</a>}>
                When an organiser opens an event, its seats show up here.
              </State>
            ) : (
              <>
                <div className="poster">
                  <span className="poster-band" aria-hidden="true" />
                  <span className="label" style={{ position: 'relative' }}>
                    Next on Doro
                  </span>
                  <div className="name">{next.name}</div>
                </div>
                <div className="factrow">
                  <DateChip iso={next.date} />
                  <div>
                    <strong>{fmtDay(next.date)}</strong>
                    <span>
                      {fmtClock(next.date)} · {next.venue}
                    </span>
                  </div>
                </div>
                <div className="stack" style={{ gap: 8 }}>
                  <div className="row small" style={{ justifyContent: 'space-between' }}>
                    <span>
                      <strong>{next.available}</strong> of {next.seats} seats left
                    </span>
                    <span className="muted">gate {next.gates.join(' · ')}</span>
                  </div>
                  <div className="cap" aria-hidden="true">
                    <div className="sold" style={{ width: `${(next.sold / next.seats) * 100}%` }} />
                    <div className="hold" style={{ width: `${(next.reserved / next.seats) * 100}%` }} />
                  </div>
                </div>
                <div className="row" style={{ justifyContent: 'space-between' }}>
                  <div className="price">
                    <span className="n">{next.priceCkb}</span>
                    <span className="u">CKB</span>
                  </div>
                  <a className="btn" href={`/e/${next.id}`}>
                    Get a seat
                  </a>
                </div>
              </>
            )}
          </div>
        </section>
      </div>

      <section className="strip" aria-label="Live on CKB testnet">
        <div className="wrap strip-inner">
          <div className="strip-cell">
            <div className="label">Open events</div>
            <div className="v">{events ? events.length : '…'}</div>
            <div className="s">from /api/events</div>
          </div>
          <div className="strip-cell">
            <div className="label">Seats sold</div>
            <div className="v">
              {events ? sold : '…'}
              <span className="faded"> / {events ? seats : '…'}</span>
            </div>
            <div className="s">each one a settled Fiber payment</div>
          </div>
          <div className="strip-cell">
            <div className="label">Organiser inbound</div>
            <div className="v">
              {orgCh ? Math.round(orgCh.remoteCkb) : healthErr ? '—' : '…'}
              <span className="faded"> CKB</span>
            </div>
            <div className="s">{orgCh ? `channel to bottle · ${orgCh.state}` : 'channel to bottle'}</div>
          </div>
          <div className="strip-cell">
            <div className="label">Demo wallet</div>
            <div className="v">
              {demoCh ? Math.round(demoCh.localCkb) : healthErr ? '—' : '…'}
              <span className="faded"> CKB</span>
            </div>
            <div className="s">a real fnn node that pays for visitors</div>
          </div>
          <div className="strip-cell">
            <div className="label">Organiser key</div>
            <div className="v mono">{health ? health.organiserKey.fingerprint : healthErr ? '—' : '…'}</div>
            <div className="s">Ed25519 · signs every seat</div>
          </div>
        </div>
      </section>

      <section className="wrap section">
        <div className="section-head">
          <h2>Pay, hold, enter. Three steps, one secret.</h2>
          <span className="spacer" />
          <p>The Fiber payment and the ticket are the same thing, so there is no "paid but no ticket" gap and no ticket database to forge.</p>
        </div>
        <div className="grid3">
          <article className="feature pink">
            <span className="kicker">01 · Pay</span>
            <h3>The preimage is the ticket</h3>
            <p>Each seat is a Fiber invoice. Only the payer learns its secret, at the moment the payment settles. Paying and getting the ticket are one step.</p>
            <div className="demo">
              <div className="hashline">
                <span className="k">Invoice</span>
                <span className="v">new_invoice · sha256</span>
                <span className="k">Secret</span>
                <span className="v">preimage, 32 bytes, revealed on settle</span>
                <span className="k">Door</span>
                <span className="v">sha256(preimage) = payment hash</span>
              </div>
            </div>
          </article>
          <article className="feature">
            <span className="kicker">02 · Hold</span>
            <h3>Yours, not a screenshot</h3>
            <p>Your phone makes a key that can't be exported. The organiser signs the seat to it. The code on your ticket re-signs itself every 10 s.</p>
            <div className="demo">
              <div className="hashline">
                <span className="k">Key</span>
                <span className="v">P-256, non-extractable, this phone</span>
                <span className="k">Re-signs</span>
                <span className="v">every 10 s</span>
                <span className="k">Door takes</span>
                <span className="v">codes up to 20 s old</span>
              </div>
            </div>
          </article>
          <article className="feature dark">
            <span className="kicker">03 · Enter</span>
            <h3>The door needs no signal</h3>
            <p>The scanner loads a signed manifest, then works in airplane mode: hash, organiser signature, your fresh signature, gate, not used yet.</p>
            <div className="demo lamps">
              <div className="lamp admit">
                ADMIT<small>seat and gate</small>
              </div>
              <div className="lamp refuse">
                REFUSED<small>with the reason</small>
              </div>
            </div>
          </article>
        </div>
      </section>

      <section className="wrap section">
        <div className="section-head">
          <h2>Open events</h2>
          <span className="spacer" />
          <a className="btn ghost" href="/o">
            Host an event
          </a>
        </div>
        {err ? (
          <div className="error">Couldn't load events: {err}</div>
        ) : !events ? (
          <div className="evlist">
            {[0, 1].map((i) => (
              <div key={i} className="evrow">
                <div className="skeleton" style={{ height: 48 }} />
                <div className="skeleton" />
              </div>
            ))}
          </div>
        ) : events.length === 0 ? (
          <State icon="calendar" title="No events yet" action={<a className="btn" href="/o">Create an event</a>}>
            Create one in the organiser view. It appears here as soon as it's saved.
          </State>
        ) : (
          <div className="evlist" role="table" aria-label="Open events">
            <div className="evrow head label" role="row">
              <span role="columnheader">Date</span>
              <span role="columnheader">Event</span>
              <span role="columnheader" className="c-venue">
                Venue
              </span>
              <span role="columnheader" className="c-price">
                Price
              </span>
              <span role="columnheader" className="c-seats">
                Seats
              </span>
              <span role="columnheader" />
            </div>
            {events.map((e) => (
              <a key={e.id} className="evrow" href={`/e/${e.id}`} role="row">
                <span role="cell">
                  <DateChip iso={e.date} />
                </span>
                <span role="cell" style={{ minWidth: 0 }}>
                  <span className="t" style={{ display: 'block' }}>
                    {e.name}
                  </span>
                  <span className="when">{fmtClock(e.date)} · gate {e.gates.join(' · ')}</span>
                </span>
                <span role="cell" className="c-venue muted small">
                  {e.venue}
                </span>
                <span role="cell" className="c-price">
                  <strong>{e.priceCkb}</strong> <span className="muted">CKB</span>
                </span>
                <span role="cell" className="c-seats">
                  <span className={`pill ${e.available > 0 ? 'ok' : 'bad'}`}>{e.available > 0 ? `${e.available} of ${e.seats} left` : 'Sold out'}</span>
                </span>
                <span role="cell" className="go">
                  <span className="btn small ghost" aria-hidden="true">
                    View
                  </span>
                </span>
              </a>
            ))}
          </div>
        )}
      </section>

      <section className="wrap section" aria-labelledby="limits">
        <div className="section-head">
          <h2 id="limits">What's real, and what isn't.</h2>
        </div>
        <div className="limits-grid">
          <div className="limit real">
            <h3>Real today</h3>
            <ul>
              <li>Every ticket comes from a real Fiber payment on CKB testnet, routed through the public node bottle.</li>
              <li>The door runs all seven checks on the phone, offline, after one signed manifest download.</li>
              <li>The demo wallet is a second real fnn node on our server. It is labelled wherever you can pick it.</li>
              <li>"My browser node" is a full fnn 0.10.1 node compiled to WASM, running in your tab.</li>
            </ul>
          </div>
          <div className="limit not">
            <h3>Honest limits</h3>
            <ul>
              <li>Two doors that are both offline can't see each other's scans, so each seat is assigned to one gate and the other gate refuses it.</li>
              <li>
                The organiser makes every seat's preimages when it creates the event, so the organiser could mint a ticket for itself. Buyers trust the
                organiser for that, as with any ticket seller. In this demo, the Doro server is the organiser for every event.
              </li>
              <li>
                Offline scanning already exists (pretixSCAN and others). Doro's difference is that the ticket is the Fiber payment itself and is bound to a
                key on the buyer's phone.
              </li>
              <li>The browser node in “Fiber wallet” has no watchtower. Keep small amounts in it and close the channel before clearing site data.</li>
              <li>Testnet only. The door trusts its own clock: codes are valid for 20 s with 5 s of skew.</li>
            </ul>
          </div>
          <div className="limit">
            <h3>Facts, live</h3>
            {health ? (
              <div className="hashline" style={{ gridTemplateColumns: '110px minmax(0,1fr)', rowGap: 10 }}>
                <span className="k">Organiser node</span>
                <span className="v">{health.organiserNode.pubkey ? short(health.organiserNode.pubkey, 8) : 'down'}</span>
                <span className="k">Demo buyer</span>
                <span className="v">{health.demoBuyerNode.pubkey ? short(health.demoBuyerNode.pubkey, 8) : 'down'}</span>
                <span className="k">Signing key</span>
                <span className="v">{short(health.organiserKey.pub, 8)}</span>
                <span className="k">Inbound</span>
                <span className="v">{orgCh ? `${fmtCkb(Math.round(orgCh.remoteCkb))} via bottle` : '—'}</span>
                <span className="k">Network</span>
                <span className="v">{health.network}</span>
                <span className="k">API build</span>
                <span className="v">{health.version}</span>
              </div>
            ) : healthErr ? (
              <p>The API health check didn't answer. The door still works offline once it holds a manifest.</p>
            ) : (
              <p>Loading node facts…</p>
            )}
          </div>
        </div>
      </section>

      <footer className="ctaband">
        <div className="wrap inner">
          <h2>Run a door with no signal.</h2>
          <div className="row" style={{ marginTop: 'var(--s6)' }}>
            <a className="btn big" href="/o">
              Create an event
            </a>
            <a className="btn ghost big" href="/door">
              Open the door scanner
            </a>
          </div>
          <div className="foot">
            <a className="brand" href="/" aria-label="Doro home" style={{ fontSize: 20 }}>
              <Mark ring="var(--night)" core="var(--night)" /> doro
            </a>
            <a href="/o">Organiser</a>
            <a href="/t">My tickets</a>
            <a href="/wallet">Fiber wallet</a>
            <a href="/door">Door</a>
            <a href={`${API}/api/health`}>API health</a>
            <span className="spacer" />
            <span>MIT · © 2026 Nivesh Gajengi</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
