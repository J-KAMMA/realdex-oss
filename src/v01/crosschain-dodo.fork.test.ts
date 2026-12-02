import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Interface } from "ethers";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { runCrosschain, type CrosschainWallet, type RunnerReaders } from "./crosschain-runner";
import { NATIVE_TOKEN, planCrosschain } from "./crosschain";
import { parseDodoVenues } from "./dodo-route";
import dodoExample from "./dodo-venues.example.json";
import type { V2Readers } from "./v2-route";

// ETH -> USDC and back on local anvil forks of Base and Arbitrum One, planned over DODO V2 pools alone
// (no other venue is listed, so every route is a DODO route) and executed through runCrosschain. The
// forks only read state; no key leaves the machine and nothing reaches a public network.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const ERC20 = new Interface(["function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)"]);
const CHAINS = [
  { name: "Base", chainId: 8453, fork: process.env.REALDEX_CROSSCHAIN_BASE_FORK_URL ?? "https://mainnet.base.org", weth: "0x4200000000000000000000000000000000000006", venueId: "base-dodo", native: true },
  { name: "Arbitrum One", chainId: 42161, fork: process.env.REALDEX_CROSSCHAIN_ARBITRUM_FORK_URL ?? "https://arb1.arbitrum.io/rpc", weth: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", venueId: "arb-dodo", native: false },
];

for (const chain of CHAINS) {
  const venue = parseDodoVenues(dodoExample).find(v => v.id === chain.venueId)!;
  const usdc = CCTP_V2_CHAINS[chain.chainId].usdc;
  const PORT = 23545 + Math.floor(Math.random() * 300) * 2;
  let nextId = 0;
  const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(`http://127.0.0.1:${PORT}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
    const body = await response.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const hostNames = new Set<string>([...CCTP_V2_CHAINS[chain.chainId].rpcs, ...venue.rpcs]);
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
    const child = spawn(ANVIL, ["--fork-url", chain.fork, "--port", String(PORT), "--chain-id", String(chain.chainId), "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
    for (let i = 0; i < 200; i++) { try { await rpcCall("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
    child.kill("SIGTERM");
    throw new Error("anvil did not start on " + PORT);
  }

  describe(`DODO V2 pools on a ${chain.name} fork`, () => {
    let anvil: ChildProcess | undefined, account = "";
    beforeAll(async () => {
      anvil = await startAnvil();
      account = (await rpcCall("eth_accounts") as string[])[0];
      // Chain time moves one second per block, not with the wall clock: a deadline built from an idle fork's old latest block would be stale when mined.
      await rpcCall("anvil_setBlockTimestampInterval", [1]);
    }, 180_000);
    afterAll(() => { anvil?.kill("SIGTERM"); });

    const wallet = (sent: { to: string; data: string; value: bigint }[]): CrosschainWallet => ({
      account: async () => account, chainId: async () => chain.chainId, switchChain: async () => {},
      send: async (_chainId, c) => { sent.push(c); return await rpcCall("eth_sendTransaction", [{ from: account, to: c.to, data: c.data, value: "0x" + c.value.toString(16) }]) as string; },
    });
    const run = async (from: { token: string; amount: bigint }, to: string) => {
      // recipient is the signing account: the proxy pays its sender.
      const plan = await planCrosschain({ from: { chainId: chain.chainId, ...from }, to: { chainId: chain.chainId, token: to }, recipient: account, account, v2Markets: [], v3Venues: [], dodoVenues: [venue], readers, nowSeconds: await chainTime() });
      expect(plan.rejections).toEqual([]);
      const chosen = plan.candidates[0];
      expect(chosen.sourceRoute?.kind).toBe("dodo");
      const sent: { to: string; data: string; value: bigint }[] = [];
      const final = await runCrosschain({
        plan, candidate: chosen, wallet: wallet(sent), readers: runnerReaders, v2Markets: [], v3Venues: [], dodoVenues: [venue],
        nowSeconds: () => chainTime(), onState: () => {}, sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, 200))), receiptPollMs: 200, receiptTimeoutMs: 600_000,
      });
      expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
      return { plan, chosen, sent, final };
    };

    it("ETH to USDC: wrap, one exact approval to DODOApprove, one dodoSwapV2TokenToToken; the exact quoted amount arrives and the allowance is spent", async () => {
      const amount = 10n ** 18n;
      const before = await view(usdc, ERC20.encodeFunctionData("balanceOf", [account]));
      // Arbitrum's WETH does not emit WETH9's Deposit event, which the runner's wrap step reads back, so there the test wraps by hand and starts from WETH.
      if (!chain.native) await rpcCall("eth_sendTransaction", [{ from: account, to: chain.weth, data: "0xd0e30db0", value: "0x" + amount.toString(16) }]);
      const { plan, chosen, sent, final } = await run({ token: chain.native ? NATIVE_TOKEN : chain.weth, amount }, usdc);
      console.log("DODO-ETH-USDC", chain.name, JSON.stringify({ route: chosen.sourceRoute!.id, expectedOut: chosen.expectedOut.toString(), minOut: chosen.minOut.toString() }));
      expect(chosen.steps.map(s => s.kind)).toEqual(chain.native ? ["wrap", "swap"] : ["swap"]);
      const w = chain.native ? 1 : 0;
      expect(sent.map(c => c.to.toLowerCase())).toEqual([...(chain.native ? [chain.weth.toLowerCase()] : []), chain.weth.toLowerCase(), venue.proxy.toLowerCase()]);
      if (chain.native) expect(sent[0].value).toBe(amount);
      expect(sent[w].data.slice(0, 10)).toBe("0x095ea7b3");
      expect("0x" + sent[w].data.slice(34, 74)).toBe(venue.approve.toLowerCase());
      expect(BigInt("0x" + sent[w].data.slice(-64))).toBe(amount);
      expect(sent[w + 1].value).toBe(0n);
      const got = (await view(usdc, ERC20.encodeFunctionData("balanceOf", [account]))) - before;
      expect(got).toBe(chosen.expectedOut);                                                                    // exact, not merely at least the minimum
      expect(got).toBe(BigInt(final.steps[w].amountOut!));
      expect(await view(chain.weth, ERC20.encodeFunctionData("allowance", [account, venue.approve]))).toBe(0n); // the exact approval was used up
      expect(await view(chain.weth, ERC20.encodeFunctionData("balanceOf", [account]))).toBe(0n);
      expect(plan.request.recipient).toBe(account.toLowerCase());
    }, 1_800_000);

    it("USDC to WETH (the pool is sold from its quote side): the exact quoted amount arrives and the allowance is spent", async () => {
      const usdcIn = (await view(usdc, ERC20.encodeFunctionData("balanceOf", [account]))) / 2n;
      expect(usdcIn > 0n).toBe(true);
      const before = await view(chain.weth, ERC20.encodeFunctionData("balanceOf", [account]));
      const { chosen, sent } = await run({ token: usdc, amount: usdcIn }, chain.weth);
      console.log("DODO-USDC-WETH", chain.name, JSON.stringify({ route: chosen.sourceRoute!.id, amountIn: usdcIn.toString(), expectedOut: chosen.expectedOut.toString() }));
      expect(sent.map(c => c.to.toLowerCase())).toEqual([usdc.toLowerCase(), venue.proxy.toLowerCase()]);
      expect(BigInt("0x" + sent[0].data.slice(-64))).toBe(usdcIn);
      const got = (await view(chain.weth, ERC20.encodeFunctionData("balanceOf", [account]))) - before;
      expect(got).toBe(chosen.expectedOut);
      expect(await view(usdc, ERC20.encodeFunctionData("allowance", [account, venue.approve]))).toBe(0n);
    }, 1_800_000);
  });
}
