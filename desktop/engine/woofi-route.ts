// Ported from J-KAMMA/realdex-oss src/v01/woofi-route.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { isRpcReadFailure } from "./price-history";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Pure planning for WOOFi (WooPPV2, the on-chain synthetic proactive market maker). Nothing here signs,
// sends or approves anything: it only reads (agreed across every listed host at one block) and builds a
// plan the caller must still show to the user and have signed locally. Execution is gated by the same
// V2_EXECUTION_CHAIN_IDS constant as the other venues.
//
// WOOFi prices from its own on-chain oracle (Wooracle), which a keeper updates every few seconds. A
// quote is only trusted while that oracle says its price is feasible (fresh and inside its bound); a
// stale oracle, a paused pool or a `query` the pool rejects leaves the venue out and stops a plan.
// Execution goes through the official WooRouterV2.swap: the user approves the router for exactly the
// input amount, and the router pulls it into the pool and pays `to` directly. The router's `rebateTo`
// (the broker address that would earn a rebate) is always the zero address: RealDEX takes no fee.

// Where the listed addresses come from (checked on chain at Optimism, Arbitrum One and Base, 2026-12-03):
//  - WooPPV2 ("WooPPV2.2") 0x5520385bFcf07Ec87C4c53A7d8d65595Dff69FA4 and WooRouterV2 0x4c4AF8DBc524681930a27b2F1Af5bcC8062E6fB7
//    are the same on all three chains, from WOOFi's developer docs, learn.woo.org/woofi-docs/woofi-dev-docs/references/readme/
//    (op-mainnet, arbitrum-one, base), and the contract sources are github.com/woonetwork/WooPoolV2 (WooPPV2.sol, WooRouterV2.sol).
//  - The oracle 0xf9b0c8Ee13AE2fC0665764ecbdB417685dEa8081 (also the same on all three) is what WooPPV2.wooracle() returns on chain;
//    the docs page still lists older oracle contracts, so the pool is the source of truth. A pool that changes oracle fails closed.
//  - KyberSwap routes through this pool as "woofi-v3" (pool type "woofi-v21"), see route-hints.ts.

export const WOOFI_VENUES_SCHEMA = "realdex.woofi-venues.v1";
// Avalanche, Polygon and Linea were added 2026-12-04. Pool 0x5520...9FA4 and router 0x4c4A...6fB7 are the addresses learn.woo.org/dev-docs/references lists for all three
// (and getCode is non-empty, router.wooPool() = the pool). The oracle is what the pool itself returns from wooracle(): 0xf9b0...8081 on Avalanche and Polygon
// (the docs still list older oracle contracts there), 0x2A37...A5a6 on Linea (the same as the docs). A pool that changes oracle fails closed.
const MAX_VENUES = 30;
const ZERO = "0x0000000000000000000000000000000000000000";
const ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "pool", "router", "wooracle"] as const;

