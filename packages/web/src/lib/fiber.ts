// The buyer's own Fiber node, running in this tab (@nervosnetwork/fiber-js 0.10.1 = fnn compiled to WASM).
// Loaded only on demand (the bundle is ~16 MB). Needs a cross-origin isolated page (COOP/COEP).
import { Fiber } from '@nervosnetwork/fiber-js';
import { parseDocument } from 'yaml';
import { createStore, del, get, set } from 'idb-keyval';
import { api } from './api.ts';
import { scriptToAddress } from './ckbaddr.ts';
import { saveWalletSummary, walletSummary } from './walletState.ts';

export const BOTTLE_PUB = '02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71';
export const BOTTLE_WSS = '/dns4/bottle.fiber.channel/tcp/443/wss/p2p/QmXen3eUHhywmutEzydCsW4hXBoeVmdET2FJvMX69XJ1Eo';
export const CKB_RPC = 'https://testnet.ckbapp.dev/';
export const CHANNEL_CKB = 600n; // 500 spendable after the 100 CKB reserve; bottle's minimum is 500
const SHANNONS = 100_000_000n;
const DB_PREFIX = '/wasm-doro';

const store = createStore('doro-wallet', 'wallet');
interface WalletKeys {
  fiberKey: Uint8Array;
  ckbKey: Uint8Array;
  createdAt: number;
}

export interface Lock {
  code_hash: string;
  hash_type: string;
  args: string;
}

export interface NodeView {
  pubkey: string;
  address: string;
  lock: Lock;
}

let fiber: Fiber | null = null;
let starting: Promise<Fiber> | null = null;
let view: NodeView | null = null;

const norm = (p: string) => p.toLowerCase().replace(/^0x/, '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const stateOf = (s: { state_name: string }) => s.state_name.replace(/_/g, '').toLowerCase(); // ChannelReady | CHANNEL_READY

export function isolationProblem(): string | null {
  if (!window.isSecureContext) return 'This page is not served over HTTPS.';
  if (!window.crossOriginIsolated)
    return 'This page is not cross-origin isolated (COOP/COEP headers missing), so the WASM node cannot use SharedArrayBuffer. Open it with a full page load.';
  return null;
}

export async function hasKeys() {
  return !!(await get<WalletKeys>('keys', store));
}

async function keys(): Promise<WalletKeys> {
  let k = await get<WalletKeys>('keys', store);
  if (!k) {
    k = { fiberKey: crypto.getRandomValues(new Uint8Array(32)), ckbKey: crypto.getRandomValues(new Uint8Array(32)), createdAt: Date.now() };
    await set('keys', k, store);
  }
  return k;
}

/** Forget the node (keys + summary). The IndexedDB channel store under /wasm-doro stays until the browser clears it. */
export async function forgetNode() {
  if (fiber) await fiber.stop().catch(() => undefined);
  fiber = null;
  view = null;
  await del('keys', store);
  localStorage.removeItem('doro.wallet');
}

function config(f: Fiber): string {
  const doc = parseDocument(f.getDefaultConfig('testnet', CKB_RPC), { schema: 'failsafe' });
  // Browsers speak WSS only; the shipped bootnodes are TCP.
  doc.setIn(['fiber', 'listening_addr'], '/ip4/127.0.0.1/tcp/8228');
  doc.setIn(['fiber', 'bootnode_addrs'], [BOTTLE_WSS]);
  doc.setIn(['fiber', 'announce_listening_addr'], 'false');
  return doc.toString({ lineWidth: 0 });
}

async function holdTabLock(): Promise<boolean> {
  if (!navigator.locks) return true;
  return new Promise<boolean>((resolve) => {
    void navigator.locks.request('doro-fiber-node', { ifAvailable: true }, async (lock) => {
      if (!lock) return resolve(false);
      resolve(true);
      await new Promise(() => undefined); // held for the life of this tab
    });
  });
}

export async function startNode(log: (s: string) => void = () => undefined): Promise<Fiber> {
  if (fiber) return fiber;
  if (starting) return starting;
  starting = (async () => {
    const problem = isolationProblem();
    if (problem) throw new Error(problem);
    if (!(await holdTabLock())) throw new Error('Your Fiber node is already running in another Doro tab. Close it and reload.');
    const k = await keys();
    log('Starting the Fiber node (WASM) in this tab…');
    const f = new Fiber();
    const t0 = performance.now();
    await f.start(config(f), k.fiberKey, k.ckbKey, undefined, 'info', DB_PREFIX);
    log(`Node started in ${((performance.now() - t0) / 1000).toFixed(1)} s.`);
    fiber = f;
    return f;
  })();
  try {
    return await starting;
  } finally {
    starting = null;
  }
}

export async function nodeView(): Promise<NodeView> {
  if (view) return view;
  const f = await startNode();
  const info = (await f.nodeInfo()) as unknown as { pubkey: string; default_funding_lock_script: Lock };
  view = { pubkey: info.pubkey, lock: info.default_funding_lock_script, address: scriptToAddress(info.default_funding_lock_script) };
  return view;
}

export async function onChainShannons(lock: Lock): Promise<bigint> {
  const res = await fetch(CKB_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'get_cells_capacity', params: [{ script: lock, script_type: 'lock' }] }),
  });
  const j = (await res.json()) as { result?: { capacity: string } | null; error?: { message: string } };
  if (j.error) throw new Error(`CKB RPC: ${j.error.message}`);
  return j.result ? BigInt(j.result.capacity) : 0n;
}

