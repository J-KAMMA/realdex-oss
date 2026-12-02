import { Interface, getBytes, hexlify } from "ethers";
import { describe, expect, it } from "vitest";
import type { V2Readers } from "./v2-route";
import { bestRoute } from "./v3-route";
import { buildSwapStep } from "./crosschain";
import { buildSolidlySwapPlan, encodeSlipstreamPath, parseSolidlyVenues, quoteSolidlyVenues, revalidateSolidlySwapPlan, type SolidlyLeg, type SolidlySwapPlan } from "./solidly-route";
import venuesExample from "./solidly-venues.example.json";

// Slipstream two-hop routes: path encoding against the contract's byte layout, quotes agreed at one
// block, calldata for the Slipstream SwapRouter's exactInput, and every way the reads can go wrong.
const venue = parseSolidlyVenues(venuesExample).find(v => v.id === "base-aerodrome")!;
const slip = venue.slipstream!;
const WETH = "0x4200000000000000000000000000000000000006", USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const X = "0x" + "cd".repeat(20);
const RECIPIENT = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const lc = (s: string) => s.toLowerCase();
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");

const CLF = new Interface(["function getPool(address,address,int24) view returns (address)", "function tickSpacings() view returns (int24[])"]);
const CLP = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function factory() view returns (address)", "function tickSpacing() view returns (int24)", "function liquidity() view returns (uint128)", "function fee() view returns (uint24)"]);
const CLQ = new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)", "function factory() view returns (address)"]);
const CLR = new Interface(["function factory() view returns (address)", "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)", "function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)"]);

type SimCl = { a: string; b: string; ts: number; liquidity: bigint; rate: [bigint, bigint] };
type Sim = { cl: SimCl[]; listed: number[]; pathDelta: bigint; poolOffset: number; diverge: boolean; quoteDelta: bigint };
const clAddr = (i: number, offset: number) => "0x" + (0x3000 + i + offset).toString(16).padStart(40, "0");

function sim(cl: SimCl[], over: Partial<Sim> = {}, dep: { factory: string; quoter: string; swapRouter: string } = slip) {
  const s: Sim = { cl, listed: [1, 50, 100, 200, 2000], pathDelta: 0n, poolOffset: 0, diverge: false, quoteDelta: 0n, ...over };
  const find = (a: string, b: string, ts: number) => s.cl.findIndex(p => p.ts === ts && ((lc(p.a) === lc(a) && lc(p.b) === lc(b)) || (lc(p.a) === lc(b) && lc(p.b) === lc(a))));
  const out = (i: number, tokenIn: string, amount: bigint) => { const p = s.cl[i]; return lc(tokenIn) === lc(p.a) ? amount * p.rate[0] / p.rate[1] : amount * p.rate[1] / p.rate[0]; };
  const readers: V2Readers = {
    chainId: async () => venue.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to);
      if (s.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (t === lc(dep.factory)) {
        if (data === CLF.encodeFunctionData("tickSpacings")) return CLF.encodeFunctionResult("tickSpacings", [s.listed]).toLowerCase();
        const [a, b, ts] = CLF.decodeFunctionData("getPool", data);
        const i = find(a, b, Number(ts));
        return "0x" + pad(i < 0 ? "0x" + "0".repeat(40) : clAddr(i, s.poolOffset));
      }
      if (t === lc(dep.swapRouter) && data === CLR.encodeFunctionData("factory")) return "0x" + pad(dep.factory);
      if (t === lc(dep.quoter)) {
        if (data === CLQ.encodeFunctionData("factory")) return "0x" + pad(dep.factory);
        if (data.startsWith(CLQ.getFunction("quoteExactInputSingle")!.selector)) {
          const q = CLQ.parseTransaction({ data })!.args[0];
          const i = find(q.tokenIn, q.tokenOut, Number(q.tickSpacing));
          if (i < 0) throw new Error("revert: no cl pool");
          return CLQ.encodeFunctionResult("quoteExactInputSingle", [out(i, q.tokenIn, BigInt(q.amountIn)) - s.quoteDelta, 0n, 0, 100_000n]).toLowerCase();
        }
        const p = CLQ.parseTransaction({ data })!.args;
        const bytes = getBytes(p[0]);
        if ((bytes.length - 20) % 23 !== 0) throw new Error("revert: path");
        let amount = BigInt(p[1]), token = hexlify(bytes.slice(0, 20));
        for (let o = 20; o < bytes.length; o += 23) {
          const ts = (bytes[o] << 16) | (bytes[o + 1] << 8) | bytes[o + 2], next = hexlify(bytes.slice(o + 3, o + 23));
          const i = find(token, next, ts);
          if (i < 0) throw new Error("revert: no cl pool");
          amount = out(i, token, amount) - s.quoteDelta; token = next;
        }
        return CLQ.encodeFunctionResult("quoteExactInput", [amount + s.pathDelta, [], [], 100_000n]).toLowerCase();
      }
      const ci = s.cl.findIndex((_, i) => lc(clAddr(i, s.poolOffset)) === t);
      if (ci >= 0) {
        const p = s.cl[ci];
        const [lo, hi] = BigInt(p.a) < BigInt(p.b) ? [p.a, p.b] : [p.b, p.a];
        if (data === CLP.encodeFunctionData("token0")) return "0x" + pad(lo);
        if (data === CLP.encodeFunctionData("token1")) return "0x" + pad(hi);
        if (data === CLP.encodeFunctionData("factory")) return "0x" + pad(dep.factory);
        if (data === CLP.encodeFunctionData("tickSpacing")) return "0x" + pad(BigInt(p.ts));
        if (data === CLP.encodeFunctionData("liquidity")) return "0x" + pad(p.liquidity);
        if (data === CLP.encodeFunctionData("fee")) return "0x" + pad(500n);
      }
      throw new Error("V01_PRICE_RPC_FAILED " + to);
    },
  };
  return { s, readers };
}

