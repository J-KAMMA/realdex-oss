// RealDEX pair chart tests (AGPL-3.0-only). Client-side only: never import from server code.
import { describe, expect, it } from "vitest";
import { Interface } from "ethers";
import { V3_SWAP_TOPIC, chartEndpoints, chooseInterval, findChartPool, readPairChart, type ChartPool } from "./pair-chart";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import type { V3VenueSpec } from "./v3-route";

const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48";
const WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const FACTORY_A = "0x1f98431c8ad98523631ae4a59f267346ea31f984";
const FACTORY_B = "0x33128a8fc17869897dce68ed026d694621f6fdfd";
const POOL_A500 = "0x00000000000000000000000000000000000a0500";
const POOL_A3000 = "0x00000000000000000000000000000000000a3000";
const POOL_B500 = "0x00000000000000000000000000000000000b0500";
const HOSTS = ["https://a.example/", "https://b.example/"];

const pad = (value: bigint | string) => (typeof value === "string" ? value.slice(2).toLowerCase() : value.toString(16)).padStart(64, "0");
const int = (value: bigint) => pad(BigInt.asUintN(256, value));
// sqrtPriceX96 for a raw price (token1 units per token0 unit), exact enough for 3-decimal checks.
const sqrtX96 = (raw: number) => BigInt(Math.round(Math.sqrt(raw) * 2 ** 48)) * 2n ** 48n;
const venue = (id: string, factory: string, feeTiers: number[], chainId = 1): V3VenueSpec => ({ id, label: id + " · Chain", kind: "uniswap-v3", chainId, rpcs: [], factory, quoterV2: "0x" + "00".repeat(20), swapRouter02: "0x" + "00".repeat(20), feeTiers });

type Swap = { block: number; amount0: bigint; amount1: bigint; sqrt: bigint; index?: number; removed?: boolean };
const swapLog = (s: Swap, pool: string) => ({
  address: pool, blockNumber: "0x" + s.block.toString(16), logIndex: "0x" + (s.index ?? 0).toString(16), transactionHash: "0x" + pad(BigInt(s.block * 10 + (s.index ?? 0))),
  topics: [V3_SWAP_TOPIC, "0x" + pad(USDC), "0x" + pad(USDC)], data: "0x" + int(s.amount0) + int(s.amount1) + pad(s.sqrt) + pad(1000n) + int(-5n), ...(s.removed ? { removed: true } : {}),
});

type Chain = { chainId?: number; head?: number; liquidity?: Record<string, bigint>; pools?: Record<string, string>; swaps?: Swap[]; slot0Sqrt?: bigint; blockTime?: number; startTime?: number; oracleMax?: number; ticks?: [number, number] };
const OBSERVE = new Interface(["function observe(uint32[] secondsAgos) view returns (int56[] tickCumulatives, uint160[] secondsPerLiquidityCumulativeX128)"]);
function chain(c: Chain = {}): typeof fetch {
  const head = c.head ?? 0x2710, blockTime = c.blockTime ?? 12, start = c.startTime ?? 1_000_000;
  const pools = c.pools ?? { [`${FACTORY_A}|500`]: POOL_A500, [`${FACTORY_A}|3000`]: POOL_A3000, [`${FACTORY_B}|500`]: POOL_B500 };
  const liquidity = c.liquidity ?? { [POOL_A500]: 5n, [POOL_A3000]: 900n, [POOL_B500]: 40n };
  return (async (_url: string, init: RequestInit) => {
    const { method, params } = JSON.parse(String(init.body));
    let result: unknown;
    if (method === "eth_chainId") result = "0x" + (c.chainId ?? 1).toString(16);
    else if (method === "eth_blockNumber") result = "0x" + head.toString(16);
    else if (method === "eth_getBlockByNumber") result = { timestamp: "0x" + (start + Number(BigInt(params[0])) * blockTime).toString(16) };
    else if (method === "eth_getLogs") {
      const { fromBlock, toBlock } = params[0];
      result = (c.swaps ?? []).filter(s => s.block >= Number(BigInt(fromBlock)) && s.block <= Number(BigInt(toBlock))).map(s => swapLog(s, POOL_A500));
    } else if (method === "eth_call") {
      const { to, data } = params[0] as { to: string; data: string };
      const sel = data.slice(0, 10);
      if (sel === "0x1698ee82") {
        const fee = Number(BigInt("0x" + data.slice(2 + 8 + 128)));
        result = "0x" + pad(pools[`${to.toLowerCase()}|${fee}`] ?? "0x" + "00".repeat(20));
      } else if (sel === "0x0dfe1681") result = "0x" + pad(USDC);
      else if (sel === "0xd21220a7") result = "0x" + pad(WETH);
      else if (sel === "0x1a686502") result = "0x" + pad(liquidity[to.toLowerCase()] ?? 0n);
      else if (sel === "0x883bdbfd") {
        const ago = (OBSERVE.decodeFunctionData("observe", data)[0] as bigint[]).map(Number);
        if (Math.max(...ago) > (c.oracleMax ?? 0)) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 3, message: "execution reverted: OLD" } }));
        const headTime = start + (head - 2) * blockTime, mid = headTime - 6000, [a, b] = c.ticks ?? [200310, 200310];
        // cumulative tick at absolute time s: tick a until mid, tick b after.
        const cum = (s: number) => BigInt(a) * BigInt(Math.min(s, mid)) + BigInt(b) * BigInt(Math.max(0, s - mid));
        result = OBSERVE.encodeFunctionResult("observe", [ago.map(x => cum(headTime - x)), ago.map(() => 0n)]);
      } else if (sel === "0x3850c7bd") result = "0x" + pad(c.slot0Sqrt ?? sqrtX96(5e8)) + int(-201000n) + pad(0n).repeat(5);
      else throw new Error("unexpected call " + sel);
    } else throw new Error("unexpected method " + method);
    return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
  }) as unknown as typeof fetch;
}
const split = (a: typeof fetch, b: typeof fetch): typeof fetch => ((url: string, init: RequestInit) => (url.includes("a.example") ? a(url, init) : b(url, init))) as unknown as typeof fetch;

