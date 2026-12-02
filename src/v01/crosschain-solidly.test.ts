import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { buildSourceSwapStep, buildSwapStep, planCrosschain, type PlanCrosschainInput } from "./crosschain";
import { hintedRoute, kyberRouteHints, type RouteHint, type RouteHintReader } from "./route-hints";
import { buildSolidlySwapPlan, parseSolidlyVenues, type SolidlyVenueSpec } from "./solidly-route";
import venuesExample from "./solidly-venues.example.json";
import type { V2Readers } from "./v2-route";
import { bestRoute } from "./v3-route";

// Aerodrome / Velodrome (classic and Slipstream) reached through the cross-chain planner and its
// step builders. The chain is simulated: every read goes through one reader set that stands for
// "all listed hosts agreed", and a fault makes it throw the same way a host disagreement does.
const venues = parseSolidlyVenues(venuesExample);
const venue = venues.find(v => v.id === "base-aerodrome")!;
const slipstream = venue.slipstream!;
const WETH = "0x4200000000000000000000000000000000000006", USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const RECIPIENT = "0x" + "cd".repeat(20), ACCOUNT = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const E18 = 10n ** 18n;
const lc = (s: string) => s.toLowerCase();
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");

const FACTORY = new Interface(["function getPool(address,address,bool) view returns (address)"]);
const ROUTER = new Interface(["function defaultFactory() view returns (address)"]);
const CLF = new Interface(["function getPool(address,address,int24) view returns (address)", "function tickSpacings() view returns (int24[])"]);
const CLP = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function factory() view returns (address)", "function tickSpacing() view returns (int24)", "function liquidity() view returns (uint128)", "function fee() view returns (uint24)"]);
const CLQ = new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)", "function factory() view returns (address)"]);
const CLR = new Interface(["function factory() view returns (address)", "function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)"]);

/** A Slipstream pool of WETH/USDC: `rate` is USDC base units out per 1e18 WETH in. */
type Cl = { ts: number; rate: bigint; liquidity?: bigint };
type Fault = { diverge?: boolean; listedSpacings?: number[]; clPoolFactory?: string; chainId?: number };
const clAddr = (i: number, base = 0x3000) => "0x" + (base + i).toString(16).padStart(40, "0");

function chain(cl: Cl[], fault: Fault = {}, spec: { factory: string; quoter: string; swapRouter: string } = slipstream, addrBase = 0x3000): V2Readers {
  const listed = fault.listedSpacings ?? [1, 50, 100, 200, 2000, 10];
  return {
    chainId: async () => fault.chainId ?? venue.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to);
      if (fault.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (t === lc(venue.router) && data === ROUTER.encodeFunctionData("defaultFactory")) return "0x" + pad(venue.factory);
      if (t === lc(venue.factory) && data.startsWith(FACTORY.getFunction("getPool")!.selector)) return "0x" + pad("0x" + "0".repeat(40));
      if (t === lc(spec.factory)) {
        if (data === CLF.encodeFunctionData("tickSpacings")) return CLF.encodeFunctionResult("tickSpacings", [listed]).toLowerCase();
        const [, , ts] = CLF.decodeFunctionData("getPool", data);
        const i = cl.findIndex(p => p.ts === Number(ts));
        return "0x" + pad(i < 0 ? "0x" + "0".repeat(40) : clAddr(i, addrBase));
      }
      if (t === lc(spec.swapRouter) && data === CLR.encodeFunctionData("factory")) return "0x" + pad(spec.factory);
      if (t === lc(spec.quoter)) {
        if (data === CLQ.encodeFunctionData("factory")) return "0x" + pad(spec.factory);
        const q = CLQ.parseTransaction({ data })!.args[0];
        const p = cl.find(x => x.ts === Number(q.tickSpacing));
        if (!p) throw new Error("revert: no cl pool");
        const wethIn = lc(q.tokenIn) === WETH;
        const out = wethIn ? BigInt(q.amountIn) * p.rate / E18 : BigInt(q.amountIn) * E18 / p.rate;
        return CLQ.encodeFunctionResult("quoteExactInputSingle", [out, 0n, 0, 100_000n]).toLowerCase();
      }
      const ci = cl.findIndex((_, i) => lc(clAddr(i, addrBase)) === t);
      if (ci >= 0) {
        const p = cl[ci];
        const [lo, hi] = BigInt(WETH) < BigInt(USDC) ? [WETH, USDC] : [USDC, WETH];
        if (data === CLP.encodeFunctionData("token0")) return "0x" + pad(lo);
        if (data === CLP.encodeFunctionData("token1")) return "0x" + pad(hi);
        if (data === CLP.encodeFunctionData("factory")) return "0x" + pad(fault.clPoolFactory ?? spec.factory);
        if (data === CLP.encodeFunctionData("tickSpacing")) return "0x" + pad(BigInt(p.ts));
        if (data === CLP.encodeFunctionData("liquidity")) return "0x" + pad(p.liquidity ?? 10n ** 12n);
        if (data === CLP.encodeFunctionData("fee")) return "0x" + pad(500n);
      }
      throw new Error("V01_PRICE_RPC_FAILED " + to);
    },
  };
}

