import { describe, expect, it } from "vitest";
import example from "./market-list.example.json";
import { V2_SWAP_TOPIC, parseMarketList, readV2Market, v2SpotPrice, v2TradeFromLog } from "./uniswap-v2-market";

const [weth] = parseMarketList(example);
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");
const e = (n: number, d: number) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(d - 6);
const swap = (block: number, in0: bigint, in1: bigint, out0: bigint, out1: bigint) => ({
  blockNumber: "0x" + block.toString(16), logIndex: "0x0", transactionHash: "0x" + pad(BigInt(block)),
  topics: [V2_SWAP_TOPIC, "0x" + pad(weth.factory), "0x" + pad(weth.factory)], data: "0x" + pad(in0) + pad(in1) + pad(out0) + pad(out1),
});

describe("Uniswap V2 read-only market", () => {
  it("accepts the shipped example and refuses unknown fields, kinds and shared hosts", () => {
    expect(parseMarketList(example).map(m => m.id)).toEqual([
      "base-univ2-weth-usdc", "base-sushiv2-weth-usdc", "base-baseswap-weth-usdc", "base-univ2-cbbtc-weth", "base-univ2-cbbtc-usdc", "arb-univ2-weth-usdc", "arb-sushiv2-weth-usdc", "arb-sushiv2-weth-usdce", "eth-univ2-weth-usdc", "eth-sushiv2-weth-usdc", "polygon-quickv2-wpol-usdce", "polygon-sushiv2-wpol-usdce", "bnb-pancakev2-wbnb-usdt", "bnb-pancakev2-wbnb-usdc", "avax-joev1-wavax-usdc", "avax-pangolin-wavax-usdc", "eth-univ2-weth-usdt", "eth-univ2-weth-dai", "eth-univ2-wbtc-weth", "eth-univ2-usdt-usdc", "eth-univ2-dai-usdc", "eth-sushiv2-weth-usdt", "eth-sushiv2-weth-dai", "eth-sushiv2-wbtc-weth", "polygon-quickv2-wpol-usdt", "polygon-quickv2-wbtc-usdce", "polygon-quickv2-usdt-usdce", "polygon-quickv2-dai-usdce", "bnb-pancakev2-btcb-wbnb", "bnb-pancakev2-usdt-usdc", "bnb-pancakev2-btcb-usdt", "avax-joev1-wbtce-wavax", "avax-joev1-btcb-wavax", "base-sepolia-univ2-weth-usdc", "gnosis-sushiv2-wxdai-usdc"]);
    const clone = () => JSON.parse(JSON.stringify(example));
    const extra = clone(); extra.markets[0].bogus = 1;
    expect(() => parseMarketList(extra)).toThrow("MARKET_LIST_ENTRY_INVALID");
    const v3 = clone(); v3.markets[0].kind = "uniswap-v3";
    expect(() => parseMarketList(v3)).toThrow("MARKET_LIST_KIND_UNSUPPORTED");
    const sameHost = clone(); sameHost.markets[0].rpcs = ["https://mainnet.base.org", "https://mainnet.base.org/x"];
    expect(() => parseMarketList(sameHost)).toThrow();
    const local = clone(); local.markets[0].rpcs = ["https://mainnet.base.org", "http://127.0.0.1:8545"];
    expect(() => parseMarketList(local)).toThrow();
    const dup = clone(); dup.markets[1].id = dup.markets[0].id;
    expect(() => parseMarketList(dup)).toThrow("MARKET_LIST_ENTRY_INVALID");
  });

  it("holds up to 60 markets and refuses 61, and pins the stablecoin and BTC pairs by id", () => {
    const list = parseMarketList(example);
    const byId = (id: string) => { const m = list.find(x => x.id === id); if (!m) throw new Error("example entry missing: " + id); return m; };
    expect(list.length).toBeGreaterThan(30);
    const many = (n: number) => ({ schema: "realdex.market-list.v2", markets: Array.from({ length: n }, (_, i) => ({ ...JSON.parse(JSON.stringify(example.markets[0])), id: "m-" + i })) });
    expect(parseMarketList(many(60))).toHaveLength(60);
    expect(() => parseMarketList(many(61))).toThrow("MARKET_LIST_INVALID");
    expect(byId("eth-univ2-weth-usdt")).toMatchObject({ label: "WETH/USDT · Uniswap V2 · Ethereum", chainId: 1, base: { symbol: "WETH", decimals: 18 }, quote: { symbol: "USDT", decimals: 6 } });
    expect(byId("eth-univ2-wbtc-weth")).toMatchObject({ label: "WBTC/WETH · Uniswap V2 · Ethereum", base: { symbol: "WBTC", decimals: 8 } });
    expect(byId("eth-univ2-dai-usdc")).toMatchObject({ base: { symbol: "DAI", decimals: 18 }, quote: { symbol: "USDC", decimals: 6 } });
    expect(byId("polygon-quickv2-wbtc-usdce")).toMatchObject({ chainId: 137, base: { symbol: "WBTC", decimals: 8 }, quote: { symbol: "USDC.e", decimals: 6 } });
    expect(byId("bnb-pancakev2-btcb-wbnb")).toMatchObject({ chainId: 56, feeBps: 25, base: { symbol: "BTCB", decimals: 18 } });
    expect(byId("avax-joev1-wbtce-wavax")).toMatchObject({ chainId: 43114, base: { symbol: "WBTC.e", decimals: 8 }, quote: { symbol: "WAVAX", decimals: 18 } });
    for (const m of list) { const parts = m.label.split(" · "); expect(parts).toHaveLength(3); expect(parts[0]).toBe(m.base.symbol + "/" + m.quote.symbol); }
  });

  it("gives every entry of one factory the same router and an explicit fee (30 bps, PancakeSwap 25)", () => {
    const routers = new Map<string, Set<string | null>>();
    for (const m of parseMarketList(example)) { routers.set(m.factory, (routers.get(m.factory) ?? new Set()).add(m.router)); expect(m.router).not.toBeNull(); expect(m.feeBps).toBe(m.id.startsWith("bnb-pancake") ? 25 : 30); }
    for (const set of routers.values()) expect(set.size).toBe(1);
    expect(parseMarketList(example).filter(m => m.factory === "0x8909dc15e40173ff4699343b6eb8132c65e18ec6").every(m => m.router === "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24")).toBe(true);
  });

  it("keeps v1 lists unchanged (no router, 30 bps) and refuses router or feeBps there", () => {
    const v1 = { schema: "realdex.market-list.v1", markets: example.markets.filter(m => m.chainId === 8453).slice(0, 2).map(({ router: _r, feeBps: _f, ...rest }) => rest) };
    const parsed = parseMarketList(v1);
    expect(parsed.map(m => [m.router, m.feeBps])).toEqual([[null, 30], [null, 30]]);
    const withRouter = JSON.parse(JSON.stringify(v1)); withRouter.markets[0].router = "0x" + "1".repeat(40);
    expect(() => parseMarketList(withRouter)).toThrow("MARKET_LIST_ENTRY_INVALID");
    const withFee = JSON.parse(JSON.stringify(v1)); withFee.markets[0].feeBps = 30;
    expect(() => parseMarketList(withFee)).toThrow("MARKET_LIST_ENTRY_INVALID");
  });

  it("v2 lists carry an optional router and an integer feeBps of 1 to 100", () => {
    const list = parseMarketList(example);
    expect(list[0]).toMatchObject({ router: "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24", feeBps: 30 });
    expect(list[3]).toMatchObject({ id: "base-univ2-cbbtc-weth", router: "0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24", feeBps: 30 });
    const clone = () => JSON.parse(JSON.stringify(example));
    for (const bad of [0, 101, 30.5, "30", null]) { const l = clone(); l.markets[0].feeBps = bad; expect(() => parseMarketList(l)).toThrow("MARKET_LIST_ENTRY_INVALID"); }
    const badRouter = clone(); badRouter.markets[0].router = "0x123";
    expect(() => parseMarketList(badRouter)).toThrow("MARKET_LIST_ADDRESS_INVALID");
    const v3 = clone(); v3.schema = "realdex.market-list.v3";
    expect(() => parseMarketList(v3)).toThrow("MARKET_LIST_INVALID");
  });

  it("prices swaps in quote per base whichever side token0 is", () => {
    // WETH is token0 on Base. Selling 2 WETH for 3,000 USDC is a sell at 1,500.
    const sell = v2TradeFromLog(swap(10, e(2, 18), 0n, 0n, e(3000, 6)), weth, true, 10, 100)!;
    expect(sell).toMatchObject({ side: "sell", price: 1500, volumeAmbr: 2 });
    const buy = v2TradeFromLog(swap(9, 0n, e(1600, 6), e(1, 18), 0n), weth, true, 10, 100)!;
    expect(buy).toMatchObject({ side: "buy", price: 1600, volumeAmbr: 1, time: 98 });
    // Same trade seen with base as token1.
    expect(v2TradeFromLog(swap(10, 0n, e(2, 18), e(3000, 6), 0n), weth, false, 10, 100)).toMatchObject({ side: "sell", price: 1500 });
    // Ambiguous two-sided input is ignored rather than guessed.
    expect(v2TradeFromLog(swap(10, e(1, 18), e(1, 6), 0n, e(1, 6)), weth, true, 10, 100)).toBeNull();
  });

  it("derives the spot price from reserves and decimals", () => {
    const reserves = "0x" + pad(e(291.6, 18)) + pad(e(483_000, 6)) + pad(0n);
    expect(v2SpotPrice(reserves, weth, true)).toBeCloseTo(1656.38, 1);
  });

  it("refuses a pair the factory does not map to the listed tokens", async () => {
    const answer = (getPair: string): typeof fetch => (async (_url: string, init: RequestInit) => {
      const { method, params } = JSON.parse(String(init.body));
      const data = params?.[0]?.data as string | undefined;
      const result = method === "eth_chainId" ? "0x2105" : method === "eth_blockNumber" ? "0x64" : method === "eth_getBlockByNumber" ? { timestamp: "0x3e8" } : method === "eth_getLogs" ? []
        : data?.startsWith("0xe6a43905") ? "0x" + pad(getPair)
        : data === "0x0dfe1681" ? "0x" + pad(weth.base.address) : data === "0xd21220a7" ? "0x" + pad(weth.quote.address)
        : data === "0x313ce567" ? "0x" + pad(params[0].to === weth.base.address ? 18n : 6n)
        : "0x" + pad(e(1, 18)) + pad(e(2000, 6)) + pad(0n);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    }) as unknown as typeof fetch;
    await expect(readV2Market(weth, answer(weth.pair))).resolves.toMatchObject({ lastPrice: 2000, trades: [] });
    await expect(readV2Market(weth, answer("0x" + "9".repeat(40)))).rejects.toThrow("MARKET_IDENTITY_MISMATCH");
  });
});
