import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import example from "./market-list.example.json";
import { parseMarketList, type V2MarketSpec } from "./uniswap-v2-market";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, bestV2Quote, bestV2Route, buildV2RoutePlan, buildV2SwapPlan, liveV2Readers, revalidateV2RoutePlan, revalidateV2SwapPlan, v2AmountOut, type V2Readers, type V2Reserves } from "./v2-route";

const markets = parseMarketList(example);
const byId = (id: string) => { const m = markets.find(x => x.id === id); if (!m) throw new Error("example entry missing: " + id); return m; };
const univ2 = byId("base-univ2-weth-usdc"), sushi = byId("base-sushiv2-weth-usdc"), sepolia = byId("base-sepolia-univ2-weth-usdc");
// The two Base WETH/USDC venues these quote tests were written against, pinned explicitly
// so the example list can grow without changing what the tests mean.
const baseWethUsdc = [univ2, sushi];
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");
const RECIPIENT = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const WETH = sepolia.base.address, USDC = sepolia.quote.address;

// A tiny fake chain for the Base Sepolia pair: USDC is token0, WETH is token1.
type State = { routerFactory: string; getPair: string; token0: string; token1: string; r0: bigint; r1: bigint; calls: number };
function chain(market: V2MarketSpec, over: Partial<State> = {}) {
  const s: State = { routerFactory: market.factory, getPair: market.pair, token0: USDC, token1: WETH, r0: 300_000_000n, r1: 20n * 10n ** 18n, calls: 0, ...over };
  const readers: V2Readers = {
    chainId: async () => market.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      s.calls++;
      const t = to.toLowerCase();
      if (t === market.router!.toLowerCase() && data === "0xc45a0155") return "0x" + pad(s.routerFactory);
      if (t === market.factory.toLowerCase() && data.startsWith("0xe6a43905")) return "0x" + pad(s.getPair);
      if (t === market.pair.toLowerCase() && data === "0x0dfe1681") return "0x" + pad(s.token0);
      if (t === market.pair.toLowerCase() && data === "0xd21220a7") return "0x" + pad(s.token1);
      if (t === market.pair.toLowerCase() && data === "0x0902f1ac") return "0x" + pad(s.r0) + pad(s.r1) + pad(0n);
      throw new Error("unexpected call " + to + data);
    },
  };
  return { s, readers };
}
const plan = (readers: V2Readers, over: Record<string, unknown> = {}) => buildV2SwapPlan({ market: sepolia, tokenIn: WETH, amountIn: 10n ** 15n, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers, ...over } as Parameters<typeof buildV2SwapPlan>[0]);

describe("v2AmountOut", () => {
  it("matches known Uniswap V2 vectors", () => {
    // 1000 in against 10000/5000 at 0.3%: floor(997000 * 5000 / (10000 * 1000 + 997000)) = 453.
    expect(v2AmountOut(1000n, 10_000n, 5_000n, 30)).toBe(453n);
    // Router02 example shape: 1 ETH into a 100 ETH / 200,000 USDC pool.
    const rIn = 100n * 10n ** 18n, rOut = 200_000n * 10n ** 6n, a = 10n ** 18n;
    expect(v2AmountOut(a, rIn, rOut, 30)).toBe((a * 997n * rOut) / (rIn * 1000n + a * 997n));
    // 1% fee, and zero fee against the constant-product curve.
    expect(v2AmountOut(1000n, 10_000n, 5_000n, 100)).toBe(450n);
    expect(v2AmountOut(1000n, 10_000n, 5_000n, 0)).toBe((1000n * 5_000n) / (10_000n + 1000n));
  });
  it("refuses empty input, empty pools and bad fees", () => {
    expect(() => v2AmountOut(0n, 1n, 1n, 30)).toThrow("V2_AMOUNT_INVALID");
    expect(() => v2AmountOut(1n, 0n, 1n, 30)).toThrow("V2_INSUFFICIENT_LIQUIDITY");
    expect(() => v2AmountOut(1n, 1n, 0n, 30)).toThrow("V2_INSUFFICIENT_LIQUIDITY");
    expect(() => v2AmountOut(1n, 1n, 1n, 10_000)).toThrow("V2_FEE_INVALID");
    expect(() => v2AmountOut(1n, 1n, 1n, 0.5)).toThrow("V2_FEE_INVALID");
  });
});

