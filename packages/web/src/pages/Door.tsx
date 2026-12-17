import { useCallback, useEffect, useRef, useState } from 'react';
import QrScanner from 'qr-scanner';
import { keyFingerprint, verifyAtDoor, verifyManifest, type DoorDecision, type SignedManifest, type UsedEntry } from '@doro/core';
import { api, fmtDate, fmtTime, short } from '../lib/api.ts';
import { clearDoor, getDoor, getScans, getUsed, setDoor, setScans, setUsed, type DoorState, type ScanLog } from '../lib/store.ts';

interface LoadParams {
  base: string;
  e: string;
  k: string;
  t: string;
  g: string;
}

function parseLoad(text: string): LoadParams | null {
  const i = text.indexOf('#load=');
  const h = i >= 0 ? text.slice(i + 1) : text.startsWith('load=') ? text : '';
  if (!h) return null;
  const p = new URLSearchParams(h);
  const base = p.get('load');
  const e = p.get('e');
  const k = p.get('k');
  const t = p.get('t');
  const g = p.get('g');
  return base && e && k && t && g ? { base, e, k, t, g } : null;
}

function beep(ok: boolean) {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g);
    g.connect(ctx.destination);
    o.frequency.value = ok ? 880 : 220;
    g.gain.value = 0.08;
    o.start();
    o.stop(ctx.currentTime + (ok ? 0.12 : 0.35));
  } catch {
    /* no audio */
  }
  navigator.vibrate?.(ok ? 80 : [120, 60, 120, 60, 120]);
}

