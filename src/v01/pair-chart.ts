// RealDEX pair chart (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, id } from "ethers";
import { agreedAnswers, agreedCall, distinctEndpoints, readAgreedLogs, rpc, toCandlesBy, type RawLog } from "./price-history";
import { parseV3Venues, type V3VenueSpec } from "./v3-route";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { ACROSS_CHAINS } from "./across";
import { parseMarketList } from "./uniswap-v2-market";
import { parseSolidlyVenues } from "./solidly-route";
import { parseWoofiVenues } from "./woofi-route";
import { parseV4Venues } from "./v4-route";
import { parseDodoVenues } from "./dodo-route";
import { parsePsmVenues } from "./psm-route";
import marketListExample from "./market-list.example.json";
import v3VenuesExample from "./v3-venues.example.json";
import solidlyVenuesExample from "./solidly-venues.example.json";
import woofiVenuesExample from "./woofi-venues.example.json";
import dodoVenuesExample from "./dodo-venues.example.json";
import psmVenuesExample from "./psm-venues.example.json";
import v4VenuesExample from "./v4-venues.example.json";

// A price chart for one token pair, read from the pair's Uniswap-V3-style pool Swap events. Two
// public RPC hosts are read and only what both return identically is used. No server, indexer
// or price API is involved.

export type ChartToken = { address: string; decimals: number };
export type ChartPool = { chainId: number; address: string; token0: string; token1: string; fee: number; venue: string };
export type ChartCandle = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type PairChart = { pool: ChartPool; candles: ChartCandle[]; intervalSeconds: number; fromTime: number; toTime: number; lastPrice: number | null; trades: number; /** Minute-gaps in the stored history (blocks that could not be read between two visits); 0 without a store. */ gaps: number; /** True when this read was merged into the store and saved. */ stored: boolean; /** "trades" = OHLC from Swap events; "oracle" = interval averages from the pool's observe(). */ source: "trades" | "oracle" };

export const V3_SWAP_TOPIC = id("Swap(address,address,int256,int256,uint160,uint128,int24)");
export const CHART_INTERVALS = [60, 300, 900, 3600, 14400, 86400] as const;
export const CHART_MAX_CANDLES = 72;
const CONFIRMATIONS = 2;
const ZERO = "0x0000000000000000000000000000000000000000";
const FACTORY = new Interface(["function getPool(address,address,uint24) view returns (address)"]);
const POOL = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function liquidity() view returns (uint128)", "function slot0() view returns (uint160,int24,uint16,uint16,uint16,uint8,bool)", "function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128)"]);
const ORACLE_LOOKBACKS = [86_400, 43_200, 21_600, 10_800, 3_600] as const;
/** A log window at least this long is charted from trades. */
export const CHART_MIN_TRADE_WINDOW = 21_600;
const Q96 = 2 ** 96;

const normalize = (value: string): string => {
  if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw new Error("CHART_ADDRESS_INVALID");
  return getAddress(value.toLowerCase()).toLowerCase();
};
const isWord = (value: string) => /^0x[0-9a-f]{64,}$/i.test(value);
const wordAt = (data: string, index: number) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("V01_PRICE_RPC_FAILED"); return "0x" + data.slice(2 + 24, 2 + 64).toLowerCase(); };
const isReverted = (error: unknown) => error instanceof Error && error.message === "V01_PRICE_RPC_REVERTED";

/** token1 per token0 in raw units, from sqrtPriceX96; null when the pool has no price. */
const rawPrice = (sqrtPriceX96: bigint): number | null => {
  if (sqrtPriceX96 <= 0n) return null;
  const root = Number(sqrtPriceX96) / Q96;
  const price = root * root;
  return Number.isFinite(price) && price > 0 ? price : null;
};

/** Price of base in quote (human units) from a pool's sqrtPriceX96. */
const humanPrice = (sqrtPriceX96: bigint, baseIsToken0: boolean, dec0: number, dec1: number): number | null => fromRaw(rawPrice(sqrtPriceX96), baseIsToken0, dec0, dec1);
const fromRaw = (raw: number | null, baseIsToken0: boolean, dec0: number, dec1: number): number | null => {
  if (raw === null || !Number.isFinite(raw) || raw <= 0) return null;
  const token1PerToken0 = raw * 10 ** (dec0 - dec1);
  const price = baseIsToken0 ? token1PerToken0 : 1 / token1PerToken0;
  return Number.isFinite(price) && price > 0 ? price : null;
};