const venues = [venue("A", FACTORY_A, [500, 3000]), venue("B", FACTORY_B, [500]), venue("other-chain", FACTORY_B, [500], 8453)];
const pool: ChartPool = { chainId: 1, address: POOL_A500, token0: USDC, token1: WETH, fee: 500, venue: "A" };
const usdc = { address: USDC, decimals: 6 }, weth = { address: WETH, decimals: 18 };
// 1 WETH = 2000 USDC: raw price (wei per USDC unit) is 1e18 / 2000e6 = 5e8.
const at2000 = sqrtX96(5e8);

describe("findChartPool", () => {
  it("picks the pool with the largest liquidity among the chain's venues and fee tiers", async () => {
    const found = await findChartPool({ chainId: 1, endpoints: HOSTS, tokenA: WETH, tokenB: USDC, v3Venues: venues, fetchImpl: chain() });
    expect(found).toEqual({ chainId: 1, address: POOL_A3000, token0: USDC, token1: WETH, fee: 3000, venue: "A" }); // label "A · Chain" -> "A"
  });
  it("returns null when the pair has no pool, or no venue exists on the chain", async () => {
    expect(await findChartPool({ chainId: 1, endpoints: HOSTS, tokenA: WETH, tokenB: USDC, v3Venues: venues, fetchImpl: chain({ pools: {} }) })).toBeNull();
    expect(await findChartPool({ chainId: 1, endpoints: HOSTS, tokenA: WETH, tokenB: USDC, v3Venues: [venue("o", FACTORY_A, [500], 10)], fetchImpl: chain() })).toBeNull();
    expect(await findChartPool({ chainId: 1, endpoints: HOSTS, tokenA: WETH, tokenB: USDC, v3Venues: venues, fetchImpl: chain({ liquidity: {} }) })).toBeNull();
  });
  it("fails closed when the hosts disagree or serve another chain", async () => {
    const other = chain({ liquidity: { [POOL_A500]: 5n, [POOL_A3000]: 1n, [POOL_B500]: 40n } });
    await expect(findChartPool({ chainId: 1, endpoints: HOSTS, tokenA: WETH, tokenB: USDC, v3Venues: venues, fetchImpl: split(chain(), other) })).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
    await expect(findChartPool({ chainId: 1, endpoints: HOSTS, tokenA: WETH, tokenB: USDC, v3Venues: venues, fetchImpl: chain({ chainId: 10 }) })).rejects.toThrow("CHART_CHAIN_MISMATCH");
  });
});

