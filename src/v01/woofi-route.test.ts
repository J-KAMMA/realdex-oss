import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { buildSwapStep, planCrosschain } from "./crosschain";
import { hintedRoute, kyberRouteHints } from "./route-hints";
import { buildWoofiSwapPlan, parseWoofiVenues, quoteWoofiVenues, revalidateWoofiSwapPlan, type WoofiVenueSpec } from "./woofi-route";
import venuesExample from "./woofi-venues.example.json";
import type { V2Readers } from "./v2-route";
import { bestRoute } from "./v3-route";

// WOOFi (WooPPV2 through WooRouterV2). The chain is simulated: every read goes through one reader set
// that stands for "all listed hosts agreed", and a fault throws the way a disagreement or a revert does.
const venues = parseWoofiVenues(venuesExample);
const venue = venues.find(v => v.id === "op-woofi")!;
const WETH = "0x4200000000000000000000000000000000000006", USDC = "0x0b2c639c533813f4aa9d7837caf62653d097ff85", WBTC = "0x68f180fcce6836688e9084f035309e29bf0a2095";
const RECIPIENT = "0x" + "cd".repeat(20), ACCOUNT = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const E18 = 10n ** 18n;
const lc = (s: string) => s.toLowerCase();
const pad = (v: bigint | string | boolean) => (typeof v === "string" ? v.slice(2).toLowerCase() : typeof v === "boolean" ? (v ? "1" : "0") : v.toString(16)).padStart(64, "0");

const POOL = new Interface(["function quoteToken() view returns (address)", "function wooracle() view returns (address)", "function paused() view returns (bool)", "function query(address,address,uint256) view returns (uint256)", "function tryQuery(address,address,uint256) view returns (uint256)", "function tokenInfos(address) view returns (uint192,uint16,uint128,uint128)"]);
const ROUTER = new Interface(["function wooPool() view returns (address)", "function quoteToken() view returns (address)", "function querySwap(address,address,uint256) view returns (uint256)", "function swap(address,address,uint256,uint256,address,address) payable returns (uint256)"]);
const ORACLE = new Interface(["function state(address) view returns ((uint128 price,uint64 spread,uint64 coeff,bool woFeasible))", "function isWoFeasible(address) view returns (bool)", "function quoteToken() view returns (address)"]);

type World = {
  /** USDC base units out per 1e18 WETH in (the pool's price). */
  rate: bigint;
  feasible: boolean; isFeasible: boolean; price: bigint; paused: boolean; chainId: number;
  reserveWeth: bigint; reserveUsdc: bigint;
  routerPool?: string; poolOracle?: string; routerQuote?: string;
  /** Throws instead of answering `query` (the pool rejects: stale, too large, out of reserve). */
  queryReverts: boolean; routerAmountDelta: bigint; tryDelta: bigint;
  diverge: boolean;
};
const world = (over: Partial<World> = {}): World => ({ rate: 2_990n * 10n ** 6n, feasible: true, isFeasible: true, price: 299_000_000_000n, paused: false, chainId: 10, reserveWeth: 90n * E18, reserveUsdc: 150_000n * 10n ** 6n, queryReverts: false, routerAmountDelta: 0n, tryDelta: 0n, diverge: false, ...over });

