import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { V2_DEADLINE_SECONDS, type V2Readers } from "./v2-route";
import { bestRoute } from "./v3-route";
import { buildSourceSwapStep, buildSwapStep, planCrosschain, type PlanCrosschainInput } from "./crosschain";
import { hintedRoute, kyberRouteHints } from "./route-hints";
import { buildDodoSwapPlan, parseDodoVenues, quoteDodoVenues, revalidateDodoSwapPlan, type DodoSwapPlan } from "./dodo-route";
import venuesExample from "./dodo-venues.example.json";

const venues = parseDodoVenues(venuesExample);
const venue = venues.find(v => v.id === "base-dodo")!;
const [DVM, DPP] = venue.factories;
const WETH = "0x4200000000000000000000000000000000000006", USDC = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913", DAI = "0x50c5725949a6f0c72e6c4a641f24049a917db0cb";
const X = "0x" + "cd".repeat(20);
const SENDER = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const lc = (s: string) => s.toLowerCase();
const pad = (v: bigint | string | boolean) => (typeof v === "string" ? v.slice(2).toLowerCase() : (typeof v === "boolean" ? (v ? 1n : 0n) : v).toString(16)).padStart(64, "0");

const PROXY = new Interface(["function _DODO_APPROVE_PROXY_() view returns (address)", "function dodoSwapV2TokenToToken(address fromToken, address toToken, uint256 fromTokenAmount, uint256 minReturnAmount, address[] dodoPairs, uint256 directions, bool isIncentive, uint256 deadLine) returns (uint256 returnAmount)"]);
const APPROVE_PROXY = new Interface(["function _DODO_APPROVE_() view returns (address)", "function isAllowedProxy(address) view returns (bool)"]);
const APPROVE = new Interface(["function _DODO_PROXY_() view returns (address)"]);
const FACTORY = new Interface(["function getDODOPool(address,address) view returns (address[])", "function getDODOPoolBidirection(address,address) view returns (address[],address[])"]);
const POOL = new Interface(["function _BASE_TOKEN_() view returns (address)", "function _QUOTE_TOKEN_() view returns (address)", "function _LP_FEE_RATE_() view returns (uint256)", "function querySellBase(address,uint256) view returns (uint256,uint256)", "function querySellQuote(address,uint256) view returns (uint256,uint256)"]);

type SimPool = { base: string; quote: string; /** quote received per base paid, as [num, den] */ rate: [bigint, bigint]; factory: string; registered?: boolean };
type Sim = { pools: SimPool[]; chainId: number; allowed: boolean; proxyApproveProxy: string; approveOfApproveProxy: string; diverge: boolean; quoteDelta: bigint; traders: string[]; tokenLie: boolean };
const poolAddr = (i: number) => "0x" + (0x2000 + i).toString(16).padStart(40, "0");