/** Two Slipstream deployments of one venue: reads for each go to its own factory, quoter and router. */
function chains(...readers: V2Readers[]): V2Readers {
  const first = readers[0];
  return {
    chainId: first.chainId, head: first.head,
    call: async (rpcs, to, data, block) => {
      let last: unknown;
      for (const r of readers) { try { return await r.call(rpcs, to, data, block); } catch (e) { last = e; if (!String((e as Error).message).startsWith("V01_PRICE_RPC_FAILED")) throw e; } }
      throw last;
    },
  };
}
const NEWER = { factory: "0x" + "e1".repeat(20), quoter: "0x" + "e2".repeat(20), swapRouter: "0x" + "e3".repeat(20) };
const twoDeployments: SolidlyVenueSpec = { ...venue, slipstream, slipstreamMore: [NEWER] };

const pools = (): Cl[] => [{ ts: 100, rate: 2_990n * 10n ** 6n }, { ts: 200, rate: 2_950n * 10n ** 6n }, { ts: 1, rate: 2_900n * 10n ** 6n }];
const request = (readers: V2Readers, over: Partial<PlanCrosschainInput> = {}): PlanCrosschainInput => ({
  from: { chainId: 8453, token: WETH, amount: E18 }, to: { chainId: 8453, token: USDC }, recipient: RECIPIENT, account: ACCOUNT,
  v2Markets: [], v3Venues: [], solidlyVenues: [venue], readers, readGasPrice: async () => { throw new Error("no gas"); }, nowSeconds: NOW, ...over,
});

