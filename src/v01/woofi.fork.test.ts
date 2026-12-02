import { CCTP_V2_CHAINS } from "./cctp-v2";
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Interface, Wallet } from "ethers";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { NATIVE_TOKEN, planCrosschain, type CrosschainPlan } from "./crosschain";
import marketExample from "./market-list.example.json";
import { parseWoofiVenues } from "./woofi-route";
import woofiExample from "./woofi-venues.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { parseV3Venues } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// ETH -> USDC on a local anvil fork of Optimism mainnet, planned through WOOFi (WooPPV2 via WooRouterV2) with
// planCrosschain and executed through runCrosschain. The fork only reads state; no key leaves the machine and
// nothing reaches a public network. Chain time is pinned to one second per block so the oracle cannot go stale
// on an idle fork.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const OP_FORK = process.env.REALDEX_CROSSCHAIN_OP_FORK_URL ?? "https://mainnet.optimism.io";
const USDC_OP = "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85";
const PORT = 22545 + Math.floor(Math.random() * 300) * 2;
const WETH_OP = "0x4200000000000000000000000000000000000006";
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);

const v2Markets = parseMarketList(marketExample).filter(m => m.chainId === 10);
const v3Venues = parseV3Venues(venuesExample).filter(v => v.chainId === 10);
const woofiVenues = parseWoofiVenues(woofiExample).filter(v => v.chainId === 10);
const woofi = woofiVenues[0];

let nextId = 0;
const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
  const response = await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
  const body = await response.json() as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
};
// The one fork answers for every host the lists name for Optimism.
const hostNames = new Set<string>([...(CCTP_V2_CHAINS[10]?.rpcs ?? []), ...v2Markets.flatMap(m => m.rpcs), ...v3Venues.flatMap(v => v.rpcs), ...woofiVenues.flatMap(v => v.rpcs)]);
const checkHost = (rpcs: readonly string[]) => { if (!rpcs.length || rpcs.some(h => !hostNames.has(h))) throw new Error("unexpected host " + rpcs.join(",")); };
const readers: V2Readers = {
  chainId: async rpcs => { checkHost(rpcs); return Number(BigInt(await rpcCall("eth_chainId"))); },
  head: async rpcs => { checkHost(rpcs); return Number(BigInt(await rpcCall("eth_blockNumber"))); },
  call: async (rpcs, to, data, block) => { checkHost(rpcs); return String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(); },
};
const runnerReaders: RunnerReaders = { ...readers, receipt: async (rpcs, hash) => { checkHost(rpcs); const r = await rpcCall("eth_getTransactionReceipt", [hash]); return r ? { status: r.status === "0x1", blockHash: r.blockHash, logs: r.logs } : null; } };
const chainTime = async () => Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));
const view = async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"]));

async function startAnvil(): Promise<ChildProcess> {
  const child = spawn(ANVIL, ["--fork-url", OP_FORK, "--port", String(PORT), "--chain-id", "10", "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + PORT);
}

describe("ETH -> USDC through the cross-chain planner and runner, WOOFi on an Optimism mainnet fork", () => {
  let anvil: ChildProcess | undefined, account = "";
  beforeAll(async () => {
    anvil = await startAnvil();
    account = (await rpcCall("eth_accounts") as string[])[0];
    // Chain time moves one second per block, not with the wall clock: the oracle's fresh price stays fresh.
    await rpcCall("anvil_setBlockTimestampInterval", [1]);
  }, 180_000);
  afterAll(() => { anvil?.kill("SIGTERM"); });

  it("plans ETH -> USDC through WOOFi and runs it: wrap, one exact approval to WooRouterV2, one swap; the exact quote is received", async () => {
    const recipient = Wallet.createRandom().address;
    const amount = 10n ** 18n;
    const plan: CrosschainPlan = await planCrosschain({ from: { chainId: 10, token: NATIVE_TOKEN, amount }, to: { chainId: 10, token: USDC_OP }, recipient, account, v2Markets: [], v3Venues: [], woofiVenues, readers, nowSeconds: await chainTime() });
    expect(plan.rejections).toEqual([]);
    const chosen = plan.candidates[0];
    expect(chosen.sourceRoute!.id).toBe("woofi:op-woofi");
    expect(chosen.steps.map(s => s.kind)).toEqual(["wrap", "swap"]);
    // The same trade against every listed venue: reported only, WOOFi need not win it.
    const all = await planCrosschain({ from: { chainId: 10, token: NATIVE_TOKEN, amount }, to: { chainId: 10, token: USDC_OP }, recipient, account, v2Markets, v3Venues, woofiVenues, readers, nowSeconds: await chainTime() });
    console.log("WOOFI-FORK", JSON.stringify({ woofiExpectedOut: chosen.expectedOut.toString(), minOut: chosen.minOut.toString(), leadingOnFullLists: all.candidates[0]?.sourceRoute?.id, leadingOut: all.candidates[0]?.expectedOut.toString() }));

    const sent: { to: string; data: string; value: bigint }[] = [];
    const wallet: CrosschainWallet = {
      account: async () => account, chainId: async () => 10, switchChain: async () => {},
      send: async (_chainId, c) => { sent.push(c); return await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string; },
    };
    const final = await runCrosschain({
      plan, candidate: chosen, wallet, readers: runnerReaders, v2Markets: [], v3Venues: [], woofiVenues,
      nowSeconds: () => chainTime(),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    // The calls: wrap (value), approve exactly amountIn to WooRouterV2, one swap on that router with a zero rebate address.
    expect(sent.map(c => c.to.toLowerCase())).toEqual([WETH_OP, WETH_OP, woofi.router]);
    expect(sent[0].value).toBe(amount);
    expect(sent[1].data.slice(0, 10)).toBe("0x095ea7b3");
    expect(BigInt("0x" + sent[1].data.slice(-64))).toBe(amount);
    expect("0x" + sent[1].data.slice(34, 74)).toBe(woofi.router);
    expect(sent[2].value).toBe(0n);
    expect(sent[2].data.slice(-64)).toBe("0".repeat(64)); // rebateTo
    expect(await view(WETH_OP, ERC20.encodeFunctionData("allowance", [account, woofi.router]))).toBe(0n); // the exact approval was used up
    expect(await view(WETH_OP, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);
    const got = await view(USDC_OP, ERC20.encodeFunctionData("balanceOf", [recipient]));
    console.log("WOOFI-FORK-RECEIVED", JSON.stringify({ got: got.toString(), expectedOut: chosen.expectedOut.toString(), runnerAmountOut: final.steps[1].amountOut }));
    expect(got).toBe(BigInt(final.steps[1].amountOut!));
    expect(got).toBe(chosen.expectedOut); // WOOFi is deterministic from its oracle: the quote is the amount received, to the unit
    expect(got >= chosen.minOut).toBe(true);
  }, 1_800_000);
});