/** Picks the V3 pool for the pair with the largest liquidity() among the chain's configured V3 venues and fee tiers; both hosts must agree on every read. null when the pair has no pool. */
export async function findChartPool(input: { chainId: number; endpoints: readonly string[]; tokenA: string; tokenB: string; v3Venues: readonly V3VenueSpec[]; fetchImpl?: typeof fetch }): Promise<ChartPool | null> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const endpoints = distinctEndpoints(input.endpoints);
  const a = normalize(input.tokenA), b = normalize(input.tokenB);
  if (a === b) throw new Error("CHART_PAIR_INVALID");
  const venues = input.v3Venues.filter(v => v.chainId === input.chainId);
  if (!venues.length) return null;
  const [chain] = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
    const value = await rpc(endpoint, "eth_chainId", [], fetchImpl, spareLeft ? 0 : 2);
    if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) throw new Error("V01_PRICE_RPC_FAILED");
    return BigInt(value);
  }, value => value.toString());
  if (chain !== BigInt(input.chainId)) throw new Error("CHART_CHAIN_MISMATCH");
  // Hosts may be a block apart, so the head is the lowest reported one less a few confirmations.
  const heads = await agreedAnswers(endpoints, async (endpoint, spareLeft) => {
    const value = await rpc(endpoint, "eth_blockNumber", [], fetchImpl, spareLeft ? 0 : 2);
    if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) throw new Error("V01_PRICE_RPC_FAILED");
    return Number(BigInt(value));
  }, () => "");
  const head = Math.min(...heads) - CONFIRMATIONS;
  if (!(head > 0)) throw new Error("V01_PRICE_RPC_FAILED");
  const [lo, hi] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  const candidates = venues.flatMap(venue => venue.feeTiers.map(fee => ({ venue, fee })));
  const found = await Promise.all(candidates.map(async ({ venue, fee }): Promise<(ChartPool & { liquidity: bigint }) | null> => {
    const call = (to: string, data: string) => agreedCall(endpoints, to, data, head, fetchImpl);
    let listed: string;
    try { listed = wordAddress(await call(normalize(venue.factory), FACTORY.encodeFunctionData("getPool", [a, b, fee]))); }
    catch (error) { if (isReverted(error)) return null; throw error; }
    if (listed === ZERO) return null;
    const [t0, t1, liq] = await Promise.all(["token0", "token1", "liquidity"].map(name => call(listed, POOL.encodeFunctionData(name))));
    if (wordAddress(t0) !== lo || wordAddress(t1) !== hi || !isWord(liq)) throw new Error("V3_IDENTITY_MISMATCH");
    const liquidity = wordAt(liq, 0);
    if (liquidity <= 0n) return null;
    return { chainId: input.chainId, address: listed, token0: lo, token1: hi, fee, venue: venue.label.split(" · ")[0], liquidity };
  }));
  let best: (ChartPool & { liquidity: bigint }) | null = null;
  for (const pool of found) if (pool && (!best || pool.liquidity > best.liquidity)) best = pool;
  if (!best) return null;
  const { liquidity: _liquidity, ...pool } = best;
  void _liquidity;
  return pool;
}

type SwapTrade = { time: number; price: number; volume: number };

/** One V3 Swap log as a trade: price of base in quote after the swap, volume in base units. */
function tradeFromV3Log(log: RawLog, pool: ChartPool, base: ChartToken, quote: ChartToken, time: number): SwapTrade | null {
  if (log.removed || log.topics?.[0]?.toLowerCase() !== V3_SWAP_TOPIC || log.topics.length !== 3 || !/^0x[0-9a-f]{320}$/i.test(log.data)) return null;
  const baseIsToken0 = base.address === pool.token0;
  const amount0 = BigInt.asIntN(256, wordAt(log.data, 0)), amount1 = BigInt.asIntN(256, wordAt(log.data, 1));
  const sqrtPrice = wordAt(log.data, 2);
  if (sqrtPrice >= 1n << 160n) return null;
  const price = humanPrice(sqrtPrice, baseIsToken0, baseIsToken0 ? base.decimals : quote.decimals, baseIsToken0 ? quote.decimals : base.decimals);
  if (price === null) return null;
  const baseAmount = baseIsToken0 ? amount0 : amount1;
  const volume = Number(baseAmount < 0n ? -baseAmount : baseAmount) / 10 ** base.decimals;
  return { time, price, volume };
}

