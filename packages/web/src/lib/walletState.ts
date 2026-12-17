// Small synchronous summary of the browser Fiber node, so pages can decide what to show
// without loading the 16 MB WASM bundle. The node itself lives in lib/fiber.ts.
export interface WalletSummary {
  pubkey: string;
  address: string;
  channelReady: boolean;
  channelId?: string;
  fundingTx?: string;
  localCkb?: number;
  updatedAt: number;
}
const KEY = 'doro.wallet';
export function walletSummary(): WalletSummary | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
}
export function saveWalletSummary(s: WalletSummary) {
  localStorage.setItem(KEY, JSON.stringify(s));
}
export function clearWalletSummary() {
  localStorage.removeItem(KEY);
}
