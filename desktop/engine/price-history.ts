// Ported from J-KAMMA/realdex-oss src/v01/price-history.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { id } from "ethers";
import { normalizePublicRpcEndpoint } from "./public-rpc";

// Read-only price history for the fixed v0.1 pool, built from the pool's own
// Swap events. No operator, indexer or price API is involved: two independent
// public RPC hosts are read and only the logs both of them return are used.

export const SWAP_TOPIC = id("Swap(address,address,uint256,uint256,address)");
export const BASE_BLOCK_SECONDS = 2;
const SPANS = [10_000, 2_000, 200, 100] as const;
const MAX_REQUESTS_PER_HOST = 30;
const MAX_WINDOW = 60_000;
const CONFIRMATIONS = 2;
const MAX_RESPONSE_BYTES = 2_000_000;

export type V01Trade = { block: number; logIndex: number; tx: string; time: number; price: number; volumeAmbr: number; side: "buy" | "sell" };
export type V01Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type V01Market = { trades: V01Trade[]; lastPrice: number | null; head: number; fromBlock: number; historyUnavailable?: boolean };

export type RawLog = { blockNumber: string; logIndex: string; transactionHash: string; topics: string[]; data: string; removed?: boolean };

const word = (data: string, index: number) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
const units = (value: bigint) => Number(value) / 1e18;
const topicAddress = (topic: string) => ("0x" + topic.slice(-40)).toLowerCase();

/** Converts one Swap log to a trade priced in JADE per AMBR. "buy" means AMBR was bought. */
export function tradeFromLog(log: RawLog, ambr: string, jade: string, headBlock: number, headTime: number): V01Trade | null {
  if (log.removed || log.topics[0]?.toLowerCase() !== SWAP_TOPIC || log.topics.length !== 4 || !/^0x[0-9a-f]{128}$/i.test(log.data)) return null;
  const tokenIn = topicAddress(log.topics[2]);
  const amountIn = word(log.data, 0), amountOut = word(log.data, 1);
  if (amountIn === 0n || amountOut === 0n) return null;
  const block = Number(BigInt(log.blockNumber));
  const base = { block, logIndex: Number(BigInt(log.logIndex)), tx: log.transactionHash.toLowerCase(), time: headTime - (headBlock - block) * BASE_BLOCK_SECONDS };
  if (tokenIn === ambr.toLowerCase()) return { ...base, price: units(amountOut) / units(amountIn), volumeAmbr: units(amountIn), side: "sell" };
  if (tokenIn === jade.toLowerCase()) return { ...base, price: units(amountIn) / units(amountOut), volumeAmbr: units(amountOut), side: "buy" };
  return null;
}

const logKey = (log: RawLog) => `${BigInt(log.blockNumber)}:${BigInt(log.logIndex)}:${log.transactionHash.toLowerCase()}:${log.topics.join(",").toLowerCase()}:${log.data.toLowerCase()}`;

/** Keeps only logs that every reader returned identically; any difference fails closed. */
export function agreedLogs(sets: RawLog[][]): RawLog[] {
  const keys = sets.map(set => set.map(logKey).sort().join("|"));
  if (keys.some(key => key !== keys[0])) throw new Error("V01_PRICE_RPC_DIVERGENCE");
  return [...sets[0]].sort((a, b) => Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex)));
}

/** Groups trades into fixed-width OHLC candles. */
export function toCandles(trades: readonly V01Trade[], intervalSeconds: number): V01Candle[] {
  return toCandlesBy(trades, intervalSeconds, trade => trade.volumeAmbr);
}

/** The same grouping for any trade shape; `volumeOf` says how much each trade adds to a candle. */
export function toCandlesBy<T extends { time: number; price: number }>(trades: readonly T[], intervalSeconds: number, volumeOf: (trade: T) => number): V01Candle[] {
  const candles: V01Candle[] = [];
  for (const trade of trades) {
    const volume = volumeOf(trade);
    const time = Math.floor(trade.time / intervalSeconds) * intervalSeconds;
    const last = candles[candles.length - 1];
    if (last && last.time === time) {
      last.high = Math.max(last.high, trade.price); last.low = Math.min(last.low, trade.price);
      last.close = trade.price; last.volume += volume;
    } else candles.push({ time, open: last ? last.close : trade.price, high: Math.max(trade.price, last?.close ?? trade.price), low: Math.min(trade.price, last?.close ?? trade.price), close: trade.price, volume });
  }
  return candles;
}

/** One JSON-RPC call: bounded time and size, credential-free, any error fails closed. */
/**
 * Reads whose answer cannot change once it is non-zero: eth_chainId, and eth_call to token0(),
 * token1(), fee(), factory(), decimals(), getPool(a,b,fee) and getPair(a,b). Each host's answer is
 * kept for an hour (whatever block was asked), so a repeat search skips them; the two-host
 * agreement still compares the kept answers. A zero answer (no pool yet) is never kept.
 */
const emptyList = (value: string): boolean => value.length >= 130 && /^0*$/.test(value.slice(66, 130));
/**
 * Selector -> how long its non-zero answer is kept. Besides the ones above: LFJ getTokenX() / getTokenY() / getBinStep() /
 * getFactory() of a Liquidity Book pool, and Solidly-style getPair(a,b,stable); all fixed once a pool exists. LFJ
 * getAllLBPairs(a,b) is a list that can grow, so it is kept only for ten minutes and never when empty (a pair created
 * later must still be found); the plan builder and the re-proof before signing read getLBPairInformation, which is never kept.
 */