// ---- Device history -------------------------------------------------------------------------

/** Where a page keeps chart history between visits (for example a wrapper around IndexedDB or localStorage). */
export type ChartStore = { get(key: string): Promise<string | null>; set(key: string, text: string): Promise<void>; keys?(): Promise<string[]>; delete?(key: string): Promise<void> };
/** [minuteStart, open, high, low, close, volume0]: price in token1 per token0 (human units), volume in token0. */
type Bucket = [number, number, number, number, number, number];
type ChartRecord = { v: 1; head: number; headTime: number; writtenAt: number; buckets: Bucket[]; gaps: [number, number][] };
export const CHART_KEY_PREFIX = "chart.v1:";
export const CHART_RETENTION_SECONDS = 7 * 86_400;
const MAX_BUCKETS = CHART_RETENTION_SECONDS / 60 + 120, MAX_GAPS = 500;
const chartKey = (pool: ChartPool) => CHART_KEY_PREFIX + pool.chainId + ":" + pool.address;
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Strict load: anything that is not exactly a version-1 record is treated as no record. */
export function parseChartRecord(text: string | null): ChartRecord | null {
  if (typeof text !== "string") return null;
  try {
    const r = JSON.parse(text) as Record<string, unknown>;
    if (!r || typeof r !== "object" || Array.isArray(r) || r.v !== 1) return null;
    const keys = Object.keys(r);
    if (keys.length !== 6 || ["v", "head", "headTime", "writtenAt", "buckets", "gaps"].some(k => !keys.includes(k))) return null;
    if (!Number.isSafeInteger(r.head) || (r.head as number) < 0 || !Number.isSafeInteger(r.headTime) || (r.headTime as number) <= 0 || !num(r.writtenAt)) return null;
    if (!Array.isArray(r.buckets) || r.buckets.length > MAX_BUCKETS || !Array.isArray(r.gaps) || r.gaps.length > MAX_GAPS) return null;
    let last = -1;
    for (const b of r.buckets as unknown[]) {
      if (!Array.isArray(b) || b.length !== 6 || !b.every(num)) return null;
      const [t, o, h, l, c, vol] = b as number[];
      if (!Number.isInteger(t) || t % 60 !== 0 || t <= last || o <= 0 || h <= 0 || l <= 0 || c <= 0 || h < l || h < o || h < c || l > o || l > c || vol < 0) return null;
      last = t;
    }
    for (const g of r.gaps as unknown[]) if (!Array.isArray(g) || g.length !== 2 || !Number.isInteger(g[0]) || !Number.isInteger(g[1]) || g[0] > g[1]) return null;
    return r as unknown as ChartRecord;
  } catch { return null; }
}

/** Deletes the least recently written chart records beyond `keep`. A no-op when the store cannot list or delete. */
export async function pruneChartStore(store: ChartStore, keep = 8): Promise<number> {
  if (!store.keys || !store.delete) return 0;
  const keys = (await store.keys()).filter(k => k.startsWith(CHART_KEY_PREFIX));
  const rows = await Promise.all(keys.map(async key => {
    let at = 0;
    try { at = parseChartRecord(await store.get(key))?.writtenAt ?? 0; } catch { /* unreadable: oldest */ }
    return { key, at };
  }));
  rows.sort((a, b) => b.at - a.at);
  const drop = rows.slice(Math.max(0, keep));
  for (const row of drop) await store.delete(row.key);
  return drop.length;
}

type PoolTrade = { time: number; price: number; volume0: number };
/** One V3 Swap log in the pool's own orientation: token1 per token0 and token0 volume (human units). */
function poolTradeFromLog(log: RawLog, dec0: number, dec1: number, time: number): PoolTrade | null {
  if (log.removed || log.topics?.[0]?.toLowerCase() !== V3_SWAP_TOPIC || log.topics.length !== 3 || !/^0x[0-9a-f]{320}$/i.test(log.data)) return null;
  const sqrtPrice = wordAt(log.data, 2);
  if (sqrtPrice >= 1n << 160n) return null;
  const price = fromRaw(rawPrice(sqrtPrice), true, dec0, dec1);
  if (price === null) return null;
  const amount0 = BigInt.asIntN(256, wordAt(log.data, 0));
  return { time, price, volume0: Number(amount0 < 0n ? -amount0 : amount0) / 10 ** dec0 };
}

