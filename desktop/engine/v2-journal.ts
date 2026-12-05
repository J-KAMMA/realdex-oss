// Ported from J-KAMMA/realdex-oss src/v01/v2-journal.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";

// A small local journal of swaps sent from the UI, so a page reload cannot lose track
// of a transaction that is already on its way. It stores only public chain data: the
// route, the amounts, and the transaction hashes. No keys, no signatures, no addresses
// of the user. Everything read back is validated again; malformed rows are dropped.

export const V2_JOURNAL_KEY = "realdex.v2-journal.v1";
export const V2_JOURNAL_MAX = 50;

export const V2_JOURNAL_STATUSES = ["approving", "approval-confirmed", "swapping", "confirmed", "failed", "unknown"] as const;
export type V2JournalStatus = typeof V2_JOURNAL_STATUSES[number];

export type V2JournalEntry = {
  id: string; createdAt: number; chainId: number; rpcs: string[]; marketIds: string[]; path: string[];
  amountIn: string; amountOutMin: string; expectedOut: string;
  approvalHash?: string; swapHash?: string; status: V2JournalStatus;
};

export type V2JournalPatch = { status?: V2JournalStatus; approvalHash?: string; swapHash?: string };
export type V2RpcCall = (endpoint: string, method: string, params: unknown[]) => Promise<unknown>;

const REQUIRED = ["id", "createdAt", "chainId", "rpcs", "marketIds", "path", "amountIn", "amountOutMin", "expectedOut", "status"] as const;
const ALLOWED = new Set<string>([...REQUIRED, "approvalHash", "swapHash"]);
const DECIMAL = /^(0|[1-9][0-9]{0,77})(\.[0-9]{1,77})?$/;
const HASH = /^0x[0-9a-f]{64}$/;
const ADDRESS = /^0x[0-9a-f]{40}$/;

const NEXT: Record<V2JournalStatus, readonly V2JournalStatus[]> = {
  approving: ["approval-confirmed", "swapping", "failed", "unknown"],
  "approval-confirmed": ["swapping", "failed", "unknown"],
  swapping: ["confirmed", "failed", "unknown"],
  unknown: ["approval-confirmed", "swapping", "confirmed", "failed"],
  confirmed: [],
  failed: [],
};

/** True when moving from one status to another is allowed. Staying put is allowed unless the status is final. */
export function canTransition(from: V2JournalStatus, to: V2JournalStatus): boolean {
  return from === to ? NEXT[from].length > 0 : NEXT[from].includes(to);
}

/** Returns a clean copy of a valid entry, or null for anything malformed. */
export function parseV2Entry(value: unknown): V2JournalEntry | null {
  try {
    if (!value || typeof value !== "object" || Array.isArray(value)) return null;
    const item = value as Record<string, unknown>;
    if (Object.keys(item).some(key => !ALLOWED.has(key)) || REQUIRED.some(key => !(key in item))) return null;
    if (typeof item.id !== "string" || !/^[A-Za-z0-9-]{1,64}$/.test(item.id)) return null;
    if (!Number.isSafeInteger(item.createdAt) || (item.createdAt as number) <= 0) return null;
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) return null;
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) return null;
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    if (!Array.isArray(item.marketIds) || item.marketIds.length < 1 || item.marketIds.length > 8 || item.marketIds.some(m => typeof m !== "string" || !/^[a-z0-9-]{1,48}$/.test(m))) return null;
    if (!Array.isArray(item.path) || item.path.length < 2 || item.path.length > 9 || item.path.some(a => typeof a !== "string" || !ADDRESS.test(a))) return null;
    for (const key of ["amountIn", "amountOutMin", "expectedOut"] as const) if (typeof item[key] !== "string" || !DECIMAL.test(item[key] as string)) return null;
    if (!(V2_JOURNAL_STATUSES as readonly unknown[]).includes(item.status)) return null;
    const out: V2JournalEntry = {
      id: item.id, createdAt: item.createdAt as number, chainId: item.chainId as number, rpcs,
      marketIds: [...(item.marketIds as string[])], path: [...(item.path as string[])],
      amountIn: item.amountIn as string, amountOutMin: item.amountOutMin as string, expectedOut: item.expectedOut as string,
      status: item.status as V2JournalStatus,
    };
    for (const key of ["approvalHash", "swapHash"] as const) {
      if (!(key in item)) continue;
      if (typeof item[key] !== "string" || !HASH.test(item[key] as string)) return null;
      out[key] = item[key] as string;
    }
    return out;
  } catch { return null; }
}

