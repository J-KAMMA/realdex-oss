import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { buildSwapStep, newCrosschainState, parseCrosschainState, planCrosschain, type PlanCrosschainInput } from "./crosschain";
import type { UnifiedPsmRoute, UnifiedRoute } from "./v3-route";
import { parsePsmVenues } from "./psm-route";
import venuesExample from "./psm-venues.example.json";
import type { V2MarketSpec } from "./uniswap-v2-market";
import { v2AmountOut, type V2Readers } from "./v2-route";
import { hintedRoute, kyberRouteHints } from "./route-hints";

const venue = parsePsmVenues(venuesExample)[0];
const lc = (s: string) => s.toLowerCase();
const USDC = lc(venue.gem), DAI = lc(venue.dai), USDS = lc(venue.usds!.token), PSM_ADDR = lc(venue.psm), WRAP = lc(venue.usds!.wrapper), POCKET = lc(venue.pocket);
const USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";
const ACCOUNT = "0x" + "ab".repeat(20), RECIPIENT = "0x" + "cd".repeat(20);
const E6 = 10n ** 6n, E18 = 10n ** 18n, MAX = (1n << 256n) - 1n;
const NOW = 1_800_000_000;
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");

const market: V2MarketSpec = {
  id: "eth-univ2-dai-usdt", label: "Uniswap V2 DAI/USDT", kind: "uniswap-v2", chainId: 1, blockSeconds: 12, rpcs: [...venue.rpcs],
  factory: "0x" + "f1".repeat(20), router: "0x" + "e1".repeat(20), feeBps: 30, pair: "0x" + "aa".repeat(20),
  base: { symbol: "DAI", address: DAI, decimals: 18 }, quote: { symbol: "USDT", address: USDT, decimals: 6 },
};
const rDai = 5_000_000n * E18, rUsdt = 4_990_000n * E6;

const PSMI = new Interface(["function tin() view returns (uint256)", "function tout() view returns (uint256)", "function gem() view returns (address)", "function dai() view returns (address)", "function pocket() view returns (address)", "function to18ConversionFactor() view returns (uint256)"]);
const WRAPI = new Interface(["function psm() view returns (address)", "function gem() view returns (address)", "function usds() view returns (address)", "function pocket() view returns (address)", "function live() view returns (uint256)", "function tin() view returns (uint256)", "function tout() view returns (uint256)"]);
const ERC = new Interface(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function decimals() view returns (uint8)"]);

function readers(over: { tin?: bigint; buffer?: bigint } = {}): V2Readers {
  const tin = over.tin ?? 0n, buffer = over.buffer ?? 800_000_000n * E18;
  const [lo, hi] = BigInt(DAI) < BigInt(USDT) ? [DAI, USDT] : [USDT, DAI];
  return {
    chainId: async () => 1,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to), sel = data.slice(0, 10);
      const is = (i: Interface, fn: string) => sel === i.getFunction(fn)!.selector;
      if (t === PSM_ADDR) {
        if (is(PSMI, "tin")) return "0x" + pad(tin);
        if (is(PSMI, "tout")) return "0x" + pad(0n);
        if (is(PSMI, "gem")) return "0x" + pad(USDC);
        if (is(PSMI, "dai")) return "0x" + pad(DAI);
        if (is(PSMI, "pocket")) return "0x" + pad(POCKET);
        if (is(PSMI, "to18ConversionFactor")) return "0x" + pad(10n ** 12n);
      }
      if (t === WRAP) {
        if (is(WRAPI, "psm")) return "0x" + pad(PSM_ADDR);
        if (is(WRAPI, "gem")) return "0x" + pad(USDC);
        if (is(WRAPI, "usds")) return "0x" + pad(USDS);
        if (is(WRAPI, "pocket")) return "0x" + pad(POCKET);
        if (is(WRAPI, "live")) return "0x" + pad(1n);
        if (is(WRAPI, "tin")) return "0x" + pad(tin);
        if (is(WRAPI, "tout")) return "0x" + pad(0n);
      }
      if (sel === ERC.getFunction("decimals")!.selector) return "0x" + pad(t === USDC || t === USDT ? 6n : 18n);
      if (t === DAI && is(ERC, "balanceOf")) return "0x" + pad(buffer);
      if (t === USDC && is(ERC, "balanceOf")) return "0x" + pad(2_800_000_000n * E6);
      if (t === USDC && is(ERC, "allowance")) return "0x" + pad(MAX);
      if (t === lc(market.router!) && data === "0xc45a0155") return "0x" + pad(market.factory);
      if (t === lc(market.factory) && sel === "0xe6a43905") return "0x" + pad(market.pair);
      if (t === lc(market.pair)) {
        if (data === "0x0dfe1681") return "0x" + pad(lo);
        if (data === "0xd21220a7") return "0x" + pad(hi);
        if (data === "0x0902f1ac") return "0x" + (lo === DAI ? pad(rDai) + pad(rUsdt) : pad(rUsdt) + pad(rDai)) + pad(0n);
      }
      throw new Error("unexpected read " + to + " " + sel);
    },
  };
}