const STABLE_SELECTORS = new Map<string, { ttl: number; keep?: (value: string) => boolean }>([
  ...["0x0dfe1681", "0xd21220a7", "0xddca3f43", "0xc45a0155", "0x313ce567", "0x1698ee82", "0xe6a43905", "0x05e8746d", "0xda10610c", "0x17f11ecc", "0x88cc58e4", "0x6801cc30"].map((sel): [string, { ttl: number }] => [sel, { ttl: 3_600_000 }]),
  ["0x6622e0d7", { ttl: 600_000, keep: (value: string) => !emptyList(value) }],
]);
export const RPC_STABLE_TTL_MS = 3_600_000;
const STABLE_MAX = 20_000;
const stableAnswers = new WeakMap<typeof fetch, Map<string, { value: unknown; until: number }>>();

/** Where a page may keep stable answers between visits (for example localStorage). Off unless set. */
export type StableReadStore = { load(): string | null; save(text: string): void };
let stableStore: StableReadStore | null = null;
let stored: Map<string, { value: string; until: number }> | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const STORE_MAX = 5_000;
/** Keeps stable answers read with the page's own fetch in `store` too; null turns it off. */
export function setStableReadStore(store: StableReadStore | null): void { stableStore = store; stored = null; }
const storedAnswers = (): Map<string, { value: string; until: number }> => {
  if (stored) return stored;
  stored = new Map();
  try {
    const rows = JSON.parse(stableStore?.load() ?? "[]") as unknown;
    const now = Date.now();
    if (Array.isArray(rows)) for (const row of rows.slice(0, STORE_MAX)) {
      if (!Array.isArray(row) || row.length !== 3) continue;
      const [k, v, until] = row as unknown[];
      if (typeof k === "string" && k.length < 600 && typeof v === "string" && /^0x[0-9a-f]{1,128}$/i.test(v) && !/^0x0*$/i.test(v) && typeof until === "number" && until > now && until <= now + RPC_STABLE_TTL_MS) stored.set(k, { value: v, until });
    }
  } catch { /* a damaged store is ignored */ }
  return stored;
};
const keepStored = (key: string, value: string, until: number): void => {
  const map = storedAnswers();
  if (map.size >= STORE_MAX) map.clear();
  map.set(key, { value, until });
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    const now = Date.now();
    try { stableStore?.save(JSON.stringify([...map].filter(([, x]) => x.until > now).map(([k, x]) => [k, x.value, x.until]))); } catch { /* the store is a convenience */ }
  }, 1_000);
};
const stableKey = (endpoint: string, method: string, params: unknown[]): string => {
  if (method === "eth_chainId") return endpoint + "|chainId";
  if (method !== "eth_call") return "";
  const call = params[0] as { to?: unknown; data?: unknown } | undefined;
  const data = typeof call?.data === "string" ? call.data.toLowerCase() : "";
  return typeof call?.to === "string" && STABLE_SELECTORS.has(data.slice(0, 10)) ? endpoint + "|" + call.to.toLowerCase() + "|" + data : "";
};
const stableRule = (params: unknown[]) => STABLE_SELECTORS.get(String((params[0] as { data?: unknown } | undefined)?.data ?? "").slice(0, 10).toLowerCase());

export async function rpc(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch = fetch, retries = 2, urgent = false): Promise<unknown> {
  const key = stableKey(endpoint, method, params);
  if (!key) return rpcFresh(endpoint, method, params, fetchImpl, retries, urgent);
  let kept = stableAnswers.get(fetchImpl);
  if (!kept) stableAnswers.set(fetchImpl, kept = new Map());
  const hit = kept.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const usesStore = stableStore !== null && fetchImpl === globalThis.fetch;
  if (usesStore) { const saved = storedAnswers().get(key); if (saved && saved.until > Date.now()) { kept.set(key, saved); return saved.value; } }
  const value = await rpcFresh(endpoint, method, params, fetchImpl, retries, urgent);
  const rule = method === "eth_call" ? stableRule(params) : undefined;
  if (typeof value === "string" && !/^0x0*$/i.test(value) && (!rule?.keep || rule.keep(value))) {
    if (kept.size >= STABLE_MAX) kept.clear();
    const until = Date.now() + (rule?.ttl ?? RPC_STABLE_TTL_MS);
    kept.set(key, { value, until });
    if (usesStore && /^0x[0-9a-f]{1,128}$/i.test(value)) keepStored(key, value, until);
  }
  return value;
}

async function rpcFresh(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch, retries: number, urgent = false): Promise<unknown> {
  // Free public hosts answer bursts with 429, a JSON-RPC rate-limit error (Avalanche's api.avax.network answers code 1015) or 5xx.
  // Retry those (and network errors) with back-off; any other refusal, such as a block-range limit, fails at once. With a spare host
  // listed the caller passes 0 retries: the read moves to the spare at once, and the busy host is asked last for a while.
  for (let attempt = 0; ; attempt++) {
    try { return await rpcOnce(endpoint, method, params, fetchImpl, urgent); }
    catch (error) {
      if (error instanceof RevertedRpcError) throw error;
      // A rate limit is asked again once more than other transient errors: with no healthy spare to move to, the host's own pause is the way through.
      const budget = error instanceof RateLimitedRpcError && retries > 0 ? retries + 1 : retries;
      if (!(error instanceof TransientRpcError) || attempt >= budget) throw new Error("V01_PRICE_RPC_FAILED");
      // A host that says to come back much later (Cloudflare's 1015 ban answers a Retry-After of minutes) is not waited for: the read fails
      // at once and the host is asked last until then, so the other hosts carry the load instead of every read paying the wait.
      if (error instanceof RateLimitedRpcError && error.retryAfterMs > RPC_LONG_BAN_MS) throw new Error("V01_PRICE_RPC_FAILED");
      const waitMs = error instanceof RateLimitedRpcError ? Math.max(RPC_RATE_LIMIT_PAUSE_MS * (attempt + 1), error.retryAfterMs) : 500 * (attempt + 1);
      await new Promise(resolve => setTimeout(resolve, waitMs));
    }
  }
}