describe("planCrosschain with Solidly and Slipstream venues", () => {
  it("offers the Slipstream pool that pays most, and leaves it out when no Solidly venue is passed", async () => {
    const plan = await planCrosschain(request(chain(pools())));
    expect(plan.rejections).toEqual([]);
    expect(plan.candidates.map(c => c.kind)).toEqual(["swap", "swap", "swap"]);
    const top = plan.candidates[0];
    expect(top.sourceRoute!.id).toBe("solidly:base-aerodrome:cl100");
    expect(top.expectedOut).toBe(2_990n * 10n ** 6n);
    expect(top.sourceRoute!.kind === "solidly" && top.sourceRoute!.planner.routes[0].tickSpacing).toBe(100);
    expect(plan.candidates.map(c => c.expectedOut)).toEqual([2_990n * 10n ** 6n, 2_950n * 10n ** 6n, 2_900n * 10n ** 6n]);
    // Without the venue nothing is searched there: the old behaviour.
    const none = await planCrosschain(request(chain(pools()), { solidlyVenues: undefined }));
    expect(none.candidates).toEqual([]);
    expect(none.rejections.map(r => r.code)).toEqual(["CROSSCHAIN_NO_ROUTE"]);
  });

  it("takes the route from a hint that names the venue, and still reads every amount itself", async () => {
    const asked: unknown[] = [];
    const hints: RouteHintReader = async q => { asked.push(q.solidlyVenues.map(v => v.id)); return { v3VenueIds: [], v2: false, solidlyVenueIds: ["base-aerodrome"], intermediates: [] }; };
    const plan = await planCrosschain(request(chain(pools()), { routeHints: hints }));
    expect(asked[0]).toEqual(["base-aerodrome"]);
    expect(plan.candidates[0].sourceRoute!.id).toBe("solidly:base-aerodrome:cl100");
    expect(plan.candidates[0].expectedOut).toBe(2_990n * 10n ** 6n);
  });

  it("fails closed when the hosts disagree: no candidate, no guessed price", async () => {
    const plan = await planCrosschain(request(chain(pools(), { diverge: true })));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections.map(r => r.code)).toEqual(["CROSSCHAIN_NO_ROUTE"]);
    await expect(buildSourceSwapStep({ chainId: 8453, tokenIn: WETH, amountIn: E18, account: ACCOUNT, nowSeconds: NOW, readers: chain(pools(), { diverge: true }), v2Markets: [], v3Venues: [], solidlyVenues: [venue] })).rejects.toThrow("CROSSCHAIN_NO_ROUTE");
  });

  it("fails closed on a tickSpacing the factory does not list", async () => {
    // A pool answers at spacing 77, but the factory's own list does not name it: it is never quoted.
    const readers = chain([{ ts: 77, rate: 3_500n * 10n ** 6n }, { ts: 100, rate: 2_990n * 10n ** 6n }], { listedSpacings: [1, 100] });
    const plan = await planCrosschain(request(readers));
    expect(plan.candidates.map(c => c.sourceRoute!.id)).toEqual(["solidly:base-aerodrome:cl100"]);
    const only77 = chain([{ ts: 77, rate: 3_500n * 10n ** 6n }], { listedSpacings: [1, 100] });
    expect((await planCrosschain(request(only77))).candidates).toEqual([]);
    // And a plan built straight for that spacing is refused, as are spacings that cannot exist.
    const leg = (tickSpacing: number) => ({ from: WETH, to: USDC, stable: false, factory: slipstream.factory, tickSpacing });
    const build = (tickSpacing: number) => buildSolidlySwapPlan({ venue, routes: [leg(tickSpacing)], amountIn: E18, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers: only77 });
    await expect(build(77)).rejects.toThrow("SOLIDLY_POOL_NOT_FOUND");
    await expect(build(0)).rejects.toThrow("SOLIDLY_ROUTE_INVALID");
    await expect(build(-5)).rejects.toThrow("SOLIDLY_ROUTE_INVALID");
  });

  it("drops a Slipstream pool that belongs to another factory", async () => {
    const plan = await planCrosschain(request(chain(pools(), { clPoolFactory: "0x" + "99".repeat(20) })));
    expect(plan.candidates).toEqual([]);
  });
});

describe("buildSwapStep with a Slipstream route", () => {
  it("approves exactly the amount to the Slipstream SwapRouter and calls only that router", async () => {
    const readers = chain(pools());
    const plan = await planCrosschain(request(readers));
    const step = await buildSwapStep({ chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: E18, recipient: RECIPIENT, slippageBps: 50, nowSeconds: NOW, readers, v2Markets: [], v3Venues: [], solidlyVenues: [venue], route: plan.candidates[0].sourceRoute! });
    expect(step.plan.kind).toBe("solidly");
    expect(step.expectedOut).toBe(2_990n * 10n ** 6n);
    expect(step.minOut).toBe(2_990n * 10n ** 6n * 9_950n / 10_000n);
    expect(step.calls).toHaveLength(1);
    expect(lc(step.calls[0].to)).toBe(lc(slipstream.swapRouter));
    expect(step.calls[0].value).toBe(0n);
    expect(lc(step.approval!.spender)).toBe(lc(slipstream.swapRouter));
    expect(step.approval!.amount).toBe(E18);
    expect(lc(step.approval!.token)).toBe(WETH);
    const call = CLR.parseTransaction({ data: step.calls[0].data })!;
    expect(call.name).toBe("exactInputSingle");
    expect(Number(call.args[0].tickSpacing)).toBe(100);
    expect(BigInt(call.args[0].amountIn)).toBe(E18);
    expect(BigInt(call.args[0].amountOutMinimum)).toBe(step.minOut);
    expect(lc(call.args[0].recipient)).toBe(lc(RECIPIENT));
  });

  it("refuses to build when the venue is not among those passed in", async () => {
    const readers = chain(pools());
    const plan = await planCrosschain(request(readers));
    await expect(buildSwapStep({ chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: E18, recipient: RECIPIENT, nowSeconds: NOW, readers, v2Markets: [], v3Venues: [], route: plan.candidates[0].sourceRoute! })).rejects.toThrow("CROSSCHAIN_NO_ROUTE");
  });
});