// WETH -> X at spacing 100 (x10) and 200 (x9); X -> USDC at spacing 50 (x1/2) and 2000 (x1): the best path is cl100 then cl2000.
// WETH -> USDC directly at spacing 100 pays only x2, so the two-hop path leads.
const pools = (): SimCl[] => [
  { a: WETH, b: X, ts: 100, liquidity: 10n ** 12n, rate: [10n, 1n] },
  { a: WETH, b: X, ts: 200, liquidity: 10n ** 12n, rate: [9n, 1n] },
  { a: X, b: USDC, ts: 50, liquidity: 10n ** 12n, rate: [1n, 2n] },
  { a: X, b: USDC, ts: 2000, liquidity: 10n ** 12n, rate: [1n, 1n] },
  { a: WETH, b: USDC, ts: 100, liquidity: 10n ** 12n, rate: [2n, 1n] },
];
const cl = (from: string, to: string, tickSpacing: number): SolidlyLeg => ({ from, to, stable: false, factory: slip.factory, tickSpacing });
const twoHop = () => [cl(WETH, X, 100), cl(X, USDC, 2000)];
const amountIn = 1_000_000n;
const build = (readers: V2Readers, over: Partial<Parameters<typeof buildSolidlySwapPlan>[0]> = {}) =>
  buildSolidlySwapPlan({ venue, routes: twoHop(), amountIn, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers, ...over });