function sim(pools: SimPool[], over: Partial<Sim> = {}) {
  const s: Sim = { pools, chainId: venue.chainId, allowed: true, proxyApproveProxy: venue.approveProxy, approveOfApproveProxy: venue.approve, diverge: false, quoteDelta: 0n, traders: [], tokenLie: false, ...over };
  const listed = (factory: string, base: string, quote: string) => s.pools.flatMap((p, i) => (p.registered !== false && lc(p.factory) === lc(factory) && lc(p.base) === lc(base) && lc(p.quote) === lc(quote) ? [poolAddr(i)] : []));
  const readers: V2Readers = {
    chainId: async () => s.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to);
      if (s.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (t === lc(venue.proxy) && data === PROXY.encodeFunctionData("_DODO_APPROVE_PROXY_")) return "0x" + pad(s.proxyApproveProxy);
      if (t === lc(venue.approveProxy)) {
        if (data === APPROVE_PROXY.encodeFunctionData("_DODO_APPROVE_")) return "0x" + pad(s.approveOfApproveProxy);
        if (data.startsWith(APPROVE_PROXY.getFunction("isAllowedProxy")!.selector)) return "0x" + pad(s.allowed);
      }
      if (t === lc(venue.approve) && data === APPROVE.encodeFunctionData("_DODO_PROXY_")) return "0x" + pad(venue.approveProxy);
      if (venue.factories.some(f => lc(f) === t)) {
        if (data.startsWith(FACTORY.getFunction("getDODOPool")!.selector)) { const [b, q] = FACTORY.decodeFunctionData("getDODOPool", data); return FACTORY.encodeFunctionResult("getDODOPool", [listed(to, b, q)]).toLowerCase(); }
        const [a, b] = FACTORY.decodeFunctionData("getDODOPoolBidirection", data);
        return FACTORY.encodeFunctionResult("getDODOPoolBidirection", [listed(to, a, b), listed(to, b, a)]).toLowerCase();
      }
      const pi = s.pools.findIndex((_, i) => lc(poolAddr(i)) === t);
      if (pi >= 0) {
        const p = s.pools[pi];
        if (data === POOL.encodeFunctionData("_BASE_TOKEN_")) return "0x" + pad(s.tokenLie ? p.quote : p.base);
        if (data === POOL.encodeFunctionData("_QUOTE_TOKEN_")) return "0x" + pad(s.tokenLie ? p.base : p.quote);
        if (data === POOL.encodeFunctionData("_LP_FEE_RATE_")) return "0x" + pad(3_000_000_000_000_000n);
        if (data.startsWith(POOL.getFunction("querySellBase")!.selector)) {
          const [trader, amount] = POOL.decodeFunctionData("querySellBase", data); s.traders.push(lc(trader));
          return POOL.encodeFunctionResult("querySellBase", [BigInt(amount) * p.rate[0] / p.rate[1] - s.quoteDelta, 0n]).toLowerCase();
        }
        if (data.startsWith(POOL.getFunction("querySellQuote")!.selector)) {
          const [trader, amount] = POOL.decodeFunctionData("querySellQuote", data); s.traders.push(lc(trader));
          return POOL.encodeFunctionResult("querySellQuote", [BigInt(amount) * p.rate[1] / p.rate[0] - s.quoteDelta, 0n]).toLowerCase();
        }
      }
      throw new Error("V01_PRICE_RPC_FAILED " + to);
    },
  };
  return { s, readers };
}

// WETH/USDC 1:2000 in DVM, WETH/USDC 1:2100 in DPP (wins), USDC/DAI 1:1, WETH/X 1:10, X/USDC 1:1
const base = (): SimPool[] => [
  { base: WETH, quote: USDC, rate: [2000n, 1n], factory: DVM },
  { base: WETH, quote: USDC, rate: [2100n, 1n], factory: DPP },
  { base: USDC, quote: DAI, rate: [1n, 1n], factory: DVM },
  { base: WETH, quote: X, rate: [10n, 1n], factory: DVM },
  { base: X, quote: USDC, rate: [1n, 1n], factory: DVM },
];
const E18 = 10n ** 18n;
const search = (trader = SENDER, pools?: readonly string[]) => ({ venues, trader, ...(pools ? { pools } : {}) });