const request = (over: Partial<Omit<PlanCrosschainInput, "to" | "from">> & { to?: string; amount?: bigint } = {}): PlanCrosschainInput => {
  const { to, amount, ...rest } = over;
  return {
    from: { chainId: 1, token: USDC, amount: amount ?? 10_000n * E6 }, to: { chainId: 1, token: to ?? USDT }, recipient: RECIPIENT, account: ACCOUNT,
    v2Markets: [market], v3Venues: [], psmVenues: [venue], psmTwoHop: true, readers: readers(), nowSeconds: NOW, ...rest,
  };
};

describe("planCrosschain with the PSM", () => {
  it("USDC to DAI: the PSM's one-to-one hop is a candidate with an exact amount out", async () => {
    const plan = await planCrosschain(request({ to: DAI }));
    expect(plan.rejections).toEqual([]);
    const top = plan.candidates[0];
    expect(top.sourceRoute?.kind).toBe("psm");
    expect(top.expectedOut).toBe(10_000n * E18);
    expect(top.steps.map(s => s.kind)).toEqual(["swap"]);
    expect(top.firstRoute ?? null).toBeNull();
    expect(top.fees.sourcePoolFeeBps).toBe(0);
  });

  it("USDC to USDT: the PSM hop to DAI, then the best DAI route, as two steps", async () => {
    const plan = await planCrosschain(request());
    expect(plan.rejections).toEqual([]);
    const top = plan.candidates[0];
    const second = v2AmountOut(10_000n * E18, rDai, rUsdt, 30);
    expect(top.firstRoute?.kind).toBe("psm");
    expect(top.firstRoute?.tokenOut).toBe(DAI);
    expect(top.firstRoute?.amountOut).toBe(10_000n * E18);
    expect(top.sourceRoute?.kind).toBe("v2");
    expect(top.sourceRoute?.tokenIn).toBe(DAI);
    expect(top.expectedOut).toBe(second);
    expect(top.minOut).toBe(second * 9950n / 10_000n);
    expect(top.steps.map(s => s.kind)).toEqual(["psm-swap", "swap"]);
    expect(top.signatures.total).toBe(4);
    expect(top.id).toBe("swap:psm:eth-lite-psm:sell-dai+" + top.sourceRoute!.id);
    expect(top.fees.gas.units[1]).toBeGreaterThan(0n);
  });

  it("with a non-zero tin the second hop is priced on what the PSM really pays, not on the zero-fee guess", async () => {
    const tin = 10n ** 15n;
    const plan = await planCrosschain(request({ readers: readers({ tin }) }));
    const top = plan.candidates[0];
    const paid = 10_000n * E18 - (10_000n * E18 * tin) / E18;
    expect(top.firstRoute?.amountOut).toBe(paid);
    expect(top.sourceRoute?.amountIn).toBe(paid);
    expect(top.expectedOut).toBe(v2AmountOut(paid, rDai, rUsdt, 30));
    expect(top.fees.sourcePoolFeeBps).toBe(10 + 30);
  });

  it("with the PSM halted, or short of DAI, there is no route through it", async () => {
    for (const r of [readers({ tin: MAX }), readers({ buffer: 1n })]) {
      const plan = await planCrosschain(request({ readers: r }));
      expect(plan.candidates).toEqual([]);
      expect(plan.rejections.map(x => x.code)).toEqual(["CROSSCHAIN_NO_ROUTE"]);
    }
  });

  it("two hops are off unless asked for: the direct search alone, and no PSM reads for a pair that is not the PSM's", async () => {
    const plan = await planCrosschain(request({ psmTwoHop: false }));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections.map(x => x.code)).toEqual(["CROSSCHAIN_NO_ROUTE"]);
    const direct = await planCrosschain(request({ psmTwoHop: false, to: DAI }));
    expect(direct.candidates[0].sourceRoute?.kind).toBe("psm");
  });

  it("without PSM venues, USDC to USDT finds nothing on this list", async () => {
    const plan = await planCrosschain(request({ psmVenues: [] }));
    expect(plan.candidates).toEqual([]);
  });

  it("a two-hop state with a PSM step saves, loads and keeps its order", async () => {
    const plan = await planCrosschain(request());
    const state = newCrosschainState(plan, plan.candidates[0], NOW);
    expect(state.steps.map(s => s.kind)).toEqual(["psm-swap", "swap"]);
    expect(parseCrosschainState(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });
});

describe("buildSwapStep builds the planned PSM route as planned, or refuses", () => {
  const stepInput = (route: UnifiedRoute) => ({ chainId: 1, tokenIn: USDC, tokenOut: DAI, amountIn: 10_000n * E6, recipient: RECIPIENT, nowSeconds: NOW, readers: readers(), v2Markets: [market], v3Venues: [], psmVenues: [venue], route });

  it("builds the planned route", async () => {
    const plan = await planCrosschain(request({ to: DAI }));
    const built = await buildSwapStep(stepInput(plan.candidates[0].sourceRoute!));
    expect(built.plan.kind).toBe("psm");
    expect(built.expectedOut).toBe(10_000n * E18);
  });

  it("refuses a planned route whose leg or venue was changed, with CROSSCHAIN_ROUTE_CHANGED", async () => {
    const plan = await planCrosschain(request({ to: DAI }));
    const planned = plan.candidates[0].sourceRoute as UnifiedPsmRoute;
    const wrongLeg = { ...planned, planner: { ...planned.planner, leg: { from: planned.planner.leg.to, to: planned.planner.leg.from } } };
    await expect(buildSwapStep(stepInput(wrongLeg))).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    const wrongVenue = { ...planned, planner: { ...planned.planner, venueId: "other" } };
    await expect(buildSwapStep(stepInput(wrongVenue))).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
  });

  it("refuses when the fresh quote no longer lists the planned PSM route (halted direction)", async () => {
    const plan = await planCrosschain(request({ to: DAI }));
    const halted = { ...stepInput(plan.candidates[0].sourceRoute!), readers: readers({ tin: MAX }) };
    await expect(buildSwapStep(halted)).rejects.toThrow(/CROSSCHAIN_ROUTE_CHANGED|CROSSCHAIN_NO_ROUTE/);
  });
});

describe("Kyber's route hints and the PSM", () => {
  const route = (exchange: string, tokenIn: string, tokenOut: string) => ({ data: { routeSummary: { route: [[{ exchange, tokenIn, tokenOut }]] } } });
  const answer = (body: unknown, urls: string[] = []): typeof fetch => (async (url: string | URL | Request) => { urls.push(String(url)); return new Response(JSON.stringify(body), { status: 200 }); }) as typeof fetch;
  const query = { chainId: 1, tokenIn: USDC, tokenOut: DAI, amountIn: 10_000n * E6, v2Markets: [], v3Venues: [], solidlyVenues: [], psmVenues: [venue] };

  it("asks for lite-psm and maps its answer to the PSM venue", async () => {
    const urls: string[] = [];
    const hint = await kyberRouteHints(answer(route("lite-psm", USDC, DAI), urls))(query);
    expect(hint).toEqual({ v3VenueIds: [], v2: false, solidlyVenueIds: [], intermediates: [], clNamed: false, clPools: [], psmVenueIds: ["eth-lite-psm"] });
    expect(urls[0]).toContain("includedSources=lite-psm");
  });
  it("gives no hint for Kyber's other Maker ids, which are not this venue", async () => {
    for (const name of ["maker-psm", "usds-lite-psm", "dai-usds"]) expect(await kyberRouteHints(answer(route(name, USDC, DAI)))(query), name).toBeNull();
  });
  it("sends no PSM source when no PSM venue is listed", async () => {
    const urls: string[] = [];
    expect(await kyberRouteHints(answer(route("lite-psm", USDC, DAI), urls))({ ...query, psmVenues: [] })).toBeNull();
    expect(urls).toEqual([]);
  });
  it("hintedRoute keeps the PSM in the narrowed search even when the finder named another venue", async () => {
    const routes = await hintedRoute(async () => ({ v3VenueIds: [], v2: true, solidlyVenueIds: [], intermediates: [] }), [market], [], USDC, DAI, 10_000n * E6, readers(), 1, [], [], [], {}, undefined, [venue]);
    expect(routes[0].kind).toBe("psm");
    expect(routes[0].amountOut).toBe(10_000n * E18);
  });
});