describe("Slipstream path encoding", () => {
  it("is token, int24 tickSpacing (3 bytes), token, int24, token, exactly as the contract's Path library reads it", () => {
    expect(encodeSlipstreamPath([cl(WETH, X, 100), cl(X, USDC, 2000)])).toBe(
      "0x" + "4200000000000000000000000000000000000006" + "000064" + "cd".repeat(20) + "0007d0" + "833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(encodeSlipstreamPath([cl(WETH, USDC, 1)])).toBe("0x4200000000000000000000000000000000000006000001833589fcd6edb6e08f4c7c32d4f71b54bda02913");
    expect(getBytes(encodeSlipstreamPath(twoHop())).length).toBe(20 + 3 + 20 + 3 + 20);
  });
  it("refuses a classic leg, a mixed path, an out-of-range spacing", () => {
    const bad = "SOLIDLY_ROUTE_INVALID";
    expect(() => encodeSlipstreamPath([{ from: WETH, to: USDC, stable: false, factory: venue.factory }])).toThrow(bad);
    expect(() => encodeSlipstreamPath([cl(WETH, X, 100), { from: X, to: USDC, stable: false, factory: venue.factory }])).toThrow(bad);
    expect(() => encodeSlipstreamPath([cl(WETH, USDC, 0)])).toThrow(bad);
    expect(() => encodeSlipstreamPath([cl(WETH, USDC, 8_388_608)])).toThrow(bad);
    expect(() => encodeSlipstreamPath([])).toThrow(bad);
  });
});

describe("Slipstream two-hop quotes", () => {
  it("lists the best two-hop path of each middle token beside the direct pools, all proven at one block", async () => {
    const { readers } = sim(pools());
    const list = await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X], readers);
    const byId = Object.fromEntries(list.map(q => [q.id, q]));
    const hop = byId["solidly:base-aerodrome:cl100-cl2000@cdcdcd"];
    expect(hop.amountOut).toBe(10_000_000n);
    expect(hop.hops).toBe(2);
    expect(hop.legs.map(l => l.tickSpacing)).toEqual([100, 2000]);
    expect(hop.path).toEqual([WETH, X, USDC]);
    expect(hop.pools).toHaveLength(2);
    expect(hop.fees).toEqual([500, 500]);
    expect(byId["solidly:base-aerodrome:cl100"].amountOut).toBe(2_000_000n);
    expect(Object.keys(byId).filter(id => id.includes("-cl"))).toHaveLength(1);
  });
  it("ranks it first in the unified list when it pays most", async () => {
    const { readers } = sim(pools());
    const list = await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [X], [venue], true);
    expect(list[0].best).toBe(true);
    expect(list[0].id).toBe("solidly:base-aerodrome:cl100-cl2000@cdcdcd");
    if (list[0].planner.kind !== "solidly") throw new Error("kind");
    expect(list[0].planner.routes.every(l => l.tickSpacing !== undefined)).toBe(true);
  });
  it("leaves out a path whose pool is missing, empty, or at a spacing the factory does not list", async () => {
    const noSecond = pools().filter(p => !(p.a === X && p.b === USDC));
    expect((await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X], sim(noSecond).readers)).some(q => q.hops === 2)).toBe(false);
    const empty = pools(); empty[3].liquidity = 0n; empty[2].liquidity = 0n;
    expect((await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X], sim(empty).readers)).some(q => q.hops === 2)).toBe(false);
    const unlisted = pools().map(p => (p.ts === 2000 ? { ...p, ts: 7 } : p));
    const q = await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X], sim(unlisted).readers);
    expect(q.find(x => x.hops === 2)?.legs[1].tickSpacing).toBe(50);          // 7 is not listed, so only spacing 50 remains for the second leg
  });
  it("leaves the whole venue out when the path quote and the leg-by-leg quotes disagree, or the hosts disagree", async () => {
    const list = await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X], sim(pools(), { pathDelta: 1n }).readers);
    expect(list.some(q => q.hops === 2 && q.legs.every(l => l.tickSpacing !== undefined))).toBe(false);
    expect(await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X], sim(pools(), { diverge: true }).readers)).toEqual([]);
  });
});

describe("Slipstream two-hop on a later deployment (slipstreamMore)", () => {
  const more = venue.slipstreamMore![0];
  const mleg = (from: string, to: string, tickSpacing: number): SolidlyLeg => ({ from, to, stable: false, factory: more.factory, tickSpacing });
  const hop = () => [mleg(WETH, X, 100), mleg(X, USDC, 2000)];
  it("quotes, plans and checks a path inside the later deployment, approving and sending to that deployment's router only", async () => {
    const { readers } = sim(pools(), {}, more);                      // only the later deployment answers; the first one reverts
    const list = await quoteSolidlyVenues([venue], WETH, USDC, amountIn, [X], readers);
    const q = list.find(r => r.hops === 2 && r.legs.every(l => l.tickSpacing !== undefined))!;
    expect(q.id).toBe(`solidly:base-aerodrome:cl100#${more.factory.slice(2, 8).toLowerCase()}-cl2000#${more.factory.slice(2, 8).toLowerCase()}@cdcdcd`);
    expect(q.legs.every(l => lc(l.factory) === lc(more.factory))).toBe(true);
    const plan = await buildSolidlySwapPlan({ venue, routes: hop(), amountIn, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers });
    expect(plan.swap.to).toBe(more.swapRouter.toLowerCase());
    expect(plan.approval.spender).toBe(more.swapRouter.toLowerCase());
    expect(plan.approval.amount).toBe(amountIn);
    expect(CLR.parseTransaction({ data: plan.swap.data })!.args[0].path).toBe(encodeSlipstreamPath(hop()));
    await revalidateSolidlySwapPlan(plan, readers, NOW);
  });
  it("refuses a path that spans two deployments or names an unlisted factory", async () => {
    const { readers } = sim(pools(), {}, more);
    const bad = "SOLIDLY_ROUTE_INVALID";
    await expect(buildSolidlySwapPlan({ venue, routes: [mleg(WETH, X, 100), cl(X, USDC, 2000)], amountIn, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers })).rejects.toThrow(bad);
    await expect(buildSolidlySwapPlan({ venue, routes: [{ ...mleg(WETH, X, 100), factory: "0x" + "77".repeat(20) }, { ...mleg(X, USDC, 2000), factory: "0x" + "77".repeat(20) }], amountIn, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers })).rejects.toThrow(bad);
  });
});

