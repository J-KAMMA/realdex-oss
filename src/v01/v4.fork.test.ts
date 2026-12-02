import { CCTP_V2_CHAINS } from "./cctp-v2";
import { spawn, type ChildProcess } from "node:child_process";
import { appendFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AbiCoder, Interface, Wallet, keccak256 } from "ethers";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { planCrosschain, type CrosschainPlan } from "./crosschain";
import marketExample from "./market-list.example.json";
import { V4_PERMIT2, parseV4Venues } from "./v4-route";
import v4Example from "./v4-venues.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { parseV3Venues } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// USDC -> USDT, 10,000 USDC, through Uniswap V4 on a local anvil fork of Ethereum mainnet, planned with planCrosschain and executed
// with runCrosschain. The fork only reads state; no key leaves the machine and nothing reaches a public network. Chain time moves one
// second per block (anvil_setBlockTimestampInterval 1), so the plan's deadline and the Permit2 expiry are the same in the test as in the plan.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts src/v01/v4.fork.test.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const ETH_FORK = process.env.REALDEX_CROSSCHAIN_ETH_FORK_URL ?? "https://ethereum-rpc.publicnode.com";
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";
const PORT = 23545 + Math.floor(Math.random() * 300) * 2;
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
const PERMIT2 = new Interface(["function allowance(address,address,address) view returns (uint160 amount, uint48 expiration, uint48 nonce)"]);

const v2Markets = parseMarketList(marketExample).filter(m => m.chainId === 1);
const v3Venues = parseV3Venues(venuesExample).filter(v => v.chainId === 1);
// The Ethereum stable pool at fee 6 is skipped on the fork only: its V4Quoter walk never returns through anvil's forking backend (it answers on a live host),
// while every other tier of the same pair quotes in well under a second. The planner and the runner are otherwise the production ones.
const v4Venues = parseV4Venues(v4Example).filter(v => v.chainId === 1).map(v => ({ ...v, stableTiers: v.stableTiers.filter(t => t.fee !== 6) }));
const v4 = v4Venues[0];

