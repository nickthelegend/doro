// Everything a phone keeps lives in IndexedDB on that phone: buyer keys (non-extractable), tickets, door state.
import { createStore, del, entries, get, set } from 'idb-keyval';
import type { SignedManifest, UsedEntry, DoorCode } from '@doro/core';

const tickets = createStore('doro-tickets', 'tickets');
const door = createStore('doro-door', 'door');

export interface StoredTicket {
  paymentHash: string;
  eventId: string;
  eventName: string;
  date?: string;
  venue?: string;
  seat: number;
  gate: string;
  amountCkb: number;
  invoice: string;
  expiresAt: number;
  buyerPub: string;
  organiserSig: string;
  organiserPub: string;
  organiserNode: string;
  preimage?: string;
  status: 'reserved' | 'paid';
  payerKind?: 'demo' | 'browser' | 'external';
  proofSource?: string;
  feeCkb?: number | null;
  latencyMs?: number;
  route?: string[];
  paidAt?: number;
  createdAt: number;
  apiBase: string;
}

export const saveTicket = (t: StoredTicket) => set(t.paymentHash, t, tickets);
export const getTicket = (h: string) => get<StoredTicket>(h, tickets);
export const deleteTicket = (h: string) => del(h, tickets);
export async function listTickets(): Promise<StoredTicket[]> {
  return (await entries<string, StoredTicket>(tickets)).map(([, v]) => v).sort((a, b) => b.createdAt - a.createdAt);
}

export interface DoorState {
  manifest: SignedManifest;
  gate: string;
  doorToken: string;
  apiBase: string;
  loadedAt: number;
  deviceId: string;
}

export interface ScanLog {
  at: number;
  code: DoorCode;
  title: string;
  reason: string;
  seat?: number;
  paymentHash?: string;
  synced: boolean;
}

export const getDoor = () => get<DoorState>('state', door);
export const setDoor = (s: DoorState) => set('state', s, door);
export const clearDoor = async () => {
  await del('state', door);
  await del('used', door);
  await del('scans', door);
};
export const getUsed = async () => (await get<UsedEntry[]>('used', door)) ?? [];
export const setUsed = (u: UsedEntry[]) => set('used', u, door);
export const getScans = async () => (await get<ScanLog[]>('scans', door)) ?? [];
export const setScans = (s: ScanLog[]) => set('scans', s, door);
