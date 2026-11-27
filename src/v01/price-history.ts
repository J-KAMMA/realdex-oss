import { id } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "../release/evm-json-rpc-reader";

// Read-only price history for the fixed v0.1 pool, built from the pool's own
// Swap events. No operator, indexer or price API is involved: two independent
// public RPC hosts are read and only the logs both of them return are used.

export const SWAP_TOPIC = id("Swap(address,address,uint256,uint256,address)");
export const BASE_BLOCK_SECONDS = 2;
const SPANS = [10_000, 2_000, 200] as const;
const MAX_REQUESTS_PER_HOST = 30;
const MAX_WINDOW = 60_000;
const CONFIRMATIONS = 2;
const MAX_RESPONSE_BYTES = 2_000_000;

export type V01Trade = { block: number; logIndex: number; tx: string; time: number; price: number; volumeAmbr: number; side: "buy" | "sell" };
export type V01Candle = { time: number; open: number; high: number; low: number; close: number; volume: number };
export type V01Market = { trades: V01Trade[]; lastPrice: number | null; head: number; fromBlock: number };

type RawLog = { blockNumber: string; logIndex: string; transactionHash: string; topics: string[]; data: string; removed?: boolean };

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
  const candles: V01Candle[] = [];
  for (const trade of trades) {
    const time = Math.floor(trade.time / intervalSeconds) * intervalSeconds;
    const last = candles[candles.length - 1];
    if (last && last.time === time) {
      last.high = Math.max(last.high, trade.price); last.low = Math.min(last.low, trade.price);
      last.close = trade.price; last.volume += trade.volumeAmbr;
    } else candles.push({ time, open: last ? last.close : trade.price, high: Math.max(trade.price, last?.close ?? trade.price), low: Math.min(trade.price, last?.close ?? trade.price), close: trade.price, volume: trade.volumeAmbr });
  }
  return candles;
}

async function rpc(endpoint: string, method: string, params: unknown[], fetchImpl: typeof fetch): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetchImpl(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
    const text = await response.text();
    if (!response.ok || text.length > MAX_RESPONSE_BYTES) throw new Error("V01_PRICE_RPC_FAILED");
    const body = JSON.parse(text) as { result?: unknown; error?: unknown };
    if (body.error !== undefined || body.result === undefined) throw new Error("V01_PRICE_RPC_FAILED");
    return body.result;
  } catch { throw new Error("V01_PRICE_RPC_FAILED"); } finally { clearTimeout(timer); }
}

const hex = (value: number) => "0x" + value.toString(16);

async function getLogs(endpoint: string, pool: string, from: number, to: number, fetchImpl: typeof fetch): Promise<RawLog[]> {
  const result = await rpc(endpoint, "eth_getLogs", [{ address: pool, topics: [SWAP_TOPIC], fromBlock: hex(from), toBlock: hex(to) }], fetchImpl);
  if (!Array.isArray(result)) throw new Error("V01_PRICE_RPC_FAILED");
  return result as RawLog[];
}

/** Largest block span this host accepts for eth_getLogs (public hosts differ: 200 to 10,000+). */
async function probeSpan(endpoint: string, pool: string, head: number, fetchImpl: typeof fetch): Promise<number> {
  for (const span of SPANS) {
    try { await getLogs(endpoint, pool, Math.max(0, head - span + 1), head, fetchImpl); return span; } catch { /* try a smaller span */ }
  }
  throw new Error("V01_PRICE_RPC_FAILED");
}

async function readLogs(endpoint: string, pool: string, from: number, to: number, span: number, fetchImpl: typeof fetch): Promise<RawLog[]> {
  const ranges: [number, number][] = [];
  for (let start = from; start <= to; start += span) ranges.push([start, Math.min(to, start + span - 1)]);
  const results: RawLog[][] = new Array(ranges.length);
  let next = 0;
  // At most six requests in flight per host.
  await Promise.all(Array.from({ length: Math.min(6, ranges.length) }, async () => {
    while (next < ranges.length) { const i = next++; results[i] = await getLogs(endpoint, pool, ranges[i][0], ranges[i][1], fetchImpl); }
  }));
  return results.flat();
}

/** Reads recent Swap events from two independent public RPC hosts and prices them in JADE per AMBR. */
export async function readV01Market(input: { endpoints: readonly string[]; pool: string; ambr: string; jade: string; fetchImpl?: typeof fetch }): Promise<V01Market> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const endpoints = assertDistinctPublicRpcEndpoints(input.endpoints);
  const heads = await Promise.all(endpoints.map(async endpoint => Number(BigInt(await rpc(endpoint, "eth_blockNumber", [], fetchImpl) as string))));
  const head = Math.min(...heads) - CONFIRMATIONS;
  if (!(head > 0)) throw new Error("V01_PRICE_RPC_FAILED");
  const spans = await Promise.all(endpoints.map(endpoint => probeSpan(endpoint, input.pool, head, fetchImpl)));
  // Every host reads the same window; the host with the smallest span sets its length.
  const fromBlock = Math.max(0, head - Math.min(MAX_WINDOW, Math.min(...spans) * MAX_REQUESTS_PER_HOST) + 1);
  const block = await rpc(endpoints[0], "eth_getBlockByNumber", [hex(head), false], fetchImpl) as { timestamp?: string } | null;
  if (!block?.timestamp) throw new Error("V01_PRICE_RPC_FAILED");
  const headTime = Number(BigInt(block.timestamp));
  const sets = await Promise.all(endpoints.map((endpoint, i) => readLogs(endpoint, input.pool, fromBlock, head, spans[i], fetchImpl)));
  const trades = agreedLogs(sets).map(log => tradeFromLog(log, input.ambr, input.jade, head, headTime)).filter((t): t is V01Trade => t !== null);
  const reserves = await Promise.all(endpoints.map(endpoint => rpc(endpoint, "eth_call", [{ to: input.pool, data: "0x0902f1ac" }, hex(head)], fetchImpl)));
  if (reserves.some(value => typeof value !== "string" || value.toLowerCase() !== String(reserves[0]).toLowerCase())) throw new Error("V01_PRICE_RPC_DIVERGENCE");
  return { trades, lastPrice: spotPrice(reserves[0] as string, input.ambr, input.jade), head, fromBlock };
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