/** Folds new trades into the minute buckets. New blocks are strictly newer than the stored head, so a trade only adds to its minute. */
export function mergeTrades(buckets: readonly Bucket[], trades: readonly PoolTrade[]): Bucket[] {
  const byMinute = new Map<number, Bucket>(buckets.map(b => [b[0], [...b] as Bucket]));
  for (const t of trades) {
    const minute = Math.floor(t.time / 60) * 60;
    const b = byMinute.get(minute);
    if (b) { b[2] = Math.max(b[2], t.price); b[3] = Math.min(b[3], t.price); b[4] = t.price; b[5] += t.volume0; }
    else byMinute.set(minute, [minute, t.price, t.price, t.price, t.price, t.volume0]);
  }
  return [...byMinute.values()].sort((a, b) => a[0] - b[0]);
}

/** Candles of base in quote from stored buckets, regrouped to `interval`. Inverting swaps high and low; base-unit volume for a token1 base is token0 volume times the bucket's close. */
export function candlesFromBuckets(buckets: readonly Bucket[], interval: number, baseIsToken0: boolean): ChartCandle[] {
  const candles: ChartCandle[] = [];
  for (const [minute, o0, h0, l0, c0, v0] of buckets) {
    const [o, h, l, c] = baseIsToken0 ? [o0, h0, l0, c0] : [1 / o0, 1 / l0, 1 / h0, 1 / c0];
    const volume = baseIsToken0 ? v0 : v0 * c0;
    const time = Math.floor(minute / interval) * interval;
    const last = candles[candles.length - 1];
    if (last && last.time === time) { last.high = Math.max(last.high, h); last.low = Math.min(last.low, l); last.close = c; last.volume += volume; }
    else { const open = last ? last.close : o; candles.push({ time, open, high: Math.max(h, open), low: Math.min(l, open), close: c, volume }); }
  }
  return candles;
}

async function readStoredChart(input: { endpoints: readonly string[]; pool: ChartPool; base: ChartToken; quote: ChartToken; store: ChartStore; fetchImpl: typeof fetch }): Promise<PairChart> {
  const { pool, base, quote, store, fetchImpl } = input;
  const baseIsToken0 = base.address === pool.token0;
  const [dec0, dec1] = baseIsToken0 ? [base.decimals, quote.decimals] : [quote.decimals, base.decimals];
  const key = chartKey(pool);
  let record: ChartRecord | null = null;
  try { record = parseChartRecord(await store.get(key)); } catch { /* an unreadable store is an empty one */ }
  const window = await readAgreedLogs({ endpoints: input.endpoints, address: pool.address, topic: V3_SWAP_TOPIC, withFromTime: true, ...(record ? { fromBlockMin: record.head + 1, skipFromTimeAtMin: true } : {}), fetchImpl });
  const advanced = !record || window.head > record.head;
  const head = advanced ? window.head : record!.head, headTime = advanced ? window.headTime : record!.headTime;
  let buckets = record?.buckets ?? [];
  let gaps = record?.gaps ?? [];
  let newTrades = 0;
  if (advanced) {
    // Dating: from the stored head when the new blocks follow it directly, otherwise from the window's own first block.
    const contiguous = !!record && window.fromBlock === record.head + 1;
    const anchorBlock = contiguous ? record!.head : window.fromBlock;
    const anchorTime = contiguous ? record!.headTime : (window.fromTime ?? window.headTime);
    if (record && !contiguous) gaps = [...gaps, [Math.floor(record.headTime / 60) * 60, Math.floor(anchorTime / 60) * 60]];
    const span = window.head - anchorBlock;
    const timeOf = (block: number) => span > 0 ? anchorTime + ((block - anchorBlock) * (window.headTime - anchorTime)) / span : window.headTime;
    const trades = window.logs.map(log => poolTradeFromLog(log, dec0, dec1, timeOf(Number(BigInt(log.blockNumber))))).filter((t): t is PoolTrade => t !== null);
    buckets = mergeTrades(buckets, trades);
    newTrades = trades.length;
  }
  const cutoff = Math.floor((headTime - CHART_RETENTION_SECONDS) / 60) * 60;
  buckets = buckets.filter(b => b[0] >= cutoff);
  gaps = gaps.filter(g => g[1] >= cutoff);
  let stored = false;
  try { await store.set(key, JSON.stringify({ v: 1, head, headTime, writtenAt: Date.now(), buckets, gaps } satisfies ChartRecord)); stored = true; } catch { /* the store is a convenience */ }
  const fromTime = buckets.length ? buckets[0][0] : headTime;
  const storedSpan = headTime - fromTime;
  const slot0 = await agreedCall(window.endpoints, pool.address, POOL.encodeFunctionData("slot0"), window.head, fetchImpl);
  if (!isWord(slot0)) throw new Error("V01_PRICE_RPC_FAILED");
  const lastPrice = humanPrice(wordAt(slot0, 0), baseIsToken0, dec0, dec1);
  // The oracle is asked only when the stored history is short; with 24 h or more stored it is skipped entirely.
  const lookback = storedSpan >= 86_400 ? 0 : await oracleLookback(window.endpoints, pool.address, window.head, storedSpan, fetchImpl);
  if (lookback > storedSpan) {
    const oracle = await readOracleCandles(window.endpoints, pool.address, window.head, window.headTime, lookback, baseIsToken0, dec0, dec1, fetchImpl);
    return { pool, ...oracle, lastPrice, trades: 0, source: "oracle", gaps: gaps.length, stored };
  }
  const intervalSeconds = chooseInterval(storedSpan);
  return { pool, candles: candlesFromBuckets(buckets, intervalSeconds, baseIsToken0), intervalSeconds, fromTime, toTime: headTime, lastPrice, trades: newTrades, source: "trades", gaps: gaps.length, stored };
}