describe("building a planned Slipstream two-hop at run time", () => {
  const step = (readers: V2Readers, route: Awaited<ReturnType<typeof bestRoute>>[number]) =>
    buildSwapStep({ chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn, recipient: RECIPIENT, slippageBps: 50, nowSeconds: NOW, readers, v2Markets: [], v3Venues: [], solidlyVenues: [venue], route });
  it("rebuilds the planned path through a hinted middle token the market list does not name, with approval, path and minimum all from that one path", async () => {
    const { readers } = sim(pools());
    const planned = (await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [X], [venue], true))[0];
    expect(planned.id).toBe("solidly:base-aerodrome:cl100-cl2000@cdcdcd");
    const built = await step(readers, planned);                     // the build is given no hint of its own
    if (built.plan.kind !== "solidly") throw new Error("kind");
    const legs = built.plan.plan.route.legs;
    expect(legs.map(l => l.tickSpacing)).toEqual([100, 2000]);
    expect(built.calls).toHaveLength(1);
    expect(built.calls[0].to).toBe(slip.swapRouter.toLowerCase());
    expect(built.approval!.spender).toBe(slip.swapRouter.toLowerCase());
    expect(built.approval!.amount).toBe(amountIn);
    const sent = CLR.parseTransaction({ data: built.calls[0].data })!.args[0];
    expect(sent.path).toBe(encodeSlipstreamPath(twoHop()));
    expect(BigInt(sent.amountOutMinimum)).toBe(built.minOut);
    expect(built.minOut).toBe(10_000_000n * 9950n / 10_000n);
  });
  it("keeps the planned tickSpacings: the route id names them, and a planned leg that differs from the built one is refused", async () => {
    const { readers } = sim(pools());
    const planned = (await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [X], [venue], true))[0];
    expect(planned.id).toContain(":cl100-cl2000@");                 // the id is not free of spacings
    if (planned.planner.kind !== "solidly") throw new Error("kind");
    const forged = { ...planned, planner: { ...planned.planner, routes: planned.planner.routes.map((l, i) => (i === 1 ? { ...l, tickSpacing: 50 } : l)) } };
    await expect(step(readers, forged as typeof planned)).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    const built = await step(readers, planned);
    if (built.plan.kind !== "solidly") throw new Error("kind");
    expect(built.plan.plan.route.legs.map(l => l.tickSpacing)).toEqual([100, 2000]);
  });
  it("refuses to build when the fresh quote no longer lists the planned path, instead of swapping in another one", async () => {
    const { s, readers } = sim(pools());
    const planned = (await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [X], [venue], true))[0];
    s.cl[3].liquidity = 0n;                                         // X -> USDC at spacing 2000 stops quoting; spacing 50 still does
    const fresh = await bestRoute([], [], WETH, USDC, amountIn, readers, 8453, [X], [venue], true);
    expect(fresh[0].id).not.toBe(planned.id);                       // a build that took the best fresh route would send a different path
    await expect(step(readers, planned)).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
  });
});

