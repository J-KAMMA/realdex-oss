import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { V2_DEADLINE_SECONDS, type V2Readers } from "./v2-route";
import { bestRoute } from "./v3-route";
import { buildSolidlySwapPlan, parseSolidlyVenues, quoteSolidlyVenues, revalidateSolidlySwapPlan, type SolidlySwapPlan, type SolidlyVenueSpec } from "./solidly-route";
import venuesExample from "./solidly-venues.example.json";

const venues = parseSolidlyVenues(venuesExample);
const venue = venues.find(v => v.id === "base-aerodrome")!;
const slip = venue.slipstream!;
const WETH = "0x4200000000000000000000000000000000000006", USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", DAI = "0x50c5725949a6f0c72e6c4a641f24049a917db0cb";
const X = "0x" + "cd".repeat(20);
const RECIPIENT = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const lc = (s: string) => s.toLowerCase();
const pad = (v: bigint | string | boolean) => (typeof v === "string" ? v.slice(2).toLowerCase() : (typeof v === "boolean" ? (v ? 1n : 0n) : v).toString(16)).padStart(64, "0");

const FACTORY = new Interface(["function getPool(address,address,bool) view returns (address)", "function isPool(address) view returns (bool)", "function getFee(address,bool) view returns (uint256)"]);
const POOL = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function stable() view returns (bool)", "function getReserves() view returns (uint256,uint256,uint256)", "function getAmountOut(uint256,address) view returns (uint256)"]);
const ROUTER = new Interface([
  "function defaultFactory() view returns (address)",
  "function getAmountsOut(uint256 amountIn, (address from, address to, bool stable, address factory)[] routes) view returns (uint256[] amounts)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (address from, address to, bool stable, address factory)[] routes, address to, uint256 deadline) returns (uint256[] amounts)",
]);
const CLF = new Interface(["function getPool(address,address,int24) view returns (address)", "function tickSpacings() view returns (int24[])"]);
const CLP = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function factory() view returns (address)", "function tickSpacing() view returns (int24)", "function liquidity() view returns (uint128)", "function fee() view returns (uint24)"]);
const CLQ = new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)", "function factory() view returns (address)"]);
const CLR = new Interface(["function factory() view returns (address)", "function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)"]);

type SimPool = { a: string; b: string; stable: boolean; empty?: boolean; rate: Record<string, [bigint, bigint]> };
type SimCl = { a: string; b: string; ts: number; liquidity: bigint; rate: [bigint, bigint] };
type Sim = { pools: SimPool[]; cl: SimCl[]; chainId: number; routerDefault: string; isPool: boolean; poolOffset: number; swapToken0: boolean; stableFlagLie: boolean; amountsDelta: bigint; quoteDelta: bigint; clFactoryOfRouter: string; clPoolFactory: string; diverge: boolean };
const poolAddr = (i: number, offset: number) => "0x" + (0x2000 + i + offset).toString(16).padStart(40, "0");
const clAddr = (i: number) => "0x" + (0x3000 + i).toString(16).padStart(40, "0");