/** The longest look-back (seconds) the pool's observe() answers, when it beats a log window of `logSeconds`; 0 when trades should be used. Both hosts must agree on every answer. */
async function oracleLookback(endpoints: readonly string[], pool: string, head: number, logSeconds: number, fetchImpl: typeof fetch): Promise<number> {
  if (logSeconds >= CHART_MIN_TRADE_WINDOW) return 0;
  for (const seconds of ORACLE_LOOKBACKS) {
    if (seconds <= logSeconds) break;
    try { await agreedCall(endpoints, pool, POOL.encodeFunctionData("observe", [[seconds, 0]]), head, fetchImpl); return seconds; }
    catch (error) { if (!isReverted(error)) throw error; }
  }
  return 0;
}

/** Interval averages from one observe() call: price = 1.0001^(average tick). */
async function readOracleCandles(endpoints: readonly string[], pool: string, head: number, headTime: number, lookback: number, baseIsToken0: boolean, dec0: number, dec1: number, fetchImpl: typeof fetch): Promise<{ candles: ChartCandle[]; intervalSeconds: number; fromTime: number; toTime: number }> {
  const intervalSeconds = chooseInterval(lookback);
  const count = Math.floor(lookback / intervalSeconds);
  const ago = Array.from({ length: count + 1 }, (_, i) => (count - i) * intervalSeconds);
  const raw = await agreedCall(endpoints, pool, POOL.encodeFunctionData("observe", [ago]), head, fetchImpl);
  let cumulatives: bigint[];
  try { cumulatives = (POOL.decodeFunctionResult("observe", raw)[0] as bigint[]).map(BigInt); } catch { throw new Error("V01_PRICE_RPC_FAILED"); }
  if (cumulatives.length !== ago.length) throw new Error("V01_PRICE_RPC_FAILED");
  const averages: number[] = [];
  for (let i = 0; i < count; i++) {
    const price = fromRaw(1.0001 ** (Number(cumulatives[i + 1] - cumulatives[i]) / intervalSeconds), baseIsToken0, dec0, dec1);
    if (price === null) throw new Error("V01_PRICE_RPC_FAILED");
    averages.push(price);
  }
  const fromTime = headTime - count * intervalSeconds;
  const candles = averages.map((close, i): ChartCandle => {
    const open = i === 0 ? close : averages[i - 1];
    return { time: fromTime + i * intervalSeconds, open, high: Math.max(open, close), low: Math.min(open, close), close, volume: 0 };
  });
  return { candles, intervalSeconds, fromTime, toTime: headTime };
}

