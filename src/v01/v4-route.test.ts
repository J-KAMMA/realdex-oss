import { AbiCoder, Interface } from "ethers";
import { describe, expect, it } from "vitest";
import { buildSwapStep, planCrosschain } from "./crosschain";
import { hintedRoute, kyberRouteHints } from "./route-hints";
import {
  V4_PERMIT2, buildV4SwapPlan, candidateKeys, decodeV4PermitAllowance, parseV4Venues, quoteV4Venues, revalidateV4SwapPlan, v4PermitAllowanceCall, v4PoolId, v4PoolKey,
  assertV4KeyAcceptable, type V4PoolKey, type V4VenueSpec,
} from "./v4-route";
import venuesExample from "./v4-venues.example.json";
import type { V2Readers } from "./v2-route";
import { bestRoute } from "./v3-route";

// Uniswap V4. The chain is simulated: every read goes through one reader set that stands for "all listed hosts agreed",
// and a fault throws the way a disagreement or a revert does. Pool ids in the first block were read from Ethereum mainnet.
const venues = parseV4Venues(venuesExample);
const venue = venues.find(v => v.id === "eth-univ4")!;
const USDC = "0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48", USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7", WETH = "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2";
const ZERO = "0x" + "00".repeat(20);
const HOOK = "0x0000113dcf4add69999fad8f20f2b63f979bfcc0";
const RECIPIENT = "0x" + "cd".repeat(20), ACCOUNT = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const lc = (s: string) => s.toLowerCase();
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");
const coder = AbiCoder.defaultAbiCoder();

const STATE_VIEW = new Interface(["function poolManager() view returns (address)", "function getSlot0(bytes32) view returns (uint160,int24,uint24,uint24)", "function getLiquidity(bytes32) view returns (uint128)"]);
const QUOTER = new Interface(["function poolManager() view returns (address)", "function quoteExactInputSingle(((address,address,uint24,int24,address),bool,uint128,bytes)) returns (uint256,uint256)"]);
const ROUTER = new Interface(["function poolManager() view returns (address)", "function execute(bytes,bytes[],uint256) payable"]);
const PERMIT2 = new Interface(["function approve(address,address,uint160,uint48)", "function allowance(address,address,address) view returns (uint160,uint48,uint48)"]);

describe("pool ids (read from mainnet)", () => {
  it("hashes the key the way the PoolManager does, for ERC-20 and native pools", () => {
    expect(v4PoolId(v4PoolKey(USDC, USDT, 7, 1))).toBe("0x0fb0e40cec3bb23e13abc585958a93c796fbea56955e19a23727a716a0423239");
    expect(v4PoolId(v4PoolKey(USDT, USDC, 100, 1))).toBe("0xe018f09af38956affdfeab72c2cefbcd4e6fee44d09df7525ec9dba3e51356a5");
    expect(v4PoolId(v4PoolKey(USDC, USDT, 500, 10))).toBe("0x3ad280c97568a027da5e10bf3e757886fc4e2fa301959d7bb6c296d3e39f30b5");
    // currency 0x0 is the native coin: ETH/USDC 0.05% on Ethereum
    expect(v4PoolId(v4PoolKey(USDC, ZERO, 500, 10))).toBe("0x21c67e77068de97969ba93d4aab21826d33ca12bb9f565d8496e8fda8a82ca27");
  });
  it("orders the currencies, whichever way they are given", () => {
    const k = v4PoolKey(USDT, USDC, 7, 1);
    expect(k.currency0).toBe(USDC);
    expect(k.currency1).toBe(USDT);
    expect(v4PoolId(v4PoolKey(USDC, USDT, 7, 1))).toBe(v4PoolId(k));
    expect(() => v4PoolKey(USDC, USDC, 7, 1)).toThrow("V4_ROUTE_INVALID");
  });
});

