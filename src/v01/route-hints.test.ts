import { describe, expect, it } from "vitest";
import { hintedRoute, kyberRouteHints, type RouteHintQuery } from "./route-hints";
import type { V3VenueSpec } from "./v3-route";
import type { V2Readers } from "./v2-route";

const WETH = "0x4200000000000000000000000000000000000006", USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", MID = "0xd9aaec86b65d86f6a7b5b1b0c42ffa531710b6ca";
const venue = (id: string, chainId = 8453) => ({ id, chainId } as unknown as V3VenueSpec);
const query = (over: Partial<RouteHintQuery> = {}): RouteHintQuery => ({ chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: 10n ** 18n, v2Markets: [], v3Venues: [venue("base-univ3"), venue("arb-univ3", 42161)], solidlyVenues: [], ...over });
const answer = (route: unknown, status = 200) => (async (url: string) => { seen.push(String(url)); return new Response(JSON.stringify({ code: 0, data: { routeSummary: { route } } }), { status }); }) as unknown as typeof fetch;
let seen: string[] = [];

describe("kyberRouteHints", () => {
  it("names the listed venues and middle tokens of the route, and sends no account", async () => {
    seen = [];
    const hint = await kyberRouteHints(answer([[{ exchange: "uniswapv3", tokenIn: WETH, tokenOut: MID }, { exchange: "uniswapv3", tokenIn: MID, tokenOut: USDC }], [{ exchange: "uniswapv3", tokenIn: WETH, tokenOut: USDC }]]))(query());
    expect(hint).toEqual({ v3VenueIds: ["base-univ3"], v2: false, solidlyVenueIds: [], intermediates: [MID], clNamed: false, clPools: [] });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("/base/api/v1/routes?tokenIn=" + WETH);
    expect(seen[0]).toContain("includedSources=uniswapv3");
    expect(seen[0]).not.toMatch(/sender|recipient|origin|account/i);
  });
  it("splits a composite id on / and keeps the parts it can build, so the hint is not dropped", async () => {
    const q = query({ woofiVenues: [{ id: "base-woofi", chainId: 8453 }] as never });
    const hint = await kyberRouteHints(answer([[{ exchange: "woofi-v3/uniswapv3", tokenIn: WETH, tokenOut: USDC }]]))(q);
    expect(hint).toEqual({ v3VenueIds: ["base-univ3"], v2: false, solidlyVenueIds: [], intermediates: [], clNamed: false, clPools: [], woofiVenueIds: ["base-woofi"] });
    // one part unknown: the known part still hints
    expect((await kyberRouteHints(answer([[{ exchange: "kipseli-prop/uniswapv3", tokenIn: WETH, tokenOut: USDC }]]))(q))?.v3VenueIds).toEqual(["base-univ3"]);
    // no part buildable: no hint, as for a single unknown id
    expect(await kyberRouteHints(answer([[{ exchange: "kipseli-prop/other-dex", tokenIn: WETH, tokenOut: USDC }]]))(q)).toBeNull();
  });
  it("gives no hint for a venue it cannot map, a refused reply, a damaged body or an unserved chain", async () => {
    expect(await kyberRouteHints(answer([[{ exchange: "kipseli-prop", tokenIn: WETH, tokenOut: USDC }]]))(query())).toBeNull();
    expect(await kyberRouteHints(answer([[{ exchange: "uniswapv3", tokenIn: WETH, tokenOut: USDC }]], 429))(query())).toBeNull();
    expect(await kyberRouteHints(answer([[{ exchange: "uniswapv3", tokenIn: "<x>", tokenOut: USDC }]]))(query())).toBeNull();
    expect(await kyberRouteHints((async () => new Response("not json")) as unknown as typeof fetch)(query())).toBeNull();
    seen = [];
    expect(await kyberRouteHints(answer([]))(query({ chainId: 84532 }))).toBeNull();
    expect(seen).toHaveLength(0);
  });
});

describe("hintedRoute", () => {
  const counting = () => { let reads = 0; const fail = async () => { reads++; throw new Error("V01_PRICE_RPC_FAILED"); }; return { readers: { chainId: fail, head: fail, call: fail } as unknown as V2Readers, reads: () => reads }; };
  it("searches every listed venue when the hint reader fails or names nothing usable", async () => {
    const a = counting();
    await hintedRoute(async () => { throw new Error("down"); }, [], [venue("base-univ3")], WETH, USDC, 10n ** 18n, a.readers, 8453);
    expect(a.reads()).toBeGreaterThan(0);
    const b = counting();
    await hintedRoute(async () => ({ v3VenueIds: [], v2: false, solidlyVenueIds: [], intermediates: [] }), [], [venue("base-univ3")], WETH, USDC, 10n ** 18n, b.readers, 8453);
    expect(b.reads()).toBeGreaterThan(0);
  });
});
