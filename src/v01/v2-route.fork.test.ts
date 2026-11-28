import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Interface } from "ethers";
import example from "./market-list.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import { buildV2SwapPlan, revalidateV2SwapPlan, type V2Readers } from "./v2-route";

// End-to-end swap through the real Uniswap V2 Router02 on a local anvil fork of Base
// Sepolia. Nothing reaches a public network: the fork only reads state from it. No key
// is loaded; anvil's unlocked dev accounts send the transactions.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const FORK_URL = process.env.REALDEX_FORK_URL ?? "https://base-sepolia-rpc.publicnode.com";
const PORT = 18545 + Math.floor(Math.random() * 1000);
const URL = `http://127.0.0.1:${PORT}`;
const ERC20 = new Interface(["function approve(address,uint256)", "function allowance(address,address) view returns (uint256)", "function balanceOf(address) view returns (uint256)", "function deposit() payable"]);
const market = parseMarketList(example).find(m => m.chainId === 84532 && m.router)!;

let anvil: ChildProcess;
let id = 0;
async function call(method: string, params: unknown[] = []): Promise<any> {
  const response = await fetch(URL, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
  const body = await response.json() as { result?: unknown; error?: { message: string } };
  if (body.error) throw new Error(body.error.message);
  return body.result;
}
const send = async (from: string, to: string, data: string, value = 0n) => {
  const hash = await call("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16) }]);
  for (let i = 0; i < 100; i++) {
    const receipt = await call("eth_getTransactionReceipt", [hash]) as { status: string } | null;
    if (receipt) return receipt;
    await new Promise(r => setTimeout(r, 200));
  }
  throw new Error("receipt not found: " + hash);
};
const view = async (to: string, data: string) => BigInt(await call("eth_call", [{ to, data }, "latest"]));
// Readers bound to the fork. The production readers insist on two public HTTPS hosts;
// here one local fork stands in for both, which is the point of a fork test.
const readers: V2Readers = {
  chainId: async () => Number(BigInt(await call("eth_chainId"))),
  head: async () => Number(BigInt(await call("eth_blockNumber"))),
  call: async (_rpcs, to, data, block) => String(await call("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(),
};
const nowOnChain = async () => Number(BigInt((await call("eth_getBlockByNumber", ["latest", false])).timestamp));

describe("Uniswap V2 swap on a Base Sepolia fork", () => {
  beforeAll(async () => {
    anvil = spawn(ANVIL, ["--fork-url", FORK_URL, "--port", String(PORT), "--chain-id", "84532", "--silent"], { stdio: "ignore" });
    for (let i = 0; i < 100; i++) { try { await call("eth_blockNumber"); return; } catch { await new Promise(r => setTimeout(r, 300)); } }
    throw new Error("anvil did not start");
  }, 60_000);
  afterAll(() => { anvil?.kill("SIGTERM"); });

  it("approves exactly, swaps through Router02, and receives exactly the quoted amount", async () => {
    const [from] = await call("eth_accounts") as string[];
    const weth = market.base.address, usdc = market.quote.address;
    expect((await send(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 16n)).status).toBe("0x1");

    const plan = await buildV2SwapPlan({ market, tokenIn: weth, amountIn: 10n ** 15n, slippageBps: 50, recipient: from, nowSeconds: await nowOnChain(), readers });
    expect(plan.chainId).toBe(84532);
    const usdcBefore = await view(usdc, ERC20.encodeFunctionData("balanceOf", [from]));

    expect((await send(from, plan.approval.token, ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]))).status).toBe("0x1");
    await revalidateV2SwapPlan(plan, readers);
    expect((await send(from, plan.swap.to, plan.swap.data)).status).toBe("0x1");

    const received = await view(usdc, ERC20.encodeFunctionData("balanceOf", [from])) - usdcBefore;
    expect(received).toBe(plan.expectedOut);           // no other trade on the fork: exact
    expect(received >= plan.amountOutMin).toBe(true);
    // Exact approval is fully consumed: nothing is left standing.
    expect(await view(weth, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]))).toBe(0n);
  }, 120_000);

  it("stops before signing when the price moved, and the router enforces the minimum on chain", async () => {
    const [from, other] = await call("eth_accounts") as string[];
    const weth = market.base.address;
    await send(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 16n);
    const plan = await buildV2SwapPlan({ market, tokenIn: weth, amountIn: 10n ** 15n, slippageBps: 10, recipient: from, nowSeconds: await nowOnChain(), readers });
    await send(from, plan.approval.token, ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]));

    // Someone else sells WETH into the same pool first, moving the price against us.
    await send(other, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n);
    const front = await buildV2SwapPlan({ market, tokenIn: weth, amountIn: 10n ** 16n, slippageBps: 500, recipient: other, nowSeconds: await nowOnChain(), readers });
    await send(other, front.approval.token, ERC20.encodeFunctionData("approve", [front.approval.spender, front.approval.amount]));
    expect((await send(other, front.swap.to, front.swap.data)).status).toBe("0x1");

    await expect(revalidateV2SwapPlan(plan, readers)).rejects.toThrow("V2_QUOTE_BELOW_MINIMUM");
    // Even if a client ignored the check, the signed minimum makes the router revert.
    const reverted = await send(from, plan.swap.to, plan.swap.data).catch(() => ({ status: "reverted" }));
    expect(reverted.status).not.toBe("0x1");
  }, 120_000);
});
