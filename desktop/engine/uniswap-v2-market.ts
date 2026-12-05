// Ported from J-KAMMA/realdex-oss src/v01/uniswap-v2-market.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { getAddress, id } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { agreedAnswers, agreedCall, readAgreedLogs, rpc, type AgreedLogWindow, type RawLog, type V01Market, type V01Trade } from "./price-history";

// Read-only market view for an existing Uniswap V2-style pair. Nothing here signs,
// approves or swaps. The market list is the user's own file; the repository ships
// only an example. A pair is shown only after every host agrees that the listed
// factory maps the two listed tokens to exactly this pair, with the listed decimals.

export const V2_SWAP_TOPIC = id("Swap(address,uint256,uint256,uint256,uint256,address)");
export const MARKET_LIST_SCHEMA = "realdex.market-list.v1";
export const MARKET_LIST_SCHEMA_V2 = "realdex.market-list.v2";
export const DEFAULT_FEE_BPS = 30;
const MAX_MARKETS = 60;
const ENTRY_KEYS = ["id", "label", "kind", "chainId", "blockSeconds", "rpcs", "factory", "pair", "base", "quote"] as const;

export type MarketToken = { symbol: string; address: string; decimals: number };
export type V2MarketSpec = { id: string; label: string; kind: "uniswap-v2"; chainId: number; blockSeconds: number; rpcs: string[]; factory: string; pair: string; base: MarketToken; quote: MarketToken; router: string | null; feeBps: number;
  /** false: the pair is searched and quoted as a route but its tokens are not offered as middle tokens for other venues' two-hop paths (a token only this pair lists, such as JOE or GMX, leads nowhere else). Omitted means true. */
  middle?: false };

function strict(value: unknown, keys: readonly string[], code: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
  const item = value as Record<string, unknown>;
  if (Object.keys(item).length !== keys.length || keys.some(key => !(key in item))) throw new Error(code);
  return item;
}
const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("MARKET_LIST_ADDRESS_INVALID"); } };

function token(value: unknown): MarketToken {
  const item = strict(value, ["symbol", "address", "decimals"], "MARKET_LIST_TOKEN_INVALID");
  if (typeof item.symbol !== "string" || !/^[A-Za-z0-9.]{1,12}$/.test(item.symbol) || !Number.isInteger(item.decimals) || (item.decimals as number) < 0 || (item.decimals as number) > 36) throw new Error("MARKET_LIST_TOKEN_INVALID");
  return { symbol: item.symbol, address: address(item.address), decimals: item.decimals as number };
}

/** Entry keys: v1 is exactly the base set; v2 may add only `router` and `feeBps`. Anything else is refused. */
function entry(value: unknown, v2: boolean): Record<string, unknown> {
  if (!v2) return strict(value, ENTRY_KEYS, "MARKET_LIST_ENTRY_INVALID");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("MARKET_LIST_ENTRY_INVALID");
  const item = value as Record<string, unknown>;
  const keys = Object.keys(item);
  if (keys.some(key => !(ENTRY_KEYS as readonly string[]).includes(key) && key !== "router" && key !== "feeBps" && key !== "middle") || ENTRY_KEYS.some(key => !(key in item))) throw new Error("MARKET_LIST_ENTRY_INVALID");
  return item;
}

