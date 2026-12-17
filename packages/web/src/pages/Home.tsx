import { useEffect, useState } from 'react';
import { api, fmtCkb, fmtDate, short, type Health, type PublicEvent } from '../lib/api.ts';

export function Home() {
  const [events, setEvents] = useState<PublicEvent[] | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api<{ events: PublicEvent[] }>('/api/events')
      .then((r) => setEvents(r.events))
      .catch((e) => setErr(e.message));
    api<Health>('/api/health').then(setHealth).catch(() => undefined);
  }, []);
  const orgCh = health?.organiserNode.channels?.find((c) => c.peer === 'bottle');
  return (
    <div className="stack" style={{ gap: 'var(--s6)' }}>
      <section className="hero">
        <h1>Your ticket is the payment.</h1>
        <p>
          Buy a seat over Fiber Network. The secret your payment reveals is the ticket, bound to a key that never leaves your phone. The door checks it
          with no signal, no account and no server.
        </p>
        <div className="row" style={{ marginTop: 'var(--s5)' }}>
          <a className="btn accent" href="/o">
            Create an event
          </a>
          {events?.[0] && (
            <a className="btn ghost" href={`/e/${events[0].id}`}>
              Buy a seat at {events[0].name}
            </a>
          )}
          <a className="btn ghost" href="/door">
            Open the door scanner
          </a>
        </div>
      </section>

      <section className="grid3">
        <div className="card">
          <div className="label">1 · Pay</div>
          <h3 style={{ marginTop: 8 }}>The preimage is the ticket</h3>
          <p className="muted small" style={{ marginTop: 8 }}>
            Each seat is a Fiber invoice. Only the payer learns its secret, at the moment the payment settles. Paying and getting the ticket are one step.
          </p>
        </div>
        <div className="card">
          <div className="label">2 · Hold</div>
          <h3 style={{ marginTop: 8 }}>Yours, not a screenshot</h3>
          <p className="muted small" style={{ marginTop: 8 }}>
            Your phone makes a key that can't be exported. The organiser signs the seat to it. The QR re-signs itself every 10 s and expires in 20 s.
          </p>
        </div>
        <div className="card dark">
          <div className="label">3 · Enter</div>
          <h3 style={{ marginTop: 8 }}>The door needs no signal</h3>
          <p className="muted small" style={{ marginTop: 8 }}>
            The scanner loads a signed manifest, then works offline: hash, organiser signature, your fresh signature, not used. Green or red.
          </p>
        </div>
      </section>

      <section className="stack">
        <h2>Open events</h2>
        {err && <div className="error">{err}</div>}
        {events?.length === 0 && <p className="muted">No events yet. Create one in the organiser view.</p>}
        <div className="grid2">
          {events?.map((e) => (
            <a key={e.id} className="card tight" href={`/e/${e.id}`} style={{ textDecoration: 'none' }}>
              <div className="row">
                <h3>{e.name}</h3>
                <span className="spacer" />
                <span className={`pill ${e.available > 0 ? 'ok' : 'bad'}`}>{e.available > 0 ? `${e.available} left` : 'sold out'}</span>
              </div>
              <p className="muted small" style={{ marginTop: 6 }}>
                {fmtDate(e.date)} · {e.venue} · {fmtCkb(e.priceCkb)}
              </p>
            </a>
          ))}
        </div>
      </section>

      <section className="card tight stack">
        <div className="label">Honest limits</div>
        <ul className="small limits">
          <li>Two doors that are both offline can't see each other's scans, so each seat is assigned to one gate and the other gate refuses it.</li>
          <li>The organiser picks each seat's preimage when it creates the invoice, so the organiser could mint a ticket for itself. Buyers trust the organiser for that, as with any ticket seller.</li>
          <li>
            Offline scanning already exists (pretixSCAN and others). Doro's difference is that the ticket is the Fiber payment itself and is bound to a key on
            the buyer's phone.
          </li>
          <li>The browser node in “Fiber wallet” has no watchtower. Keep small amounts in it and close the channel before clearing site data.</li>
          <li>Testnet only. The door trusts its own clock: codes are valid for 20 s with 5 s of skew.</li>
        </ul>
      </section>

      {health && (
        <section className="card tight small">
          <div className="label">Live on CKB testnet</div>
          <div className="row" style={{ marginTop: 8 }}>
            <span className={`pill ${health.organiserNode.ok ? 'ok' : 'bad'}`}>
              <span className="dot" /> organiser node {health.organiserNode.pubkey ? short(health.organiserNode.pubkey) : 'down'}
            </span>
            {orgCh && (
              <span className="pill">
                channel to bottle: {orgCh.state} · {Math.round(orgCh.localCkb)} out / {Math.round(orgCh.remoteCkb)} in
              </span>
            )}
            <span className="pill">organiser key {health.organiserKey.fingerprint}</span>
            <span className="pill">{health.network}</span>
          </div>
        </section>
      )}
    </div>
  );
}