export async function claimFaucet(address: string) {
  return api<{ ok: boolean; faucet: unknown }>('/api/faucet', { body: { address } });
}

export async function connectBottle(log: (s: string) => void = () => undefined) {
  const f = await startNode();
  const has = async () => ((await f.listPeers()).peers ?? []).some((p) => norm(p.pubkey) === BOTTLE_PUB);
  if (await has()) return;
  log('Connecting to bottle (public testnet node) over WSS…');
  await f.connectPeer({ address: BOTTLE_WSS, save: true });
  for (let i = 0; i < 40; i++) {
    if (await has()) return log('Connected to bottle.');
    await sleep(500);
  }
  throw new Error('Could not connect to bottle over WSS within 20 s.');
}

export interface BottleChannel {
  channelId: string;
  state: string;
  ready: boolean;
  outpoint: string | null;
  localShannons: bigint;
  remoteShannons: bigint;
}

export async function bottleChannels(): Promise<BottleChannel[]> {
  const f = await startNode();
  const r = (await f.listChannels({ pubkey: BOTTLE_PUB } as never)) as unknown as {
    channels: { channel_id: string; pubkey: string; state: { state_name: string }; channel_outpoint: string | null; local_balance: string; remote_balance: string }[];
  };
  return (r.channels ?? [])
    .filter((c) => norm(c.pubkey) === BOTTLE_PUB)
    .map((c) => ({
      channelId: c.channel_id,
      state: c.state.state_name,
      ready: stateOf(c.state) === 'channelready',
      outpoint: c.channel_outpoint,
      localShannons: BigInt(c.local_balance),
      remoteShannons: BigInt(c.remote_balance),
    }));
}

export async function openBottleChannel(log: (s: string) => void = () => undefined): Promise<string> {
  const f = await startNode();
  await connectBottle(log);
  log(`Opening a ${CHANNEL_CKB} CKB channel to bottle (one on-chain transaction)…`);
  const r = await f.openChannel({ pubkey: BOTTLE_PUB, funding_amount: `0x${(CHANNEL_CKB * SHANNONS).toString(16)}`, public: true });
  return r.temporary_channel_id;
}

export async function refreshSummary(): Promise<void> {
  const v = await nodeView();
  const ch = (await bottleChannels()).find((c) => c.ready);
  saveWalletSummary({
    pubkey: v.pubkey,
    address: v.address,
    channelReady: !!ch,
    channelId: ch?.channelId,
    fundingTx: ch?.outpoint?.slice(0, 66),
    localCkb: ch ? Number(ch.localShannons) / 1e8 : undefined,
    updatedAt: Date.now(),
  });
}

