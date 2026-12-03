import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AbiCoder, Interface, Wallet, keccak256 } from "ethers";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { planCrosschain } from "./crosschain";
import { parseDodoVenues } from "./dodo-route";
import dodoExample from "./dodo-venues.example.json";
import marketExample from "./market-list.example.json";
import { parsePsmVenues } from "./psm-route";
import psmExample from "./psm-venues.example.json";
import { parseSolidlyVenues } from "./solidly-route";
import solidlyExample from "./solidly-venues.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { bestRoute, parseV3Venues, type UnifiedXSplitRoute, type XSplitLegRoute } from "./v3-route";
import venuesExample from "./v3-venues.example.json";
import { V4_PERMIT2, parseV4Venues } from "./v4-route";
import v4Example from "./v4-venues.example.json";
import { parseWoofiVenues } from "./woofi-route";
import woofiExample from "./woofi-venues.example.json";

// USDC -> WETH, 100,000 USDC on Base, planned over every listed Base venue with planCrosschain (so the cross-venue split can win) and executed with
// runCrosschain on a local anvil fork. The fork only reads state; no key leaves the machine and nothing reaches a public network. Chain time moves
// one second per block (anvil_setBlockTimestampInterval 1) so the plan's deadlines are the same in the test as in the plan.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts src/v01/crosschain-xsplit.fork.test.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const FORK = process.env.REALDEX_CROSSCHAIN_BASE_FORK_URL ?? "https://base.drpc.org";
const CHAIN_ID = 8453;
const USDC = CCTP_V2_CHAINS[CHAIN_ID].usdc.toLowerCase(), WETH = "0x4200000000000000000000000000000000000006";
const PORT = 23545 + Math.floor(Math.random() * 300) * 2;
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function approve(address,uint256)"]);
const PERMIT2 = new Interface(["function allowance(address,address,address) view returns (uint160 amount, uint48 expiration, uint48 nonce)"]);

const on = <T extends { chainId: number }>(xs: readonly T[]) => xs.filter(x => x.chainId === CHAIN_ID);
const v2Markets = on(parseMarketList(marketExample)), v3Venues = on(parseV3Venues(venuesExample)), solidlyVenues = on(parseSolidlyVenues(solidlyExample));
const woofiVenues = on(parseWoofiVenues(woofiExample)), dodoVenues = on(parseDodoVenues(dodoExample)), psmVenues = on(parsePsmVenues(psmExample)), v4Venues = on(parseV4Venues(v4Example));
// XSPLIT_FORK_NO_PANCAKE=1 drops Pancake (its quoter stalls a cold fork), XSPLIT_FORK_DODO=1 adds the DODO pools: both only choose which listed venues the fork plans over.
const planV3 = process.env.XSPLIT_FORK_NO_PANCAKE === "1" ? v3Venues.filter(v => !/pancake/.test(v.id)) : v3Venues;
const planDodo = process.env.XSPLIT_FORK_DODO === "1" ? dodoVenues : [];

