import { useEffect, useRef, useState } from 'react';
import { short } from '../lib/api.ts';
import { walletSummary } from '../lib/walletState.ts';

type Fib = typeof import('../lib/fiber.ts');

interface Status {
  pubkey?: string;
  address?: string;
  onChain?: bigint;
  channel?: { state: string; ready: boolean; local: number; remote: number; outpoint: string | null };
}

const CKB = (s: bigint) => (Number(s) / 1e8).toLocaleString(undefined, { maximumFractionDigits: 2 });

export function Wallet() {
  const ret = new URLSearchParams(location.search).get('return');
  const [fib, setFib] = useState<Fib | null>(null);
  const [st, setSt] = useState<Status>({});
  const [log, setLog] = useState<{ t: number; s: string }[]>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const t0 = useRef(Date.now());
  const add = (s: string) => setLog((l) => [...l, { t: Date.now(), s }]);
  const summary = walletSummary();

  const refresh = async (f: Fib) => {
    const v = await f.nodeView();
    const [onChain, chans] = await Promise.all([f.onChainShannons(v.lock).catch(() => undefined), f.bottleChannels().catch(() => [])]);
    const c = chans.find((x) => x.ready) ?? chans[0];
    setSt({
      pubkey: v.pubkey,
      address: v.address,
      onChain,
      channel: c && { state: c.state, ready: c.ready, local: Number(c.localShannons) / 1e8, remote: Number(c.remoteShannons) / 1e8, outpoint: c.outpoint },
    });
    await f.refreshSummary().catch(() => undefined);
    return { onChain, c };
  };

  const start = async () => {
    setErr('');
    setBusy('Loading the Fiber node (about 13 MB)…');
    try {
      add('Loading @nervosnetwork/fiber-js 0.10.1 (WASM)…');
      const f = await import('../lib/fiber.ts');
      const problem = f.isolationProblem();
      if (problem) throw new Error(problem);
      setFib(f);
      setBusy('Starting the node…');
      await f.startNode(add);
      const v = await f.nodeView();
      add(`Node ${short(v.pubkey, 6)} · wallet ${short(v.address, 8)}`);
      setBusy('Connecting to bottle…');
      await f.connectBottle(add);
      await refresh(f);
    } catch (e) {
      setErr((e as Error).message);
      add(`Error: ${(e as Error).message}`);
    } finally {
      setBusy('');
    }
  };

  useEffect(() => {
    if (summary) void start();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const fund = async () => {
    if (!fib || !st.address) return;
    setErr('');
    setBusy('Asking the CKB testnet faucet…');
    try {
      await fib.claimFaucet(st.address);
      add('Faucet claim sent (10,000 testnet CKB). Waiting for the transaction to land on chain (about a minute)…');
      for (let i = 0; i < 60; i++) {
        const { onChain } = await refresh(fib);
        if (onChain && onChain >= 700n * 100_000_000n) {
          add(`Funded: ${CKB(onChain)} CKB on chain.`);
          return;
        }
        await new Promise((r) => setTimeout(r, 5000));
      }
      throw new Error('Faucet funds did not arrive in 5 minutes.');
    } catch (e) {
      setErr((e as Error).message);
      add(`Error: ${(e as Error).message}`);
    } finally {
      setBusy('');
    }
  };

  const open = async () => {
    if (!fib) return;
    setErr('');
    setBusy('Opening the channel…');
    try {
      const tmp = await fib.openBottleChannel(add);
      add(`open_channel accepted (temporary id ${short(tmp, 6)}). Waiting for ChannelReady: the funding transaction must confirm (about a minute)…`);
      const ts = Date.now();
      for (let i = 0; i < 120; i++) {
        const { c } = await refresh(fib);
        if (c?.ready) {
          add(`Channel ready in ${Math.round((Date.now() - ts) / 1000)} s · funding tx ${short(c.outpoint ?? '', 8)}`);
          add(`Setup took ${Math.round((Date.now() - t0.current) / 1000)} s in total.`);
          return;
        }
        await new Promise((r) => setTimeout(r, 3000));
      }
      throw new Error('Channel did not become ready in 6 minutes.');
    } catch (e) {
      setErr((e as Error).message);
      add(`Error: ${(e as Error).message}`);
    } finally {
      setBusy('');
    }
  };

  const ready = !!st.channel?.ready;
  const funded = (st.onChain ?? 0n) >= 700n * 100_000_000n || !!st.channel;
  const step = !st.pubkey ? 1 : !funded ? 2 : !ready ? 3 : 4;
  const cls = (n: number) => `step ${step > n ? 'done' : step === n ? 'now' : ''}`;

  return (
    <main className="page">
      <div className="org-hero" style={{ background: 'none', border: 0 }}>
        <div className="inner" style={{ paddingTop: 'var(--s4)', paddingBottom: 'var(--s5)' }}>
          <div>
            <div className="label">Your Fiber wallet</div>
            <h1 style={{ marginTop: 6 }}>A Fiber node in this browser tab</h1>
          </div>
          <span className="spacer" />
          {summary?.channelReady ? (
            <span className="pill ok">
              <span className="dot" /> channel ready
            </span>
          ) : (
            <span className="pill">setup about 2 min</span>
          )}
        </div>
      </div>
    <div className="grid2" style={{ alignItems: 'start' }}>
      <div className="card stack">
        <p className="muted small">
          The full Fiber node (fnn 0.10.1 compiled to WASM) runs here. It holds its own keys and its own channel, so when it pays for a seat the ticket's
          secret comes from your node, not from our server. Testnet only. Setup takes about two minutes: one faucet claim and one channel to the public
          node bottle.
        </p>
        <div className="steps">
          <div className={cls(1)}>
            <span className="n">1</span>
            <div className="stack" style={{ gap: 6 }}>
              <strong>Start the node</strong>
              {st.pubkey ? (
                <span className="mono xs muted break">node {st.pubkey}</span>
              ) : (
                <button className="btn accent" disabled={!!busy} onClick={start}>
                  {busy || 'Start my node'}
                </button>
              )}
            </div>
          </div>
          <div className={cls(2)}>
            <span className="n">2</span>
            <div className="stack" style={{ gap: 6 }}>
              <strong>Fund it with testnet CKB</strong>
              {st.address && <span className="mono xs muted break">{st.address}</span>}
              {st.onChain !== undefined && <span className="small">On chain: {CKB(st.onChain)} CKB</span>}
              {step === 2 && (
                <button className="btn accent" disabled={!!busy} onClick={fund}>
                  {busy || 'Get 10,000 testnet CKB from the faucet'}
                </button>
              )}
            </div>
          </div>
          <div className={cls(3)}>
            <span className="n">3</span>
            <div className="stack" style={{ gap: 6 }}>
              <strong>Open a channel to bottle</strong>
              {st.channel && (
                <span className="small">
                  {st.channel.state} · {st.channel.local.toFixed(2)} CKB to spend
                </span>
              )}
              {step === 3 && !st.channel && (
                <button className="btn accent" disabled={!!busy} onClick={open}>
                  {busy || 'Open a 600 CKB channel'}
                </button>
              )}
            </div>
          </div>
          <div className={cls(4)}>
            <span className="n">4</span>
            <div className="stack" style={{ gap: 6 }}>
              <strong>Pay for seats from your node</strong>
              {ready && ret && (
                <a className="btn accent" href={ret}>
                  Back to the event
                </a>
              )}
              {ready && !ret && <span className="small muted">Ready. Open any event and choose “My browser node”.</span>}
            </div>
          </div>
        </div>
        {err && <div className="error">{err}</div>}
      </div>
      <div className="card dark stack">
        <div className="label">Node log</div>
        {log.length === 0 && <p className="muted small">Nothing yet. Start the node and each step is logged here with its time.</p>}
        {log.map((l, i) => (
          <div key={i} className="small" style={{ display: 'grid', gridTemplateColumns: '64px 1fr', gap: 8 }}>
            <span className="mono xs muted">{new Date(l.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>
            <span>{l.s}</span>
          </div>
        ))}
        <p className="muted xs">
          Keys for this node live in this browser's IndexedDB (testnet). There is no watchtower in the WASM build, so keep amounts small and close the
          channel before clearing site data.
        </p>
      </div>
    </div>
    </main>
  );
}
