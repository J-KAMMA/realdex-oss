import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AbiCoder, Interface } from "ethers";
import example from "./market-list.example.json";
import { parseMarketList, type V2MarketSpec } from "./uniswap-v2-market";
import { bestV2Route, buildV2RoutePlan, buildV2SwapPlan, readV2PairState, revalidateV2RoutePlan, revalidateV2SwapPlan, type V2Readers } from "./v2-route";
import { bestRoute, buildV3SwapPlan, parseV3Venues, revalidateV3SwapPlan, type UnifiedRoute } from "./v3-route";
import v3Example from "./v3-venues.example.json";
import { buildSolidlySwapPlan, parseSolidlyVenues, revalidateSolidlySwapPlan } from "./solidly-route";
import solidlyExample from "./solidly-venues.example.json";

// Creation code of contracts/test/MockERC20.sol (solc 0.8.26, optimizer 200 runs). It is only
// ever deployed on the throwaway fork, to give the two-hop test a third token.
const MOCK_ERC20_CREATION = [
  "60a060405234801561000f575f80fd5b5060405161094f38038061094f83398101604081905261002e916100f2565b5f6100",
  "3984826101f3565b50600161004683826101f3565b5060ff16608052506102ad9050565b634e487b7160e01b5f5260416004",
  "5260245ffd5b5f82601f830112610078575f80fd5b81516001600160401b0381111561009157610091610055565b60405160",
  "1f8201601f19908116603f011681016001600160401b03811182821017156100bf576100bf610055565b6040528181528382",
  "016020018510156100d6575f80fd5b8160208501602083015e5f918101602001919091529392505050565b5f805f60608486",
  "031215610104575f80fd5b83516001600160401b03811115610119575f80fd5b61012586828701610069565b602086015190",
  "945090506001600160401b03811115610142575f80fd5b61014e86828701610069565b925050604084015160ff8116811461",
  "0164575f80fd5b809150509250925092565b600181811c9082168061018357607f821691505b6020821081036101a157634e",
  "487b7160e01b5f52602260045260245ffd5b50919050565b601f8211156101ee57805f5260205f20601f840160051c810160",
  "208510156101cc5750805b601f840160051c820191505b818110156101eb575f81556001016101d8565b50505b505050565b",
  "81516001600160401b0381111561020c5761020c610055565b6102208161021a845461016f565b846101a7565b6020601f82",
  "1160018114610252575f831561023b5750848201515b5f19600385901b1c1916600184901b1784556101eb565b5f84815260",
  "208120601f198516915b828110156102815787850151825560209485019460019092019101610261565b508482101561029e",
  "57868401515f19600387901b60f8161c191681555b50505050600190811b01905550565b60805161068a6102c55f395f6101",
  "0f015261068a5ff3fe608060405234801561000f575f80fd5b506004361061009b575f3560e01c806340c10f191161006357",
  "806340c10f191461014357806370a082311461015857806395d89b4114610177578063a9059cbb1461017f578063dd62ed3e",
  "14610192575f80fd5b806306fdde031461009f578063095ea7b3146100bd57806318160ddd146100e057806323b872dd1461",
  "00f7578063313ce5671461010a575b5f80fd5b6100a76101bc565b6040516100b491906104df565b60405180910390f35b61",
  "00d06100cb36600461052f565b610247565b60405190151581526020016100b4565b6100e960025481565b60405190815260",
  "20016100b4565b6100d0610105366004610557565b6102b3565b6101317f0000000000000000000000000000000000000000",
  "00000000000000000000000081565b60405160ff90911681526020016100b4565b61015661015136600461052f565b6103be",
  "565b005b6100e9610166366004610591565b60036020525f908152604090205481565b6100a7610444565b6100d061018d36",
  "600461052f565b610451565b6100e96101a03660046105b1565b600460209081525f92835260408084209091529082529020",
  "5481565b5f80546101c8906105e2565b80601f01602080910402602001604051908101604052809291908181526020018280",
  "546101f4906105e2565b801561023f5780601f106102165761010080835404028352916020019161023f565b820191905f52",
  "60205f20905b81548152906001019060200180831161022257829003601f168201915b505050505081565b335f8181526004",
  "602090815260408083206001600160a01b038716808552925280832085905551919290917f8c5be1e5ebec7d5bd14f71427d",
  "1e84f3dd0314c0f7b2291e5b200ac8c7c3b925906102a19086815260200190565b60405180910390a35060015b9291505056",
  "5b6001600160a01b0383165f9081526004602090815260408083203384529091528120545f19811461030c576102e8838261",
  "062e565b6001600160a01b0386165f9081526004602090815260408083203384529091529020555b6001600160a01b038516",
  "5f908152600360205260408120805485929061033390849061062e565b90915550506001600160a01b0384165f9081526003",
  "60205260408120805485929061035f908490610641565b92505081905550836001600160a01b0316856001600160a01b0316",
  "7fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef856040516103ab91815260200190565b60",
  "405180910390a3506001949350505050565b8060025f8282546103cf9190610641565b90915550506001600160a01b038216",
  "5f90815260036020526040812080548392906103fb908490610641565b90915550506040518181526001600160a01b038316",
  "905f907fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef9060200160405180910390a35050",
  "565b600180546101c8906105e2565b335f9081526003602052604081208054839190839061047190849061062e565b909155",
  "50506001600160a01b0383165f908152600360205260408120805484929061049d908490610641565b909155505060405182",
  "81526001600160a01b0384169033907fddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef9060",
  "20016102a1565b602081525f82518060208401528060208501604085015e5f604082850101526040601f19601f8301168401",
  "0191505092915050565b80356001600160a01b038116811461052a575f80fd5b919050565b5f806040838503121561054057",
  "5f80fd5b61054983610514565b946020939093013593505050565b5f805f60608486031215610569575f80fd5b6105728461",
  "0514565b925061058060208501610514565b929592945050506040919091013590565b5f602082840312156105a1575f80fd",
  "5b6105aa82610514565b9392505050565b5f80604083850312156105c2575f80fd5b6105cb83610514565b91506105d96020",
  "8401610514565b90509250929050565b600181811c908216806105f657607f821691505b60208210810361061457634e487b",
  "7160e01b5f52602260045260245ffd5b50919050565b634e487b7160e01b5f52601160045260245ffd5b8181038181111561",
  "02ad576102ad61061a565b808201808211156102ad576102ad61061a56fea26469706673582212200cfb721cbdc6eed73c99",
  "223b96389878016b55fc53297114cdbfe878e8e211f964736f6c634300081a0033",
].join("");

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

  it("swaps TKN -> WETH -> USDC through two real pairs of one factory and receives exactly the quoted amount", async () => {
    const [from] = await call("eth_accounts") as string[];
    const weth = market.base.address, usdc = market.quote.address, router = market.router!;
    const FACTORY = new Interface(["function createPair(address,address) returns (address)", "function getPair(address,address) view returns (address)"]);
    const ROUTER02 = new Interface(["function addLiquidity(address,address,uint256,uint256,uint256,uint256,address,uint256) returns (uint256,uint256,uint256)"]);
    const MOCK = new Interface(["function mint(address,uint256)", "function approve(address,uint256)"]);
    const ctor = new AbiCoder().encode(["string", "string", "uint8"], ["Fork Token", "FTK", 18]);
    const hash = await call("eth_sendTransaction", [{ from, data: MOCK_ERC20_CREATION + ctor.slice(2) }]);
    await new Promise(r => setTimeout(r, 300));
    const deployed = await call("eth_getTransactionReceipt", [hash]) as { status: string; contractAddress: string };
    expect(deployed.status).toBe("0x1");
    const tkn = deployed.contractAddress.toLowerCase();

    // Give the new token a pair with WETH under the very factory and router the list names.
    expect((await send(from, market.factory, FACTORY.encodeFunctionData("createPair", [tkn, weth]))).status).toBe("0x1");
    const pair = "0x" + (await call("eth_call", [{ to: market.factory, data: FACTORY.encodeFunctionData("getPair", [tkn, weth]) }, "latest"])).slice(-40);
    expect(pair).not.toBe("0x" + "0".repeat(40));
    expect((await send(from, tkn, MOCK.encodeFunctionData("mint", [from, 2_000n * 10n ** 18n]))).status).toBe("0x1");
    expect((await send(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    for (const t of [tkn, weth]) expect((await send(from, t, ERC20.encodeFunctionData("approve", [router, 2n ** 255n]))).status).toBe("0x1");
    const deadline = (await nowOnChain()) + 600;
    expect((await send(from, router, ROUTER02.encodeFunctionData("addLiquidity", [tkn, weth, 1_000n * 10n ** 18n, 5n * 10n ** 16n, 0n, 0n, from, deadline]))).status).toBe("0x1");
    await send(from, weth, ERC20.encodeFunctionData("approve", [router, 0n])); // leave nothing standing but the swap's own approval

    const tknWeth: V2MarketSpec = { ...market, id: "fork-tkn-weth", label: "TKN/WETH fork", pair, base: { symbol: "FTK", address: tkn, decimals: 18 }, quote: market.base };
    const amountIn = 100n * 10n ** 18n;
    const routes = await bestV2Route([tknWeth, market], tkn, usdc, amountIn, async m => readV2PairState(m, readers), 84532);
    expect(routes.map(r => r.legs)).toEqual([["fork-tkn-weth", market.id]]);
    expect(routes[0].path).toEqual([tkn, weth.toLowerCase(), usdc.toLowerCase()]);

    const plan = await buildV2RoutePlan({ legs: [tknWeth, market], tokenIn: tkn, amountIn, slippageBps: 50, recipient: from, nowSeconds: await nowOnChain(), readers });
    expect(plan.expectedOut).toBe(routes[0].amountOut);
    expect(plan.route.path).toEqual(routes[0].path);
    const usdcBefore = await view(usdc, ERC20.encodeFunctionData("balanceOf", [from]));
    const tknBefore = await view(tkn, ERC20.encodeFunctionData("balanceOf", [from]));

    expect((await send(from, plan.approval.token, ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]))).status).toBe("0x1");
    await revalidateV2RoutePlan(plan, readers);
    expect((await send(from, plan.swap.to, plan.swap.data)).status).toBe("0x1");

    const received = await view(usdc, ERC20.encodeFunctionData("balanceOf", [from])) - usdcBefore;
    expect(received).toBe(plan.expectedOut);           // nothing else traded in between: exact
    expect(received >= plan.amountOutMin).toBe(true);
    expect(received > 0n).toBe(true);
    expect(tknBefore - await view(tkn, ERC20.encodeFunctionData("balanceOf", [from]))).toBe(amountIn);
    expect(await view(tkn, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]))).toBe(0n);
  }, 120_000);
});