function chain(w: World, calls: string[] = []): V2Readers {
  const out = (a: bigint) => "0x" + pad(a);
  const price = (from: string, amount: bigint) => lc(from) === WETH ? amount * w.rate / E18 : amount * E18 / w.rate;
  return {
    chainId: async () => w.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to), sel = data.slice(0, 10);
      if (w.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (t === venue.router) {
        if (sel === ROUTER.getFunction("wooPool")!.selector) return "0x" + pad(w.routerPool ?? venue.pool);
        if (sel === ROUTER.getFunction("quoteToken")!.selector) return "0x" + pad(w.routerQuote ?? USDC);
        if (sel === ROUTER.getFunction("querySwap")!.selector) { const [f, , a] = ROUTER.decodeFunctionData("querySwap", data); if (w.queryReverts) throw new Error("execution reverted"); return out(price(f, BigInt(a)) + w.routerAmountDelta); }
      }
      if (t === venue.pool) {
        if (sel === POOL.getFunction("quoteToken")!.selector) return "0x" + pad(USDC);
        if (sel === POOL.getFunction("wooracle")!.selector) return "0x" + pad(w.poolOracle ?? venue.wooracle);
        if (sel === POOL.getFunction("paused")!.selector) return "0x" + pad(w.paused);
        if (sel === POOL.getFunction("tokenInfos")!.selector) {
          const [token] = POOL.decodeFunctionData("tokenInfos", data);
          const reserve = lc(token) === WETH ? w.reserveWeth : lc(token) === USDC ? w.reserveUsdc : 0n;
          return "0x" + pad(reserve) + pad(300n) + pad(3_000_000_000_000_000n) + pad(200_000_000_000n);
        }
        if (sel === POOL.getFunction("query")!.selector || sel === POOL.getFunction("tryQuery")!.selector) {
          const name = sel === POOL.getFunction("query")!.selector ? "query" : "tryQuery";
          const [f, , a] = POOL.decodeFunctionData(name, data);
          if (name === "query" && w.queryReverts) throw new Error("execution reverted");
          calls.push(name);
          return out(price(f, BigInt(a)) + (name === "tryQuery" ? w.tryDelta : 0n));
        }
      }
      if (t === venue.wooracle) {
        if (sel === ORACLE.getFunction("quoteToken")!.selector) return "0x" + pad(USDC);
        if (sel === ORACLE.getFunction("isWoFeasible")!.selector) return "0x" + pad(w.isFeasible);
        if (sel === ORACLE.getFunction("state")!.selector) return ORACLE.encodeFunctionResult("state", [[w.price, 437_000_000_000_000n, 1_200_000_000n, w.feasible]]).toLowerCase();
      }
      throw new Error("V01_PRICE_RPC_FAILED " + to);
    },
  };
}

const request = (readers: V2Readers) => ({ from: { chainId: 10, token: WETH, amount: E18 }, to: { chainId: 10, token: USDC }, recipient: RECIPIENT, account: ACCOUNT, v2Markets: [], v3Venues: [], woofiVenues: [venue], readers, readGasPrice: async () => { throw new Error("no gas"); }, nowSeconds: NOW });
const build = (readers: V2Readers, over: Partial<Parameters<typeof buildWoofiSwapPlan>[0]> = {}) => buildWoofiSwapPlan({ venue, tokenIn: WETH, tokenOut: USDC, amountIn: E18, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers, ...over });

describe("parseWoofiVenues", () => {
  const entry = (over: Record<string, unknown> = {}) => ({ ...venuesExample.venues[0], ...over });
  const list = (venuesIn: unknown[]) => ({ schema: "realdex.woofi-venues.v1", venues: venuesIn });
  it("accepts the shipped list", () => {
    expect(venues.map(v => v.id)).toEqual(["op-woofi", "arb-woofi", "base-woofi"]);
    expect(venues.every(v => v.pool === "0x5520385bfcf07ec87c4c53a7d8d65595dff69fa4" && v.router === "0x4c4af8dbc524681930a27b2f1af5bcc8062e6fb7")).toBe(true);
  });
  it("refuses unknown fields, kinds, schemas, duplicate or repeated addresses and bad hosts", () => {
    expect(() => parseWoofiVenues({ ...list([entry()]), extra: 1 })).toThrow("WOOFI_VENUES_INVALID");
    expect(() => parseWoofiVenues({ schema: "x", venues: [entry()] })).toThrow("WOOFI_VENUES_INVALID");
    expect(() => parseWoofiVenues(list([entry({ kind: "solidly" })]))).toThrow("WOOFI_VENUES_KIND_UNSUPPORTED");
    expect(() => parseWoofiVenues(list([entry({ rebate: "0x" + "11".repeat(20) })]))).toThrow("WOOFI_VENUES_ENTRY_INVALID");
    expect(() => parseWoofiVenues(list([entry({ router: venue.pool })]))).toThrow("WOOFI_VENUES_ENTRY_INVALID");
    expect(() => parseWoofiVenues(list([entry({ pool: "0x1234" })]))).toThrow("WOOFI_VENUES_ADDRESS_INVALID");
    expect(() => parseWoofiVenues(list([entry(), entry()]))).toThrow("WOOFI_VENUES_ENTRY_INVALID");
    expect(() => parseWoofiVenues(list([entry({ rpcs: ["https://one.example/rpc"] })]))).toThrow();
  });
});

