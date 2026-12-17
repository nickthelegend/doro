import { useEffect, useState } from 'react';
import { fromHex, present } from '@doro/core';
import { fmtCkb, fmtDate, short } from '../lib/api.ts';
import { keyIsLocked, signWith } from '../lib/keys.ts';
import { listTickets, type StoredTicket } from '../lib/store.ts';
import { Qr } from '../lib/Qr.tsx';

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
  if (!list) return <p className="muted">Loading…</p>;
  if (list.length === 0)
    return (
      <div className="card stack" style={{ maxWidth: 520 }}>
        <h2>No tickets on this phone</h2>
        <p className="muted">Tickets live only on the phone that bought them. Buy a seat from an event page.</p>
        <a className="btn" href="/">
          Find an event
        </a>
      </div>
    );
  const t = list.find((x) => x.paymentHash === sel) ?? list[0]!;
  return (
    <div className="stack">
      {list.length > 1 && (
        <div className="row">
          {list.map((x) => (
            <button key={x.paymentHash} className={`btn small ${x.paymentHash === t.paymentHash ? '' : 'ghost'}`} onClick={() => setSel(x.paymentHash)}>
              {x.eventName} · seat {x.seat}
            </button>
          ))}
        </div>
      )}
      <TicketCard key={t.paymentHash} t={t} />
    </div>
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
  return (
    <div className="ticket stack">
      <div className="row">
        <div>
          <div className="label">Doro ticket</div>
          <h2>{t.eventName}</h2>
          {t.date && (
            <p className="muted small">
              {fmtDate(t.date)} · {t.venue}
            </p>
          )}
        </div>
      </div>
      <div className="seatgate">
        <div>
          <div className="label">Seat</div>
          <div className="v">{t.seat}</div>
        </div>
        <div>
          <div className="label">Gate</div>
          <div className="v">{t.gate}</div>
        </div>
      </div>
      <div style={{ textAlign: 'center' }}>{qr ? <Qr text={qr} size={340} ecc="L" /> : <p className="muted">Signing…</p>}</div>
      <div className="ttl" aria-label="time until the code refreshes">
        <div style={{ width: `${(left / ROTATE_MS) * 100}%` }} />
      </div>
      <p className="muted xs" style={{ textAlign: 'center' }}>
        Re-signed by this phone every 10 s · the door accepts a code for 20 s · works offline
      </p>
      {err && <div className="error">{err}</div>}
      <div className="note" style={{ background: 'var(--ink-2)', color: 'var(--muted-dark)' }}>
        <strong style={{ color: 'var(--paper)' }}>Held only on this phone.</strong>{' '}
        {locked ? 'The key is non-extractable: it can sign, but it cannot be copied out.' : 'Checking key…'} A screenshot stops working in 20 seconds.
      </div>
      <div className="small muted stack" style={{ gap: 4 }}>
        <span>
          Paid {fmtCkb(t.amountCkb)} over Fiber{t.latencyMs != null ? ` in ${(t.latencyMs / 1000).toFixed(2)} s` : ''}
          {t.feeCkb != null ? ` · fee ${fmtCkb(t.feeCkb)}` : ''}
        </span>
        <span className="mono xs">payment {short(t.paymentHash, 10)}</span>
        <span className="xs">Proof: {t.proofSource}</span>
      </div>
    </div>
  );
}