// The same exact-approval Router02 swap on forks of the mainnets where signing is
// enabled. Each fork gets its own anvil; nothing is sent to the real chains.
describe.each([
  { name: "Base", marketId: "base-univ2-weth-usdc", forkUrl: process.env.REALDEX_FORK_URL_BASE ?? "https://mainnet.base.org" },
  { name: "Arbitrum One", marketId: "arb-univ2-weth-usdc", forkUrl: process.env.REALDEX_FORK_URL_ARBITRUM ?? "https://arb1.arbitrum.io/rpc" },
  { name: "Ethereum", marketId: "eth-univ2-weth-usdc", forkUrl: process.env.REALDEX_FORK_URL_ETHEREUM ?? "https://ethereum-rpc.publicnode.com" },
  { name: "Polygon PoS", marketId: "polygon-quickv2-wpol-usdce", forkUrl: process.env.REALDEX_FORK_URL_POLYGON ?? "https://polygon.drpc.org" },
  { name: "BNB Chain", marketId: "bnb-pancakev2-wbnb-usdt", forkUrl: process.env.REALDEX_FORK_URL_BNB ?? "https://bsc-dataseed.binance.org" },
  { name: "Avalanche C-Chain", marketId: "avax-joev1-wavax-usdc", forkUrl: process.env.REALDEX_FORK_URL_AVALANCHE ?? "https://api.avax.network/ext/bc/C/rpc" },
  { name: "Gnosis", marketId: "gnosis-sushiv2-wxdai-usdc", forkUrl: process.env.REALDEX_FORK_URL_GNOSIS ?? "https://rpc.gnosischain.com" },
])("Uniswap V2 swap on mainnet forks: $name", ({ marketId, forkUrl }) => {
  const m = parseMarketList(example).find(x => x.id === marketId)!;
  const port = 19545 + Math.floor(Math.random() * 1000);
  const url = `http://127.0.0.1:${port}`;
  let proc: ChildProcess;
  let n = 0;
  const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    const body = await response.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const sendTx = async (from: string, to: string, data: string, value = 0n) => {
    const hash = await rpcCall("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16) }]);
    for (let i = 0; i < 100; i++) { const r = await rpcCall("eth_getTransactionReceipt", [hash]); if (r) return r as { status: string }; await new Promise(res => setTimeout(res, 200)); }
    throw new Error("receipt not found: " + hash);
  };
  const read = async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"]));
  const forkReaders: V2Readers = {
    chainId: async () => Number(BigInt(await rpcCall("eth_chainId"))),
    head: async () => Number(BigInt(await rpcCall("eth_blockNumber"))),
    call: async (_rpcs, to, data, block) => String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(),
  };

  beforeAll(async () => {
    proc = spawn(ANVIL, ["--fork-url", forkUrl, "--port", String(port), "--silent"], { stdio: "ignore" });
    for (let i = 0; i < 150; i++) { try { await rpcCall("eth_blockNumber"); return; } catch { await new Promise(r => setTimeout(r, 300)); } }
    throw new Error("anvil did not start");
  }, 90_000);
  afterAll(() => { proc?.kill("SIGTERM"); });

  it("approves exactly, swaps WETH for USDC through Router02 and receives exactly the quote", async () => {
    expect(await forkReaders.chainId(m.rpcs)).toBe(m.chainId);
    const [from] = await rpcCall("eth_accounts") as string[];
    const weth = m.base.address, usdc = m.quote.address;
    expect((await sendTx(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    const now = Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));
    const plan = await buildV2SwapPlan({ market: m, tokenIn: weth, amountIn: 10n ** 16n, slippageBps: 50, recipient: from, nowSeconds: now, readers: forkReaders });
    expect(plan.chainId).toBe(m.chainId);
    const before = await read(usdc, ERC20.encodeFunctionData("balanceOf", [from]));
    expect((await sendTx(from, plan.approval.token, ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]))).status).toBe("0x1");
    await revalidateV2SwapPlan(plan, forkReaders);
    expect((await sendTx(from, plan.swap.to, plan.swap.data)).status).toBe("0x1");
    expect(await read(usdc, ERC20.encodeFunctionData("balanceOf", [from])) - before).toBe(plan.expectedOut);
    expect(await read(weth, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]))).toBe(0n);
  }, 180_000);
});

