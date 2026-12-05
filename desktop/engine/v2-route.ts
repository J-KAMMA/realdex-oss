// Ported from J-KAMMA/realdex-oss src/v01/v2-route.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { agreedAnswers, agreedCall, rpc, urgentReadsActive } from "./price-history";
import type { V2MarketSpec } from "./uniswap-v2-market";

// Pure planning for single-hop Uniswap V2 Router02 swaps. Nothing here signs, sends or
// approves anything: it only reads (agreed across every listed host) and builds a plan
// that the caller must still show to the user and have signed locally.
// Chains where signing is enabled: Base Sepolia, Base, Arbitrum One, Ethereum, Polygon PoS, BNB
// Chain and Avalanche C-Chain (owner decision 2026-11-28, "anything to work"), plus Optimism
// (owner decision 2026-11-30, "cover more"), and on 2026-12-01 (owner: widen coverage) Unichain, World Chain,
// Celo, Zora, ZKsync Era, Monad, Linea, Ink and Gnosis, each verified live on two hosts. A constant, not a setting; every other chain is
// refused before any read. The V3 planner uses this same list.
export const V2_EXECUTION_CHAIN_IDS: readonly number[] = Object.freeze([84532, 8453, 42161, 1, 137, 56, 43114, 10, 130, 480, 42220, 7777777, 324, 143, 59144, 57073, 100]);
export const V2_DEADLINE_SECONDS = 300;
export const V2_MAX_SLIPPAGE_BPS = 500;
const CONFIRMATIONS = 2;
const ZERO = "0x0000000000000000000000000000000000000000";

const ROUTER = new Interface(["function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, address[] path, address to, uint256 deadline) returns (uint256[] amounts)"]);

/** Block-pinned reads. `call` must return only answers every host gave identically. */
export type V2Readers = {
  chainId: (rpcs: string[]) => Promise<number>;
  head: (rpcs: string[]) => Promise<number>;
  call: (rpcs: string[], to: string, data: string, block: number) => Promise<string>;
};

/** Readers backed by public JSON-RPC hosts; disagreement between hosts fails closed. */
export function liveV2Readers(fetchImpl: typeof fetch = fetch): V2Readers {
  return {
    chainId: async rpcs => {
      const urgent = urgentReadsActive();
      const [id] = await agreedAnswers(rpcs, async (endpoint, spareLeft) => { const v = await rpc(endpoint, "eth_chainId", [], fetchImpl, spareLeft ? 0 : 2, urgent); if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("V01_PRICE_RPC_FAILED"); return BigInt(v); }, id => id.toString());
      return Number(id);
    },
    head: async rpcs => {
      const urgent = urgentReadsActive();
      // Heads differ by a block or two between hosts; every call then reads the lowest one, minus confirmations.
      const heads = await agreedAnswers(rpcs, async (endpoint, spareLeft) => { const v = await rpc(endpoint, "eth_blockNumber", [], fetchImpl, spareLeft ? 0 : 2, urgent); if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("V01_PRICE_RPC_FAILED"); return Number(BigInt(v)); }, () => "");
      const head = Math.min(...heads) - CONFIRMATIONS;
      if (!(head > 0)) throw new Error("V01_PRICE_RPC_FAILED");
      return head;
    },
    call: (rpcs, to, data, block) => agreedCall(rpcs, to, data, block, fetchImpl),
  };
}