class TransientRpcError extends Error {}
/** The host refused because of its own rate limit (HTTP 429 or a JSON-RPC rate-limit error), not because of the call. */
class RateLimitedRpcError extends TransientRpcError { constructor(readonly retryAfterMs = 0) { super("V01_PRICE_RPC_BUSY"); } }
export const RPC_RATE_LIMIT_PAUSE_MS = 250;
/** A Retry-After longer than this (ms) marks the host as unavailable for that long (at most RPC_BAN_MAX_MS) and is not waited for. */
export const RPC_LONG_BAN_MS = 5_000;
const RPC_BAN_MAX_MS = 600_000;
const isRateLimit = (error: unknown): boolean => { const e = error as { code?: unknown; message?: unknown } | null; return !!e && typeof e === "object" && (e.code === 1015 || e.code === 429 || /rate.?limit|too many requests|throttl|over rate|slow down/i.test(String(e.message ?? ""))); };

/**
 * Per-host pacing. Every HTTP read to a host first takes a slot; a host that answers a rate limit gets fewer slots
 * (and a short pause for everyone queued behind it) and earns them back after a run of good answers. Reads are never
 * dropped or reordered between hosts here: a read waits for its own host, so the two-host agreement is unchanged.
 */
export const RPC_HOST_SLOTS = 8;
const RPC_HOST_SLOTS_MIN = 4, RPC_HOST_SLOTS_MAX = 12, RPC_RECOVER_AFTER = 10;
type HostGate = { limit: number; active: number; waiting: (() => void)[]; urgent: (() => void)[]; pausedUntil: number; good: number; refusals: number; timer: ReturnType<typeof setTimeout> | null };
const gates = new Map<string, HostGate>();
const gateOf = (endpoint: string): HostGate => { let g = gates.get(endpoint); if (!g) gates.set(endpoint, g = { limit: RPC_HOST_SLOTS, active: 0, waiting: [], urgent: [], pausedUntil: 0, good: 0, refusals: 0, timer: null }); return g; };
const pump = (g: HostGate): void => {
  if (g.timer) return;
  while ((g.urgent.length || g.waiting.length) && g.active < g.limit) {
    const wait = g.pausedUntil - Date.now();
    if (wait > 0) { g.timer = setTimeout(() => { g.timer = null; pump(g); }, wait); return; }
    g.active++; (g.urgent.shift() ?? g.waiting.shift())!();
  }
};
const takeSlot = (endpoint: string, urgent = false): Promise<() => void> => {
  const g = gateOf(endpoint);
  return new Promise(resolve => { (urgent ? g.urgent : g.waiting).push(() => resolve(() => { g.active--; pump(g); })); pump(g); });
};
/**
 * Reads made inside `urgentReads` (see urgentReaders in shared-reads.ts) take their host's next free slot ahead of every queued ordinary read. It only changes
 * the order work is sent in: the same hosts are asked and the same two answers must agree. The scope is read when a read starts, so it holds for
 * the reads of that call only, not for work started later.
 */
let urgentDepth = 0;
export const urgentReadsActive = (): boolean => urgentDepth > 0;
export function urgentReads<T>(run: () => T): T { urgentDepth++; try { return run(); } finally { urgentDepth--; } }
const noteHostRefusal = (endpoint: string, retryAfterMs: number): void => {
  const g = gateOf(endpoint), now = Date.now();
  g.limit = Math.max(RPC_HOST_SLOTS_MIN, Math.floor(g.limit * 0.75)); g.good = 0;
  // Refusals that arrive while the host is already paused are the same burst; a refusal after the pause ended doubles the next pause (up to 2 s).
  const fresh = now >= g.pausedUntil;
  if (fresh) g.refusals++;
  const pause = retryAfterMs > RPC_LONG_BAN_MS ? 0 : Math.max(Math.min(RPC_RATE_LIMIT_PAUSE_MS * 2 ** (g.refusals - 1), 2_000), retryAfterMs);
  g.pausedUntil = Math.max(g.pausedUntil, now + pause);
};
const noteHostGood = (endpoint: string): void => { hostStreak.delete(endpoint); const g = gateOf(endpoint); g.refusals = 0; if (++g.good >= RPC_RECOVER_AFTER && g.limit < RPC_HOST_SLOTS_MAX) { g.limit++; g.good = 0; } };
/** For tests: forget every host's pacing and refusal state. */
export const resetRpcPacing = (): void => { for (const g of gates.values()) if (g.timer) clearTimeout(g.timer); gates.clear(); busyUntil.clear(); hostStreak.clear(); hostLatency.clear(); };
/** For tests and diagnostics: the slots a host currently has. */
export const rpcHostSlots = (endpoint: string): number => gateOf(endpoint).limit;
/** Reads running on or queued for a host. */
const rpcLoad = (endpoint: string): number => { const g = gates.get(endpoint); return g ? g.active + g.waiting.length + g.urgent.length : 0; };
/**
 * How long a host takes to answer a read (a moving average of the time from sending to the answer, queueing for a slot excluded). A burst is offered first to the host
 * that would finish it soonest: its queue (reads running or waiting, plus this one) times its own time to answer. A host that answers in 300 ms is a spare for a burst, not
 * an equal of one that answers in 30 ms: asking it as often as the others made every read wait for it. Which hosts are asked, and the two answers that must agree, are unchanged.
 */
