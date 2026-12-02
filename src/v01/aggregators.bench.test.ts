import { it } from "vitest";
import { writeFileSync } from "node:fs";
import { liveV2Readers } from "./v2-route";
import { parseMarketList } from "./uniswap-v2-market";
import { parseV3Venues } from "./v3-route";
import { parseSolidlyVenues } from "./solidly-route";
import { parsePsmVenues } from "./psm-route";
import { NATIVE_TOKEN, liveGasPriceReader, planCrosschain } from "./crosschain";
import { hintedRoute, kyberRouteHints } from "./route-hints";
import { parseDodoVenues } from "./dodo-route";
import dodoVenuesExample from "./dodo-venues.example.json";
import marketListExample from "./market-list.example.json";
import v3VenuesExample from "./v3-venues.example.json";
import solidlyVenuesExample from "./solidly-venues.example.json";
import { parseWoofiVenues } from "./woofi-route";
import woofiVenuesExample from "./woofi-venues.example.json";
import psmVenuesExample from "./psm-venues.example.json";
import { parseV4Venues } from "./v4-route";
import v4VenuesExample from "./v4-venues.example.json";

// Live comparison against keyless aggregator quotes. Run only with BENCH=1 (it calls public hosts).
// Every number is the quoted amount out before gas, for the same trade, read within a few seconds.
const MARKETS = parseMarketList(marketListExample), V3 = parseV3Venues(v3VenuesExample), SOLIDLY = parseSolidlyVenues(solidlyVenuesExample);
// BENCH_NO_WOOFI=1 leaves WOOFi out of both RealDEX paths, for before/after runs.
const WOOFI = process.env.BENCH_NO_WOOFI === "1" ? [] : parseWoofiVenues(woofiVenuesExample);
// BENCH_NO_PSM=1 leaves the Sky LitePSM out of the planner and the hints, for before/after runs.
const PSM = process.env.BENCH_NO_PSM === "1" ? [] : parsePsmVenues(psmVenuesExample);
const ME = "0x000000000000000000000000000000000000dEaD";
// BENCH_NO_V4=1 leaves Uniswap V4 pools out of both searches, for before/after runs.
const V4 = process.env.BENCH_NO_V4 === "1" ? [] : parseV4Venues(v4VenuesExample);
// Public hosts are noisy, so every path also reports how many reads it asked for: "Reads" counts each agreed read (chain id, head, call), "Rpc" counts the JSON-RPC requests that left the machine.
let reads = 0, rpcPosts = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => { if (init?.method === "POST") rpcPosts++; return realFetch(input, init); }) as typeof fetch;
const counted = (r: ReturnType<typeof liveV2Readers>): ReturnType<typeof liveV2Readers> => ({ ...r, chainId: (x) => { reads++; return r.chainId(x); }, head: (x) => { reads++; return r.head(x); }, call: (x, to, data, block) => { reads++; return r.call(x, to, data, block); } });
// BENCH_NO_DODO=1 leaves DODO V2 pools out of both searches, for before/after runs.
const DODO = process.env.BENCH_NO_DODO === "1" ? [] : parseDodoVenues(dodoVenuesExample);
const N = NATIVE_TOKEN;
const W: Record<number, string> = { 1: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", 10: "0x4200000000000000000000000000000000000006", 137: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", 8453: "0x4200000000000000000000000000000000000006", 42161: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", 43114: "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7" };
const USDC: Record<number, string> = { 1: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", 10: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", 137: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", 8453: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", 42161: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", 43114: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E" };
type Trade = { name: string; chainId: number; tokenIn: string; tokenOut: string; amountIn: bigint; dIn: number };
const e = (n: number, d: number) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(d - 6);
const TRADES: Trade[] = [
  /* BENCH_ONLY narrows the trades by name (a "|" lists several). BENCH_NO_SOLIDLY=1 leaves Solidly and Slipstream venues out of the cross-chain planner, for before/after runs. */
  { name: "Base ETH>USDC 0.1", chainId: 8453, tokenIn: N, tokenOut: USDC[8453], amountIn: e(0.1, 18), dIn: 18 },
  { name: "Base ETH>USDC 1", chainId: 8453, tokenIn: N, tokenOut: USDC[8453], amountIn: e(1, 18), dIn: 18 },
  { name: "Base ETH>USDC 10", chainId: 8453, tokenIn: N, tokenOut: USDC[8453], amountIn: e(10, 18), dIn: 18 },
  { name: "Base USDC>WETH 1k", chainId: 8453, tokenIn: USDC[8453], tokenOut: W[8453], amountIn: e(1000, 6), dIn: 6 },
  { name: "Base USDC>WETH 100k", chainId: 8453, tokenIn: USDC[8453], tokenOut: W[8453], amountIn: e(100000, 6), dIn: 6 },
  { name: "Base ETH>DEGEN 0.5", chainId: 8453, tokenIn: N, tokenOut: "0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed", amountIn: e(0.5, 18), dIn: 18 },
  { name: "Base cbBTC>USDC 0.1", chainId: 8453, tokenIn: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", tokenOut: USDC[8453], amountIn: e(0.1, 8), dIn: 8 },
  { name: "Base AERO>USDC 1k", chainId: 8453, tokenIn: "0x940181a94A35A4569E4529A3CDfB74e38FD98631", tokenOut: USDC[8453], amountIn: e(1000, 18), dIn: 18 },
  { name: "Arb ETH>USDC 1", chainId: 42161, tokenIn: N, tokenOut: USDC[42161], amountIn: e(1, 18), dIn: 18 },
  { name: "Arb ETH>USDC 10", chainId: 42161, tokenIn: N, tokenOut: USDC[42161], amountIn: e(10, 18), dIn: 18 },
  { name: "Arb USDC>ARB 1k", chainId: 42161, tokenIn: USDC[42161], tokenOut: "0x912CE59144191C1204E64559FE8253a0e49E6548", amountIn: e(1000, 6), dIn: 6 },
  { name: "Eth ETH>USDC 1", chainId: 1, tokenIn: N, tokenOut: USDC[1], amountIn: e(1, 18), dIn: 18 },
  { name: "Eth ETH>USDC 50", chainId: 1, tokenIn: N, tokenOut: USDC[1], amountIn: e(50, 18), dIn: 18 },
  { name: "Eth USDC>USDT 10k", chainId: 1, tokenIn: USDC[1], tokenOut: "0xdAC17F958D2ee523a2206206994597C13D831ec7", amountIn: e(10000, 6), dIn: 6 },
  { name: "Eth USDC>DAI 10k", chainId: 1, tokenIn: USDC[1], tokenOut: "0x6B175474E89094C44Da98b954EedeAC495271d0F", amountIn: e(10000, 6), dIn: 6 },
  { name: "OP ETH>USDC 1", chainId: 10, tokenIn: N, tokenOut: USDC[10], amountIn: e(1, 18), dIn: 18 },
  { name: "Polygon POL>USDC 1k", chainId: 137, tokenIn: N, tokenOut: USDC[137], amountIn: e(1000, 18), dIn: 18 },
  { name: "Avax AVAX>USDC 100", chainId: 43114, tokenIn: N, tokenOut: USDC[43114], amountIn: e(100, 18), dIn: 18 },
];
const KYBER: Record<number, string> = { 1: "ethereum", 10: "optimism", 137: "polygon", 8453: "base", 42161: "arbitrum", 43114: "avalanche" };
const KN = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE";
const asK = (t: string) => (t === N ? KN : t);
const get = async (url: string, init?: RequestInit) => { const r = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }); if (!r.ok) throw new Error(String(r.status)); return r.json() as Promise<any>; };
// Private market makers (RFQ, proprietary AMMs): their prices come signed off chain, which RealDEX does not use.
// "kyberPublic" asks Kyber for public pools only, the like-for-like comparison.
const PRIVATE = /prop|pmm|rfq|hanji|native|bebop|lunarbase|hashflow|clipper|swaap|kyber-pmm|limit-order|dexalot|tokka|mx-trading|om|0x-v2|1inch-v2/i;
let sourceCache: Record<number, string[]> = {};
const publicSources = async (chainId: number): Promise<string[]> => {
  if (sourceCache[chainId]) return sourceCache[chainId];
  const ids: string[] = [];
  for (let page = 1; page <= 5; page++) { const j = await get(`https://ks-setting.kyberswap.com/api/v1/dexes?chain=${KYBER[chainId]}&isEnabled=true&pageSize=100&page=${page}`); const list = (j.data?.dexes ?? []).map((d: any) => d.dexId as string); if (!list.length) break; ids.push(...list); }
  return (sourceCache[chainId] = ids.filter((id) => !PRIVATE.test(id)));
};
const quotes = {
  kyberPublic: async (t: Trade) => BigInt((await get(`https://aggregator-api.kyberswap.com/${KYBER[t.chainId]}/api/v1/routes?tokenIn=${asK(t.tokenIn)}&tokenOut=${t.tokenOut}&amountIn=${t.amountIn}&includedSources=${(await publicSources(t.chainId)).join(",")}`)).data.routeSummary.amountOut),
  kyber: async (t: Trade) => BigInt((await get(`https://aggregator-api.kyberswap.com/${KYBER[t.chainId]}/api/v1/routes?tokenIn=${asK(t.tokenIn)}&tokenOut=${t.tokenOut}&amountIn=${t.amountIn}`)).data.routeSummary.amountOut),
  paraswap: async (t: Trade, dOut: number) => BigInt((await get(`https://api.paraswap.io/prices?srcToken=${asK(t.tokenIn)}&destToken=${t.tokenOut}&amount=${t.amountIn}&srcDecimals=${t.dIn}&destDecimals=${dOut}&network=${t.chainId}&side=SELL&version=6.2`)).priceRoute.destAmount),
  lifi: async (t: Trade) => BigInt((await get(`https://li.quest/v1/quote?fromChain=${t.chainId}&toChain=${t.chainId}&fromToken=${t.tokenIn === N ? "0x0000000000000000000000000000000000000000" : t.tokenIn}&toToken=${t.tokenOut}&fromAmount=${t.amountIn}&fromAddress=${ME}`)).estimate.toAmount),
};
const decimalsOf = async (chainId: number, token: string): Promise<number> => {
  const readers = liveV2Readers();
  const rpcs = V3.find((v) => v.chainId === chainId)!.rpcs as string[];
  const head = await readers.head(rpcs);
  return Number(BigInt(await readers.call(rpcs, token, "0x313ce567", head)));
};
const bps = (a: bigint, b: bigint) => (b === 0n ? NaN : Number(((a - b) * 1_000_000n) / b) / 100);

