import { describe, expect, it } from "vitest";
import { SWAP_TOPIC, agreedLogs, readV01Market, spotPrice, toCandles, tradeFromLog } from "./price-history";

const AMBR = "0x5e3b07b3D6c6A8F77803735cE7c2D0e86Bb7079D";
const JADE = "0xccdC2882207e499dB5a881E2f52EFf058D545E3f";
const POOL = "0x9d9968C0e656C6375aBb571a74Cc38fBeA491275";
const pad = (value: bigint | string) => (typeof value === "string" ? value.slice(2).toLowerCase() : value.toString(16)).padStart(64, "0");
const e18 = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 12n;
const log = (block: number, tokenIn: string, amountIn: number, amountOut: number, index = 0) => ({
  blockNumber: "0x" + block.toString(16), logIndex: "0x" + index.toString(16), transactionHash: "0x" + pad(BigInt(block * 10 + index)),
  topics: [SWAP_TOPIC, "0x" + pad(AMBR), "0x" + pad(tokenIn), "0x" + pad(AMBR)], data: "0x" + pad(e18(amountIn)) + pad(e18(amountOut)),
});

describe("v0.1 price history", () => {
  it("prices both directions in JADE per AMBR and dates blocks from the head", () => {
    const sell = tradeFromLog(log(90, AMBR, 2, 4), AMBR, JADE, 100, 1_000)!;
    expect(sell).toMatchObject({ side: "sell", price: 2, volumeAmbr: 2, time: 980 });
    const buy = tradeFromLog(log(100, JADE, 6, 2), AMBR, JADE, 100, 1_000)!;
    expect(buy).toMatchObject({ side: "buy", price: 3, volumeAmbr: 2, time: 1_000 });
  });

  it("ignores removed, foreign-token, zero and malformed logs", () => {
    expect(tradeFromLog({ ...log(1, AMBR, 1, 1), removed: true }, AMBR, JADE, 1, 1)).toBeNull();
    expect(tradeFromLog(log(1, POOL, 1, 1), AMBR, JADE, 1, 1)).toBeNull();
    expect(tradeFromLog(log(1, AMBR, 0, 1), AMBR, JADE, 1, 1)).toBeNull();
    expect(tradeFromLog({ ...log(1, AMBR, 1, 1), data: "0x12" }, AMBR, JADE, 1, 1)).toBeNull();
  });

  it("accepts only identical log sets from every reader", () => {
    const a = [log(2, AMBR, 1, 2), log(1, JADE, 2, 1)];
    expect(agreedLogs([a, [...a].reverse()]).map(l => l.blockNumber)).toEqual(["0x1", "0x2"]);
    expect(() => agreedLogs([a, a.slice(1)])).toThrow("V01_PRICE_RPC_DIVERGENCE");
    expect(() => agreedLogs([a, [a[0], { ...a[1], data: "0x" + pad(1n) + pad(1n) }]])).toThrow("V01_PRICE_RPC_DIVERGENCE");
  });

  it("builds continuous OHLC candles", () => {
    const t = (time: number, price: number) => ({ block: 0, logIndex: 0, tx: "", time, price, volumeAmbr: 1, side: "buy" as const });
    expect(toCandles([t(0, 2), t(30, 3), t(59, 1), t(61, 2)], 60)).toEqual([
      { time: 0, open: 2, high: 3, low: 1, close: 1, volume: 3 },
      { time: 60, open: 1, high: 2, low: 1, close: 2, volume: 1 },
    ]);
  });

  it("derives the spot price from reserves with token0 as the lower address", () => {
    const reserves = "0x" + pad(e18(100)) + pad(e18(250)) + pad(0n);
    // AMBR (0x5e…) < JADE (0xcc…), so reserve0 is AMBR.
    expect(spotPrice(reserves, AMBR, JADE)).toBe(2.5);
    expect(spotPrice("0x" + pad(0n) + pad(1n), AMBR, JADE)).toBeNull();
  });

  it("fails closed when the two hosts disagree", async () => {
    const make = (logs: unknown[]): typeof fetch => (async (_url: string, init: RequestInit) => {
      const { method } = JSON.parse(String(init.body));
      const result = method === "eth_blockNumber" ? "0x64" : method === "eth_getBlockByNumber" ? { timestamp: "0x3e8" } : method === "eth_getLogs" ? logs : "0x" + pad(e18(1)) + pad(e18(2)) + pad(0n);
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }));
    }) as unknown as typeof fetch;
    const one = make([log(90, AMBR, 1, 2)]), other = make([]);
    let calls = 0;
    const split: typeof fetch = ((url: string, init: RequestInit) => (calls++, url.includes("a.example") ? one(url, init) : other(url, init))) as unknown as typeof fetch;
    await expect(readV01Market({ endpoints: ["https://a.example/", "https://b.example/"], pool: POOL, ambr: AMBR, jade: JADE, fetchImpl: split })).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
    const same = await readV01Market({ endpoints: ["https://a.example/", "https://b.example/"], pool: POOL, ambr: AMBR, jade: JADE, fetchImpl: one });
    expect(same.trades).toHaveLength(1);
    expect(same.lastPrice).toBe(2);
    expect(calls).toBeGreaterThan(0);
  });
});