describe("Kyber source names for Solidly venues", () => {
  const OP: SolidlyVenueSpec = venues.find(v => v.id === "op-velodrome")!;
  const seen: string[] = [];
  const answer = (exchange: string, tokenIn = WETH, tokenOut = USDC) => (async (url: string) => { seen.push(String(url)); return new Response(JSON.stringify({ data: { routeSummary: { route: [[{ exchange, tokenIn, tokenOut }]] } } })); }) as unknown as typeof fetch;
  const query = (v: SolidlyVenueSpec, chainId: number) => ({ chainId, tokenIn: WETH, tokenOut: USDC, amountIn: E18, v2Markets: [], v3Venues: [], solidlyVenues: [v] });
  it("maps Aerodrome and its Slipstream ids to the Base venue", async () => {
    for (const name of ["aerodrome", "aerodrome-cl", "aerodrome-slipstream"]) {
      const hint = await kyberRouteHints(answer(name))(query(venue, 8453));
      expect(hint, name).toEqual({ v3VenueIds: [], v2: false, solidlyVenueIds: ["base-aerodrome"], intermediates: [], clNamed: name !== "aerodrome", clPools: [] });
    }
    expect(seen.at(-1)).toMatch(/includedSources=aerodrome,aerodrome-cl,aerodrome-slipstream/);
  });
  it("gives no hint for Kyber's other Aerodrome-like pools, so the whole list is searched", async () => {
    for (const name of ["aero-cl", "aerodrome-cl-2", "aerodrome-cl-3", "aero-v2-stable"]) expect(await kyberRouteHints(answer(name))(query(venue, 8453)), name).toBeNull();
  });
  it("maps Velodrome and its Slipstream ids to the Optimism venue, and gives no hint for a name it does not know", async () => {
    for (const name of ["velodrome-v2", "velodrome-cl", "velodrome-slipstream"]) {
      const hint = await kyberRouteHints(answer(name))(query(OP, 10));
      expect(hint, name).toMatchObject({ solidlyVenueIds: ["op-velodrome"] });
    }
    for (const name of ["some-prop-amm", "aero-cl", "velodrome-cl-3"]) expect(await kyberRouteHints(answer(name))(query(OP, 10)), name).toBeNull();
  });
});