// Progress lines for a slow fork: vitest prints console output only when the file ends.
const trace = (message: string) => { if (process.env.V4_TRACE) appendFileSync(process.env.V4_TRACE, `${new Date().toISOString()} ${message}\n`); };
let nextId = 0;
// The fork is asked one question at a time: anvil's forking backend stops answering when several cold eth_calls (the V4Quoter walks ticks, each a
// storage slot fetched upstream) are in flight together. A live host has no such limit; this only paces the test.
let queue: Promise<unknown> = Promise.resolve();
const rpcCall = (method: string, params: unknown[] = []): Promise<any> => {
  const run = queue.then(() => rpcNow(method, params));
  queue = run.catch(() => undefined);
  return run;
};
const rpcNow = async (method: string, params: unknown[] = []): Promise<any> => {
  if (process.env.V4_TRACE_ALL || nextId % 25 === 0) trace(`rpc ${nextId} ${method} ${JSON.stringify(params).slice(0, 400)}`);
  const response = await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
  const body = await response.json() as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
};
// The one fork answers for every host the lists name for Ethereum.
const hostNames = new Set<string>([...(CCTP_V2_CHAINS[1]?.rpcs ?? []), ...v2Markets.flatMap(m => m.rpcs), ...v3Venues.flatMap(v => v.rpcs), ...v4Venues.flatMap(v => v.rpcs)]);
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
  // Fixed block: a few blocks behind the head, so every read of the run sees the same state.
  const head = await (await fetch(ETH_FORK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }) })).json() as { result: string };
  const child = spawn(ANVIL, ["--fork-url", ETH_FORK, "--fork-block-number", String(Number(BigInt(head.result)) - 20), "--port", String(PORT), "--chain-id", "1", "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + PORT);
}

describe("USDC -> USDT 10,000 through the cross-chain planner and runner, Uniswap V4 on an Ethereum mainnet fork", () => {
  let anvil: ChildProcess | undefined, account = "";
  const amount = 10_000n * 10n ** 6n;
  beforeAll(async () => {
    anvil = await startAnvil();
    account = (await rpcCall("eth_accounts") as string[])[0];
    await rpcCall("anvil_setBlockTimestampInterval", [1]);
  }, 180_000);
  afterAll(() => { anvil?.kill("SIGTERM"); });

  // FiatToken keeps balances in a mapping at slot 9; the fork gives the test account exactly the amount it trades.
  const fund = async (who: string) => {
    const slot = keccak256(AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [who, 9]));
    await rpcCall("anvil_setStorageAt", [USDC, slot, "0x" + amount.toString(16).padStart(64, "0")]);
    expect(await view(USDC, ERC20.encodeFunctionData("balanceOf", [who]))).toBe(amount);
  };
  const plan = async (recipient: string, lists: "v4" | "all"): Promise<CrosschainPlan> => planCrosschain({
    from: { chainId: 1, token: USDC, amount }, to: { chainId: 1, token: USDT }, recipient, account,
    v2Markets: lists === "all" ? v2Markets : [], v3Venues: lists === "all" ? v3Venues : [], v4Venues, readers, nowSeconds: await chainTime(),
  });

  const run = async (batch: boolean) => {
    trace("fund");
    await fund(account);
    const recipient = Wallet.createRandom().address;
    trace("plan");
    const p = await plan(recipient, "v4");
    trace("planned");
    expect(p.rejections).toEqual([]);
    const chosen = p.candidates[0];
    expect(chosen.sourceRoute!.id.startsWith("v4:eth-univ4:")).toBe(true);
    expect(chosen.steps.map(s => s.kind)).toEqual(["swap"]);
    expect(chosen.steps[0].approvals).toBe(2);
    // The same trade against every listed venue is slow through a fork (every pool read is fetched upstream): opt in with V4_FORK_FULL=1.
    const full = process.env.V4_FORK_FULL === "1" ? await plan(recipient, "all") : { candidates: [] as CrosschainPlan["candidates"] };
    console.log("V4-FORK-PLAN", JSON.stringify({ batch, v4Route: chosen.sourceRoute!.id, v4Fee: (chosen.sourceRoute as { planner: { fees: number[] } }).planner.fees, v4ExpectedOut: chosen.expectedOut.toString(), signatures: chosen.steps[0].signatures, leadingOnFullLists: full.candidates[0]?.sourceRoute?.id, leadingOut: full.candidates[0]?.expectedOut.toString() }));

    const sent: { to: string; data: string; value: bigint }[] = [];
    let requests = 0;
    // Each call is mined before the next is sent: anvil's forking backend can stop answering when several transactions are mined at once against cold forked state.
    const raw = async (c: { to: string; data: string; value: bigint }) => {
      sent.push(c);
      const hash = await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string;
      for (let i = 0; i < 6000; i++) { if (await rpcCall("eth_getTransactionReceipt", [hash])) return hash; await new Promise(r => setTimeout(r, 100)); }
      throw new Error("transaction not mined " + hash);
    };
    const wallet: CrosschainWallet = {
      account: async () => account, chainId: async () => 1, switchChain: async () => {},
      send: async (_chainId, c) => { requests++; return raw(c); },
      // EIP-5792 stand-in: one request, the calls run in order (anvil mines each); the id of the last call is its hash.
      ...(batch ? { sendBatch: async (_chainId: number, calls: { to: string; data: string; value: bigint }[]) => { requests++; let last = ""; for (const c of calls) last = await raw(c); return last; } } : {}),
    };
    const final = await runCrosschain({
      plan: p, candidate: chosen, wallet, readers: runnerReaders, v2Markets: [], v3Venues: [], v4Venues,
      nowSeconds: () => chainTime(),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    // The calls: token.approve(Permit2, amount), Permit2.approve(token, router, amount, expiry), router.execute.
    expect(sent.map(c => c.to.toLowerCase())).toEqual([USDC, V4_PERMIT2, v4.universalRouter]);
    expect(sent.every(c => c.value === 0n)).toBe(true);
    expect(sent[0].data.slice(0, 10)).toBe("0x095ea7b3");
    expect("0x" + sent[0].data.slice(34, 74)).toBe(V4_PERMIT2);
    expect(BigInt("0x" + sent[0].data.slice(-64))).toBe(amount);
    expect(sent[1].data.slice(0, 10)).toBe("0x87517c45"); // Permit2.approve(address,address,uint160,uint48)
    expect(BigInt("0x" + sent[1].data.slice(2 + 8 + 64 * 2, 2 + 8 + 64 * 3))).toBe(amount);
    // Both allowances were used up by the swap: token to Permit2 is 0, and Permit2's allowance to the router is 0 (its expiry is the plan's deadline).
    expect(await view(USDC, ERC20.encodeFunctionData("allowance", [account, V4_PERMIT2]))).toBe(0n);
    const [permitAmount, permitExpiry] = PERMIT2.decodeFunctionResult("allowance", await rpcCall("eth_call", [{ to: V4_PERMIT2, data: PERMIT2.encodeFunctionData("allowance", [account, USDC, v4.universalRouter]) }, "latest"])) as unknown as bigint[];
    expect(permitAmount).toBe(0n);
    expect(await view(USDC, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);
    const got = await view(USDT, ERC20.encodeFunctionData("balanceOf", [recipient]));
    console.log("V4-FORK-RECEIVED", JSON.stringify({ batch, got: got.toString(), expectedOut: chosen.expectedOut.toString(), minOut: chosen.minOut.toString(), runnerAmountOut: final.steps[0].amountOut, walletRequests: requests, transactions: sent.length, permitAmount: permitAmount.toString(), permitExpiry: permitExpiry.toString() }));
    expect(got).toBe(BigInt(final.steps[0].amountOut!));
    expect(got).toBe(chosen.expectedOut); // nothing else trades on the fork between the quote and the swap, so the quote is what arrives, to the unit
    expect(got >= chosen.minOut).toBe(true);
    return requests;
  };

  it("runs USDC -> USDT as three wallet requests: exact token approval, exact Permit2 allowance, swap; the exact quote is received", async () => {
    expect(await run(false)).toBe(3);
  }, 1_800_000);

  it("runs the same swap as one wallet request when the wallet batches (EIP-5792)", async () => {
    expect(await run(true)).toBe(1);
  }, 1_800_000);
});
