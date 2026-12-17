import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { API, api, fmtCkb, fmtDate, fmtTime, short, type Health, type PublicEvent, type Sale } from '../lib/api.ts';
import { Qr } from '../lib/Qr.tsx';
import { Icon, Loading, State } from '../lib/ui.tsx';

interface MyEvent {
  id: string;
  name: string;
  adminToken: string;
  doorToken: string;
}
const KEY = 'doro.organiser.events';
const loadMine = (): MyEvent[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
};
const saveMine = (l: MyEvent[]) => localStorage.setItem(KEY, JSON.stringify(l));

export function Organiser() {
  const { id } = useParams();
  return id ? <EventDashboard id={id} /> : <CreateEvent />;
}

function tomorrowAt19() {
  const d = new Date(Date.now() + 86_400_000);
  d.setHours(19, 0, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T19:00`;
}

function CreateEvent() {
  const nav = useNavigate();
  const [mine, setMine] = useState(loadMine);
  const [f, setF] = useState({ name: 'Builders Night', date: tomorrowAt19(), venue: 'The Roof, Lisbon', seats: 10, priceCkb: 5, gates: 'A' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ event: PublicEvent; adminToken: string; doorToken: string }>('/api/events', {
        body: { ...f, date: new Date(f.date).toISOString(), gates: f.gates === 'AB' ? ['A', 'B'] : ['A'] },
      });
      const l = [{ id: r.event.id, name: r.event.name, adminToken: r.adminToken, doorToken: r.doorToken }, ...mine];
      saveMine(l);
      setMine(l);
      nav(`/o/${r.event.id}`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF({ ...f, [k]: e.target.type === 'number' ? Number(e.target.value) : e.target.value });
  return (
    <main className="page">
      <div className="create">
        <form className="card stack" onSubmit={submit} style={{ gap: 'var(--s5)', padding: 'var(--s6)' }}>
          <div className="row">
            <span className="pill pink">New event</span>
            <span className="muted small">Seats are sold as Fiber invoices on CKB testnet</span>
          </div>
          <input className="bigname" value={f.name} onChange={set('name')} maxLength={60} required aria-label="Event name" placeholder="Event name" />
          <div className="grid2">
            <label className="field">
              Date and time
              <input type="datetime-local" value={f.date} onChange={set('date')} required />
            </label>
            <label className="field">
              Venue
              <input value={f.venue} onChange={set('venue')} maxLength={60} required />
            </label>
          </div>
          <div className="grid3">
            <label className="field">
              Seats
              <input type="number" min={1} max={200} value={f.seats} onChange={set('seats')} />
            </label>
            <label className="field">
              Price (CKB)
              <input type="number" min={1} max={10} value={f.priceCkb} onChange={set('priceCkb')} />
            </label>
            <label className="field">
              Gates
              <select value={f.gates} onChange={set('gates')}>
                <option value="A">One gate (A)</option>
                <option value="AB">Two gates (A, B)</option>
              </select>
            </label>
          </div>
          <p className="note">
            Each seat gets three Fiber payment hashes up front (sha256 of secrets the organiser keeps; in this demo the Doro server stores them). The door manifest commits to them, so a
            door loaded before the sale still knows every ticket. Testnet prices are capped at 10 CKB: the public node gives each channel about 150 CKB of
            inbound room.
          </p>
          {err && <div className="error">{err}</div>}
          <button className="btn accent big" disabled={busy}>
            {busy ? 'Creating…' : 'Create event'}
          </button>
        </form>
        <aside className="card stack">
          <h3>Your events</h3>
          {mine.length === 0 ? (
            <State icon="calendar" title="Nothing hosted yet">
              Events you create on this browser show up here. Their door keys live only here.
            </State>
          ) : (
            <div className="myevents">
              {mine.map((m) => (
                <a key={m.id} href={`/o/${m.id}`}>
                  <span className="iconchip" style={{ width: 40, height: 40 }}>
                    <Icon name="ticket" />
                  </span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <strong style={{ display: 'block' }}>{m.name}</strong>
                    <span className="mono xs muted">{m.id}</span>
                  </span>
                  <span className="muted" style={{ width: 18, height: 18, display: 'inline-flex' }}>
                    <Icon name="arrow" />
                  </span>
                </a>
              ))}
            </div>
          )}
          <p className="xs muted">Door keys are stored in this browser only. Anyone holding a load link can upload scans for that event, nothing else.</p>
        </aside>
      </div>
    </main>
  );
}


interface DoorScan {
  id: number;
  device_id: string;
  gate: string;
  payment_hash: string | null;
  seat: number | null;
  code: string;
  at: number;
  synced_at: number;
}

function EventDashboard({ id }: { id: string }) {
  const mine = useMemo(() => loadMine().find((m) => m.id === id), [id]);
  const [ev, setEv] = useState<PublicEvent | null>(null);
  const [sales, setSales] = useState<Sale[]>([]);
  const [fresh, setFresh] = useState<string | null>(null);
  const [door, setDoor] = useState<{ admitted: number; refused: number; scans: DoorScan[] }>({ admitted: 0, refused: 0, scans: [] });
  const [health, setHealth] = useState<Health | null>(null);
  const [live, setLive] = useState(false);
  const [err, setErr] = useState('');
  const [gate, setGate] = useState('A');
  const [tab, setTab] = useState<'guests' | 'door'>('guests');
  const esRef = useRef<EventSource | null>(null);

  const refreshDoor = () => api<typeof door>(`/api/events/${id}/door-log`).then(setDoor).catch(() => undefined);
  const refreshEvent = () => api<PublicEvent>(`/api/events/${id}`).then(setEv).catch(() => undefined);

  useEffect(() => {
    api<{ event: PublicEvent; sales: Sale[] }>(`/api/events/${id}/sales`)
      .then((r) => {
        setEv(r.event);
        setSales(r.sales);
        setGate(r.event.gates[0] ?? 'A');
      })
      .catch((e) => setErr(e.message));
    refreshDoor();
    api<Health>('/api/health').then(setHealth).catch(() => undefined);
    const es = new EventSource(`${API}/api/events/${id}/live`);
    esRef.current = es;
    es.addEventListener('open', () => setLive(true));
    es.addEventListener('error', () => setLive(false));
    const upsert = (s: Sale) =>
      setSales((l) => {
        const rest = l.filter((x) => x.paymentHash !== s.paymentHash && !(x.seat === s.seat && x.status !== 'paid' && s.status === 'paid'));
        return [...rest, s].sort((a, b) => a.seat - b.seat);
      });
    es.addEventListener('sale', (m) => {
      const s = JSON.parse((m as MessageEvent).data) as Sale;
      upsert(s);
      setFresh(s.paymentHash);
      refreshEvent();
    });
    es.addEventListener('reserve', (m) => {
      upsert(JSON.parse((m as MessageEvent).data));
      refreshEvent();
    });
    es.addEventListener('expire', (m) => {
      const x = JSON.parse((m as MessageEvent).data) as { paymentHash: string };
      setSales((l) => l.filter((s) => s.paymentHash !== x.paymentHash));
      refreshEvent();
    });
    es.addEventListener('door', () => refreshDoor());
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (err)
    return (
      <main className="page narrow" style={{ paddingTop: 'var(--s7)' }}>
        <State icon="calendar" title="Couldn't open this dashboard" action={<a className="btn" href="/o">Back to your events</a>}>
          {err}
        </State>
      </main>
    );
  if (!ev)
    return (
      <main className="page">
        <Loading what="Loading sales and door log…" />
      </main>
    );
  const paid = sales.filter((s) => s.status === 'paid');
  const revenue = paid.reduce((a, s) => a + s.amountCkb, 0);
  const buyLink = `${location.origin}/e/${ev.id}`;
  const loadLink = mine
    ? `${location.origin}/door#load=${encodeURIComponent(API)}&e=${ev.id}&k=${ev.organiserPub}&t=${mine.doorToken}&g=${gate}`
    : null;
  const ch = health?.organiserNode.channels?.find((c) => c.peer === 'bottle');

  return (
    <main>
      <div className="org-hero">
        <div className="wrap inner" style={{ paddingBottom: 'var(--s8)' }}>
          <div style={{ flex: 1, minWidth: 260 }}>
            <nav className="crumb" aria-label="Breadcrumb">
              <a href="/o">Organiser</a>
              <span aria-hidden="true">/</span>
              <span>{ev.id}</span>
            </nav>
            <h1>{ev.name}</h1>
            <p className="muted" style={{ marginTop: 8 }}>
              {fmtDate(ev.date)} · {ev.venue} · {fmtCkb(ev.priceCkb)} · gates {ev.gates.join(', ')}
            </p>
          </div>
          <div className="row">
            <span className={`pill ${live ? 'ok' : 'wait'}`} role="status">
              <span className="dot" /> {live ? 'live sales feed' : 'connecting'}
            </span>
            <a className="btn ghost" href={`/e/${ev.id}`}>
              Event page <Icon name="arrow" />
            </a>
          </div>
        </div>
      </div>

      <div className="wrap" style={{ paddingBottom: 'var(--s9)' }}>
        <div className="kpis">
          <div className="kpi">
            <div className="label">Sold</div>
            <div className="big-number">
              {ev.sold}
              <span className="unit" style={{ fontSize: 'var(--t-xl)' }}>
                {' '}
                / {ev.seats}
              </span>
            </div>
            <div className="cap" aria-hidden="true">
              <div className="sold" style={{ width: `${(ev.sold / ev.seats) * 100}%` }} />
              <div className="hold" style={{ width: `${(ev.reserved / ev.seats) * 100}%` }} />
            </div>
            <p className="s">
              {fmtCkb(revenue)} received over Fiber{ev.reserved ? ` · ${ev.reserved} held` : ''}
            </p>
          </div>
          <div className="kpi">
            <div className="label">At the door</div>
            <div className="big-number">
              {door.admitted}
              <span className="unit" style={{ fontSize: 'var(--t-xl)' }}>
                {' '}
                admitted
              </span>
            </div>
            <p className="s">{door.refused} refused · from door syncs</p>
          </div>
          <div className="kpi">
            <div className="label">Inbound room</div>
            <div className="big-number">
              {ch ? Math.round(ch.remoteCkb) : '…'}
              <span className="unit" style={{ fontSize: 'var(--t-xl)' }}>
                {' '}
                CKB
              </span>
            </div>
            <p className="s">{ch ? `channel to bottle · ${ch.state}` : 'checking channel…'}</p>
          </div>
          <div className="kpi">
            <div className="label">Organiser node</div>
            <p className="mono" style={{ fontSize: 15, marginTop: 6 }}>
              {short(ev.organiserNode, 6)}
            </p>
            <p className="s">signing key {ev.organiserFingerprint}</p>
          </div>
        </div>

        <div className="org-grid">
          <section className="card">
            <div className="tabs" role="tablist" aria-label="Dashboard">
              <button role="tab" aria-selected={tab === 'guests'} className={tab === 'guests' ? 'on' : ''} onClick={() => setTab('guests')}>
                Guests<span className="count">{sales.length}</span>
              </button>
              <button role="tab" aria-selected={tab === 'door'} className={tab === 'door' ? 'on' : ''} onClick={() => setTab('door')}>
                Check-ins<span className="count">{door.scans.length}</span>
              </button>
              <span className="spacer" />
              {tab === 'door' && (
                <button className="btn small ghost" onClick={refreshDoor} style={{ alignSelf: 'center' }}>
                  <Icon name="sync" /> Refresh
                </button>
              )}
            </div>

            {tab === 'guests' && (
              <>
                <p className="muted small" style={{ marginBottom: 'var(--s3)' }}>
                  Payments land on the organiser's Fiber node; this list updates as they do.
                </p>
                {sales.length === 0 ? (
                  <State icon="ticket" title="No sales yet">
                    Share the event link. Each seat shows up here the moment its invoice is reserved, and turns paid when the Fiber payment settles.
                  </State>
                ) : (
                  <div className="scroll-x">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Seat</th>
                          <th>Gate</th>
                          <th>Status</th>
                          <th>Payment hash</th>
                          <th className="num">Amount</th>
                          <th className="num">Route fee</th>
                          <th className="num">Pay → ticket</th>
                          <th>Paid by</th>
                          <th>Time</th>
                        </tr>
                      </thead>
                      <tbody>
                        {sales.map((s) => (
                          <tr key={s.paymentHash} className={fresh === s.paymentHash ? 'fresh' : ''}>
                            <td>
                              <span className="seatno">{s.seat}</span>
                            </td>
                            <td>{s.gate}</td>
                            <td>
                              <span className={`pill ${s.status === 'paid' ? 'ok' : 'wait'}`}>{s.status === 'paid' ? 'paid' : 'reserved'}</span>
                            </td>
                            <td className="mono" title={s.paymentHash}>
                              {short(s.paymentHash)}
                            </td>
                            <td className="num">{fmtCkb(s.amountCkb)}</td>
                            <td className="num">{s.feeCkb != null ? fmtCkb(s.feeCkb) : <span className="muted">—</span>}</td>
                            <td className="num">{s.latencyMs != null ? `${s.latencyMs} ms` : <span className="muted">—</span>}</td>
                            <td>{s.payerKind ? { demo: 'demo wallet', browser: 'browser node', external: 'own wallet', unknown: '—' }[s.payerKind] : '—'}</td>
                            <td className="mono xs">{fmtTime(s.paidAt ?? s.createdAt)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <p className="muted xs" style={{ marginTop: 'var(--s3)' }}>
                  Route fee and latency are payer-side numbers: reported by the demo wallet or signed by the buyer's own node. The organiser node only sees the
                  amount arrive.
                </p>
              </>
            )}

            {tab === 'door' && (
              <>
                <p className="muted small" style={{ marginBottom: 'var(--s3)' }}>
                  Door phones scan offline and upload this when they are back online.
                </p>
                {door.scans.length === 0 ? (
                  <State icon="door" title="Nothing synced yet">
                    Load a door phone with the scanner code, scan guests offline, then tap Sync on the door when it's back online.
                  </State>
                ) : (
                  <div className="scroll-x">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Time</th>
                          <th>Gate</th>
                          <th>Result</th>
                          <th>Seat</th>
                          <th>Payment hash</th>
                          <th>Device</th>
                        </tr>
                      </thead>
                      <tbody>
                        {door.scans.map((s) => (
                          <tr key={s.id}>
                            <td className="mono xs">{fmtTime(s.at)}</td>
                            <td>{s.gate}</td>
                            <td>
                              <span className={`pill ${s.code === 'admit' ? 'ok' : 'bad'}`}>{s.code.replace('_', ' ')}</span>
                            </td>
                            <td>{s.seat != null ? <span className="seatno">{s.seat}</span> : '—'}</td>
                            <td className="mono">{s.payment_hash ? short(s.payment_hash) : '—'}</td>
                            <td className="mono xs">{s.device_id}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </section>

          <aside className="org-rail">
            <section className="card stack">
              <div className="row">
                <h3>Share</h3>
                <span className="spacer" />
                <span className="pill">buyer link</span>
              </div>
              <p className="muted small">Buyers open this link, pay over Fiber and get the ticket on their phone.</p>
              <div className="row" style={{ alignItems: 'center' }}>
                <Qr text={buyLink} size={132} ecc="M" />
                <div className="stack" style={{ gap: 8, flex: 1, minWidth: 140 }}>
                  <a className="mono small break" href={buyLink}>
                    {buyLink.replace(/^https?:\/\//, '')}
                  </a>
                  <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(buyLink)}>
                    <Icon name="copy" /> Copy link
                  </button>
                </div>
              </div>
            </section>
            <section className="card dark stack">
              <div className="row">
                <h3>Load scanner</h3>
                <span className="spacer" />
                <span className="pill">door key</span>
              </div>
              {loadLink ? (
                <>
                  <p className="muted small">
                    Scan this with the door phone. It downloads the signed manifest for gate {gate}; after that the phone can go offline.
                  </p>
                  {ev.gates.length > 1 && (
                    <div className="seg">
                      {ev.gates.map((g) => (
                        <button key={g} className={g === gate ? 'on' : ''} onClick={() => setGate(g)}>
                          Gate {g}
                        </button>
                      ))}
                    </div>
                  )}
                  <div style={{ display: 'grid', placeItems: 'center' }}>
                    <Qr text={loadLink} size={240} ecc="M" />
                  </div>
                  <div className="grid2" style={{ gap: 8 }}>
                    <a className="btn small ghost" href={loadLink} target="_blank" rel="noreferrer">
                      Open as door here
                    </a>
                    <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(loadLink)}>
                      Copy load link
                    </button>
                  </div>
                  <p className="muted xs">The link carries this event's door key; share it only with door staff.</p>
                </>
              ) : (
                <p className="muted small">This event was created on another browser; its door key is stored there.</p>
              )}
            </section>
          </aside>
        </div>
      </div>
    </main>
  );
}
