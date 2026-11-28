import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { agreedCall, rpc } from "./price-history";
import type { V2MarketSpec } from "./uniswap-v2-market";

// Pure planning for single-hop Uniswap V2 Router02 swaps. Nothing here signs, sends or
// approves anything: it only reads (agreed across every listed host) and builds a plan
// that the caller must still show to the user and have signed locally.

// Mainnet execution waits for an owner legal review; this list is a constant, not configurable.
export const V2_EXECUTION_CHAIN_IDS: readonly number[] = Object.freeze([84532]);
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
      const ids = await Promise.all(rpcs.map(async endpoint => { const v = await rpc(endpoint, "eth_chainId", [], fetchImpl); if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("V01_PRICE_RPC_FAILED"); return BigInt(v); }));
      if (ids.some(id => id !== ids[0])) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      return Number(ids[0]);
    },
    head: async rpcs => {
      const heads = await Promise.all(rpcs.map(async endpoint => { const v = await rpc(endpoint, "eth_blockNumber", [], fetchImpl); if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("V01_PRICE_RPC_FAILED"); return Number(BigInt(v)); }));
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
