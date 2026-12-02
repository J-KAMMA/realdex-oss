import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Interface, Wallet, encodeBytes32String } from "ethers";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { planCrosschain, type CrosschainCandidate, type CrosschainPlan } from "./crosschain";
import marketExample from "./market-list.example.json";
import { parsePsmVenues } from "./psm-route";
import psmExample from "./psm-venues.example.json";
import { parseSolidlyVenues } from "./solidly-route";
import solidlyExample from "./solidly-venues.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { parseV3Venues } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

// USDC to DAI, USDS and USDT on a local anvil fork of Ethereum mainnet, planned across every listed venue
// plus the Sky LitePSM and executed through runCrosschain. The fork only reads state; no key leaves the
// machine and nothing reaches a public network. The pause proxy is impersonated on the fork only, to
// give the PSM a non-zero tin and tout and show that the planned fee is the fee the contract charges.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const ETH_FORK = process.env.REALDEX_CROSSCHAIN_ETH_FORK_URL ?? "https://ethereum-rpc.publicnode.com";
const PORT = 23545 + Math.floor(Math.random() * 300) * 2;
const PAUSE_PROXY = "0xBE8E3e3618f7474F8cB1d074A26afFef007E98FB";
const USDT = "0xdAC17F958D2ee523a2206206994597C13D831ec7";
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function transfer(address,uint256) returns (bool)"]);
const PSM_FILE = new Interface(["function file(bytes32 what, uint256 data)", "function tin() view returns (uint256)", "function tout() view returns (uint256)"]);

const v2Markets = parseMarketList(marketExample).filter(m => m.chainId === 1);
const v3Venues = parseV3Venues(venuesExample).filter(v => v.chainId === 1);
const solidlyVenues = parseSolidlyVenues(solidlyExample).filter(v => v.chainId === 1);
const psmVenues = parsePsmVenues(psmExample).filter(v => v.chainId === 1);
const psm = psmVenues[0];
const USDC = psm.gem, DAI = psm.dai, USDS = psm.usds!.token;
const lc = (s: string) => s.toLowerCase();

let nextId = 0;
const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
  const response = await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
  const body = await response.json() as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
};
const hostNames = new Set<string>([...v2Markets.flatMap(m => m.rpcs), ...v3Venues.flatMap(v => v.rpcs), ...solidlyVenues.flatMap(v => v.rpcs), ...psm.rpcs, ...CCTP_V2_CHAINS[1].rpcs]);
const checkHost = (rpcs: readonly string[]) => { if (!rpcs.length || rpcs.some(h => !hostNames.has(h))) throw new Error("unexpected host " + rpcs.join(",")); };
const readers: V2Readers = {
  chainId: async rpcs => { checkHost(rpcs); return Number(BigInt(await rpcCall("eth_chainId"))); },
  head: async rpcs => { checkHost(rpcs); return Number(BigInt(await rpcCall("eth_blockNumber"))); },
  call: async (rpcs, to, data, block) => { checkHost(rpcs); return String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(); },
};
const runnerReaders: RunnerReaders = { ...readers, receipt: async (rpcs, hash) => { checkHost(rpcs); const r = await rpcCall("eth_getTransactionReceipt", [hash]); return r ? { status: r.status === "0x1", blockHash: r.blockHash, logs: r.logs } : null; } };
// A transaction sent to the fork is mined a moment later: wait for its receipt, and require success.
const sendAndMine = async (tx: Record<string, unknown>): Promise<string> => {
  const hash = await rpcCall("eth_sendTransaction", [tx]) as string;
  for (let i = 0; i < 600; i++) { const r = await rpcCall("eth_getTransactionReceipt", [hash]); if (r) { if (r.status !== "0x1") throw new Error("transaction reverted"); return hash; } await new Promise(res => setTimeout(res, 200)); }
  throw new Error("transaction not mined");
};
const chainTime = async () => Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));
const view = async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"]));
const balance = (token: string, who: string) => view(token, ERC20.encodeFunctionData("balanceOf", [who]));
const allowance = (token: string, owner: string, spender: string) => view(token, ERC20.encodeFunctionData("allowance", [owner, spender]));