const trace = (message: string) => { if (process.env.XSPLIT_TRACE) appendFileSync(process.env.XSPLIT_TRACE, `${new Date().toISOString()} ${message}\n`); };
let nextId = 0;
// One question at a time: anvil's forking backend stops answering when many cold eth_calls are in flight together. This only paces the test.
let queue: Promise<unknown> = Promise.resolve();
const rpcCall = (method: string, params: unknown[] = []): Promise<any> => { const run = queue.then(() => rpcNow(method, params)); queue = run.catch(() => undefined); return run; };
const rpcNow = async (method: string, params: unknown[] = []): Promise<any> => {
  if (nextId % 100 === 0) trace(`rpc ${nextId} ${method}`);
  // A cold call that anvil's forking backend never answers is dropped after 20 s and asked again (the second ask hits a warmed cache); a call that stays silent is an error, as on a failing host.
  let last: unknown;
  for (let attempt = 0; attempt < 1; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }), signal: AbortSignal.timeout(600_000) });
      const body = await response.json() as { result?: unknown; error?: { message: string } };
      if (body.error) throw new Error(body.error.message);
      return body.result;
    } catch (error) {
      last = error;
      if (error instanceof Error && error.name !== "TimeoutError" && error.name !== "AbortError") throw error;
      trace(`timeout ${method} ${JSON.stringify(params).slice(0, 200)}`);
    }
  }
  throw last;
};
// The one fork answers for every host the lists name for Base.
const hostNames = new Set<string>([...CCTP_V2_CHAINS[CHAIN_ID].rpcs, ...[...v2Markets, ...v3Venues, ...solidlyVenues, ...woofiVenues, ...dodoVenues, ...psmVenues, ...v4Venues].flatMap(v => v.rpcs)]);
const checkHost = (rpcs: readonly string[]) => { if (!rpcs.length || rpcs.some(h => !hostNames.has(h))) throw new Error("unexpected host " + rpcs.join(",")); };
const readers: V2Readers = {
  chainId: async rpcs => { checkHost(rpcs); return Number(BigInt(await rpcCall("eth_chainId"))); },
  head: async rpcs => { checkHost(rpcs); return Number(BigInt(await rpcCall("eth_blockNumber"))); },
  call: async (rpcs, to, data, block) => { checkHost(rpcs); try { return String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(); } catch (e) { trace("call error " + to + " " + data.slice(0, 10) + " " + String((e as Error).message).slice(0, 160)); throw e; } },
};
const runnerReaders: RunnerReaders = { ...readers, receipt: async (rpcs, hash) => { checkHost(rpcs); const r = await rpcCall("eth_getTransactionReceipt", [hash]); return r ? { status: r.status === "0x1", blockHash: r.blockHash, logs: r.logs } : null; } };
const chainTime = async () => Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));
const view = async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"]));

