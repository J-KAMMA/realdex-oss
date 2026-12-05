// Ported from J-KAMMA/realdex-oss src/v01/v3-route.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, solidityPacked, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { isRpcReadFailure } from "./price-history";
import { sharedReads } from "./shared-reads";
import type { V2MarketSpec } from "./uniswap-v2-market";
import { quoteWoofiVenues, type WoofiRouteQuote, type WoofiVenueSpec } from "./woofi-route";
import { quoteDodoVenues, type DodoLeg, type DodoRouteQuote, type DodoSearch } from "./dodo-route";
import { quoteV4Venues, type V4PoolKey, type V4RouteQuote, type V4VenueSpec } from "./v4-route";
import { quoteLbVenues, type LbLeg, type LbRouteQuote, type LbVenueSpec } from "./lb-route";
import { quoteBlackholeVenues, type BlackholeRouteQuote, type BlackholeVenueSpec } from "./blackhole-route";
import { quoteCurveVenues, type CurveRouteQuote, type CurveVenueSpec } from "./curve-route";
import { quoteClammVenues, type ClammLeg, type ClammRouteQuote, type ClammVenueSpec } from "./clamm-route";
import { quotePsmVenues, type PsmLeg, type PsmRouteQuote, type PsmVenueSpec } from "./psm-route";
import { quoteSolidlyVenues, type SolidlyLeg, type SolidlyRouteQuote, type SolidlyVenueSpec } from "./solidly-route";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, bestV2Route, readV2PairState, type V2Readers, type V2RouteQuote } from "./v2-route";

// Pure planning for Uniswap V3 (and same-interface forks such as PancakeSwap V3) swaps through
// SwapRouter02. Nothing here signs, sends or approves anything: it only reads (agreed across
// every listed host at one block) and builds a plan the caller must still show to the user and
// have signed locally. Execution is gated by the very same V2_EXECUTION_CHAIN_IDS constant.

export const V3_VENUES_SCHEMA = "realdex.v3-venues.v1";
const MAX_VENUES = 30;
const MAX_INTERMEDIATES = 4;
const ZERO = "0x0000000000000000000000000000000000000000";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "factory", "quoterV2", "swapRouter02", "feeTiers"] as const;