describe("parseV4Venues", () => {
  const entry = (over: Record<string, unknown> = {}) => ({ ...venuesExample.venues[0], ...over });
  const list = (venuesIn: unknown[]) => ({ schema: "realdex.v4-venues.v1", venues: venuesIn });
  it("accepts the shipped list, which names no hook", () => {
    expect(venues.map(v => v.id)).toEqual(["eth-univ4", "base-univ4", "arb-univ4", "op-univ4", "polygon-univ4"]);
    expect(venues.every(v => v.hookAllowlist.length === 0 && v.permit2 === V4_PERMIT2)).toBe(true);
  });
  it("refuses unknown fields, kinds, a Permit2 that is not the canonical one, repeated addresses, bad tiers and a zero hook entry", () => {
    expect(() => parseV4Venues({ ...list([entry()]), extra: 1 })).toThrow("V4_VENUES_INVALID");
    expect(() => parseV4Venues(list([entry({ kind: "uniswap-v3" })]))).toThrow("V4_VENUES_KIND_UNSUPPORTED");
    expect(() => parseV4Venues(list([entry({ permit2: "0x" + "11".repeat(20) })]))).toThrow("V4_VENUES_PERMIT2_UNSUPPORTED");
    expect(() => parseV4Venues(list([entry({ quoter: venue.stateView })]))).toThrow("V4_VENUES_ENTRY_INVALID");
    expect(() => parseV4Venues(list([entry({ tiers: [{ fee: 0x800000, tickSpacing: 60 }] })]))).toThrow("V4_VENUES_ENTRY_INVALID");
    expect(() => parseV4Venues(list([entry({ tiers: [{ fee: 100, tickSpacing: 0 }] })]))).toThrow("V4_VENUES_ENTRY_INVALID");
    expect(() => parseV4Venues(list([entry({ hookAllowlist: [ZERO] })]))).toThrow("V4_VENUES_ENTRY_INVALID");
    expect(() => parseV4Venues(list([entry({ hookAllowlist: ["0x1234"] })]))).toThrow("V4_VENUES_ADDRESS_INVALID");
    expect(() => parseV4Venues(list([entry(), entry()]))).toThrow("V4_VENUES_ENTRY_INVALID");
    expect(() => parseV4Venues(list([entry({ rpcs: ["https://one.example/rpc"] })]))).toThrow();
  });
});

describe("hooks", () => {
  const hooked = { ...v4PoolKey(USDC, USDT, 100, 1), hooks: HOOK };
  it("accepts only the zero address unless the venue lists the hook", () => {
    expect(() => assertV4KeyAcceptable(venue, v4PoolKey(USDC, USDT, 100, 1))).not.toThrow();
    expect(() => assertV4KeyAcceptable(venue, hooked)).toThrow("V4_HOOK_NOT_ALLOWED");
    expect(() => assertV4KeyAcceptable({ hookAllowlist: [HOOK] }, hooked)).not.toThrow();
    expect(() => assertV4KeyAcceptable({ hookAllowlist: ["0x" + "22".repeat(20)] }, hooked)).toThrow("V4_HOOK_NOT_ALLOWED");
  });
  it("skips native pools and refuses a dynamic-fee flag", () => {
    expect(() => assertV4KeyAcceptable(venue, v4PoolKey(USDC, ZERO, 500, 10))).toThrow("V4_NATIVE_POOL_SKIPPED");
    expect(() => assertV4KeyAcceptable(venue, { ...v4PoolKey(USDC, USDT, 100, 1), fee: 0x800000 })).toThrow("V4_ROUTE_INVALID");
  });
  it("never tries a hooked key on its own: discovery builds only hookless keys, and a named hooked key is dropped unless listed", () => {
    expect(candidateKeys(venue, USDC, USDT).every(k => k.hooks === ZERO)).toBe(true);
    expect(candidateKeys(venue, USDC, USDT, [hooked]).some(k => k.hooks === HOOK)).toBe(false);
    expect(candidateKeys({ ...venue, hookAllowlist: [HOOK] }, USDC, USDT, [hooked]).some(k => k.hooks === HOOK)).toBe(true);
    // stable tiers are only tried for a stablecoin pair
    expect(candidateKeys(venue, USDC, USDT).length).toBe(8);
    expect(candidateKeys(venue, USDC, WETH).length).toBe(4);
  });
});

type World = {
  /** Live pools by id: liquidity and price (USDT base units out per USDC base unit, in millionths). */
  pools: Map<string, { liquidity: bigint; sqrtPrice: bigint; rate: bigint }>;
  head: number; chainId: number; diverge: boolean; quoterManager?: string; quoteReverts: boolean; calls: string[]; permit: { amount: bigint; expiration: number };
};
const world = (keys: { key: V4PoolKey; rate?: bigint; liquidity?: bigint }[] = [{ key: v4PoolKey(USDC, USDT, 7, 1), rate: 1_001_000n }, { key: v4PoolKey(USDC, USDT, 100, 1), rate: 1_000_500n }], over: Partial<World> = {}): World => ({
  pools: new Map(keys.map(k => [v4PoolId(k.key), { liquidity: k.liquidity ?? 10n ** 15n, sqrtPrice: 1n << 96n, rate: k.rate ?? 1_000_000n }])),
  head: 1000, chainId: 1, diverge: false, quoteReverts: false, calls: [], permit: { amount: 0n, expiration: 0 }, ...over,
});

