import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { API, api, fmtCkb, fmtDate, fmtTime, short, type Health, type PublicEvent, type Sale } from '../lib/api.ts';
import { Qr } from '../lib/Qr.tsx';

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
    <div className="grid2" style={{ alignItems: 'start' }}>
      <form className="card stack" onSubmit={submit}>
        <h2>New event</h2>
        <label className="field">
          Name
          <input value={f.name} onChange={set('name')} maxLength={60} required />
        </label>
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
          Each seat gets three Fiber payment hashes up front (sha256 of secrets only the organiser node holds). The door manifest commits to them, so a door
          loaded before the sale still knows every ticket. Testnet prices are capped at 10 CKB: the public node gives each channel about 150 CKB of
          inbound room.
        </p>
        {err && <div className="error">{err}</div>}
        <button className="btn accent" disabled={busy}>
          {busy ? 'Creating…' : 'Create event'}
        </button>
      </form>
      <div className="card stack">
        <h2>Your events</h2>
        {mine.length === 0 && <p className="muted small">Events you create on this browser show up here (their door keys live only here).</p>}
        {mine.map((m) => (
          <a key={m.id} href={`/o/${m.id}`} className="row" style={{ textDecoration: 'none' }}>
            <strong>{m.name}</strong>
            <span className="spacer" />
            <span className="mono xs muted">{m.id}</span>
          </a>
        ))}
      </div>
    </div>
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

  if (err) return <div className="error">{err}</div>;
  if (!ev) return <p className="muted">Loading…</p>;
  const paid = sales.filter((s) => s.status === 'paid');
  const revenue = paid.reduce((a, s) => a + s.amountCkb, 0);
  const buyLink = `${location.origin}/e/${ev.id}`;
  const loadLink = mine
    ? `${location.origin}/door#load=${encodeURIComponent(API)}&e=${ev.id}&k=${ev.organiserPub}&t=${mine.doorToken}&g=${gate}`
    : null;
  const ch = health?.organiserNode.channels?.find((c) => c.peer === 'bottle');

  return (
    <div className="stack" style={{ gap: 'var(--s5)' }}>
      <div className="row">
        <div>
          <div className="label">Organiser</div>
          <h1>{ev.name}</h1>
          <p className="muted">
            {fmtDate(ev.date)} · {ev.venue} · {fmtCkb(ev.priceCkb)} · gates {ev.gates.join(', ')}
          </p>
        </div>
        <span className="spacer" />
        <span className={`pill ${live ? 'ok' : 'wait'}`}>
          <span className="dot" /> {live ? 'live' : 'connecting'}
        </span>
      </div>

      <div className="grid3">
        <div className="card tight">
          <div className="label">Sold</div>
          <div className="big-number">
            {ev.sold}
            <span className="muted" style={{ fontSize: 'var(--t-lg)' }}>
              {' '}
              / {ev.seats}
            </span>
          </div>
          <p className="muted small">{fmtCkb(revenue)} received over Fiber</p>
        </div>
        <div className="card tight">
          <div className="label">At the door</div>
          <div className="big-number">
            {door.admitted}
            <span className="muted" style={{ fontSize: 'var(--t-lg)' }}> admitted</span>
          </div>
          <p className="muted small">{door.refused} refused · from door syncs</p>
        </div>
        <div className="card tight">
          <div className="label">Organiser node</div>
          <p className="mono small" style={{ marginTop: 6 }}>
            {short(ev.organiserNode, 8)}
          </p>
          <p className="muted small">{ch ? `channel to bottle ${ch.state} · ${Math.round(ch.remoteCkb)} CKB inbound room` : 'checking channel…'}</p>
          <p className="muted xs">signing key {ev.organiserFingerprint}</p>
        </div>
      </div>

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="card stack">
          <h3>Sell</h3>
          <p className="muted small">Buyers open this link, pay over Fiber and get the ticket on their phone.</p>
          <div className="row" style={{ alignItems: 'flex-start' }}>
            <Qr text={buyLink} size={150} ecc="M" />
            <div className="stack" style={{ gap: 8, flex: 1, minWidth: 160 }}>
              <a className="mono small break" href={buyLink}>
                {buyLink}
              </a>
              <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(buyLink)}>
                Copy link
              </button>
            </div>
          </div>
        </div>
        <div className="card dark stack">
          <h3>Load scanner</h3>
          {loadLink ? (
            <>
              <p className="muted small">
                Scan this with the door phone (camera or the Door page). It downloads the signed manifest for gate {gate}; after that the phone can go
                offline.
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
              <div className="row" style={{ alignItems: 'flex-start' }}>
                <Qr text={loadLink} size={170} ecc="M" />
                <div className="stack" style={{ gap: 8, flex: 1, minWidth: 160 }}>
                  <a className="btn small ghost" href={loadLink} target="_blank" rel="noreferrer">
                    Open as door here
                  </a>
                  <button className="btn small ghost" onClick={() => navigator.clipboard.writeText(loadLink)}>
                    Copy load link
                  </button>
                  <p className="muted xs">The link carries this event's door key; share it only with door staff.</p>
                </div>
              </div>
            </>
          ) : (
            <p className="muted small">This event was created on another browser; its door key is stored there.</p>
          )}
        </div>
      </div>

      <div className="card stack">
        <div className="row">
          <h3>Live sales</h3>
          <span className="spacer" />
          <span className="muted small">Payments land on the organiser's Fiber node; this list updates as they do.</span>
        </div>
        <div className="scroll-x">
          <table className="table">
            <thead>
              <tr>
                <th>Seat</th>
                <th>Gate</th>
                <th>Status</th>
                <th>Payment hash</th>
                <th>Amount</th>
                <th>Route fee</th>
                <th>Pay → ticket</th>
                <th>Paid by</th>
                <th>Time</th>
              </tr>
            </thead>
            <tbody>
              {sales.length === 0 && (
                <tr>
                  <td colSpan={9} className="muted">
                    No sales yet.
                  </td>
                </tr>
              )}
              {sales.map((s) => (
                <tr key={s.paymentHash} className={fresh === s.paymentHash ? 'fresh' : ''}>
                  <td>{s.seat}</td>
                  <td>{s.gate}</td>
                  <td>
                    <span className={`pill ${s.status === 'paid' ? 'ok' : 'wait'}`}>{s.status === 'paid' ? 'paid' : 'reserved'}</span>
                  </td>
                  <td className="mono" title={s.paymentHash}>
                    {short(s.paymentHash)}
                  </td>
                  <td>{fmtCkb(s.amountCkb)}</td>
                  <td>{s.feeCkb != null ? fmtCkb(s.feeCkb) : <span className="muted">—</span>}</td>
                  <td>{s.latencyMs != null ? `${s.latencyMs} ms` : <span className="muted">—</span>}</td>
                  <td>{s.payerKind ? { demo: 'demo wallet', browser: 'browser node', external: 'own wallet', unknown: '—' }[s.payerKind] : '—'}</td>
                  <td>{fmtTime(s.paidAt ?? s.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted xs">
          Route fee and latency are payer-side numbers: reported by the demo wallet or signed by the buyer's own node. The organiser node only sees the amount
          arrive.
        </p>
      </div>

      <div className="card stack">
        <div className="row">
          <h3>Door log</h3>
          <span className="spacer" />
          <button className="btn small ghost" onClick={refreshDoor}>
            Refresh
          </button>
        </div>
        <p className="muted small">Door phones scan offline and upload this when they are back online.</p>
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
              {door.scans.length === 0 && (
                <tr>
                  <td colSpan={6} className="muted">
                    Nothing synced yet.
                  </td>
                </tr>
              )}
              {door.scans.map((s) => (
                <tr key={s.id}>
                  <td>{fmtTime(s.at)}</td>
                  <td>{s.gate}</td>
                  <td>
                    <span className={`pill ${s.code === 'admit' ? 'ok' : 'bad'}`}>{s.code.replace('_', ' ')}</span>
                  </td>
                  <td>{s.seat ?? '—'}</td>
                  <td className="mono">{s.payment_hash ? short(s.payment_hash) : '—'}</td>
                  <td className="mono xs">{s.device_id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
