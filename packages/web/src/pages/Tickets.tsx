import { useEffect, useState } from 'react';
import { fromHex, present } from '@doro/core';
import { fmtCkb, short } from '../lib/api.ts';
import { keyIsLocked, signWith } from '../lib/keys.ts';
import { listTickets, type StoredTicket } from '../lib/store.ts';
import { Qr } from '../lib/Qr.tsx';
import { Icon, Loading, Mark, State } from '../lib/ui.tsx';

const ROTATE_MS = 10_000;

export function Tickets() {
  const [list, setList] = useState<StoredTicket[] | null>(null);
  const [sel, setSel] = useState<string | null>(new URLSearchParams(location.search).get('h'));
  useEffect(() => {
    listTickets().then((l) => {
      const paid = l.filter((t) => t.status === 'paid');
      setList(paid);
      if (!sel && paid[0]) setSel(paid[0].paymentHash);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!list)
    return (
      <main className="tickets-page">
        <Loading what="Opening the tickets on this phone…" />
      </main>
    );
  if (list.length === 0)
    return (
      <main className="tickets-page">
        <State icon="ticket" title="No tickets on this phone" action={<a className="btn" href="/">Find an event</a>}>
          Tickets live only on the phone that bought them. Buy a seat from an event page and it shows up here, ready for the door.
        </State>
      </main>
    );
  const t = list.find((x) => x.paymentHash === sel) ?? list[0]!;
  return (
    <main className="tickets-page">
      <div className="row" style={{ marginBottom: 'var(--s4)', alignItems: 'baseline' }}>
        <h1 style={{ fontSize: 28 }}>My tickets</h1>
        <span className="spacer" />
        <span className="small muted">{list.length} on this phone</span>
      </div>
      {list.length > 1 && (
        <div className="picker" role="group" aria-label="Choose a ticket">
          {list.map((x) => (
            <button
              key={x.paymentHash}
              aria-pressed={x.paymentHash === t.paymentHash}
              className={`btn small ${x.paymentHash === t.paymentHash ? '' : 'ghost'}`}
              onClick={() => setSel(x.paymentHash)}
            >
              {x.eventName} · seat {x.seat}
            </button>
          ))}
        </div>
      )}
      <TicketCard key={t.paymentHash} t={t} />
    </main>
  );
}

function TicketCard({ t }: { t: StoredTicket }) {
  const [qr, setQr] = useState('');
  const [signedAt, setSignedAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [locked, setLocked] = useState<boolean | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    keyIsLocked(t.buyerPub).then(setLocked);
    let live = true;
    const sign = async () => {
      try {
        const ts = Date.now();
        const s = await present(
          { eventId: t.eventId, seat: t.seat, gate: t.gate, paymentHash: t.paymentHash, preimage: fromHex(t.preimage!), buyerPub: t.buyerPub, organiserSig: t.organiserSig },
          ts,
          (m) => signWith(t.buyerPub, m),
        );
        if (live) {
          setQr(s);
          setSignedAt(ts);
          setErr('');
        }
      } catch (e) {
        if (live) setErr((e as Error).message);
      }
    };
    void sign();
    const iv = setInterval(sign, ROTATE_MS);
    const tick = setInterval(() => setNow(Date.now()), 250);
    return () => {
      live = false;
      clearInterval(iv);
      clearInterval(tick);
    };
  }, [t]);

  const left = Math.max(0, ROTATE_MS - (now - signedAt));
  const when = t.date ? new Date(t.date) : null;
  return (
    <article className="ticket" aria-label={`Ticket for ${t.eventName}, seat ${t.seat}, gate ${t.gate}`}>
      <div className="band" />
      <div className="pass-head">
        <Mark core="var(--on-night)" />
        <span className="brandword">doro</span>
        <span className="spacer" />
        <div style={{ textAlign: 'right' }}>
          <div className="label">Paid</div>
          <div style={{ fontWeight: 600 }}>{fmtCkb(t.amountCkb)}</div>
        </div>
      </div>
      <div className="pass-body">
        <div>
          <div className="label">Event</div>
          <div className="evname">{t.eventName}</div>
          {t.venue && <p className="muted small" style={{ marginTop: 4 }}>{t.venue}</p>}
        </div>
        <div className="fields">
          <div>
            <div className="label">Seat</div>
            <div className="v">{t.seat}</div>
          </div>
          <div>
            <div className="label">Gate</div>
            <div className="v">{t.gate}</div>
          </div>
          <div>
            <div className="label">Doors</div>
            <div className="v sm">
              {when ? (
                <>
                  {when.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
                  <br />
                  {when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </>
              ) : (
                'See event'
              )}
            </div>
          </div>
        </div>
        <div className="qrbox">
          {qr ? (
            <Qr text={qr} size={340} ecc="L" />
          ) : (
            <div style={{ padding: 60, color: 'var(--ink-2)' }}>
              <Loading what="Signing a fresh code…" />
            </div>
          )}
          <div className="rotate">
            <div className="row">
              <span>Live code · re-signs every 10 s</span>
              <span className="mono" aria-live="off">
                {qr ? `new in ${Math.ceil(left / 1000)} s` : '…'}
              </span>
            </div>
            <div className="ttl" aria-hidden="true">
              <div style={{ width: `${(left / ROTATE_MS) * 100}%` }} />
            </div>
          </div>
        </div>
        {err && <div className="error">{err}</div>}
        <div className="held">
          <span className="ic">
            <Icon name="lock" />
          </span>
          <span>
            <strong>Held only on this phone.</strong>
            {locked ? 'The key is non-extractable: it can sign, but it cannot be copied out.' : 'Checking key…'} The door accepts a code for 20 s, so a
            screenshot stops working. Works offline.
          </span>
        </div>
        <div className="proof">
          <div className="kv">
            <span>Paid over Fiber</span>
            <span>
              {fmtCkb(t.amountCkb)}
              {t.latencyMs != null ? ` in ${(t.latencyMs / 1000).toFixed(2)} s` : ''}
            </span>
          </div>
          {t.feeCkb != null && (
            <div className="kv">
              <span>Route fee</span>
              <span>{fmtCkb(t.feeCkb)}</span>
            </div>
          )}
          <div className="kv">
            <span>Payment</span>
            <span className="mono">{short(t.paymentHash, 8)}</span>
          </div>
          <div className="kv">
            <span>Proof</span>
            <span>{t.proofSource}</span>
          </div>
        </div>
      </div>
    </article>
  );
}