function chain(w: World): V2Readers {
  return {
    chainId: async () => w.chainId,
    head: async () => w.head,
    call: async (_rpcs, to, data) => {
      if (w.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      const t = lc(to), sel = data.slice(0, 10);
      w.calls.push(t + ":" + sel);
      if (sel === STATE_VIEW.getFunction("poolManager")!.selector) {
        if (t === venue.stateView || t === venue.universalRouter) return "0x" + pad(venue.poolManager);
        if (t === venue.quoter) return "0x" + pad(w.quoterManager ?? venue.poolManager);
      }
      if (t === venue.stateView) {
        const [id] = STATE_VIEW.decodeFunctionData(sel === STATE_VIEW.getFunction("getSlot0")!.selector ? "getSlot0" : "getLiquidity", data);
        const pool = w.pools.get(id);
        if (sel === STATE_VIEW.getFunction("getLiquidity")!.selector) return "0x" + pad(pool?.liquidity ?? 0n);
        if (sel === STATE_VIEW.getFunction("getSlot0")!.selector) return "0x" + pad(pool?.sqrtPrice ?? 0n) + pad(0n) + pad(0n) + pad(100n);
      }
      if (t === venue.quoter && sel === QUOTER.getFunction("quoteExactInputSingle")!.selector) {
        if (w.quoteReverts) throw new Error("execution reverted");
        const [[poolKey, zeroForOne, amount]] = QUOTER.decodeFunctionData("quoteExactInputSingle", data);
        const pool = w.pools.get(v4PoolId({ currency0: lc(poolKey[0]), currency1: lc(poolKey[1]), fee: Number(poolKey[2]), tickSpacing: Number(poolKey[3]), hooks: lc(poolKey[4]) }));
        if (!pool) throw new Error("execution reverted");
        void zeroForOne;
        return "0x" + pad(BigInt(amount) * pool.rate / 1_000_000n) + pad(150_000n);
      }
      if (t === V4_PERMIT2 && sel === PERMIT2.getFunction("allowance")!.selector) return "0x" + pad(w.permit.amount) + pad(BigInt(w.permit.expiration)) + pad(0n);
      throw new Error("V01_PRICE_RPC_FAILED " + to);
    },
  };
}

const AMOUNT = 10_000n * 10n ** 6n;
const build = (readers: V2Readers, over: Partial<Parameters<typeof buildV4SwapPlan>[0]> = {}) => buildV4SwapPlan({ venue, key: v4PoolKey(USDC, USDT, 7, 1), tokenIn: USDC, tokenOut: USDT, amountIn: AMOUNT, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers, ...over });

describe("quoteV4Venues", () => {
  it("reads the amount from the V4Quoter in every live pool of the venue, best first, and reports the fee", async () => {
    const quotes = await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(world()));
    expect(quotes.map(q => q.fees[0])).toEqual([7, 100]);
    expect(quotes[0].amountOut).toBe(AMOUNT * 1_001_000n / 1_000_000n);
    expect(quotes[0].poolId).toBe("0x0fb0e40cec3bb23e13abc585958a93c796fbea56955e19a23727a716a0423239");
    expect(quotes[0].id.startsWith("v4:eth-univ4:")).toBe(true);
    const back = await quoteV4Venues([venue], USDT, USDC, AMOUNT, chain(world()));
    expect(back[0].path).toEqual([USDT, USDC]);
  });
  it("leaves out pools that do not exist, have no liquidity or no price, or that the quoter rejects", async () => {
    expect(await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(world([])))).toEqual([]);
    expect(await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(world([{ key: v4PoolKey(USDC, USDT, 7, 1), liquidity: 0n }])))).toEqual([]);
    expect(await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(world(undefined, { quoteReverts: true })))).toEqual([]);
    const noPrice = world(); for (const p of noPrice.pools.values()) p.sqrtPrice = 0n;
    expect(await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(noPrice))).toEqual([]);
  });
  it("fails closed when the hosts disagree, the chain is wrong, or the quoter does not belong to the PoolManager", async () => {
    expect(await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(world(undefined, { diverge: true })))).toEqual([]);
    expect(await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(world(undefined, { chainId: 8453 })))).toEqual([]);
    expect(await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(world(undefined, { quoterManager: "0x" + "99".repeat(20) })))).toEqual([]);
  });
  it("does not use a hooked pool even when it is the deepest and the best, unless the hook is listed", async () => {
    const hookedKey = { ...v4PoolKey(USDC, USDT, 100, 1), hooks: HOOK };
    const w = world([{ key: v4PoolKey(USDC, USDT, 7, 1), rate: 1_000_000n }, { key: hookedKey, rate: 1_010_000n }]);
    const refused = await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(w), [hookedKey]);
    expect(refused.map(q => q.key.hooks)).toEqual([ZERO]);
    const listed = await quoteV4Venues([{ ...venue, hookAllowlist: [HOOK] }], USDC, USDT, AMOUNT, chain(w), [hookedKey]);
    expect(listed[0].key.hooks).toBe(HOOK);
  });
  it("skips native pools: only ERC-20 routes are quoted", async () => {
    await expect(quoteV4Venues([venue], "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee", USDC, AMOUNT, chain(world()))).rejects.toThrow("V4_ROUTE_INVALID");
    const nativeKey = v4PoolKey(USDC, ZERO, 500, 10);
    expect(await quoteV4Venues([venue], USDC, WETH, AMOUNT, chain(world([{ key: nativeKey }])), [nativeKey])).toEqual([]);
  });
  it("is one agreed read per question: the venue's identity is proved once, and pools are asked in parallel at one block", async () => {
    const w = world();
    await quoteV4Venues([venue], USDC, USDT, AMOUNT, chain(w));
    expect(w.calls.filter(c => c.endsWith(STATE_VIEW.getFunction("poolManager")!.selector)).length).toBe(3);
    expect(w.calls.filter(c => c.endsWith(STATE_VIEW.getFunction("getLiquidity")!.selector)).length).toBe(8);
  });
});