describe("readPairChart", () => {
  it("prices a USDC(6)/WETH(18) pool in both directions against hand-computed values", async () => {
    const swaps: Swap[] = [{ block: 100, amount0: 2_000_000_000n, amount1: -(10n ** 18n), sqrt: at2000 }];
    const fetchImpl = chain({ swaps, slot0Sqrt: at2000 });
    const eth = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl });
    expect(eth.trades).toBe(1);
    expect(eth.candles).toHaveLength(1);
    expect(eth.candles[0].close).toBeCloseTo(2000, 3);
    expect(eth.candles[0].volume).toBeCloseTo(1, 12); // |amount1| = 1 WETH
    expect(eth.lastPrice).toBeCloseTo(2000, 3);
    const usdChart = await readPairChart({ endpoints: HOSTS, pool, base: usdc, quote: weth, fetchImpl });
    expect(usdChart.candles[0].close).toBeCloseTo(0.0005, 9);
    expect(usdChart.candles[0].volume).toBeCloseTo(2000, 9); // |amount0| = 2000 USDC
    expect(usdChart.lastPrice).toBeCloseTo(0.0005, 9);
  });

  it("decodes negative int256 amounts as magnitudes and ignores removed or malformed logs", async () => {
    const swaps: Swap[] = [
      { block: 10, amount0: -3_500_000n, amount1: 10n ** 15n, sqrt: at2000 },
      { block: 11, amount0: 1n, amount1: 1n, sqrt: at2000, removed: true },
      { block: 12, amount0: 1n, amount1: 1n, sqrt: 0n },
    ];
    const fetchImpl = chain({ swaps });
    const usdChart = await readPairChart({ endpoints: HOSTS, pool, base: usdc, quote: weth, fetchImpl });
    expect(usdChart.trades).toBe(1);
    expect(usdChart.candles[0].volume).toBeCloseTo(3.5, 9);
    // A log with the wrong data length is dropped too.
    const bad: typeof fetch = (async (url: string, init: RequestInit) => {
      const res = await fetchImpl(url, init);
      const body = await res.json();
      if (Array.isArray(body.result) && body.result[0]?.topics) body.result = body.result.map((l: { data: string }) => ({ ...l, data: l.data.slice(0, 200) }));
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    expect((await readPairChart({ endpoints: HOSTS, pool, base: usdc, quote: weth, fetchImpl: bad })).trades).toBe(0);
  });

  it("dates trades by interpolating between the window's first and head block times", async () => {
    // 12 s blocks: block 4999 sits at start + 4999 * 12 = 1,059,988; the head block 9998 at 1,119,976.
    const swaps: Swap[] = [{ block: 4999, amount0: 1n, amount1: -1n, sqrt: at2000 }];
    const chart = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: chain({ swaps }) });
    expect(chart.fromTime).toBe(1_000_000);
    expect(chart.toTime).toBe(1_119_976);
    expect(chart.intervalSeconds).toBe(3600);
    expect(chart.candles[0].time).toBe(Math.floor(1_059_988 / 3600) * 3600);
    // A chain with 2 s blocks dates the same block differently.
    const fast = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: chain({ swaps, blockTime: 2 }) });
    expect(fast.toTime - fast.fromTime).toBe(9998 * 2);
    expect(fast.intervalSeconds).toBe(300);
  });

  it("fails closed when the two hosts return different logs", async () => {
    const swaps: Swap[] = [{ block: 100, amount0: 1n, amount1: -1n, sqrt: at2000 }];
    await expect(readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: split(chain({ swaps }), chain({ swaps: [] })) })).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
    await expect(readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: split(chain({ swaps }), chain({ swaps, slot0Sqrt: sqrtX96(6e8) })) })).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });

  it("keeps the first candle's gap behaviour and refuses tokens that are not the pool's", async () => {
    const swaps: Swap[] = [
      { block: 10, amount0: 1n, amount1: -1n, sqrt: sqrtX96(5e8) },
      { block: 9000, amount0: 1n, amount1: -1n, sqrt: sqrtX96(4e8) },
    ];
    const chart = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: chain({ swaps }) });
    expect(chart.candles).toHaveLength(2);
    expect(chart.candles[1].open).toBeCloseTo(chart.candles[0].close, 9);
    expect(chart.candles[1].close).toBeCloseTo(2500, 3);
    await expect(readPairChart({ endpoints: HOSTS, pool, base: { address: POOL_A500, decimals: 18 }, quote: usdc, fetchImpl: chain() })).rejects.toThrow("CHART_PAIR_INVALID");
  });
});

describe("host dropping", () => {
  const THREE = ["https://a.example/", "https://b.example/", "https://c.example/"];
  const refuse = (inner: typeof fetch, hosts: string[]): typeof fetch => (async (url: string, init: RequestInit) => {
    const { method } = JSON.parse(String(init.body));
    if (method === "eth_getLogs" && hosts.some(h => url.includes(h))) return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: "Archive requests require a personal token" } }));
    return inner(url, init);
  }) as unknown as typeof fetch;
  const swaps: Swap[] = [{ block: 100, amount0: 2_000_000_000n, amount1: -(10n ** 18n), sqrt: at2000 }];
  it("still agrees from two hosts when one refuses getLogs", async () => {
    for (const bad of ["a.example", "c.example"]) {
      const chart = await readPairChart({ endpoints: THREE, pool, base: weth, quote: usdc, fetchImpl: refuse(chain({ swaps }), [bad]) });
      expect(chart.trades).toBe(1);
      expect(chart.source).toBe("trades");
    }
  });
  it("fails closed when only one host can read logs", async () => {
    await expect(readPairChart({ endpoints: THREE, pool, base: weth, quote: usdc, fetchImpl: refuse(chain({ swaps }), ["a.example", "b.example"]) })).rejects.toThrow("V01_PRICE_RPC_FAILED");
  });
});

