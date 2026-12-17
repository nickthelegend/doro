import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { fromHex, paymentHashOf, receiptMessage, releaseMessage, toHex } from '@doro/core';
import { API, api, fmtCkb, short, type DemoPayResult, type PublicEvent, type Reservation } from '../lib/api.ts';
import { newBuyerKey, signWith } from '../lib/keys.ts';
import { listTickets, saveTicket, type StoredTicket } from '../lib/store.ts';
import { Qr } from '../lib/Qr.tsx';
import { walletSummary } from '../lib/walletState.ts';
import { DateChip, Icon, Loading, Mark, State, fmtClock, fmtDay } from '../lib/ui.tsx';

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

  if (err && !ev)
    return (
      <main className="page narrow">
        <div style={{ paddingTop: 'var(--s7)' }}>
          <State icon="calendar" title="Couldn't load this event" action={<a className="btn" href="/">See open events</a>}>
            {err}
          </State>
        </div>
      </main>
    );
  if (!ev)
    return (
      <main className="page narrow">
        <div className="evpage" aria-busy="true">
          <div className="skeleton side-desktop" style={{ aspectRatio: '1 / 1', borderRadius: 28 }} />
          <div className="stack">
            <Loading what="Loading the event…" />
            <div className="skeleton" style={{ height: 48, width: '70%' }} />
            <div className="skeleton" style={{ height: 48, width: '45%' }} />
            <div className="skeleton" style={{ height: 220, borderRadius: 20 }} />
          </div>
        </div>
      </main>
    );
  const left = t ? Math.max(0, Math.round((t.expiresAt - now) / 1000)) : 0;

  const host = (
    <>
      <div className="label">Hosted by</div>
      <div className="factrow">
        <div className="iconchip">
          <Icon name="key" />
        </div>
        <div>
          <strong>Organiser key {ev.organiserFingerprint}</strong>
          <span className="mono">node {short(ev.organiserNode, 6)}</span>
        </div>
      </div>
      <div className="label" style={{ marginTop: 'var(--s3)' }}>
        {ev.sold} {ev.sold === 1 ? 'seat' : 'seats'} sold
      </div>
      <p className="small muted">Every seat sold is a settled Fiber payment to the organiser's node. No accounts and no emails are collected.</p>
    </>
  );

  const methodRow = (m: Method, title: string, sub: string) => (
    <button type="button" role="radio" aria-checked={method === m} className={`method ${method === m ? 'on' : ''}`} onClick={() => setMethod(m)}>
      <span className="radio" />
      <span>
        <strong>{title}</strong>
        <span className="sub">{sub}</span>
      </span>
      {m === 'demo' && <span className="pill wait">labelled demo</span>}
      {m === 'browser' && wallet?.channelReady && <span className="pill ok">ready</span>}
    </button>
  );

  return (
    <main className="page narrow">
      <div className="evpage">
        <aside className="side-desktop">
          <Cover ev={ev} />
          <div className="side-block">{host}</div>
        </aside>

        <div className="stack" style={{ gap: 'var(--s5)' }}>
          <div className="side-mobile">
            <Cover ev={ev} />
          </div>
          <div className="stack" style={{ gap: 'var(--s4)' }}>
            <h1 className="ev-title">{ev.name}</h1>
            <div className="factrow">
              <DateChip iso={ev.date} />
              <div>
                <strong>{fmtDay(ev.date)}</strong>
                <span>{fmtClock(ev.date)}</span>
              </div>
            </div>
            <div className="factrow">
              <div className="iconchip">
                <Icon name="pin" />
              </div>
              <div>
                <strong>{ev.venue}</strong>
                <span>
                  {ev.gates.length > 1 ? `Gates ${ev.gates.join(' and ')}` : `Gate ${ev.gates[0]}`} · your ticket names your gate
                </span>
              </div>
            </div>
          </div>

          <section className="card reg" aria-label="Registration">
            <div className="card-head">
              <span>{t?.status === 'paid' ? 'Your ticket' : t ? 'Your seat' : 'Registration'}</span>
              <span className="spacer" />
              {!t && <span className={`pill ${ev.available > 0 ? 'ok' : 'bad'}`}>{ev.available > 0 ? `${ev.available} of ${ev.seats} left` : 'Sold out'}</span>}
              {t?.status === 'reserved' && (
                <span className={`pill ${left > 60 ? 'info' : 'wait'}`} aria-live="off">
                  held {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')}
                </span>
              )}
              {t?.status === 'paid' && (
                <span className="pill ok">
                  <span className="dot" /> ticket on this phone
                </span>
              )}
            </div>
            <div className="body">
              {!t && (
                <>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-end' }}>
                    <div className="price">
                      <span className="n">{ev.priceCkb}</span>
                      <span className="u">CKB per seat</span>
                    </div>
                    <span className="small muted">paid over Fiber Network</span>
                  </div>
                  <div className="cap" aria-hidden="true">
                    <div className="sold" style={{ width: `${(ev.sold / ev.seats) * 100}%` }} />
                    <div className="hold" style={{ width: `${(ev.reserved / ev.seats) * 100}%` }} />
                  </div>
                  <p className="muted small">This phone makes a key, reserves the next seat for 10 minutes and gets a Fiber invoice for it. No account, no email.</p>
                  <button className="btn accent big block" disabled={!!busy || ev.available <= 0} onClick={reserve}>
                    {busy || (ev.available > 0 ? `Buy seat · ${ev.priceCkb} CKB` : 'Sold out')}
                  </button>
                </>
              )}

              {t && t.status === 'reserved' && (
                <>
                  <div className="row" style={{ gap: 'var(--s4)' }}>
                    <div className="seatno" style={{ height: 56, minWidth: 56, fontSize: 26, borderRadius: 16 }}>
                      {t.seat}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <strong style={{ fontSize: 18 }}>
                        Seat {t.seat} · gate {t.gate}
                      </strong>
                      <p className="small muted">
                        Invoice for {fmtCkb(t.amountCkb)} ·{' '}
                        <span className="mono" style={{ whiteSpace: 'nowrap' }}>
                          {short(t.paymentHash)}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="stack" style={{ gap: 8 }}>
                    <div className="label">Pay with</div>
                    <div className="methods" role="radiogroup" aria-label="Pay with">
                      {methodRow('browser', 'My browser node', wallet?.channelReady ? 'Your own Fiber node in this tab pays' : 'A Fiber node in this tab · about 2 min to set up')}
                      {methodRow('external', 'Any Fiber wallet', 'Pay the invoice from any node or wallet')}
                      {methodRow('demo', 'Demo wallet', 'Our second Fiber node pays, one tap')}
                    </div>
                  </div>

                  {method === 'demo' && (
                    <div className="stack">
                      <p className="note">
                        <strong>Demo wallet.</strong> A Fiber node on the Doro server pays this testnet invoice for you, so you can try it in one click. The
                        payment is real (it routes through the public node bottle) but the money is ours, and the preimage reaches you through our API.
                      </p>
                      <button className="btn accent big block" disabled={!!busy} onClick={payDemo}>
                        {busy || `Pay ${t.amountCkb} CKB with the demo wallet`}
                      </button>
                    </div>
                  )}

                  {method === 'browser' && (
                    <div className="stack">
                      <p className="note">
                        <strong>Your own node.</strong> A full Fiber node runs in this tab (WASM). It pays from its own channel, and the preimage comes
                        straight from it: our server never holds your money.
                      </p>
                      {wallet?.channelReady ? (
                        <>
                          <button className="btn accent big block" disabled={!!busy} onClick={payBrowser}>
                            {busy || `Pay ${t.amountCkb} CKB from my browser node`}
                          </button>
                          <p className="muted xs">
                            Node <span className="mono">{short(wallet.pubkey)}</span> · {nodeState || 'idle'}
                            {wallet.localCkb != null ? ` · ${wallet.localCkb.toFixed(2)} CKB in its channel` : ''}
                          </p>
                        </>
                      ) : (
                        <a className="btn ghost big block" href={`/wallet?return=${encodeURIComponent(`/e/${ev.id}`)}`}>
                          Set up a node in this browser (about 2 minutes)
                        </a>
                      )}
                    </div>
                  )}

                  {method === 'external' && (
                    <div className="stack">
                      <p className="muted small">Pay this invoice from any Fiber node or wallet on testnet.</p>
                      <div className="row" style={{ alignItems: 'flex-start' }}>
                        <Qr text={t.invoice} size={200} ecc="L" />
                        <div className="stack" style={{ flex: 1, minWidth: 180, gap: 8 }}>
                          <textarea readOnly value={t.invoice} onFocus={(e) => e.currentTarget.select()} aria-label="Fiber invoice" />
                          <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(t.invoice)}>
                            <Icon name="copy" /> Copy invoice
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
                        Or just wait: when the organiser node sees the invoice Paid, this phone asks for the preimage with a signature from the seat key, and
                        the ticket is labelled "released by the organiser".
                      </p>
                      {busy && <Loading what={busy} />}
                    </div>
                  )}
                </>
              )}

              {t && t.status === 'paid' && (
                <div className="done-banner">
                  <h2>
                    Seat {t.seat} · gate {t.gate}
                  </h2>
                  {t.latencyMs != null && (
                    <p className="big-number">
                      {(t.latencyMs / 1000).toFixed(2)}
                      <span className="unit" style={{ fontSize: 'var(--t-lg)', letterSpacing: 0 }}>
                        {' '}
                        s from pay to ticket
                      </span>
                    </p>
                  )}
                  {t.route && (
                    <div className="routeline" aria-label="Payment route">
                      {t.route.map((h, i) => (
                        <span key={i} className="row" style={{ gap: 6 }}>
                          {i > 0 && <span className="arr">→</span>}
                          <span className="hop">{h}</span>
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="muted small">
                    {t.feeCkb != null ? `Route fee ${fmtCkb(t.feeCkb)} · ` : ''}Proof: {t.proofSource}
                  </p>
                  <p className="muted xs">
                    Payment hash <span className="mono">{short(t.paymentHash, 10)}</span>
                  </p>
                  <a className="btn accent big block" href={`/t?h=${t.paymentHash}`}>
                    <Icon name="ticket" /> Show my ticket
                  </a>
                  <button className="btn ghost block" onClick={() => setT(null)}>
                    Buy another seat
                  </button>
                </div>
              )}
              {err && <div className="error">{err}</div>}
            </div>
          </section>

          <section className="stack" aria-labelledby="about" style={{ gap: 'var(--s3)' }}>
            <div className="label" id="about" style={{ paddingBottom: 8, borderBottom: '1px solid var(--line)' }}>
              How this ticket works
            </div>
            <ol className="steps-mini">
              <li>This phone makes a key it can't export, then reserves your seat for 10 minutes.</li>
              <li>You pay the Fiber invoice. The secret the payment reveals (its preimage) is your ticket, signed to your key by the organiser.</li>
              <li>At the door, open My tickets. The code re-signs every 10 s, so a screenshot or a forwarded QR stops working. The door checks it offline.</li>
            </ol>
          </section>

          <div className="side-mobile side-block">{host}</div>
        </div>
      </div>
    </main>
  );
}

function Cover({ ev }: { ev: PublicEvent }) {
  const d = new Date(ev.date);
  return (
    <div className="cover" aria-hidden="true">
      <span className="poster-band" />
      <span style={{ width: 30, height: 30, display: 'inline-block', position: 'relative' }}>
        <Mark core="var(--on-night)" />
      </span>
      <div style={{ position: 'relative' }}>
        <div className="name">{ev.name}</div>
        <div className="meta" style={{ marginTop: 10 }}>
          {d.toLocaleDateString([], { day: '2-digit', month: 'short' }).toUpperCase()} · {fmtClock(ev.date)} · {ev.seats} SEATS · {ev.priceCkb} CKB
        </div>
      </div>
    </div>
  );
}