const hostLatency = new Map<string, number>();
export const noteRpcLatency = (endpoint: string, ms: number): void => { const prior = hostLatency.get(endpoint); hostLatency.set(endpoint, prior === undefined ? ms : prior * 0.7 + ms * 0.3); };
export const rpcHostLatency = (endpoint: string): number | undefined => hostLatency.get(endpoint);
/** The wait a new read would have at a host. A host not yet measured counts as the slowest one measured: it is asked when the measured ones are queued, and so is measured, but a first read is not sent to a cold host while a warm one is free. */
const rpcExpectedWait = (endpoint: string, slowest: number): number => (rpcLoad(endpoint) + 1) * (hostLatency.get(endpoint) ?? slowest);
/** How many reads in a row a host has refused as busy (any good answer resets it). Among hosts that are all refusing, the one that has refused least is asked first. */
const hostStreak = new Map<string, number>();
export const rpcHostStreak = (endpoint: string): number => hostStreak.get(endpoint) ?? 0;
/** The node ran the call and it reverted: an answer about the chain, unlike a failed read. */
class RevertedRpcError extends Error { constructor() { super("V01_PRICE_RPC_REVERTED"); } }
const isRevert = (error: unknown): boolean => { const e = error as { code?: unknown; message?: unknown } | null; return !!e && typeof e === "object" && (e.code === 3 || /revert/i.test(String(e.message ?? ""))); };
/** A read that could not be made or agreed on (as opposed to a call that reverted, or a value that was read). */
export const isRpcReadFailure = (error: unknown): boolean => error instanceof Error && (error.message === "V01_PRICE_RPC_FAILED" || error.message === "V01_PRICE_RPC_DIVERGENCE");

/** A host that answered 429 or 5xx is asked last for this long, so a listed spare answers first. */
export const RPC_BUSY_COOLDOWN_MS = 60_000;
const busyUntil = new Map<string, number>();
/** Records that a host refused a read because it was busy. */
export const noteRpcBusy = (endpoint: string, now = Date.now(), cooldownMs = RPC_BUSY_COOLDOWN_MS): void => { busyUntil.set(endpoint, Math.max(busyUntil.get(endpoint) ?? 0, now + cooldownMs)); };
/**
 * A host that says its quota or plan is used up (1rpc.io: "You've reached the usage limit for your current plan", on every chain) answers
 * every read with that error until the quota resets. Asking it first again and again cost a failed round trip, often seconds, per read,
 * so it is asked last for this long. Waiting does not help, so the read is not retried on it.
 */
export const RPC_QUOTA_COOLDOWN_MS = 300_000;
const isQuota = (error: unknown): boolean => { const e = error as { code?: unknown; message?: unknown } | null; return !!e && typeof e === "object" && /usage limit|reached the .{0,20}limit|quota|upgrade (here|your|to)|plan limit|payment required|exceeded your/i.test(String(e.message ?? "")); };
const rpcBusy = (endpoint: string, now = Date.now()): boolean => (busyUntil.get(endpoint) ?? 0) > now;

/**
 * Block-pinned eth_calls that one host is asked at the same moment travel as ONE Multicall3.aggregate3 call (allowFailure) at that block.
 * Public hosts count requests, and a search made hundreds of them: the free hosts then refused (429) and the search ended at its hard budget.
 * Each read is still its own question to its host and every host's answer is still checked against another host's, byte for byte; a sub-call that
 * fails is a revert like a single call that reverts. A host without Multicall3, or that refuses the aggregate, is asked the reads one by one.
 */
const MULTICALL3 = "0xcA11bde05977b3631167028862bE2a173976CA11";
export const MULTICALL_WINDOW_MS = 4, MULTICALL_MAX_ITEMS = 24, MULTICALL_MAX_CHARS = 40_000;
type PendingCall = { to: string; data: string; urgent: boolean; resolve: (v: unknown) => void; reject: (e: unknown) => void };
const pendingCalls = new Map<string, { endpoint: string; block: string; items: PendingCall[]; chars: number; timer: ReturnType<typeof setTimeout> | null }>();
const noMulticall = new Set<string>();
let batching = true;
/** For tests: turn the grouping off (reads then go one by one) or on. */
export const setRpcCallGrouping = (on: boolean): void => { batching = on; };
const pad32 = (n: number | bigint): string => n.toString(16).padStart(64, "0");
const hexOk = (v: string): boolean => /^0x(?:[0-9a-f]{2})*$/i.test(v);

function encodeAggregate3(items: readonly { to: string; data: string }[]): string {
  const tuples = items.map(i => { const d = i.data.slice(2), padded = d.padEnd(Math.ceil(d.length / 64) * 64, "0"); return pad32(BigInt(i.to)) + pad32(1) + pad32(96) + pad32(d.length / 2) + padded; });
  let at = items.length * 32; const offs: string[] = [];
  for (const t of tuples) { offs.push(pad32(at)); at += t.length / 2; }
  return "0x82ad56cb" + pad32(32) + pad32(items.length) + offs.join("") + tuples.join("");
}

/** The (success, returnData) pairs of an aggregate3 answer, or null when it is not a well-formed answer for `count` calls. */
function decodeAggregate3(result: string, count: number): { ok: boolean; data: string }[] | null {
  if (!hexOk(result)) return null;
  const hexStr = result.slice(2), at = (byte: number): bigint | null => (byte >= 0 && byte * 2 + 64 <= hexStr.length ? BigInt("0x" + hexStr.slice(byte * 2, byte * 2 + 64)) : null);
  const arr = at(0); if (arr === null || arr > 1n << 20n) return null;
  const base = Number(arr), n = at(base);
  if (n === null || Number(n) !== count) return null;
  const out: { ok: boolean; data: string }[] = [];
  for (let i = 0; i < count; i++) {
    const rel = at(base + 32 + i * 32); if (rel === null || rel > 1n << 20n) return null;
    const tuple = base + 32 + Number(rel), ok = at(tuple), off = at(tuple + 32); if (ok === null || off === null || off > 1n << 20n) return null;
    const lenAt = tuple + Number(off), len = at(lenAt); if (len === null || len > 1n << 20n) return null;
    const start = (lenAt + 32) * 2, end = start + Number(len) * 2; if (end > hexStr.length) return null;
    out.push({ ok: ok === 1n, data: "0x" + hexStr.slice(start, end) });
  }
  return out;
}