/** Exact Uniswap V2 getAmountOut, generalised to a fee in basis points (30 is the 997/1000 rule). */
export function v2AmountOut(amountIn: bigint, reserveIn: bigint, reserveOut: bigint, feeBps: number): bigint {
  if (typeof amountIn !== "bigint" || typeof reserveIn !== "bigint" || typeof reserveOut !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  if (reserveIn <= 0n || reserveOut <= 0n) throw new Error("V2_INSUFFICIENT_LIQUIDITY");
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps >= 10_000) throw new Error("V2_FEE_INVALID");
  const withFee = amountIn * BigInt(10_000 - feeBps);
  return (withFee * reserveOut) / (reserveIn * 10_000n + withFee);
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const word = (data: string, index: number) => BigInt("0x" + data.slice(2 + index * 64, 2 + (index + 1) * 64));
const pad = (value: string) => value.slice(2).toLowerCase().padStart(64, "0");
const wordAddress = (data: string) => { if (!/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("V2_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("V2_ADDRESS_INVALID"); } };

type Orientation = { tokenIn: string; tokenOut: string; baseIsIn: boolean };
function orient(market: V2MarketSpec, tokenIn: string, tokenOut?: string): Orientation {
  const a = normalize(tokenIn), base = market.base.address.toLowerCase(), quote = market.quote.address.toLowerCase();
  if (a === base && (tokenOut === undefined || normalize(tokenOut) === quote)) return { tokenIn: base, tokenOut: quote, baseIsIn: true };
  if (a === quote && (tokenOut === undefined || normalize(tokenOut) === base)) return { tokenIn: quote, tokenOut: base, baseIsIn: false };
  throw new Error("V2_TOKEN_MISMATCH");
}

export type V2PairState = { block: number; reserveBase: bigint; reserveQuote: bigint };

/** Reads the pair at one agreed block after proving the listed factory maps the listed tokens to it. */
export async function readV2PairState(market: V2MarketSpec, readers: V2Readers, block?: number): Promise<V2PairState & { baseIsToken0: boolean }> {
  if (await readers.chainId(market.rpcs) !== market.chainId) throw new Error("V2_CHAIN_MISMATCH");
  const at = block ?? await readers.head(market.rpcs);
  const call = (to: string, data: string) => readers.call(market.rpcs, to, data, at);
  const [listed, token0, token1, reserves] = await Promise.all([
    call(market.factory, "0xe6a43905" + pad(market.base.address) + pad(market.quote.address)),
    call(market.pair, "0x0dfe1681"), call(market.pair, "0xd21220a7"), call(market.pair, "0x0902f1ac"),
  ]);
  if (wordAddress(listed) !== market.pair.toLowerCase()) throw new Error("V2_IDENTITY_MISMATCH");
  const t0 = wordAddress(token0), t1 = wordAddress(token1);
  const base = market.base.address.toLowerCase(), quote = market.quote.address.toLowerCase();
  const baseIsToken0 = t0 === base;
  if (!(baseIsToken0 ? t1 === quote : t0 === quote && t1 === base)) throw new Error("V2_IDENTITY_MISMATCH");
  if (!/^0x[0-9a-f]{192}$/i.test(reserves)) throw new Error("V2_IDENTITY_MISMATCH");
  const r0 = word(reserves, 0), r1 = word(reserves, 1);
  return { block: at, baseIsToken0, reserveBase: baseIsToken0 ? r0 : r1, reserveQuote: baseIsToken0 ? r1 : r0 };
}

async function assertRouter(market: V2MarketSpec, readers: V2Readers, block: number): Promise<string> {
  if (!market.router) throw new Error("V2_ROUTER_MISSING");
  const factory = await readers.call(market.rpcs, market.router, "0xc45a0155", block);
  if (wordAddress(factory) !== market.factory.toLowerCase()) throw new Error("V2_IDENTITY_MISMATCH");
  return market.router.toLowerCase();
}

export type V2Reserves = { reserveBase: bigint; reserveQuote: bigint };
export type V2Quote = { marketId: string; label: string; chainId: number; feeBps: number; tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; priceImpactBps: number; best: boolean };

/**
 * Quotes every listed venue of this token pair and returns them best-first. Venues on
 * different chains are never compared: candidates are grouped by chain and `best` marks
 * the winner of each chain. Venues with an empty pool are left out.
 */
export async function bestV2Quote(markets: readonly V2MarketSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readReserves: (market: V2MarketSpec) => Promise<V2Reserves>, chainId?: number): Promise<V2Quote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b) throw new Error("V2_TOKEN_MISMATCH");
  const matching = markets.filter(m => (chainId === undefined || m.chainId === chainId) && ((m.base.address === a && m.quote.address === b) || (m.base.address === b && m.quote.address === a)));
  const quotes = (await Promise.all(matching.map(async (m): Promise<V2Quote | null> => {
    const o = orient(m, a, b);
    const { reserveBase, reserveQuote } = await readReserves(m);
    const [rIn, rOut] = o.baseIsIn ? [reserveBase, reserveQuote] : [reserveQuote, reserveBase];
    if (rIn <= 0n || rOut <= 0n) return null;
    const amountOut = v2AmountOut(amountIn, rIn, rOut, m.feeBps);
    // Price impact of the trade size itself, fee excluded: amountIn / (reserveIn + amountIn).
    const priceImpactBps = Number((amountIn * 10_000n) / (rIn + amountIn));
    return { marketId: m.id, label: m.label, chainId: m.chainId, feeBps: m.feeBps, tokenIn: o.tokenIn, tokenOut: o.tokenOut, amountIn, amountOut, priceImpactBps, best: false };
  }))).filter((q): q is V2Quote => q !== null);
  quotes.sort((x, y) => x.chainId - y.chainId || (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1));
  const seen = new Set<number>();
  for (const q of quotes) if (!seen.has(q.chainId)) { seen.add(q.chainId); q.best = true; }
  return quotes;
}

export type V2SwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  deadline: number;
  quoteFingerprint: string;
  route: { marketId: string; rpcs: string[]; factory: string; pair: string; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; feeBps: number; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** Decodes the calldata and requires every field to equal the plan. */
function assertCalldata(plan: V2SwapPlan): void {
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw new Error("V2_CALLDATA_MISMATCH");
  const [amountIn, amountOutMin, path, to, deadline] = parsed.args;
  const r = plan.route;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline)
    || path.length !== 2 || !same(path[0], r.tokenIn) || !same(path[1], r.tokenOut) || !same(to, r.recipient)
    || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw new Error("V2_CALLDATA_MISMATCH");
}

function fingerprint(plan: Omit<V2SwapPlan, "quoteFingerprint">, reserves: V2Reserves): string {
  const r = plan.route;
  return keccak256(toUtf8Bytes(JSON.stringify(["realdex.v2-quote.v1", plan.chainId, plan.swap.to.toLowerCase(), r.factory, r.pair, r.tokenIn, r.tokenOut, r.amountIn.toString(), plan.amountOutMin.toString(), plan.expectedOut.toString(), plan.deadline, r.recipient, r.feeBps, r.block, reserves.reserveBase.toString(), reserves.reserveQuote.toString()])));
}

export async function buildV2SwapPlan(input: { market: V2MarketSpec; tokenIn: string; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<V2SwapPlan> {
  const { market, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(market.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V2_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V2_DEADLINE_INVALID");
  const recipient = normalize(input.recipient);
  if (recipient === ZERO) throw new Error("V2_ADDRESS_INVALID");
  const o = orient(market, input.tokenIn);
  if (!market.router) throw new Error("V2_ROUTER_MISSING");
  const block = await readers.head(market.rpcs);
  const [router, state] = await Promise.all([assertRouter(market, readers, block), readV2PairState(market, readers, block)]);
  const [rIn, rOut] = o.baseIsIn ? [state.reserveBase, state.reserveQuote] : [state.reserveQuote, state.reserveBase];
  const expectedOut = v2AmountOut(amountIn, rIn, rOut, market.feeBps);
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const data = ROUTER.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, [o.tokenIn, o.tokenOut], recipient, deadline]);
  const base: Omit<V2SwapPlan, "quoteFingerprint"> = {
    chainId: market.chainId,
    approval: { token: o.tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n },
    amountOutMin, expectedOut, deadline,
    route: { marketId: market.id, rpcs: [...market.rpcs], factory: market.factory.toLowerCase(), pair: market.pair.toLowerCase(), tokenIn: o.tokenIn, tokenOut: o.tokenOut, amountIn, recipient, feeBps: market.feeBps, slippageBps, block },
  };
  const plan: V2SwapPlan = { ...base, quoteFingerprint: fingerprint(base, state) };
  assertCalldata(plan);
  return plan;
}

/** Re-reads the venue just before signing; any identity change or a quote below the minimum aborts. */
export async function revalidateV2SwapPlan(plan: V2SwapPlan, readers: V2Readers): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  const r = plan.route;
  // The plan's own route is the identity to re-prove: tokenIn plays the base role here.
  const view = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, pair: r.pair, base: { address: r.tokenIn }, quote: { address: r.tokenOut }, router: plan.swap.to } as unknown as V2MarketSpec;
  const block = await readers.head(r.rpcs);
  const [, state] = await Promise.all([assertRouter(view, readers, block), readV2PairState(view, readers, block)]);
  const expectedOut = v2AmountOut(r.amountIn, state.reserveBase, state.reserveQuote, r.feeBps);
  if (expectedOut < plan.amountOutMin) throw new Error("V2_QUOTE_BELOW_MINIMUM");
  return { expectedOut, block };
}

// ---- Routes: direct pairs and two-hop paths through one intermediate token ----
// A two-hop route A -> X -> B is allowed only when both legs are list entries on the same chain
// with the same factory and the same router: Router02 can only route inside its own factory.

export type V2RouteLegQuote = { marketId: string; pair: string; tokenIn: string; tokenOut: string; feeBps: number; amountIn: bigint; amountOut: bigint; priceImpactBps: number };
export type V2RouteQuote = {
  id: string; chainId: number; factory: string; router: string | null;
  /** Token addresses in swap order, length 2 (direct) or 3 (two-hop). */
  path: string[];
  /** Market ids in swap order. */
  legs: string[];
  legQuotes: V2RouteLegQuote[]; tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint;
  /** Combined impact of the trade size across the legs, fee excluded. */
  priceImpactBps: number; hops: 1 | 2; best: boolean;
};

const otherToken = (m: V2MarketSpec, token: string) => { const b = m.base.address.toLowerCase(), q = m.quote.address.toLowerCase(); return token === b ? q : token === q ? b : null; };

function quoteLegs(legs: { market: V2MarketSpec; tokenIn: string; reserves: V2Reserves }[], amountIn: bigint): V2RouteQuote | null {
  let amount = amountIn, keep = 10_000n;
  const legQuotes: V2RouteLegQuote[] = [];
  for (const { market: m, tokenIn: t, reserves } of legs) {
    const o = orient(m, t);
    const [rIn, rOut] = o.baseIsIn ? [reserves.reserveBase, reserves.reserveQuote] : [reserves.reserveQuote, reserves.reserveBase];
    if (rIn <= 0n || rOut <= 0n || amount <= 0n) return null;
    const out = v2AmountOut(amount, rIn, rOut, m.feeBps);
    if (out <= 0n) return null;
    const impact = (amount * 10_000n) / (rIn + amount);
    keep = (keep * (10_000n - impact)) / 10_000n;
    legQuotes.push({ marketId: m.id, pair: m.pair.toLowerCase(), tokenIn: o.tokenIn, tokenOut: o.tokenOut, feeBps: m.feeBps, amountIn: amount, amountOut: out, priceImpactBps: Number(impact) });
    amount = out;
  }
  const first = legs[0].market;
  return {
    id: legQuotes.map(l => l.marketId).join("+"), chainId: first.chainId, factory: first.factory.toLowerCase(), router: first.router ? first.router.toLowerCase() : null,
    path: [legQuotes[0].tokenIn, ...legQuotes.map(l => l.tokenOut)], legs: legQuotes.map(l => l.marketId), legQuotes,
    tokenIn: legQuotes[0].tokenIn, tokenOut: legQuotes[legQuotes.length - 1].tokenOut, amountIn, amountOut: amount,
    priceImpactBps: Number(10_000n - keep), hops: legs.length === 1 ? 1 : 2, best: false,
  };
}

/**
 * Quotes every direct venue and every two-hop path through one intermediate token, best-first
 * within each chain (`best` marks each chain's winner). Legs of a two-hop path must share chain,
 * factory and router. Routes are never compared across chains. Empty pools drop the routes using them.
 */
export async function bestV2Route(markets: readonly V2MarketSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readReserves: (market: V2MarketSpec) => Promise<V2Reserves>, chainId?: number): Promise<V2RouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b) throw new Error("V2_TOKEN_MISMATCH");
  const scoped = markets.filter(m => chainId === undefined || m.chainId === chainId);
  const candidates: { market: V2MarketSpec; tokenIn: string }[][] = [];
  for (const m of scoped) {
    const x = otherToken(m, a);
    if (x === null) continue;
    if (x === b) { candidates.push([{ market: m, tokenIn: a }]); continue; }
    if (!m.router) continue;
    for (const n of scoped) {
      if (n === m || n.chainId !== m.chainId || !n.router || n.router.toLowerCase() !== m.router.toLowerCase() || n.factory.toLowerCase() !== m.factory.toLowerCase()) continue;
      if (otherToken(n, x) === b) candidates.push([{ market: m, tokenIn: a }, { market: n, tokenIn: x }]);
    }
  }
  const reads = new Map<V2MarketSpec, Promise<V2Reserves>>();
  const read = (m: V2MarketSpec) => { let p = reads.get(m); if (!p) { p = readReserves(m); reads.set(m, p); } return p; };
  const routes = (await Promise.all(candidates.map(async legs => quoteLegs(await Promise.all(legs.map(async l => ({ ...l, reserves: await read(l.market) }))), amountIn)))).filter((q): q is V2RouteQuote => q !== null);
  routes.sort((x, y) => x.chainId - y.chainId || (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1) || x.hops - y.hops || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  const seen = new Set<number>();
  for (const q of routes) if (!seen.has(q.chainId)) { seen.add(q.chainId); q.best = true; }
  return routes;
}

export type V2RoutePlanLeg = { marketId: string; rpcs: string[]; pair: string; tokenIn: string; tokenOut: string; feeBps: number };
export type V2RoutePlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  deadline: number;
  quoteFingerprint: string;
  route: { legs: V2RoutePlanLeg[]; factory: string; router: string; path: string[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

/** Decodes the calldata and requires every field, including the whole path, to equal the plan. */
function assertRouteCalldata(plan: V2RoutePlan): void {
  const r = plan.route;
  if (r.legs.length < 1 || r.legs.length > 2 || r.path.length !== r.legs.length + 1) throw new Error("V2_CALLDATA_MISMATCH");
  r.legs.forEach((leg, i) => { if (!same(leg.tokenIn, r.path[i]) || !same(leg.tokenOut, r.path[i + 1])) throw new Error("V2_CALLDATA_MISMATCH"); });
  if (new Set(r.path.map(t => t.toLowerCase())).size !== r.path.length) throw new Error("V2_CALLDATA_MISMATCH");
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw new Error("V2_CALLDATA_MISMATCH");
  const [amountIn, amountOutMin, path, to, deadline] = parsed.args;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline)
    || path.length !== r.path.length || path.some((p: string, i: number) => !same(p, r.path[i])) || !same(path[0], r.tokenIn) || !same(path[path.length - 1], r.tokenOut) || !same(to, r.recipient)
    || !same(plan.swap.to, plan.approval.spender) || !same(plan.swap.to, r.router) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw new Error("V2_CALLDATA_MISMATCH");
}

/** Proves every leg at one block on all of its hosts and returns the exact chained output. */
async function proveRoute(legs: V2RoutePlanLeg[], chainId: number, factory: string, router: string, amountIn: bigint, readers: V2Readers): Promise<{ block: number; out: bigint; states: V2PairState[] }> {
  const block = Math.min(...await Promise.all(legs.map(l => readers.head(l.rpcs))));
  const views = legs.map(l => ({ chainId, rpcs: l.rpcs, factory, pair: l.pair, base: { address: l.tokenIn }, quote: { address: l.tokenOut }, router }) as unknown as V2MarketSpec);
  const states = await Promise.all(views.map(async v => { const [, state] = await Promise.all([assertRouter(v, readers, block), readV2PairState(v, readers, block)]); return state; }));
  let amount = amountIn;
  states.forEach((s, i) => { amount = v2AmountOut(amount, s.reserveBase, s.reserveQuote, legs[i].feeBps); });
  return { block, out: amount, states };
}

/**
 * Builds a Router02 swapExactTokensForTokens plan for a one- or two-leg route. `legs` are the
 * list entries in swap order; they must share chain, factory and router and form a chain of
 * distinct tokens starting at `tokenIn`. Mainnet execution stays locked.
 */
export async function buildV2RoutePlan(input: { legs: readonly V2MarketSpec[]; tokenIn: string; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<V2RoutePlan> {
  const { legs: markets, amountIn, slippageBps, nowSeconds, readers } = input;
  if (markets.length < 1 || markets.length > 2) throw new Error("V2_ROUTE_INVALID");
  const first = markets[0];
  assertExecutionChain(first.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V2_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V2_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V2_DEADLINE_INVALID");
  const recipient = normalize(input.recipient);
  if (recipient === ZERO) throw new Error("V2_ADDRESS_INVALID");
  if (!first.router) throw new Error("V2_ROUTER_MISSING");
  const router = first.router.toLowerCase(), factory = first.factory.toLowerCase();
  const legs: V2RoutePlanLeg[] = [];
  let token = normalize(input.tokenIn);
  for (const m of markets) {
    if (m.chainId !== first.chainId || m.factory.toLowerCase() !== factory || !m.router || m.router.toLowerCase() !== router) throw new Error("V2_ROUTE_INVALID");
    const o = orient(m, token);
    legs.push({ marketId: m.id, rpcs: [...m.rpcs], pair: m.pair.toLowerCase(), tokenIn: o.tokenIn, tokenOut: o.tokenOut, feeBps: m.feeBps });
    token = o.tokenOut;
  }
  const path = [legs[0].tokenIn, ...legs.map(l => l.tokenOut)];
  if (new Set(path).size !== path.length) throw new Error("V2_ROUTE_INVALID");
  const { block, out: expectedOut, states } = await proveRoute(legs, first.chainId, factory, router, amountIn, readers);
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("V2_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const data = ROUTER.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, path, recipient, deadline]);
  const base = {
    chainId: first.chainId,
    approval: { token: path[0], spender: router, amount: amountIn },
    swap: { to: router, data, value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { legs, factory, router, path, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v2-route-quote.v1", base.chainId, router, factory, path, legs.map(l => [l.pair, l.feeBps]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block, states.map(s => [s.reserveBase.toString(), s.reserveQuote.toString()])])));
  const plan: V2RoutePlan = { ...base, quoteFingerprint };
  assertRouteCalldata(plan);
  return plan;
}

/** Re-proves every leg just before signing and recomputes the chained output; below the minimum aborts. */
export async function revalidateV2RoutePlan(plan: V2RoutePlan, readers: V2Readers): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertRouteCalldata(plan);
  const r = plan.route;
  const { block, out } = await proveRoute(r.legs, plan.chainId, r.factory, r.router, r.amountIn, readers);
  if (out < plan.amountOutMin) throw new Error("V2_QUOTE_BELOW_MINIMUM");
  return { expectedOut: out, block };
}