async function startAnvil(): Promise<ChildProcess> {
  const child = spawn(ANVIL, ["--fork-url", ETH_FORK, "--port", String(PORT), "--chain-id", "1", "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + PORT);
}

describe("USDC, DAI, USDS and USDT through the Sky LitePSM, planned and run on an Ethereum mainnet fork", () => {
  let anvil: ChildProcess | undefined, account = "";
  beforeAll(async () => {
    anvil = await startAnvil();
    account = (await rpcCall("eth_accounts") as string[])[0];
    // Chain time moves one second per block, not with the wall clock.
    await rpcCall("anvil_setBlockTimestampInterval", [1]);
    // Fund the account with USDC from the PSM's own pocket (it holds billions).
    await rpcCall("anvil_setBalance", [psm.pocket, "0xde0b6b3a7640000"]);
    await rpcCall("anvil_impersonateAccount", [psm.pocket]);
    await sendAndMine({ from: psm.pocket, to: USDC, data: ERC20.encodeFunctionData("transfer", [account, 1_000_000n * 10n ** 6n]) });
    expect(await balance(USDC, account)).toBe(1_000_000n * 10n ** 6n);
  }, 180_000);
  afterAll(() => { anvil?.kill("SIGTERM"); });

  const plan = async (tokenIn: string, tokenOut: string, amount: bigint, recipient: string, lists: "all" | "psm-only" = "all"): Promise<CrosschainPlan> =>
    planCrosschain({ from: { chainId: 1, token: tokenIn, amount }, to: { chainId: 1, token: tokenOut }, recipient, account, v2Markets: lists === "all" ? v2Markets : [], v3Venues: lists === "all" ? v3Venues : [], solidlyVenues, psmVenues, psmTwoHop: true, readers, nowSeconds: await chainTime() });

  const run = async (p: CrosschainPlan, chosen: CrosschainCandidate, lists: "all" | "psm-only" = "all") => {
    const sent: { to: string; data: string; value: bigint }[] = [];
    const wallet: CrosschainWallet = {
      account: async () => account, chainId: async () => 1, switchChain: async () => {},
      send: async (_chainId, c) => { sent.push(c); return await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string; },
    };
    const final = await runCrosschain({
      plan: p, candidate: chosen, wallet, readers: runnerReaders, v2Markets: lists === "all" ? v2Markets : [], v3Venues: lists === "all" ? v3Venues : [], solidlyVenues, psmVenues,
      nowSeconds: () => chainTime(),
      onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
    });
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    return { final, sent };
  };
  const approvalOf = (c: { to: string; data: string }) => ({ token: lc(c.to), spender: "0x" + c.data.slice(34, 74), amount: BigInt("0x" + c.data.slice(-64)), selector: c.data.slice(0, 10) });

  it("USDC to DAI 10k: the PSM leads the full lists, one exact approval, the recipient gets exactly 10,000 DAI", async () => {
    const recipient = Wallet.createRandom().address;
    const amount = 10_000n * 10n ** 6n;
    const p = await plan(USDC, DAI, amount, recipient);
    expect(p.rejections).toEqual([]);
    const chosen = p.candidates[0];
    const others = p.candidates.filter(c => c.sourceRoute?.kind !== "psm").map(c => c.expectedOut);
    console.log("PSM-WINS-DAI", JSON.stringify({ route: chosen.sourceRoute!.id, expectedOut: chosen.expectedOut.toString(), bestOther: others.length ? others.sort((a, b) => (a > b ? -1 : 1))[0].toString() : null }));
    expect(chosen.sourceRoute!.kind).toBe("psm");
    expect(chosen.expectedOut).toBe(10_000n * 10n ** 18n);
    const usdcBefore = await balance(USDC, account);
    const { final, sent } = await run(p, chosen);
    expect(sent.map(c => lc(c.to))).toEqual([lc(USDC), lc(psm.psm)]);
    expect(approvalOf(sent[0])).toEqual({ token: lc(USDC), spender: lc(psm.psm), amount, selector: "0x095ea7b3" });
    expect(await allowance(USDC, account, psm.psm)).toBe(0n);
    expect(usdcBefore - (await balance(USDC, account))).toBe(amount);
    expect(await balance(DAI, recipient)).toBe(chosen.expectedOut);
    expect(BigInt(final.steps[0].amountOut!)).toBe(chosen.expectedOut);
  }, 600_000);

  it("USDC to USDS 10k goes through Sky's wrapper: the approval is to the wrapper, the recipient gets exactly 10,000 USDS", async () => {
    const recipient = Wallet.createRandom().address;
    const amount = 10_000n * 10n ** 6n;
    const p = await plan(USDC, USDS, amount, recipient, "psm-only");
    const chosen = p.candidates[0];
    expect(chosen.sourceRoute!.id).toBe("psm:eth-lite-psm:sell-usds");
    const { sent } = await run(p, chosen, "psm-only");
    expect(sent.map(c => lc(c.to))).toEqual([lc(USDC), lc(psm.usds!.wrapper)]);
    expect(approvalOf(sent[0]).spender).toBe(lc(psm.usds!.wrapper));
    expect(approvalOf(sent[0]).amount).toBe(amount);
    expect(await allowance(USDC, account, psm.usds!.wrapper)).toBe(0n);
    expect(await balance(USDS, recipient)).toBe(10_000n * 10n ** 18n);
  }, 600_000);

  it("USDC to USDT 10k: two hops, the PSM then a pool, two exact approvals, both allowances end at zero", async () => {
    const recipient = Wallet.createRandom().address;
    const amount = 10_000n * 10n ** 6n;
    const p = await plan(USDC, USDT, amount, recipient);
    expect(p.rejections).toEqual([]);
    const composite = p.candidates.find(c => c.firstRoute?.kind === "psm");
    expect(composite, "a PSM two-hop candidate").toBeDefined();
    const direct = p.candidates.filter(c => !c.firstRoute).map(c => c.expectedOut).sort((a, b) => (a > b ? -1 : 1))[0] ?? null;
    console.log("PSM-TWO-HOP-USDT", JSON.stringify({ leader: p.candidates[0].id, composite: composite!.id, compositeOut: composite!.expectedOut.toString(), bestDirect: direct?.toString() ?? null }));
    const chosen = composite!;
    expect(chosen.steps.map(s => s.kind)).toEqual(["psm-swap", "swap"]);
    const { final, sent } = await run(p, chosen);
    expect(sent.length).toBe(4);
    expect(approvalOf(sent[0])).toMatchObject({ token: lc(USDC), spender: lc(psm.psm), amount, selector: "0x095ea7b3" });
    expect(lc(sent[1].to)).toBe(lc(psm.psm));
    // The second approval is exactly what the PSM delivered, to the router of the chosen route.
    const mid = BigInt(final.steps[0].amountOut!);
    expect(mid).toBe(10_000n * 10n ** 18n);
    expect(approvalOf(sent[2])).toMatchObject({ token: lc(DAI), amount: mid, selector: "0x095ea7b3" });
    expect(lc(sent[3].to)).toBe("0x" + sent[2].data.slice(34, 74));
    expect(await allowance(USDC, account, psm.psm)).toBe(0n);
    expect(await allowance(DAI, account, sent[3].to)).toBe(0n);
    const got = await balance(USDT, recipient);
    expect(got).toBe(BigInt(final.steps[1].amountOut!));
    expect(got >= chosen.minOut).toBe(true);
  }, 900_000);

  it("with a non-zero tin and tout set on the fork, the planned amounts are exactly what the contract pays and charges", async () => {
    const setFee = async (what: string, value: bigint) => sendAndMine({ from: PAUSE_PROXY, to: psm.psm, data: PSM_FILE.encodeFunctionData("file", [encodeBytes32String(what), value]) });
    await rpcCall("anvil_setBalance", [PAUSE_PROXY, "0xde0b6b3a7640000"]);
    await rpcCall("anvil_impersonateAccount", [PAUSE_PROXY]);
    const tin = 10n ** 15n, tout = 2n * 10n ** 15n + 3n;       // 0.1% and 0.2% (and 3 wei, so the flooring matters)
    await setFee("tin", tin); await setFee("tout", tout);
    expect(await view(psm.psm, PSM_FILE.encodeFunctionData("tin"))).toBe(tin);
    expect(await view(psm.psm, PSM_FILE.encodeFunctionData("tout"))).toBe(tout);

    // Sell: USDC to DAI, 10,000.000007 USDC, into the account so the buy below has DAI to spend.
    const sellAmount = 10_000n * 10n ** 6n + 7n;
    const gross = sellAmount * 10n ** 12n;
    const expectSell = gross - (gross * tin) / 10n ** 18n;
    const sellPlan = await plan(USDC, DAI, sellAmount, account, "psm-only");
    const sellChosen = sellPlan.candidates[0];
    expect(sellChosen.sourceRoute!.kind).toBe("psm");
    expect(sellChosen.expectedOut).toBe(expectSell);
    expect(sellChosen.fees.sourcePoolFeeBps).toBe(10);
    const daiBefore = await balance(DAI, account);
    const sold = await run(sellPlan, sellChosen, "psm-only");
    expect(await balance(DAI, account) - daiBefore).toBe(expectSell);
    expect(BigInt(sold.final.steps[0].amountOut!)).toBe(expectSell);
    expect(await allowance(USDC, account, psm.psm)).toBe(0n);

    // Buy: DAI to USDC. 5,000.000000000123 DAI buys the most USDC it can; the approval is exactly the cost.
    const daiIn = 5_000n * 10n ** 18n + 123n;
    const buyPlan = await plan(DAI, USDC, daiIn, Wallet.createRandom().address, "psm-only");
    const buyChosen = buyPlan.candidates[0];
    expect(buyChosen.sourceRoute!.kind).toBe("psm");
    const usdcOut = buyChosen.expectedOut;
    const cost = (g: bigint) => g * 10n ** 12n + (g * 10n ** 12n * tout) / 10n ** 18n;
    expect(cost(usdcOut) <= daiIn && cost(usdcOut + 1n) > daiIn).toBe(true);
    const usdcBefore = await balance(USDC, buyPlan.request.recipient);
    const daiBeforeBuy = await balance(DAI, account);
    const bought = await run(buyPlan, buyChosen, "psm-only");
    expect(approvalOf(bought.sent[0])).toMatchObject({ token: lc(DAI), spender: lc(psm.psm), amount: cost(usdcOut) });
    expect(await balance(USDC, buyPlan.request.recipient) - usdcBefore).toBe(usdcOut);
    expect(daiBeforeBuy - (await balance(DAI, account))).toBe(cost(usdcOut));
    expect(await allowance(DAI, account, psm.psm)).toBe(0n);
  }, 900_000);
});
