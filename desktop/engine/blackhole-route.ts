// New for RealDEX (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { isRpcReadFailure } from "./price-history";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Pure planning for Blackhole's v2 (non-concentrated, Solidly-style) pools on Avalanche through its RouterV2. Nothing
// here signs, sends or approves anything: it only reads (agreed across every listed host at one block) and builds a
// plan the caller must still show to the user and have signed locally. Execution is gated by the same
// V2_EXECUTION_CHAIN_IDS constant as the other venues. Concentrated (CL) pools are never planned.
//
// Blackhole's Route struct is (pair, from, to, stable, concentrated, receiver), not Aerodrome's (from, to, stable, factory):
// the router sends the user's input straight to `routes[0].pair`, so that address is the one that matters. It is never taken
// from outside: it is the factory's own getPair answer, and the planner and the revalidation both re-read it. The router
// reverts unless the last route's `receiver` equals `to`, so both are the recipient. A route is priced by the pool's own
// getAmountOut and cross-checked against the RouterHelper's getAmountsOut, which is what the router itself calls.
//
// Where the listed addresses come from (docs.blackhole.xyz, and the verified sources on Avalanche C-Chain, checked on chain
// 2026-12-04): RouterV2 0x9EED160D7D8253DeC1A2A512e504DE5E7ff3C111 (verified source RouterV2.sol), PairFactory
// 0xfE926062Fb99CA5653080d6C14fE945Ad68c265C (what router.factory() returns), RouterHelper 0xB603a73eb0E8713b87F957051D5128548bCA37d7
// (what router.routerHelper() returns). The factory and the helper are upgradeable proxies owned by Blackhole; a changed router,
// factory or helper address fails closed. KyberSwap routes through these pools as "blackhole-v2" (see route-hints.ts).

export const BLACKHOLE_VENUES_SCHEMA = "realdex.blackhole-venues.v1";
const MAX_VENUES = 10;
const ZERO = "0x0000000000000000000000000000000000000000";
const ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "router", "factory", "helper"] as const;