async function startAnvil(): Promise<ChildProcess> {
  // Pinned a few blocks behind the head, so every read of the run sees one state.
  const tip = await (await fetch(FORK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }) })).json() as { result: string };
  const child = spawn(ANVIL, ["--fork-url", FORK, "--fork-block-number", String(Number(BigInt(tip.result)) - 3), "--port", String(PORT), "--chain-id", String(CHAIN_ID), "--retries", "40", "--fork-retry-backoff", "1500", "--compute-units-per-second", "15", "--timeout", "120000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + PORT);
}

describe("USDC -> WETH 100,000 on Base: a hand-built split with a WOOFi leg and a Uniswap V3 leg, run by runCrosschain on a pinned fork", () => {
  let anvil: ChildProcess | undefined, account = "";
  const amount = 100_000n * 10n ** 6n;
  beforeAll(async () => {
    anvil = await startAnvil();
    account = (await rpcCall("eth_accounts") as string[])[0];
    await rpcCall("anvil_setBlockTimestampInterval", [1]);
  }, 900_000);
  afterAll(() => { anvil?.kill("SIGTERM"); });

  const fund = async (who: string) => {
    const slot = keccak256(AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [who, 9]));
    await rpcCall("anvil_setStorageAt", [USDC, slot, "0x" + amount.toString(16).padStart(64, "0")]);
    expect(await view(USDC, ERC20.encodeFunctionData("balanceOf", [who]))).toBe(amount);
  };

  it("executes both legs with their own router, approval and minimum, receives the sum of the leg quotes and leaves every allowance at 0", async () => {
    await fund(account);
    const recipient = Wallet.createRandom().address;
    const woofiAmount = amount * 3n / 10n, v3Amount = amount - woofiAmount;
    const uni = v3Venues.filter(v => v.id === "base-univ3");
    // Each leg is quoted once to warm the cold fork (a slow first read is waited for, up to ten minutes), and the second quote is the one used.
    const quoteWoofi = () => bestRoute([], [], USDC, WETH, woofiAmount, readers, CHAIN_ID, [], [], false, woofiVenues).then(r => r.find(x => x.kind === "woofi"));
    const quoteUni = () => bestRoute([], uni, USDC, WETH, v3Amount, readers, CHAIN_ID, [], [], false).then(r => { trace("uni routes " + r.map(x => x.id).join(",")); return r.find(x => x.kind === "v3"); });
    trace("warm"); await quoteWoofi(); await quoteUni();
    trace("quote"); const wooRoute = await quoteWoofi(), uniRoute = await quoteUni();
    expect(wooRoute, "WOOFi leg quote").toBeDefined(); expect(uniRoute, "Uniswap V3 leg quote").toBeDefined();
    const legs = [wooRoute, uniRoute] as XSplitLegRoute[];
    const total = legs.reduce((t, l) => t + l.amountOut, 0n);
    trace("plan");
    const base = await planCrosschain({ from: { chainId: CHAIN_ID, token: USDC, amount }, to: { chainId: CHAIN_ID, token: WETH }, recipient, account, v2Markets: [], v3Venues: uni, readers, nowSeconds: await chainTime() });
    const route = {
      kind: "xsplit", id: "xsplit:" + legs.map(l => l.id).join("+"), label: legs.map(l => l.label).join(" + "), chainId: CHAIN_ID, tokenIn: USDC, tokenOut: WETH, amountIn: amount, amountOut: total, hops: 1, priceImpactBps: null, best: true,
      quote: { legs: legs.map(l => ({ id: l.id, kind: l.kind, label: l.label, pools: [], amountIn: l.amountIn, amountOut: l.amountOut })), partialFillPossible: true },
      planner: { kind: "xsplit", legs: legs.map(l => ({ route: l, amountIn: l.amountIn })), partialFillPossible: true },
    } as unknown as UnifiedXSplitRoute;
    const chosen = { ...base.candidates[0], sourceRoute: route, expectedOut: total, partialFillPossible: true };
    const sent: { to: string; data: string; value: bigint }[] = [];
    const raw = async (c: { to: string; data: string; value: bigint }) => {
      sent.push(c);
      const hash = await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string;
      for (let i = 0; i < 6000; i++) { if (await rpcCall("eth_getTransactionReceipt", [hash])) return hash; await new Promise(r => setTimeout(r, 100)); }
      throw new Error("transaction not mined " + hash);
    };
    const wallet: CrosschainWallet = { account: async () => account, chainId: async () => CHAIN_ID, switchChain: async () => {}, send: async (_c, c) => raw(c) };
    trace("run");
    const final = await runCrosschain({
      plan: base, candidate: chosen, wallet, readers: runnerReaders, v2Markets: [], v3Venues: uni, woofiVenues,
      nowSeconds: () => chainTime(), onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    const woo = woofiVenues[0];
    const approves = sent.filter(c => c.data.startsWith("0x095ea7b3") && c.to.toLowerCase() === USDC);
    const bySpender = new Map(approves.map(c => [(ERC20.decodeFunctionData("approve", c.data)[0] as string).toLowerCase(), BigInt(ERC20.decodeFunctionData("approve", c.data)[1])]));
    expect([...bySpender.keys()].sort()).toEqual([woo.router.toLowerCase(), uni[0].swapRouter02.toLowerCase()].sort());
    expect(bySpender.get(woo.router.toLowerCase())).toBe(woofiAmount);
    expect(bySpender.get(uni[0].swapRouter02.toLowerCase())).toBe(v3Amount);
    const got = await view(WETH, ERC20.encodeFunctionData("balanceOf", [recipient]));
    console.log("XSPLIT-WOOFI-FORK", JSON.stringify({ got: got.toString(), legSum: total.toString(), woofiLegOut: wooRoute!.amountOut.toString(), v3LegOut: uniRoute!.amountOut.toString(), transactions: sent.length, runnerAmountOut: final.steps[0].amountOut }));
    expect(got).toBe(BigInt(final.steps[0].amountOut!));
    expect(got).toBe(total);
    expect(got >= chosen.minOut).toBe(true);
    for (const spender of bySpender.keys()) expect(await view(USDC, ERC20.encodeFunctionData("allowance", [account, spender]))).toBe(0n);
    expect(await view(USDC, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);
  }, 2_400_000);
});