describe("quoteWoofiVenues", () => {
  it("reads the amount on chain three ways and reports the fee", async () => {
    const calls: string[] = [];
    const [q] = await quoteWoofiVenues([venue], WETH, USDC, E18, chain(world(), calls));
    expect(q.amountOut).toBe(2_990n * 10n ** 6n);
    expect(q.id).toBe("woofi:op-woofi");
    expect(q.fees).toEqual([3000]);
    expect(calls).toEqual(["query", "tryQuery"]);
    const [back] = await quoteWoofiVenues([venue], USDC, WETH, 2_990n * 10n ** 6n, chain(world()));
    expect(back.amountOut).toBe(E18);
  });
  it("leaves the venue out when the oracle is stale, infeasible or has no price", async () => {
    for (const w of [world({ feasible: false }), world({ isFeasible: false }), world({ price: 0n })]) expect(await quoteWoofiVenues([venue], WETH, USDC, E18, chain(w))).toEqual([]);
  });
  it("leaves the venue out when the pool rejects the query, is paused, or hosts disagree", async () => {
    for (const w of [world({ queryReverts: true }), world({ paused: true }), world({ diverge: true })]) expect(await quoteWoofiVenues([venue], WETH, USDC, E18, chain(w))).toEqual([]);
  });
  it("leaves the venue out for a token it does not hold or list, and for the wrong chain", async () => {
    expect(await quoteWoofiVenues([venue], WBTC, USDC, 10n ** 8n, chain(world()))).toEqual([]);
    expect(await quoteWoofiVenues([venue], WETH, USDC, E18, chain(world({ reserveWeth: 0n })))).toEqual([]);
    expect(await quoteWoofiVenues([venue], WETH, USDC, E18, chain(world({ chainId: 8453 })))).toEqual([]);
  });
  it("leaves the venue out when the router, the oracle or the quote token is not the listed one", async () => {
    for (const w of [world({ routerPool: "0x" + "99".repeat(20) }), world({ poolOracle: "0x" + "88".repeat(20) }), world({ routerQuote: WETH })]) expect(await quoteWoofiVenues([venue], WETH, USDC, E18, chain(w))).toEqual([]);
  });
  it("refuses the three answers disagreeing by even one unit", async () => {
    expect(await quoteWoofiVenues([venue], WETH, USDC, E18, chain(world({ routerAmountDelta: 1n })))).toEqual([]);
    expect(await quoteWoofiVenues([venue], WETH, USDC, E18, chain(world({ tryDelta: 1n })))).toEqual([]);
  });
  it("refuses the ETH placeholder, equal tokens and a bad amount", async () => {
    await expect(quoteWoofiVenues([venue], "0x" + "ee".repeat(20), USDC, E18, chain(world()))).rejects.toThrow("WOOFI_ROUTE_INVALID");
    await expect(quoteWoofiVenues([venue], WETH, WETH, E18, chain(world()))).rejects.toThrow("WOOFI_ROUTE_INVALID");
    await expect(quoteWoofiVenues([venue], WETH, USDC, 0n, chain(world()))).rejects.toThrow("WOOFI_AMOUNT_INVALID");
  });
});