describe("Slipstream two-hop plans", () => {
  it("builds exactInput on the Slipstream SwapRouter with the exact-amount approval to that router", async () => {
    const { readers } = sim(pools());
    const plan = await build(readers);
    expect(plan.expectedOut).toBe(10_000_000n);
    expect(plan.swap.to).toBe(slip.swapRouter.toLowerCase());
    expect(plan.swap.value).toBe(0n);
    expect(plan.swap.data.slice(0, 10)).toBe("0xc04b8d59");                       // exactInput((bytes,address,uint256,uint256,uint256))
    expect(plan.approval).toEqual({ token: WETH, spender: slip.swapRouter.toLowerCase(), amount: amountIn });
    expect(plan.approval.spender).not.toBe(venue.router.toLowerCase());
    const p = CLR.parseTransaction({ data: plan.swap.data })!;
    expect(p.name).toBe("exactInput");
    expect(p.args[0].path).toBe(encodeSlipstreamPath(twoHop()));
    expect(lc(p.args[0].recipient)).toBe(RECIPIENT);
    expect(BigInt(p.args[0].amountIn)).toBe(amountIn);
    expect(BigInt(p.args[0].amountOutMinimum)).toBe(plan.amountOutMin);
    expect(plan.amountOutMin).toBe(10_000_000n * 9950n / 10_000n);
    expect(Number(p.args[0].deadline)).toBe(plan.deadline);
    expect(plan.route.pools).toHaveLength(2);
    await revalidateSolidlySwapPlan(plan, readers, NOW);
  });
  it("refuses a path that mixes a Slipstream leg with a classic one, or has three legs", async () => {
    const { readers } = sim(pools());
    const bad = "SOLIDLY_ROUTE_INVALID";
    await expect(build(readers, { routes: [cl(WETH, X, 100), { from: X, to: USDC, stable: false, factory: venue.factory }] })).rejects.toThrow(bad);
    await expect(build(readers, { routes: [{ from: WETH, to: X, stable: false, factory: venue.factory }, cl(X, USDC, 2000)] })).rejects.toThrow(bad);
    await expect(build(readers, { routes: [cl(WETH, X, 100), cl(X, USDC, 2000), cl(USDC, "0x" + "ee".repeat(20), 100)] })).rejects.toThrow(bad);
    await expect(build(readers, { routes: [cl(WETH, X, 100), cl(X, WETH, 100)] })).rejects.toThrow(bad);
    await expect(build(readers, { routes: [{ ...cl(WETH, X, 100), factory: "0x" + "77".repeat(20) }, cl(X, USDC, 2000)] })).rejects.toThrow(bad);
    await expect(build(readers, { venue: { ...venue, slipstream: undefined } })).rejects.toThrow(bad);
  });
  it("fails closed on a missing pool, an unlisted spacing, no liquidity, disagreeing quotes, divergent hosts", async () => {
    await expect(build(sim(pools()).readers, { routes: [cl(WETH, X, 100), cl(X, USDC, 200)] })).rejects.toThrow("SOLIDLY_POOL_NOT_FOUND");
    await expect(build(sim(pools(), { listed: [1, 50, 100, 200] }).readers)).rejects.toThrow("SOLIDLY_POOL_NOT_FOUND");
    const empty = pools(); empty[3].liquidity = 0n;
    await expect(build(sim(empty).readers)).rejects.toThrow("SOLIDLY_POOL_NOT_FOUND");
    await expect(build(sim(pools(), { pathDelta: 1n }).readers)).rejects.toThrow("SOLIDLY_IDENTITY_MISMATCH");
    await expect(build(sim(pools(), { diverge: true }).readers)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
  it("revalidation catches a swapped pool, a price past the minimum, and tampered calldata or approval", async () => {
    const { s, readers } = sim(pools());
    const plan = await build(readers, { slippageBps: 10 });
    const tamper = (f: (p: SolidlySwapPlan) => void) => { const p = structuredClone(plan); f(p); return revalidateSolidlySwapPlan(p, readers, NOW); };
    const other = encodeSlipstreamPath([cl(WETH, X, 200), cl(X, USDC, 2000)]);
    await expect(tamper(p => { p.swap.data = CLR.encodeFunctionData("exactInput", [{ path: other, recipient: RECIPIENT, deadline: p.deadline, amountIn, amountOutMinimum: p.amountOutMin }]); })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.swap.data = CLR.encodeFunctionData("exactInput", [{ path: encodeSlipstreamPath(twoHop()), recipient: "0x" + "99".repeat(20), deadline: p.deadline, amountIn, amountOutMinimum: p.amountOutMin }]); })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.swap.data = CLR.encodeFunctionData("exactInput", [{ path: encodeSlipstreamPath(twoHop()), recipient: RECIPIENT, deadline: p.deadline, amountIn, amountOutMinimum: 1n }]); })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.approval.amount = amountIn + 1n; })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.approval.spender = venue.router.toLowerCase(); })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    await expect(tamper(p => { p.swap.to = venue.router.toLowerCase(); p.approval.spender = venue.router.toLowerCase(); })).rejects.toThrow("SOLIDLY_CALLDATA_MISMATCH");
    s.poolOffset = 5;
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW)).rejects.toThrow("SOLIDLY_IDENTITY_MISMATCH");
    s.poolOffset = 0; s.quoteDelta = 400_000n;
    await expect(revalidateSolidlySwapPlan(plan, readers, NOW)).rejects.toThrow("SOLIDLY_QUOTE_BELOW_MINIMUM");
  });
});
