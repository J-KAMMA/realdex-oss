import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AbiCoder, Interface, Wallet, keccak256 } from "ethers";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { planCrosschain } from "./crosschain";
import marketExample from "./market-list.example.json";
import { encodeSlipstreamPath, parseSolidlyVenues } from "./solidly-route";
import solidlyExample from "./solidly-venues.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { parseV3Venues } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// BRETT -> USDC on a local anvil fork of Base mainnet: the best route is a Slipstream two-hop
// (BRETT -> WETH -> USDC through two concentrated pools), planned with planCrosschain and executed with
// runCrosschain: one exact approval to the Slipstream SwapRouter and one exactInput. The fork only reads
// state; nothing reaches a public network.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const BASE = CCTP_V2_CHAINS[8453];
const BASE_FORK = process.env.REALDEX_CROSSCHAIN_BASE_FORK_URL ?? "https://mainnet.base.org";
const PORT = 24545 + Math.floor(Math.random() * 300) * 2;
const BRETT = "0x532f27101965dd16442E59d40670FaF5eBB142E4";
const WETH_BASE = "0x4200000000000000000000000000000000000006";
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);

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
  const child = spawn(ANVIL, ["--fork-url", BASE_FORK, "--port", String(PORT), "--chain-id", "8453", ...(process.env.REALDEX_FORK_BLOCK ? ["--fork-block-number", process.env.REALDEX_FORK_BLOCK] : []), "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + PORT);
}

describe("BRETT -> USDC through the cross-chain planner and runner, Slipstream two-hop on a Base mainnet fork", () => {
  let anvil: ChildProcess | undefined, account = "";
  const amountIn = 100_000n * 10n ** 18n;
  beforeAll(async () => {
    anvil = await startAnvil();
    account = (await rpcCall("eth_accounts") as string[])[0];
    // Chain time moves one second per block, not with the wall clock.
    await rpcCall("anvil_setBlockTimestampInterval", [1]);
    // Give the account BRETT on the fork only: find the balances mapping slot by writing and reading back.
    for (let slot = 0; slot < 12; slot++) {
      const key = keccak256(AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [account, slot]));
      await rpcCall("anvil_setStorageAt", [BRETT, key, "0x" + amountIn.toString(16).padStart(64, "0")]);
      if (await view(BRETT, ERC20.encodeFunctionData("balanceOf", [account])) === amountIn) break;
      await rpcCall("anvil_setStorageAt", [BRETT, key, "0x" + "0".repeat(64)]);
    }
  }, 180_000);
  afterAll(() => { anvil?.kill("SIGTERM"); });

  it("plans a Slipstream two-hop and runs it: one exact approval to the Slipstream SwapRouter, one exactInput, the exact output received", async () => {
    expect(await view(BRETT, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(amountIn);
    const recipient = Wallet.createRandom().address;
    const plan = await planCrosschain({ from: { chainId: 8453, token: BRETT, amount: amountIn }, to: { chainId: 8453, token: BASE.usdc }, recipient, account, v2Markets, v3Venues, solidlyVenues, readers, nowSeconds: await chainTime() });
    expect(plan.rejections).toEqual([]);
    const isClHop = (c: (typeof plan.candidates)[number]) => { const r = c.sourceRoute; return r?.kind === "solidly" && r.hops === 2 && r.planner.routes.every(l => l.tickSpacing !== undefined); };
    const chosen = plan.candidates.find(isClHop);
    expect(chosen).toBeDefined();
    const route = chosen!.sourceRoute!;
    if (route.planner.kind !== "solidly") throw new Error("kind");
    // The deployment (factory) the planned path lives in names its own SwapRouter; the run must use that one.
    const plannedFactory = route.planner.routes[0].factory.toLowerCase();
    const deployment = [slipstream, ...(solidlyVenues[0].slipstreamMore ?? [])].find(d => d.factory.toLowerCase() === plannedFactory)!;
    const router = deployment.swapRouter;
    const others = plan.candidates.filter(c => !isClHop(c)).map(c => c.expectedOut);
    console.log("SLIPSTREAM-TWOHOP", JSON.stringify({ leads: plan.candidates[0] === chosen, route: route.id, expectedOut: chosen!.expectedOut.toString(), bestOther: others.length ? others.sort((a, b) => (a > b ? -1 : 1))[0].toString() : null }));
    expect(chosen!.steps.map(s => s.kind)).toEqual(["swap"]);

    const sent: { to: string; data: string; value: bigint }[] = [];
    const wallet: CrosschainWallet = {
      account: async () => account, chainId: async () => 8453, switchChain: async () => {},
      send: async (_chainId, c) => {
        sent.push(c);
        const hash = await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string;
        const receipt = await rpcCall("eth_getTransactionReceipt", [hash]);
        if (receipt && receipt.status !== "0x1") {
          const prior = "0x" + (BigInt(receipt.blockNumber) - 1n).toString(16);
          const why = await rpcCall("eth_call", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }, prior]).then(() => "replay did not revert", (e: Error) => e.message);
          console.log("SLIPSTREAM-TWOHOP-REVERT", c.to, c.data.slice(0, 10), why);
        }
        return hash;
      },
    };
    const final = await runCrosschain({
      plan, candidate: chosen!, wallet, readers: runnerReaders, v2Markets, v3Venues, solidlyVenues,
      nowSeconds: () => chainTime(),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    // Approve exactly amountIn to the Slipstream router, then one exactInput on that router.
    expect(sent.map(c => c.to.toLowerCase())).toEqual([BRETT.toLowerCase(), router.toLowerCase()]);
    expect(sent[0].data.slice(0, 10)).toBe("0x095ea7b3");
    expect("0x" + sent[0].data.slice(34, 74)).toBe(router.toLowerCase());
    expect(BigInt("0x" + sent[0].data.slice(-64))).toBe(amountIn);
    expect(sent[1].data.slice(0, 10)).toBe("0xc04b8d59");
    // The runner re-quotes just before signing and may pick a different spacing than the plan listed (a fork read can fail at plan time),
    // so the path is checked in what was actually sent: BRETT, a middle token, USDC, two int24 spacings.
    const sentPath = new Interface(["function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256)"]).parseTransaction({ data: sent[1].data })!.args[0];
    const hex = String(sentPath.path).toLowerCase().slice(2);
    expect(hex.length).toBe(2 * (20 + 3 + 20 + 3 + 20));
    expect("0x" + hex.slice(0, 40)).toBe(BRETT.toLowerCase());
    expect("0x" + hex.slice(-40)).toBe(BASE.usdc.toLowerCase());
    expect(BigInt(sentPath.amountIn)).toBe(amountIn);
    console.log("SLIPSTREAM-TWOHOP-SENT-PATH", hex);
    expect(sent[1].value).toBe(0n);
    expect(await view(BRETT, ERC20.encodeFunctionData("allowance", [account, router]))).toBe(0n);
    expect(await view(BRETT, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);
    const got = await view(BASE.usdc, ERC20.encodeFunctionData("balanceOf", [recipient]));
    const reported = final.steps.map(s => s.amountOut).filter((v): v is string => typeof v === "string").map(BigInt).pop();
    console.log("SLIPSTREAM-TWOHOP-RESULT", JSON.stringify({ got: got.toString(), expectedOut: chosen!.expectedOut.toString(), minOut: chosen!.minOut.toString(), reported: reported?.toString() }));
    if (reported !== undefined) expect(got).toBe(reported);
    expect(got >= chosen!.minOut).toBe(true);
    expect(got >= chosen!.expectedOut - chosen!.expectedOut / 1000n).toBe(true);
  }, 1_800_000);
});