export function Door() {
  const [door, setDoorState] = useState<DoorState | null | undefined>(undefined);
  const [used, setUsedState] = useState<UsedEntry[]>([]);
  const [scans, setScansState] = useState<ScanLog[]>([]);
  const [verdict, setVerdict] = useState<DoorDecision | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [manual, setManual] = useState('');
  const [syncing, setSyncing] = useState(false);
  const usedRef = useRef<UsedEntry[]>([]);
  const doorRef = useRef<DoorState | null>(null);
  const last = useRef<{ text: string; at: number }>({ text: '', at: 0 });
  const verdictTimer = useRef<number>(0);

  useEffect(() => {
    (async () => {
      const [d, u, s] = await Promise.all([getDoor(), getUsed(), getScans()]);
      setDoorState(d ?? null);
      doorRef.current = d ?? null;
      setUsedState(u);
      usedRef.current = u;
      setScansState(s);
      const p = parseLoad(location.hash);
      if (p) {
        history.replaceState(null, '', '/door');
        await load(p);
      }
    })();
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => {
      removeEventListener('online', on);
      removeEventListener('offline', off);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = async (p: LoadParams) => {
    setErr('');
    setMsg('Downloading the signed manifest…');
    try {
      const m = await api<SignedManifest>(`/api/events/${encodeURIComponent(p.e)}/manifest`, { base: p.base });
      const v = verifyManifest(m, p.k);
      if (!v.ok) throw new Error(v.reason);
      if (m.event.id !== p.e) throw new Error('manifest is for a different event');
      if (!m.event.gates.includes(p.g)) throw new Error(`gate ${p.g} is not one of this event's gates`);
      const prev = await getDoor();
      if (prev && prev.manifest.event.id !== m.event.id) {
        const pending = (await getScans()).filter((s) => !s.synced).length;
        if (pending && !confirm(`${pending} scans from ${prev.manifest.event.name} are not synced yet. Replace them?`)) return setMsg('');
        await clearDoor();
        setUsedState([]);
        usedRef.current = [];
        setScansState([]);
      }
      const d: DoorState = {
        manifest: m,
        gate: p.g,
        doorToken: p.t,
        apiBase: p.base,
        loadedAt: Date.now(),
        deviceId: prev?.deviceId ?? `door-${Math.random().toString(36).slice(2, 8)}`,
      };
      await setDoor(d);
      setDoorState(d);
      doorRef.current = d;
      setMsg(`Manifest loaded and verified. You can turn on airplane mode now.`);
    } catch (e) {
      setMsg('');
      setErr(`Could not load the manifest: ${(e as Error).message}`);
    }
  };

  const decide = useCallback(async (text: string) => {
    const t = Date.now();
    if (text === last.current.text && t - last.current.at < 4000) return;
    last.current = { text, at: t };
    const d = doorRef.current;
    if (!d) {
      const p = parseLoad(text);
      if (p) await load(p);
      return;
    }
    const p = parseLoad(text);
    if (p) {
      await load(p);
      return;
    }
    const v = verifyAtDoor({ manifest: d.manifest, gate: d.gate, qr: text, now: Date.now(), used: usedRef.current });
    if (v.admit) {
      const u = [...usedRef.current, { paymentHash: v.paymentHash!, seat: v.seat!, gate: d.gate, at: Date.now() }];
      usedRef.current = u;
      setUsedState(u);
      await setUsed(u);
    }
    const entry: ScanLog = { at: Date.now(), code: v.code, title: v.title, reason: v.reason, seat: v.seat, paymentHash: v.paymentHash, synced: false };
    const s = [entry, ...(await getScans())];
    await setScans(s);
    setScansState(s);
    beep(v.admit);
    setVerdict(v);
    clearTimeout(verdictTimer.current);
    verdictTimer.current = window.setTimeout(() => setVerdict(null), v.admit ? 2200 : 3500);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sync = async () => {
    const d = doorRef.current;
    if (!d) return;
    setSyncing(true);
    setErr('');
    try {
      const all = await getScans();
      const pending = all.filter((s) => !s.synced);
      const r = await api<{ stored: number; admitted: number; refused: number }>(`/api/events/${d.manifest.event.id}/door-sync`, {
        base: d.apiBase,
        body: { doorToken: d.doorToken, deviceId: d.deviceId, gate: d.gate, scans: pending.map((s) => ({ paymentHash: s.paymentHash, seat: s.seat, code: s.code, at: s.at })) },
      });
      const marked = all.map((s) => ({ ...s, synced: true }));
      await setScans(marked);
      setScansState(marked);
      setMsg(`Synced ${pending.length} scans. The organiser now sees ${r.admitted} admitted, ${r.refused} refused across all doors.`);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  const unload = async () => {
    const pending = scans.filter((s) => !s.synced).length;
    if (!confirm(pending ? `${pending} scans are not synced. Unload anyway?` : 'Unload this manifest?')) return;
    await clearDoor();
    setDoorState(null);
    doorRef.current = null;
    setUsedState([]);
    usedRef.current = [];
    setScansState([]);
    setMsg('');
  };

  const scanPhoto = async (f: File | undefined) => {
    if (!f) return;
    try {
      const r = await QrScanner.scanImage(f, { returnDetailedScanResult: true });
      last.current = { text: '', at: 0 };
      await decide(r.data);
    } catch {
      setErr('No QR code found in that photo.');
    }
  };

  if (door === undefined) return <p className="muted">Loading…</p>;
  const admitted = scans.filter((s) => s.code === 'admit').length;
  const refused = scans.length - admitted;
  const pending = scans.filter((s) => !s.synced).length;

  return (
    <div className="stack">
      {verdict && (
        <div className={`verdict ${verdict.admit ? 'admit' : 'refuse'}`} onClick={() => setVerdict(null)} role="alert">
          <div className="word">{verdict.admit ? 'ADMIT' : 'REFUSED'}</div>
          <div className="title">{verdict.admit ? `Seat ${verdict.seat} · gate ${verdict.gate}` : verdict.title}</div>
          <div className="reason">{verdict.reason}</div>
        </div>
      )}

      <div className="row">
        <div>
          <div className="label">Door</div>
          <h1>{door ? door.manifest.event.name : 'Load a manifest'}</h1>
          {door && (
            <p className="muted small">
              {fmtDate(door.manifest.event.date)} · {door.manifest.event.venue} · gate <strong style={{ color: 'var(--paper)' }}>{door.gate}</strong> ·
              organiser key {keyFingerprint(door.manifest.organiserPub)}
            </p>
          )}
        </div>
        <span className="spacer" />
        <span className={`pill ${online ? 'ok' : 'wait'}`}>
          <span className="dot" /> {online ? 'online' : 'offline · still checking'}
        </span>
      </div>

      {msg && <div className="note" style={{ background: 'var(--ink-2)', color: 'var(--paper)' }}>{msg}</div>}
      {err && <div className="error">{err}</div>}

      <div className="grid2" style={{ alignItems: 'start' }}>
        <div className="stack">
          <Scanner onResult={decide} paused={!!verdict} />
          <p className="muted small" style={{ textAlign: 'center' }}>
            {door ? 'Point at a guest’s ticket. Everything is checked on this phone.' : 'Scan the “Load scanner” code on the organiser screen.'}
          </p>
        </div>
        <div className="stack">
          {door && (
            <div className="card dark tight stack">
              <div className="counter">
                <div>
                  <div className="label">Admitted</div>
                  <div className="n online">{admitted}</div>
                </div>
                <div>
                  <div className="label">Refused</div>
                  <div className="n" style={{ color: 'var(--refuse)' }}>
                    {refused}
                  </div>
                </div>
              </div>
              <div className="row">
                <button className="btn ghost small" disabled={!pending || syncing || !online} onClick={sync}>
                  {syncing ? 'Syncing…' : `Sync ${pending} pending`}
                </button>
                <span className="muted xs">{online ? 'Uploads the used list to the organiser.' : 'Sync when back online.'}</span>
              </div>
            </div>
          )}
          <details className="card dark tight">
            <summary className="small">No camera? Paste a code or scan a photo</summary>
            <div className="stack" style={{ marginTop: 12 }}>
              <textarea value={manual} onChange={(e) => setManual(e.target.value)} placeholder="DORO1:… or a load link" />
              <div className="row">
                <button
                  className="btn small"
                  disabled={!manual.trim()}
                  onClick={() => {
                    last.current = { text: '', at: 0 };
                    void decide(manual.trim());
                  }}
                >
                  Check
                </button>
                <label className="btn small ghost">
                  Scan a photo
                  <input type="file" accept="image/*" hidden onChange={(e) => scanPhoto(e.target.files?.[0])} />
                </label>
              </div>
            </div>
          </details>
          {door && (
            <div className="card dark tight stack">
              <div className="label">This door’s scans</div>
              {scans.length === 0 && <p className="muted small">None yet.</p>}
              {scans.slice(0, 12).map((s) => (
                <div key={s.at} className="row small">
                  <span className={`pill ${s.code === 'admit' ? 'ok' : 'bad'}`}>{s.code === 'admit' ? 'admit' : s.title}</span>
                  <span className="muted">{s.seat ? `seat ${s.seat}` : ''}</span>
                  <span className="spacer" />
                  <span className="mono xs muted">{s.paymentHash ? short(s.paymentHash, 4) : ''}</span>
                  <span className="xs muted">{fmtTime(s.at)}</span>
                  {!s.synced && <span className="xs" style={{ color: 'var(--warn)' }}>●</span>}
                </div>
              ))}
            </div>
          )}
          {door && (
            <div className="note small" style={{ background: 'var(--ink-2)', color: 'var(--muted-dark)' }}>
              Manifest: {door.manifest.seats.length} seats, {door.manifest.seats.reduce((a, s) => a + s.hashes.length, 0)} committed payment hashes, signed by
              the organiser. Honest limit: two doors that are both offline can't see each other's scans, so each seat is assigned to one gate.
              <div className="row" style={{ marginTop: 8 }}>
                <button className="btn ghost small" onClick={unload}>
                  Unload manifest
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Scanner({ onResult, paused }: { onResult: (t: string) => void; paused: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const scanner = useRef<QrScanner | null>(null);
  const [state, setState] = useState<'idle' | 'on' | 'error'>('idle');
  const [why, setWhy] = useState('');
  const cb = useRef(onResult);
  cb.current = onResult;

  const start = async () => {
    if (!video.current) return;
    try {
      scanner.current ??= new QrScanner(video.current, (r) => cb.current(r.data), {
        returnDetailedScanResult: true,
        preferredCamera: 'environment',
        highlightScanRegion: false,
        maxScansPerSecond: 10,
      });
      await scanner.current.start();
      setState('on');
    } catch (e) {
      setState('error');
      setWhy(String((e as Error)?.message ?? e));
    }
  };
  useEffect(() => {
    void start();
    return () => {
      scanner.current?.destroy();
      scanner.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (state !== 'on') return;
    if (paused) scanner.current?.pause();
    else void scanner.current?.start();
  }, [paused, state]);

  return (
    <div className="viewfinder">
      <video ref={video} muted playsInline />
      {state !== 'on' && (
        <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 24, textAlign: 'center' }}>
          <div className="stack" style={{ alignItems: 'center' }}>
            <p className="muted small">{state === 'error' ? `Camera unavailable: ${why}` : 'Starting camera…'}</p>
            {state === 'error' && (
              <button className="btn small ghost" onClick={start}>
                Try again
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