function groupedCall(endpoint: string, to: string, data: string, block: string, urgent: boolean): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const key = endpoint + "|" + block;
    let g = pendingCalls.get(key);
    if (!g) pendingCalls.set(key, g = { endpoint, block, items: [], chars: 0, timer: null });
    g.items.push({ to, data, urgent, resolve, reject }); g.chars += data.length + 130;
    const flush = (): void => { if (g!.timer) clearTimeout(g!.timer); g!.timer = null; if (pendingCalls.get(key) === g) pendingCalls.delete(key); void sendGroup(g!.endpoint, g!.block, g!.items); };
    if (g.items.length >= MULTICALL_MAX_ITEMS || g.chars >= MULTICALL_MAX_CHARS) flush();
    else if (!g.timer) g.timer = setTimeout(flush, MULTICALL_WINDOW_MS);
  });
}

async function sendGroup(endpoint: string, block: string, items: PendingCall[]): Promise<void> {
  const alone = (list: PendingCall[]): void => { for (const it of list) rpcOnceDirect(endpoint, "eth_call", [{ to: it.to, data: it.data }, block], fetch, it.urgent).then(it.resolve, it.reject); };
  if (items.length === 1 || noMulticall.has(endpoint)) return alone(items);
  try {
    const raw = await rpcOnceDirect(endpoint, "eth_call", [{ to: MULTICALL3, data: encodeAggregate3(items) }, block], fetch, items.some(i => i.urgent));
    const decoded = typeof raw === "string" ? decodeAggregate3(raw, items.length) : null;
    if (!decoded) { if (typeof raw === "string" && /^0x0*$/.test(raw)) noMulticall.add(endpoint); return alone(items); }
    items.forEach((it, i) => { if (decoded[i].ok) it.resolve(decoded[i].data); else it.reject(new RevertedRpcError()); });
  } catch (error) {
    // A host that is busy or down answers every read of the group alike (each read is retried on its own by its caller); any other refusal of the aggregate is asked one by one.
    if (error instanceof TransientRpcError) for (const it of items) it.reject(error);
    else alone(items);
  }
}

async function rpcOnce(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch, urgent = false): Promise<unknown> {
  if (batching && method === "eth_call" && fetchImpl === globalThis.fetch) {
    const call = params[0] as { to?: unknown; data?: unknown; from?: unknown } | undefined, block = params[1];
    if (call && typeof call.to === "string" && typeof call.data === "string" && /^0x[0-9a-fA-F]{40}$/.test(call.to) && hexOk(call.data) && call.data.length >= 10 && Object.keys(call).every(k => k === "to" || k === "data") && typeof block === "string" && /^0x[0-9a-f]+$/.test(block)) return groupedCall(endpoint, call.to, call.data, block, urgent);
  }
  return rpcOnceDirect(endpoint, method, params, fetchImpl, urgent);
}

async function rpcOnceDirect(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch, urgent = false): Promise<unknown> {
  const release = await takeSlot(endpoint, urgent);
  const sentAt = Date.now();
  try {
    const value = await rpcOnceNow(endpoint, method, params, fetchImpl);
    noteRpcLatency(endpoint, Date.now() - sentAt);
    noteHostGood(endpoint);
    return value;
  } catch (error) {
    if (error instanceof RateLimitedRpcError) { hostStreak.set(endpoint, (hostStreak.get(endpoint) ?? 0) + 1); noteHostRefusal(endpoint, error.retryAfterMs); }
    throw error;
  } finally { release(); }
}

async function rpcOnceNow(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetchImpl(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (response.status === 429 || response.status >= 500) {
      noteRpcBusy(endpoint);
      const seconds = Number(response.headers?.get?.("retry-after"));
      const retryAfterMs = Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds * 1000, RPC_BAN_MAX_MS) : 0;
      if (retryAfterMs > RPC_LONG_BAN_MS) busyUntil.set(endpoint, Math.max(busyUntil.get(endpoint) ?? 0, Date.now() + retryAfterMs));
      if (response.status === 429) throw new RateLimitedRpcError(retryAfterMs);
      throw new TransientRpcError("V01_PRICE_RPC_BUSY");
    }
    const text = await response.text();
    // A host that refuses with 400, 401 or 403 (drpc and publicnode do under a burst) is asked last for a while, like one that answers 429; 402 is a used-up plan.
    if (response.status === 402) noteRpcBusy(endpoint, Date.now(), RPC_QUOTA_COOLDOWN_MS);
    else if (response.status === 400 || response.status === 401 || response.status === 403) noteRpcBusy(endpoint);
    if (!response.ok || text.length > MAX_RESPONSE_BYTES) throw new Error("V01_PRICE_RPC_FAILED");
    const body = JSON.parse(text) as { result?: unknown; error?: unknown };
    if (body.error !== undefined && isRevert(body.error)) throw new RevertedRpcError();
    if (body.error !== undefined && isQuota(body.error)) { noteRpcBusy(endpoint, Date.now(), RPC_QUOTA_COOLDOWN_MS); throw new Error("V01_PRICE_RPC_FAILED"); }
    if (body.error !== undefined && isRateLimit(body.error)) { noteRpcBusy(endpoint); throw new RateLimitedRpcError(); }
    if (body.error !== undefined || body.result === undefined) throw new Error("V01_PRICE_RPC_FAILED");
    return body.result;
  } catch (error) {
    if (error instanceof RevertedRpcError) throw error;
    if (error instanceof TransientRpcError) throw error;
    if ((error as Error)?.name === "AbortError" || error instanceof TypeError) throw new TransientRpcError("V01_PRICE_RPC_BUSY");
    throw new Error("V01_PRICE_RPC_FAILED");
  } finally { clearTimeout(timer); }
}

