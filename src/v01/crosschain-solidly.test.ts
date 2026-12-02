import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { buildSourceSwapStep, buildSwapStep, planCrosschain, type PlanCrosschainInput } from "./crosschain";
import { kyberRouteHints, type RouteHintReader } from "./route-hints";
import { buildSolidlySwapPlan, parseSolidlyVenues, type SolidlyVenueSpec } from "./solidly-route";
import venuesExample from "./solidly-venues.example.json";
import type { V2Readers } from "./v2-route";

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
const clAddr = (i: number) => "0x" + (0x3000 + i).toString(16).padStart(40, "0");

function chain(cl: Cl[], fault: Fault = {}): V2Readers {
  const listed = fault.listedSpacings ?? [1, 50, 100, 200, 2000, 10];
  return {
    chainId: async () => fault.chainId ?? venue.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to);
      if (fault.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (t === lc(venue.router) && data === ROUTER.encodeFunctionData("defaultFactory")) return "0x" + pad(venue.factory);
      if (t === lc(venue.factory) && data.startsWith(FACTORY.getFunction("getPool")!.selector)) return "0x" + pad("0x" + "0".repeat(40));
      if (t === lc(slipstream.factory)) {
        if (data === CLF.encodeFunctionData("tickSpacings")) return CLF.encodeFunctionResult("tickSpacings", [listed]).toLowerCase();
        const [, , ts] = CLF.decodeFunctionData("getPool", data);
        const i = cl.findIndex(p => p.ts === Number(ts));
        return "0x" + pad(i < 0 ? "0x" + "0".repeat(40) : clAddr(i));
      }
      if (t === lc(slipstream.swapRouter) && data === CLR.encodeFunctionData("factory")) return "0x" + pad(slipstream.factory);
      if (t === lc(slipstream.quoter)) {
        if (data === CLQ.encodeFunctionData("factory")) return "0x" + pad(slipstream.factory);
        const q = CLQ.parseTransaction({ data })!.args[0];
        const p = cl.find(x => x.ts === Number(q.tickSpacing));
        if (!p) throw new Error("revert: no cl pool");
        const wethIn = lc(q.tokenIn) === WETH;
        const out = wethIn ? BigInt(q.amountIn) * p.rate / E18 : BigInt(q.amountIn) * E18 / p.rate;
        return CLQ.encodeFunctionResult("quoteExactInputSingle", [out, 0n, 0, 100_000n]).toLowerCase();
      }
      const ci = cl.findIndex((_, i) => lc(clAddr(i)) === t);
      if (ci >= 0) {
        const p = cl[ci];
        const [lo, hi] = BigInt(WETH) < BigInt(USDC) ? [WETH, USDC] : [USDC, WETH];
        if (data === CLP.encodeFunctionData("token0")) return "0x" + pad(lo);
        if (data === CLP.encodeFunctionData("token1")) return "0x" + pad(hi);
        if (data === CLP.encodeFunctionData("factory")) return "0x" + pad(fault.clPoolFactory ?? slipstream.factory);
        if (data === CLP.encodeFunctionData("tickSpacing")) return "0x" + pad(BigInt(p.ts));
        if (data === CLP.encodeFunctionData("liquidity")) return "0x" + pad(p.liquidity ?? 10n ** 12n);
        if (data === CLP.encodeFunctionData("fee")) return "0x" + pad(500n);
      }
      throw new Error("V01_PRICE_RPC_FAILED " + to);
    },
  };
}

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
      expect(hint, name).toEqual({ v3VenueIds: [], v2: false, solidlyVenueIds: ["base-aerodrome"], intermediates: [] });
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