/** Validates a user-supplied market list (v1 or v2). Unknown fields, kinds or shapes are refused. */
export function parseMarketList(input: unknown): V2MarketSpec[] {
  const list = strict(input, ["schema", "markets"], "MARKET_LIST_INVALID");
  const v2 = list.schema === MARKET_LIST_SCHEMA_V2;
  if ((list.schema !== MARKET_LIST_SCHEMA && !v2) || !Array.isArray(list.markets) || list.markets.length < 1 || list.markets.length > MAX_MARKETS) throw new Error("MARKET_LIST_INVALID");
  const markets = list.markets.map((value): V2MarketSpec => {
    const item = entry(value, v2);
    if (item.kind !== "uniswap-v2") throw new Error("MARKET_LIST_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("MARKET_LIST_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0 || typeof item.blockSeconds !== "number" || !(item.blockSeconds > 0 && item.blockSeconds <= 60)) throw new Error("MARKET_LIST_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("MARKET_LIST_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const base = token(item.base), quote = token(item.quote);
    if (base.address === quote.address) throw new Error("MARKET_LIST_ENTRY_INVALID");
    const router = "router" in item ? address(item.router) : null;
    const feeBps = "feeBps" in item ? item.feeBps : DEFAULT_FEE_BPS;
    if (!Number.isInteger(feeBps) || (feeBps as number) < 1 || (feeBps as number) > 100) throw new Error("MARKET_LIST_ENTRY_INVALID");
    if ("middle" in item && item.middle !== false) throw new Error("MARKET_LIST_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "uniswap-v2", chainId: item.chainId as number, blockSeconds: item.blockSeconds, rpcs, factory: address(item.factory), pair: address(item.pair), base, quote, router, feeBps: feeBps as number, ...("middle" in item ? { middle: false as const } : {}) };
  });
  if (new Set(markets.map(m => m.id)).size !== markets.length) throw new Error("MARKET_LIST_ENTRY_INVALID");
  return markets;
}

const word = (data: string, index: number) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
const pad = (value: string) => value.slice(2).toLowerCase().padStart(64, "0");
const scaled = (value: bigint, decimals: number) => Number(value) / 10 ** decimals;
const wordAddress = (data: string) => { if (!/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("MARKET_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };

/** Prices one V2 Swap log in quote per base. "buy" means base was bought. */
export function v2TradeFromLog(log: RawLog, market: V2MarketSpec, baseIsToken0: boolean, head: number, headTime: number): V01Trade | null {
  if (log.removed || log.topics[0]?.toLowerCase() !== V2_SWAP_TOPIC || log.topics.length !== 3 || !/^0x[0-9a-f]{256}$/i.test(log.data)) return null;
  const [in0, in1, out0, out1] = [0, 1, 2, 3].map(i => word(log.data, i));
  const [baseIn, quoteIn, baseOut, quoteOut] = baseIsToken0 ? [in0, in1, out0, out1] : [in1, in0, out1, out0];
  const b = market.base.decimals, q = market.quote.decimals;
  const block = Number(BigInt(log.blockNumber));
  const common = { block, logIndex: Number(BigInt(log.logIndex)), tx: log.transactionHash.toLowerCase(), time: headTime - (head - block) * market.blockSeconds };
  if (baseIn > 0n && quoteOut > 0n && baseOut === 0n && quoteIn === 0n) return { ...common, price: scaled(quoteOut, q) / scaled(baseIn, b), volumeAmbr: scaled(baseIn, b), side: "sell" };
  if (quoteIn > 0n && baseOut > 0n && baseIn === 0n && quoteOut === 0n) return { ...common, price: scaled(quoteIn, q) / scaled(baseOut, b), volumeAmbr: scaled(baseOut, b), side: "buy" };
  return null;
}

export function v2SpotPrice(reserves: string, market: V2MarketSpec, baseIsToken0: boolean): number | null {
  if (!/^0x[0-9a-f]{192}$/i.test(reserves)) return null;
  const r0 = word(reserves, 0), r1 = word(reserves, 1);
  if (r0 === 0n || r1 === 0n) return null;
  const [rb, rq] = baseIsToken0 ? [r0, r1] : [r1, r0];
  return scaled(rq, market.quote.decimals) / scaled(rb, market.base.decimals);
}

/** Reads the pair's recent trades and spot price after verifying its identity on every host. */
export async function readV2Market(market: V2MarketSpec, fetchImpl: typeof fetch = fetch): Promise<V01Market> {
  const chainIds = await agreedAnswers(market.rpcs, (endpoint, spareLeft) => rpc(endpoint, "eth_chainId", [], fetchImpl, spareLeft ? 0 : 2), value => String(value)).catch(error => { if ((error as Error).message === "V01_PRICE_RPC_DIVERGENCE") throw new Error("MARKET_CHAIN_MISMATCH"); throw error; });
  if (chainIds.some(value => typeof value !== "string" || BigInt(value) !== BigInt(market.chainId))) throw new Error("MARKET_CHAIN_MISMATCH");
  // Free public hosts often refuse or rate-limit eth_getLogs. Without agreed history the
  // view still shows the agreed spot price, and says that history is unavailable.
  let window: AgreedLogWindow;
  try { window = await readAgreedLogs({ endpoints: market.rpcs, address: market.pair, topic: V2_SWAP_TOPIC, fetchImpl }); }
  catch (error) {
    if ((error as Error).message === "V01_PRICE_RPC_DIVERGENCE") throw error;
    const heads = await agreedAnswers(market.rpcs, async (endpoint, spareLeft) => Number(BigInt(await rpc(endpoint, "eth_blockNumber", [], fetchImpl, spareLeft ? 0 : 2) as string)), () => "");
    const head = Math.min(...heads) - 2;
    window = { endpoints: market.rpcs, logs: [], head, headTime: 0, fromBlock: head };
  }
  const call = (to: string, data: string) => agreedCall(window.endpoints, to, data, window.head, fetchImpl);
  const [listed, token0, token1, baseDecimals, quoteDecimals, reserves] = await Promise.all([
    call(market.factory, "0xe6a43905" + pad(market.base.address) + pad(market.quote.address)),
    call(market.pair, "0x0dfe1681"), call(market.pair, "0xd21220a7"),
    call(market.base.address, "0x313ce567"), call(market.quote.address, "0x313ce567"),
    call(market.pair, "0x0902f1ac"),
  ]);
  if (wordAddress(listed) !== market.pair) throw new Error("MARKET_IDENTITY_MISMATCH");
  const t0 = wordAddress(token0), t1 = wordAddress(token1);
  const baseIsToken0 = t0 === market.base.address;
  if (!(baseIsToken0 ? t1 === market.quote.address : t0 === market.quote.address && t1 === market.base.address)) throw new Error("MARKET_IDENTITY_MISMATCH");
  if (!/^0x[0-9a-f]{64}$/.test(baseDecimals) || !/^0x[0-9a-f]{64}$/.test(quoteDecimals) || BigInt(baseDecimals) !== BigInt(market.base.decimals) || BigInt(quoteDecimals) !== BigInt(market.quote.decimals)) throw new Error("MARKET_DECIMALS_MISMATCH");
  const trades = window.logs.map(log => v2TradeFromLog(log, market, baseIsToken0, window.head, window.headTime)).filter((t): t is V01Trade => t !== null);
  return { trades, lastPrice: v2SpotPrice(reserves, market, baseIsToken0), head: window.head, fromBlock: window.fromBlock, historyUnavailable: window.headTime === 0 };
}