export type WoofiVenueSpec = { id: string; label: string; kind: "woofi"; chainId: number; rpcs: string[]; pool: string; router: string; wooracle: string };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("WOOFI_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied WOOFi venue list. Unknown fields, kinds or shapes are refused. */
export function parseWoofiVenues(input: unknown): WoofiVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (keys.some(key => !(key in item)) || Object.keys(item).some(name => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "WOOFI_VENUES_INVALID");
  if (list.schema !== WOOFI_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("WOOFI_VENUES_INVALID");
  const venues = list.venues.map((value): WoofiVenueSpec => {
    const item = exact(value, VENUE_KEYS, "WOOFI_VENUES_ENTRY_INVALID");
    if (item.kind !== "woofi") throw new Error("WOOFI_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("WOOFI_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const pool = address(item.pool), router = address(item.router), wooracle = address(item.wooracle);
    if (new Set([pool, router, wooracle]).size !== 3) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "woofi", chainId: item.chainId as number, rpcs, pool, router, wooracle };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("WOOFI_VENUES_ENTRY_INVALID");
  return venues;
}

const POOL = new Interface([
  "function quoteToken() view returns (address)", "function wooracle() view returns (address)", "function paused() view returns (bool)",
  "function query(address fromToken, address toToken, uint256 fromAmount) view returns (uint256 toAmount)",
  "function tryQuery(address fromToken, address toToken, uint256 fromAmount) view returns (uint256 toAmount)",
  "function tokenInfos(address) view returns (uint192 reserve, uint16 feeRate, uint128 maxGamma, uint128 maxNotionalSwap)",
]);
const ROUTER = new Interface([
  "function wooPool() view returns (address)", "function quoteToken() view returns (address)",
  "function querySwap(address fromToken, address toToken, uint256 fromAmount) view returns (uint256 toAmount)",
  "function swap(address fromToken, address toToken, uint256 fromAmount, uint256 minToAmount, address to, address rebateTo) payable returns (uint256 realToAmount)",
]);
const ORACLE = new Interface([
  "function state(address base) view returns ((uint128 price, uint64 spread, uint64 coeff, bool woFeasible))",
  "function isWoFeasible(address base) view returns (bool)", "function quoteToken() view returns (address)",
]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const word = (data: string) => { if (!isWord(data)) throw new Error("WOOFI_IDENTITY_MISMATCH"); return BigInt(data); };
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("WOOFI_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const wordBool = (data: string) => { const v = word(data); if (v > 1n) throw new Error("WOOFI_IDENTITY_MISMATCH"); return v === 1n; };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("WOOFI_ADDRESS_INVALID"); } };

type WoofiRef = Pick<WoofiVenueSpec, "chainId" | "rpcs" | "pool" | "router" | "wooracle">;
type Ctx = { linkage: Map<string, Promise<string>>; tokens: Map<string, Promise<{ feeRate: number }>> };
const newCtx = (): Ctx => ({ linkage: new Map(), tokens: new Map() });

async function assertChain(v: WoofiRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("WOOFI_CHAIN_MISMATCH");
}

/** Anything that is not a plain host failure is the contract refusing: it is named, never retried as a quote. */
const asRejection = (code: string) => (reason: unknown): never => {
  if (reason instanceof Error && (isRpcReadFailure(reason) || reason.message.startsWith("WOOFI_"))) throw reason;
  throw new Error(code);
};

/**
 * The router must pay into the listed pool, both must name one quote token, the pool must price from the
 * listed Wooracle, and the pool must not be paused. Returns the quote token.
 */
async function assertLinkage(v: WoofiRef, readers: V2Readers, block: number): Promise<string> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const [routerPool, routerQuote, poolQuote, poolOracle, paused, oracleQuote] = await Promise.all([
    call(v.router, ROUTER.encodeFunctionData("wooPool")), call(v.router, ROUTER.encodeFunctionData("quoteToken")),
    call(v.pool, POOL.encodeFunctionData("quoteToken")), call(v.pool, POOL.encodeFunctionData("wooracle")), call(v.pool, POOL.encodeFunctionData("paused")),
    call(v.wooracle, ORACLE.encodeFunctionData("quoteToken")),
  ]);
  const quote = wordAddress(poolQuote);
  if (wordAddress(routerPool) !== v.pool.toLowerCase() || wordAddress(routerQuote) !== quote || wordAddress(poolOracle) !== v.wooracle.toLowerCase() || wordAddress(oracleQuote) !== quote || quote === ZERO) throw new Error("WOOFI_IDENTITY_MISMATCH");
  if (wordBool(paused)) throw new Error("WOOFI_POOL_PAUSED");
  return quote;
}

/** A listed token: the pool holds some of it and, for a base token, the oracle has a feasible price for it. */
async function readToken(v: WoofiRef, token: string, quote: string, readers: V2Readers, block: number, failure: string): Promise<{ feeRate: number }> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const info = await call(v.pool, POOL.encodeFunctionData("tokenInfos", [token]));
  let reserve: bigint, feeRate: bigint, maxGamma: bigint, maxNotional: bigint;
  try { [reserve, feeRate, maxGamma, maxNotional] = POOL.decodeFunctionResult("tokenInfos", info) as unknown as bigint[]; } catch { throw new Error("WOOFI_IDENTITY_MISMATCH"); }
  if (reserve <= 0n) throw new Error(failure);
  if (token === quote) return { feeRate: Number(feeRate) };
  if (maxGamma <= 0n || maxNotional <= 0n || feeRate > 100_000n) throw new Error(failure);
  const [state, feasible] = await Promise.all([call(v.wooracle, ORACLE.encodeFunctionData("state", [token])), call(v.wooracle, ORACLE.encodeFunctionData("isWoFeasible", [token]))]);
  let price: bigint, woFeasible: boolean;
  try { const s = ORACLE.decodeFunctionResult("state", state)[0]; price = BigInt(s.price); woFeasible = s.woFeasible === true; } catch { throw new Error("WOOFI_IDENTITY_MISMATCH"); }
  // The oracle itself marks a price infeasible once it is older than its stale window or outside its bound.
  if (!woFeasible || !wordBool(feasible) || price <= 0n) throw new Error("WOOFI_ORACLE_STALE");
  return { feeRate: Number(feeRate) };
}

type RouteProof = { amountOut: bigint; feeRate: number };

/** Proves the venue, both tokens and the oracle at one block, then reads the amount out three ways on chain: the pool's `query`, its `tryQuery` and the router's `querySwap` must all agree. */
async function proveSwap(v: WoofiRef, from: string, to: string, amountIn: bigint, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx()): Promise<RouteProof> {
  const lk = `${v.chainId}|${v.pool}|${v.router}|${v.wooracle}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) { linked = assertLinkage(v, readers, block); ctx.linkage.set(lk, linked); }
  const quote = await linked;
  if (from === to) throw new Error("WOOFI_ROUTE_INVALID");
  const reads = [from, to].map(token => {
    const key = `${lk}|${token}`;
    let p = ctx.tokens.get(key);
    if (!p) { p = readToken(v, token, quote, readers, block, failure); ctx.tokens.set(key, p); }
    return p;
  });
  const [a, b] = await Promise.all(reads);
  const feeRate = Math.max(a.feeRate, b.feeRate);
  const call = (target: string, data: string) => readers.call(v.rpcs, target, data, block);
  const [q, t, r] = await Promise.all([
    call(v.pool, POOL.encodeFunctionData("query", [from, to, amountIn])).catch(asRejection("WOOFI_QUERY_REJECTED")),
    call(v.pool, POOL.encodeFunctionData("tryQuery", [from, to, amountIn])).catch(asRejection("WOOFI_QUERY_REJECTED")),
    call(v.router, ROUTER.encodeFunctionData("querySwap", [from, to, amountIn])).catch(asRejection("WOOFI_QUERY_REJECTED")),
  ]);
  const amountOut = word(q);
  if (word(t) !== amountOut || word(r) !== amountOut) throw new Error("WOOFI_IDENTITY_MISMATCH");
  if (amountOut <= 0n) throw new Error(failure);
  return { amountOut, feeRate };
}

// ---- Quotes for the unified list ----

export type WoofiRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  /** Token addresses in swap order (always a single hop: the pool prices base-to-base through its quote token itself). */
  path: string[]; pools: string[];
  /** Pool fee in millionths (3000 is 0.3%): the pool's fee rate, which is in hundred-thousandths, times ten. */
  fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1; best: false;
};

/** Quotes one token pair on every listed WOOFi venue of the chain, agreed on all of each venue's hosts. A venue whose reads fail, disagree or find a stale oracle yields nothing. */
export async function quoteWoofiVenues(venues: readonly WoofiVenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers): Promise<WoofiRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("WOOFI_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b || a === ETH_PLACEHOLDER || b === ETH_PLACEHOLDER) throw new Error("WOOFI_ROUTE_INVALID");
  const one = async (v: WoofiVenueSpec): Promise<WoofiRouteQuote[]> => {
    await assertChain(v, readers);
    const block = await readers.head(v.rpcs);
    const proof = await proveSwap(v, a, b, amountIn, readers, block, "WOOFI_POOL_NOT_FOUND");
    return [{ id: `woofi:${v.id}`, venueId: v.id, label: v.label, chainId: v.chainId, path: [a, b], pools: [v.pool], fees: [proof.feeRate * 10], tokenIn: a, tokenOut: b, amountIn, amountOut: proof.amountOut, hops: 1, best: false }];
  };
  return (await Promise.all(venues.map(v => one(v).catch(() => [] as WoofiRouteQuote[])))).flat();
}

// ---- Plans ----

export type WoofiSwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  /** The router has no on-chain deadline: this is the time after which the plan is no longer used (the minimum output is what protects the swap). */
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; pool: string; router: string; wooracle: string; pools: string[]; path: string[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** Decodes the calldata and requires every field to equal the plan; the rebate address must be zero. */
function assertCalldata(plan: WoofiSwapPlan): void {
  const r = plan.route, bad = () => new Error("WOOFI_CALLDATA_MISMATCH");
  if (r.path.length !== 2 || !same(r.path[0], r.tokenIn) || !same(r.path[1], r.tokenOut) || same(r.tokenIn, r.tokenOut) || same(r.tokenIn, ETH_PLACEHOLDER) || same(r.tokenOut, ETH_PLACEHOLDER)) throw bad();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad();
  if (!same(plan.swap.to, r.router) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swap") throw bad();
  const [fromToken, toToken, fromAmount, minToAmount, to, rebateTo] = parsed.args;
  if (!same(fromToken, r.tokenIn) || !same(toToken, r.tokenOut) || BigInt(fromAmount) !== r.amountIn || BigInt(minToAmount) !== plan.amountOutMin || !same(to, r.recipient) || !same(rebateTo, ZERO)) throw bad();
}

/**
 * Builds a swap plan for one WOOFi venue: approve the router for exactly `amountIn`, then
 * WooRouterV2.swap(tokenIn, tokenOut, amountIn, minToAmount, recipient, 0x0). Execution stays gated by
 * V2_EXECUTION_CHAIN_IDS. Both tokens must be ERC-20 addresses (wrapped native, not the ETH placeholder).
 */
export async function buildWoofiSwapPlan(input: { venue: WoofiVenueSpec; tokenIn: string; tokenOut: string; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<WoofiSwapPlan> {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("WOOFI_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("WOOFI_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("WOOFI_DEADLINE_INVALID");
  const recipient = normalize(input.recipient), tokenIn = normalize(input.tokenIn), tokenOut = normalize(input.tokenOut);
  const router = venue.router.toLowerCase(), pool = venue.pool.toLowerCase();
  if (recipient === ZERO || recipient === router || recipient === pool) throw new Error("WOOFI_ADDRESS_INVALID");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER || tokenOut === ETH_PLACEHOLDER) throw new Error("WOOFI_ROUTE_INVALID");
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap(venue, tokenIn, tokenOut, amountIn, readers, block, "WOOFI_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("WOOFI_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: ROUTER.encodeFunctionData("swap", [tokenIn, tokenOut, amountIn, amountOutMin, recipient, ZERO]), value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], pool, router, wooracle: venue.wooracle.toLowerCase(), pools: [pool], path: [tokenIn, tokenOut], tokenIn, tokenOut, amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.woofi-route-quote.v1", base.chainId, router, pool, base.route.wooracle, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: WoofiSwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the venue (router, pool, oracle, tokens) at a fresh agreed block just before signing. A
 * changed identity aborts with WOOFI_IDENTITY_MISMATCH, an oracle that is no longer feasible with
 * WOOFI_ORACLE_STALE, a quote below the signed minimum with WOOFI_QUOTE_BELOW_MINIMUM. With
 * `nowSeconds` it also refuses an expired plan or one dated further out than 300 s.
 */
export async function revalidateWoofiSwapPlan(plan: WoofiSwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("WOOFI_DEADLINE_INVALID");
  const r = plan.route;
  const ref: WoofiRef = { chainId: plan.chainId, rpcs: r.rpcs, pool: r.pool, router: r.router, wooracle: r.wooracle };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap(ref, r.tokenIn, r.tokenOut, r.amountIn, readers, block, "WOOFI_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("WOOFI_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
