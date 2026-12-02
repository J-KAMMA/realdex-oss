import { describe, expect, it } from "vitest";
import { agreedCall, rpc, setStableReadStore, noteRpcBusy, agreedAnswers, SWAP_TOPIC, agreedLogs, readV01Market, spotPrice, toCandles, tradeFromLog } from "./price-history";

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

describe("agreedAnswers", () => {
  it("asks a host that recently answered 429 last, so the spare answers in its place", async () => {
    const h = ["https://busy-a.example/", "https://busy-b.example/", "https://busy-c.example/"];
    noteRpcBusy(h[1]);
    const asked: string[] = [];
    expect(await agreedAnswers(h, async e => { asked.push(e); return "0x1"; }, v => v)).toEqual(["0x1", "0x1"]);
    expect(asked.sort()).toEqual([h[0], h[2]]);
  });
  it("asks a failed host again, with retries, when the spares could not make two answers", async () => {
    const h = ["https://flaky-a.example/", "https://flaky-b.example/", "https://flaky-c.example/"];
    const calls: string[] = [];
    const read = async (e: string, spareLeft: boolean) => { calls.push(e + (spareLeft ? "" : "!")); if (e === h[2]) throw new Error("429"); if (e === h[1] && spareLeft) throw new Error("timeout"); return "0x1"; };
    expect(await agreedAnswers(h, read, v => v)).toEqual(["0x1", "0x1"]);
    expect(calls).toContain(h[1] + "!");
  });
  it("treats two reverts as an agreed revert, and a revert against a value as divergence", async () => {
    const revert = () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 3, message: "execution reverted" } }), { status: 200 });
    const value = () => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x01" }), { status: 200 });
    const hosts = ["https://rv-a.example/", "https://rv-b.example/"];
    await expect(agreedCall(hosts, "0x" + "11".repeat(20), "0x", 1, (async () => revert()) as typeof fetch)).rejects.toThrow("V01_PRICE_RPC_REVERTED");
    await expect(agreedCall(hosts, "0x" + "11".repeat(20), "0x", 1, (async (url: string) => (url === hosts[0] ? revert() : value())) as typeof fetch)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
  it("still asks a busy host when it is needed for two answers", async () => {
    const h = ["https://busy-d.example/", "https://busy-e.example/"];
    noteRpcBusy(h[0]);
    expect(await agreedAnswers(h, async () => "0x1", v => v)).toEqual(["0x1", "0x1"]);
  });
  const hosts = ["https://a.example/", "https://b.example/", "https://c.example/"];
  const from = (answers: Record<string, string | Error>) => { const asked: string[] = []; return { asked, read: async (h: string) => { asked.push(h); const a = answers[h]; if (a instanceof Error) throw a; return a; } }; };
  it("asks only the first two hosts when both answer alike", async () => {
    const r = from({ [hosts[0]]: "0x1", [hosts[1]]: "0x1", [hosts[2]]: "0x1" });
    expect(await agreedAnswers(hosts, r.read, v => v)).toEqual(["0x1", "0x1"]);
    expect(r.asked.sort()).toEqual([hosts[0], hosts[1]]);
  });
  it("lets the spare stand in for a busy host", async () => {
    const r = from({ [hosts[0]]: "0x1", [hosts[1]]: new Error("429"), [hosts[2]]: "0x1" });
    expect(await agreedAnswers(hosts, r.read, v => v)).toEqual(["0x1", "0x1"]);
  });
  it("fails closed when two answers differ, even with a spare that agrees with one of them", async () => {
    await expect(agreedAnswers(hosts, from({ [hosts[0]]: "0x1", [hosts[1]]: "0x2", [hosts[2]]: "0x1" }).read, v => v)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
    await expect(agreedAnswers(hosts, from({ [hosts[0]]: new Error("429"), [hosts[1]]: "0x2", [hosts[2]]: "0x1" }).read, v => v)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
  it("fails closed with fewer than two answers, and needs both hosts of a two-host list", async () => {
    await expect(agreedAnswers(hosts, from({ [hosts[0]]: "0x1", [hosts[1]]: new Error("429"), [hosts[2]]: new Error("429") }).read, v => v)).rejects.toThrow("V01_PRICE_RPC_FAILED");
    await expect(agreedAnswers(hosts.slice(0, 2), from({ [hosts[0]]: "0x1", [hosts[1]]: new Error("429") }).read, v => v)).rejects.toThrow("V01_PRICE_RPC_FAILED");
    await expect(agreedAnswers([], async () => "0x1", v => v)).rejects.toThrow("V01_PRICE_RPC_FAILED");
  });
});

describe("stable reads", () => {
  const answer = (result: string) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  it("asks a host once for token0() across blocks, but asks again for a changing read", async () => {
    let calls = 0;
    const f = (async () => { calls++; return answer("0x000000000000000000000000833589fcd6edb6e08f4c7c32d4f71b54bda02913"); }) as unknown as typeof fetch;
    const token0 = { to: "0x1111111111111111111111111111111111111111", data: "0x0dfe1681" };
    await rpc("https://a.example", "eth_call", [token0, "0x10"], f);
    await rpc("https://a.example", "eth_call", [token0, "0x11"], f);
    expect(calls).toBe(1);
    await rpc("https://b.example", "eth_call", [token0, "0x11"], f);
    expect(calls).toBe(2);
    const liquidity = { to: token0.to, data: "0x1a686502" };
    await rpc("https://a.example", "eth_call", [liquidity, "0x10"], f);
    await rpc("https://a.example", "eth_call", [liquidity, "0x10"], f);
    expect(calls).toBe(4);
  });
  it("does not keep a zero getPool answer, so a pool created later is found", async () => {
    let calls = 0;
    const f = (async () => { calls++; return answer("0x" + "0".repeat(64)); }) as unknown as typeof fetch;
    const getPool = { to: "0x2222222222222222222222222222222222222222", data: "0x1698ee82" + "0".repeat(192) };
    await rpc("https://a.example", "eth_call", [getPool, "latest"], f);
    await rpc("https://a.example", "eth_call", [getPool, "latest"], f);
    expect(calls).toBe(2);
  });
  it("keeps answers apart for different fetch functions", async () => {
    let calls = 0;
    const make = () => (async () => { calls++; return answer("0x2105"); }) as unknown as typeof fetch;
    await rpc("https://a.example", "eth_chainId", [], make());
    await rpc("https://a.example", "eth_chainId", [], make());
    expect(calls).toBe(2);
  });
});

describe("stable read store", () => {
  const answer = (result: string) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), { status: 200 });
  it("answers from the store after a reload, saves new answers, and ignores damaged or expired rows", async () => {
    const real = globalThis.fetch;
    let calls = 0; let saved = "";
    globalThis.fetch = (async () => { calls++; return answer("0x2105"); }) as unknown as typeof fetch;
    try {
      const now = Date.now();
      setStableReadStore({ load: () => JSON.stringify([["https://s.example|chainId", "0xa4b1", now + 60_000], ["https://t.example|chainId", "0x1", now - 1], ["bad"], ["https://u.example|chainId", "<script>", now + 60_000]]), save: text => { saved = text; } });
      expect(await rpc("https://s.example", "eth_chainId", [])).toBe("0xa4b1");
      expect(calls).toBe(0);
      expect(await rpc("https://t.example", "eth_chainId", [])).toBe("0x2105");
      expect(await rpc("https://u.example", "eth_chainId", [])).toBe("0x2105");
      expect(calls).toBe(2);
      await new Promise(r => setTimeout(r, 1_100));
      const rows = JSON.parse(saved) as [string, string, number][];
      expect(rows.map(r => r[0]).sort()).toEqual(["https://s.example|chainId", "https://t.example|chainId", "https://u.example|chainId"]);
      setStableReadStore({ load: () => "{not json", save: () => {} });
      expect(await rpc("https://v.example", "eth_chainId", [])).toBe("0x2105");
    } finally { setStableReadStore(null); globalThis.fetch = real; }
  });
  it("is not used with a fetch passed in by the caller", async () => {
    let loads = 0; let calls = 0;
    setStableReadStore({ load: () => { loads++; return "[]"; }, save: () => {} });
    try { await rpc("https://w.example", "eth_chainId", [], (async () => { calls++; return answer("0x1"); }) as unknown as typeof fetch); }
    finally { setStableReadStore(null); }
    expect(loads).toBe(0); expect(calls).toBe(1);
  });
});