function sim(pools: SimPool[], cl: SimCl[] = [], over: Partial<Sim> = {}) {
  const s: Sim = { pools, cl, chainId: venue.chainId, routerDefault: venue.factory, isPool: true, poolOffset: 0, swapToken0: false, stableFlagLie: false, amountsDelta: 0n, quoteDelta: 0n, clFactoryOfRouter: slip.factory, clPoolFactory: slip.factory, diverge: false, ...over };
  const findPool = (a: string, b: string, stable: boolean) => s.pools.findIndex(p => p.stable === stable && ((lc(p.a) === lc(a) && lc(p.b) === lc(b)) || (lc(p.a) === lc(b) && lc(p.b) === lc(a))));
  const out = (i: number, tokenIn: string, amount: bigint) => { const r = s.pools[i].rate[lc(tokenIn)]; if (!r) throw new Error("revert: token"); return amount * r[0] / r[1]; };
  const readers: V2Readers = {
    chainId: async () => s.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to);
      if (s.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (t === lc(venue.router)) {
        if (data === ROUTER.encodeFunctionData("defaultFactory")) return "0x" + pad(s.routerDefault);
        const parsed = ROUTER.parseTransaction({ data })!;
        if (parsed.name === "getAmountsOut") {
          let amount = BigInt(parsed.args[0]); const amounts = [amount];
          for (const r of parsed.args[1]) { const i = findPool(r.from, r.to, r.stable); if (i < 0) throw new Error("revert: route"); amount = out(i, r.from, amount); amounts.push(amount); }
          amounts[amounts.length - 1] += s.amountsDelta;
          return ROUTER.encodeFunctionResult("getAmountsOut", [amounts]).toLowerCase();
        }
      }
      if (t === lc(venue.factory)) {
        if (data.startsWith(FACTORY.getFunction("getPool")!.selector)) {
          const [a, b, stable] = FACTORY.decodeFunctionData("getPool", data);
          const i = findPool(a, b, stable);
          return "0x" + pad(i < 0 ? "0x" + "0".repeat(40) : poolAddr(i, s.poolOffset));
        }
        if (data.startsWith(FACTORY.getFunction("isPool")!.selector)) return "0x" + pad(s.isPool);
        if (data.startsWith(FACTORY.getFunction("getFee")!.selector)) return "0x" + pad(30n);
      }
      const pi = s.pools.findIndex((_, i) => lc(poolAddr(i, s.poolOffset)) === t);
      if (pi >= 0) {
        const p = s.pools[pi];
        const [lo, hi] = BigInt(p.a) < BigInt(p.b) ? [p.a, p.b] : [p.b, p.a];
        if (data === POOL.encodeFunctionData("token0")) return "0x" + pad(s.swapToken0 ? hi : lo);
        if (data === POOL.encodeFunctionData("token1")) return "0x" + pad(s.swapToken0 ? lo : hi);
        if (data === POOL.encodeFunctionData("stable")) return "0x" + pad(s.stableFlagLie ? !p.stable : p.stable);
        if (data === POOL.encodeFunctionData("getReserves")) return "0x" + pad(p.empty ? 0n : 5_000_000n) + pad(p.empty ? 0n : 7_000_000n) + pad(0n);
        if (data.startsWith(POOL.getFunction("getAmountOut")!.selector)) {
          const [amount, tokenIn] = POOL.decodeFunctionData("getAmountOut", data);
          return "0x" + pad(out(pi, tokenIn, BigInt(amount) ) - s.quoteDelta);
        }
      }
      if (t === lc(slip.factory)) {
        if (data === CLF.encodeFunctionData("tickSpacings")) return CLF.encodeFunctionResult("tickSpacings", [[1, 50, 100, 200, 2000, 10]]).toLowerCase();
        const [a, b, ts] = CLF.decodeFunctionData("getPool", data);
        const i = s.cl.findIndex(p => p.ts === Number(ts) && ((lc(p.a) === lc(a) && lc(p.b) === lc(b)) || (lc(p.a) === lc(b) && lc(p.b) === lc(a))));
        return "0x" + pad(i < 0 ? "0x" + "0".repeat(40) : clAddr(i));
      }
      if (t === lc(slip.swapRouter) && data === CLR.encodeFunctionData("factory")) return "0x" + pad(s.clFactoryOfRouter);
      if (t === lc(slip.quoter)) {
        if (data === CLQ.encodeFunctionData("factory")) return "0x" + pad(slip.factory);
        const q = CLQ.parseTransaction({ data })!.args[0];
        const i = s.cl.findIndex(p => p.ts === Number(q.tickSpacing) && ((lc(p.a) === lc(q.tokenIn) && lc(p.b) === lc(q.tokenOut)) || (lc(p.a) === lc(q.tokenOut) && lc(p.b) === lc(q.tokenIn))));
        if (i < 0) throw new Error("revert: no cl pool");
        return CLQ.encodeFunctionResult("quoteExactInputSingle", [BigInt(q.amountIn) * s.cl[i].rate[0] / s.cl[i].rate[1] - s.quoteDelta, 0n, 0, 100_000n]).toLowerCase();
      }
      const ci = s.cl.findIndex((_, i) => lc(clAddr(i)) === t);
      if (ci >= 0) {
        const p = s.cl[ci];
        const [lo, hi] = BigInt(p.a) < BigInt(p.b) ? [p.a, p.b] : [p.b, p.a];
        if (data === CLP.encodeFunctionData("token0")) return "0x" + pad(lo);
        if (data === CLP.encodeFunctionData("token1")) return "0x" + pad(hi);
        if (data === CLP.encodeFunctionData("factory")) return "0x" + pad(s.clPoolFactory);
        if (data === CLP.encodeFunctionData("tickSpacing")) return "0x" + pad(BigInt(p.ts));
        if (data === CLP.encodeFunctionData("liquidity")) return "0x" + pad(p.liquidity);
        if (data === CLP.encodeFunctionData("fee")) return "0x" + pad(500n);
      }
      throw new Error("V01_PRICE_RPC_FAILED " + to);
    },
  };
  return { s, readers };
}