describe("a later Slipstream deployment of the same venue", () => {
  const readers = () => chains(chain([{ ts: 100, rate: 2_990n * 10n ** 6n }]), chain([{ ts: 50, rate: 3_010n * 10n ** 6n }, { ts: 100, rate: 2_000n * 10n ** 6n }], {}, NEWER, 0x4000));
  it("is searched with the first one, wins on its own pool, and is built against its own router", async () => {
    const r = readers();
    const plan = await planCrosschain(request(r, { solidlyVenues: [twoDeployments] }));
    expect(plan.candidates.map(c => c.sourceRoute!.id)).toEqual(["solidly:base-aerodrome:cl50#e1e1e1", "solidly:base-aerodrome:cl100", "solidly:base-aerodrome:cl100#e1e1e1"]);
    expect(plan.candidates[0].expectedOut).toBe(3_010n * 10n ** 6n);
    const step = await buildSwapStep({ chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: E18, recipient: RECIPIENT, slippageBps: 50, nowSeconds: NOW, readers: r, v2Markets: [], v3Venues: [], solidlyVenues: [twoDeployments], route: plan.candidates[0].sourceRoute! });
    expect(lc(step.calls[0].to)).toBe(lc(NEWER.swapRouter));
    expect(lc(step.approval!.spender)).toBe(lc(NEWER.swapRouter));
    expect(step.approval!.amount).toBe(E18);
    expect(step.expectedOut).toBe(3_010n * 10n ** 6n);
    expect(Number(CLR.parseTransaction({ data: step.calls[0].data })!.args[0].tickSpacing)).toBe(50);
  });
  it("is left out when its router belongs to another factory, and the first deployment still answers", async () => {
    const wrong = chain([{ ts: 50, rate: 3_010n * 10n ** 6n }], { clPoolFactory: "0x" + "99".repeat(20) }, NEWER, 0x4000);
    const plan = await planCrosschain(request(chains(chain([{ ts: 100, rate: 2_990n * 10n ** 6n }]), wrong), { solidlyVenues: [twoDeployments] }));
    expect(plan.candidates.map(c => c.sourceRoute!.id)).toEqual(["solidly:base-aerodrome:cl100"]);
  });
  it("refuses a plan built for a factory that is not one of the venue's", async () => {
    const leg = { from: WETH, to: USDC, stable: false, factory: "0x" + "77".repeat(20), tickSpacing: 50 };
    await expect(buildSolidlySwapPlan({ venue: twoDeployments, routes: [leg], amountIn: E18, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers: readers() })).rejects.toThrow("SOLIDLY_ROUTE_INVALID");
  });
  it("parses the example list with the later deployments, and refuses slipstreamMore without slipstream or with a repeated address", () => {
    const base = parseSolidlyVenues(venuesExample).find(v => v.id === "base-aerodrome")!;
    expect(base.slipstreamMore).toHaveLength(2);
    const copy = (patch: (v: Record<string, any>) => void) => { const c = JSON.parse(JSON.stringify(venuesExample)); patch(c.venues[0]); return c; };
    expect(() => parseSolidlyVenues(copy(v => { delete v.slipstream; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(copy(v => { v.slipstreamMore[0].quoter = v.slipstream.quoter; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
    expect(() => parseSolidlyVenues(copy(v => { v.slipstreamMore = []; }))).toThrow("SOLIDLY_VENUES_ENTRY_INVALID");
  });
});

describe("hintedRoute widens when the narrowed answer is far behind the finder's figure", () => {
  const A = venue, B: SolidlyVenueSpec = { ...venue, id: "base-aerodrome-b", slipstream: NEWER, slipstreamMore: undefined };
  const readers = () => chains(chain([{ ts: 200, rate: 2_000n * 10n ** 6n }]), chain([{ ts: 50, rate: 3_010n * 10n ** 6n }], {}, NEWER, 0x4000));
  const hintOf = (extra: Partial<RouteHint>): RouteHintReader => async () => ({ v3VenueIds: [], v2: false, solidlyVenueIds: ["base-aerodrome"], intermediates: [], ...extra });
  const search = (hint: RouteHintReader, parallel = false) => hintedRoute(hint, [], [], WETH, USDC, E18, readers(), 8453, [], [A, B], [], { parallel });
  const U = 10n ** 6n;
  it("keeps the narrowed answer when the finder gives no figure, or one within 5 bps of ours", async () => {
    expect((await search(hintOf({})))[0].amountOut).toBe(2_000n * U);
    expect((await search(hintOf({ quotedOut: 2_001n * U })))[0].amountOut).toBe(2_000n * U);
  });
  it("searches the whole list when ours is more than 5 bps below the figure, and the answer is still only what was read on chain", async () => {
    for (const parallel of [false, true]) {
      const wide = await search(hintOf({ quotedOut: 3_010n * U }), parallel);
      expect(wide[0].amountOut).toBe(3_010n * U);
      expect(wide[0].id).toBe("solidly:base-aerodrome-b:cl50");
      // A figure far above anything on chain changes nothing about what is returned.
      const inflated = await search(hintOf({ quotedOut: 9_999n * U }), parallel);
      expect(inflated.map(r => r.amountOut)).toEqual(wide.map(r => r.amountOut));
      expect(inflated.every(r => r.amountOut < 9_999n * U)).toBe(true);
    }
  });
  it("searches the whole list when the narrowed search finds nothing, with or without a figure", async () => {
    for (const parallel of [false, true]) expect((await search(hintOf({ solidlyVenueIds: ["no-such-venue"] }), parallel))[0].amountOut).toBe(3_010n * U);
  });
  it("reads the finder's figure from the reply, and ignores a damaged one", async () => {
    const reply = (amountOut: unknown) => (async () => new Response(JSON.stringify({ data: { routeSummary: { amountOut, route: [[{ exchange: "aerodrome-cl", tokenIn: WETH, tokenOut: USDC }]] } } }))) as unknown as typeof fetch;
    const q = { chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: E18, v2Markets: [], v3Venues: [], solidlyVenues: [A] };
    expect((await kyberRouteHints(reply("1666000000"))(q))?.quotedOut).toBe(1_666_000_000n);
    for (const bad of ["abc", "-5", "0", 12, null, "1".repeat(41)]) expect((await kyberRouteHints(reply(bad))(q))?.quotedOut, String(bad)).toBeUndefined();
  });
});

describe("what a hinted search reads", () => {
  const U = 10n ** 6n;
  const spy = () => {
    const inner = chains(chain([{ ts: 100, rate: 2_990n * U }]), chain([{ ts: 50, rate: 3_010n * U }], {}, NEWER, 0x4000));
    const calls: string[] = [];
    const readers: V2Readers = { ...inner, call: async (rpcs, to, data, block) => { calls.push(`${lc(to)}|${data}|${block}`); return inner.call(rpcs, to, data, block); } };
    return { readers, calls, touched: (a: string) => calls.some(c => c.startsWith(lc(a))) };
  };
  const hint = (over: Partial<RouteHint>): RouteHintReader => async () => ({ v3VenueIds: [], v2: false, solidlyVenueIds: ["base-aerodrome"], intermediates: [], ...over });
  const run = (s: ReturnType<typeof spy>, over: Partial<RouteHint>) => hintedRoute(hint(over), [], [], WETH, USDC, E18, s.readers, 8453, [], [twoDeployments]);

  it("leaves the later Slipstream deployments unread when the finder's route named no Slipstream venue", async () => {
    const s = spy();
    const r = await run(s, { clNamed: false });
    expect(r[0].amountOut).toBe(2_990n * U);
    expect(s.touched(slipstream.factory)).toBe(true);
    expect(s.touched(NEWER.factory)).toBe(false);
  });
  it("reads them when the finder's route named a Slipstream venue, or did not say", async () => {
    for (const over of [{ clNamed: true }, {}]) {
      const s = spy();
      expect((await run(s, over))[0].amountOut).toBe(3_010n * U);
      expect(s.touched(NEWER.factory)).toBe(true);
    }
  });
  it("reads only the later deployment that owns the finder's Slipstream pool", async () => {
    const first = spy();
    expect((await run(first, { clNamed: true, clPools: [clAddr(0, 0x3000)] }))[0].amountOut).toBe(2_990n * U);
    expect(first.touched(NEWER.factory)).toBe(false);
    const later = spy();
    expect((await run(later, { clNamed: true, clPools: [clAddr(0, 0x4000)] }))[0].amountOut).toBe(3_010n * U);
    expect(later.touched(NEWER.factory)).toBe(true);
    const unlisted = spy();
    await run(unlisted, { clNamed: true, clPools: [clAddr(9, 0x9000)] });
    expect(unlisted.touched(NEWER.factory)).toBe(true); // the pool could not be asked, so nothing is left out
  });
  it("takes the Slipstream pool addresses from the finder's reply, and only well-formed ones", async () => {
    const pool = "0x" + "5a".repeat(20);
    const reply = (swap: unknown) => (async () => new Response(JSON.stringify({ data: { routeSummary: { amountOut: "1", route: [[swap]] } } }))) as unknown as typeof fetch;
    const q = { chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: E18, v2Markets: [], v3Venues: [], solidlyVenues: [venue] };
    expect((await kyberRouteHints(reply({ exchange: "aerodrome-cl", tokenIn: WETH, tokenOut: USDC, pool }))(q))?.clPools).toEqual([pool]);
    expect((await kyberRouteHints(reply({ exchange: "aerodrome-cl", tokenIn: WETH, tokenOut: USDC, pool: "nope" }))(q))?.clPools).toEqual([]);
    expect((await kyberRouteHints(reply({ exchange: "aerodrome", tokenIn: WETH, tokenOut: USDC, pool }))(q))).toMatchObject({ clNamed: false, clPools: [] });
  });
  it("asks pools for factory() with the right selector", () => {
    expect(new Interface(["function factory() view returns (address)"]).getFunction("factory")!.selector).toBe("0xc45a0155");
  });
  it("still reads them when a narrowed search that left them out is far behind the finder's figure", async () => {
    const s = spy();
    const r = await run(s, { clNamed: false, quotedOut: 3_010n * U });
    expect(r[0].amountOut).toBe(3_010n * U);
    expect(s.touched(NEWER.factory)).toBe(true);
  });
  it("does not ask the same question twice when it widens", async () => {
    const s = spy();
    await run(s, { clNamed: false, quotedOut: 3_010n * U });
    expect(new Set(s.calls).size).toBe(s.calls.length);
    const alone = spy();
    await bestRoute([], [], WETH, USDC, E18, alone.readers, 8453, [], [twoDeployments]);
    const narrowOnly = spy();
    await run(narrowOnly, { clNamed: false });
    expect(s.calls.length).toBeLessThan(alone.calls.length + narrowOnly.calls.length);
  });
});