/** RPC URLs that every config in this library lists for a chain (CCTP, Across, V2/V3/Solidly/WOOFi/V4/DODO/PSM lists). They are the same hosts the desktop bundle allows, and no others are added. */
export function chartEndpoints(chainId: number): string[] {
  const lists: { chainId: number; rpcs: readonly string[] }[] = [
    ...Object.entries(CCTP_V2_CHAINS).map(([id, c]) => ({ chainId: Number(id), rpcs: c.rpcs })),
    ...Object.entries(ACROSS_CHAINS).map(([id, c]) => ({ chainId: Number(id), rpcs: c.rpcs })),
    ...parseMarketList(marketListExample), ...parseV3Venues(v3VenuesExample), ...parseSolidlyVenues(solidlyVenuesExample),
    ...parseWoofiVenues(woofiVenuesExample), ...parseV4Venues(v4VenuesExample), ...parseDodoVenues(dodoVenuesExample), ...parsePsmVenues(psmVenuesExample),
  ];
  const allowed = new Set(lists.flatMap(l => l.rpcs));
  const seen = new Set<string>(), out: string[] = [];
  for (const list of lists) {
    if (list.chainId !== chainId) continue;
    for (const url of list.rpcs) {
      const key = url.replace(/\/+$/, "");
      if (!allowed.has(url) || seen.has(key)) continue;
      seen.add(key); out.push(url);
    }
  }
  return out;
}

/** The smallest of the fixed intervals that shows the window in at most CHART_MAX_CANDLES candles. */
export function chooseInterval(seconds: number): number {
  for (const interval of CHART_INTERVALS) if (Math.ceil(Math.max(0, seconds) / interval) <= CHART_MAX_CANDLES) return interval;
  return CHART_INTERVALS[CHART_INTERVALS.length - 1];
}

/** Candles of the price of `base` in units of `quote` (human units, decimals applied), volume in base units. */
export async function readPairChart(input: { endpoints: readonly string[]; pool: ChartPool; base: ChartToken; quote: ChartToken; store?: ChartStore; fetchImpl?: typeof fetch }): Promise<PairChart> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const pool: ChartPool = { ...input.pool, address: normalize(input.pool.address), token0: normalize(input.pool.token0), token1: normalize(input.pool.token1) };
  const base: ChartToken = { address: normalize(input.base.address), decimals: input.base.decimals };
  const quote: ChartToken = { address: normalize(input.quote.address), decimals: input.quote.decimals };
  for (const d of [base.decimals, quote.decimals]) if (!Number.isInteger(d) || d < 0 || d > 36) throw new Error("CHART_DECIMALS_INVALID");
  const tokens = [pool.token0, pool.token1];
  if (base.address === quote.address || !tokens.includes(base.address) || !tokens.includes(quote.address)) throw new Error("CHART_PAIR_INVALID");
  if (input.store) return readStoredChart({ endpoints: input.endpoints, pool, base, quote, store: input.store, fetchImpl });
  const window = await readAgreedLogs({ endpoints: input.endpoints, address: pool.address, topic: V3_SWAP_TOPIC, withFromTime: true, fetchImpl });
  const fromTime = window.fromTime ?? window.headTime, toTime = window.headTime;
  const span = window.head - window.fromBlock;
  // Block times differ by chain, so each log is dated by its place between the window's two agreed block times.
  const timeOf = (block: number) => span > 0 ? fromTime + ((block - window.fromBlock) * (toTime - fromTime)) / span : toTime;
  const trades = window.logs
    .map(log => tradeFromV3Log(log, pool, base, quote, timeOf(Number(BigInt(log.blockNumber)))))
    .filter((t): t is SwapTrade => t !== null);
  const intervalSeconds = chooseInterval(toTime - fromTime);
  const baseIsToken0 = base.address === pool.token0;
  const [dec0, dec1] = baseIsToken0 ? [base.decimals, quote.decimals] : [quote.decimals, base.decimals];
  const lookback = await oracleLookback(window.endpoints, pool.address, window.head, toTime - fromTime, fetchImpl);
  const slot0 = await agreedCall(window.endpoints, pool.address, POOL.encodeFunctionData("slot0"), window.head, fetchImpl);
  if (!isWord(slot0)) throw new Error("V01_PRICE_RPC_FAILED");
  const lastPrice = humanPrice(wordAt(slot0, 0), baseIsToken0, dec0, dec1);
  if (lookback > toTime - fromTime) {
    const oracle = await readOracleCandles(window.endpoints, pool.address, window.head, window.headTime, lookback, baseIsToken0, dec0, dec1, fetchImpl);
    return { pool, ...oracle, lastPrice, trades: 0, source: "oracle", gaps: 0, stored: false };
  }
  return { pool, candles: toCandlesBy(trades, intervalSeconds, t => t.volume), intervalSeconds, fromTime, toTime, lastPrice, trades: trades.length, source: "trades", gaps: 0, stored: false };
}
