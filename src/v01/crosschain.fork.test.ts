import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AbiCoder, Interface, SigningKey, Wallet, hexlify, id, keccak256, randomBytes } from "ethers";
import { ACROSS_CHAINS, acrossRelayDataFromRecord, type AcrossQuote, type AcrossQuoteRequest } from "./across";
import { CCTP_V2_CHAINS, encodeCctpV2Message, parseCctpV2Message, type CctpFees } from "./cctp-v2";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { NATIVE_TOKEN, advanceCrosschainState, parseCrosschainState, buildBurnStep, buildDestinationSwapStep, buildMintStep, buildSourceSwapStep, buildSwapStep, newCrosschainState, nextCrosschainStep, planCrosschain, usdcMintedFromLogs, type StepCall } from "./crosschain";
import marketExample from "./market-list.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { buildV3SplitSwapPlan, parseV3Venues, revalidateV3SplitSwapPlan } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// Swap + bridge + swap, end to end, on two local anvil forks of Base and Arbitrum One mainnet:
// WETH on Base -> (best V2/V3 route) USDC -> CCTP V2 burn -> mint on Arbitrum (Circle played by a
// throwaway attester that the forked MessageTransmitterV2's own attester manager enables) ->
// (best route) WETH on Arbitrum. Nothing reaches a public network: the forks only read state, and
// every key is created at run time.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const BASE = CCTP_V2_CHAINS[8453], ARB = CCTP_V2_CHAINS[42161];
const BASE_FORK = process.env.REALDEX_CROSSCHAIN_BASE_FORK_URL ?? "https://mainnet.base.org";
const ARB_FORK = process.env.REALDEX_CROSSCHAIN_ARB_FORK_URL ?? "https://arb1.arbitrum.io/rpc";
const PORT = 21545 + Math.floor(Math.random() * 400) * 2;
const WETH_BASE = "0x4200000000000000000000000000000000000006", WETH_ARB = "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1";

const ERC20 = new Interface(["function approve(address,uint256) returns (bool)", "function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function deposit() payable"]);
const MT = new Interface(["function attesterManager() view returns (address)", "function enableAttester(address)", "function setSignatureThreshold(uint256)"]);
const MESSAGE_SENT = id("MessageSent(bytes)");