export const hex = (value: number) => "0x" + value.toString(16);

async function getLogs(endpoint: string, address: string, topic: string, from: number, to: number, fetchImpl: typeof fetch): Promise<RawLog[]> {
  const result = await rpc(endpoint, "eth_getLogs", [{ address, topics: [topic], fromBlock: hex(from), toBlock: hex(to) }], fetchImpl);
  if (!Array.isArray(result)) throw new Error("V01_PRICE_RPC_FAILED");
  return result as RawLog[];
}

/** Largest block span this host accepts for eth_getLogs (public hosts differ: 200 to 10,000+). */
async function probeSpan(endpoint: string, address: string, topic: string, head: number, fetchImpl: typeof fetch, spans: readonly number[] = SPANS): Promise<number> {
  for (const span of spans) {
    try { await getLogs(endpoint, address, topic, Math.max(0, head - span + 1), head, fetchImpl); return span; } catch { /* try a smaller span */ }
  }
  throw new Error("V01_PRICE_RPC_FAILED");
}

async function readLogs(endpoint: string, address: string, topic: string, from: number, to: number, span: number, fetchImpl: typeof fetch): Promise<RawLog[]> {
  const ranges: [number, number][] = [];
  for (let start = from; start <= to; start += span) ranges.push([start, Math.min(to, start + span - 1)]);
  const results: RawLog[][] = new Array(ranges.length);
  let next = 0;
  // At most six requests in flight per host.
  await Promise.all(Array.from({ length: Math.min(6, ranges.length) }, async () => {
    while (next < ranges.length) { const i = next++; results[i] = await withRetry(() => getLogs(endpoint, address, topic, ranges[i][0], ranges[i][1], fetchImpl)); }
  }));
  return results.flat();
}

/** Public hosts rate-limit bursts; retry a read twice with a short back-off before failing closed. */
async function withRetry<T>(read: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await read(); } catch (error) { if (attempt >= 2) throw error; await new Promise(r => setTimeout(r, 400 * (attempt + 1))); }
  }
}

/** 2-12 distinct public https hosts (the usual 2-4 limit is for a quorum; a log read may list spares). */
export function distinctEndpoints(values: readonly string[]): string[] {
  if (values.length < 2 || values.length > 12) throw new Error("DEPLOYMENT_RPC_QUORUM_INVALID");
  const endpoints = values.map(normalizePublicRpcEndpoint);
  const hosts = endpoints.map(e => new URL(e).hostname.toLowerCase());
  if (new Set(endpoints).size !== endpoints.length || new Set(hosts).size !== hosts.length) throw new Error("DEPLOYMENT_RPC_ENDPOINTS_NOT_INDEPENDENT");
  return endpoints;
}

export type AgreedLogWindow = { endpoints: string[]; logs: RawLog[]; head: number; headTime: number; fromBlock: number; fromTime?: number };

