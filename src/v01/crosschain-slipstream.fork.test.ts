import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Interface, Wallet } from "ethers";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { NATIVE_TOKEN, planCrosschain, type CrosschainPlan } from "./crosschain";
import marketExample from "./market-list.example.json";
import { parseSolidlyVenues } from "./solidly-route";
import solidlyExample from "./solidly-venues.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { parseV3Venues } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// ETH -> USDC on a local anvil fork of Base mainnet, planned across every listed venue (Uniswap V2 and
// V3, PancakeSwap V3, Aerodrome and its Slipstream pools) and executed through runCrosschain. The fork
// only reads state; no key leaves the machine and nothing reaches a public network.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const BASE = CCTP_V2_CHAINS[8453];
const BASE_FORK = process.env.REALDEX_CROSSCHAIN_BASE_FORK_URL ?? "https://mainnet.base.org";
const PORT = 22545 + Math.floor(Math.random() * 300) * 2;
const WETH_BASE = "0x4200000000000000000000000000000000000006";
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);

const v2Markets = parseMarketList(marketExample).filter(m => m.chainId === 8453);
const v3Venues = parseV3Venues(venuesExample).filter(v => v.chainId === 8453);
const solidlyVenues = parseSolidlyVenues(solidlyExample).filter(v => v.chainId === 8453);
const slipstream = solidlyVenues[0].slipstream!;

let nextId = 0;
const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
  const response = await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
  const body = await response.json() as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
};
// The one fork answers for every host the lists name for Base.
const hostNames = new Set<string>([...BASE.rpcs, ...v2Markets.flatMap(m => m.rpcs), ...v3Venues.flatMap(v => v.rpcs), ...solidlyVenues.flatMap(v => v.rpcs)]);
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
  const child = spawn(ANVIL, ["--fork-url", BASE_FORK, "--port", String(PORT), "--chain-id", "8453", "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + PORT);
}

describe("ETH -> USDC through the cross-chain planner and runner, Slipstream on a Base mainnet fork", () => {
  let anvil: ChildProcess | undefined, account = "";
  beforeAll(async () => {
    anvil = await startAnvil();
    account = (await rpcCall("eth_accounts") as string[])[0];
    // Chain time moves one second per block, not with the wall clock: a deadline built from an idle fork's old latest block would be stale when mined.
    await rpcCall("anvil_setBlockTimestampInterval", [1]);
  }, 180_000);
  afterAll(() => { anvil?.kill("SIGTERM"); });

  it("plans a trade that Slipstream wins and runs it: wrap, one exact approval to the Slipstream SwapRouter, one exactInputSingle", async () => {
    const recipient = Wallet.createRandom().address;
    const tokenOut = BASE.usdc;
    const planFor = async (amount: bigint, lists: { v2: typeof v2Markets; v3: typeof v3Venues }): Promise<CrosschainPlan> =>
      planCrosschain({ from: { chainId: 8453, token: NATIVE_TOKEN, amount }, to: { chainId: 8453, token: tokenOut }, recipient, account, v2Markets: lists.v2, v3Venues: lists.v3, solidlyVenues, readers, nowSeconds: await chainTime() });
    const wins = (p: CrosschainPlan) => { const r = p.candidates[0]?.sourceRoute; return r?.kind === "solidly" && r.planner.routes.some(l => l.tickSpacing !== undefined); };
    // Every listed venue competes. A Slipstream pool may or may not lead there (Uniswap V3 often does for ETH -> USDC);
    // if it does not, the run falls back to the same trade on Aerodrome alone and says so.
    let plan = await planFor(10n ** 18n, { v2: v2Markets, v3: v3Venues }), against = "every listed venue";
    if (!wins(plan)) { against = "Aerodrome alone (Slipstream did not lead against the full lists)"; plan = await planFor(10n ** 18n, { v2: [], v3: [] }); }
    expect(plan.rejections).toEqual([]);
    const chosen = plan.candidates[0];
    const route = chosen.sourceRoute!;
    expect(wins(plan)).toBe(true);
    const others = plan.candidates.filter(c => c.sourceRoute?.kind !== "solidly").map(c => c.expectedOut);
    console.log("SLIPSTREAM-WINS", JSON.stringify({ against, tokenOut, route: route.id, amountIn: plan.request.amountIn.toString(), expectedOut: chosen.expectedOut.toString(), bestOther: others.length ? others.sort((a, b) => (a > b ? -1 : 1))[0].toString() : null }));
    expect(chosen.steps.map(s => s.kind)).toEqual(["wrap", "swap"]);

    const amountIn = plan.request.amountIn;
    const sent: { to: string; data: string; value: bigint }[] = [];
    const wallet: CrosschainWallet = {
      account: async () => account, chainId: async () => 8453, switchChain: async () => {},
      send: async (_chainId, c) => { sent.push(c); return await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string; },
    };
    const final = await runCrosschain({
      plan, candidate: chosen, wallet, readers: runnerReaders, v2Markets: against === "every listed venue" ? v2Markets : [], v3Venues: against === "every listed venue" ? v3Venues : [], solidlyVenues,
      nowSeconds: () => chainTime(),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    // The calls: wrap (value), approve exactly amountIn to the Slipstream router, one swap on that router.
    expect(sent.map(c => c.to.toLowerCase())).toEqual([WETH_BASE, WETH_BASE, slipstream.swapRouter.toLowerCase()]);
    expect(sent[0].value).toBe(amountIn);
    expect(sent[1].data.slice(0, 10)).toBe("0x095ea7b3");
    expect(BigInt("0x" + sent[1].data.slice(-64))).toBe(amountIn);
    expect("0x" + sent[1].data.slice(34, 74)).toBe(slipstream.swapRouter.toLowerCase());
    expect(sent[2].value).toBe(0n);
    expect(await view(WETH_BASE, ERC20.encodeFunctionData("allowance", [account, slipstream.swapRouter]))).toBe(0n); // the exact approval was used up
    expect(await view(WETH_BASE, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);                       // every wrapped wei went into the swap
    const got = await view(tokenOut, ERC20.encodeFunctionData("balanceOf", [recipient]));
    expect(got).toBe(BigInt(final.steps[1].amountOut!));
    // Slipstream's fee is dynamic, so the swap may pay slightly more than the quote but never less than the signed minimum.
    expect(got >= chosen.minOut).toBe(true);
    expect(got >= chosen.expectedOut - chosen.expectedOut / 1000n).toBe(true);
  }, 1_800_000);
});