describe("parseDodoVenues", () => {
  it("accepts the example list with Base and Arbitrum", () => {
    expect(venues.map(v => v.id)).toEqual(["base-dodo", "arb-dodo"]);
    expect(venues.every(v => v.rpcs.length >= 2 && v.factories.length >= 3)).toBe(true);
  });
  const withVenue = (patch: (v: Record<string, any>) => void) => { const copy = JSON.parse(JSON.stringify(venuesExample)); patch(copy.venues[0]); return copy; };
  it("refuses unknown fields, kinds, schemas and bad shapes", () => {
    expect(() => parseDodoVenues(withVenue(x => { x.extra = 1; }))).toThrow("DODO_VENUES_ENTRY_INVALID");
    expect(() => parseDodoVenues(withVenue(x => { delete x.proxy; }))).toThrow("DODO_VENUES_ENTRY_INVALID");
    expect(() => parseDodoVenues(withVenue(x => { x.kind = "solidly"; }))).toThrow("DODO_VENUES_KIND_UNSUPPORTED");
    expect(() => parseDodoVenues({ ...venuesExample, schema: "realdex.solidly-venues.v1" })).toThrow("DODO_VENUES_INVALID");
    expect(() => parseDodoVenues({ ...venuesExample, venues: [] })).toThrow("DODO_VENUES_INVALID");
    expect(() => parseDodoVenues(null)).toThrow("DODO_VENUES_INVALID");
    expect(() => parseDodoVenues(withVenue(x => { x.proxy = "0x1234"; }))).toThrow("DODO_VENUES_ADDRESS_INVALID");
    expect(() => parseDodoVenues(withVenue(x => { x.factories = []; }))).toThrow("DODO_VENUES_ENTRY_INVALID");
    expect(() => parseDodoVenues(withVenue(x => { x.factories = [x.proxy]; }))).toThrow("DODO_VENUES_ENTRY_INVALID");
    expect(() => parseDodoVenues(withVenue(x => { x.id = "Bad Id"; }))).toThrow("DODO_VENUES_ENTRY_INVALID");
  });
  it("refuses duplicate ids and a single RPC host", () => {
    const copy = JSON.parse(JSON.stringify(venuesExample)); copy.venues[1].id = copy.venues[0].id;
    expect(() => parseDodoVenues(copy)).toThrow("DODO_VENUES_ENTRY_INVALID");
    expect(() => parseDodoVenues(withVenue(x => { x.rpcs = [x.rpcs[0]]; }))).toThrow();
  });
});

describe("quoteDodoVenues", () => {
  it("lists every registered direct pool of the pair, best first when sorted, priced by the pool's own query for the trader", async () => {
    const { s, readers } = sim(base());
    const q = await quoteDodoVenues(search(), WETH, USDC, E18, [], readers);
    expect(q.map(r => r.amountOut).sort((a, b) => (a > b ? -1 : 1))).toEqual([2100n * E18, 2000n * E18]);
    expect(q.every(r => r.hops === 1 && r.venueId === "base-dodo" && r.fees[0] === 3000)).toBe(true);
    expect(q.find(r => r.amountOut === 2100n * E18)!.legs[0]).toMatchObject({ pool: poolAddr(1), from: WETH, to: USDC, sellBase: true });
    expect(new Set(s.traders)).toEqual(new Set([SENDER]));
  });
  it("prices the reverse direction with querySellQuote and marks sellBase false", async () => {
    const { readers } = sim(base());
    const q = await quoteDodoVenues(search(), USDC, WETH, 2100n, [], readers);
    const best = q.sort((a, b) => (a.amountOut > b.amountOut ? -1 : 1))[0];
    expect(best.amountOut).toBe(1n);
    expect(best.legs[0].sellBase).toBe(false);
  });
  it("finds a two-hop route through a middle token", async () => {
    const { readers } = sim(base());
    const q = await quoteDodoVenues(search(), WETH, USDC, E18, [X], readers);
    const hop = q.find(r => r.hops === 2)!;
    expect(hop.path).toEqual([WETH, X, USDC]);
    expect(hop.amountOut).toBe(10n * E18);
    expect(hop.pools).toEqual([poolAddr(3), poolAddr(4)]);
  });
  it("never lists a pool that no listed factory registers, even when its tokens match and a hint names it", async () => {
    const pools = base(); pools[1].registered = false; // the better DPP pool exists but is not in the registry
    const { readers } = sim(pools);
    const open = await quoteDodoVenues(search(), WETH, USDC, E18, [], readers);
    expect(open.map(r => r.amountOut)).toEqual([2000n * E18]);
    const hinted = await quoteDodoVenues(search(SENDER, [poolAddr(1)]), WETH, USDC, E18, [], readers);
    expect(hinted).toEqual([]);
  });
  it("rejects a pool registered under another pair (its tokens do not match the hop)", async () => {
    const { readers } = sim(base());
    expect(await quoteDodoVenues(search(SENDER, [poolAddr(2)]), WETH, USDC, E18, [], readers)).toEqual([]);
  });
  it("accepts a hinted pool that is registered, and only that pool", async () => {
    const { readers } = sim(base());
    const q = await quoteDodoVenues(search(SENDER, [poolAddr(0)]), WETH, USDC, E18, [], readers);
    expect(q.map(r => r.pools)).toEqual([[poolAddr(0)]]);
  });
  it("yields nothing when the hosts disagree, or a pool reports other tokens than the registry was asked for", async () => {
    expect(await quoteDodoVenues(search(), WETH, USDC, E18, [], sim(base(), { diverge: true }).readers)).toEqual([]);
    expect(await quoteDodoVenues(search(), WETH, USDC, E18, [], sim(base(), { tokenLie: true }).readers)).toEqual([]);
  });
  it("yields nothing on a chain mismatch and refuses bad input", async () => {
    expect(await quoteDodoVenues(search(), WETH, USDC, E18, [], sim(base(), { chainId: 1 }).readers)).toEqual([]);
    await expect(quoteDodoVenues(search(), WETH, USDC, 0n, [], sim(base()).readers)).rejects.toThrow("DODO_AMOUNT_INVALID");
    await expect(quoteDodoVenues(search(), WETH, WETH, 1n, [], sim(base()).readers)).rejects.toThrow("DODO_ROUTE_INVALID");
  });
});

