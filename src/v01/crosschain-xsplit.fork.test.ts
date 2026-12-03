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
import { parseV3Venues, type UnifiedXSplitRoute } from "./v3-route";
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
const FORK = process.env.REALDEX_CROSSCHAIN_BASE_FORK_URL ?? "https://base-rpc.publicnode.com";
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
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }), signal: AbortSignal.timeout(20_000) });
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
  call: async (rpcs, to, data, block) => { checkHost(rpcs); return String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(); },
};
const runnerReaders: RunnerReaders = { ...readers, receipt: async (rpcs, hash) => { checkHost(rpcs); const r = await rpcCall("eth_getTransactionReceipt", [hash]); return r ? { status: r.status === "0x1", blockHash: r.blockHash, logs: r.logs } : null; } };
const chainTime = async () => Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));
const view = async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"]));

async function startAnvil(): Promise<ChildProcess> {
  const child = spawn(ANVIL, ["--fork-url", FORK, "--port", String(PORT), "--chain-id", String(CHAIN_ID), "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + PORT);
}

describe("USDC -> WETH 100,000 on Base: the cross-venue split, planned and run on a mainnet fork", () => {
  let anvil: ChildProcess | undefined, account = "";
  const amount = 100_000n * 10n ** 6n;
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

  it("sends one exact approval per router and one swap per leg, receives the sum of the leg quotes, and leaves every allowance at 0", async () => {
    await fund(account);
    const recipient = Wallet.createRandom().address;
    trace("plan");
    const plan = await planCrosschain({
      from: { chainId: CHAIN_ID, token: USDC, amount }, to: { chainId: CHAIN_ID, token: WETH }, recipient, account,
      // Uniswap V3 and Pancake V3 and WOOFi only: every other Base venue (Slipstream, DODO, V4) stalls anvil's forking backend on a cold fork and a full plan outlives a non-archive host's state window.
      v2Markets: [], v3Venues: planV3, woofiVenues, dodoVenues: planDodo, readers, nowSeconds: await chainTime(),
      gasPrices: { [CHAIN_ID]: 1_000_000n },
    });
    trace("planned");
    expect(plan.rejections).toEqual([]);
    const chosen = plan.candidates[0];
    console.log("XSPLIT-PLAN", JSON.stringify(plan.candidates.slice(0, 4).map(c => ({ id: c.sourceRoute?.id, out: c.expectedOut.toString(), partialFillPossible: c.partialFillPossible ?? false, signatures: c.signatures }))));
    expect(chosen.sourceRoute!.kind).toBe("xsplit");
    const route = chosen.sourceRoute as UnifiedXSplitRoute;
    const legSum = route.quote.legs.reduce((t, l) => t + l.amountOut, 0n);
    expect(legSum).toBe(route.amountOut);
    expect(route.planner.legs.reduce((t, l) => t + l.amountIn, 0n)).toBe(amount);

    const sent: { to: string; data: string; value: bigint }[] = [];
    // Each call is mined before the next is sent: the forking backend can stop answering when several transactions are mined at once against cold state.
    const raw = async (c: { to: string; data: string; value: bigint }) => {
      sent.push(c);
      const hash = await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string;
      for (let i = 0; i < 6000; i++) { if (await rpcCall("eth_getTransactionReceipt", [hash])) return hash; await new Promise(r => setTimeout(r, 100)); }
      throw new Error("transaction not mined " + hash);
    };
    const wallet: CrosschainWallet = { account: async () => account, chainId: async () => CHAIN_ID, switchChain: async () => {}, send: async (_chainId, c) => raw(c) };
    const final = await runCrosschain({
      plan, candidate: chosen, wallet, readers: runnerReaders, v2Markets: [], v3Venues: planV3, woofiVenues, dodoVenues: planDodo,
      nowSeconds: () => chainTime(), onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);

    const approves = sent.filter(c => c.data.startsWith("0x095ea7b3") && c.to.toLowerCase() === USDC);
    const spenders = approves.map(c => ERC20.decodeFunctionData("approve", c.data)[0] as string);
    expect(new Set(spenders.map(s => s.toLowerCase())).size).toBe(spenders.length); // one approval per spender
    expect(approves.reduce((t, c) => t + BigInt(ERC20.decodeFunctionData("approve", c.data)[1]), 0n)).toBe(amount); // together exactly the input
    const got = await view(WETH, ERC20.encodeFunctionData("balanceOf", [recipient]));
    console.log("XSPLIT-FORK-RECEIVED", JSON.stringify({ got: got.toString(), legSum: legSum.toString(), minOut: chosen.minOut.toString(), runnerAmountOut: final.steps[0].amountOut, transactions: sent.length, approvals: approves.length, legs: route.quote.legs.map(l => ({ id: l.id, amountIn: l.amountIn.toString(), amountOut: l.amountOut.toString() })) }));
    expect(got).toBe(BigInt(final.steps[0].amountOut!));
    expect(got).toBe(legSum); // nothing else trades on the fork between the quotes and the swaps, so the quotes are what arrives, to the unit
    expect(got >= chosen.minOut).toBe(true);
    // Every allowance is used up: ERC-20 allowances to each router, and Permit2's allowance to each V4 router.
    for (const spender of spenders) expect(await view(USDC, ERC20.encodeFunctionData("allowance", [account, spender]))).toBe(0n);
    for (const v of v4Venues) {
      const [permitAmount] = PERMIT2.decodeFunctionResult("allowance", await rpcCall("eth_call", [{ to: V4_PERMIT2, data: PERMIT2.encodeFunctionData("allowance", [account, USDC, v.universalRouter]) }, "latest"])) as unknown as bigint[];
      expect(permitAmount).toBe(0n);
    }
    expect(await view(USDC, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);
  }, 1_800_000);

});