/** Reads one contract's events of one topic from 2-4 independent hosts; only identical results are accepted. */
export async function readAgreedLogs(input: { endpoints: readonly string[]; address: string; topic: string; withFromTime?: boolean; /** Read from this block on (a catch-up read): the window never starts earlier, and a short range skips the span probe. */ fromBlockMin?: number; /** With fromBlockMin: do not read the first block's time when the window starts exactly there. */ skipFromTimeAtMin?: boolean; fetchImpl?: typeof fetch }): Promise<AgreedLogWindow> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const listed = distinctEndpoints(input.endpoints);
  // Public hosts often refuse getLogs (archive limits, usage caps). Every listed host is probed, the
  // ones that fail are dropped, and the two with the largest spans are read; agreement stays two-host.
  const heads = await Promise.allSettled(listed.map(async endpoint => Number(BigInt(await rpc(endpoint, "eth_blockNumber", [], fetchImpl) as string))));
  const alive = listed.filter((_, i) => heads[i].status === "fulfilled");
  const head = Math.min(...heads.flatMap(h => (h.status === "fulfilled" ? [h.value] : []))) - CONFIRMATIONS;
  if (alive.length < 2 || !(head > 0)) throw new Error("V01_PRICE_RPC_FAILED");
  const need = input.fromBlockMin === undefined ? undefined : head - input.fromBlockMin + 1;
  if (need !== undefined && need <= 0) {
    // Nothing new since the caller's last block: only the head block's time is read.
    const b = await rpc(alive[0], "eth_getBlockByNumber", [hex(head), false], fetchImpl) as { timestamp?: string } | null;
    if (!b?.timestamp) throw new Error("V01_PRICE_RPC_FAILED");
    return { endpoints: alive, logs: [], head, headTime: Number(BigInt(b.timestamp)), fromBlock: head + 1 };
  }
  // A short catch-up range is read as it is; a longer one is probed with spans no wider than the range.
  const probeSpans = need === undefined || need >= SPANS[0] ? SPANS : [need, ...SPANS.filter(x => x < need)];
  const probes = need !== undefined && need <= SPANS[SPANS.length - 1] ? alive.map(() => ({ status: "fulfilled" as const, value: need })) : await Promise.allSettled(alive.map(endpoint => probeSpan(endpoint, input.address, input.topic, head, fetchImpl, probeSpans)));
  const working = alive.map((endpoint, i) => ({ endpoint, span: probes[i].status === "fulfilled" ? (probes[i] as PromiseFulfilledResult<number>).value : 0 })).filter(w => w.span > 0).sort((a, b) => b.span - a.span);
  if (working.length < 2) throw new Error("V01_PRICE_RPC_FAILED");
  // The two hosts read the same window; the smaller of their spans sets its length. Other working hosts stay as spares.
  // Hosts that refused getLogs stay listed after them: they may still answer eth_call when a chosen host cannot.
  // A host can pass the probe at the head yet refuse older ranges (archive limits): it is dropped and the next one stands in.
  let fromBlock = 0;
  let sets: RawLog[][] = [];
  let chosen: { endpoint: string; span: number }[] = [];
  for (;;) {
    chosen = working.slice(0, 2);
    if (chosen.length < 2) throw new Error("V01_PRICE_RPC_FAILED");
    const full = Math.min(MAX_WINDOW, Math.min(chosen[0].span, chosen[1].span) * MAX_REQUESTS_PER_HOST, need ?? MAX_WINDOW);
    // Some hosts answer recent ranges only: shrink the window until both hosts serve its oldest chunk.
    let failed: typeof chosen = [];
    let found = false;
    for (const size of [full, Math.floor(full / 4), Math.floor(full / 16), Math.floor(full / 64)]) {
      if (size < 1) break;
      const from = Math.max(0, head - size + 1);
      // A window that one request per host covers is read directly: a failing host is dropped by the read below.
      if (size <= Math.min(chosen[0].span, chosen[1].span)) { fromBlock = from; found = true; failed = []; break; }
      const tests = await Promise.allSettled(chosen.map(c => getLogs(c.endpoint, input.address, input.topic, from, Math.min(head, from + c.span - 1), fetchImpl)));
      failed = chosen.filter((_, i) => tests[i].status === "rejected");
      if (!failed.length) { fromBlock = from; found = true; break; }
    }
    if (!found) { if (!failed.length) throw new Error("V01_PRICE_RPC_FAILED"); for (const f of failed) working.splice(working.indexOf(f), 1); continue; }
    const reads = await Promise.allSettled(chosen.map(c => readLogs(c.endpoint, input.address, input.topic, fromBlock, head, c.span, fetchImpl)));
    if (reads.every(r => r.status === "fulfilled")) { sets = reads.map(r => (r as PromiseFulfilledResult<RawLog[]>).value); break; }
    for (const [i, r] of reads.entries()) if (r.status === "rejected") working.splice(working.indexOf(chosen[i]), 1);
  }
  // Hosts that did not read logs stay listed after the chosen two: they may still answer eth_call when a chosen host cannot.
  const endpoints = [...chosen.map(c => c.endpoint), ...alive.filter(e => !chosen.some(c => c.endpoint === e))];
  const block = await rpc(endpoints[0], "eth_getBlockByNumber", [hex(head), false], fetchImpl) as { timestamp?: string } | null;
  if (!block?.timestamp) throw new Error("V01_PRICE_RPC_FAILED");
  let fromTime: number | undefined;
  if (input.withFromTime && !(input.skipFromTimeAtMin && fromBlock === input.fromBlockMin)) {
    // The first block's time is read from two hosts that must agree, so chains with other block times date trades right.
    const [first] = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
      const b = await rpc(endpoint, "eth_getBlockByNumber", [hex(fromBlock), false], fetchImpl, spareLeft ? 0 : 2) as { timestamp?: string } | null;
      if (!b || typeof b.timestamp !== "string" || !/^0x[0-9a-f]+$/i.test(b.timestamp)) throw new Error("V01_PRICE_RPC_FAILED");
      return b.timestamp.toLowerCase();
    }, value => value);
    fromTime = Number(BigInt(first));
  }
  return { endpoints, logs: agreedLogs(sets), head, headTime: Number(BigInt(block.timestamp)), fromBlock, ...(fromTime === undefined ? {} : { fromTime }) };
}

/**
 * Two answers that agree (every host's, when fewer than two are listed). The first two listed hosts
 * are asked; a host that fails or answers malformed is replaced by the next listed one, so a third
 * host is a spare for a busy one, never a tie-breaker: any two answers that differ fail closed.
 */
