import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Interface, Wallet } from "ethers";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { NATIVE_TOKEN, planCrosschain, type CrosschainPlan } from "./crosschain";
import marketExample from "./market-list.example.json";
import { parseSolidlyVenues, type SolidlySlipstreamSpec, type SolidlyVenueSpec } from "./solidly-route";
import solidlyExample from "./solidly-venues.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { parseV3Venues } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// ETH -> USDC on local anvil forks of Base and Optimism mainnet, planned through planCrosschain and
// executed through runCrosschain, once for each Slipstream deployment of Aerodrome (Base) and
// Velodrome (Optimism) that the venue list carries. The forks only read state; no key leaves the
// machine and nothing reaches a public network.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const FORK_URL: Record<number, string> = { 8453: process.env.REALDEX_CROSSCHAIN_BASE_FORK_URL ?? "https://mainnet.base.org", 10: process.env.REALDEX_CROSSCHAIN_OP_FORK_URL ?? "https://mainnet.optimism.io" };
const PORT0 = 22545 + Math.floor(Math.random() * 300) * 2;
const WETH = "0x4200000000000000000000000000000000000006"; // WETH on both chains
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
const lc = (s: string) => s.toLowerCase();

let nextId = 0;
function makeFork(chainId: number, port: number) {
  const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(`http://127.0.0.1:${port}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
    const body = await response.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const v2Markets = parseMarketList(marketExample).filter(m => m.chainId === chainId);
  const v3Venues = parseV3Venues(venuesExample).filter(v => v.chainId === chainId);
  const solidly = parseSolidlyVenues(solidlyExample).filter(v => v.chainId === chainId);
  // The one fork answers for every host the lists name for its chain.
  const names = new Set<string>([...CCTP_V2_CHAINS[chainId].rpcs, ...v2Markets.flatMap(m => m.rpcs), ...v3Venues.flatMap(v => v.rpcs), ...solidly.flatMap(v => v.rpcs)]);
  const check = (rpcs: readonly string[]) => { if (!rpcs.length || rpcs.some(h => !names.has(h))) throw new Error("unexpected host " + rpcs.join(",")); };
  const readers: V2Readers = {
    chainId: async rpcs => { check(rpcs); return Number(BigInt(await rpcCall("eth_chainId"))); },
    head: async rpcs => { check(rpcs); return Number(BigInt(await rpcCall("eth_blockNumber"))); },
    call: async (rpcs, to, data, block) => { check(rpcs); return String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(); },
  };
  const runnerReaders: RunnerReaders = { ...readers, receipt: async (rpcs, hash) => { check(rpcs); const r = await rpcCall("eth_getTransactionReceipt", [hash]); return r ? { status: r.status === "0x1", blockHash: r.blockHash, logs: r.logs } : null; } };
  return {
    chainId, rpcCall, v2Markets, v3Venues, solidly, readers, runnerReaders, usdc: CCTP_V2_CHAINS[chainId].usdc,
    chainTime: async () => Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp)),
    view: async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"])),
    process: undefined as ChildProcess | undefined, account: "",
    async start() {
      const child = spawn(ANVIL, ["--fork-url", FORK_URL[chainId], "--port", String(port), "--chain-id", String(chainId), "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
      this.process = child;
      for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); break; } catch { await new Promise(r => setTimeout(r, 300)); } }
      this.account = (await rpcCall("eth_accounts") as string[])[0];
      // Chain time moves one second per block, not with the wall clock: a deadline built from an idle fork's old latest block would be stale when mined.
      await rpcCall("anvil_setBlockTimestampInterval", [1]);
    },
  };
}
type Fork = ReturnType<typeof makeFork>;

/** Plans ETH -> USDC on the fork with the given venues and runs the first candidate; returns the plan, the calls sent and the final state. */
async function planAndRun(f: Fork, lists: { v2: Fork["v2Markets"]; v3: Fork["v3Venues"]; solidly: SolidlyVenueSpec[] }, amount: bigint, pick?: SolidlySlipstreamSpec) {
  const recipient = Wallet.createRandom().address;
  const plan: CrosschainPlan = await planCrosschain({ from: { chainId: f.chainId, token: NATIVE_TOKEN, amount }, to: { chainId: f.chainId, token: f.usdc }, recipient, account: f.account, v2Markets: lists.v2, v3Venues: lists.v3, solidlyVenues: lists.solidly, readers: f.readers, nowSeconds: await f.chainTime() });
  expect(plan.rejections).toEqual([]);
  // With `pick`, the best candidate that swaps through that Slipstream deployment (a classic pool of the same venue may lead).
  const chosen = pick ? plan.candidates.find(c => c.sourceRoute?.kind === "solidly" && c.sourceRoute.planner.routes.some(l => l.tickSpacing !== undefined && lc(l.factory) === lc(pick.factory)))! : plan.candidates[0];
  expect(chosen).toBeDefined();
  const sent: { to: string; data: string; value: bigint }[] = [];
  const wallet: CrosschainWallet = {
    account: async () => f.account, chainId: async () => f.chainId, switchChain: async () => {},
    send: async (_chainId, c) => { sent.push(c); return await f.rpcCall("eth_sendTransaction", [{ from: f.account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string; },
  };
  const final = await runCrosschain({
    plan, candidate: chosen, wallet, readers: f.runnerReaders, v2Markets: lists.v2, v3Venues: lists.v3, solidlyVenues: lists.solidly,
    nowSeconds: () => f.chainTime(),
    onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
  });
  return { plan, chosen, sent, final, recipient };
}

/** The checks every run must pass: wrap, one approval of exactly amountIn to the Slipstream router, one swap on it, nothing left over. */
async function expectSlipstreamRun(f: Fork, run: Awaited<ReturnType<typeof planAndRun>>, spec: SolidlySlipstreamSpec, amount: bigint) {
  const { chosen, sent, final, recipient } = run;
  expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
  expect(sent.map(c => lc(c.to))).toEqual([WETH, WETH, lc(spec.swapRouter)]);
  expect(sent[0].value).toBe(amount);
  expect(sent[1].data.slice(0, 10)).toBe("0x095ea7b3");
  expect(BigInt("0x" + sent[1].data.slice(-64))).toBe(amount);
  expect("0x" + sent[1].data.slice(34, 74)).toBe(lc(spec.swapRouter));
  expect(sent[2].value).toBe(0n);
  expect(await f.view(WETH, ERC20.encodeFunctionData("allowance", [f.account, spec.swapRouter]))).toBe(0n); // the exact approval was used up
  expect(await f.view(WETH, ERC20.encodeFunctionData("balanceOf", [f.account]))).toBe(0n);                   // every wrapped wei went into the swap
  const got = await f.view(f.usdc, ERC20.encodeFunctionData("balanceOf", [recipient]));
  expect(got).toBe(BigInt(final.steps[1].amountOut!));
  // Slipstream's fee is dynamic, so the swap may pay slightly more than the quote but never less than the signed minimum.
  expect(got >= chosen.minOut).toBe(true);
  expect(got >= chosen.expectedOut - chosen.expectedOut / 1000n).toBe(true);
}

const only = (v: SolidlyVenueSpec, spec: SolidlySlipstreamSpec): SolidlyVenueSpec => ({ ...v, slipstream: spec, slipstreamMore: undefined });

describe("ETH -> USDC through the cross-chain planner and runner, Slipstream on Base and Optimism mainnet forks", () => {
  const base = makeFork(8453, PORT0), op = makeFork(10, PORT0 + 1);
  beforeAll(async () => { await Promise.all([base.start(), op.start()]); }, 240_000);
  afterAll(() => { base.process?.kill("SIGTERM"); op.process?.kill("SIGTERM"); });

  it("Base: plans on every listed venue and runs; a Slipstream route is built against its own router", async () => {
    const aerodrome = base.solidly[0], one = 10n ** 18n;
    const all = { v2: base.v2Markets, v3: base.v3Venues, solidly: base.solidly };
    let plan = await planCrosschain({ from: { chainId: 8453, token: NATIVE_TOKEN, amount: one }, to: { chainId: 8453, token: base.usdc }, recipient: Wallet.createRandom().address, account: base.account, v2Markets: all.v2, v3Venues: all.v3, solidlyVenues: all.solidly, readers: base.readers, nowSeconds: await base.chainTime() });
    const top = plan.candidates[0]?.sourceRoute;
    const leadsWithSlipstream = top?.kind === "solidly" && top.planner.routes.some(l => l.tickSpacing !== undefined);
    console.log("BASE-FULL-LISTS", JSON.stringify({ top: top?.id, expectedOut: plan.candidates[0]?.expectedOut.toString(), slipstreamLeads: leadsWithSlipstream }));
    // When a Slipstream pool leads against every venue, run exactly that; otherwise run the same trade on Aerodrome alone.
    const specs = [aerodrome.slipstream!, ...(aerodrome.slipstreamMore ?? [])];
    const lists = leadsWithSlipstream ? all : { v2: [], v3: [], solidly: [aerodrome] };
    const run = await planAndRun(base, lists, one);
    const route = run.chosen.sourceRoute!;
    expect(route.kind).toBe("solidly");
    const leg = route.kind === "solidly" ? route.planner.routes[0] : undefined;
    const spec = specs.find(s => lc(s.factory) === lc(leg!.factory))!;
    console.log("BASE-RUN", JSON.stringify({ lists: leadsWithSlipstream ? "every listed venue" : "Aerodrome alone", route: route.id, spec: spec.factory, expectedOut: run.chosen.expectedOut.toString() }));
    await expectSlipstreamRun(base, run, spec, one);
  }, 1_800_000);

  it("Base: the Gauges V3 deployment alone is searched, quoted and executed against its own SwapRouter", async () => {
    const aerodrome = base.solidly[0], later = aerodrome.slipstreamMore![1];
    const run = await planAndRun(base, { v2: [], v3: [], solidly: [only(aerodrome, later)] }, 10n ** 17n, later);
    expect(run.chosen.sourceRoute!.id).toMatch(/^solidly:base-aerodrome:cl\d+$/);
    await expectSlipstreamRun(base, run, later, 10n ** 17n);
  }, 900_000);

  it("Optimism: the Velodrome Gauges V2 deployment alone is searched, quoted and executed against its own SwapRouter", async () => {
    const velodrome = op.solidly[0], later = velodrome.slipstreamMore![0];
    const run = await planAndRun(op, { v2: [], v3: [], solidly: [only(velodrome, later)] }, 10n ** 17n, later);
    await expectSlipstreamRun(op, run, later, 10n ** 17n);
  }, 900_000);
});