// A real V3 exactInputSingle through SwapRouter02 (wrapped in the deadline multicall) on forks of
// the chains that serve state. Each fork gets its own anvil; nothing is sent to the real chains.
describe.each([
  { name: "Base", venueId: "base-univ3", token: "WETH", mid: "0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf", weth: "0x4200000000000000000000000000000000000006", usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", forkUrl: process.env.REALDEX_FORK_URL_BASE ?? "https://mainnet.base.org" },
  { name: "Arbitrum One", venueId: "arb-univ3", token: "WETH", mid: undefined as string | undefined, weth: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", forkUrl: process.env.REALDEX_FORK_URL_ARBITRUM ?? "https://arb1.arbitrum.io/rpc" },
  { name: "Optimism", venueId: "op-univ3", token: "WETH", mid: undefined as string | undefined, weth: "0x4200000000000000000000000000000000000006", usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", forkUrl: process.env.REALDEX_FORK_URL_OPTIMISM ?? "https://mainnet.optimism.io" },
  { name: "BNB Chain (PancakeSwap V3)", venueId: "bnb-pancakev3", token: "WBNB", mid: undefined as string | undefined, weth: "0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c", usdc: "0x55d398326f99059fF775485246999027B3197955", forkUrl: process.env.REALDEX_FORK_URL_BNB ?? "https://bsc-dataseed.binance.org" },
  { name: "Unichain", venueId: "unichain-univ3", token: "WETH", mid: undefined as string | undefined, weth: "0x4200000000000000000000000000000000000006", usdc: "0x078D782b760474a361dDA0AF3839290b0EF57AD6", forkUrl: process.env.REALDEX_FORK_URL_UNICHAIN ?? "https://mainnet.unichain.org" },
  { name: "Zora", venueId: "zora-univ3", token: "WETH", mid: undefined as string | undefined, weth: "0x4200000000000000000000000000000000000006", usdc: "0xCccCCccc7021b32EBb4e8C08314bD62F7c653EC4", forkUrl: process.env.REALDEX_FORK_URL_ZORA ?? "https://rpc.zora.energy" },
  { name: "Ink", venueId: "ink-univ3", token: "WETH", mid: undefined as string | undefined, weth: "0x4200000000000000000000000000000000000006", usdc: "0xF1815bd50389c46847f0Bda824eC8da914045D14", forkUrl: process.env.REALDEX_FORK_URL_INK ?? "https://rpc-gel.inkonchain.com" },
  { name: "Linea (Uniswap V3)", venueId: "linea-univ3", token: "WETH", mid: undefined as string | undefined, weth: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", usdc: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", forkUrl: process.env.REALDEX_FORK_URL_LINEA ?? "https://rpc.linea.build" },
  { name: "Linea (PancakeSwap V3)", venueId: "linea-pancakev3", token: "WETH", mid: undefined as string | undefined, weth: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", usdc: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", forkUrl: process.env.REALDEX_FORK_URL_LINEA ?? "https://rpc.linea.build" },
  { name: "World Chain", venueId: "worldchain-univ3", token: "WETH", mid: undefined as string | undefined, weth: "0x4200000000000000000000000000000000000006", usdc: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1", forkUrl: process.env.REALDEX_FORK_URL_WORLDCHAIN ?? "https://worldchain-mainnet.g.alchemy.com/public" },
  { name: "Monad", venueId: "monad-univ3", token: "WMON", mid: undefined as string | undefined, weth: "0x3bd359C1119dA7Da1D913D1C4D2B7c461115433A", usdc: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", forkUrl: process.env.REALDEX_FORK_URL_MONAD ?? "https://monad-mainnet.drpc.org" },
])("Uniswap V3 swap on mainnet forks: $name", ({ venueId, mid, weth, usdc, forkUrl }) => {
  const venue = parseV3Venues(v3Example).find(x => x.id === venueId)!;
  const port = 20545 + Math.floor(Math.random() * 1000);
  const url = "http://127.0.0.1:" + port;
  let proc: ChildProcess;
  let n = 0;
  const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    const body = await response.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const sendTx = async (from: string, to: string, data: string, value = 0n) => {
    const hash = await rpcCall("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16) }]);
    for (let i = 0; i < 100; i++) { const r = await rpcCall("eth_getTransactionReceipt", [hash]); if (r) return r as { status: string }; await new Promise(res => setTimeout(res, 200)); }
    throw new Error("receipt not found: " + hash);
  };
  const read = async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"]));
  const forkReaders: V2Readers = {
    chainId: async () => Number(BigInt(await rpcCall("eth_chainId"))),
    head: async () => Number(BigInt(await rpcCall("eth_blockNumber"))),
    call: async (_rpcs, to, data, block) => String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(),
  };

  beforeAll(async () => {
    proc = spawn(ANVIL, ["--fork-url", forkUrl, "--port", String(port), "--silent"], { stdio: "ignore" });
    for (let i = 0; i < 150; i++) { try { await rpcCall("eth_blockNumber"); return; } catch { await new Promise(r => setTimeout(r, 300)); } }
    throw new Error("anvil did not start");
  }, 90_000);
  afterAll(() => { proc?.kill("SIGTERM"); });

  it("approves exactly, swaps through SwapRouter02 and receives exactly the quote", async () => {
    expect(await forkReaders.chainId(venue.rpcs)).toBe(venue.chainId);
    const [from] = await rpcCall("eth_accounts") as string[];
    expect((await sendTx(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    const now = Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));
    const routes = await bestRoute([], [venue], weth, usdc, 10n ** 16n, forkReaders, venue.chainId);
    const top = routes.find(r => r.kind === "v3" && r.hops === 1)!;
    expect(top.planner.kind).toBe("v3");
    if (top.planner.kind !== "v3") return;
    const plan = await buildV3SwapPlan({ venue, path: top.planner.path, fees: top.planner.fees, amountIn: 10n ** 16n, slippageBps: 50, recipient: from, nowSeconds: now, readers: forkReaders });
    expect(plan.expectedOut).toBe(top.amountOut);
    expect(plan.chainId).toBe(venue.chainId);
    const before = await read(usdc, ERC20.encodeFunctionData("balanceOf", [from]));
    expect((await sendTx(from, plan.approval.token, ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]))).status).toBe("0x1");
    await revalidateV3SwapPlan(plan, forkReaders, now);
    expect((await sendTx(from, plan.swap.to, plan.swap.data)).status).toBe("0x1");
    expect(await read(usdc, ERC20.encodeFunctionData("balanceOf", [from])) - before).toBe(plan.expectedOut);
    expect(await read(weth, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]))).toBe(0n);
  }, 180_000);

  // Two hops through a third token, priced by quoteExactInput and executed by exactInput.
  if (mid) it("swaps a two-hop path through SwapRouter02 and receives exactly the quote", async () => {
    const [from] = await rpcCall("eth_accounts") as string[];
    expect((await sendTx(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    const now = Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));
    const routes = await bestRoute([], [venue], weth, usdc, 10n ** 16n, forkReaders, venue.chainId, [mid]);
    const hop = routes.find(r => r.kind === "v3" && r.hops === 2)!;
    expect(hop.planner.kind).toBe("v3");
    if (hop.planner.kind !== "v3") return;
    expect(hop.planner.path.map(t => t.toLowerCase())).toEqual([weth, mid, usdc].map(t => t.toLowerCase()));
    const plan = await buildV3SwapPlan({ venue, path: hop.planner.path, fees: hop.planner.fees, amountIn: 10n ** 16n, slippageBps: 100, recipient: from, nowSeconds: now, readers: forkReaders });
    expect(plan.expectedOut).toBe(hop.amountOut);
    const before = await read(usdc, ERC20.encodeFunctionData("balanceOf", [from]));
    expect((await sendTx(from, plan.approval.token, ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]))).status).toBe("0x1");
    await revalidateV3SwapPlan(plan, forkReaders, now);
    expect((await sendTx(from, plan.swap.to, plan.swap.data)).status).toBe("0x1");
    expect(await read(usdc, ERC20.encodeFunctionData("balanceOf", [from])) - before).toBe(plan.expectedOut);
    expect(await read(weth, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]))).toBe(0n);
  }, 180_000);
});

