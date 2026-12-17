import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { fromHex, paymentHashOf, receiptMessage, releaseMessage, toHex } from '@doro/core';
import { API, api, fmtCkb, fmtDate, short, type DemoPayResult, type PublicEvent, type Reservation } from '../lib/api.ts';
import { newBuyerKey, signWith } from '../lib/keys.ts';
import { listTickets, saveTicket, type StoredTicket } from '../lib/store.ts';
import { Qr } from '../lib/Qr.tsx';
import { walletSummary } from '../lib/walletState.ts';

type Method = 'demo' | 'browser' | 'external';

export function EventPage() {
  const { id = '' } = useParams();
  const [ev, setEv] = useState<PublicEvent | null>(null);
  const [t, setT] = useState<StoredTicket | null>(null);
  const [method, setMethod] = useState<Method>('demo');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [now, setNow] = useState(Date.now());
  const wallet = walletSummary();
  const [nodeState, setNodeState] = useState('');

  useEffect(() => {
    const load = () => api<PublicEvent>(`/api/events/${id}`).then(setEv).catch((e) => setErr(e.message));
    load();
    const iv = setInterval(load, 8000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    // resume an open reservation for this event, if this phone has one
    listTickets().then((l) => {
      const open = l.find((x) => x.eventId === id && x.status === 'reserved' && x.expiresAt > Date.now());
      if (open) setT(open);
    });
    if (wallet?.channelReady) {
      setMethod('browser');
      setNodeState('starting your node…');
      import('../lib/fiber.ts')
        .then((m) => m.warmUp())
        .then(() => setNodeState('your node is online'))
        .catch((e) => setNodeState(`node: ${(e as Error).message}`));
    }
    return () => {
      clearInterval(iv);
      clearInterval(tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // "any wallet" path: watch the organiser node; when it reports Paid, ask for the bound preimage
  useEffect(() => {
    if (!t || t.status !== 'reserved' || method !== 'external') return;
    const iv = setInterval(async () => {
      try {
        const s = await api<{ status: string }>(`/api/tickets/${t.paymentHash}`, { base: t.apiBase });
        if (s.status === 'paid') {
          clearInterval(iv);
          await release(t);
        }
      } catch {
        /* keep polling */
      }
    }, 2000);
    return () => clearInterval(iv);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t?.paymentHash, t?.status, method]);

  const reserve = async () => {
    if (!ev) return;
    setErr('');
    setBusy('Making a key on this phone…');
    try {
      const pub = await newBuyerKey();
      setBusy('Reserving a seat…');
      const r = await api<Reservation>(`/api/events/${ev.id}/reserve`, { body: { buyerPub: pub } });
      const st: StoredTicket = {
        paymentHash: r.paymentHash,
        eventId: ev.id,
        eventName: ev.name,
        date: ev.date,
        venue: ev.venue,
        seat: r.seat,
        gate: r.gate,
        amountCkb: r.amountCkb,
        invoice: r.invoice,
        expiresAt: r.expiresAt,
        buyerPub: pub,
        organiserSig: r.organiserSig,
        organiserPub: r.organiserPub,
        organiserNode: r.organiserNode,
        status: 'reserved',
        createdAt: Date.now(),
        apiBase: API,
      };
      await saveTicket(st);
      setT(st);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const finish = async (base: StoredTicket, patch: Partial<StoredTicket>) => {
    const done: StoredTicket = { ...base, ...patch, status: 'paid', paidAt: Date.now() };
    if (!done.preimage || paymentHashOf(fromHex(done.preimage)) !== done.paymentHash) throw new Error('The payment proof does not open this ticket (sha256 mismatch).');
    await saveTicket(done);
    setT(done);
  };

  const payDemo = async () => {
    if (!t) return;
    setErr('');
    setBusy('The demo wallet is paying over Fiber…');
    try {
      const r = await api<DemoPayResult>('/api/demo-pay', { body: { paymentHash: t.paymentHash }, base: t.apiBase });
      await finish(t, { preimage: r.preimage, payerKind: 'demo', feeCkb: r.feeCkb, latencyMs: r.latencyMs, route: r.route, proofSource: r.payer.label });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const payBrowser = async () => {
    if (!t || busy) return;
    setErr('');
    setBusy('Loading your Fiber node…');
    try {
      const { payInvoiceWithBrowserNode } = await import('../lib/fiber.ts');
      const r = await payInvoiceWithBrowserNode(t.invoice, setBusy);
      setBusy('Saving the ticket…');
      await finish(t, {
        preimage: r.preimage,
        payerKind: 'browser',
        feeCkb: Number(BigInt(r.feeShannons)) / 1e8,
        latencyMs: r.latencyMs,
        route: ['your browser node', r.via === 'trampoline' ? 'bottle (trampoline)' : 'bottle (public testnet node)', 'doro-organiser'],
        proofSource: 'from your own Fiber node in this tab',
      });
      // tell the organiser the payer-side numbers, signed with the seat key
      void (async () => {
        for (let i = 0; i < 3; i++) {
          const ts = Date.now();
          const sig = await signWith(t.buyerPub, receiptMessage(t.paymentHash, r.feeShannons, r.latencyMs, ts));
          const ok = await api(`/api/tickets/${t.paymentHash}/receipt`, {
            base: t.apiBase,
            body: { feeShannons: r.feeShannons, latencyMs: r.latencyMs, ts, sig: toHex(sig), payerKind: 'browser' },
          }).then(
            () => true,
            () => false,
          );
          if (ok) return;
          await new Promise((res) => setTimeout(res, 1500));
        }
      })();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  const [pasted, setPasted] = useState('');
  const usePasted = async () => {
    if (!t) return;
    setErr('');
    try {
      const pre = pasted.trim();
      if (!/^(0x)?[0-9a-fA-F]{64}$/.test(pre)) throw new Error('A preimage is 32 bytes: 64 hex characters.');
      await finish(t, { preimage: pre.startsWith('0x') ? pre.toLowerCase() : '0x' + pre.toLowerCase(), payerKind: 'external', proofSource: 'pasted from your wallet' });
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  const release = async (base: StoredTicket) => {
    setBusy('Organiser node saw the payment. Fetching your bound ticket…');
    try {
      const ts = Date.now();
      const sig = await signWith(base.buyerPub, releaseMessage(base.paymentHash, ts));
      const r = await api<{ preimage: string; source: string }>(`/api/tickets/${base.paymentHash}/release`, { base: base.apiBase, body: { ts, sig: toHex(sig) } });
      await finish(base, { preimage: r.preimage, payerKind: 'external', proofSource: r.source });
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy('');
    }
  };

  if (err && !ev) return <div className="error">{err}</div>;
  if (!ev) return <p className="muted">Loading…</p>;
  const left = t ? Math.max(0, Math.round((t.expiresAt - now) / 1000)) : 0;

  return (
    <div className="grid2" style={{ alignItems: 'start' }}>
      <div className="card dark stack">
        <div className="label">Event</div>
        <h1>{ev.name}</h1>
        <p className="muted">
          {fmtDate(ev.date)} · {ev.venue}
        </p>
        <div className="row">
          <span className="big-number">{ev.priceCkb}</span>
          <span className="muted">CKB per seat, paid over Fiber</span>
        </div>
        <div className="row">
          <span className={`pill ${ev.available > 0 ? 'ok' : 'bad'}`}>{ev.available > 0 ? `${ev.available} of ${ev.seats} seats left` : 'sold out'}</span>
          <span className="pill">gates {ev.gates.join(', ')}</span>
        </div>
        <p className="muted small">
          Your ticket is the secret your payment reveals, signed to a key this phone makes and can't export. No account, no email. Organiser key{' '}
          {ev.organiserFingerprint}.
        </p>
      </div>

      <div className="card stack">
        {!t && (
          <>
            <h2>Buy a seat</h2>
            <p className="muted small">This phone makes a key, reserves the next seat for 10 minutes and gets a Fiber invoice for it.</p>
            <button className="btn accent block" disabled={!!busy || ev.available <= 0} onClick={reserve}>
              {busy || `Buy seat · ${ev.priceCkb} CKB`}
            </button>
          </>
        )}

        {t && t.status === 'reserved' && (
          <>
            <div className="row">
              <h2>Seat {t.seat}</h2>
              <span className="pill">gate {t.gate}</span>
              <span className="spacer" />
              <span className={`pill ${left > 60 ? 'info' : 'wait'}`}>
                held {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
              </span>
            </div>
            <p className="muted small">
              Invoice for {fmtCkb(t.amountCkb)} · payment hash <span className="mono">{short(t.paymentHash)}</span>
            </p>
            <div className="seg">
              <button className={method === 'browser' ? 'on' : ''} onClick={() => setMethod('browser')}>
                My browser node
              </button>
              <button className={method === 'external' ? 'on' : ''} onClick={() => setMethod('external')}>
                Any Fiber wallet
              </button>
              <button className={method === 'demo' ? 'on' : ''} onClick={() => setMethod('demo')}>
                Demo wallet
              </button>
            </div>

            {method === 'demo' && (
              <div className="stack">
                <p className="note">
                  <strong>Demo wallet.</strong> A Fiber node on the Doro server pays this testnet invoice for you, so you can try it in one click. The
                  payment is real (it routes through the public node bottle) but the money is ours, and the preimage reaches you through our API.
                </p>
                <button className="btn accent block" disabled={!!busy} onClick={payDemo}>
                  {busy || `Pay ${t.amountCkb} CKB with the demo wallet`}
                </button>
              </div>
            )}

            {method === 'browser' && (
              <div className="stack">
                <p className="note">
                  <strong>Your own node.</strong> A full Fiber node runs in this tab (WASM). It pays from its own channel, and the preimage comes straight
                  from it: our server never holds your money.
                </p>
                {wallet?.channelReady ? (
                  <>
                    <button className="btn accent block" disabled={!!busy} onClick={payBrowser}>
                      {busy || `Pay ${t.amountCkb} CKB from my browser node`}
                    </button>
                    <p className="muted xs">
                      Node {short(wallet.pubkey)} · {nodeState || 'idle'}
                      {wallet.localCkb != null ? ` · ${wallet.localCkb.toFixed(2)} CKB in its channel` : ''}
                    </p>
                  </>
                ) : (
                  <a className="btn ghost block" href={`/wallet?return=${encodeURIComponent(`/e/${ev.id}`)}`}>
                    Set up a node in this browser (about 2 minutes)
                  </a>
                )}
              </div>
            )}

            {method === 'external' && (
              <div className="stack">
                <p className="muted small">Pay this invoice from any Fiber node or wallet on testnet.</p>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <Qr text={t.invoice} size={190} ecc="L" />
                  <div className="stack" style={{ flex: 1, minWidth: 180, gap: 8 }}>
                    <textarea readOnly value={t.invoice} onFocus={(e) => e.currentTarget.select()} />
                    <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(t.invoice)}>
                      Copy invoice
                    </button>
                  </div>
                </div>
                <label className="field">
                  Paste the preimage your wallet shows (best: the proof comes from your side)
                  <input value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="0x…" className="mono" />
                </label>
                <button className="btn block" disabled={!pasted} onClick={usePasted}>
                  Unlock ticket with my preimage
                </button>
                <p className="muted xs">
                  Or just wait: when the organiser node sees the invoice Paid, this phone asks for the preimage with a signature from the seat key, and the
                  ticket is labelled "released by the organiser".
                </p>
                {busy && <p className="small">{busy}</p>}
              </div>
            )}
          </>
        )}

        {t && t.status === 'paid' && (
          <div className="stack">
            <span className="pill ok" style={{ alignSelf: 'flex-start' }}>
              <span className="dot" /> ticket on this phone
            </span>
            <h2>
              Seat {t.seat} · gate {t.gate}
            </h2>
            {t.latencyMs != null && (
              <p className="big-number">
                {(t.latencyMs / 1000).toFixed(2)}
                <span className="muted" style={{ fontSize: 'var(--t-lg)' }}>
                  {' '}
                  s from pay to ticket
                </span>
              </p>
            )}
            <p className="muted small">
              {t.route?.join(' → ')}
              {t.feeCkb != null && ` · route fee ${fmtCkb(t.feeCkb)}`}
            </p>
            <p className="muted xs">
              Proof: {t.proofSource}. Payment hash <span className="mono">{short(t.paymentHash)}</span>
            </p>
            <a className="btn accent block" href={`/t?h=${t.paymentHash}`}>
              Show my ticket
            </a>
            <button className="btn ghost block" onClick={() => setT(null)}>
              Buy another seat
            </button>
          </div>
        )}
        {err && <div className="error">{err}</div>}
      </div>
    </div>
  );
}