describe("buildV4SwapPlan", () => {
  it("builds calldata that decodes to exactly the plan, with two exact allowances and a short expiry", async () => {
    const plan = await build(chain(world()));
    expect(plan.expectedOut).toBe(AMOUNT * 1_001_000n / 1_000_000n);
    expect(plan.amountOutMin).toBe(plan.expectedOut * 9_950n / 10_000n);
    expect(plan.deadline).toBe(NOW + 300);
    // allowance 1: token to Permit2, exactly the amount in
    expect(plan.approval).toEqual({ token: USDC, spender: V4_PERMIT2, amount: AMOUNT });
    // allowance 2: Permit2 to the UniversalRouter, exactly the amount in, expiring with the plan
    const permit = PERMIT2.parseTransaction({ data: plan.permit.data })!;
    expect(permit.name).toBe("approve");
    expect([lc(permit.args[0]), lc(permit.args[1]), BigInt(permit.args[2]), Number(permit.args[3])]).toEqual([USDC, venue.universalRouter, AMOUNT, NOW + 300]);
    expect(plan.permit.to).toBe(V4_PERMIT2);
    expect(plan.permit.expiration).toBe(NOW + 300);
    expect(BigInt(permit.args[2]) < (1n << 160n) - 1n).toBe(true); // never Permit2's "unlimited" value
    // the swap: execute(0x10, [actions, params], deadline) with SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE
    const exec = ROUTER.parseTransaction({ data: plan.swap.data })!;
    expect(exec.args[0]).toBe("0x10");
    expect(Number(exec.args[2])).toBe(NOW + 300);
    const [actions, params] = coder.decode(["bytes", "bytes[]"], exec.args[1][0]);
    expect(actions).toBe("0x060c0e");
    const [swap] = coder.decode(["((address,address,uint24,int24,address),bool,uint128,uint128,bytes)"], params[0]);
    expect(swap[0].map((x: unknown) => (typeof x === "string" ? lc(x) : Number(x)))).toEqual([USDC, USDT, 7, 1, ZERO]);
    expect([swap[1], BigInt(swap[2]), BigInt(swap[3]), swap[4]]).toEqual([true, AMOUNT, plan.amountOutMin, "0x"]);
    const [settleToken, settleMax] = coder.decode(["address", "uint256"], params[1]);
    expect([lc(settleToken), BigInt(settleMax)]).toEqual([USDC, AMOUNT]);
    const [takeToken, takeTo, takeAmount] = coder.decode(["address", "address", "uint256"], params[2]);
    expect([lc(takeToken), lc(takeTo), BigInt(takeAmount)]).toEqual([USDT, RECIPIENT, 0n]);
    expect(plan.swap.to).toBe(venue.universalRouter);
  });
  it("sets zeroForOne from the direction of the swap", async () => {
    const plan = await build(chain(world()), { tokenIn: USDT, tokenOut: USDC });
    const exec = ROUTER.parseTransaction({ data: plan.swap.data })!;
    const [, params] = coder.decode(["bytes", "bytes[]"], exec.args[1][0]);
    const [swap] = coder.decode(["((address,address,uint24,int24,address),bool,uint128,uint128,bytes)"], params[0]);
    expect(swap[1]).toBe(false);
  });
  it("refuses bad input, a hooked pool, a native pool, a pool that is gone and a quote that fails", async () => {
    const r = chain(world());
    await expect(build(r, { amountIn: 0n })).rejects.toThrow("V4_AMOUNT_INVALID");
    await expect(build(r, { slippageBps: 5_000 })).rejects.toThrow("V4_SLIPPAGE_INVALID");
    await expect(build(r, { recipient: ZERO })).rejects.toThrow("V4_ADDRESS_INVALID");
    await expect(build(r, { recipient: V4_PERMIT2 })).rejects.toThrow("V4_ADDRESS_INVALID");
    await expect(build(r, { tokenOut: "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee" })).rejects.toThrow("V4_ROUTE_INVALID");
    await expect(build(r, { key: { ...v4PoolKey(USDC, USDT, 7, 1), hooks: HOOK } })).rejects.toThrow("V4_HOOK_NOT_ALLOWED");
    await expect(build(r, { key: v4PoolKey(USDC, ZERO, 500, 10) })).rejects.toThrow("V4_NATIVE_POOL_SKIPPED");
    await expect(build(r, { key: v4PoolKey(USDC, USDT, 3000, 60) })).rejects.toThrow("V4_POOL_NOT_FOUND");
    await expect(build(chain(world(undefined, { quoteReverts: true })))).rejects.toThrow("V4_QUOTE_REJECTED");
    await expect(build(chain(world(undefined, { diverge: true })))).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
    await expect(build(chain(world(undefined, { chainId: 8453 })))).rejects.toThrow("V4_CHAIN_MISMATCH");
    await expect(buildV4SwapPlan({ venue: { ...venue, chainId: 999999 }, key: v4PoolKey(USDC, USDT, 7, 1), tokenIn: USDC, tokenOut: USDT, amountIn: AMOUNT, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers: r })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
  it("revalidates at a fresh block and refuses a worse quote, an expired plan and a changed identity", async () => {
    const plan = await build(chain(world()));
    expect((await revalidateV4SwapPlan(plan, chain(world()), NOW)).expectedOut).toBe(plan.expectedOut);
    await expect(revalidateV4SwapPlan(plan, chain(world([{ key: v4PoolKey(USDC, USDT, 7, 1), rate: 990_000n }])), NOW)).rejects.toThrow("V4_QUOTE_BELOW_MINIMUM");
    await expect(revalidateV4SwapPlan(plan, chain(world()), NOW + 301)).rejects.toThrow("V4_DEADLINE_INVALID");
    await expect(revalidateV4SwapPlan(plan, chain(world()), NOW - 400)).rejects.toThrow("V4_DEADLINE_INVALID");
    await expect(revalidateV4SwapPlan(plan, chain(world(undefined, { quoterManager: "0x" + "99".repeat(20) })), NOW)).rejects.toThrow("V4_IDENTITY_MISMATCH");
    await expect(revalidateV4SwapPlan(plan, chain(world([])), NOW)).rejects.toThrow("V4_POOL_NOT_FOUND");
    await expect(revalidateV4SwapPlan(plan, chain(world(undefined, { diverge: true })), NOW)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
  it("refuses a plan whose allowances or calldata were altered", async () => {
    const plan = await build(chain(world()));
    const r = chain(world());
    const altered = (patch: (p: typeof plan) => void) => { const p = structuredClone(plan); patch(p); return p; };
    // a larger token allowance, a larger Permit2 allowance, a different spender, a longer expiry, or Permit2's unlimited value
    await expect(revalidateV4SwapPlan(altered(p => { p.approval.amount = AMOUNT * 2n; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.approval.spender = venue.universalRouter; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.permit.amount = AMOUNT * 2n; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.permit.expiration += 3600; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.permit.data = PERMIT2.encodeFunctionData("approve", [USDC, venue.universalRouter, (1n << 160n) - 1n, NOW + 300]); }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.permit.data = PERMIT2.encodeFunctionData("approve", [USDC, "0x" + "ee".repeat(20), AMOUNT, NOW + 300]); }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.amountOutMin = 1n; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.route.recipient = ACCOUNT; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.route.key = { ...p.route.key, hooks: HOOK }; }), r)).rejects.toThrow("V4_HOOK_NOT_ALLOWED");
    await expect(revalidateV4SwapPlan(altered(p => { p.route.key = { ...p.route.key, fee: 8 }; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
    await expect(revalidateV4SwapPlan(altered(p => { p.swap.data = ROUTER.encodeFunctionData("execute", ["0x10", [], NOW + 300]); }), r)).rejects.toThrow();
    await expect(revalidateV4SwapPlan(altered(p => { p.swap.to = V4_PERMIT2; }), r)).rejects.toThrow("V4_CALLDATA_MISMATCH");
  });
  it("reads the Permit2 allowance the runner checks", () => {
    expect(v4PermitAllowanceCall(ACCOUNT, USDC, venue.universalRouter)).toBe(PERMIT2.encodeFunctionData("allowance", [ACCOUNT, USDC, venue.universalRouter]));
    expect(decodeV4PermitAllowance("0x" + pad(5n) + pad(77n) + pad(1n))).toEqual({ amount: 5n, expiration: 77 });
    expect(() => decodeV4PermitAllowance("0x1234")).toThrow("V4_ALLOWANCE_UNREADABLE");
  });
});

describe("through the planner", () => {
  const request = (readers: V2Readers, over: Record<string, unknown> = {}) => ({ from: { chainId: 1, token: USDC, amount: AMOUNT }, to: { chainId: 1, token: USDT }, recipient: RECIPIENT, account: ACCOUNT, v2Markets: [], v3Venues: [], v4Venues: [venue], readers, nowSeconds: NOW, ...over });
  it("ranks V4 with the others and reports 2 allowances and 3 signatures for the swap, or 1 as a batch", async () => {
    const plan = await planCrosschain(request(chain(world())));
    expect(plan.rejections).toEqual([]);
    const c = plan.candidates[0];
    expect(c.sourceRoute!.kind).toBe("v4");
    expect(c.sourceRoute!.id.startsWith("v4:eth-univ4:")).toBe(true);
    expect(c.steps).toEqual([{ kind: "swap", chainId: 1, approvals: 2, signatures: 3 }]);
    const batched = await planCrosschain(request(chain(world()), { atomicBatch: true }));
    expect(batched.candidates[0].steps).toEqual([{ kind: "swap", chainId: 1, approvals: 2, signatures: 1 }]);
  });
  it("builds exactly the planned pool, or refuses with CROSSCHAIN_ROUTE_CHANGED", async () => {
    const [planned] = await bestRoute([], [], USDC, USDT, AMOUNT, chain(world()), 1, [], [], false, [], undefined, [], [venue]);
    expect(planned.kind).toBe("v4");
    const step = (route: typeof planned, w: World) => buildSwapStep({ chainId: 1, tokenIn: USDC, tokenOut: USDT, amountIn: AMOUNT, recipient: RECIPIENT, slippageBps: 50, nowSeconds: NOW, readers: chain(w), v2Markets: [], v3Venues: [], v4Venues: [venue], route });
    const built = await step(planned, world());
    expect(built.plan.kind === "v4" && built.plan.plan.route.poolId).toBe(planned.kind === "v4" ? planned.planner.poolId : "");
    expect(built.permit?.expiration).toBe(NOW + 300);
    // the planned pool (fee 7) lost its liquidity: the other pool is not swapped in
    await expect(step(planned, world([{ key: v4PoolKey(USDC, USDT, 100, 1), rate: 1_000_500n }]))).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    await expect(step(planned, world([]))).rejects.toThrow();
  });
  it("lists nothing from V4 on a chain without a V4 venue, and when no pool is live", async () => {
    expect((await planCrosschain(request(chain(world([])))).catch(() => ({ candidates: [] }))).candidates).toEqual([]);
    const none = await bestRoute([], [], USDC, USDT, AMOUNT, chain(world()), 8453, [], [], false, [], undefined, [], [venue]);
    expect(none).toEqual([]);
  });
});

describe("route hints", () => {
  const poolOf = (key: V4PoolKey, extra: Record<string, unknown> = {}, pool = v4PoolId(key)) => ({ pool, tokenIn: USDC, tokenOut: USDT, exchange: "uniswap-v4", poolType: "uniswap-v4", poolExtra: { router: venue.universalRouter, manager: venue.poolManager, fee: key.fee, tickSpacing: key.tickSpacing, hookAddress: key.hooks, ...extra } });
  const fetchWith = (swap: unknown, calls: string[] = []) => (async (url: string) => { calls.push(String(url)); return { ok: true, text: async () => JSON.stringify({ data: { routeSummary: { amountOut: "10010000000", route: [[swap]] } } }) } as Response; }) as unknown as typeof fetch;
  const query = { chainId: 1, tokenIn: USDC, tokenOut: USDT, amountIn: AMOUNT, v2Markets: [], v3Venues: [], solidlyVenues: [], v4Venues: [venue] };

  it("asks for the two V4 source names and takes the pool key only when it hashes to the pool id the finder gave", async () => {
    const key = v4PoolKey(USDC, USDT, 7, 1), calls: string[] = [];
    const hint = await kyberRouteHints(fetchWith(poolOf(key), calls))(query);
    expect(calls[0]).toContain("includedSources=uniswap-v4,uniswap-v4-stable-stable");
    expect(hint?.v4VenueIds).toEqual(["eth-univ4"]);
    expect(hint?.v4Keys).toEqual([key]);
    // a pool id that does not match the fields: the venue is named, the key is dropped
    const wrong = await kyberRouteHints(fetchWith(poolOf(key, {}, "0x" + "11".repeat(32))))(query);
    expect(wrong?.v4VenueIds).toEqual(["eth-univ4"]);
    expect(wrong?.v4Keys).toEqual([]);
    // a manager or router that is not the listed one is a route we cannot build: no hint at all
    expect(await kyberRouteHints(fetchWith(poolOf(key, { manager: "0x" + "22".repeat(20) })))(query)).toBeNull();
    // no V4 venue on the list: V4 is not asked for
    const none: string[] = [];
    await kyberRouteHints(fetchWith(poolOf(key), none))({ ...query, v4Venues: [] }).catch(() => null);
    expect(none.every(u => !u.includes("uniswap-v4"))).toBe(true);
  });
  it("a hooked pool named by the finder is hinted but never quoted; the plain pool is found by discovery", async () => {
    const hookedKey = { ...v4PoolKey(USDC, USDT, 100, 1), hooks: HOOK };
    const w = world([{ key: v4PoolKey(USDC, USDT, 7, 1), rate: 1_000_000n }, { key: hookedKey, rate: 1_010_000n }]);
    const routes = await hintedRoute(kyberRouteHints(fetchWith(poolOf({ ...hookedKey, fee: 100 }, { hookAddress: HOOK }))), [], [], USDC, USDT, AMOUNT, chain(w), 1, [], [], [], { v4Venues: [venue] });
    expect(routes.map(r => r.kind)).toEqual(["v4"]);
    expect(routes[0].kind === "v4" && routes[0].planner.key.hooks).toBe(ZERO);
    expect(routes[0].amountOut).toBe(AMOUNT);
  });
  it("a key only the finder knows (outside the venue's tiers) is checked and quoted like any other", async () => {
    const odd = v4PoolKey(USDC, USDT, 12, 1);
    const w = world([{ key: odd, rate: 1_002_000n }]);
    const routes = await hintedRoute(kyberRouteHints(fetchWith(poolOf(odd))), [], [], USDC, USDT, AMOUNT, chain(w), 1, [], [], [], { v4Venues: [venue] });
    expect(routes[0].kind === "v4" && routes[0].planner.key.fee).toBe(12);
  });
});