type Log = { address: string; topics: string[]; data: string };
type Node = { call: (method: string, params?: unknown[]) => Promise<any>; send: (from: string, call: StepCall) => Promise<{ status: string; logs: Log[] }>; view: (to: string, data: string) => Promise<bigint>; process?: ChildProcess };
let nextId = 0;
function node(url: string): Node {
  const call = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
    const body = await response.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const send = async (from: string, c: StepCall) => {
    const hash = await call("eth_sendTransaction", [{ from, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]);
    for (let i = 0; i < 100; i++) { const receipt = await call("eth_getTransactionReceipt", [hash]); if (receipt) return receipt; await new Promise(r => setTimeout(r, 200)); }
    throw new Error("receipt not found: " + hash);
  };
  return { call, send, view: async (to, data) => BigInt(await call("eth_call", [{ to, data }, "latest"])) };
}
const base = node(`http://127.0.0.1:${PORT}`), arb = node(`http://127.0.0.1:${PORT + 1}`);

const v2Markets = parseMarketList(marketExample).filter(m => m.chainId === 8453 || m.chainId === 42161);
const v3Venues = parseV3Venues(venuesExample).filter(v => v.chainId === 8453 || v.chainId === 42161);
// One local fork answers for every host the lists name for its chain, which is the point of a fork test.
const hosts = new Map<string, Node>();
for (const [chainId, n] of [[8453, base], [42161, arb]] as const) {
  for (const list of [CCTP_V2_CHAINS[chainId].rpcs, ...v2Markets.filter(m => m.chainId === chainId).map(m => m.rpcs), ...v3Venues.filter(v => v.chainId === chainId).map(v => v.rpcs)]) for (const h of list) hosts.set(h, n);
}
const forkOf = (rpcs: readonly string[]) => { const n = hosts.get(rpcs[0]); if (!n) throw new Error("unexpected host " + rpcs[0]); return n; };
const readers: V2Readers = {
  chainId: async rpcs => Number(BigInt(await forkOf(rpcs).call("eth_chainId"))),
  head: async rpcs => Number(BigInt(await forkOf(rpcs).call("eth_blockNumber"))),
  call: async (rpcs, to, data, block) => String(await forkOf(rpcs).call("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(),
};
const chainTime = async (n: Node) => Number(BigInt((await n.call("eth_getBlockByNumber", ["latest", false])).timestamp));

async function startAnvil(forkUrl: string, port: number, chainId: number): Promise<ChildProcess> {
  const child = spawn(ANVIL, ["--fork-url", forkUrl, "--port", String(port), "--chain-id", String(chainId), "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  const n = node(`http://127.0.0.1:${port}`);
  for (let i = 0; i < 200; i++) { try { await n.call("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + port);
}

const attester = Wallet.createRandom();
const noCall = (to: string, data: string): StepCall => ({ to, data, value: 0n });

describe("swap + CCTP bridge + swap, Base WETH to Arbitrum WETH, on mainnet forks", () => {
  let account = "";
  beforeAll(async () => {
    const [b, a] = await Promise.all([startAnvil(BASE_FORK, PORT, 8453), startAnvil(ARB_FORK, PORT + 1, 42161)]);
    base.process = b; arb.process = a;
    account = (await base.call("eth_accounts") as string[])[0];
    expect((await arb.call("eth_accounts") as string[])[0]).toBe(account);
    // Arbitrum: enable the throwaway attester and lower the threshold to one signature.
    const manager = "0x" + (await arb.call("eth_call", [{ to: ARB.messageTransmitter, data: MT.encodeFunctionData("attesterManager") }, "latest"]) as string).slice(26);
    await arb.call("anvil_setBalance", [manager, "0x" + (10n ** 18n).toString(16)]);
    await arb.call("anvil_impersonateAccount", [manager]);
    expect((await arb.send(manager, noCall(ARB.messageTransmitter, MT.encodeFunctionData("enableAttester", [attester.address])))).status).toBe("0x1");
    expect((await arb.send(manager, noCall(ARB.messageTransmitter, MT.encodeFunctionData("setSignatureThreshold", [1])))).status).toBe("0x1");
  }, 180_000);
  afterAll(() => { base.process?.kill("SIGTERM"); arb.process?.kill("SIGTERM"); });

  it("plans, executes every step, and the recipient receives exactly the destination step's expectedOut with no allowance left", async () => {
    const recipient = Wallet.createRandom().address;
    const amountIn = 10n ** 17n; // 0.1 WETH
    expect((await base.send(account, { to: WETH_BASE, data: ERC20.encodeFunctionData("deposit"), value: 2n * amountIn })).status).toBe("0x1");
    const balance = (n: Node, token: string, who: string) => n.view(token, ERC20.encodeFunctionData("balanceOf", [who]));
    const allowance = (n: Node, token: string, spender: string) => n.view(token, ERC20.encodeFunctionData("allowance", [account, spender]));

    // A fixed fee table, so the test does not depend on what Circle publishes today.
    const fees: CctpFees = { sourceDomain: BASE.domain, destinationDomain: ARB.domain, readAt: Math.floor(Date.now() / 1000), milliBps: { fast: 1300n, standard: 0n } };
    const plan = await planCrosschain({
      from: { chainId: 8453, token: WETH_BASE, amount: amountIn }, to: { chainId: 42161, token: WETH_ARB }, recipient, account,
      v2Markets, v3Venues, readers, fees, gasPrices: { 8453: 10_000_000n, 42161: 10_000_000n }, nowSeconds: await chainTime(base),
    });
    expect(plan.rejections).toEqual([]);
    const chosen = plan.candidates.find(c => c.speed === "fast")!;
    expect(chosen.steps.map(s => s.kind)).toEqual(["source-swap", "burn", "attestation", "mint", "destination-swap"]);
    expect(chosen.gasNotPriced).toBe(false);
    let state = newCrosschainState(plan, chosen, Math.floor(Date.now() / 1000));
    const h = (receiptSeed: number) => "0x" + receiptSeed.toString(16).padStart(64, "0");

    // 1. WETH -> USDC on Base, into the user's own account.
    const usdcBefore = await balance(base, BASE.usdc, account);
    const swap = await buildSourceSwapStep({ chainId: 8453, tokenIn: WETH_BASE, amountIn, account, slippageBps: plan.request.slippageBps, nowSeconds: await chainTime(base), readers, v2Markets, v3Venues, route: chosen.sourceRoute! });
    expect(swap.expectedOut).toBe(chosen.stages.sourceSwap!.expectedOut);
    expect((await base.send(account, swap.approval!)).status).toBe("0x1");
    expect((await base.send(account, swap.calls[0])).status).toBe("0x1");
    const usdcGot = await balance(base, BASE.usdc, account) - usdcBefore;
    expect(usdcGot).toBe(swap.expectedOut);
    expect(await allowance(base, WETH_BASE, swap.approval!.spender)).toBe(0n);
    state = advanceCrosschainState(state, 0, { status: "confirmed", txHash: h(1), amountIn, amountOut: usdcGot });

    // 2. Burn exactly what arrived.
    const burn = await buildBurnStep({ from: BASE, to: ARB, amount: usdcGot, account, mintRecipient: account, speed: "fast", fees, readers });
    expect((await base.send(account, burn.approval!)).status).toBe("0x1");
    const burnReceipt = await base.send(account, burn.calls[0]);
    expect(burnReceipt.status).toBe("0x1");
    expect(await allowance(base, BASE.usdc, BASE.tokenMessenger)).toBe(0n);
    expect(await balance(base, BASE.usdc, account)).toBe(usdcBefore);
    state = advanceCrosschainState(state, 1, { status: "confirmed", txHash: h(2), amountIn: usdcGot, amountOut: burn.expectedOut });
    const sent = burnReceipt.logs.filter(l => l.topics[0] === MESSAGE_SENT && l.address.toLowerCase() === BASE.messageTransmitter.toLowerCase());
    expect(sent).toHaveLength(1);
    const [message] = AbiCoder.defaultAbiCoder().decode(["bytes"], sent[0].data) as unknown as [string];

    // 3. Circle's part, played by the throwaway attester: the fee taken is the published one.
    const feeExecuted = chosen.fees.circleExpected;
    const parsed = parseCctpV2Message(message);
    const filled = encodeCctpV2Message({ ...parsed, nonce: hexlify(randomBytes(32)), finalityThresholdExecuted: 1000, body: { ...parsed.body, feeExecuted } });
    const attestation = new SigningKey(attester.privateKey).sign(keccak256(filled)).serialized;
    state = advanceCrosschainState(state, 2, { status: "confirmed", attestation: { message: filled, attestation, eventNonce: "" }, amountOut: usdcGot });
    const mint = await buildMintStep({ to: ARB, burnPlan: burn.plan, attested: { message: filled, attestation }, readers });
    const mintReceipt = await arb.send(account, mint.calls[0]);
    expect(mintReceipt.status).toBe("0x1");
    const minted = usdcMintedFromLogs(mintReceipt.logs, ARB.usdc, account);
    expect(minted).toBe(mint.expectedOut);
    expect(minted).toBe(usdcGot - feeExecuted);
    expect(await balance(arb, ARB.usdc, account)).toBe(minted);
    state = advanceCrosschainState(state, 3, { status: "confirmed", txHash: h(3), amountIn: usdcGot, amountOut: minted });

    // 4. USDC -> WETH on Arbitrum, quoted again on the ACTUAL minted amount, delivered to the recipient.
    expect(nextCrosschainStep(state)!.step.kind).toBe("destination-swap");
    const dest = await buildDestinationSwapStep({ chainId: 42161, tokenOut: WETH_ARB, mintedAmount: minted, recipient, slippageBps: plan.request.slippageBps, nowSeconds: await chainTime(arb), readers, v2Markets, v3Venues, route: chosen.destinationRoute! });
    expect(dest.minOut).toBeLessThan(dest.expectedOut);
    expect(await balance(arb, WETH_ARB, recipient)).toBe(0n);
    expect((await arb.send(account, dest.approval!)).status).toBe("0x1");
    expect((await arb.send(account, dest.calls[0])).status).toBe("0x1");
    const received = await balance(arb, WETH_ARB, recipient);
    expect(received).toBe(dest.expectedOut);
    expect(received >= dest.minOut).toBe(true);
    expect(received).toBe(chosen.expectedOut); // nothing moved between planning and execution: the plan was exact
    expect(await balance(arb, ARB.usdc, account)).toBe(0n);
    expect(await allowance(arb, ARB.usdc, dest.approval!.spender)).toBe(0n);
    state = advanceCrosschainState(state, 4, { status: "confirmed", txHash: h(4), amountIn: minted, amountOut: received });
    expect(nextCrosschainStep(state)).toBeNull();
  }, 300_000);

  it("runs the same scenario through runCrosschain with a wallet that sends from the unlocked account, switching chains by routing to the right anvil", async () => {
    const recipient = Wallet.createRandom().address;
    const amountIn = 10n ** 17n;
    const fees: CctpFees = { sourceDomain: BASE.domain, destinationDomain: ARB.domain, readAt: Math.floor(Date.now() / 1000), milliBps: { fast: 1300n, standard: 0n } };
    const plan = await planCrosschain({
      from: { chainId: 8453, token: WETH_BASE, amount: amountIn }, to: { chainId: 42161, token: WETH_ARB }, recipient, account,
      v2Markets, v3Venues, readers, fees, nowSeconds: await chainTime(base),
    });
    const chosen = plan.candidates.find(c => c.speed === "standard")!;
    let current = 8453;
    const nodeOf = (chainId: number) => (chainId === 8453 ? base : arb);
    const wallet: CrosschainWallet = {
      account: async () => account, chainId: async () => current,
      switchChain: async id => { current = id; },
      send: async (chainId, c) => {
        expect(chainId).toBe(current); // the runner switched before asking
        return await nodeOf(chainId).call("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string;
      },
    };
    const rr: RunnerReaders = {
      ...readers,
      receipt: async (rpcs, hash) => {
        const r = await forkOf(rpcs).call("eth_getTransactionReceipt", [hash]);
        return r ? { status: r.status === "0x1", blockHash: r.blockHash, logs: r.logs } : null;
      },
    };
    // Circle's part: Iris answers for the burn transaction with a message the throwaway attester signed.
    const iris = (async (url: string) => {
      const hash = new URL(url).searchParams.get("transactionHash")!;
      const receipt = await base.call("eth_getTransactionReceipt", [hash]);
      const sent = (receipt.logs as Log[]).filter(l => l.topics[0] === MESSAGE_SENT && l.address.toLowerCase() === BASE.messageTransmitter.toLowerCase());
      const [message] = AbiCoder.defaultAbiCoder().decode(["bytes"], sent[0].data) as unknown as [string];
      const parsed = parseCctpV2Message(message);
      const filled = encodeCctpV2Message({ ...parsed, nonce: hexlify(randomBytes(32)), finalityThresholdExecuted: 2000, body: { ...parsed.body, feeExecuted: 0n } });
      const attestation = new SigningKey(attester.privateKey).sign(keccak256(filled)).serialized;
      return new Response(JSON.stringify({ messages: [{ status: "complete", message: filled, attestation, eventNonce: "0x01", cctpVersion: 2 }] }), { status: 200 });
    }) as unknown as typeof fetch;

    const saved: string[] = [];
    const final = await runCrosschain({
      plan, candidate: chosen, wallet, readers: rr, v2Markets, v3Venues, fees,
      nowSeconds: () => chainTime(nodeOf(current)),
      onState: s => { saved.push(JSON.stringify(s)); },
      sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 60_000,
      attestation: { fetchImpl: iris, pollMs: 100, timeoutMs: 30_000 },
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    expect(current).toBe(42161);
    expect(parseCrosschainState(saved.at(-1)!)).toEqual(final);
    const got = await arb.view(WETH_ARB, ERC20.encodeFunctionData("balanceOf", [recipient]));
    expect(got).toBe(BigInt(final.steps[4].amountOut!));
    expect(got >= chosen.minOut).toBe(true);
    expect(await arb.view(ARB.usdc, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);
  }, 300_000);

  // ---- Across: deposit on the Base fork through the real SpokePool, a relayer fills on the Arbitrum fork ----

  const ACROSS_BASE = ACROSS_CHAINS[8453], ACROSS_ARB = ACROSS_CHAINS[42161];
  const FILL = new Interface(["function fillRelay((bytes32 depositor, bytes32 recipient, bytes32 exclusiveRelayer, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 originChainId, uint256 depositId, uint32 fillDeadline, uint32 exclusivityDeadline, bytes message) relayData, uint256 repaymentChainId, bytes32 repaymentAddress)"]);
  const word32 = (a: string) => "0x" + "0".repeat(24) + a.toLowerCase().slice(2);
  /** A quote shaped like Across's own answer (0.2% fee), stamped with the Base fork's clock so the test does not depend on the live API. */
  const forkQuote = async (r: AcrossQuoteRequest): Promise<AcrossQuote> => {
    const t = await chainTime(base), total = (r.amount * 20n) / 10_000n;
    return { readAt: t, originChainId: r.from.chainId, destinationChainId: r.to.chainId, inputToken: r.from.tokens[r.asset]!.toLowerCase(), outputToken: r.to.tokens[r.asset]!.toLowerCase(), inputAmount: r.amount, outputAmount: r.amount - total, totalRelayFee: total, lpFee: total / 5n, relayerFee: total - total / 5n, quoteTimestamp: t - 30, fillDeadline: t + 7200, estimatedFillTimeSec: 4, minDeposit: 1n, maxDeposit: 10n ** 30n, maxDepositInstant: 10n ** 29n };
  };
  const runnerReaders: RunnerReaders = { ...readers, receipt: async (rpcs, hash) => { const r = await forkOf(rpcs).call("eth_getTransactionReceipt", [hash]); return r ? { status: r.status === "0x1", blockHash: r.blockHash, logs: r.logs } : null; } };
  const acrossPlan = async (recipient: string, amountIn: bigint) => {
    const fees: CctpFees = { sourceDomain: BASE.domain, destinationDomain: ARB.domain, readAt: Math.floor(Date.now() / 1000), milliBps: { fast: 1300n, standard: 0n } };
    return planCrosschain({
      from: { chainId: 8453, token: WETH_BASE, amount: amountIn }, to: { chainId: 42161, token: WETH_ARB }, recipient, account,
      v2Markets, v3Venues, readers, fees, across: { quote: forkQuote }, nowSeconds: await chainTime(base),
    });
  };
  const acrossWallet = (): CrosschainWallet => {
    let current = 8453;
    const nodeOf = (chainId: number) => (chainId === 8453 ? base : arb);
    return {
      account: async () => account, chainId: async () => current, switchChain: async id => { current = id; },
      send: async (chainId, c) => { expect(chainId).toBe(current); return await nodeOf(chainId).call("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string; },
    };
  };
  /** The part a relayer plays: fund itself with WETH on Arbitrum, approve the pool and call the real fillRelay with the exact relay data. */
  async function relayFill(record: NonNullable<Awaited<ReturnType<typeof runCrosschain>>["across"]>, recipient: string): Promise<void> {
    const relayer = Wallet.createRandom().address;
    await arb.call("anvil_setBalance", [relayer, "0x" + (10n ** 21n).toString(16)]);
    await arb.call("anvil_impersonateAccount", [relayer]);
    const out = BigInt(record.outputAmount);
    expect((await arb.send(relayer, { to: WETH_ARB, data: ERC20.encodeFunctionData("deposit"), value: out })).status).toBe("0x1");
    expect((await arb.send(relayer, { to: WETH_ARB, data: ERC20.encodeFunctionData("approve", [ACROSS_ARB.spokePool, out]), value: 0n })).status).toBe("0x1");
    const d = acrossRelayDataFromRecord(record, ACROSS_BASE, ACROSS_ARB, account, recipient);
    const tuple = [word32(d.depositor), word32(d.recipient), word32(d.exclusiveRelayer), word32(d.inputToken), word32(d.outputToken), d.inputAmount, d.outputAmount, BigInt(d.originChainId), d.depositId, d.fillDeadline, d.exclusivityDeadline, d.message];
    const receipt = await arb.send(relayer, { to: ACROSS_ARB.spokePool, data: FILL.encodeFunctionData("fillRelay", [tuple, 1n, word32(relayer)]), value: 0n });
    expect(receipt.status).toBe("0x1");
  }

  it("Across: deposits WETH on the Base fork, a relayer fills the Arbitrum fork, and the recipient receives exactly outputAmount", async () => {
    const recipient = Wallet.createRandom().address;
    const amountIn = 10n ** 17n;
    expect((await base.send(account, { to: WETH_BASE, data: ERC20.encodeFunctionData("deposit"), value: 2n * amountIn })).status).toBe("0x1");
    const balance = (n: Node, token: string, who: string) => n.view(token, ERC20.encodeFunctionData("balanceOf", [who]));
    const plan = await acrossPlan(recipient, amountIn);
    expect(plan.rejections.filter(r => r.provider === "across")).toEqual([]);
    const chosen = plan.candidates.find(c => c.id === "ac:weth:direct>direct")!;
    expect(chosen.kind).toBe("across");
    expect(chosen.steps.map(s => s.kind)).toEqual(["across-deposit", "across-fill"]);
    const wethBefore = await balance(base, WETH_BASE, account);
    const saved: string[] = [];
    let relayer: Promise<void> | null = null;
    const final = await runCrosschain({
      plan, candidate: chosen, wallet: acrossWallet(), readers: runnerReaders, v2Markets, v3Venues,
      across: { quote: forkQuote, pollMs: 250, timeoutMs: 90_000 },
      nowSeconds: () => chainTime(base),
      onState: s => { saved.push(JSON.stringify(s)); if (s.across && !relayer) relayer = relayFill(s.across, recipient); },
      sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 250))), receiptPollMs: 200, receiptTimeoutMs: 60_000,
    });
    await relayer;
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    // Base: exactly the amount left the account, and the approval was used up completely.
    expect(wethBefore - await balance(base, WETH_BASE, account)).toBe(amountIn);
    expect(await base.view(WETH_BASE, ERC20.encodeFunctionData("allowance", [account, ACROSS_BASE.spokePool]))).toBe(0n);
    // Arbitrum: the pool unwraps WETH on fill, so the recipient holds exactly what the deposit signed as native ETH (and no WETH).
    expect(chosen.stages.across!.deliversNative).toBe(true);
    expect(BigInt(await arb.call("eth_getBalance", [recipient, "latest"]))).toBe(BigInt(final.across!.outputAmount));
    expect(await balance(arb, WETH_ARB, recipient)).toBe(0n);
    expect(BigInt(final.across!.outputAmount)).toBe(chosen.stages.across!.outputAmount);
    expect(chosen.expectedOut).toBe(chosen.stages.across!.outputAmount);
    expect(BigInt(final.steps[1].amountOut!)).toBe(chosen.expectedOut);
    expect(parseCrosschainState(saved.at(-1)!)).toEqual(final);
    // The state was saved with the relay hash before any wait on the destination.
    expect(saved.findIndex(j => JSON.parse(j).across !== null)).toBeLessThan(saved.length - 1);
  }, 300_000);

  it("Across: a deposit nobody fills before its deadline is reported as expired with the refund details, and nothing is resent", async () => {
    const recipient = Wallet.createRandom().address;
    const amountIn = 10n ** 16n;
    const plan = await acrossPlan(recipient, amountIn);
    const chosen = plan.candidates.find(c => c.id === "ac:weth:direct>direct")!;
    const sent: string[] = [];
    const wallet = acrossWallet();
    const counting: CrosschainWallet = { ...wallet, send: async (chainId, c) => { sent.push(c.to.toLowerCase()); return wallet.send(chainId, c); } };
    let jumped = false;
    const error = await runCrosschain({
      plan, candidate: chosen, wallet: counting, readers: runnerReaders, v2Markets, v3Venues,
      across: { quote: forkQuote, pollMs: 100, timeoutMs: 60_000 },
      nowSeconds: () => chainTime(base),
      // The destination chain's clock passes the deadline while the runner waits: the pool can never take this fill.
      onState: async s => { if (s.across && !jumped) { jumped = true; await arb.call("evm_increaseTime", [9000]); await arb.call("evm_mine", []); } },
      sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 100))), receiptPollMs: 200, receiptTimeoutMs: 60_000,
    }).then(() => null, e => e as Error & { refund?: Record<string, unknown> });
    expect(error?.message).toBe("CROSSCHAIN_ACROSS_EXPIRED");
    expect(error?.refund).toMatchObject({ chainId: 8453, asset: "WETH", amount: amountIn.toString() });
    expect(sent).toEqual([WETH_BASE, ACROSS_BASE.spokePool.toLowerCase()]); // approve and deposit once each
    expect(BigInt(await arb.call("eth_getBalance", [recipient, "latest"]))).toBe(0n);
  }, 300_000);

  // ---- Native coin in: the first step wraps ETH into WETH, then the usual route follows ----

  const ethOf = async (n: Node, who: string) => BigInt(await n.call("eth_getBalance", [who, "latest"]));
  const wethOf = (n: Node, token: string, who: string) => n.view(token, ERC20.encodeFunctionData("balanceOf", [who]));

  it("native ETH in: same-chain ETH -> USDC on the Base fork wraps, swaps, and only ETH leaves the account", async () => {
    const recipient = Wallet.createRandom().address;
    const amountIn = 10n ** 17n;
    const plan = await planCrosschain({ from: { chainId: 8453, token: NATIVE_TOKEN, amount: amountIn }, to: { chainId: 8453, token: BASE.usdc }, recipient, account, v2Markets, v3Venues, readers, nowSeconds: await chainTime(base) });
    expect(plan.rejections).toEqual([]);
    const chosen = plan.candidates[0];
    expect(chosen.steps.map(s => s.kind)).toEqual(["wrap", "swap"]);
    const [ethBefore, wethBefore] = [await ethOf(base, account), await wethOf(base, WETH_BASE, account)];
    const final = await runCrosschain({
      plan, candidate: chosen, wallet: acrossWallet(), readers: runnerReaders, v2Markets, v3Venues,
      nowSeconds: () => chainTime(base),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 60_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    const spent = ethBefore - await ethOf(base, account);
    expect(spent >= amountIn && spent < amountIn + 10n ** 16n).toBe(true); // the amount plus gas, nothing more
    expect(await wethOf(base, WETH_BASE, account)).toBe(wethBefore);      // every wrapped wei went into the swap
    const got = await wethOf(base, BASE.usdc, recipient);
    expect(got).toBe(BigInt(final.steps[1].amountOut!));
    expect(got).toBe(chosen.expectedOut);
  }, 300_000);

  it("split swap: 1,000,000 USDC -> WETH over two Uniswap V3 tiers on the Base fork is one multicall with one approval and pays at least the sum of the leg minimums", async () => {
    const recipient = Wallet.createRandom().address;
    const venue = v3Venues.find(v => v.id === "base-univ3")!;
    const legs = [{ fee: 500, amountIn: 600_000n * 10n ** 6n }, { fee: 3000, amountIn: 400_000n * 10n ** 6n }];
    const amountIn = legs.reduce((t, l) => t + l.amountIn, 0n);
    // Fund the account with USDC: the node's own balance cheat, else the FiatToken balance slot (mapping at slot 9).
    const hexAmount = "0x" + amountIn.toString(16).padStart(64, "0");
    try { await base.call("anvil_dealERC20", [account, BASE.usdc, hexAmount]); }
    catch { await base.call("anvil_setStorageAt", [BASE.usdc, keccak256(AbiCoder.defaultAbiCoder().encode(["address", "uint256"], [account, 9])), hexAmount]); }
    expect(await wethOf(base, BASE.usdc, account)).toBeGreaterThanOrEqual(amountIn);
    const nowSeconds = await chainTime(base);
    const plan = await buildV3SplitSwapPlan({ venue, legs: legs.map(l => ({ path: [BASE.usdc, WETH_BASE], fees: [l.fee], amountIn: l.amountIn })), slippageBps: 50, recipient, nowSeconds, readers });
    await revalidateV3SplitSwapPlan(plan, readers, nowSeconds);
    const MULTICALL = new Interface(["function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)"]);
    expect(MULTICALL.decodeFunctionData("multicall", plan.swap.data)[1]).toHaveLength(2);
    expect(plan.approval.amount).toBe(amountIn);
    // One approval for the total, then one transaction.
    const approved = await base.send(account, { to: plan.approval.token, data: ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]), value: 0n });
    expect(approved.status).toBe("0x1");
    const swapped = await base.send(account, { to: plan.swap.to, data: plan.swap.data, value: 0n });
    expect(swapped.status).toBe("0x1");
    const minimums = plan.route.legs.reduce((t, l) => t + l.amountOutMin, 0n);
    const got = await wethOf(base, WETH_BASE, recipient);
    expect(got).toBeGreaterThanOrEqual(minimums);
    expect(got).toBeGreaterThanOrEqual(plan.amountOutMin);
    expect(await base.view(BASE.usdc, ERC20.encodeFunctionData("allowance", [account, plan.approval.spender]))).toBe(0n);
    expect(await wethOf(base, BASE.usdc, account)).toBe(0n);
  }, 900_000);

  it("planner-driven split: plan 30 cbBTC -> USDC on the Base fork, execute at once through runCrosschain; a swap held past its deadline is refused as too old", async () => {
    const recipient = Wallet.createRandom().address;
    const venue = v3Venues.filter(v => v.id === "base-univ3"), noMarkets: typeof v2Markets = [];
    const CBBTC = "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf"; // two liquid tiers (500, 3000) against USDC, so the planner splits it
    const cb = (n: bigint) => n * 10n ** 8n;
    const fund = async (amount: bigint) => {
      const hex = "0x" + amount.toString(16).padStart(64, "0");
      await base.call("anvil_dealERC20", [account, CBBTC, hex]);
    };
    const planFor = async (amount: bigint) => planCrosschain({ from: { chainId: 8453, token: CBBTC, amount }, to: { chainId: 8453, token: BASE.usdc }, recipient, account, v2Markets: noMarkets, v3Venues: venue, readers, nowSeconds: await chainTime(base) });
    // The first plan loads the pools of the fork (slow on a public host); later ones are local. The smallest size that splits is used.
    let amountIn = 0n, plan = await planFor(cb(1n));
    for (const size of [30n, 10n, 60n]) {
      amountIn = cb(size); plan = await planFor(amountIn);
      if (plan.candidates[0]?.sourceRoute?.kind === "v3split") break;
    }
    expect(plan.rejections).toEqual([]);
    const chosen = plan.candidates[0];
    expect(chosen.sourceRoute?.kind).toBe("v3split");
    await fund(amountIn * 2n);
    plan = await planFor(amountIn); // warm: quick, so the deadline cannot pass between planning and sending
    const run = plan.candidates[0];
    expect(run.sourceRoute?.kind).toBe("v3split");

    // Chain time moves one second per block instead of with the wall clock. An idle fork's latest block is minutes old by the time the swap is mined,
    // so a deadline built from it expired and the first version of this test reverted with "Transaction too old" (see the late-swap check below).
    await base.call("anvil_setBlockTimestampInterval", [1]);
    // 1. Execute at once. On a revert, report the node's own reason, the deadline and the block time.
    const sent: StepCall[] = [];
    const wallet = acrossWallet();
    const MC = new Interface(["function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)", "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)", "function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)"]);
    const final = await runCrosschain({
      plan, candidate: run, readers: runnerReaders, v2Markets: noMarkets, v3Venues: venue, nowSeconds: () => chainTime(base),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 60_000,
      wallet: { ...wallet, send: async (chainId, c) => {
        sent.push(c);
        const hash = await wallet.send(chainId, c);
        let receipt = null;
        for (let i = 0; i < 50 && !receipt; i++) { receipt = await base.call("eth_getTransactionReceipt", [hash]); if (!receipt) await new Promise(r => setTimeout(r, 200)); }
        if (receipt?.status !== "0x1") {
          const block = await base.call("eth_getBlockByNumber", [receipt?.blockNumber ?? "latest", false]);
          const deadline = c.data.startsWith(MC.getFunction("multicall")!.selector) ? MC.decodeFunctionData("multicall", c.data)[0] : null;
          throw new Error(`REVERTED to=${c.to} deadline=${deadline} blockTime=${BigInt(block.timestamp)} trace=${JSON.stringify(await base.call("debug_traceTransaction", [hash, { tracer: "callTracer" }])).slice(0, 1500)}`);
        }
        return hash;
      } },
    });
    expect(final.steps.every(st => st.status === "confirmed")).toBe(true);
    const swapCall = sent.find(c => c.to.toLowerCase() !== CBBTC.toLowerCase())!;
    const [deadline, calls] = MC.decodeFunctionData("multicall", swapCall.data) as unknown as [bigint, string[]];
    expect(calls.length).toBeGreaterThanOrEqual(2);
    const legs = calls.map(d => MC.parseTransaction({ data: d })!.args[0]);
    expect(legs.reduce((t, l) => t + BigInt(l.amountIn), 0n)).toBe(amountIn);
    expect(sent.filter(c => c.to.toLowerCase() === CBBTC.toLowerCase())).toHaveLength(1);
    const got = await wethOf(base, BASE.usdc, recipient);
    expect(got).toBeGreaterThanOrEqual(legs.reduce((t, l) => t + BigInt(l.amountOutMinimum), 0n));
    expect(got).toBe(BigInt(final.steps[0].amountOut!));
    expect(BigInt(await chainTime(base))).toBeLessThanOrEqual(deadline);

    // 2. The same swap held past its deadline: the node refuses it for the deadline and for nothing else.
    const step = await buildSwapStep({ chainId: 8453, tokenIn: CBBTC, tokenOut: BASE.usdc, amountIn, recipient, nowSeconds: await chainTime(base), readers, v2Markets: noMarkets, v3Venues: venue });
    expect(step.plan.kind).toBe("v3split");
    expect((await base.send(account, step.approval!)).status).toBe("0x1");
    await base.call("evm_mine", [Number(await chainTime(base)) + 400]);
    const late = await base.call("eth_call", [{ from: account, to: step.calls[0].to, data: step.calls[0].data }, "latest"]).then(() => "no revert", e => (e as Error).message);
    console.log("LATE-REVERT", late);
    expect(late).toContain("Transaction too old");
  }, 1_800_000);

  it("native ETH in: CCTP route ETH on Base -> WETH on Arbitrum wraps first and delivers to the recipient", async () => {
    const recipient = Wallet.createRandom().address;
    const amountIn = 10n ** 17n;
    const fees: CctpFees = { sourceDomain: BASE.domain, destinationDomain: ARB.domain, readAt: Math.floor(Date.now() / 1000), milliBps: { fast: 1300n, standard: 0n } };
    const plan = await planCrosschain({ from: { chainId: 8453, token: NATIVE_TOKEN, amount: amountIn }, to: { chainId: 42161, token: WETH_ARB }, recipient, account, v2Markets, v3Venues, readers, fees, nowSeconds: await chainTime(base) });
    const chosen = plan.candidates.find(c => c.speed === "standard")!;
    expect(chosen.steps.map(s => s.kind)).toEqual(["wrap", "source-swap", "burn", "attestation", "mint", "destination-swap"]);
    const iris = (async (url: string) => {
      const hash = new URL(url).searchParams.get("transactionHash")!;
      const receipt = await base.call("eth_getTransactionReceipt", [hash]);
      const sent = (receipt.logs as Log[]).filter(l => l.topics[0] === MESSAGE_SENT && l.address.toLowerCase() === BASE.messageTransmitter.toLowerCase());
      const [message] = AbiCoder.defaultAbiCoder().decode(["bytes"], sent[0].data) as unknown as [string];
      const parsed = parseCctpV2Message(message);
      const filled = encodeCctpV2Message({ ...parsed, nonce: hexlify(randomBytes(32)), finalityThresholdExecuted: 2000, body: { ...parsed.body, feeExecuted: 0n } });
      const attestation = new SigningKey(attester.privateKey).sign(keccak256(filled)).serialized;
      return new Response(JSON.stringify({ messages: [{ status: "complete", message: filled, attestation, eventNonce: "0x01", cctpVersion: 2 }] }), { status: 200 });
    }) as unknown as typeof fetch;
    const wallet = acrossWallet();
    const [ethBefore, wethBefore] = [await ethOf(base, account), await wethOf(base, WETH_BASE, account)];
    const final = await runCrosschain({
      plan, candidate: chosen, wallet, readers: runnerReaders, v2Markets, v3Venues, fees,
      nowSeconds: async () => chainTime(await wallet.chainId() === 8453 ? base : arb),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 60_000,
      attestation: { fetchImpl: iris, pollMs: 100, timeoutMs: 30_000 },
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    const spent = ethBefore - await ethOf(base, account);
    expect(spent >= amountIn && spent < amountIn + 10n ** 16n).toBe(true);
    expect(await wethOf(base, WETH_BASE, account)).toBe(wethBefore);
    const got = await wethOf(arb, WETH_ARB, recipient);
    expect(got).toBe(BigInt(final.steps[5].amountOut!));
    expect(got >= chosen.minOut).toBe(true);
  }, 300_000);

});