describe("bestV2Quote", () => {
  const reserves: Record<string, { reserveBase: bigint; reserveQuote: bigint }> = {
    [univ2.id]: { reserveBase: 100n * 10n ** 18n, reserveQuote: 300_000n * 10n ** 6n },
    [sushi.id]: { reserveBase: 50n * 10n ** 18n, reserveQuote: 160_000n * 10n ** 6n },
  };
  const read = async (m: V2MarketSpec) => reserves[m.id] ?? { reserveBase: 10n ** 18n, reserveQuote: 3_000n * 10n ** 6n };

  it("returns every matching venue best-first with impact and a best flag", async () => {
    const out = await bestV2Quote(baseWethUsdc, univ2.base.address, univ2.quote.address, 10n ** 18n, read, 8453);
    expect(out.map(q => q.marketId)).toEqual([sushi.id, univ2.id]);
    expect(out.map(q => q.best)).toEqual([true, false]);
    expect(out[0].amountOut).toBe(v2AmountOut(10n ** 18n, 50n * 10n ** 18n, 160_000n * 10n ** 6n, 30));
    expect(out[0].priceImpactBps).toBe(196); // 1 / 51 of the pool
    expect(out[1].priceImpactBps).toBe(99);
    expect(out[0].amountOut).toBeGreaterThan(out[1].amountOut);
  });

  it("handles the reverse direction through the same reserves", async () => {
    const out = await bestV2Quote(baseWethUsdc, univ2.quote.address, univ2.base.address, 3_000n * 10n ** 6n, read, 8453);
    expect(out[0].tokenIn).toBe(univ2.quote.address);
    const outs = [sushi.id, univ2.id].map(id => v2AmountOut(3_000n * 10n ** 6n, reserves[id].reserveQuote, reserves[id].reserveBase, 30));
    expect(out.map(q => q.amountOut)).toEqual(outs.sort((x, y) => (x > y ? -1 : 1)));
  });

  it("never compares venues on different chains", async () => {
    const other: V2MarketSpec = { ...univ2, id: "other-chain-weth-usdc", chainId: 1 };
    const rich = async (m: V2MarketSpec) => (m.chainId === 1 ? { reserveBase: 10_000n * 10n ** 18n, reserveQuote: 40_000_000n * 10n ** 6n } : read(m));
    const all = await bestV2Quote([...baseWethUsdc, other], univ2.base.address, univ2.quote.address, 10n ** 18n, rich);
    expect(all.map(q => q.chainId)).toEqual([1, 8453, 8453]);
    expect(all.filter(q => q.best).map(q => q.chainId)).toEqual([1, 8453]);
    expect(all.find(q => q.chainId === 8453 && q.best)!.marketId).toBe(sushi.id);
    const only = await bestV2Quote([...baseWethUsdc, other], univ2.base.address, univ2.quote.address, 10n ** 18n, rich, 8453);
    expect(only.every(q => q.chainId === 8453)).toBe(true);
  });

  it("leaves out empty pools and unrelated pairs, and refuses a zero amount", async () => {
    const empty = await bestV2Quote(baseWethUsdc, univ2.base.address, univ2.quote.address, 10n ** 18n, async m => (m.id === univ2.id ? { reserveBase: 0n, reserveQuote: 0n } : read(m)), 8453);
    expect(empty.map(q => q.marketId)).toEqual([sushi.id]);
    expect(await bestV2Quote(baseWethUsdc, univ2.base.address, "0x" + "5".repeat(40), 1n, read)).toEqual([]);
    await expect(bestV2Quote(baseWethUsdc, univ2.base.address, univ2.quote.address, 0n, read)).rejects.toThrow("V2_AMOUNT_INVALID");
  });
});

