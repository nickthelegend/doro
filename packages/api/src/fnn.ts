// Minimal JSON-RPC client for a native fnn v0.10.1 node. The RPC is bound to 127.0.0.1 and never public.

export class FnnError extends Error {
  constructor(
    public method: string,
    message: string,
    public code?: number,
  ) {
    super(`fnn ${method}: ${message}`);
  }
}

export interface FnnChannel {
  channel_id: string;
  pubkey: string;
  channel_outpoint: string | null;
  state: { state_name: string; state_flags: unknown };
  local_balance: string;
  remote_balance: string;
  is_public?: boolean;
  enabled?: boolean;
  created_at?: string;
}

export interface FnnPayment {
  payment_hash: string;
  payment_preimage: string | null;
  status: 'Created' | 'Inflight' | 'Success' | 'Failed';
  created_at: string;
  last_updated_at: string;
  failed_error: string | null;
  fee: string;
}

export interface FnnInvoice {
  invoice_address: string;
  invoice: { currency: string; amount: string; data: { payment_hash: string; timestamp?: string; attrs: unknown[] } };
  status?: 'Open' | 'Cancelled' | 'Expired' | 'Received' | 'Paid';
}

let nextId = 1;

export class Fnn {
  constructor(
    public name: string,
    public url: string,
  ) {}

  async call<T>(method: string, params?: Record<string, unknown>, timeoutMs = 15_000): Promise<T> {
    const body = JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params: params === undefined ? [] : [params] });
    let res: Response;
    try {
      res = await fetch(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      throw new FnnError(method, `${this.name} node unreachable at ${this.url} (${(e as Error).message})`);
    }
    const text = await res.text();
    let j: { result?: T; error?: { code: number; message: string; data?: unknown } };
    try {
      j = JSON.parse(text);
    } catch {
      throw new FnnError(method, `${this.name} node returned HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    if (j.error) throw new FnnError(method, `${j.error.message}${j.error.data ? ` (${JSON.stringify(j.error.data).slice(0, 300)})` : ''}`, j.error.code);
    return j.result as T;
  }

  nodeInfo() {
    return this.call<{ pubkey: string; node_name: string | null; version: string; channel_count: string; peers_count: string; tlc_fee_proportional_millionths: string }>('node_info');
  }
  listChannels() {
    return this.call<{ channels: FnnChannel[] }>('list_channels', {}).then((r) => r.channels);
  }
  newInvoice(p: { amount: bigint; description: string; expirySec: number; preimage: string }) {
    return this.call<FnnInvoice>('new_invoice', {
      amount: '0x' + p.amount.toString(16),
      currency: 'Fibt',
      description: p.description,
      expiry: '0x' + p.expirySec.toString(16),
      payment_preimage: p.preimage,
      hash_algorithm: 'sha256',
      // lets light payers (the browser node, whose gossip graph may still be syncing) pay through bottle as a trampoline
      allow_trampoline_routing: true,
    });
  }
  getInvoice(paymentHash: string) {
    return this.call<FnnInvoice>('get_invoice', { payment_hash: paymentHash });
  }
  cancelInvoice(paymentHash: string) {
    return this.call<FnnInvoice>('cancel_invoice', { payment_hash: paymentHash });
  }
  sendPayment(p: Record<string, unknown>) {
    return this.call<FnnPayment>('send_payment', p, 30_000);
  }
  getPayment(paymentHash: string) {
    return this.call<FnnPayment>('get_payment', { payment_hash: paymentHash });
  }
}

export const SHANNONS = 100_000_000n;
export const hexToBig = (h: string | null | undefined) => (h ? BigInt(h) : 0n);
export const ckb = (shannons: bigint) => Number(shannons) / 1e8;