export interface BrowserPayResult {
  preimage: string;
  feeShannons: string;
  latencyMs: number;
  paymentHash: string;
  via: 'graph' | 'trampoline';
}

let paying = false;

/** Start the node and reconnect to bottle ahead of time, so the pay click only pays. */
export async function warmUp(step: (s: string) => void = () => undefined) {
  await startNode(step);
  await connectBottle(step);
}

/** Pay a Fiber invoice from the node in this tab. The preimage comes from this node's own get_payment. */
export async function payInvoiceWithBrowserNode(invoice: string, step: (s: string) => void): Promise<BrowserPayResult> {
  if (!walletSummary()) throw new Error('Set up your browser node first.');
  if (paying) throw new Error('A payment from this node is already running.');
  paying = true;
  try {
    const f = await startNode(step);
    await connectBottle(step);
    step('Waiting for the channel to bottle…');
    for (let i = 0; i < 60; i++) {
      if ((await bottleChannels()).some((c) => c.ready)) break;
      if (i === 59) throw new Error('The channel to bottle is not ready in this tab (after 30 s).');
      await sleep(500);
    }
    const parsed = (await f.parseInvoice({ invoice })) as unknown as { invoice: { data: { payment_hash: string } } };
    const hash = parsed.invoice.data.payment_hash as `0x${string}`;
    step('Paying over Fiber from your node…');
    let t0 = performance.now();
    let via: BrowserPayResult['via'] = 'graph';
    type P = { payment_hash: string; status: string; fee: string; failed_error?: string; payment_preimage?: string | null };
    const send = async (): Promise<P> => {
      try {
        return (await f.sendPayment({ invoice })) as P;
      } catch (e) {
        const msg = String((e as Error)?.message ?? e);
        if (/already exists/i.test(msg)) {
          // a payment for this invoice was started earlier (e.g. before a reload): follow it instead
          return (await f.getPayment({ payment_hash: hash })) as P;
        }
        if (/outbound liquidity/i.test(msg)) throw e;
        if (/route|path/i.test(msg)) {
          // A fresh browser node is still syncing the gossip graph and may not know the organiser's channel yet.
          // Fiber's answer for light nodes: trampoline routing. bottle advertises TRAMPOLINE_ROUTING and finds the rest of the path.
          step('Your node does not see the organiser in its graph yet; paying through bottle as a trampoline…');
          via = 'trampoline';
          return (await f.sendPayment({ invoice, trampoline_hops: [BOTTLE_PUB], max_fee_rate: '0xa', max_fee_amount: '0x4c4b40' } as never)) as P;
        }
        throw e;
      }
    };
    let p: P;
    for (let i = 0; ; i++) {
      try {
        t0 = performance.now(); // latency = this node's send → Success, not the reconnect wait
        p = await send();
        break;
      } catch (e) {
        // right after the node starts, the channel is re-established with bottle and reports 0 outbound for a few seconds
        if (!/max outbound liquidity 0 /i.test(String((e as Error)?.message ?? e)) || i >= 20) throw e;
        if (i === 0) step('Your channel to bottle is reconnecting…');
        await sleep(1500);
      }
    }
    const deadline = Date.now() + 60_000;
    while (p.status !== 'Success' && p.status !== 'Failed' && Date.now() < deadline) {
      await sleep(25);
      p = (await f.getPayment({ payment_hash: hash })) as P;
    }
    const latencyMs = Math.round(performance.now() - t0);
    if (p.status !== 'Success') throw new Error(`Payment ${p.status === 'Failed' ? 'failed' : 'timed out'}: ${p.failed_error ?? 'no result in 60 s'}`);
    if (!p.payment_preimage) throw new Error('Payment succeeded but this node returned no preimage.');
    void refreshSummary().catch(() => undefined);
    return { preimage: p.payment_preimage, feeShannons: BigInt(p.fee).toString(), latencyMs, paymentHash: p.payment_hash, via };
  } finally {
    paying = false;
  }
}
