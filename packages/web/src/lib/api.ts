export const API = ((import.meta.env.VITE_DORO_API as string | undefined) ?? 'https://doro.201-18-198-162.sslip.io').replace(/\/$/, '');

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export async function api<T>(path: string, init?: { body?: unknown; base?: string; signal?: AbortSignal }): Promise<T> {
  let res: Response;
  try {
    res = await fetch((init?.base ?? API) + path, {
      method: init?.body !== undefined ? 'POST' : 'GET',
      headers: init?.body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: init?.signal,
    });
  } catch (e) {
    throw new ApiError(0, `Can't reach the Doro API (${(e as Error).message}). Are you offline?`);
  }
  const text = await res.text();
  let j: unknown = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* not json */
  }
  if (!res.ok) throw new ApiError(res.status, (j as { error?: string } | null)?.error ?? `HTTP ${res.status}`);
  return j as T;
}

export interface PublicEvent {
  id: string;
  name: string;
  date: string;
  venue: string;
  priceCkb: number;
  seats: number;
  gates: string[];
  createdAt: number;
  sold: number;
  reserved: number;
  available: number;
  organiserPub: string;
  organiserFingerprint: string;
  organiserNode: string;
}

export interface Sale {
  seat: number;
  gate: string;
  status: 'open' | 'paid' | 'expired' | 'cancelled';
  paymentHash: string;
  amountCkb: number;
  createdAt: number;
  expiresAt: number;
  paidAt: number | null;
  payerKind: 'demo' | 'browser' | 'external' | 'unknown' | null;
  feeCkb: number | null;
  latencyMs: number | null;
  buyerKey: string;
}

export interface Reservation {
  eventId: string;
  eventName: string;
  seat: number;
  gate: string;
  paymentHash: string;
  invoice: string;
  amountCkb: number;
  expiresAt: number;
  buyerPub: string;
  organiserSig: string;
  organiserPub: string;
  organiserNode: string;
  status: string;
}

export interface DemoPayResult {
  status: 'Success';
  paymentHash: string;
  preimage: string;
  feeShannons: string;
  feeCkb: number;
  latencyMs: number;
  payer: { kind: 'demo'; node: string; label: string };
  route: string[];
}

export interface NodeHealth {
  ok: boolean;
  pubkey?: string;
  name?: string;
  version?: string;
  error?: string;
  channels?: { peer: string; state: string; outpoint: string | null; localCkb: number; remoteCkb: number }[];
}

export interface Health {
  ok: boolean;
  version: string;
  organiserKey: { pub: string; fingerprint: string };
  organiserNode: NodeHealth;
  demoBuyerNode: NodeHealth;
  network: string;
}

export const fmtCkb = (n: number | null | undefined) => (n == null ? '—' : `${n.toLocaleString(undefined, { maximumFractionDigits: 6 })} CKB`);
export const short = (h: string, n = 6) => (h.length > n * 2 + 3 ? `${h.slice(0, n + 2)}…${h.slice(-n)}` : h);
export const fmtTime = (ms: number | null | undefined) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
export const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