const build = (readers: V2Readers, over: Partial<Parameters<typeof buildDodoSwapPlan>[0]> = {}) =>
  buildDodoSwapPlan({ venue, legs: [{ pool: poolAddr(1), from: WETH, to: USDC }], amountIn: E18, slippageBps: 50, recipient: SENDER, sender: SENDER, nowSeconds: NOW, readers, ...over });

describe("buildDodoSwapPlan", () => {
  it("builds one proxy call with a tight minimum, an exact approval to DODOApprove and no broker fee or incentive", async () => {
    const { readers } = sim(base());
    const plan = await build(readers);
    expect(plan.expectedOut).toBe(2100n * E18);
    expect(plan.amountOutMin).toBe(2100n * E18 * 9950n / 10000n);
    expect(plan.deadline).toBe(NOW + V2_DEADLINE_SECONDS);
    expect(plan.approval).toEqual({ token: WETH, spender: lc(venue.approve), amount: E18 });
    expect(plan.swap).toMatchObject({ to: lc(venue.proxy), value: 0n });
    const [from, to, amount, min, pairs, directions, incentive, deadline] = PROXY.parseTransaction({ data: plan.swap.data })!.args;
    expect([lc(from), lc(to), BigInt(amount), BigInt(min), pairs.map(lc), BigInt(directions), incentive, Number(deadline)]).toEqual([WETH, USDC, E18, plan.amountOutMin, [poolAddr(1)], 0n, false, plan.deadline]);
  });
  it("sets the direction bit when it sells the quote token, and builds two hops in pool order", async () => {
    const { readers } = sim(base());
    const reverse = await build(readers, { legs: [{ pool: poolAddr(1), from: USDC, to: WETH }], amountIn: 4200n });
    expect(BigInt(PROXY.parseTransaction({ data: reverse.swap.data })!.args[5])).toBe(1n);
    const hop = await build(readers, { legs: [{ pool: poolAddr(3), from: WETH, to: X }, { pool: poolAddr(4), from: X, to: USDC }] });
    expect(hop.expectedOut).toBe(10n * E18);
    const args = PROXY.parseTransaction({ data: hop.swap.data })!.args;
    expect(args[4].map(lc)).toEqual([poolAddr(3), poolAddr(4)]);
    expect(BigInt(args[5])).toBe(0n);
  });
  it("refuses a pool that no factory registers (fail closed)", async () => {
    const pools = base(); pools[1].registered = false;
    await expect(build(sim(pools).readers)).rejects.toThrow("DODO_POOL_NOT_REGISTERED");
  });
  it("refuses when the hosts disagree", async () => {
    await expect(build(sim(base(), { diverge: true }).readers)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
  it("refuses a recipient other than the sender, the proxy's own address and a wrong route", async () => {
    const { readers } = sim(base());
    await expect(build(readers, { recipient: "0x" + "cd".repeat(20) })).rejects.toThrow("DODO_RECIPIENT_MUST_BE_SENDER");
    await expect(build(readers, { recipient: venue.proxy, sender: venue.proxy })).rejects.toThrow("DODO_ADDRESS_INVALID");
    await expect(build(readers, { legs: [{ pool: poolAddr(1), from: WETH, to: DAI }] })).rejects.toThrow("DODO_POOL_NOT_FOUND");
    await expect(build(readers, { legs: [{ pool: poolAddr(0), from: WETH, to: USDC }, { pool: poolAddr(1), from: USDC, to: WETH }] })).rejects.toThrow("DODO_ROUTE_INVALID");
    await expect(build(readers, { legs: [] })).rejects.toThrow("DODO_ROUTE_INVALID");
  });
  it("refuses broken proxy linkage (not allowed, or approve proxy mismatch)", async () => {
    await expect(build(sim(base(), { allowed: false }).readers)).rejects.toThrow("DODO_IDENTITY_MISMATCH");
    await expect(build(sim(base(), { proxyApproveProxy: X }).readers)).rejects.toThrow("DODO_IDENTITY_MISMATCH");
    await expect(build(sim(base(), { approveOfApproveProxy: X }).readers)).rejects.toThrow("DODO_IDENTITY_MISMATCH");
  });
  it("refuses bad amounts, slippage, time and chains that are not enabled", async () => {
    const { readers } = sim(base());
    await expect(build(readers, { amountIn: 0n })).rejects.toThrow("DODO_AMOUNT_INVALID");
    await expect(build(readers, { slippageBps: 501 })).rejects.toThrow("DODO_SLIPPAGE_INVALID");
    await expect(build(readers, { nowSeconds: 0 })).rejects.toThrow("DODO_DEADLINE_INVALID");
    await expect(build(readers, { venue: { ...venue, chainId: 999_999 } })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
});

describe("revalidateDodoSwapPlan", () => {
  const planned = async () => { const { readers } = sim(base()); return build(readers); };
  it("passes when nothing changed and reports the fresh output", async () => {
    const plan = await planned();
    expect((await revalidateDodoSwapPlan(plan, sim(base()).readers, NOW)).expectedOut).toBe(plan.expectedOut);
  });
  it("aborts when the pool is no longer registered, the tokens changed or the proxy is no longer allowed", async () => {
    const plan = await planned();
    const gone = base(); gone[1].registered = false;
    await expect(revalidateDodoSwapPlan(plan, sim(gone).readers)).rejects.toThrow("DODO_POOL_NOT_REGISTERED");
    await expect(revalidateDodoSwapPlan(plan, sim(base(), { tokenLie: true }).readers)).rejects.toThrow("DODO_POOL_NOT_REGISTERED"); // the pool's sides flipped: the registry knows no such pair
    await expect(revalidateDodoSwapPlan(plan, sim(base(), { allowed: false }).readers)).rejects.toThrow("DODO_IDENTITY_MISMATCH");
  });
  it("aborts below the signed minimum, on host disagreement, on an expired deadline and on a tampered plan", async () => {
    const plan = await planned();
    await expect(revalidateDodoSwapPlan(plan, sim(base(), { quoteDelta: 20n * E18 }).readers)).rejects.toThrow("DODO_QUOTE_BELOW_MINIMUM");
    await expect(revalidateDodoSwapPlan(plan, sim(base(), { diverge: true }).readers)).rejects.toThrow();
    await expect(revalidateDodoSwapPlan(plan, sim(base()).readers, plan.deadline + 1)).rejects.toThrow("DODO_DEADLINE_INVALID");
    await expect(revalidateDodoSwapPlan(plan, sim(base()).readers, NOW - 1)).rejects.toThrow("DODO_DEADLINE_INVALID");
    const bad = (patch: (p: DodoSwapPlan) => DodoSwapPlan) => revalidateDodoSwapPlan(patch(structuredClone(plan)), sim(base()).readers);
    await expect(bad(p => ({ ...p, amountOutMin: p.amountOutMin - 1n }))).rejects.toThrow("DODO_CALLDATA_MISMATCH");
    await expect(bad(p => ({ ...p, approval: { ...p.approval, amount: p.approval.amount + 1n } }))).rejects.toThrow("DODO_CALLDATA_MISMATCH");
    await expect(bad(p => ({ ...p, approval: { ...p.approval, spender: venue.approveProxy } }))).rejects.toThrow("DODO_CALLDATA_MISMATCH");
    await expect(bad(p => ({ ...p, swap: { ...p.swap, to: X } }))).rejects.toThrow("DODO_CALLDATA_MISMATCH");
    await expect(bad(p => ({ ...p, route: { ...p.route, recipient: X } }))).rejects.toThrow("DODO_CALLDATA_MISMATCH");
    await expect(bad(p => ({ ...p, chainId: 999_999 }))).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
});

describe("bestRoute and hintedRoute with DODO", () => {
  it("adds DODO routes only when asked, ranked by amount with the other venues", async () => {
    const { readers } = sim(base());
    expect((await bestRoute([], [], WETH, USDC, E18, readers, venue.chainId)).length).toBe(0);
    const routes = await bestRoute([], [], WETH, USDC, E18, readers, venue.chainId, [], [], false, [], search());
    expect(routes[0]).toMatchObject({ kind: "dodo", best: true, amountOut: 2100n * E18 });
    expect(routes[0].kind === "dodo" && routes[0].planner.legs[0].pool).toBe(poolAddr(1));
    expect(routes.map(r => r.kind)).toEqual(["dodo", "dodo"]);
  });
  const kyber = (route: unknown[][]) => (async () => ({ ok: true, text: async () => JSON.stringify({ data: { routeSummary: { route } } }) })) as unknown as typeof fetch;
  it("narrows to the pool Kyber names, still checked against the registry", async () => {
    const { readers } = sim(base());
    const named = kyber([[{ exchange: "dodo-dpp", pool: poolAddr(0), tokenIn: WETH, tokenOut: USDC }]]);
    const routes = await hintedRoute(kyberRouteHints(named), [], [], WETH, USDC, E18, readers, venue.chainId, [], [], [], {}, search());
    expect(routes.map(r => r.kind === "dodo" ? r.planner.legs[0].pool : "")).toEqual([poolAddr(0)]);
    const pools = base(); pools[0].registered = false;
    const unregistered = await hintedRoute(kyberRouteHints(named), [], [], WETH, USDC, E18, sim(pools).readers, venue.chainId, [], [], [], {}, search());
    expect(unregistered.map(r => r.kind === "dodo" ? r.planner.legs[0].pool : "")).toEqual([poolAddr(1)]); // falls back to the full search, never to the unregistered pool
  });
  it("gives no hint for a DODO swap without a usable pool address", async () => {
    const hints = kyberRouteHints(kyber([[{ exchange: "dodo-dvm", pool: "nope", tokenIn: WETH, tokenOut: USDC }]]));
    expect(await hints({ chainId: venue.chainId, tokenIn: WETH, tokenOut: USDC, amountIn: E18, v2Markets: [], v3Venues: [], solidlyVenues: [], dodoVenues: venues })).toBeNull();
  });
  it("asks Kyber for the three DODO sources only when DODO venues are on the list", async () => {
    let url = "";
    const spy = (async (u: string) => { url = u; return { ok: false }; }) as unknown as typeof fetch;
    await kyberRouteHints(spy)({ chainId: venue.chainId, tokenIn: WETH, tokenOut: USDC, amountIn: E18, v2Markets: [], v3Venues: [], solidlyVenues: [], dodoVenues: venues });
    expect(url).toContain("includedSources=dodo-dpp,dodo-dsp,dodo-dvm");
    url = "";
    await kyberRouteHints(spy)({ chainId: venue.chainId, tokenIn: WETH, tokenOut: USDC, amountIn: E18, v2Markets: [], v3Venues: [], solidlyVenues: [] });
    expect(url).toBe("");
  });
});

describe("DODO through the cross-chain planner and step builder", () => {
  const request = (readers: V2Readers, over: Partial<PlanCrosschainInput> = {}): PlanCrosschainInput => ({
    from: { chainId: 8453, token: WETH, amount: E18 }, to: { chainId: 8453, token: USDC }, recipient: SENDER, account: SENDER,
    v2Markets: [], v3Venues: [], dodoVenues: [venue], readers, readGasPrice: async () => { throw new Error("no gas"); }, nowSeconds: NOW, ...over,
  });
  it("offers DODO when the output goes to the signing account, and not when it goes to someone else", async () => {
    const own = await planCrosschain(request(sim(base()).readers));
    expect(own.rejections).toEqual([]);
    expect(own.candidates[0].sourceRoute).toMatchObject({ kind: "dodo", amountOut: 2100n * E18 });
    expect(own.candidates[0].expectedOut).toBe(2100n * E18);
    const other = await planCrosschain(request(sim(base()).readers, { recipient: X }));
    expect(other.candidates).toEqual([]);
    expect(other.rejections.map(r => r.code)).toEqual(["CROSSCHAIN_NO_ROUTE"]);
    expect((await planCrosschain(request(sim(base()).readers, { dodoVenues: undefined }))).candidates).toEqual([]);
  });
  it("fails closed when the hosts disagree", async () => {
    const plan = await planCrosschain(request(sim(base(), { diverge: true }).readers));
    expect(plan.candidates).toEqual([]);
  });
  it("builds the step: one exact approval to DODOApprove, one proxy call, output to the sender", async () => {
    const { readers } = sim(base());
    const plan = await planCrosschain(request(readers));
    const step = await buildSwapStep({ chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: E18, recipient: SENDER, sender: SENDER, slippageBps: 50, nowSeconds: NOW, readers, v2Markets: [], v3Venues: [], dodoVenues: [venue], route: plan.candidates[0].sourceRoute! });
    expect(step.plan.kind).toBe("dodo");
    expect(step.approval).toMatchObject({ token: WETH, spender: lc(venue.approve), amount: E18 });
    expect(step.calls).toHaveLength(1);
    expect(lc(step.calls[0].to)).toBe(lc(venue.proxy));
    expect(step.minOut).toBe(2100n * E18 * 9950n / 10000n);
    expect(step.expectedOut).toBe(2100n * E18);
  });
  it("finds no DODO route for a swap whose sender is unknown or is not the recipient", async () => {
    const { readers } = sim(base());
    const args = { chainId: 8453, tokenIn: WETH, tokenOut: USDC, amountIn: E18, slippageBps: 50, nowSeconds: NOW, readers, v2Markets: [], v3Venues: [], dodoVenues: [venue] };
    await expect(buildSwapStep({ ...args, recipient: SENDER })).rejects.toThrow("CROSSCHAIN_NO_ROUTE");
    await expect(buildSwapStep({ ...args, recipient: X, sender: SENDER })).rejects.toThrow("CROSSCHAIN_NO_ROUTE");
  });
  it("uses the source step's account as sender and fails closed on a disagreeing host", async () => {
    const { readers } = sim(base());
    const step = await buildSourceSwapStep({ chainId: 8453, tokenIn: WETH, amountIn: E18, account: SENDER, nowSeconds: NOW, readers, v2Markets: [], v3Venues: [], dodoVenues: [venue], bridgeToken: USDC });
    expect(step.plan.kind).toBe("dodo");
    await expect(buildSourceSwapStep({ chainId: 8453, tokenIn: WETH, amountIn: E18, account: SENDER, nowSeconds: NOW, readers: sim(base(), { diverge: true }).readers, v2Markets: [], v3Venues: [], dodoVenues: [venue], bridgeToken: USDC })).rejects.toThrow("CROSSCHAIN_NO_ROUTE");
  });
});