export type V3VenueSpec = { id: string; label: string; kind: "uniswap-v3"; chainId: number; rpcs: string[]; factory: string; quoterV2: string; swapRouter02: string; feeTiers: number[] };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("V3_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied V3 venue list. Unknown fields, kinds or shapes are refused. */
export function parseV3Venues(input: unknown): V3VenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (Object.keys(item).length !== keys.length || keys.some(key => !(key in item))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "V3_VENUES_INVALID");
  if (list.schema !== V3_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("V3_VENUES_INVALID");
  const venues = list.venues.map((value): V3VenueSpec => {
    const item = exact(value, VENUE_KEYS, "V3_VENUES_ENTRY_INVALID");
    if (item.kind !== "uniswap-v3") throw new Error("V3_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("V3_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("V3_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("V3_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const tiers = item.feeTiers;
    if (!Array.isArray(tiers) || tiers.length < 1 || tiers.length > 8 || tiers.some(t => !Number.isInteger(t) || (t as number) < 1 || (t as number) > 100_000) || new Set(tiers).size !== tiers.length) throw new Error("V3_VENUES_ENTRY_INVALID");
    const factory = address(item.factory), quoterV2 = address(item.quoterV2), swapRouter02 = address(item.swapRouter02);
    if (new Set([factory, quoterV2, swapRouter02]).size !== 3) throw new Error("V3_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "uniswap-v3", chainId: item.chainId as number, rpcs, factory, quoterV2, swapRouter02, feeTiers: [...(tiers as number[])] };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("V3_VENUES_ENTRY_INVALID");
  return venues;
}

const FACTORY = new Interface(["function getPool(address,address,uint24) view returns (address)"]);
const POOL = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function fee() view returns (uint24)", "function liquidity() view returns (uint128)"]);
const QUOTER = new Interface([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);
const ROUTER = new Interface([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
  "function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)",
]);
const FACTORY_GETTER = "0xc45a0155";

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const word = (data: string, index: number) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
const wordAddress = (data: string) => { if (!/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("V3_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("V3_ADDRESS_INVALID"); } };
const isFee = (fee: unknown): fee is number => Number.isInteger(fee) && (fee as number) >= 1 && (fee as number) <= 0xffffff;

/** Uniswap V3 packed path: token | fee (3 bytes) | token [| fee | token]. */
export function encodeV3Path(tokens: readonly string[], fees: readonly number[]): string {
  if (tokens.length < 2 || tokens.length > 3 || fees.length !== tokens.length - 1 || !fees.every(isFee)) throw new Error("V3_ROUTE_INVALID");
  const types: string[] = [], values: (string | number)[] = [];
  tokens.forEach((t, i) => { types.push("address"); values.push(normalize(t)); if (i < fees.length) { types.push("uint24"); values.push(fees[i]); } });
  return solidityPacked(types, values).toLowerCase();
}

/** Inverse of encodeV3Path; refuses anything that is not exactly one or two hops. */
export function decodeV3Path(path: string): { tokens: string[]; fees: number[] } {
  const bytes = (path.length - 2) / 2;
  if (!/^0x([0-9a-f]{2})*$/i.test(path) || (bytes !== 43 && bytes !== 66)) throw new Error("V3_ROUTE_INVALID");
  const hex = path.slice(2).toLowerCase(), tokens: string[] = [], fees: number[] = [];
  for (let i = 0; i < hex.length;) { tokens.push("0x" + hex.slice(i, i + 40)); i += 40; if (i < hex.length) { fees.push(parseInt(hex.slice(i, i + 6), 16)); i += 6; } }
  return { tokens, fees };
}

type V3Ref = Pick<V3VenueSpec, "chainId" | "rpcs" | "factory" | "quoterV2" | "swapRouter02">;
type PoolRead = { pool: string; liquidity: bigint };
type Ctx = { pools: Map<string, Promise<PoolRead>>; linkage: Map<string, Promise<void>> };
const newCtx = (): Ctx => ({ pools: new Map(), linkage: new Map() });

async function assertChain(v: V3Ref, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("V3_CHAIN_MISMATCH");
}

/** The router and the quoter must both belong to the listed factory. */
async function assertLinkage(v: V3Ref, readers: V2Readers, block: number): Promise<void> {
  const [router, quoter] = await Promise.all([readers.call(v.rpcs, v.swapRouter02, FACTORY_GETTER, block), readers.call(v.rpcs, v.quoterV2, FACTORY_GETTER, block)]);
  if (wordAddress(router) !== v.factory.toLowerCase() || wordAddress(quoter) !== v.factory.toLowerCase()) throw new Error("V3_IDENTITY_MISMATCH");
}

/** Proves factory.getPool(a, b, fee) is a live pool of exactly these tokens and fee, with liquidity. `failure` is the code for a missing or empty pool. */
async function readPool(v: V3Ref, a: string, b: string, fee: number, readers: V2Readers, block: number, failure: string): Promise<PoolRead> {
  const listed = wordAddress(await readers.call(v.rpcs, v.factory, FACTORY.encodeFunctionData("getPool", [a, b, fee]), block));
  if (listed === ZERO) throw new Error(failure);
  const [t0, t1, f, l] = await Promise.all(["token0", "token1", "fee", "liquidity"].map(name => readers.call(v.rpcs, listed, POOL.encodeFunctionData(name), block)));
  const [lo, hi] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  if (wordAddress(t0) !== lo.toLowerCase() || wordAddress(t1) !== hi.toLowerCase() || !/^0x[0-9a-f]{64}$/i.test(f) || word(f, 0) !== BigInt(fee) || !/^0x[0-9a-f]{64}$/i.test(l)) throw new Error("V3_IDENTITY_MISMATCH");
  const liquidity = word(l, 0);
  if (liquidity <= 0n) throw new Error(failure);
  return { pool: listed, liquidity };
}

type PathProof = { pools: string[]; amountOut: bigint; gasEstimate: bigint };

/** Reads every pool of the path and quotes it with QuoterV2, all at one block on every host. */
async function proveV3Path(v: V3Ref, tokens: readonly string[], fees: readonly number[], amountIn: bigint, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx(), expectedPools?: readonly string[]): Promise<PathProof> {
  const lk = `${v.chainId}|${v.factory}|${v.swapRouter02}|${v.quoterV2}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) { linked = assertLinkage(v, readers, block); ctx.linkage.set(lk, linked); }
  const reads = fees.map((fee, i) => {
    const key = `${v.chainId}|${v.factory}|${tokens[i]}|${tokens[i + 1]}|${fee}|${block}`;
    let p = ctx.pools.get(key);
    if (!p) { p = readPool(v, tokens[i], tokens[i + 1], fee, readers, block, failure); ctx.pools.set(key, p); }
    return p;
  });
  const [, ...pools] = await Promise.all([linked, ...reads]);
  if (expectedPools && (expectedPools.length !== pools.length || pools.some((p, i) => !same(p.pool, expectedPools[i])))) throw new Error("V3_IDENTITY_MISMATCH");
  const data = fees.length === 1
    ? QUOTER.encodeFunctionData("quoteExactInputSingle", [{ tokenIn: tokens[0], tokenOut: tokens[1], amountIn, fee: fees[0], sqrtPriceLimitX96: 0n }])
    : QUOTER.encodeFunctionData("quoteExactInput", [encodeV3Path(tokens, fees), amountIn]);
  const raw = await readers.call(v.rpcs, v.quoterV2, data, block);
  let amountOut: bigint, gasEstimate: bigint;
  try {
    const decoded = QUOTER.decodeFunctionResult(fees.length === 1 ? "quoteExactInputSingle" : "quoteExactInput", raw);
    amountOut = BigInt(decoded[0]); gasEstimate = BigInt(decoded[3]);
  } catch { throw new Error("V3_IDENTITY_MISMATCH"); }
  if (amountOut <= 0n) throw new Error(failure);
  return { pools: pools.map(p => p.pool), amountOut, gasEstimate };
}

/** One path of one venue at one amount, proved and quoted at the readers' head block. The cross-venue split asks it again and again (through readers that remember each answer), so only the quoter call is new each time. */
export async function quoteV3Path(v: V3VenueSpec, tokens: readonly string[], fees: readonly number[], amount: bigint, readers: V2Readers): Promise<PathProof> {
  await assertChain(v, readers);
  return proveV3Path(v, tokens, fees, amount, readers, await readers.head(v.rpcs), "V3_POOL_NOT_FOUND");
}

// ---- Quotes for the unified list ----

export type V3RouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  /** Token addresses in swap order, length 2 (direct) or 3 (two-hop). */
  path: string[]; fees: number[]; pools: string[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; gasEstimate: bigint; hops: 1 | 2; best: boolean;
  /** How much worse the whole trade's rate is than a tenth of it on this venue's best path, in basis points. Set only when the split search read that tenth anyway: no read is made to learn it. */
  impactBps?: number;
};

/** Split routing inside one venue (see searchSplit): the pools of different legs never overlap. */
export type V3SplitLeg = { id: string; path: string[]; fees: number[]; pools: string[]; amountIn: bigint; amountOut: bigint; gasEstimate: bigint };
export type V3SplitRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  legs: V3SplitLeg[]; tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; gasEstimate: bigint; hops: 1 | 2; best: boolean;
  impactBps?: number;
};

const SPLIT_CHUNKS = 10n;
const SPLIT_MAX_LEGS = 3;
const SPLIT_MAX_QUOTES = 40;
/** How many chunks ahead the split searches read for the leg that took the last one (reads only, never counted or used until asked). */
export const QUOTE_AHEAD = 2n;
/** A split is searched only when 10% of the trade gets a price better than the whole trade by more than this (basis points). */
const SPLIT_TRIGGER_BPS = 5n;
/** A split is offered only when it returns more than this many basis points over the best single path. */
const SPLIT_MIN_GAIN_BPS = 1n;

const legKey = (tokens: readonly string[], fees: readonly number[]) => tokens.length === 2 ? String(fees[0]) : `${fees[0]}-${fees[1]}@${tokens[1].slice(2, 8)}`;

type Proven = PathProof & { tokens: string[]; fees: number[] };
type ProvenQuoter = (tokens: string[], fees: number[], amount: bigint) => Promise<Proven | null>;

/**
 * Splits `amountIn` over up to three pairwise pool-disjoint paths of one venue: ten equal chunks, each
 * to the leg whose QuoterV2 marginal output is highest at this block. Runs only when the trade moves
 * the price of its best path by more than SPLIT_TRIGGER_BPS (so a small trade reads nothing extra),
 * uses at most SPLIT_MAX_QUOTES quoter calls, and returns a split only if it beats the best single
 * path by more than SPLIT_MIN_GAIN_BPS. Any failure leaves the single paths as they were.
 */
async function searchSplit(v: V3VenueSpec, a: string, b: string, amountIn: bigint, singles: readonly Proven[], quoteAt: ProvenQuoter, seen?: { impactBps?: number }): Promise<V3SplitRouteQuote | null> {
  if (singles.length < 2) return null;
  const chunk = amountIn / SPLIT_CHUNKS;
  if (chunk <= 0n) return null;
  const ranked = [...singles].sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1));
  const best = ranked[0];
  const legs: Proven[] = [];
  const used = new Set<string>();
  for (const c of ranked) {
    if (legs.length >= SPLIT_MAX_LEGS) break;
    if (c.pools.some(p => used.has(p.toLowerCase()))) continue;
    legs.push(c); c.pools.forEach(p => used.add(p.toLowerCase()));
  }
  if (legs.length < 2) return null;

  let calls = 0;
  const memo = new Map<string, Promise<Proven | null>>();
  const counted = new Set<string>();
  // A quote asked ahead of need (see the loop) is read the same way and kept in memo; it counts against the budget only once the search itself asks for it.
  const get = (leg: Proven, amount: bigint) => {
    const key = `${legKey(leg.tokens, leg.fees)}|${amount}`;
    let p = memo.get(key);
    if (!p) { p = quoteAt(leg.tokens, leg.fees, amount); p.catch(() => undefined); memo.set(key, p); }
    return p;
  };
  const q = (leg: Proven, amount: bigint) => {
    const key = `${legKey(leg.tokens, leg.fees)}|${amount}`;
    if (!counted.has(key)) { if (++calls > SPLIT_MAX_QUOTES) throw new Error("V3_SPLIT_BUDGET"); counted.add(key); }
    return get(leg, amount);
  };
  try {
    const head = await q(best, chunk);
    if (head && seen && head.amountOut > 0n) { const gap = head.amountOut * amountIn - best.amountOut * chunk; seen.impactBps = gap <= 0n ? 0 : Number((gap * 10_000n) / (head.amountOut * amountIn)); }
    if (!head || best.amountOut * chunk * 10_000n >= head.amountOut * amountIn * (10_000n - SPLIT_TRIGGER_BPS)) return null;

    const alloc = legs.map(() => 0n), outs = legs.map(() => 0n), gas = legs.map(() => 0n), pools = legs.map(l => l.pools);
    const sizeAt = (k: bigint) => (k === SPLIT_CHUNKS - 1n ? amountIn - chunk * (SPLIT_CHUNKS - 1n) : chunk);
    let lead = 0;
    for (let k = 0n; k < SPLIT_CHUNKS; k++) {
      const size = sizeAt(k);
      // The leg that took the last chunk usually takes the next ones, and what it will be asked then does not depend on any answer
      // still to come: ask the next few amounts now (the same reads, only earlier). The greedy choice below is unchanged.
      for (let j = 1n, ahead = alloc[lead] + size; j <= QUOTE_AHEAD && k + j < SPLIT_CHUNKS; j++) { ahead += sizeAt(k + j); void get(legs[lead], ahead); }
      const tries = await Promise.all(legs.map(async (leg, i) => { const r = await q(leg, alloc[i] + size); return r ? { i, r } : null; }));
      let pick: { i: number; r: Proven } | null = null, pickGain = 0n;
      for (const t of tries) {
        if (!t) continue;
        const gain = t.r.amountOut - outs[t.i];
        if (gain > 0n && (pick === null || gain > pickGain)) { pick = t; pickGain = gain; }
      }
      if (!pick) return null;
      alloc[pick.i] += size; outs[pick.i] = pick.r.amountOut; gas[pick.i] = pick.r.gasEstimate; pools[pick.i] = pick.r.pools; lead = pick.i;
    }
    const total = outs.reduce((s, x) => s + x, 0n);
    if ((total - best.amountOut) * 10_000n <= best.amountOut * SPLIT_MIN_GAIN_BPS) return null;
    const chosen = legs.map((leg, i) => ({ leg, i })).filter(({ i }) => alloc[i] > 0n);
    if (chosen.length < 2) return null;
    const split: V3SplitLeg[] = chosen.map(({ leg, i }) => ({ id: legKey(leg.tokens, leg.fees), path: [...leg.tokens], fees: [...leg.fees], pools: [...pools[i]], amountIn: alloc[i], amountOut: outs[i], gasEstimate: gas[i] }));
    split.sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
    return {
      id: `v3split:${v.id}:${split.map(l => l.id).join("+")}`, venueId: v.id, label: v.label, chainId: v.chainId, legs: split, tokenIn: a, tokenOut: b, amountIn,
      amountOut: split.reduce((s, l) => s + l.amountOut, 0n), gasEstimate: split.reduce((s, l) => s + l.gasEstimate, 0n),
      hops: split.some(l => l.path.length === 3) ? 2 : 1, best: false,
    };
  } catch { return null; }
}

async function quoteVenue(v: V3VenueSpec, a: string, b: string, amountIn: bigint, intermediates: readonly string[], readers: V2Readers): Promise<{ routes: V3RouteQuote[]; split: V3SplitRouteQuote | null }> {
  await assertChain(v, readers);
  const block = await readers.head(v.rpcs);
  const ctx = newCtx();
  const quote = async (tokens: string[], fees: number[], amount: bigint): Promise<(PathProof & { tokens: string[]; fees: number[] }) | null> => {
    try { return { ...await proveV3Path(v, tokens, fees, amount, readers, block, "V3_POOL_NOT_FOUND", ctx), tokens, fees }; } catch { return null; }
  };
  const bestTier = async (from: string, to: string, amount: bigint) => {
    const tries = (await Promise.all(v.feeTiers.map(fee => quote([from, to], [fee], amount)))).filter((q): q is NonNullable<typeof q> => q !== null);
    return tries.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1))[0] ?? null;
  };
  const out: V3RouteQuote[] = [];
  const proven: Proven[] = [];
  const push = (q: Proven) => { proven.push(q); out.push({
    id: `v3:${v.id}:${legKey(q.tokens, q.fees)}`, venueId: v.id, label: v.label, chainId: v.chainId,
    path: q.tokens, fees: q.fees, pools: q.pools, tokenIn: a, tokenOut: b, amountIn, amountOut: q.amountOut, gasEstimate: q.gasEstimate, hops: q.tokens.length === 2 ? 1 : 2, best: false,
  }); };
  // Two hops: pick each leg's best tier greedily, then let QuoterV2 price the whole path. Each middle
  // token is tried at the same time as the direct routes and the other middle tokens (they share pool
  // reads through ctx); the results are listed in the same order as before.
  const twoHop = async (x: string) => {
    if (x === a || x === b) return null;
    const first = await bestTier(a, x, amountIn);
    if (!first) return null;
    const second = await bestTier(x, b, first.amountOut);
    if (!second) return null;
    return quote([a, x, b], [first.fees[0], second.fees[0]], amountIn);
  };
  const [direct, hops] = await Promise.all([
    Promise.all(v.feeTiers.map(fee => quote([a, b], [fee], amountIn))),
    Promise.all(intermediates.slice(0, MAX_INTERMEDIATES).map(twoHop)),
  ]);
  for (const q of direct) if (q) push(q);
  for (const q of hops) if (q) push(q);
  const seen: { impactBps?: number } = {};
  const split = await searchSplit(v, a, b, amountIn, proven, quote, seen);
  // Not enumerable: it travels with the quote for the split gate and never changes what a route serializes to.
  const hide = (o: object, v: number) => Object.defineProperty(o, "impactBps", { value: v, enumerable: false, writable: true, configurable: true });
  if (seen.impactBps !== undefined) { for (const r of out) hide(r, seen.impactBps); if (split) hide(split, seen.impactBps); }
  return { routes: out, split };
}

// ---- Plans ----

export type V3SwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; factory: string; quoterV2: string; swapRouter02: string; pools: string[]; path: string[]; fees: number[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

function encodeInner(path: readonly string[], fees: readonly number[], recipient: string, amountIn: bigint, amountOutMin: bigint): string {
  return fees.length === 1
    ? ROUTER.encodeFunctionData("exactInputSingle", [{ tokenIn: path[0], tokenOut: path[1], fee: fees[0], recipient, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }])
    : ROUTER.encodeFunctionData("exactInput", [{ path: encodeV3Path(path, fees), recipient, amountIn, amountOutMinimum: amountOutMin }]);
}

function encodeSwap(path: readonly string[], fees: readonly number[], recipient: string, amountIn: bigint, amountOutMin: bigint, deadline: number): string {
  // SwapRouter02's structs carry no deadline; the multicall wrapper enforces it on chain.
  return ROUTER.encodeFunctionData("multicall", [deadline, [encodeInner(path, fees, recipient, amountIn, amountOutMin)]]);
}

/** Decodes the calldata and requires every field, including the whole path, to equal the plan. */
function assertCalldata(plan: V3SwapPlan): void {
  const r = plan.route, bad = () => new Error("V3_CALLDATA_MISMATCH");
  if (r.path.length < 2 || r.path.length > 3 || r.fees.length !== r.path.length - 1 || r.pools.length !== r.fees.length || !r.fees.every(isFee)) throw bad();
  if (new Set(r.path.map(t => t.toLowerCase())).size !== r.path.length) throw bad();
  if (!same(plan.swap.to, r.swapRouter02) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  if (!same(r.path[0], r.tokenIn) || !same(r.path[r.path.length - 1], r.tokenOut)) throw bad();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad();
  const outer = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!outer || outer.name !== "multicall" || BigInt(outer.args[0]) !== BigInt(plan.deadline) || outer.args[1].length !== 1) throw bad();
  const inner = ROUTER.parseTransaction({ data: outer.args[1][0], value: 0n });
  if (!inner) throw bad();
  const p = inner.args[0];
  if (r.fees.length === 1) {
    if (inner.name !== "exactInputSingle" || !same(p.tokenIn, r.path[0]) || !same(p.tokenOut, r.path[1]) || BigInt(p.fee) !== BigInt(r.fees[0]) || !same(p.recipient, r.recipient)
      || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin || BigInt(p.sqrtPriceLimitX96) !== 0n) throw bad();
  } else {
    if (inner.name !== "exactInput" || String(p.path).toLowerCase() !== encodeV3Path(r.path, r.fees) || !same(p.recipient, r.recipient)
      || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin) throw bad();
  }
}

/**
 * Builds a SwapRouter02 plan for a one- or two-hop V3 path. `path` lists tokens in swap order
 * (2 or 3 distinct tokens) and `fees` the fee tier of each hop. Each hop must name a listed tier.
 * Execution stays gated by V2_EXECUTION_CHAIN_IDS.
 */
export async function buildV3SwapPlan(input: { venue: V3VenueSpec; path: readonly string[]; fees: readonly number[]; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<V3SwapPlan> {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V3_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V3_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V3_DEADLINE_INVALID");
  const recipient = normalize(input.recipient);
  // 0x1 and 0x2 are SwapRouter02's "msg.sender" and "this router" sentinels: never a real recipient.
  if (recipient === ZERO || BigInt(recipient) < 3n || recipient === venue.swapRouter02.toLowerCase()) throw new Error("V3_ADDRESS_INVALID");
  const path = input.path.map(normalize), fees = [...input.fees];
  if (path.length < 2 || path.length > 3 || fees.length !== path.length - 1 || new Set(path).size !== path.length || !fees.every(f => venue.feeTiers.includes(f))) throw new Error("V3_ROUTE_INVALID");
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveV3Path(venue, path, fees, amountIn, readers, block, "V3_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("V3_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const router = venue.swapRouter02.toLowerCase();
  const data = encodeSwap(path, fees, recipient, amountIn, amountOutMin, deadline);
  const base = {
    chainId: venue.chainId,
    approval: { token: path[0], spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], factory: venue.factory.toLowerCase(), quoterV2: venue.quoterV2.toLowerCase(), swapRouter02: router, pools: proof.pools, path, fees, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v3-route-quote.v1", base.chainId, router, base.route.factory, base.route.quoterV2, proof.pools, path, fees, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: V3SwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the venue at a fresh agreed block just before signing. A changed pool identity
 * aborts with V3_IDENTITY_MISMATCH; a quote below the signed minimum with V3_QUOTE_BELOW_MINIMUM.
 * With `nowSeconds` it also refuses an expired deadline or one further out than 300 s.
 */
export async function revalidateV3SwapPlan(plan: V3SwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("V3_DEADLINE_INVALID");
  const r = plan.route;
  const ref: V3Ref = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, quoterV2: r.quoterV2, swapRouter02: r.swapRouter02 };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveV3Path(ref, r.path, r.fees, r.amountIn, readers, block, "V3_IDENTITY_MISMATCH", newCtx(), r.pools);
  if (proof.amountOut < plan.amountOutMin) throw new Error("V3_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

// ---- Split plans: one multicall, one approval ----

export type V3SplitPlanLeg = { path: string[]; fees: number[]; pools: string[]; amountIn: bigint; expectedOut: bigint; amountOutMin: bigint };
export type V3SplitSwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  /** Sum of the legs' minimums; each leg also carries its own on chain. */
  amountOutMin: bigint;
  expectedOut: bigint;
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; factory: string; quoterV2: string; swapRouter02: string; pools: string[]; legs: V3SplitPlanLeg[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

const sumOf = (values: readonly bigint[]) => values.reduce((s, x) => s + x, 0n);

/** Decodes the multicall and requires every inner call, the amounts, the pools and the deadline to equal the plan. */
function assertSplitCalldata(plan: V3SplitSwapPlan): void {
  const r = plan.route, bad = () => new Error("V3_CALLDATA_MISMATCH");
  if (r.legs.length < 2 || r.legs.length > SPLIT_MAX_LEGS) throw bad();
  const seen = new Set<string>(), flat: string[] = [];
  for (const leg of r.legs) {
    if (leg.path.length < 2 || leg.path.length > 3 || leg.fees.length !== leg.path.length - 1 || leg.pools.length !== leg.fees.length || !leg.fees.every(isFee)) throw bad();
    if (new Set(leg.path.map(t => t.toLowerCase())).size !== leg.path.length) throw bad();
    if (!same(leg.path[0], r.tokenIn) || !same(leg.path[leg.path.length - 1], r.tokenOut)) throw bad();
    if (typeof leg.amountIn !== "bigint" || leg.amountIn <= 0n || leg.amountOutMin <= 0n || leg.expectedOut < leg.amountOutMin) throw bad();
    for (const p of leg.pools) { const k = p.toLowerCase(); if (seen.has(k)) throw bad(); seen.add(k); flat.push(k); }
  }
  if (r.pools.length !== flat.length || r.pools.some((p, i) => p.toLowerCase() !== flat[i])) throw bad();
  const total = sumOf(r.legs.map(l => l.amountIn));
  if (total !== r.amountIn || plan.approval.amount !== total || sumOf(r.legs.map(l => l.amountOutMin)) !== plan.amountOutMin || sumOf(r.legs.map(l => l.expectedOut)) !== plan.expectedOut) throw bad();
  if (!same(plan.swap.to, r.swapRouter02) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.swap.value !== 0n) throw bad();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad();
  const outer = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!outer || outer.name !== "multicall" || BigInt(outer.args[0]) !== BigInt(plan.deadline) || outer.args[1].length !== r.legs.length) throw bad();
  r.legs.forEach((leg, i) => {
    const inner = ROUTER.parseTransaction({ data: outer.args[1][i], value: 0n });
    if (!inner) throw bad();
    const p = inner.args[0];
    if (leg.fees.length === 1) {
      if (inner.name !== "exactInputSingle" || !same(p.tokenIn, leg.path[0]) || !same(p.tokenOut, leg.path[1]) || BigInt(p.fee) !== BigInt(leg.fees[0]) || !same(p.recipient, r.recipient)
        || BigInt(p.amountIn) !== leg.amountIn || BigInt(p.amountOutMinimum) !== leg.amountOutMin || BigInt(p.sqrtPriceLimitX96) !== 0n) throw bad();
    } else if (inner.name !== "exactInput" || String(p.path).toLowerCase() !== encodeV3Path(leg.path, leg.fees) || !same(p.recipient, r.recipient)
      || BigInt(p.amountIn) !== leg.amountIn || BigInt(p.amountOutMinimum) !== leg.amountOutMin) throw bad();
  });
}

/**
 * Builds ONE SwapRouter02 `multicall(deadline, [exactInput...])` for two or three pool-disjoint legs of
 * one venue, with one approval of the total. Each leg is proved at the same block and gets its own
 * minimum under the single-route slippage rule. Execution stays gated by V2_EXECUTION_CHAIN_IDS.
 */
export async function buildV3SplitSwapPlan(input: { venue: V3VenueSpec; legs: readonly { path: readonly string[]; fees: readonly number[]; amountIn: bigint }[]; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<V3SplitSwapPlan> {
  const { venue, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V3_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V3_DEADLINE_INVALID");
  const recipient = normalize(input.recipient);
  if (recipient === ZERO || BigInt(recipient) < 3n || recipient === venue.swapRouter02.toLowerCase()) throw new Error("V3_ADDRESS_INVALID");
  if (input.legs.length < 2 || input.legs.length > SPLIT_MAX_LEGS) throw new Error("V3_ROUTE_INVALID");
  const legs = input.legs.map(l => {
    if (typeof l.amountIn !== "bigint" || l.amountIn <= 0n) throw new Error("V3_AMOUNT_INVALID");
    const path = l.path.map(normalize), fees = [...l.fees];
    if (path.length < 2 || path.length > 3 || fees.length !== path.length - 1 || new Set(path).size !== path.length || !fees.every(f => venue.feeTiers.includes(f))) throw new Error("V3_ROUTE_INVALID");
    return { path, fees, amountIn: l.amountIn };
  });
  const tokenIn = legs[0].path[0], tokenOut = legs[0].path[legs[0].path.length - 1];
  if (legs.some(l => l.path[0] !== tokenIn || l.path[l.path.length - 1] !== tokenOut)) throw new Error("V3_ROUTE_INVALID");
  const amountIn = sumOf(legs.map(l => l.amountIn));
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const ctx = newCtx();
  const proofs = await Promise.all(legs.map(l => proveV3Path(venue, l.path, l.fees, l.amountIn, readers, block, "V3_POOL_NOT_FOUND", ctx)));
  const planLegs: V3SplitPlanLeg[] = legs.map((l, i) => {
    const expectedOut = proofs[i].amountOut;
    const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
    if (amountOutMin <= 0n) throw new Error("V3_AMOUNT_INVALID");
    return { path: l.path, fees: l.fees, pools: proofs[i].pools, amountIn: l.amountIn, expectedOut, amountOutMin };
  });
  const allPools = planLegs.flatMap(l => l.pools.map(p => p.toLowerCase()));
  if (new Set(allPools).size !== allPools.length) throw new Error("V3_ROUTE_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const router = venue.swapRouter02.toLowerCase();
  const data = ROUTER.encodeFunctionData("multicall", [deadline, planLegs.map(l => encodeInner(l.path, l.fees, recipient, l.amountIn, l.amountOutMin))]);
  const expectedOut = sumOf(planLegs.map(l => l.expectedOut)), amountOutMin = sumOf(planLegs.map(l => l.amountOutMin));
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], factory: venue.factory.toLowerCase(), quoterV2: venue.quoterV2.toLowerCase(), swapRouter02: router, pools: allPools, legs: planLegs, tokenIn, tokenOut, amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v3-split-route-quote.v1", base.chainId, router, base.route.factory, base.route.quoterV2, planLegs.map(l => [l.pools, l.path, l.fees, l.amountIn.toString(), l.amountOutMin.toString(), l.expectedOut.toString()]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: V3SplitSwapPlan = { ...base, quoteFingerprint };
  assertSplitCalldata(plan);
  return plan;
}

/**
 * Re-proves every leg's pools at a fresh agreed block just before signing: V3_IDENTITY_MISMATCH when a
 * pool changed, V3_QUOTE_BELOW_MINIMUM when a leg now quotes below its own signed minimum.
 */
export async function revalidateV3SplitSwapPlan(plan: V3SplitSwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertSplitCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("V3_DEADLINE_INVALID");
  const r = plan.route;
  const ref: V3Ref = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, quoterV2: r.quoterV2, swapRouter02: r.swapRouter02 };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const ctx = newCtx();
  const proofs = await Promise.all(r.legs.map(l => proveV3Path(ref, l.path, l.fees, l.amountIn, readers, block, "V3_IDENTITY_MISMATCH", ctx, l.pools)));
  if (proofs.some((p, i) => p.amountOut < r.legs[i].amountOutMin)) throw new Error("V3_QUOTE_BELOW_MINIMUM");
  return { expectedOut: sumOf(proofs.map(p => p.amountOut)), block };
}

// ---- One list for V2 and V3 ----

export type UnifiedRouteBase = { id: string; label: string; chainId: number; tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1 | 2; priceImpactBps: number | null; best: boolean };
export type UnifiedV2Route = UnifiedRouteBase & { kind: "v2"; quote: V2RouteQuote; planner: { kind: "v2"; marketIds: string[] } };
export type UnifiedV3Route = UnifiedRouteBase & { kind: "v3"; quote: V3RouteQuote; planner: { kind: "v3"; venueId: string; path: string[]; fees: number[] } };
/** `path` and `fees` (millionths per leg) are repeated at the top of the planner so list code written for V3 reads it unchanged. */
export type UnifiedSolidlyRoute = UnifiedRouteBase & { kind: "solidly"; quote: SolidlyRouteQuote; planner: { kind: "solidly"; venueId: string; routes: SolidlyLeg[]; path: string[]; fees: number[] } };
/** Several pool-disjoint paths of one V3 venue, sent as one multicall (buildV3SplitSwapPlan); `legs[].amountIn` sums to `amountIn`. */
export type UnifiedV3SplitRoute = UnifiedRouteBase & { kind: "v3split"; quote: V3SplitRouteQuote; planner: { kind: "v3split"; venueId: string; legs: { path: string[]; fees: number[]; amountIn: bigint }[] } };
/** One hop through the WOOFi pool; path and fees (millionths) are repeated at the top of the planner like the others. */
export type UnifiedWoofiRoute = UnifiedRouteBase & { kind: "woofi"; quote: WoofiRouteQuote; planner: { kind: "woofi"; venueId: string; path: string[]; fees: number[] } };
/** DODO V2 pools through DODOV2Proxy02; `fees` are the pools' LP fees in millionths. Only the sender can receive the output (see dodo-route.ts). */
export type UnifiedDodoRoute = UnifiedRouteBase & { kind: "dodo"; quote: DodoRouteQuote; planner: { kind: "dodo"; venueId: string; legs: DodoLeg[]; path: string[]; fees: number[] } };
/** The Sky/Maker LitePSM (USDC for DAI or USDS at one to one, less its own fee). `path` and `fees` are repeated at the top of the planner like the others. */
export type UnifiedPsmRoute = UnifiedRouteBase & { kind: "psm"; quote: PsmRouteQuote; planner: { kind: "psm"; venueId: string; leg: PsmLeg; path: string[]; fees: number[] } };

/** A PSM quote as an entry of the unified list. */
export const unifyPsmQuote = (q: PsmRouteQuote): UnifiedPsmRoute => ({ kind: "psm", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "psm", venueId: q.venueId, leg: { ...q.leg }, path: [...q.path], fees: [...q.fees] } });
/** One hop through one Uniswap V4 pool (no hook unless the venue lists it); the pool key is carried so the plan builds that exact pool. */
export type UnifiedV4Route = UnifiedRouteBase & { kind: "v4"; quote: V4RouteQuote; planner: { kind: "v4"; venueId: string; poolId: string; key: V4PoolKey; path: string[]; fees: number[] } };
/** One or two hops through LFJ Liquidity Book pools (LBRouter Path); path and fees (millionths) are repeated at the top of the planner like the others. Not a cross-venue split leg. */
export type UnifiedLbRoute = UnifiedRouteBase & { kind: "lb"; quote: LbRouteQuote; planner: { kind: "lb"; venueId: string; legs: LbLeg[]; path: string[]; fees: number[] } };
/** One hop through one Blackhole v2 pool (RouterV2 Route with pair and receiver); path and fees (millionths) are repeated at the top of the planner. Not a cross-venue split leg. */
export type UnifiedBlackholeRoute = UnifiedRouteBase & { kind: "blackhole"; quote: BlackholeRouteQuote; planner: { kind: "blackhole"; venueId: string; stable: boolean; pair: string; path: string[]; fees: number[] } };
/** One or two hops through concentrated-liquidity forks with their own router (SushiSwap V3, Nile, Pharaoh, Etherex, Camelot, QuickSwap V3, Lynex); path and fees (millionths) are repeated at the top of the planner. Not a cross-venue split leg. */
export type UnifiedClammRoute = UnifiedRouteBase & { kind: "clamm"; quote: ClammRouteQuote; planner: { kind: "clamm"; venueId: string; legs: ClammLeg[]; path: string[]; fees: number[] } };
/** One hop through one Curve pool (exchange or exchange_underlying on the pool itself; the pool pays the signer). path and fees (millionths, 0: the quote already includes the pool fee) are repeated at the top of the planner. A cross-venue split leg. */
export type UnifiedCurveRoute = UnifiedRouteBase & { kind: "curve"; quote: CurveRouteQuote; planner: { kind: "curve"; venueId: string; pool: string; i: number; j: number; underlying: boolean; family: "int128" | "uint256"; path: string[]; fees: number[] } };
/** Venue kinds added after the positional lists above; each is optional and searched with the others. */
export type MoreVenues = { lb?: readonly LbVenueSpec[]; blackhole?: readonly BlackholeVenueSpec[]; clamm?: readonly ClammVenueSpec[]; /** Curve pools; searched only where the output goes to the signing account (the pool pays msg.sender). */ curve?: readonly CurveVenueSpec[]; /** Pool addresses a route finder named for the pair on the Curve venues; only pointers, each proved against the registries before it is priced. */ curvePools?: readonly string[]; /** Told, once per search that ends, of each venue (or group of venues) whose reads still failed or disagreed after the repeat, so the caller can show that it was not read. */ onVenueFailure?: (failure: VenueReadFailure) => void;
  /**
   * A time budget (epoch ms). Venues still reading when it passes are left out of this search's answer and reported through onVenueFailure as
   * V01_SEARCH_UNFINISHED; the answer is what the finished venues agreed on. Reads they had started stay shared with other searches of the same
   * plan, so a later search without a budget joins them instead of repeating them. Unset: every venue is waited for, as before.
   */
  deadlineAt?: number };
/** A venue (a group of venues, joined with "+", where a search reads them together) that could not be read: how many reads failed, and the last reason. */
export type VenueReadFailure = { venueId: string; reads: number; reason: "V01_PRICE_RPC_FAILED" | "V01_PRICE_RPC_DIVERGENCE" | "V01_SEARCH_UNFINISHED" };
/** A route that can be one leg of a cross-venue split: one pool path on one venue, quotable at any amount. */
export type XSplitLegRoute = UnifiedV2Route | UnifiedV3Route | UnifiedSolidlyRoute | UnifiedWoofiRoute | UnifiedDodoRoute | UnifiedV4Route | UnifiedLbRoute | UnifiedClammRoute | UnifiedBlackholeRoute | UnifiedCurveRoute;
/**
 * One trade cut into pool-disjoint routes of different venues (see xsplit.ts). Each leg is a whole route of its own, quoted
 * on chain at its own final amount, with its own router, approval and amountOutMin; RealDEX has no router contract, so the legs
 * are separate swaps the user's account sends (one wallet request when the wallet batches). `legs[].amountIn` sums to `amountIn`.
 * `partialFillPossible` is always true here: when the wallet cannot batch, the legs are separate transactions and a later one
 * can fail after an earlier one succeeded (each still holds its own minimum, and nothing moves through any contract of ours).
 */
export type UnifiedXSplitRoute = UnifiedRouteBase & {
  kind: "xsplit";
  quote: { legs: { id: string; kind: XSplitLegRoute["kind"]; label: string; pools: string[]; amountIn: bigint; amountOut: bigint }[]; partialFillPossible: true };
  planner: { kind: "xsplit"; legs: { route: XSplitLegRoute; amountIn: bigint }[]; partialFillPossible: true };
};
export type UnifiedRoute = UnifiedV2Route | UnifiedV3Route | UnifiedSolidlyRoute | UnifiedV3SplitRoute | UnifiedWoofiRoute | UnifiedDodoRoute | UnifiedPsmRoute | UnifiedV4Route | UnifiedLbRoute | UnifiedBlackholeRoute | UnifiedClammRoute | UnifiedCurveRoute | UnifiedXSplitRoute;
/** What a search over the listed venues returns: one route per entry. A cross-venue split is built from these afterwards (xsplit.ts) and never comes out of a search. */
export type SearchedRoute = Exclude<UnifiedRoute, UnifiedXSplitRoute>;

/**
 * One best-first list of V2 and V3 candidates for a token pair on one chain. `planner` says which
 * builder to call: "v2" -> buildV2RoutePlan with the named markets, "v3" -> buildV3SwapPlan with the
 * venue, path and fees. A venue whose reads fail or disagree is left out, never guessed.
 * Two-hop V3 paths go through the tokens the chain's V2 markets mention (and `extraIntermediates`).
 */
/**
 * Every route on the lists, best first. A venue whose reads fail is left out rather than failing the
 * list, but a read that failed once (a busy or slow host) would make the answer change from one
 * search to the next: when any read fails, the whole search runs once more, and only a venue that
 * fails both times is left out.
 */
export async function bestRoute(v2Markets: readonly V2MarketSpec[], v3Venues: readonly V3VenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, chainId: number, extraIntermediates: readonly string[] = [], solidlyVenues: readonly SolidlyVenueSpec[] = [], onlyTheseIntermediates = false, woofiVenues: readonly WoofiVenueSpec[] = [], dodo?: DodoSearch, psmVenues: readonly PsmVenueSpec[] = [], v4Venues: readonly V4VenueSpec[] = [], v4Named: readonly V4PoolKey[] = [], more: MoreVenues = {}): Promise<SearchedRoute[]> {
  // One memo for both attempts: the repeat asks again only what failed, and reads at the same block as the first (a head is kept for 8 s).
  const shared = sharedReads(readers, SEARCH_HEAD_KEEP_MS);
  for (let attempt = 0; ; attempt++) {
    let failed = false;
    const failures = new Map<string, VenueReadFailure>();
    const watch = <R>(read: Promise<R>): Promise<R> => read.catch(error => { if (isRpcReadFailure(error)) failed = true; throw error; });
    const watched: V2Readers = { ...shared, chainId: rpcs => watch(shared.chainId(rpcs)), head: rpcs => watch(shared.head(rpcs)), call: (rpcs, to, data, block) => watch(shared.call(rpcs, to, data, block)) };
    const note = (venueId: string, error: unknown) => { const prior = failures.get(venueId); failures.set(venueId, { venueId, reads: (prior?.reads ?? 0) + 1, reason: (error as Error).message === "V01_PRICE_RPC_DIVERGENCE" ? "V01_PRICE_RPC_DIVERGENCE" : "V01_PRICE_RPC_FAILED" }); };
    const routes = await bestRouteOnce(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, watched, chainId, extraIntermediates, solidlyVenues, onlyTheseIntermediates, woofiVenues, dodo, psmVenues, v4Venues, v4Named, more, note);
    if (failed && attempt < 1 && more.deadlineAt === undefined) continue;
    for (const failure of failures.values()) more.onVenueFailure?.(failure);
    return routes;
  }
}
/** A head block read by one search is reused for this long, so the venues of a search (and its repeat) quote at one block. */
const SEARCH_HEAD_KEEP_MS = 8_000;

async function bestRouteOnce(v2Markets: readonly V2MarketSpec[], v3Venues: readonly V3VenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, chainId: number, extraIntermediates: readonly string[], solidlyVenues: readonly SolidlyVenueSpec[], onlyTheseIntermediates = false, woofiVenues: readonly WoofiVenueSpec[] = [], dodo?: DodoSearch, psmVenues: readonly PsmVenueSpec[] = [], v4Venues: readonly V4VenueSpec[] = [], v4Named: readonly V4PoolKey[] = [], more: MoreVenues = {}, noteFailure?: (venueId: string, error: unknown) => void): Promise<SearchedRoute[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V3_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b) throw new Error("V3_ROUTE_INVALID");
  const markets = v2Markets.filter(m => m.chainId === chainId);
  const venues = v3Venues.filter(v => v.chainId === chainId);
  const mids = new Set<string>(extraIntermediates.map(normalize));
  if (!onlyTheseIntermediates) for (const m of markets) if (m.middle !== false) { mids.add(m.base.address.toLowerCase()); mids.add(m.quote.address.toLowerCase()); }
  mids.delete(a); mids.delete(b);
  const intermediates = [...mids];
  const label = new Map(markets.map(m => [m.id, m.label]));
  /** The readers a venue (or group) reads through: a read of it that fails or disagrees is noted under its id, so the failure is shown and not only dropped. */
  const readersOf = (id: string): V2Readers => {
    if (!noteFailure) return readers;
    const note = <R>(read: Promise<R>): Promise<R> => read.catch(error => { if (isRpcReadFailure(error)) noteFailure(id, error); throw error; });
    return { chainId: rpcs => note(readers.chainId(rpcs)), head: rpcs => note(readers.head(rpcs)), call: (rpcs, to, data, block) => note(readers.call(rpcs, to, data, block)) };
  };
  const readReserves = async (m: V2MarketSpec) => { try { const s = await readV2PairState(m, readersOf(m.id)); return { reserveBase: s.reserveBase, reserveQuote: s.reserveQuote }; } catch { return { reserveBase: 0n, reserveQuote: 0n }; } };
  const solidlyHere = solidlyVenues.filter(v => v.chainId === chainId);
  const woofiHere = woofiVenues.filter(v => v.chainId === chainId);
  const psmHere = psmVenues.filter(v => v.chainId === chainId);
  const v4Here = v4Venues.filter(v => v.chainId === chainId);
  const dodoSearch = dodo ? { ...dodo, venues: dodo.venues.filter(v => v.chainId === chainId) } : null;
  const lbHere = (more.lb ?? []).filter(v => v.chainId === chainId);
  const blackholeHere = (more.blackhole ?? []).filter(v => v.chainId === chainId);
  const clammHere = (more.clamm ?? []).filter(v => v.chainId === chainId);
  const curveHere = (more.curve ?? []).filter(v => v.chainId === chainId);
  // With a deadline an arm still reading when it passes counts as having found nothing (and is reported); without one the arm is awaited as it was.
  const bounded = <R,>(id: string, run: Promise<R>, empty: R): Promise<R> => {
    const at = more.deadlineAt;
    if (at === undefined) return run;
    return new Promise<R>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => { if (!settled) { settled = true; more.onVenueFailure?.({ venueId: id, reads: 0, reason: "V01_SEARCH_UNFINISHED" }); resolve(empty); } }, Math.max(0, at - Date.now()));
      run.then(v => { if (!settled) { settled = true; clearTimeout(timer); resolve(v); } }, e => { if (!settled) { settled = true; clearTimeout(timer); reject(e); } });
    });
  };
  const [v2, venueQuotes, solidly, woofi, dodoQuotes, psm, v4, lb, blackhole, clamm, curve] = await Promise.all([
    markets.length ? bounded("v2", bestV2Route(markets, a, b, amountIn, readReserves, chainId), [] as V2RouteQuote[]) : Promise.resolve([] as V2RouteQuote[]),
    Promise.all(venues.map(v => bounded(v.id, quoteVenue(v, a, b, amountIn, intermediates, readersOf(v.id)).catch(() => ({ routes: [] as V3RouteQuote[], split: null as V3SplitRouteQuote | null })), { routes: [] as V3RouteQuote[], split: null as V3SplitRouteQuote | null }))),
    solidlyHere.length ? bounded(solidlyHere.map(v => v.id).join("+"), quoteSolidlyVenues(solidlyHere, a, b, amountIn, intermediates, readersOf(solidlyHere.map(v => v.id).join("+"))).catch(() => [] as SolidlyRouteQuote[]), [] as SolidlyRouteQuote[]) : Promise.resolve([] as SolidlyRouteQuote[]),
    woofiHere.length ? bounded(woofiHere.map(v => v.id).join("+"), quoteWoofiVenues(woofiHere, a, b, amountIn, readersOf(woofiHere.map(v => v.id).join("+"))).catch(() => [] as WoofiRouteQuote[]), [] as WoofiRouteQuote[]) : Promise.resolve([] as WoofiRouteQuote[]),
    dodoSearch?.venues.length ? bounded(dodoSearch.venues.map(v => v.id).join("+"), quoteDodoVenues(dodoSearch, a, b, amountIn, intermediates, readersOf(dodoSearch.venues.map(v => v.id).join("+"))).catch(() => [] as DodoRouteQuote[]), [] as DodoRouteQuote[]) : Promise.resolve([] as DodoRouteQuote[]),
    psmHere.length ? bounded(psmHere.map(v => v.id).join("+"), quotePsmVenues(psmHere, a, b, amountIn, readersOf(psmHere.map(v => v.id).join("+"))).catch(() => [] as PsmRouteQuote[]), [] as PsmRouteQuote[]) : Promise.resolve([] as PsmRouteQuote[]),
    v4Here.length ? bounded(v4Here.map(v => v.id).join("+"), quoteV4Venues(v4Here, a, b, amountIn, readersOf(v4Here.map(v => v.id).join("+")), v4Named).catch(() => [] as V4RouteQuote[]), [] as V4RouteQuote[]) : Promise.resolve([] as V4RouteQuote[]),
    lbHere.length ? bounded(lbHere.map(v => v.id).join("+"), Promise.all(lbHere.map(v => quoteLbVenues([v], a, b, amountIn, intermediates, readersOf(v.id)))).then(list => list.flat()).catch(() => [] as LbRouteQuote[]), [] as LbRouteQuote[]) : Promise.resolve([] as LbRouteQuote[]),
    blackholeHere.length ? bounded(blackholeHere.map(v => v.id).join("+"), Promise.all(blackholeHere.map(v => quoteBlackholeVenues([v], a, b, amountIn, readersOf(v.id)))).then(list => list.flat()).catch(() => [] as BlackholeRouteQuote[]), [] as BlackholeRouteQuote[]) : Promise.resolve([] as BlackholeRouteQuote[]),
    clammHere.length ? Promise.all(clammHere.map(v => bounded(v.id, quoteClammVenues([v], a, b, amountIn, intermediates, readersOf(v.id)).catch(() => [] as ClammRouteQuote[]), [] as ClammRouteQuote[]))).then(list => list.flat()) : Promise.resolve([] as ClammRouteQuote[]),
    curveHere.length ? bounded(curveHere.map(v => v.id).join("+"), quoteCurveVenues(curveHere, a, b, amountIn, readersOf(curveHere.map(v => v.id).join("+")), more.curvePools ?? []).catch(() => [] as CurveRouteQuote[]), [] as CurveRouteQuote[]) : Promise.resolve([] as CurveRouteQuote[]),
  ]);
  const v3 = venueQuotes.flatMap(x => x.routes), v3split = venueQuotes.flatMap(x => (x.split ? [x.split] : []));
  const routes: SearchedRoute[] = [
    ...v2.map((q): UnifiedV2Route => ({ kind: "v2", id: q.id, label: q.legs.map(id => label.get(id) ?? id).join(" → "), chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: q.priceImpactBps, best: false, quote: q, planner: { kind: "v2", marketIds: [...q.legs] } })),
    ...v3.map((q): UnifiedV3Route => ({ kind: "v3", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "v3", venueId: q.venueId, path: [...q.path], fees: [...q.fees] } })),
    ...v3split.map((q): UnifiedV3SplitRoute => ({ kind: "v3split", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "v3split", venueId: q.venueId, legs: q.legs.map(l => ({ path: [...l.path], fees: [...l.fees], amountIn: l.amountIn })) } })),
    ...dodoQuotes.map((q): UnifiedDodoRoute => ({ kind: "dodo", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "dodo", venueId: q.venueId, legs: q.legs.map(l => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
    ...solidly.map((q): UnifiedSolidlyRoute => ({ kind: "solidly", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "solidly", venueId: q.venueId, routes: q.legs.map(l => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
    ...woofi.map((q): UnifiedWoofiRoute => ({ kind: "woofi", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "woofi", venueId: q.venueId, path: [...q.path], fees: [...q.fees] } })),
    ...psm.map(unifyPsmQuote),
    ...v4.map((q): UnifiedV4Route => ({ kind: "v4", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "v4", venueId: q.venueId, poolId: q.poolId, key: { ...q.key }, path: [...q.path], fees: [...q.fees] } })),
    ...lb.map((q): UnifiedLbRoute => ({ kind: "lb", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "lb", venueId: q.venueId, legs: q.legs.map(l => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
    ...blackhole.map((q): UnifiedBlackholeRoute => ({ kind: "blackhole", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "blackhole", venueId: q.venueId, stable: q.stable, pair: q.pools[0], path: [...q.path], fees: [...q.fees] } })),
    ...curve.map((q): UnifiedCurveRoute => ({ kind: "curve", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: 1, priceImpactBps: null, best: false, quote: q, planner: { kind: "curve", venueId: q.venueId, pool: q.pool, i: q.i, j: q.j, underlying: q.underlying, family: q.family, path: [...q.path], fees: [...q.fees] } })),
    ...clamm.map((q): UnifiedClammRoute => ({ kind: "clamm", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "clamm", venueId: q.venueId, legs: q.legs.map(l => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
  ];
  routes.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1) || x.hops - y.hops || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  if (routes.length) routes[0].best = true;
  return routes;
}
