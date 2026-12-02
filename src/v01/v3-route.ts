import { Interface, getAddress, keccak256, solidityPacked, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "../release/evm-json-rpc-reader";
import { isRpcReadFailure } from "./price-history";
import type { V2MarketSpec } from "./uniswap-v2-market";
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

// ---- Quotes for the unified list ----

export type V3RouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  /** Token addresses in swap order, length 2 (direct) or 3 (two-hop). */
  path: string[]; fees: number[]; pools: string[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; gasEstimate: bigint; hops: 1 | 2; best: boolean;
};

async function quoteVenue(v: V3VenueSpec, a: string, b: string, amountIn: bigint, intermediates: readonly string[], readers: V2Readers): Promise<V3RouteQuote[]> {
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
  const push = (q: PathProof & { tokens: string[]; fees: number[] }) => out.push({
    id: `v3:${v.id}:${q.tokens.length === 2 ? q.fees[0] : `${q.fees[0]}-${q.fees[1]}@${q.tokens[1].slice(2, 8)}`}`, venueId: v.id, label: v.label, chainId: v.chainId,
    path: q.tokens, fees: q.fees, pools: q.pools, tokenIn: a, tokenOut: b, amountIn, amountOut: q.amountOut, gasEstimate: q.gasEstimate, hops: q.tokens.length === 2 ? 1 : 2, best: false,
  });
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
  return out;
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

function encodeSwap(path: readonly string[], fees: readonly number[], recipient: string, amountIn: bigint, amountOutMin: bigint, deadline: number): string {
  const inner = fees.length === 1
    ? ROUTER.encodeFunctionData("exactInputSingle", [{ tokenIn: path[0], tokenOut: path[1], fee: fees[0], recipient, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }])
    : ROUTER.encodeFunctionData("exactInput", [{ path: encodeV3Path(path, fees), recipient, amountIn, amountOutMinimum: amountOutMin }]);
  // SwapRouter02's structs carry no deadline; the multicall wrapper enforces it on chain.
  return ROUTER.encodeFunctionData("multicall", [deadline, [inner]]);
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

// ---- One list for V2 and V3 ----

export type UnifiedRouteBase = { id: string; label: string; chainId: number; tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1 | 2; priceImpactBps: number | null; best: boolean };
export type UnifiedV2Route = UnifiedRouteBase & { kind: "v2"; quote: V2RouteQuote; planner: { kind: "v2"; marketIds: string[] } };
export type UnifiedV3Route = UnifiedRouteBase & { kind: "v3"; quote: V3RouteQuote; planner: { kind: "v3"; venueId: string; path: string[]; fees: number[] } };
/** `path` and `fees` (millionths per leg) are repeated at the top of the planner so list code written for V3 reads it unchanged. */
export type UnifiedSolidlyRoute = UnifiedRouteBase & { kind: "solidly"; quote: SolidlyRouteQuote; planner: { kind: "solidly"; venueId: string; routes: SolidlyLeg[]; path: string[]; fees: number[] } };
export type UnifiedRoute = UnifiedV2Route | UnifiedV3Route | UnifiedSolidlyRoute;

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
export async function bestRoute(v2Markets: readonly V2MarketSpec[], v3Venues: readonly V3VenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, chainId: number, extraIntermediates: readonly string[] = [], solidlyVenues: readonly SolidlyVenueSpec[] = [], onlyTheseIntermediates = false): Promise<UnifiedRoute[]> {
  for (let attempt = 0; ; attempt++) {
    let failed = false;
    const watch = <R>(read: Promise<R>): Promise<R> => read.catch(error => { if (isRpcReadFailure(error)) failed = true; throw error; });
    const watched: V2Readers = { ...readers, chainId: rpcs => watch(readers.chainId(rpcs)), head: rpcs => watch(readers.head(rpcs)), call: (rpcs, to, data, block) => watch(readers.call(rpcs, to, data, block)) };
    const routes = await bestRouteOnce(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, watched, chainId, extraIntermediates, solidlyVenues, onlyTheseIntermediates);
    if (!failed) return routes;
    if (attempt >= 1) return routes;
  }
}

async function bestRouteOnce(v2Markets: readonly V2MarketSpec[], v3Venues: readonly V3VenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, chainId: number, extraIntermediates: readonly string[], solidlyVenues: readonly SolidlyVenueSpec[], onlyTheseIntermediates = false): Promise<UnifiedRoute[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V3_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b) throw new Error("V3_ROUTE_INVALID");
  const markets = v2Markets.filter(m => m.chainId === chainId);
  const venues = v3Venues.filter(v => v.chainId === chainId);
  const mids = new Set<string>(extraIntermediates.map(normalize));
  if (!onlyTheseIntermediates) for (const m of markets) { mids.add(m.base.address.toLowerCase()); mids.add(m.quote.address.toLowerCase()); }
  mids.delete(a); mids.delete(b);
  const intermediates = [...mids];
  const label = new Map(markets.map(m => [m.id, m.label]));
  const readReserves = async (m: V2MarketSpec) => { try { const s = await readV2PairState(m, readers); return { reserveBase: s.reserveBase, reserveQuote: s.reserveQuote }; } catch { return { reserveBase: 0n, reserveQuote: 0n }; } };
  const solidlyHere = solidlyVenues.filter(v => v.chainId === chainId);
  const [v2, v3, solidly] = await Promise.all([
    markets.length ? bestV2Route(markets, a, b, amountIn, readReserves, chainId) : Promise.resolve([] as V2RouteQuote[]),
    Promise.all(venues.map(v => quoteVenue(v, a, b, amountIn, intermediates, readers).catch(() => [] as V3RouteQuote[]))).then(x => x.flat()),
    solidlyHere.length ? quoteSolidlyVenues(solidlyHere, a, b, amountIn, intermediates, readers).catch(() => [] as SolidlyRouteQuote[]) : Promise.resolve([] as SolidlyRouteQuote[]),
  ]);
  const routes: UnifiedRoute[] = [
    ...v2.map((q): UnifiedV2Route => ({ kind: "v2", id: q.id, label: q.legs.map(id => label.get(id) ?? id).join(" → "), chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: q.priceImpactBps, best: false, quote: q, planner: { kind: "v2", marketIds: [...q.legs] } })),
    ...v3.map((q): UnifiedV3Route => ({ kind: "v3", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "v3", venueId: q.venueId, path: [...q.path], fees: [...q.fees] } })),
    ...solidly.map((q): UnifiedSolidlyRoute => ({ kind: "solidly", id: q.id, label: q.label, chainId: q.chainId, tokenIn: q.tokenIn, tokenOut: q.tokenOut, amountIn: q.amountIn, amountOut: q.amountOut, hops: q.hops, priceImpactBps: null, best: false, quote: q, planner: { kind: "solidly", venueId: q.venueId, routes: q.legs.map(l => ({ ...l })), path: [...q.path], fees: [...q.fees] } })),
  ];
  routes.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1) || x.hops - y.hops || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  if (routes.length) routes[0].best = true;
  return routes;
}
