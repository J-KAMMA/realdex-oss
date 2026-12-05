import { Interface } from "ethers";
import marketExample from "./market-list.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { decodeV3Path, parseV3Venues } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// A tiny fake V3 chain for tests (no network). `rate[tokenIn]` is [numerator, denominator] applied to
// the input amount; `depth` (in input units) adds price impact: out = linear * depth / (depth + amount).
// Without `depth` a pool quotes linearly, which is how the older v3-route tests use it.

export const venue = parseV3Venues(venuesExample).find(v => v.id === "base-sepolia-univ3")!;
export const v2market = parseMarketList(marketExample).find(m => m.id === "base-sepolia-univ2-weth-usdc")!;
export const WETH = v2market.base.address, USDC = v2market.quote.address;
export const X = "0x" + "cd".repeat(20);
export const Y = "0x" + "ef".repeat(20);
export const RECIPIENT = "0x" + "ab".repeat(20);
export const NOW = 1_800_000_000;
export const lc = (s: string) => s.toLowerCase();
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");

const FACTORY = new Interface(["function getPool(address,address,uint24) view returns (address)"]);
const POOL = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function fee() view returns (uint24)", "function liquidity() view returns (uint128)"]);
const QUOTER = new Interface([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);

export type SimPool = { fee: number; a: string; b: string; liquidity: bigint; rate: Record<string, [bigint, bigint]>; depth?: bigint };
export type Sim = { pools: SimPool[]; routerFactory: string; quoterFactory: string; chainId: number; quoteDelta: bigint; failV3: boolean; diverge: boolean; swapToken0: boolean; poolOffset: number; v2: { r0: bigint; r1: bigint }; quoterCalls: number; head: number };
export const poolAddr = (i: number, offset: number) => "0x" + (0x1000 + i + offset).toString(16).padStart(40, "0");

export function sim(pools: SimPool[], over: Partial<Sim> = {}) {
  const s: Sim = { pools, routerFactory: venue.factory, quoterFactory: venue.factory, chainId: venue.chainId, quoteDelta: 0n, failV3: false, diverge: false, swapToken0: false, poolOffset: 0, v2: { r0: 300_000_000n, r1: 20n * 10n ** 18n }, quoterCalls: 0, head: 1000, ...over };
  const find = (a: string, b: string, fee: number) => s.pools.findIndex(p => p.fee === fee && ((lc(p.a) === lc(a) && lc(p.b) === lc(b)) || (lc(p.a) === lc(b) && lc(p.b) === lc(a))));
  const quote = (tokenIn: string, tokenOut: string, fee: number, amount: bigint) => {
    const i = find(tokenIn, tokenOut, fee);
    if (i < 0) throw new Error("revert: no pool");
    const p = s.pools[i];
    const [n, d] = p.rate[lc(tokenIn)];
    const linear = amount * n / d;
    return p.depth === undefined ? linear : linear * p.depth / (p.depth + amount);
  };
  const readers: V2Readers = {
    chainId: async () => s.chainId,
    head: async () => s.head,
    call: async (_rpcs, to, data) => {
      const t = lc(to);
      if (t === lc(v2market.router!) && data === "0xc45a0155") return "0x" + pad(v2market.factory);
      if (t === lc(v2market.factory) && data.startsWith("0xe6a43905")) return "0x" + pad(v2market.pair);
      if (t === lc(v2market.pair) && data === "0x0dfe1681") return "0x" + pad(USDC);
      if (t === lc(v2market.pair) && data === "0xd21220a7") return "0x" + pad(WETH);
      if (t === lc(v2market.pair) && data === "0x0902f1ac") return "0x" + pad(s.v2.r0) + pad(s.v2.r1) + pad(0n);
      if (s.failV3) throw new Error("V01_PRICE_RPC_FAILED");
      if (s.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (data === "0xc45a0155") {
        if (t === lc(venue.swapRouter02)) return "0x" + pad(s.routerFactory);
        if (t === lc(venue.quoterV2)) return "0x" + pad(s.quoterFactory);
      }
      if (t === lc(venue.factory)) {
        const [a, b, fee] = FACTORY.decodeFunctionData("getPool", data);
        const i = find(a, b, Number(fee));
        return "0x" + pad(i < 0 ? "0x" + "0".repeat(40) : poolAddr(i, s.poolOffset));
      }
      const pi = s.pools.findIndex((_, i) => lc(poolAddr(i, s.poolOffset)) === t);
      if (pi >= 0) {
        const p = s.pools[pi];
        const [lo, hi] = BigInt(p.a) < BigInt(p.b) ? [p.a, p.b] : [p.b, p.a];
        if (data === POOL.encodeFunctionData("token0")) return "0x" + pad(s.swapToken0 ? hi : lo);
        if (data === POOL.encodeFunctionData("token1")) return "0x" + pad(s.swapToken0 ? lo : hi);
        if (data === POOL.encodeFunctionData("fee")) return "0x" + pad(BigInt(p.fee));
        if (data === POOL.encodeFunctionData("liquidity")) return "0x" + pad(p.liquidity);
      }
      if (t === lc(venue.quoterV2)) {
        s.quoterCalls++;
        const parsed = QUOTER.parseTransaction({ data })!;
        if (parsed.name === "quoteExactInputSingle") {
          const q = parsed.args[0];
          const out = quote(q.tokenIn, q.tokenOut, Number(q.fee), BigInt(q.amountIn)) - s.quoteDelta;
          return QUOTER.encodeFunctionResult("quoteExactInputSingle", [out, 0n, 0, 100_000n]).toLowerCase();
        }
        const { tokens, fees } = decodeV3Path(parsed.args[0]);
        let amount = BigInt(parsed.args[1]);
        fees.forEach((fee, i) => { amount = quote(tokens[i], tokens[i + 1], fee, amount); });
        return QUOTER.encodeFunctionResult("quoteExactInput", [amount - s.quoteDelta, [0n, 0n], [0, 0], 200_000n]).toLowerCase();
      }
      throw new Error("unexpected call " + to + data);
    },
  };
  return { s, readers };
}

export const L = 10n ** 12n;
const wethUsdc = (fee: number, mul: bigint, depth?: bigint): SimPool => ({ fee, a: WETH, b: USDC, liquidity: L, depth, rate: { [lc(WETH)]: [mul, 10n ** 12n], [lc(USDC)]: [10n ** 12n, mul] } });
/** WETH -> USDC about 3000 per WETH at the 500 tier, slightly worse at 3000; USDC -> WETH inverse. */
export const standard = (): SimPool[] => [wethUsdc(500, 3000n), wethUsdc(3000, 2990n)];
export const twoHop = (): SimPool[] => [
  ...standard(),
  { fee: 500, a: WETH, b: X, liquidity: L, rate: { [lc(WETH)]: [10n, 1n], [lc(X)]: [1n, 10n] } },
  { fee: 3000, a: WETH, b: X, liquidity: L, rate: { [lc(WETH)]: [9n, 1n], [lc(X)]: [1n, 9n] } },
  { fee: 500, a: X, b: USDC, liquidity: L, rate: { [lc(X)]: [400n, 10n ** 12n], [lc(USDC)]: [10n ** 12n, 400n] } },
];
/**
 * WETH -> USDC where the best tier (500) is shallow: depth is in WETH wei, so a 10 WETH trade moves
 * the 500 pool by 10/(10+10) while the 3000 and 10000 pools (a little worse at the margin) are deep.
 */
export const shallowBest = (): SimPool[] => [
  wethUsdc(500, 3000n, 20n * 10n ** 18n),
  wethUsdc(3000, 2990n, 400n * 10n ** 18n),
  wethUsdc(10000, 2980n, 300n * 10n ** 18n),
];
/** The same tiers with enough depth that a 0.1 WETH trade stays far below the 5 bp trigger. */
export const deepBest = (): SimPool[] => [
  wethUsdc(500, 3000n, 10n ** 24n),
  wethUsdc(3000, 2990n, 10n ** 24n),
  wethUsdc(10000, 2980n, 10n ** 24n),
];