// WETH->USDC volatile 1:2, WETH->USDC stable 1:3 (so it wins), USDC->DAI stable 1:1, WETH->X vol 1:10, X->USDC vol 1:1
const base = (): SimPool[] => [
  { a: WETH, b: USDC, stable: false, rate: { [WETH]: [2n, 1n], [USDC]: [1n, 2n] } },
  { a: WETH, b: USDC, stable: true, rate: { [WETH]: [3n, 1n], [USDC]: [1n, 3n] } },
  { a: USDC, b: DAI, stable: true, rate: { [USDC]: [1n, 1n], [DAI]: [1n, 1n] } },
  { a: WETH, b: X, stable: false, rate: { [WETH]: [10n, 1n], [X]: [1n, 10n] } },
  { a: X, b: USDC, stable: false, rate: { [X]: [1n, 1n], [USDC]: [1n, 1n] } },
];
const clPools = (): SimCl[] => [{ a: WETH, b: USDC, ts: 100, liquidity: 10n ** 12n, rate: [5n, 2n] }];
const amountIn = 1_000_000n;

describe("parseSolidlyVenues", () => {
  it("accepts the example list with Aerodrome and Velodrome", () => {
    expect(venues.map(v => v.id)).toEqual(["base-aerodrome", "op-velodrome"]);
    expect(venues.every(v => v.slipstream && v.rpcs.length >= 2)).toBe(true);
  });
  const withVenue = (patch: (v: Record<string, any>) => void) => { const copy = JSON.parse(JSON.stringify(venuesExample)); patch(copy.venues[0]); return copy; };
  it("accepts a venue without Slipstream", () => {
    const v = parseSolidlyVenues(withVenue(x => { delete x.slipstream; delete x.slipstreamMore; }));
    expect(v[0].slipstream).toBeUndefined();
  });
  it("refuses unknown fields, kinds, schemas and bad shapes", () => {
    expect(() => parseSolidlyVenues(withVenue(x => { x.extra = 1; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { delete x.router; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.kind = "uniswap-v3"; }))).toThrow("SOLIDLY_VENUES_KIND_UNSUPPORTED");
    expect(() => parseSolidlyVenues({ ...venuesExample, schema: "realdex.v3-venues.v1" })).toThrow("SOLIDLY_VENUES_INVALID");
    expect(() => parseSolidlyVenues({ ...venuesExample, venues: [] })).toThrow("SOLIDLY_VENUES_INVALID");
    expect(() => parseSolidlyVenues(null)).toThrow("SOLIDLY_VENUES_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.factory = "0x1234"; }))).toThrow("SOLIDLY_VENUES_ADDRESS_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.id = "Bad Id"; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.chainId = 0; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
  });
  it("refuses slipstream with a missing or extra field, and repeated addresses", () => {
    expect(() => parseSolidlyVenues(withVenue(x => { delete x.slipstream.quoter; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.slipstream.extra = "0x"; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.slipstream.quoter = x.router; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.slipstream = null; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
  });
  it("refuses duplicate ids and a single or repeated RPC host", () => {
    const copy = JSON.parse(JSON.stringify(venuesExample)); copy.venues[1].id = copy.venues[0].id;
    expect(() => parseSolidlyVenues(copy)).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(withVenue(x => { x.rpcs = [x.rpcs[0]]; }))).toThrow();
    expect(() => parseSolidlyVenues(withVenue(x => { x.rpcs = [x.rpcs[0], x.rpcs[0]]; }))).toThrow();
  });
});

describe("quoteSolidlyVenues", () => {
  it("quotes volatile, stable, Slipstream and two-hop routes, each with its own proof", async () => {
    const { readers } = sim(base(), clPools());
    const q = await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X, DAI], readers);
    const byId = Object.fromEntries(q.map(r => [r.id, r]));
    expect(byId["solidly:base-aerodrome:v"].amountOut).toBe(2_000_000n);
    expect(byId["solidly:base-aerodrome:s"].amountOut).toBe(3_000_000n);
    expect(byId["solidly:base-aerodrome:cl100"].amountOut).toBe(2_500_000n);
    expect(byId["solidly:base-aerodrome:cl100"].legs[0].tickSpacing).toBe(100);
    const hop = q.find(r => r.hops === 2)!;
    expect(hop.path).toEqual([WETH, X, USDC]);
    expect(hop.amountOut).toBe(10_000_000n);
    expect(hop.legs.map(l => l.stable)).toEqual([false, false]);
    expect(hop.fees).toEqual([3000, 3000]);          // 30 bps reported by the factory, in millionths
    expect(hop.pools).toHaveLength(2);
    expect(q.every(r => r.venueId === "base-aerodrome" && r.chainId === 8453 && r.tokenIn === WETH && r.tokenOut === USDC)).toBe(true);
  });

  it("uses a stable pool for a stable pair and leaves out pairs without a pool", async () => {
    const { readers } = sim(base());
    const q = await quoteSolidlyVenues([venue], USDC, DAI, amountIn, [], readers);
    expect(q.map(r => [r.id, r.amountOut])).toEqual([["solidly:base-aerodrome:s", 1_000_000n]]);
    expect(await quoteSolidlyVenues([venue], DAI, X, amountIn, [], readers)).toEqual([]);
  });

  it("drops a route whose pool is not listed by isPool, has swapped tokens, a lying stable flag, or no reserves", async () => {
    for (const over of [{ isPool: false }, { swapToken0: true }, { stableFlagLie: true }] as Partial<Sim>[]) {
      expect(await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim(base(), [], over).readers)).toEqual([]);
    }
    const empty = base(); empty[0].empty = true; empty[1].empty = true;
    expect(await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim(empty).readers)).toEqual([]);
  });

  it("drops the venue when the router does not point at the listed factory or the hosts disagree", async () => {
    expect(await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim(base(), [], { routerDefault: "0x" + "99".repeat(20) }).readers)).toEqual([]);
    expect(await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim(base(), [], { diverge: true }).readers)).toEqual([]);
    expect(await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim(base(), [], { chainId: 1 }).readers)).toEqual([]);
  });

  it("drops a route when the router's getAmountsOut disagrees with the pool's own quote", async () => {
    expect(await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim(base(), [], { amountsDelta: 1n }).readers)).toEqual([]);
  });

  it("drops Slipstream pools of another factory, with no liquidity, or behind a mismatched router", async () => {
    const cl = clPools();
    expect((await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim([], cl, { clPoolFactory: "0x" + "99".repeat(20) }).readers)).length).toBe(0);
    expect((await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim([], cl, { clFactoryOfRouter: "0x" + "99".repeat(20) }).readers)).length).toBe(0);
    cl[0].liquidity = 0n;
    expect((await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [], sim([], cl).readers)).length).toBe(0);
  });

  it("refuses bad input", async () => {
    const { readers } = sim(base());
    await expect(quoteSolidlyVenues([venue], WETH, USDC, 0n, [], readers)).rejects.toThrow("SOLIDLY_AMOUNT_INVALID");
    await expect(quoteSolidlyVenues([venue], WETH, WETH, 1n, [], readers)).rejects.toThrow("SOLIDLY_ROUTE_INVALID");
    await expect(quoteSolidlyVenues([venue], "0x12", USDC, 1n, [], readers)).rejects.toThrow("SOLIDLY_ADDRESS_INVALID");
  });
});

