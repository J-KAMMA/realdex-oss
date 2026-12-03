import { id } from "ethers";
import { normalizePublicRpcEndpoint } from "../release/evm-json-rpc-reader";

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
const STABLE_SELECTORS = new Set(["0x0dfe1681", "0xd21220a7", "0xddca3f43", "0xc45a0155", "0x313ce567", "0x1698ee82", "0xe6a43905"]);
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

export async function rpc(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch = fetch, retries = 2): Promise<unknown> {
  const key = stableKey(endpoint, method, params);
  if (!key) return rpcFresh(endpoint, method, params, fetchImpl, retries);
  let kept = stableAnswers.get(fetchImpl);
  if (!kept) stableAnswers.set(fetchImpl, kept = new Map());
  const hit = kept.get(key);
  if (hit && hit.until > Date.now()) return hit.value;
  const usesStore = stableStore !== null && fetchImpl === globalThis.fetch;
  if (usesStore) { const saved = storedAnswers().get(key); if (saved && saved.until > Date.now()) { kept.set(key, saved); return saved.value; } }
  const value = await rpcFresh(endpoint, method, params, fetchImpl, retries);
  if (typeof value === "string" && !/^0x0*$/i.test(value)) {
    if (kept.size >= STABLE_MAX) kept.clear();
    const until = Date.now() + RPC_STABLE_TTL_MS;
    kept.set(key, { value, until });
    if (usesStore && /^0x[0-9a-f]{1,128}$/i.test(value)) keepStored(key, value, until);
  }
  return value;
}

async function rpcFresh(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch, retries: number): Promise<unknown> {
  // Free public hosts answer bursts with 429 or 5xx. Retry those (and network errors)
  // twice with back-off; any other refusal, such as a block-range limit, fails at once.
  for (let attempt = 0; ; attempt++) {
    try { return await rpcOnce(endpoint, method, params, fetchImpl); }
    catch (error) {
      if (error instanceof RevertedRpcError) throw error;
      if (!(error instanceof TransientRpcError) || attempt >= retries) throw new Error("V01_PRICE_RPC_FAILED");
      await new Promise(resolve => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
}

class TransientRpcError extends Error {}
/** The node ran the call and it reverted: an answer about the chain, unlike a failed read. */
class RevertedRpcError extends Error { constructor() { super("V01_PRICE_RPC_REVERTED"); } }
const isRevert = (error: unknown): boolean => { const e = error as { code?: unknown; message?: unknown } | null; return !!e && typeof e === "object" && (e.code === 3 || /revert/i.test(String(e.message ?? ""))); };
/** A read that could not be made or agreed on (as opposed to a call that reverted, or a value that was read). */
export const isRpcReadFailure = (error: unknown): boolean => error instanceof Error && (error.message === "V01_PRICE_RPC_FAILED" || error.message === "V01_PRICE_RPC_DIVERGENCE");

/** A host that answered 429 or 5xx is asked last for this long, so a listed spare answers first. */
export const RPC_BUSY_COOLDOWN_MS = 60_000;
const busyUntil = new Map<string, number>();
/** Records that a host refused a read because it was busy. */
export const noteRpcBusy = (endpoint: string, now = Date.now()): void => { busyUntil.set(endpoint, now + RPC_BUSY_COOLDOWN_MS); };
const rpcBusy = (endpoint: string, now = Date.now()): boolean => (busyUntil.get(endpoint) ?? 0) > now;

async function rpcOnce(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetchImpl(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    if (response.status === 429 || response.status >= 500) { noteRpcBusy(endpoint); throw new TransientRpcError("V01_PRICE_RPC_BUSY"); }
    const text = await response.text();
    if (!response.ok || text.length > MAX_RESPONSE_BYTES) throw new Error("V01_PRICE_RPC_FAILED");
    const body = JSON.parse(text) as { result?: unknown; error?: unknown };
    if (body.error !== undefined && isRevert(body.error)) throw new RevertedRpcError();
    if (body.error !== undefined || body.result === undefined) throw new Error("V01_PRICE_RPC_FAILED");
    return body.result;
  } catch (error) {
    if (error instanceof RevertedRpcError) throw error;
    if (error instanceof TransientRpcError || (error as Error)?.name === "AbortError" || error instanceof TypeError) throw new TransientRpcError("V01_PRICE_RPC_BUSY");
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
  const order = [...endpoints.filter(e => !rpcBusy(e, now)), ...endpoints.filter(e => rpcBusy(e, now))];
  const answers: T[] = [];
  const answered = new Set<string>();
  let reverts = 0;
  let next = 0;
  // First pass: a host that fails gives way to the next listed one at once.
  await Promise.all(Array.from({ length: need }, async () => {
    while (next < endpoints.length && answers.length + reverts < need) {
      const endpoint = order[next++];
      try { answers.push(await read(endpoint, next < order.length)); answered.add(endpoint); return; }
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
  if (reverts && answers.length) throw new Error("V01_PRICE_RPC_DIVERGENCE");
  if (reverts) throw new RevertedRpcError();
  if (answers.some(answer => key(answer) !== key(answers[0]))) throw new Error("V01_PRICE_RPC_DIVERGENCE");
  return answers;
}

/** eth_call at a fixed block; two hosts' answers must be byte-identical. */
export async function agreedCall(endpoints: readonly string[], to: string, data: string, block: number, fetchImpl: typeof fetch = fetch): Promise<string> {
  const [answer] = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
    const value = await rpc(endpoint, "eth_call", [{ to, data }, hex(block)], fetchImpl, spareLeft ? 0 : 2);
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