describe("oracle chart", () => {
  const short = { blockTime: 1 }; // 9998 s of logs: under 6 h
  it("uses interval averages: price from 1.0001^tick, inverted for a token1 base", async () => {
    // Look-back 24 h is allowed; the pool's tick is 200310 until 6000 s before the head, then 200400.
    const fetchImpl = chain({ ...short, oracleMax: 86_400, ticks: [200310, 200400] });
    const eth = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl });
    expect(eth.source).toBe("oracle");
    expect(eth.trades).toBe(0);
    expect(eth.intervalSeconds).toBe(3600);
    expect(eth.candles).toHaveLength(24);
    expect(eth.toTime - eth.fromTime).toBe(86_400);
    const first = eth.candles[0], last = eth.candles[23];
    const hand = (tick: number) => 1 / (1.0001 ** tick * 1e-12); // WETH in USDC
    expect(first.close).toBeCloseTo(hand(200310), 6);
    expect(first.open).toBe(first.close);
    expect(first.volume).toBe(0);
    expect(hand(200310)).toBeGreaterThan(1900); expect(hand(200310)).toBeLessThan(2100);
    // The last hour is 3600 s, all after the tick change at 6000 s before the head.
    expect(last.close).toBeCloseTo(hand(200400), 6);
    expect(last.open).toBeGreaterThanOrEqual(0);
    expect(last.high).toBe(Math.max(last.open, last.close));
    expect(last.low).toBe(Math.min(last.open, last.close));
    const usd = await readPairChart({ endpoints: HOSTS, pool, base: usdc, quote: weth, fetchImpl });
    expect(usd.candles[0].close).toBeCloseTo(1.0001 ** 200310 * 1e-12, 12);
  });
  it("falls back to a shorter look-back when the longer ones revert, and to trades when none answers", async () => {
    const six = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: chain({ ...short, oracleMax: 22_000 }) });
    expect(six.source).toBe("oracle");
    expect(six.toTime - six.fromTime).toBe(21_600);
    const none = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: chain({ ...short, oracleMax: 0 }) });
    expect(none.source).toBe("trades");
    // An oracle that reaches back no further than the logs does not replace them.
    const same = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: chain({ ...short, oracleMax: 3_600 }) });
    expect(same.source).toBe("trades");
  });
  it("prefers trades when the log window covers 6 hours or more", async () => {
    const chart = await readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: chain({ oracleMax: 86_400 }) });
    expect(chart.source).toBe("trades");
  });
  it("fails closed when the hosts disagree on the oracle", async () => {
    await expect(readPairChart({ endpoints: HOSTS, pool, base: weth, quote: usdc, fetchImpl: split(chain({ ...short, oracleMax: 86_400 }), chain({ ...short, oracleMax: 86_400, ticks: [200000, 200000] })) })).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
});

describe("chartEndpoints", () => {
  it("lists a chain's hosts from the library's own configs, without duplicates or other chains' hosts", () => {
    const eth = chartEndpoints(1);
    expect(eth.length).toBeGreaterThan(2);
    for (const url of CCTP_V2_CHAINS[1].rpcs) expect(eth).toContain(url);
    expect(new Set(eth.map(u => u.replace(/\/+$/, ""))).size).toBe(eth.length);
    expect(eth.every(u => u.startsWith("https://"))).toBe(true);
    expect(chartEndpoints(8453).some(u => eth.includes(u))).toBe(false);
    expect(chartEndpoints(999_999)).toEqual([]);
  });
});

describe("chooseInterval", () => {
  it("picks the smallest interval that gives at most 72 candles", () => {
    expect(chooseInterval(0)).toBe(60);
    expect(chooseInterval(72 * 60)).toBe(60);
    expect(chooseInterval(72 * 60 + 1)).toBe(300);
    expect(chooseInterval(72 * 900)).toBe(900);
    expect(chooseInterval(33 * 3600)).toBe(3600);
    expect(chooseInterval(72 * 14400 + 1)).toBe(86400);
    expect(chooseInterval(10 * 365 * 86400)).toBe(86400);
  });
});