describe("buildV2SwapPlan", () => {
  it("refuses chains outside the fixed list without touching the network", async () => {
    const ethereum = { ...univ2, id: "t-eth", chainId: 250 };
    const { readers, s } = chain(ethereum);
    await expect(buildV2SwapPlan({ market: ethereum, tokenIn: univ2.base.address, amountIn: 1n, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
    expect(s.calls).toBe(0);
    expect(V2_EXECUTION_CHAIN_IDS).toEqual([84532, 8453, 42161, 1, 137, 56, 43114, 10, 130, 480, 42220, 7777777, 324, 143, 59144, 57073, 100]);
    expect(Object.isFrozen(V2_EXECUTION_CHAIN_IDS)).toBe(true);
    expect(() => (V2_EXECUTION_CHAIN_IDS as number[]).push(250)).toThrow();
  });

  it("builds a plan from agreed reserves with exact approval and a round-tripped calldata", async () => {
    const { readers, s } = chain(sepolia);
    const p = await plan(readers);
    const expected = v2AmountOut(10n ** 15n, s.r1, s.r0, 30);
    expect(p.chainId).toBe(84532);
    expect(p.expectedOut).toBe(expected);
    expect(p.amountOutMin).toBe((expected * 9950n) / 10_000n);
    expect(p.approval).toEqual({ token: WETH.toLowerCase(), spender: sepolia.router!.toLowerCase(), amount: 10n ** 15n });
    expect(p.swap).toMatchObject({ to: sepolia.router!.toLowerCase(), value: 0n });
    expect(p.quoteFingerprint).toMatch(/^0x[0-9a-f]{64}$/);
    const iface = new Interface(["function swapExactTokensForTokens(uint256,uint256,address[],address,uint256)"]);
    const d = iface.decodeFunctionData("swapExactTokensForTokens", p.swap.data);
    expect([d[0], d[1], d[2].map((a: string) => a.toLowerCase()), d[3].toLowerCase(), d[4]]).toEqual([10n ** 15n, p.amountOutMin, [WETH.toLowerCase(), USDC.toLowerCase()], RECIPIENT, BigInt(NOW + 300)]);
  });

  it("swaps the other way when the quote token goes in", async () => {
    const { readers, s } = chain(sepolia);
    const p = await plan(readers, { tokenIn: USDC, amountIn: 1_000_000n });
    expect(p.expectedOut).toBe(v2AmountOut(1_000_000n, s.r0, s.r1, 30));
    expect(p.approval.token).toBe(USDC.toLowerCase());
  });

  it("bounds slippage to 0..500 bps", async () => {
    const { readers } = chain(sepolia);
    for (const bad of [-1, 501, 0.5, Number.NaN]) await expect(plan(readers, { slippageBps: bad })).rejects.toThrow("V2_SLIPPAGE_INVALID");
    const tight = await plan(readers, { slippageBps: 0 }), loose = await plan(readers, { slippageBps: 500 });
    expect(tight.amountOutMin).toBe(tight.expectedOut);
    expect(loose.amountOutMin).toBe((loose.expectedOut * 9500n) / 10_000n);
  });

  it("sets a deadline of at most 300 seconds", async () => {
    const { readers } = chain(sepolia);
    const p = await plan(readers);
    expect(p.deadline - NOW).toBeLessThanOrEqual(300);
    expect(p.deadline - NOW).toBe(V2_DEADLINE_SECONDS);
  });

  it("refuses bad inputs", async () => {
    const { readers } = chain(sepolia);
    await expect(plan(readers, { amountIn: 0n })).rejects.toThrow("V2_AMOUNT_INVALID");
    await expect(plan(readers, { recipient: "0x1234" })).rejects.toThrow("V2_ADDRESS_INVALID");
    await expect(plan(readers, { recipient: "0x" + "0".repeat(40) })).rejects.toThrow("V2_ADDRESS_INVALID");
    await expect(plan(readers, { tokenIn: "0x" + "7".repeat(40) })).rejects.toThrow("V2_TOKEN_MISMATCH");
    await expect(plan(readers, { market: { ...sepolia, router: null } })).rejects.toThrow("V2_ROUTER_MISSING");
  });

  it("fails closed when the router, factory or pair identity differs from the list", async () => {
    const bad = "0x" + "9".repeat(40);
    await expect(plan(chain(sepolia, { routerFactory: bad }).readers)).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(plan(chain(sepolia, { getPair: bad }).readers)).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(plan(chain(sepolia, { token0: bad }).readers)).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(plan(chain(sepolia, { token1: bad }).readers)).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(plan({ ...chain(sepolia).readers, chainId: async () => 8453 })).rejects.toThrow("V2_CHAIN_MISMATCH");
  });

  it("fails closed when the hosts disagree", async () => {
    const answer = (reserve0: string): ((url: string, init: RequestInit) => Promise<Response>) => async (url, init) => {
      const { method, params } = JSON.parse(String(init.body));
      const to = String(params?.[0]?.to ?? "").toLowerCase(), data = String(params?.[0]?.data ?? "");
      const a = (v: string) => "0x" + pad(v);
      const result = method === "eth_chainId" ? "0x14a34" : method === "eth_blockNumber" ? "0x3e8"
        : to === sepolia.router!.toLowerCase() ? a(sepolia.factory)
        : to === sepolia.factory.toLowerCase() ? a(sepolia.pair)
        : data === "0x0dfe1681" ? a(USDC) : data === "0xd21220a7" ? a(WETH)
        : "0x" + pad(BigInt(reserve0)) + pad(20n * 10n ** 18n) + pad(0n);
      void url;
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    };
    const fetchBy = (second: string) => (async (url: string, init: RequestInit) => (url.includes("sepolia.base.org") ? answer(second) : answer("300000000"))(url, init)) as unknown as typeof fetch;
    const ok = await plan(liveV2Readers(fetchBy("300000000")));
    expect(ok.route.block).toBe(0x3e8 - 2);
    await expect(plan(liveV2Readers(fetchBy("300000001")))).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
});

describe("revalidateV2SwapPlan", () => {
  it("accepts an unchanged venue", async () => {
    const { readers } = chain(sepolia);
    const p = await plan(readers);
    await expect(revalidateV2SwapPlan(p, readers)).resolves.toMatchObject({ expectedOut: p.expectedOut });
  });

  it("aborts when reserves move so the quote falls below the minimum", async () => {
    const { readers, s } = chain(sepolia);
    const p = await plan(readers);
    s.r0 = (s.r0 * 98n) / 100n; // 2 percent of USDC leaves the pool: out drops by about 2 percent, more than the 0.5 percent slippage.
    await expect(revalidateV2SwapPlan(p, readers)).rejects.toThrow("V2_QUOTE_BELOW_MINIMUM");
    s.r0 = (s.r0 * 10_000n) / 9_800n; // restored
    s.r0 = (s.r0 * 9_990n) / 10_000n; // a 0.1 percent move stays inside the 0.5 percent slippage
    await expect(revalidateV2SwapPlan(p, readers)).resolves.toBeTruthy();
  });

  it("aborts when the identity changes after planning", async () => {
    const { readers, s } = chain(sepolia);
    const p = await plan(readers);
    s.routerFactory = "0x" + "9".repeat(40);
    await expect(revalidateV2SwapPlan(p, readers)).rejects.toThrow("V2_IDENTITY_MISMATCH");
    s.routerFactory = sepolia.factory; s.getPair = "0x" + "8".repeat(40);
    await expect(revalidateV2SwapPlan(p, readers)).rejects.toThrow("V2_IDENTITY_MISMATCH");
  });

  it("aborts on a tampered plan or a mainnet plan", async () => {
    const { readers } = chain(sepolia);
    const p = await plan(readers);
    await expect(revalidateV2SwapPlan({ ...p, amountOutMin: 1n }, readers)).rejects.toThrow("V2_CALLDATA_MISMATCH");
    await expect(revalidateV2SwapPlan({ ...p, approval: { ...p.approval, amount: p.approval.amount + 1n } }, readers)).rejects.toThrow("V2_CALLDATA_MISMATCH");
    await expect(revalidateV2SwapPlan({ ...p, swap: { ...p.swap, to: "0x" + "3".repeat(40) } }, readers)).rejects.toThrow("V2_CALLDATA_MISMATCH");
    await expect(revalidateV2SwapPlan({ ...p, chainId: 250 }, readers)).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
});

// ---- two-hop routes ----
const TKN = "0x" + "77".repeat(20);
const tok = (symbol: string, address: string, decimals: number) => ({ symbol, address, decimals });
const mk = (id: string, base: V2MarketSpec["base"], quote: V2MarketSpec["quote"], pair: string, over: Partial<V2MarketSpec> = {}): V2MarketSpec => ({ ...sepolia, id, pair, base, quote, ...over });
const tknWeth = mk("t-tkn-weth", tok("TKN", TKN, 18), sepolia.base, "0x" + "a1".repeat(20));
const tknUsdc = mk("t-tkn-usdc", tok("TKN", TKN, 18), sepolia.quote, "0x" + "a2".repeat(20));
const OTHER = { factory: "0x" + "c1".repeat(20), router: "0x" + "c2".repeat(20) };
const wethUsdcOther = mk("t-weth-usdc-other", sepolia.base, sepolia.quote, "0x" + "a3".repeat(20), OTHER);
const tknWethOther = mk("t-tkn-weth-other", tok("TKN", TKN, 18), sepolia.base, "0x" + "a4".repeat(20), OTHER);
const tknWethMain = { ...tknWeth, id: "t-tkn-weth-main", chainId: 250 };
const wethUsdcMain = { ...sepolia, id: "t-weth-usdc-main", chainId: 250 };
const E18 = 10n ** 18n, E6 = 10n ** 6n;
const deepRes: Record<string, V2Reserves> = {
  [tknWeth.id]: { reserveBase: 1000n * E18, reserveQuote: 10n * E18 },
  [sepolia.id]: { reserveBase: 20n * E18, reserveQuote: 60_000n * E6 },
  [tknUsdc.id]: { reserveBase: 1000n * E18, reserveQuote: 20_000n * E6 },
  [wethUsdcOther.id]: { reserveBase: 5n * E18, reserveQuote: 20_000n * E6 },
  [tknWethOther.id]: { reserveBase: 500n * E18, reserveQuote: 5n * E18 },
  [tknWethMain.id]: { reserveBase: 1000n * E18, reserveQuote: 10n * E18 },
  [wethUsdcMain.id]: { reserveBase: 20n * E18, reserveQuote: 60_000n * E6 },
};
const readRes = (res: Record<string, V2Reserves>) => async (m: V2MarketSpec) => res[m.id] ?? { reserveBase: 0n, reserveQuote: 0n };
const universe = [tknWeth, sepolia, tknUsdc, wethUsdcOther, tknWethOther, tknWethMain, wethUsdcMain];

describe("bestV2Route", () => {
  it("enumerates direct and two-hop paths, never across factories, routers or chains", async () => {
    const out = await bestV2Route(universe, TKN, USDC, E18, readRes(deepRes));
    expect(out.map(r => r.id).sort()).toEqual([tknUsdc.id, `${tknWeth.id}+${sepolia.id}`, `${tknWethOther.id}+${wethUsdcOther.id}`, `${tknWethMain.id}+${wethUsdcMain.id}`].sort());
    // Within one chain every leg shares chain, factory and router.
    for (const r of out) { const ms = r.legs.map(id => universe.find(m => m.id === id)!); expect(new Set(ms.map(m => m.chainId)).size).toBe(1); expect(new Set(ms.map(m => m.factory)).size).toBe(1); expect(new Set(ms.map(m => m.router)).size).toBe(1); }
    const only = await bestV2Route(universe, TKN, USDC, E18, readRes(deepRes), 84532);
    expect(only.every(r => r.chainId === 84532)).toBe(true);
    expect(only.map(r => r.id)).not.toContain(`${tknWeth.id}+${wethUsdcOther.id}`);
    expect(out.filter(r => r.best).map(r => r.chainId).sort()).toEqual([250, 84532]);
  });

  it("computes a two-hop output exactly as two sequential single hops", async () => {
    const [r] = await bestV2Route([tknWeth, sepolia], TKN, USDC, E18, readRes(deepRes));
    const mid = v2AmountOut(E18, 1000n * E18, 10n * E18, 30), end = v2AmountOut(mid, 20n * E18, 60_000n * E6, 30);
    expect(r.hops).toBe(2);
    expect(r.path).toEqual([TKN, WETH.toLowerCase(), USDC.toLowerCase()]);
    expect(r.legs).toEqual([tknWeth.id, sepolia.id]);
    expect(r.amountOut).toBe(end);
    expect(r.legQuotes.map(l => [l.amountIn, l.amountOut])).toEqual([[E18, mid], [mid, end]]);
    const i1 = (E18 * 10_000n) / (1001n * E18), i2 = (mid * 10_000n) / (20n * E18 + mid);
    expect(r.priceImpactBps).toBe(Number(10_000n - ((10_000n - i1) * (10_000n - i2)) / 10_000n));
    // The same input through a lone single-hop quote agrees on the second leg.
    const single = await bestV2Quote([sepolia], WETH, USDC, mid, readRes(deepRes));
    expect(single[0].amountOut).toBe(end);
  });

  it("orders best-first, with a two-hop route beating a thin direct pool and the reverse", async () => {
    const thin = await bestV2Route([tknWeth, sepolia, tknUsdc], TKN, USDC, E18, readRes(deepRes));
    expect(thin.map(r => r.hops)).toEqual([2, 1]);
    expect(thin.map(r => r.best)).toEqual([true, false]);
    expect(thin[0].amountOut).toBeGreaterThan(thin[1].amountOut);
    const deep = await bestV2Route([tknWeth, sepolia, tknUsdc], TKN, USDC, E18, readRes({ ...deepRes, [tknUsdc.id]: { reserveBase: 1000n * E18, reserveQuote: 600_000n * E6 } }));
    expect(deep.map(r => r.hops)).toEqual([1, 2]);
    expect(deep[0].id).toBe(tknUsdc.id);
    expect(deep[0].best).toBe(true);
    // The reverse direction walks the same legs backwards.
    const back = await bestV2Route([tknWeth, sepolia], USDC, TKN, 1000n * E6, readRes(deepRes));
    expect(back[0].legs).toEqual([sepolia.id, tknWeth.id]);
  });

  it("drops routes through empty pools and refuses bad input", async () => {
    const out = await bestV2Route([tknWeth, sepolia, tknUsdc], TKN, USDC, E18, readRes({ ...deepRes, [sepolia.id]: { reserveBase: 0n, reserveQuote: 0n } }));
    expect(out.map(r => r.id)).toEqual([tknUsdc.id]);
    await expect(bestV2Route(universe, TKN, USDC, 0n, readRes(deepRes))).rejects.toThrow("V2_AMOUNT_INVALID");
    await expect(bestV2Route(universe, TKN, TKN, 1n, readRes(deepRes))).rejects.toThrow("V2_TOKEN_MISMATCH");
    expect(await bestV2Route(universe, TKN, "0x" + "5".repeat(40), 1n, readRes(deepRes))).toEqual([]);
  });
});

// A fake Base Sepolia chain holding several pairs, all under the sepolia factory and router.
type Pool = { market: V2MarketSpec; rBase: bigint; rQuote: bigint; swapped?: boolean; listed?: string; token0?: string };
function multi(pools: Pool[], routerFactory = sepolia.factory) {
  const readers: V2Readers = {
    chainId: async () => 84532,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = to.toLowerCase();
      if (t === sepolia.router!.toLowerCase() && data === "0xc45a0155") return "0x" + pad(routerFactory);
      if (t === sepolia.factory.toLowerCase() && data.startsWith("0xe6a43905")) {
        const a = "0x" + data.slice(10, 74).slice(24), b = "0x" + data.slice(74, 138).slice(24);
        const p = pools.find(x => [x.market.base.address, x.market.quote.address].sort().join() === [a, b].sort().join());
        return "0x" + pad(p ? p.listed ?? p.market.pair : "0x" + "0".repeat(40));
      }
      const p = pools.find(x => x.market.pair.toLowerCase() === t);
      if (!p) throw new Error("unexpected call " + to + data);
      const [t0, t1] = p.swapped ? [p.market.quote.address, p.market.base.address] : [p.market.base.address, p.market.quote.address];
      if (data === "0x0dfe1681") return "0x" + pad(p.token0 ?? t0);
      if (data === "0xd21220a7") return "0x" + pad(t1);
      if (data === "0x0902f1ac") return "0x" + (p.swapped ? pad(p.rQuote) + pad(p.rBase) : pad(p.rBase) + pad(p.rQuote)) + pad(0n);
      throw new Error("unexpected call " + to + data);
    },
  };
  return readers;
}
const pools = (): Pool[] => [
  { market: tknWeth, rBase: 1000n * E18, rQuote: 10n * E18, swapped: true },
  { market: sepolia, rBase: 20n * E18, rQuote: 60_000n * E6 },
];
const routePlan = (readers: V2Readers, over: Record<string, unknown> = {}) => buildV2RoutePlan({ legs: [tknWeth, sepolia], tokenIn: TKN, amountIn: E18, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers, ...over } as Parameters<typeof buildV2RoutePlan>[0]);

describe("buildV2RoutePlan", () => {
  it("builds a three-token Router02 plan whose calldata round-trips field by field", async () => {
    const p = await routePlan(multi(pools()));
    const mid = v2AmountOut(E18, 1000n * E18, 10n * E18, 30), end = v2AmountOut(mid, 20n * E18, 60_000n * E6, 30);
    expect(p.expectedOut).toBe(end);
    expect(p.amountOutMin).toBe((end * 9950n) / 10_000n);
    expect(p.deadline).toBe(NOW + 300);
    expect(p.approval).toEqual({ token: TKN, spender: sepolia.router!.toLowerCase(), amount: E18 });
    expect(p.swap).toMatchObject({ to: sepolia.router!.toLowerCase(), value: 0n });
    expect(p.route.legs.map(l => l.marketId)).toEqual([tknWeth.id, sepolia.id]);
    const iface = new Interface(["function swapExactTokensForTokens(uint256,uint256,address[],address,uint256)"]);
    const d = iface.decodeFunctionData("swapExactTokensForTokens", p.swap.data);
    expect([d[0], d[1], d[2].map((a: string) => a.toLowerCase()), d[3].toLowerCase(), d[4]]).toEqual([E18, p.amountOutMin, [TKN, WETH.toLowerCase(), USDC.toLowerCase()], RECIPIENT, BigInt(NOW + 300)]);
    expect(p.quoteFingerprint).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("keeps the mainnet lock and rejects legs that cannot share one router", async () => {
    await expect(buildV2RoutePlan({ legs: [tknWethMain, wethUsdcMain], tokenIn: TKN, amountIn: 1n, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers: multi(pools()) })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
    await expect(routePlan(multi(pools()), { legs: [tknWeth, wethUsdcOther] })).rejects.toThrow("V2_ROUTE_INVALID");
    await expect(routePlan(multi(pools()), { legs: [tknWeth, tknUsdc] })).rejects.toThrow("V2_TOKEN_MISMATCH");
    await expect(routePlan(multi(pools()), { legs: [tknWeth, sepolia, tknUsdc] })).rejects.toThrow("V2_ROUTE_INVALID");
    await expect(routePlan(multi(pools()), { slippageBps: 501 })).rejects.toThrow("V2_SLIPPAGE_INVALID");
    await expect(routePlan(multi(pools()), { tokenIn: USDC })).rejects.toThrow("V2_TOKEN_MISMATCH");
  });

  it("fails closed when the second leg (or the first, or the router) does not match the list", async () => {
    const bad = "0x" + "9".repeat(40);
    const mutate = (index: number, over: Partial<Pool>) => multi(pools().map((p, i) => (i === index ? { ...p, ...over } : p)));
    await expect(routePlan(mutate(1, { listed: bad }))).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(routePlan(mutate(1, { token0: bad }))).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(routePlan(mutate(0, { listed: bad }))).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(routePlan(multi(pools(), bad))).rejects.toThrow("V2_IDENTITY_MISMATCH");
  });
});

describe("revalidateV2RoutePlan", () => {
  it("accepts an unchanged route and aborts when a leg's price falls below the minimum", async () => {
    const live = pools();
    const p = await routePlan(multi(live));
    await expect(revalidateV2RoutePlan(p, multi(live))).resolves.toMatchObject({ expectedOut: p.expectedOut });
    const moved = pools(); moved[1].rQuote = (moved[1].rQuote * 98n) / 100n;
    await expect(revalidateV2RoutePlan(p, multi(moved))).rejects.toThrow("V2_QUOTE_BELOW_MINIMUM");
    const first = pools(); first[0].rBase = (first[0].rBase * 103n) / 100n; // the first leg moves too
    await expect(revalidateV2RoutePlan(p, multi(first))).rejects.toThrow("V2_QUOTE_BELOW_MINIMUM");
    const small = pools(); small[1].rQuote = (small[1].rQuote * 9_990n) / 10_000n;
    await expect(revalidateV2RoutePlan(p, multi(small))).resolves.toBeTruthy();
  });

  it("re-proves each leg's identity and refuses tampered or mainnet plans", async () => {
    const p = await routePlan(multi(pools()));
    const bad = "0x" + "8".repeat(40);
    await expect(revalidateV2RoutePlan(p, multi(pools().map((x, i) => (i === 1 ? { ...x, listed: bad } : x))))).rejects.toThrow("V2_IDENTITY_MISMATCH");
    await expect(revalidateV2RoutePlan(p, multi(pools(), bad))).rejects.toThrow("V2_IDENTITY_MISMATCH");
    const readers = multi(pools());
    await expect(revalidateV2RoutePlan({ ...p, route: { ...p.route, path: [TKN, USDC.toLowerCase()] } }, readers)).rejects.toThrow("V2_CALLDATA_MISMATCH");
    await expect(revalidateV2RoutePlan({ ...p, route: { ...p.route, path: [TKN, bad, USDC.toLowerCase()] } }, readers)).rejects.toThrow("V2_CALLDATA_MISMATCH");
    await expect(revalidateV2RoutePlan({ ...p, amountOutMin: 1n }, readers)).rejects.toThrow("V2_CALLDATA_MISMATCH");
    await expect(revalidateV2RoutePlan({ ...p, chainId: 250 }, readers)).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
});