const leg = (from: string, to: string, stable: boolean, factory = venue.factory) => ({ from, to, stable, factory });
const build = (readers: V2Readers, over: Partial<Parameters<typeof buildSolidlySwapPlan>[0]> = {}) => buildSolidlySwapPlan({ venue, routes: [leg(WETH, USDC, true)], amountIn, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers, ...over });

describe("buildSolidlySwapPlan", () => {
  it("builds a router plan with exact approval and calldata that decodes to every field", async () => {
    const { readers } = sim(base());
    const plan = await build(readers, { routes: [leg(WETH, X, false), leg(X, USDC, false)] });
    expect(plan.chainId).toBe(8453);
    expect(plan.expectedOut).toBe(10_000_000n);
    expect(plan.amountOutMin).toBe(10_000_000n * 9950n / 10_000n);
    expect(plan.deadline).toBe(NOW + V2_DEADLINE_SECONDS);
    expect(plan.approval).toEqual({ token: WETH, spender: venue.router, amount: amountIn });
    expect(plan.swap.to).toBe(venue.router);
    expect(plan.swap.value).toBe(0n);
    const p = ROUTER.parseTransaction({ data: plan.swap.data })!;
    expect(p.name).toBe("swapExactTokensForTokens");
    expect(BigInt(p.args[0])).toBe(amountIn);
    expect(p.args[2].map((r: any) => [lc(r.from), lc(r.to), r.stable, lc(r.factory)])).toEqual([[WETH, lc(X), false, venue.factory], [lc(X), USDC, false, venue.factory]]);
    expect(lc(p.args[3])).toBe(RECIPIENT);
    expect(Number(p.args[4])).toBe(plan.deadline);
    expect(plan.route.pools).toHaveLength(2);
    expect(plan.route.path).toEqual([WETH, lc(X), USDC]);
    expect(plan.quoteFingerprint).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("encodes the stable flag of a stable route", async () => {
    const { readers } = sim(base());
    const plan = await build(readers);
    expect(plan.expectedOut).toBe(3_000_000n);
    expect(ROUTER.parseTransaction({ data: plan.swap.data })!.args[2][0].stable).toBe(true);
  });

  it("builds a Slipstream plan against the CL SwapRouter", async () => {
    const { readers } = sim(base(), clPools());
    const plan = await build(readers, { routes: [{ from: WETH, to: USDC, stable: false, factory: slip.factory, tickSpacing: 100 }] });
    expect(plan.expectedOut).toBe(2_500_000n);
    expect(plan.swap.to).toBe(slip.swapRouter);
    expect(plan.approval.spender).toBe(slip.swapRouter);
    const p = CLR.parseTransaction({ data: plan.swap.data })!;
    expect(p.name).toBe("exactInputSingle");
    expect(Number(p.args[0].tickSpacing)).toBe(100);
    expect(Number(p.args[0].deadline)).toBe(plan.deadline);
    expect(BigInt(p.args[0].amountOutMinimum)).toBe(plan.amountOutMin);
    expect(BigInt(p.args[0].sqrtPriceLimitX96)).toBe(0n);
  });

  it("refuses mainnet chains that are not enabled, bad amounts, slippage, deadline and recipients", async () => {
    const { readers } = sim(base());
    await expect(build(readers, { venue: { ...venue, chainId: 999 } as SolidlyVenueSpec })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
    await expect(build(readers, { amountIn: 0n })).rejects.toThrow("SOLIDLY_AMOUNT_INVALID");
    await expect(build(readers, { slippageBps: 501 })).rejects.toThrow("SOLIDLY_SLIPPAGE_INVALID");
    await expect(build(readers, { slippageBps: -1 })).rejects.toThrow("SOLIDLY_SLIPPAGE_INVALID");
    await expect(build(readers, { nowSeconds: 0 })).rejects.toThrow("SOLIDLY_DEADLINE_INVALID");
    await expect(build(readers, { recipient: "0x" + "0".repeat(40) })).rejects.toThrow("SOLIDLY_ADDRESS_INVALID");
    await expect(build(readers, { recipient: venue.router })).rejects.toThrow("SOLIDLY_ADDRESS_INVALID");
    await expect(build(readers, { recipient: slip.swapRouter })).rejects.toThrow("SOLIDLY_ADDRESS_INVALID");
    await expect(build(readers, { recipient: "nope" })).rejects.toThrow("SOLIDLY_ADDRESS_INVALID");
  });

  it("refuses malformed routes", async () => {
    const { readers } = sim(base(), clPools());
    const bad = "SOLIDLY_ROUTE_INVALID";
    await expect(build(readers, { routes: [] })).rejects.toThrow(bad);
    await expect(build(readers, { routes: [leg(WETH, X, false), leg(X, USDC, false), leg(USDC, DAI, true)] })).rejects.toThrow(bad);
    await expect(build(readers, { routes: [leg(WETH, X, false), leg(USDC, DAI, true)] })).rejects.toThrow(bad);          // not chained
    await expect(build(readers, { routes: [leg(WETH, USDC, false), leg(USDC, WETH, false)] })).rejects.toThrow(bad);       // repeats a token
    await expect(build(readers, { routes: [leg(WETH, USDC, false, "0x" + "77".repeat(20))] })).rejects.toThrow(bad);       // foreign factory
    await expect(build(readers, { routes: [{ from: WETH, to: USDC, stable: false, factory: slip.factory, tickSpacing: 0 }] })).rejects.toThrow(bad);
    await expect(build(readers, { routes: [{ from: WETH, to: X, stable: false, factory: slip.factory, tickSpacing: 100 }, leg(X, USDC, false)] })).rejects.toThrow(bad);
    await expect(build(readers, { venue: { ...venue, slipstream: undefined }, routes: [{ from: WETH, to: USDC, stable: false, factory: slip.factory, tickSpacing: 100 }] })).rejects.toThrow(bad);
  });

  it("fails closed when the pool is missing, the identity is wrong or the hosts disagree", async () => {
    await expect(build(sim(base()).readers, { routes: [leg(DAI, X, true)] })).rejects.toThrow("SOLIDLY_POOL_NOT_FOUND");
    await expect(build(sim(base(), [], { isPool: false }).readers)).rejects.toThrow("SOLIDLY_IDENTITY_MISMATCH");
    await expect(build(sim(base(), [], { routerDefault: "0x" + "99".repeat(20) }).readers)).rejects.toThrow("SOLIDLY_IDENTITY_MISMATCH");
    await expect(build(sim(base(), [], { chainId: 10 }).readers)).rejects.toThrow("SOLIDLY_CHAIN_MISMATCH");
    await expect(build(sim(base(), [], { diverge: true }).readers)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
});

describe("revalidateSolidlySwapPlan", () => {
  it("passes when nothing moved and returns the fresh quote", async () => {
    const { readers } = sim(base());
    const plan = await build(readers);
    expect(await revalidateSolidlySwapPlan(plan, readers, NOW)).toEqual({ expectedOut: plan.expectedOut, block: 1000 });
  });

  it("passes for two-hop and Slipstream plans", async () => {
    const { readers } = sim(base(), clPools());
    const hop = await build(readers, { routes: [leg(WETH, X, false), leg(X, USDC, false)] });
    await revalidateSolidlySwapPlan(hop, readers, NOW);
    const cl = await build(readers, { routes: [{ from: WETH, to: USDC, stable: false, factory: slip.factory, tickSpacing: 100 }] });
    await revalidateSolidlySwapPlan(cl, readers, NOW);
  });

  it("throws SOLIDLY_QUOTE_BELOW_MINIMUM when the price moved past the signed minimum", async () => {
    const { s, readers } = sim(base());
    const plan = await build(readers, { slippageBps: 10 });
    s.pools[1].rate[WETH] = [2_990n, 1_000n];       // 0.33% worse
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW)).rejects.toThrow("SOLIDLY_QUOTE_BELOW_MINIMUM");
    const cl = sim(base(), clPools());
    const clPlan = await build(cl.readers, { slippageBps: 10, routes: [{ from: WETH, to: USDC, stable: false, factory: slip.factory, tickSpacing: 100 }] });
    cl.s.quoteDelta = 100_000n;
    await expect(revalidateSolidlySwapPlan(clPlan, cl.readers, NOW)).rejects.toThrow("SOLIDLY_QUOTE_BELOW_MINIMUM");
  });

  it("throws SOLIDLY_IDENTITY_MISMATCH when the pool, the stable flag or the router linkage changed", async () => {
    const { s, readers } = sim(base());
    const plan = await build(readers);
    s.poolOffset = 7;
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW)).rejects.toThrow("SOLIDLY_IDENTITY_MISMATCH");
    s.poolOffset = 0; s.stableFlagLie = true;
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW)).rejects.toThrow("SOLIDLY_IDENTITY_MISMATCH");
    s.stableFlagLie = false; s.routerDefault = "0x" + "99".repeat(20);
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW)).rejects.toThrow("SOLIDLY_IDENTITY_MISMATCH");
    s.routerDefault = venue.factory; s.chainId = 1;
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW)).rejects.toThrow("SOLIDLY_CHAIN_MISMATCH");
  });

  it("refuses an expired deadline or one further than 300 s out", async () => {
    const { readers } = sim(base());
    const plan = await build(readers);
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW + V2_DEADLINE_SECONDS + 1)).rejects.toThrow("SOLIDLY_DEADLINE_INVALID");
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW - 1)).rejects.toThrow("SOLIDLY_DEADLINE_INVALID");
    await revalidateSolidlySwapPlan(plan, readers, NOW + V2_DEADLINE_SECONDS);
  });

  it("refuses a plan whose calldata no longer matches its fields", async () => {
    const { readers } = sim(base());
    const plan = await build(readers);
    const tamper = (patch: (p: SolidlySwapPlan) => SolidlySwapPlan) => revalidateSolidlySwapPlan(patch(structuredClone(plan)), readers, NOW);
    await expect(tamper(p => { p.route.legs[0].stable = false; return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.route.legs[0].factory = "0x" + "77".repeat(20); return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.route.recipient = "0x" + "cc".repeat(20); return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.amountOutMin += 1n; return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.deadline += 1; return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.route.amountIn += 1n; p.approval.amount += 1n; return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.approval.amount += 1n; return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.approval.spender = "0x" + "11".repeat(20); return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.swap.data = p.swap.data.slice(0, -2) + "00"; return p; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.chainId = 999; return p; })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
});

describe("bestRoute with Solidly venues", () => {
  it("ranks Solidly routes in the unified list and keeps existing callers unchanged", async () => {
    const { readers } = sim(base(), clPools());
    const list = await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [X], [venue]);
    expect(list.every(r => r.kind === "solidly")).toBe(true);
    expect(list[0].best).toBe(true);
    expect(list.filter(r => r.best)).toHaveLength(1);
    expect(list.map(r => r.amountOut)).toEqual([...list.map(r => r.amountOut)].sort((x, y) => (x === y ? 0 : x > y ? -1 : 1)));
    const top = list[0];
    expect(top.hops).toBe(2);                       // WETH -> X -> USDC pays 10x
    if (top.planner.kind !== "solidly") throw new Error("kind");
    expect(top.planner.venueId).toBe("base-aerodrome");
    expect(top.planner.routes.map(r => r.stable)).toEqual([false, false]);
    expect(top.planner.path).toEqual([WETH, lc(X), USDC]);
    expect(top.planner.fees).toEqual([3000, 3000]);
    expect(list.some(r => r.id === "solidly:base-aerodrome:cl100")).toBe(true);
    // The plan builder accepts exactly what the planner says.
    const plan = await buildSolidlySwapPlan({ venue, routes: top.planner.routes, amountIn, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers });
    expect(plan.expectedOut).toBe(top.amountOut);
    // Without the parameter nothing changes; other chains' venues are ignored.
    expect(await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [X])).toEqual([]);
    expect(await bestRoute([], [], WETH, USDC, amountIn, readers, 10, [X], [venue])).toEqual([]);
  });

  it("leaves out a Solidly venue that fails instead of failing the list", async () => {
    const { readers } = sim(base(), [], { diverge: true });
    expect(await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [], [venue])).toEqual([]);
  });
});