it.skipIf(process.env.BENCH !== "1")("compares RealDEX with keyless aggregators", { timeout: 1_800_000 }, async () => {
  const rows: Record<string, unknown>[] = [];
  const hints = kyberRouteHints();
  for (const t of TRADES.filter((x) => !process.env.BENCH_ONLY || process.env.BENCH_ONLY.split("|").some((n) => x.name.includes(n)))) {
    const row: Record<string, unknown> = { trade: t.name };
    const dOut = await decimalsOf(t.chainId, t.tokenOut).catch(() => 18);
    const take = async (name: string, f: () => Promise<bigint>) => { const t0 = Date.now(), r0 = reads, p0 = rpcPosts; try { row[name] = (await f()).toString(); } catch (err) { row[name] = "ERR " + String((err as Error).message).slice(0, 40); } row[name + "Ms"] = Date.now() - t0; if (name.startsWith("realdex")) { row[name + "Reads"] = reads - r0; row[name + "Rpc"] = rpcPosts - p0; } };
    await take("realdexCross", async () => {
      const plan = await planCrosschain({ from: { chainId: t.chainId, token: t.tokenIn, amount: t.amountIn }, to: { chainId: t.chainId, token: t.tokenOut }, recipient: ME, account: ME, v2Markets: MARKETS, v3Venues: V3, ...(process.env.BENCH_NO_SOLIDLY === "1" ? {} : { solidlyVenues: SOLIDLY }), woofiVenues: WOOFI, ...(DODO.length ? { dodoVenues: DODO } : {}), psmVenues: PSM, ...(V4.length ? { v4Venues: V4 } : {}), readers: counted(liveV2Readers()), readGasPrice: liveGasPriceReader(), slippageBps: 50, nowSeconds: Math.floor(Date.now() / 1000), routeHints: hints, hintParallel: process.env.BENCH_HINT === "parallel" });
      const best = plan.candidates.map((c) => c.expectedOut).sort((a, b) => (a > b ? -1 : 1))[0];
      if (best === undefined) throw new Error(plan.rejections[0]?.code ?? "none");
      return best;
    });
    await take("realdexSwap", async () => {
      const tin = t.tokenIn === N ? W[t.chainId] : t.tokenIn;
      const routes = await hintedRoute(hints, MARKETS, V3, tin, t.tokenOut, t.amountIn, counted(liveV2Readers()), t.chainId, [], SOLIDLY, WOOFI, { parallel: process.env.BENCH_HINT === "parallel", v4Venues: V4 }, DODO.length ? { venues: DODO, trader: ME } : undefined, PSM);
      if (!routes.length) throw new Error("none");
      return routes[0].amountOut;
    });
    await take("kyber", () => quotes.kyber(t));
    await take("kyberPublic", () => quotes.kyberPublic(t));
    await take("paraswap", () => quotes.paraswap(t, dOut));
    await take("lifi", () => quotes.lifi(t));
    const ours = [row.realdexCross, row.realdexSwap].filter((v): v is string => typeof v === "string" && !v.startsWith("ERR")).map(BigInt).sort((a, b) => (a > b ? -1 : 1))[0];
    const theirs = (["kyber", "paraswap", "lifi"] as const).map((k) => row[k]).filter((v): v is string => typeof v === "string" && !v.startsWith("ERR")).map(BigInt).sort((a, b) => (a > b ? -1 : 1))[0];
    row.gapBps = ours !== undefined && theirs !== undefined ? bps(ours, theirs) : null;
    const pub = typeof row.kyberPublic === "string" && !row.kyberPublic.startsWith("ERR") ? BigInt(row.kyberPublic) : undefined;
    const cross = typeof row.realdexCross === "string" && !row.realdexCross.startsWith("ERR") ? BigInt(row.realdexCross) : undefined;
    row.gapCrossBps = cross !== undefined && theirs !== undefined ? bps(cross, theirs) : null;
    row.gapPublicBps = ours !== undefined && pub !== undefined ? bps(ours, pub) : null;
    rows.push(row);
    console.log("ROW", JSON.stringify(row));
  }
  writeFileSync(process.env.OUT ?? "/tmp/aggregators.json", JSON.stringify(rows, null, 2));
});
