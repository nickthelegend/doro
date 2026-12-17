import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type SlotState = 'free' | 'reserved' | 'paid' | 'burned';
export type ResStatus = 'open' | 'paid' | 'expired' | 'cancelled';
export type PayerKind = 'demo' | 'browser' | 'external' | 'unknown';

export interface EventRow {
  id: string;
  name: string;
  date: string;
  venue: string;
  price_ckb: number;
  seats: number;
  gates: string; // JSON array
  created_at: number;
  admin_token: string;
  door_token: string;
  organiser_node: string;
}

export interface SlotRow {
  event_id: string;
  seat: number;
  slot: number;
  gate: string;
  preimage: string;
  payment_hash: string;
  state: SlotState;
}

export interface ReservationRow {
  payment_hash: string;
  event_id: string;
  seat: number;
  gate: string;
  buyer_pub: string;
  organiser_sig: string;
  invoice: string;
  amount_shannons: string;
  created_at: number;
  expires_at: number;
  status: ResStatus;
  paid_at: number | null;
  payer_kind: PayerKind | null;
  fee_shannons: string | null;
  latency_ms: number | null;
  released_at: number | null;
}

export interface ScanRow {
  id: number;
  event_id: string;
  device_id: string;
  gate: string;
  payment_hash: string | null;
  seat: number | null;
  code: string;
  at: number;
  synced_at: number;
}

export function openDb(path: string) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS events (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, date TEXT NOT NULL, venue TEXT NOT NULL,
      price_ckb INTEGER NOT NULL, seats INTEGER NOT NULL, gates TEXT NOT NULL, created_at INTEGER NOT NULL,
      admin_token TEXT NOT NULL, door_token TEXT NOT NULL, organiser_node TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS slots (
      event_id TEXT NOT NULL, seat INTEGER NOT NULL, slot INTEGER NOT NULL, gate TEXT NOT NULL,
      preimage TEXT NOT NULL, payment_hash TEXT NOT NULL UNIQUE, state TEXT NOT NULL,
      PRIMARY KEY (event_id, seat, slot)
    );
    CREATE TABLE IF NOT EXISTS reservations (
      payment_hash TEXT PRIMARY KEY, event_id TEXT NOT NULL, seat INTEGER NOT NULL, gate TEXT NOT NULL,
      buyer_pub TEXT NOT NULL, organiser_sig TEXT NOT NULL, invoice TEXT NOT NULL, amount_shannons TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, status TEXT NOT NULL,
      paid_at INTEGER, payer_kind TEXT, fee_shannons TEXT, latency_ms INTEGER, released_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS reservations_event ON reservations(event_id, status);
    CREATE TABLE IF NOT EXISTS door_scans (
      id INTEGER PRIMARY KEY AUTOINCREMENT, event_id TEXT NOT NULL, device_id TEXT NOT NULL, gate TEXT NOT NULL,
      payment_hash TEXT, seat INTEGER, code TEXT NOT NULL, at INTEGER NOT NULL, synced_at INTEGER NOT NULL,
      UNIQUE (event_id, device_id, at, code)
    );
    CREATE TABLE IF NOT EXISTS rebalances (
      id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, amount_shannons TEXT NOT NULL,
      payment_hash TEXT, status TEXT NOT NULL, fee_shannons TEXT, error TEXT
    );
  `);
  return db;
}

export type Db = ReturnType<typeof openDb>;

export function tx<T>(db: Db, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const r = fn();
    db.exec('COMMIT');
    return r;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