export async function agreedAnswers<T>(endpoints: readonly string[], read: (endpoint: string, spareLeft: boolean) => Promise<T>, key: (value: T) => string): Promise<T[]> {
  const need = Math.min(2, endpoints.length);
  if (need === 0) throw new Error("V01_PRICE_RPC_FAILED");
  // Hosts that recently answered 429 go last (the order is otherwise kept), so a spare answers instead.
  const now = Date.now();
  // Among the others the host with the fewest reads running or queued comes first (listed order breaks ties), so a burst spreads over every
  // listed host instead of queueing on the first two; each read is still answered by two hosts that must agree.
  // Hosts that are all refusing come last, the one that has refused fewest reads in a row first: a host that has refused every read for minutes is
  // no better than one that refused a burst, and listed order alone kept asking it first and waiting out its back-off on every read.
  const known = endpoints.map(e => hostLatency.get(e)).filter((x): x is number => x !== undefined), slowest = known.length ? Math.max(1, Math.max(...known)) : 1;
  const order = [...endpoints.filter(e => !rpcBusy(e, now)).map((e, i) => ({ e, i, load: rpcExpectedWait(e, slowest) })).sort((x, y) => x.load - y.load || x.i - y.i).map(x => x.e), ...endpoints.filter(e => rpcBusy(e, now)).map((e, i) => ({ e, i, streak: rpcHostStreak(e) })).sort((x, y) => x.streak - y.streak || x.i - y.i).map(x => x.e)];
  const answers: T[] = [];
  const answered = new Set<string>();
  let reverts = 0;
  let next = 0;
  // First pass: a host that fails gives way to the next listed one at once.
  await Promise.all(Array.from({ length: need }, async () => {
    while (next < endpoints.length && answers.length + reverts < need) {
      const endpoint = order[next++];
      // A spare counts only while some host not yet asked is not itself refusing (a busy or banned host is no spare).
      const spare = order.slice(next).some(e => !rpcBusy(e, now));
      try { answers.push(await read(endpoint, spare)); answered.add(endpoint); return; }
      catch (error) { if (error instanceof RevertedRpcError) { reverts++; answered.add(endpoint); return; } /* the next listed host stands in */ }
    }
  }));
  // Second pass, only when the first fell short: each remaining host again, with the usual retries.
  for (const endpoint of order) {
    if (answers.length + reverts >= need) break;
    if (answered.has(endpoint)) continue;
    try { answers.push(await read(endpoint, false)); answered.add(endpoint); }
    catch (error) { if (error instanceof RevertedRpcError) { reverts++; answered.add(endpoint); } /* else fails closed below */ }
  }
  if (answers.length + reverts < need) throw new Error("V01_PRICE_RPC_FAILED");
  if (reverts && answers.length) {
    // A host that reverts where another answers may only be capped on gas: a quoter's try/catch turns a swap that runs out of gas into a plain revert (drpc does this on Polygon for large quotes).
    // That revert never outvotes an answer. The answer stands only if a listed host not asked yet gives the byte-identical one, so two hosts still agree on it; otherwise this fails closed.
    for (const endpoint of order) {
      if (answers.length >= 2) break;
      if (answered.has(endpoint)) continue;
      try { answers.push(await read(endpoint, false)); answered.add(endpoint); }
      catch (error) { if (error instanceof RevertedRpcError) answered.add(endpoint); /* a failing spare is skipped */ }
    }
    if (answers.length < 2 || answers.some(answer => key(answer) !== key(answers[0]))) throw new Error("V01_PRICE_RPC_DIVERGENCE");
    return answers;
  }
  if (reverts) throw new RevertedRpcError();
  if (answers.some(answer => key(answer) !== key(answers[0]))) throw new Error("V01_PRICE_RPC_DIVERGENCE");
  return answers;
}

/**
 * Identical block-pinned reads asked while another is in flight, or within AGREED_CALL_KEEP_MS of an agreed answer, share that
 * answer: the same two hosts were asked the same question at the same block. A failed read is forgotten, so the next ask reads again.
 */
export const AGREED_CALL_KEEP_MS = 20_000;
const AGREED_CALL_MAX = 4_000;
const agreedCalls = new WeakMap<typeof fetch, Map<string, { answer: Promise<string>; until: number }>>();

/** eth_call at a fixed block; two hosts' answers must be byte-identical. */
export function agreedCall(endpoints: readonly string[], to: string, data: string, block: number, fetchImpl: typeof fetch = fetch): Promise<string> {
  const urgent = urgentReadsActive();
  let memo = agreedCalls.get(fetchImpl);
  if (!memo) agreedCalls.set(fetchImpl, memo = new Map());
  const key = `${endpoints.join(",")}|${to.toLowerCase()}|${data.toLowerCase()}|${block}`;
  const hit = memo.get(key);
  if (hit && hit.until > Date.now()) return hit.answer;
  const answer = readAgreedCall(endpoints, to, data, block, fetchImpl, urgent);
  if (memo.size >= AGREED_CALL_MAX) for (const [k, v] of memo) if (v.until <= Date.now()) memo.delete(k);
  if (memo.size >= AGREED_CALL_MAX) memo.clear();
  const entry = { answer, until: Date.now() + AGREED_CALL_KEEP_MS };
  memo.set(key, entry);
  answer.catch(() => { if (memo!.get(key) === entry) memo!.delete(key); });
  return answer;
}

async function readAgreedCall(endpoints: readonly string[], to: string, data: string, block: number, fetchImpl: typeof fetch, urgent = false): Promise<string> {
  const [answer] = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
    const value = await rpc(endpoint, "eth_call", [{ to, data }, hex(block)], fetchImpl, spareLeft ? 0 : 2, urgent);
    if (typeof value !== "string" || !/^0x[0-9a-f]*$/i.test(value)) throw new Error("V01_PRICE_RPC_FAILED");
    return value.toLowerCase();
  }, value => value);
  return answer;
}

/** Reads recent Swap events from two independent public RPC hosts and prices them in JADE per AMBR. */
export async function readV01Market(input: { endpoints: readonly string[]; pool: string; ambr: string; jade: string; fetchImpl?: typeof fetch }): Promise<V01Market> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const window = await readAgreedLogs({ endpoints: input.endpoints, address: input.pool, topic: SWAP_TOPIC, fetchImpl });
  const trades = window.logs.map(log => tradeFromLog(log, input.ambr, input.jade, window.head, window.headTime)).filter((t): t is V01Trade => t !== null);
  const reserves = await agreedCall(window.endpoints, input.pool, "0x0902f1ac", window.head, fetchImpl);
  return { trades, lastPrice: spotPrice(reserves, input.ambr, input.jade), head: window.head, fromBlock: window.fromBlock };
}

/** Pool spot price in JADE per AMBR from getReserves(); token0 is the lower address. */
export function spotPrice(data: string, ambr: string, jade: string): number | null {
  if (!/^0x[0-9a-f]{128,}$/i.test(data)) return null;
  const r0 = word(data, 0), r1 = word(data, 1);
  if (r0 === 0n || r1 === 0n) return null;
  const ambrIsToken0 = BigInt(ambr) < BigInt(jade);
  const [rAmbr, rJade] = ambrIsToken0 ? [r0, r1] : [r1, r0];
  return units(rJade) / units(rAmbr);
}