export type BlackholeVenueSpec = { id: string; label: string; kind: "blackhole-v2"; chainId: number; rpcs: string[]; router: string; factory: string; helper: string };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("BLACKHOLE_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied Blackhole venue list. Unknown fields, kinds or shapes are refused. */
export function parseBlackholeVenues(input: unknown): BlackholeVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (keys.some(key => !(key in item)) || Object.keys(item).some(name => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "BLACKHOLE_VENUES_INVALID");
  if (list.schema !== BLACKHOLE_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("BLACKHOLE_VENUES_INVALID");
  const venues = list.venues.map((value): BlackholeVenueSpec => {
    const item = exact(value, VENUE_KEYS, "BLACKHOLE_VENUES_ENTRY_INVALID");
    if (item.kind !== "blackhole-v2") throw new Error("BLACKHOLE_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("BLACKHOLE_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const router = address(item.router), factory = address(item.factory), helper = address(item.helper);
    if (new Set([router, factory, helper]).size !== 3) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "blackhole-v2", chainId: item.chainId as number, rpcs, router, factory, helper };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("BLACKHOLE_VENUES_ENTRY_INVALID");
  return venues;
}

const ROUTE_TUPLE = "(address pair, address from, address to, bool stable, bool concentrated, address receiver)[]";
const FACTORY = new Interface(["function getPair(address,address,bool) view returns (address)", "function isPair(address) view returns (bool)", "function isPaused() view returns (bool)", "function getFee(address,bool) view returns (uint256)"]);
const PAIR = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function stable() view returns (bool)", "function getReserves() view returns (uint256,uint256,uint256)", "function getAmountOut(uint256,address) view returns (uint256)"]);
const ROUTER = new Interface([
  "function factory() view returns (address)", "function routerHelper() view returns (address)",
  `function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, ${ROUTE_TUPLE} routes, address to, uint256 deadline) returns (uint256[] amounts)`,
]);
const HELPER = new Interface([`function getAmountsOut(uint256 amountIn, ${ROUTE_TUPLE} routes) returns (uint256[] amounts, uint256[] priceBeforeSwap, uint256[] priceAfterSwap)`]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const word = (data: string) => { if (!isWord(data)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH"); return BigInt(data); };
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const wordBool = (data: string) => { const v = word(data); if (v > 1n) throw new Error("BLACKHOLE_IDENTITY_MISMATCH"); return v === 1n; };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("BLACKHOLE_ADDRESS_INVALID"); } };

type BlackholeRef = Pick<BlackholeVenueSpec, "chainId" | "rpcs" | "router" | "factory" | "helper">;
type Ctx = { linkage: Map<string, Promise<void>> };
const newCtx = (): Ctx => ({ linkage: new Map() });
type Proof = { pair: string; stable: boolean; amountOut: bigint; feePips: number };

async function assertChain(v: BlackholeRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("BLACKHOLE_CHAIN_MISMATCH");
}

/** The router must use the listed factory and helper, and the factory must not be paused. */
async function assertLinkage(v: BlackholeRef, readers: V2Readers, block: number, ctx: Ctx): Promise<void> {
  const key = `${v.chainId}|${v.router}|${v.factory}|${v.helper}|${block}`;
  let linked = ctx.linkage.get(key);
  if (!linked) {
    linked = (async () => {
      const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
      const [factory, helper, paused] = await Promise.all([call(v.router, ROUTER.encodeFunctionData("factory")), call(v.router, ROUTER.encodeFunctionData("routerHelper")), call(v.factory, FACTORY.encodeFunctionData("isPaused"))]);
      if (wordAddress(factory) !== v.factory.toLowerCase() || wordAddress(helper) !== v.helper.toLowerCase()) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
      if (wordBool(paused)) throw new Error("BLACKHOLE_POOL_PAUSED");
    })();
    ctx.linkage.set(key, linked);
    linked.catch(() => ctx.linkage.delete(key));
  }
  return linked;
}

const asRejection = (code: string) => (reason: unknown): never => {
  if (reason instanceof Error && (isRpcReadFailure(reason) || reason.message.startsWith("BLACKHOLE_"))) throw reason;
  throw new Error(code);
};

/**
 * Proves the pool of (from, to, stable) and quotes it at one block: the factory lists it (getPair and isPair), the pool
 * reports exactly these tokens and kind and holds reserves, and the pool's getAmountOut equals the helper's getAmountsOut
 * for the same route. `expectedPair` (a planned pool) must be the one the factory lists now.
 */
async function proveSwap(v: BlackholeRef, from: string, to: string, stable: boolean, amountIn: bigint, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx(), expectedPair?: string, receiver: string = ZERO): Promise<Proof> {
  if (from === to) throw new Error("BLACKHOLE_ROUTE_INVALID");
  await assertLinkage(v, readers, block, ctx);
  const call = (target: string, data: string) => readers.call(v.rpcs, target, data, block);
  const pair = wordAddress(await call(v.factory, FACTORY.encodeFunctionData("getPair", [from, to, stable])).catch(asRejection(failure)));
  if (pair === ZERO) throw new Error(failure);
  if (expectedPair && !same(pair, expectedPair)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  const [isPair, t0, t1, st, reserves, fee] = await Promise.all([
    call(v.factory, FACTORY.encodeFunctionData("isPair", [pair])), call(pair, PAIR.encodeFunctionData("token0")), call(pair, PAIR.encodeFunctionData("token1")),
    call(pair, PAIR.encodeFunctionData("stable")), call(pair, PAIR.encodeFunctionData("getReserves")), call(v.factory, FACTORY.encodeFunctionData("getFee", [pair, stable])),
  ]);
  const [lo, hi] = BigInt(from) < BigInt(to) ? [from, to] : [to, from];
  if (!wordBool(isPair) || wordAddress(t0) !== lo.toLowerCase() || wordAddress(t1) !== hi.toLowerCase() || wordBool(st) !== stable || !/^0x[0-9a-f]{192}$/i.test(reserves)) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  if (BigInt("0x" + reserves.slice(2, 66)) <= 0n || BigInt("0x" + reserves.slice(66, 130)) <= 0n) throw new Error(failure);
  const bps = word(fee);
  if (bps > 500n) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  const [fromPair, fromHelper] = await Promise.all([
    call(pair, PAIR.encodeFunctionData("getAmountOut", [amountIn, from])).catch(asRejection(failure)),
    call(v.helper, HELPER.encodeFunctionData("getAmountsOut", [amountIn, [{ pair, from, to, stable, concentrated: false, receiver }]])).catch(asRejection(failure)),
  ]);
  const amountOut = word(fromPair);
  let amounts: bigint[];
  try { amounts = (HELPER.decodeFunctionResult("getAmountsOut", fromHelper)[0] as bigint[]).map(BigInt); } catch { throw new Error("BLACKHOLE_IDENTITY_MISMATCH"); }
  if (amounts.length !== 2 || amounts[0] !== amountIn || amounts[1] !== amountOut) throw new Error("BLACKHOLE_IDENTITY_MISMATCH");
  if (amountOut <= 0n) throw new Error(failure);
  return { pair, stable, amountOut, feePips: Number(bps) * 100 };
}

// ---- Quotes for the unified list ----

export type BlackholeRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  /** Always one hop through one pool (stable or volatile, never concentrated). */
  stable: boolean; path: string[]; pools: string[];
  /** Pool fee in millionths (500 is 0.05%): the factory's fee in hundredths of a percent, times 100. */
  fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1; best: false;
};

/** One pool of one venue at one amount (see quoteSolidlyRoute): proved and quoted at the readers' head block. */
export async function quoteBlackholePool(v: BlackholeVenueSpec, from: string, to: string, stable: boolean, amount: bigint, readers: V2Readers): Promise<Proof> {
  await assertChain(v, readers);
  return proveSwap(v, normalize(from), normalize(to), stable, amount, readers, await readers.head(v.rpcs), "BLACKHOLE_POOL_NOT_FOUND");
}

/** Quotes one token pair on every listed Blackhole venue of the chain: the stable and the volatile v2 pool, whichever exist. Reads that fail or disagree leave that pool out. */
export async function quoteBlackholeVenues(venues: readonly BlackholeVenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers): Promise<BlackholeRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("BLACKHOLE_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b || a === ETH_PLACEHOLDER || b === ETH_PLACEHOLDER) throw new Error("BLACKHOLE_ROUTE_INVALID");
  const one = async (v: BlackholeVenueSpec): Promise<BlackholeRouteQuote[]> => {
    await assertChain(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx();
    const tries = await Promise.all([true, false].map(stable => proveSwap(v, a, b, stable, amountIn, readers, block, "BLACKHOLE_POOL_NOT_FOUND", ctx).catch(() => null)));
    return tries.filter((p): p is Proof => p !== null).map(p => ({ id: `blackhole:${v.id}:${p.stable ? "s" : "v"}`, venueId: v.id, label: v.label, chainId: v.chainId, stable: p.stable, path: [a, b], pools: [p.pair], fees: [p.feePips], tokenIn: a, tokenOut: b, amountIn, amountOut: p.amountOut, hops: 1 as const, best: false as const }));
  };
  return (await Promise.all(venues.map(v => one(v).catch(() => [] as BlackholeRouteQuote[])))).flat();
}

// ---- Plans ----

export type BlackholeSwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  /** Unix seconds: the router reverts after this time. */
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; router: string; factory: string; helper: string; pools: string[]; path: string[]; stable: boolean; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** Decodes the calldata and requires every field to equal the plan: the one route, a non-concentrated pool, receiver and `to` both the recipient. */
function assertCalldata(plan: BlackholeSwapPlan): void {
  const r = plan.route, bad = () => new Error("BLACKHOLE_CALLDATA_MISMATCH");
  if (r.path.length !== 2 || r.pools.length !== 1 || !same(r.path[0], r.tokenIn) || !same(r.path[1], r.tokenOut) || same(r.tokenIn, r.tokenOut) || same(r.tokenIn, ETH_PLACEHOLDER) || same(r.tokenOut, ETH_PLACEHOLDER)) throw bad();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad();
  if (!same(plan.swap.to, r.router) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw bad();
  const [amountIn, amountOutMin, routes, to, deadline] = parsed.args;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || !same(to, r.recipient) || Number(deadline) !== plan.deadline) throw bad();
  if (routes.length !== 1) throw bad();
  const leg = routes[0];
  if (!same(leg.pair, r.pools[0]) || !same(leg.from, r.tokenIn) || !same(leg.to, r.tokenOut) || leg.stable !== r.stable || leg.concentrated !== false || !same(leg.receiver, r.recipient)) throw bad();
}

/**
 * Builds a swap plan for one Blackhole v2 pool: approve the router for exactly `amountIn`, then
 * RouterV2.swapExactTokensForTokens(amountIn, amountOutMin, [route], recipient, deadline) with route =
 * (pair, tokenIn, tokenOut, stable, false, recipient). Execution stays gated by V2_EXECUTION_CHAIN_IDS. Both tokens must
 * be ERC-20 addresses (wrapped native, not the ETH placeholder).
 */
export async function buildBlackholeSwapPlan(input: { venue: BlackholeVenueSpec; stable: boolean; pair?: string; tokenIn: string; tokenOut: string; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<BlackholeSwapPlan> {
  const { venue, stable, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("BLACKHOLE_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("BLACKHOLE_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("BLACKHOLE_DEADLINE_INVALID");
  const recipient = normalize(input.recipient), tokenIn = normalize(input.tokenIn), tokenOut = normalize(input.tokenOut);
  const router = venue.router.toLowerCase();
  if (recipient === ZERO || recipient === router) throw new Error("BLACKHOLE_ADDRESS_INVALID");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER || tokenOut === ETH_PLACEHOLDER) throw new Error("BLACKHOLE_ROUTE_INVALID");
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap(venue, tokenIn, tokenOut, stable, amountIn, readers, block, "BLACKHOLE_POOL_NOT_FOUND", newCtx(), input.pair ? normalize(input.pair) : undefined, recipient);
  if (proof.pair === router || proof.pair === recipient) throw new Error("BLACKHOLE_ADDRESS_INVALID");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("BLACKHOLE_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const routes = [{ pair: proof.pair, from: tokenIn, to: tokenOut, stable, concentrated: false, receiver: recipient }];
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: ROUTER.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, routes, recipient, deadline]), value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], router, factory: venue.factory.toLowerCase(), helper: venue.helper.toLowerCase(), pools: [proof.pair], path: [tokenIn, tokenOut], stable, tokenIn, tokenOut, amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.blackhole-route-quote.v1", base.chainId, router, proof.pair, stable, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: BlackholeSwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves router, factory, helper and the pool (it must still be the planned one) at a fresh agreed block just before
 * signing. A changed identity aborts with BLACKHOLE_IDENTITY_MISMATCH, a quote below the signed minimum with
 * BLACKHOLE_QUOTE_BELOW_MINIMUM. With `nowSeconds` it also refuses an expired plan or one dated further out than 300 s.
 */
export async function revalidateBlackholeSwapPlan(plan: BlackholeSwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("BLACKHOLE_DEADLINE_INVALID");
  const r = plan.route;
  const ref: BlackholeRef = { chainId: plan.chainId, rpcs: r.rpcs, router: r.router, factory: r.factory, helper: r.helper };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap(ref, r.tokenIn, r.tokenOut, r.stable, r.amountIn, readers, block, "BLACKHOLE_IDENTITY_MISMATCH", newCtx(), r.pools[0], r.recipient);
  if (proof.amountOut < plan.amountOutMin) throw new Error("BLACKHOLE_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