describe("buildWoofiSwapPlan", () => {
  it("approves exactly the amount to WooRouterV2 and swaps with a zero rebate address and a tight minimum", async () => {
    const plan = await build(chain(world()));
    expect(plan.approval).toEqual({ token: WETH, spender: venue.router, amount: E18 });
    expect(plan.swap.to).toBe(venue.router);
    expect(plan.swap.value).toBe(0n);
    expect(plan.expectedOut).toBe(2_990n * 10n ** 6n);
    expect(plan.amountOutMin).toBe(2_990n * 10n ** 6n * 9_950n / 10_000n);
    const args = ROUTER.parseTransaction({ data: plan.swap.data })!.args;
    expect([lc(args[0]), lc(args[1]), BigInt(args[2]), BigInt(args[3]), lc(args[4]), lc(args[5])]).toEqual([WETH, USDC, E18, plan.amountOutMin, RECIPIENT, "0x" + "0".repeat(40)]);
    expect(plan.deadline).toBe(NOW + 300);
  });
  it("names the failure: stale oracle, rejected query, paused pool, disagreeing hosts", async () => {
    await expect(build(chain(world({ feasible: false })))).rejects.toThrow("WOOFI_ORACLE_STALE");
    await expect(build(chain(world({ isFeasible: false })))).rejects.toThrow("WOOFI_ORACLE_STALE");
    await expect(build(chain(world({ price: 0n })))).rejects.toThrow("WOOFI_ORACLE_STALE");
    await expect(build(chain(world({ queryReverts: true })))).rejects.toThrow("WOOFI_QUERY_REJECTED");
    await expect(build(chain(world({ paused: true })))).rejects.toThrow("WOOFI_POOL_PAUSED");
    await expect(build(chain(world({ diverge: true })))).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
    await expect(build(chain(world({ routerAmountDelta: 1n })))).rejects.toThrow("WOOFI_IDENTITY_MISMATCH");
    await expect(build(chain(world({ routerPool: "0x" + "99".repeat(20) })))).rejects.toThrow("WOOFI_IDENTITY_MISMATCH");
    await expect(build(chain(world({ chainId: 1 })))).rejects.toThrow("WOOFI_CHAIN_MISMATCH");
  });
  it("refuses a bad recipient, slippage, route, amount and a chain that is not open for execution", async () => {
    const r = chain(world());
    await expect(build(r, { recipient: "0x" + "0".repeat(40) })).rejects.toThrow("WOOFI_ADDRESS_INVALID");
    await expect(build(r, { recipient: venue.router })).rejects.toThrow("WOOFI_ADDRESS_INVALID");
    await expect(build(r, { recipient: venue.pool })).rejects.toThrow("WOOFI_ADDRESS_INVALID");
    await expect(build(r, { slippageBps: 501 })).rejects.toThrow("WOOFI_SLIPPAGE_INVALID");
    await expect(build(r, { tokenIn: "0x" + "ee".repeat(20) })).rejects.toThrow("WOOFI_ROUTE_INVALID");
    await expect(build(r, { tokenOut: WETH })).rejects.toThrow("WOOFI_ROUTE_INVALID");
    await expect(build(r, { amountIn: 0n })).rejects.toThrow("WOOFI_AMOUNT_INVALID");
    await expect(build(r, { venue: { ...venue, chainId: 12345 } as WoofiVenueSpec })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
});

describe("revalidateWoofiSwapPlan", () => {
  it("passes on an unchanged market and returns the fresh amount", async () => {
    const plan = await build(chain(world()));
    expect((await revalidateWoofiSwapPlan(plan, chain(world()), NOW)).expectedOut).toBe(plan.expectedOut);
  });
  it("stops when the price falls below the signed minimum, the oracle goes stale or the pool pauses", async () => {
    const plan = await build(chain(world()));
    await expect(revalidateWoofiSwapPlan(plan, chain(world({ rate: 2_970n * 10n ** 6n })))).rejects.toThrow("WOOFI_QUOTE_BELOW_MINIMUM");
    await expect(revalidateWoofiSwapPlan(plan, chain(world({ feasible: false })))).rejects.toThrow("WOOFI_ORACLE_STALE");
    await expect(revalidateWoofiSwapPlan(plan, chain(world({ paused: true })))).rejects.toThrow("WOOFI_POOL_PAUSED");
    await expect(revalidateWoofiSwapPlan(plan, chain(world({ poolOracle: "0x" + "88".repeat(20) })))).rejects.toThrow("WOOFI_IDENTITY_MISMATCH");
  });
  it("refuses an expired plan and one dated too far ahead", async () => {
    const plan = await build(chain(world()));
    await expect(revalidateWoofiSwapPlan(plan, chain(world()), NOW + 301)).rejects.toThrow("WOOFI_DEADLINE_INVALID");
    await expect(revalidateWoofiSwapPlan(plan, chain(world()), NOW - 1)).rejects.toThrow("WOOFI_DEADLINE_INVALID");
  });
  it("refuses calldata that no longer equals the plan, above all a rebate address", async () => {
    const plan = await build(chain(world()));
    const swap = (rebate: string, to = RECIPIENT, min = plan.amountOutMin, amount = E18) => ROUTER.encodeFunctionData("swap", [WETH, USDC, amount, min, to, rebate]);
    await expect(revalidateWoofiSwapPlan({ ...plan, swap: { ...plan.swap, data: swap("0x" + "11".repeat(20)) } }, chain(world()))).rejects.toThrow("WOOFI_CALLDATA_MISMATCH");
    await expect(revalidateWoofiSwapPlan({ ...plan, swap: { ...plan.swap, data: swap("0x" + "0".repeat(40), "0x" + "22".repeat(20)) } }, chain(world()))).rejects.toThrow("WOOFI_CALLDATA_MISMATCH");
    await expect(revalidateWoofiSwapPlan({ ...plan, swap: { ...plan.swap, data: swap("0x" + "0".repeat(40), RECIPIENT, 1n) } }, chain(world()))).rejects.toThrow("WOOFI_CALLDATA_MISMATCH");
    await expect(revalidateWoofiSwapPlan({ ...plan, approval: { ...plan.approval, amount: E18 + 1n } }, chain(world()))).rejects.toThrow("WOOFI_CALLDATA_MISMATCH");
    await expect(revalidateWoofiSwapPlan({ ...plan, approval: { ...plan.approval, spender: venue.pool } }, chain(world()))).rejects.toThrow("WOOFI_CALLDATA_MISMATCH");
    await expect(revalidateWoofiSwapPlan({ ...plan, swap: { ...plan.swap, value: 1n as unknown as 0n } }, chain(world()))).rejects.toThrow("WOOFI_CALLDATA_MISMATCH");
  });
});

describe("through bestRoute, the hint, planCrosschain and buildSwapStep", () => {
  it("lists the WOOFi route, and leaves it out when no WOOFi venue is passed", async () => {
    const list = await bestRoute([], [], WETH, USDC, E18, chain(world()), 10, [], [], false, [venue]);
    expect(list.map(r => r.id)).toEqual(["woofi:op-woofi"]);
    expect(list[0].best).toBe(true);
    expect(await bestRoute([], [], WETH, USDC, E18, chain(world()), 10)).toEqual([]);
  });
  it("maps Kyber's woofi-v3 to the listed venue and still reads every amount itself", async () => {
    const fetchImpl = (async (url: string) => { expect(String(url)).toContain("includedSources=woofi-v3"); return new Response(JSON.stringify({ data: { routeSummary: { route: [[{ exchange: "woofi-v3", tokenIn: WETH, tokenOut: USDC }]] } } })); }) as unknown as typeof fetch;
    const hints = kyberRouteHints(fetchImpl);
    const q = { chainId: 10, tokenIn: WETH, tokenOut: USDC, amountIn: E18, v2Markets: [], v3Venues: [], solidlyVenues: [], woofiVenues: venues };
    expect(await hints(q)).toEqual({ v3VenueIds: [], v2: false, solidlyVenueIds: [], intermediates: [], clNamed: false, clPools: [], woofiVenueIds: ["op-woofi"] });
    const routes = await hintedRoute(hints, [], [], WETH, USDC, E18, chain(world({ rate: 2_000n * 10n ** 6n })), 10, [], [], venues);
    expect(routes[0].id).toBe("woofi:op-woofi");
    expect(routes[0].amountOut).toBe(2_000n * 10n ** 6n);
  });
  it("offers it as a candidate and builds an exact-amount approval", async () => {
    const readers = chain(world());
    const plan = await planCrosschain(request(readers));
    expect(plan.rejections).toEqual([]);
    expect(plan.candidates[0].sourceRoute!.id).toBe("woofi:op-woofi");
    const step = await buildSwapStep({ chainId: 10, tokenIn: WETH, tokenOut: USDC, amountIn: E18, recipient: RECIPIENT, slippageBps: 50, nowSeconds: NOW, readers, v2Markets: [], v3Venues: [], woofiVenues: [venue], route: plan.candidates[0].sourceRoute! });
    expect(step.plan.kind).toBe("woofi");
    expect(step.approval!.spender).toBe(venue.router);
    expect(step.approval!.amount).toBe(E18);
    expect(step.calls).toHaveLength(1);
    expect(step.calls[0].to).toBe(venue.router);
  });
  it("fails closed through the planner on a stale oracle", async () => {
    const plan = await planCrosschain(request(chain(world({ feasible: false }))));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections.map(r => r.code)).toEqual(["CROSSCHAIN_NO_ROUTE"]);
  });
});