function storage(): Storage | null {
  try { return (globalThis as { localStorage?: Storage }).localStorage ?? null; } catch { return null; }
}

function write(entries: V2JournalEntry[]): boolean {
  try {
    const store = storage();
    if (!store) return false;
    store.setItem(V2_JOURNAL_KEY, JSON.stringify(entries));
    return true;
  } catch { return false; }
}

/** Reads the journal, newest first. Corrupted storage yields an empty list; bad rows are dropped. */
export function readV2Journal(): V2JournalEntry[] {
  try {
    const store = storage();
    const text = store?.getItem(V2_JOURNAL_KEY);
    if (!text) return [];
    const parsed: unknown = JSON.parse(text);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const entries: V2JournalEntry[] = [];
    for (const row of parsed) {
      const entry = parseV2Entry(row);
      if (entry && !seen.has(entry.id)) { seen.add(entry.id); entries.push(entry); }
    }
    return entries.sort((a, b) => b.createdAt - a.createdAt).slice(0, V2_JOURNAL_MAX);
  } catch { return []; }
}

/** Adds a sent swap. Returns false when the entry is malformed, the id is already used, or storage refuses. */
export function recordV2Sent(entry: V2JournalEntry): boolean {
  const clean = parseV2Entry(entry);
  if (!clean) return false;
  const current = readV2Journal();
  if (current.some(item => item.id === clean.id)) return false;
  return write([clean, ...current].sort((a, b) => b.createdAt - a.createdAt).slice(0, V2_JOURNAL_MAX));
}

/** Applies a patch to one entry. Only allowed status moves; a hash, once set, is never replaced. */
export function updateV2Journal(id: string, patch: V2JournalPatch): V2JournalEntry | null {
  const current = readV2Journal();
  const index = current.findIndex(item => item.id === id);
  if (index < 0 || !patch || typeof patch !== "object") return null;
  const old = current[index];
  if (Object.keys(patch).some(key => key !== "status" && key !== "approvalHash" && key !== "swapHash")) return null;
  const next: V2JournalEntry = { ...old };
  if (patch.status !== undefined) {
    if (!(V2_JOURNAL_STATUSES as readonly unknown[]).includes(patch.status) || !canTransition(old.status, patch.status)) return null;
    next.status = patch.status;
  }
  for (const key of ["approvalHash", "swapHash"] as const) {
    if (patch[key] === undefined) continue;
    if (typeof patch[key] !== "string" || !HASH.test(patch[key] as string)) return null;
    if (old[key] !== undefined && old[key] !== patch[key]) return null;
    next[key] = patch[key];
  }
  const clean = parseV2Entry(next);
  if (!clean) return null;
  current[index] = clean;
  return write(current) ? clean : null;
}

type Receipt = { blockHash: string; status: string; transactionHash?: string };

function receiptOf(value: unknown, hash: string): Receipt | null {
  if (!value || typeof value !== "object") return null;
  const r = value as Record<string, unknown>;
  if (typeof r.blockHash !== "string" || !HASH.test(r.blockHash.toLowerCase()) || (r.status !== "0x1" && r.status !== "0x0")) return null;
  if (typeof r.transactionHash === "string" && r.transactionHash.toLowerCase() !== hash) return null;
  return { blockHash: r.blockHash.toLowerCase(), status: r.status };
}

/**
 * Asks every host of the entry for the receipt of the transaction it is waiting on.
 * The entry moves only when every host returns a receipt with the same block hash and
 * the same status. A missing receipt, an error or any difference leaves it as it was.
 * The stored journal is updated too; the returned entry is the new state.
 */
export async function refreshV2Entry(entry: V2JournalEntry, rpcCall: V2RpcCall): Promise<V2JournalEntry> {
  const waiting = entry.status === "approving" ? "approvalHash" : entry.status === "swapping" ? "swapHash" : null;
  const hash = waiting ? entry[waiting] : undefined;
  if (!waiting || !hash) return entry;
  const answers = await Promise.all(entry.rpcs.map(async endpoint => {
    try { return receiptOf(await rpcCall(endpoint, "eth_getTransactionReceipt", [hash]), hash); } catch { return null; }
  }));
  const seen = answers.filter((a): a is NonNullable<typeof a> => a !== null), first = seen[0];
  if (!first || seen.length < Math.min(2, answers.length) || seen.some(a => a.blockHash !== first.blockHash || a.status !== first.status)) return entry;
  const status: V2JournalStatus = first.status === "0x0" ? "failed" : waiting === "approvalHash" ? "approval-confirmed" : "confirmed";
  const stored = updateV2Journal(entry.id, { status });
  return stored ?? { ...entry, status };
}