// Solidly-style swaps (Aerodrome, Velodrome V2) and their Slipstream pools through the real routers,
// on forks of the chains that serve state. Each fork gets its own anvil; nothing reaches the real chains.
describe.each([
  { name: "Base (Aerodrome)", venueId: "base-aerodrome", weth: "0x4200000000000000000000000000000000000006", usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", stableOut: "0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA", forkUrl: process.env.REALDEX_FORK_URL_BASE ?? "https://mainnet.base.org" },
  { name: "Optimism (Velodrome V2)", venueId: "op-velodrome", weth: "0x4200000000000000000000000000000000000006", usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", stableOut: "0x7F5c764cBc14f9669B88837ca1490cCa17c31607", forkUrl: process.env.REALDEX_FORK_URL_OPTIMISM ?? "https://mainnet.optimism.io" },
])("Solidly swap on mainnet forks: $name", ({ venueId, weth, usdc, stableOut, forkUrl }) => {
  const venue = parseSolidlyVenues(solidlyExample).find(x => x.id === venueId)!;
  const port = 21545 + Math.floor(Math.random() * 1000);
  const url = "http://127.0.0.1:" + port;
  let proc: ChildProcess;
  let n = 0;
  const rpcCall = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++n, method, params }) });
    const body = await response.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const sendTx = async (from: string, to: string, data: string, value = 0n) => {
    const hash = await rpcCall("eth_sendTransaction", [{ from, to, data, value: "0x" + value.toString(16) }]);
    for (let i = 0; i < 100; i++) { const r = await rpcCall("eth_getTransactionReceipt", [hash]); if (r) return r as { status: string }; await new Promise(res => setTimeout(res, 200)); }
    throw new Error("receipt not found: " + hash);
  };
  const read = async (to: string, data: string) => BigInt(await rpcCall("eth_call", [{ to, data }, "latest"]));
  const forkReaders: V2Readers = {
    chainId: async () => Number(BigInt(await rpcCall("eth_chainId"))),
    head: async () => Number(BigInt(await rpcCall("eth_blockNumber"))),
    call: async (_rpcs, to, data, block) => String(await rpcCall("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(),
  };
  const nowTs = async () => Number(BigInt((await rpcCall("eth_getBlockByNumber", ["latest", false])).timestamp));

  // Plans, approves exactly, revalidates, swaps, and checks the received amount against the quote.
  const swap = async (from: string, tokenIn: string, tokenOut: string, amountIn: bigint, pick: (r: UnifiedRoute) => boolean, extra: string[] = []) => {
    const now = await nowTs();
    const routes = await bestRoute([], [], tokenIn, tokenOut, amountIn, forkReaders, venue.chainId, extra, [venue]);
    const top = routes.find(pick);
    expect(top?.planner.kind).toBe("solidly");
    if (!top || top.planner.kind !== "solidly") throw new Error("route not found");
    const plan = await buildSolidlySwapPlan({ venue, routes: top.planner.routes, amountIn, slippageBps: 50, recipient: from, nowSeconds: now, readers: forkReaders });
    expect(plan.expectedOut).toBe(top.amountOut);
    expect(plan.chainId).toBe(venue.chainId);
    const before = await read(tokenOut, ERC20.encodeFunctionData("balanceOf", [from]));
    expect((await sendTx(from, plan.approval.token, ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]))).status).toBe("0x1");
    await revalidateSolidlySwapPlan(plan, forkReaders, now);
    expect((await sendTx(from, plan.swap.to, plan.swap.data)).status).toBe("0x1");
    const received = await read(tokenOut, ERC20.encodeFunctionData("balanceOf", [from])) - before;
    // Aerodrome Slipstream pools charge a dynamic fee that can come in below the quoter's, so the
    // user may receive slightly more than quoted: never less, and at most 0.1% more.
    if (venue.slipstream && plan.swap.to === venue.slipstream.swapRouter) { expect(received >= plan.expectedOut).toBe(true); expect(received <= plan.expectedOut + plan.expectedOut / 1000n).toBe(true); }
    else expect(received).toBe(plan.expectedOut);
    expect(await read(tokenIn, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]))).toBe(0n);
    return plan;
  };

  beforeAll(async () => {
    proc = spawn(ANVIL, ["--fork-url", forkUrl, "--port", String(port), "--silent"], { stdio: "ignore" });
    for (let i = 0; i < 150; i++) { try { await rpcCall("eth_blockNumber"); return; } catch { await new Promise(r => setTimeout(r, 300)); } }
    throw new Error("anvil did not start");
  }, 90_000);
  afterAll(() => { proc?.kill("SIGTERM"); });

  it("swaps WETH for USDC through a volatile pool and receives exactly the quote", async () => {
    expect(await forkReaders.chainId(venue.rpcs)).toBe(venue.chainId);
    const [from] = await rpcCall("eth_accounts") as string[];
    expect((await sendTx(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    const plan = await swap(from, weth, usdc, 10n ** 16n, r => r.id === `solidly:${venueId}:v`);
    expect(plan.route.legs[0].stable).toBe(false);
    expect(plan.swap.to).toBe(venue.router);
  }, 180_000);

  it("swaps USDC through a stable pool and receives exactly the quote", async () => {
    const [from] = await rpcCall("eth_accounts") as string[];
    expect((await sendTx(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    await swap(from, weth, usdc, 10n ** 16n, r => r.id === `solidly:${venueId}:v`);
    const plan = await swap(from, usdc, stableOut, 5_000_000n, r => r.id === `solidly:${venueId}:s`);
    expect(plan.route.legs[0].stable).toBe(true);
  }, 180_000);

  it("swaps two hops (volatile then stable) through the router and receives exactly the quote", async () => {
    const [from] = await rpcCall("eth_accounts") as string[];
    expect((await sendTx(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    const plan = await swap(from, weth, stableOut, 10n ** 16n, r => r.hops === 2 && r.planner.kind === "solidly" && r.planner.routes.map(l => l.stable).join() === "false,true", [usdc]);
    expect(plan.route.path.map(t => t.toLowerCase())).toEqual([weth, usdc, stableOut].map(t => t.toLowerCase()));
  }, 180_000);

  it("swaps through a Slipstream pool and receives exactly the quote", async () => {
    const [from] = await rpcCall("eth_accounts") as string[];
    expect((await sendTx(from, weth, ERC20.encodeFunctionData("deposit"), 10n ** 17n)).status).toBe("0x1");
    const plan = await swap(from, weth, usdc, 10n ** 16n, r => r.id === `solidly:${venueId}:cl100`);
    expect(plan.route.legs[0].tickSpacing).toBe(100);
    expect(plan.swap.to).toBe(venue.slipstream!.swapRouter);
  }, 180_000);
});
