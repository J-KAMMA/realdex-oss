import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import marketExample from "./market-list.example.json";
import { parseMarketList } from "./uniswap-v2-market";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, v2AmountOut, type V2Readers } from "./v2-route";
import { bestRoute, buildV3SwapPlan, decodeV3Path, encodeV3Path, parseV3Venues, revalidateV3SwapPlan, type V3SwapPlan, type V3VenueSpec } from "./v3-route";
import venuesExample from "./v3-venues.example.json";

const venues = parseV3Venues(venuesExample);
const venue = venues.find(v => v.id === "base-sepolia-univ3")!;
const v2market = parseMarketList(marketExample).find(m => m.id === "base-sepolia-univ2-weth-usdc")!;
const WETH = v2market.base.address, USDC = v2market.quote.address;
const X = "0x" + "cd".repeat(20);
const RECIPIENT = "0x" + "ab".repeat(20);
const NOW = 1_800_000_000;
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");

const FACTORY = new Interface(["function getPool(address,address,uint24) view returns (address)"]);
const POOL = new Interface(["function token0() view returns (address)", "function token1() view returns (address)", "function fee() view returns (uint24)", "function liquidity() view returns (uint128)"]);
const QUOTER = new Interface([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
  "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)",
]);
const ROUTER = new Interface([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
  "function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)",
]);

// A tiny fake V3 chain. `rate[tokenIn]` is [numerator, denominator] applied to the input amount.
type SimPool = { fee: number; a: string; b: string; liquidity: bigint; rate: Record<string, [bigint, bigint]> };
type Sim = { pools: SimPool[]; routerFactory: string; quoterFactory: string; chainId: number; quoteDelta: bigint; failV3: boolean; diverge: boolean; swapToken0: boolean; poolOffset: number; v2: { r0: bigint; r1: bigint } };
const lc = (s: string) => s.toLowerCase();
const poolAddr = (i: number, offset: number) => "0x" + (0x1000 + i + offset).toString(16).padStart(40, "0");

function sim(pools: SimPool[], over: Partial<Sim> = {}) {
  const s: Sim = { pools, routerFactory: venue.factory, quoterFactory: venue.factory, chainId: venue.chainId, quoteDelta: 0n, failV3: false, diverge: false, swapToken0: false, poolOffset: 0, v2: { r0: 300_000_000n, r1: 20n * 10n ** 18n }, ...over };
  const find = (a: string, b: string, fee: number) => s.pools.findIndex(p => p.fee === fee && ((lc(p.a) === lc(a) && lc(p.b) === lc(b)) || (lc(p.a) === lc(b) && lc(p.b) === lc(a))));
  const quote = (tokenIn: string, tokenOut: string, fee: number, amount: bigint) => {
    const i = find(tokenIn, tokenOut, fee);
    if (i < 0) throw new Error("revert: no pool");
    const [n, d] = s.pools[i].rate[lc(tokenIn)];
    return amount * n / d;
  };
  const readers: V2Readers = {
    chainId: async () => s.chainId,
    head: async () => 1000,
    call: async (_rpcs, to, data) => {
      const t = lc(to);
      if (t === lc(v2market.router!) && data === "0xc45a0155") return "0x" + pad(v2market.factory);
      if (t === lc(v2market.factory) && data.startsWith("0xe6a43905")) return "0x" + pad(v2market.pair);
      if (t === lc(v2market.pair) && data === "0x0dfe1681") return "0x" + pad(USDC);
      if (t === lc(v2market.pair) && data === "0xd21220a7") return "0x" + pad(WETH);
      if (t === lc(v2market.pair) && data === "0x0902f1ac") return "0x" + pad(s.v2.r0) + pad(s.v2.r1) + pad(0n);
      if (s.failV3) throw new Error("V01_PRICE_RPC_FAILED");
      if (s.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      if (data === "0xc45a0155") {
        if (t === lc(venue.swapRouter02)) return "0x" + pad(s.routerFactory);
        if (t === lc(venue.quoterV2)) return "0x" + pad(s.quoterFactory);
      }
      if (t === lc(venue.factory)) {
        const [a, b, fee] = FACTORY.decodeFunctionData("getPool", data);
        const i = find(a, b, Number(fee));
        return "0x" + pad(i < 0 ? "0x" + "0".repeat(40) : poolAddr(i, s.poolOffset));
      }
      const pi = s.pools.findIndex((_, i) => lc(poolAddr(i, s.poolOffset)) === t);
      if (pi >= 0) {
        const p = s.pools[pi];
        const [lo, hi] = BigInt(p.a) < BigInt(p.b) ? [p.a, p.b] : [p.b, p.a];
        if (data === POOL.encodeFunctionData("token0")) return "0x" + pad(s.swapToken0 ? hi : lo);
        if (data === POOL.encodeFunctionData("token1")) return "0x" + pad(s.swapToken0 ? lo : hi);
        if (data === POOL.encodeFunctionData("fee")) return "0x" + pad(BigInt(p.fee));
        if (data === POOL.encodeFunctionData("liquidity")) return "0x" + pad(p.liquidity);
      }
      if (t === lc(venue.quoterV2)) {
        const parsed = QUOTER.parseTransaction({ data })!;
        if (parsed.name === "quoteExactInputSingle") {
          const q = parsed.args[0];
          const out = quote(q.tokenIn, q.tokenOut, Number(q.fee), BigInt(q.amountIn)) - s.quoteDelta;
          return QUOTER.encodeFunctionResult("quoteExactInputSingle", [out, 0n, 0, 100_000n]).toLowerCase();
        }
        const { tokens, fees } = decodeV3Path(parsed.args[0]);
        let amount = BigInt(parsed.args[1]);
        fees.forEach((fee, i) => { amount = quote(tokens[i], tokens[i + 1], fee, amount); });
        return QUOTER.encodeFunctionResult("quoteExactInput", [amount - s.quoteDelta, [0n, 0n], [0, 0], 200_000n]).toLowerCase();
      }
      throw new Error("unexpected call " + to + data);
    },
  };
  return { s, readers };
}

const L = 10n ** 12n;
// WETH -> USDC about 3000 per WETH at the 500 tier, slightly worse at 3000; USDC -> WETH inverse.
const standard = (): SimPool[] => [
  { fee: 500, a: WETH, b: USDC, liquidity: L, rate: { [lc(WETH)]: [3000n, 10n ** 12n], [lc(USDC)]: [10n ** 12n, 3000n] } },
  { fee: 3000, a: WETH, b: USDC, liquidity: L, rate: { [lc(WETH)]: [2990n, 10n ** 12n], [lc(USDC)]: [10n ** 12n, 2990n] } },
];
const twoHop = (): SimPool[] => [
  ...standard(),
  { fee: 500, a: WETH, b: X, liquidity: L, rate: { [lc(WETH)]: [10n, 1n], [lc(X)]: [1n, 10n] } },
  { fee: 3000, a: WETH, b: X, liquidity: L, rate: { [lc(WETH)]: [9n, 1n], [lc(X)]: [1n, 9n] } },
  { fee: 500, a: X, b: USDC, liquidity: L, rate: { [lc(X)]: [400n, 10n ** 12n], [lc(USDC)]: [10n ** 12n, 400n] } },
];
const AMOUNT = 10n ** 18n;
const direct = (readers: V2Readers, over: Record<string, unknown> = {}) => buildV3SwapPlan({ venue, path: [WETH, USDC], fees: [500], amountIn: AMOUNT, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers, ...over } as Parameters<typeof buildV3SwapPlan>[0]);
const decodeInner = (plan: V3SwapPlan) => {
  const outer = ROUTER.parseTransaction({ data: plan.swap.data })!;
  return { outer, inner: ROUTER.parseTransaction({ data: outer.args[1][0] })! };
};

describe("parseV3Venues", () => {
  const entry = () => JSON.parse(JSON.stringify(venuesExample.venues[0]));
  const list = (venueList: unknown[]) => ({ schema: "realdex.v3-venues.v1", venues: venueList });
  it("accepts the shipped example", () => {
    expect(venues.map(v => v.id)).toEqual(["base-univ3", "arb-univ3", "eth-univ3", "op-univ3", "polygon-univ3", "bnb-univ3", "bnb-pancakev3", "avax-univ3", "unichain-univ3", "worldchain-univ3", "celo-univ3", "zora-univ3", "zksync-univ3", "monad-univ3", "linea-univ3", "linea-pancakev3", "base-pancakev3", "arb-pancakev3", "eth-pancakev3", "ink-univ3", "base-sepolia-univ3"]);
    for (const v of venues) { expect(v.factory).toBe(v.factory.toLowerCase()); expect(v.rpcs.length).toBeGreaterThanOrEqual(2); }
    expect(venues.find(v => v.id === "op-univ3")!.chainId).toBe(10);
  });
  it("refuses unknown fields, missing fields, a wrong schema and a wrong kind", () => {
    expect(() => parseV3Venues({ ...list([entry()]), extra: 1 })).toThrow("V3_VENUES_INVALID");
    expect(() => parseV3Venues({ schema: "realdex.v3-venues.v2", venues: [entry()] })).toThrow("V3_VENUES_INVALID");
    expect(() => parseV3Venues(list([]))).toThrow("V3_VENUES_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), extra: true }]))).toThrow("V3_VENUES_ENTRY_INVALID");
    const { quoterV2: _q, ...missing } = entry();
    expect(() => parseV3Venues(list([missing]))).toThrow("V3_VENUES_ENTRY_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), kind: "uniswap-v4" }]))).toThrow("V3_VENUES_KIND_UNSUPPORTED");
    expect(() => parseV3Venues(null)).toThrow("V3_VENUES_INVALID");
  });
  it("refuses bad ids, chains, addresses, tiers and hosts", () => {
    expect(() => parseV3Venues(list([{ ...entry(), id: "Bad Id" }]))).toThrow("V3_VENUES_ENTRY_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), chainId: 0 }]))).toThrow("V3_VENUES_ENTRY_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), factory: "0x1234" }]))).toThrow("V3_VENUES_ADDRESS_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), quoterV2: entry().factory }]))).toThrow("V3_VENUES_ENTRY_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), feeTiers: [] }]))).toThrow("V3_VENUES_ENTRY_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), feeTiers: [500, 500] }]))).toThrow("V3_VENUES_ENTRY_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), feeTiers: [0.5] }]))).toThrow("V3_VENUES_ENTRY_INVALID");
    expect(() => parseV3Venues(list([{ ...entry(), rpcs: ["http://insecure.example"] }]))).toThrow();
    expect(() => parseV3Venues(list([entry(), entry()]))).toThrow("V3_VENUES_ENTRY_INVALID");
  });
});

describe("V3 path encoding", () => {
  it("packs token, fee, token (43 bytes) and token, fee, token, fee, token (66 bytes)", () => {
    const one = encodeV3Path([WETH, USDC], [500]);
    expect(one).toBe("0x" + WETH.slice(2).toLowerCase() + "0001f4" + USDC.slice(2).toLowerCase());
    expect((one.length - 2) / 2).toBe(43);
    const two = encodeV3Path([WETH, X, USDC], [3000, 100]);
    expect(two).toBe("0x" + WETH.slice(2).toLowerCase() + "000bb8" + X.slice(2) + "000064" + USDC.slice(2).toLowerCase());
    expect((two.length - 2) / 2).toBe(66);
  });
  it("round-trips and refuses malformed paths", () => {
    expect(decodeV3Path(encodeV3Path([WETH, X, USDC], [3000, 100]))).toEqual({ tokens: [WETH, X, USDC].map(lc), fees: [3000, 100] });
    expect(() => encodeV3Path([WETH, USDC], [])).toThrow("V3_ROUTE_INVALID");
    expect(() => encodeV3Path([WETH], [])).toThrow("V3_ROUTE_INVALID");
    expect(() => encodeV3Path([WETH, USDC], [0])).toThrow("V3_ROUTE_INVALID");
    expect(() => encodeV3Path([WETH, USDC], [0x1000000])).toThrow("V3_ROUTE_INVALID");
    expect(() => decodeV3Path("0x1234")).toThrow("V3_ROUTE_INVALID");
    expect(() => decodeV3Path(encodeV3Path([WETH, USDC], [500]) + "00")).toThrow("V3_ROUTE_INVALID");
  });
});

describe("buildV3SwapPlan", () => {
  it("builds a direct plan: exact approval, multicall deadline, minimum from the agreed quote", async () => {
    const { readers } = sim(standard());
    const plan = await direct(readers);
    expect(plan.expectedOut).toBe(AMOUNT * 3000n / 10n ** 12n);
    expect(plan.amountOutMin).toBe(plan.expectedOut * 9950n / 10_000n);
    expect(plan.deadline).toBe(NOW + V2_DEADLINE_SECONDS);
    expect(plan.approval).toEqual({ token: lc(WETH), spender: lc(venue.swapRouter02), amount: AMOUNT });
    expect(plan.swap.to).toBe(lc(venue.swapRouter02));
    expect(plan.swap.value).toBe(0n);
    expect(plan.route.pools).toHaveLength(1);
    const { outer, inner } = decodeInner(plan);
    expect(outer.name).toBe("multicall");
    expect(BigInt(outer.args[0])).toBe(BigInt(NOW + 300));
    expect(inner.name).toBe("exactInputSingle");
    const p = inner.args[0];
    expect([lc(p.tokenIn), lc(p.tokenOut), Number(p.fee), lc(p.recipient), BigInt(p.amountIn), BigInt(p.amountOutMinimum), BigInt(p.sqrtPriceLimitX96)]).toEqual([lc(WETH), lc(USDC), 500, lc(RECIPIENT), AMOUNT, plan.amountOutMin, 0n]);
    expect(plan.quoteFingerprint).toMatch(/^0x[0-9a-f]{64}$/);
    expect((await direct(readers)).quoteFingerprint).toBe(plan.quoteFingerprint);
  });
  it("builds a two-hop plan with the whole path in the calldata", async () => {
    const { readers } = sim(twoHop());
    const plan = await direct(readers, { path: [WETH, X, USDC], fees: [500, 500] });
    expect(plan.expectedOut).toBe(AMOUNT * 10n * 400n / 10n ** 12n);
    const { inner } = decodeInner(plan);
    expect(inner.name).toBe("exactInput");
    expect(String(inner.args[0].path)).toBe(encodeV3Path([WETH, X, USDC], [500, 500]));
    expect(plan.route.pools).toHaveLength(2);
    expect(plan.route.path).toEqual([WETH, X, USDC].map(lc));
  });
  it("refuses unlisted tiers, repeated tokens and malformed routes", async () => {
    const { readers } = sim(twoHop());
    await expect(direct(readers, { fees: [2500] })).rejects.toThrow("V3_ROUTE_INVALID");
    await expect(direct(readers, { path: [WETH, X, WETH], fees: [500, 500] })).rejects.toThrow("V3_ROUTE_INVALID");
    await expect(direct(readers, { path: [WETH, USDC], fees: [500, 500] })).rejects.toThrow("V3_ROUTE_INVALID");
    await expect(direct(readers, { path: [WETH], fees: [] })).rejects.toThrow("V3_ROUTE_INVALID");
    await expect(direct(readers, { path: [WETH, "0x12"], fees: [500] })).rejects.toThrow("V3_ADDRESS_INVALID");
  });
  it("fails closed when hosts disagree", async () => {
    const { readers } = sim(standard(), { diverge: true });
    await expect(direct(readers)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
  it("fails closed on any identity problem", async () => {
    await expect(direct(sim(standard(), { swapToken0: true }).readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
    await expect(direct(sim(standard(), { routerFactory: "0x" + "11".repeat(20) }).readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
    await expect(direct(sim(standard(), { quoterFactory: "0x" + "11".repeat(20) }).readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
    await expect(direct(sim(standard(), { chainId: 1 }).readers)).rejects.toThrow("V3_CHAIN_MISMATCH");
    await expect(direct(sim(standard()).readers, { fees: [100] })).rejects.toThrow("V3_POOL_NOT_FOUND");
    const empty = standard(); empty[0].liquidity = 0n;
    await expect(direct(sim(empty).readers)).rejects.toThrow("V3_POOL_NOT_FOUND");
  });
  it("bounds slippage, deadline, amount and recipient", async () => {
    const { readers } = sim(standard());
    await expect(direct(readers, { slippageBps: 501 })).rejects.toThrow("V3_SLIPPAGE_INVALID");
    await expect(direct(readers, { slippageBps: -1 })).rejects.toThrow("V3_SLIPPAGE_INVALID");
    await expect(direct(readers, { slippageBps: 0.5 })).rejects.toThrow("V3_SLIPPAGE_INVALID");
    expect((await direct(readers, { slippageBps: 0 })).amountOutMin).toBe((await direct(readers)).expectedOut);
    expect((await direct(readers, { slippageBps: 500 })).amountOutMin).toBeLessThan((await direct(readers)).expectedOut);
    await expect(direct(readers, { nowSeconds: 0 })).rejects.toThrow("V3_DEADLINE_INVALID");
    await expect(direct(readers, { nowSeconds: 1.5 })).rejects.toThrow("V3_DEADLINE_INVALID");
    await expect(direct(readers, { amountIn: 0n })).rejects.toThrow("V3_AMOUNT_INVALID");
    await expect(direct(readers, { recipient: "0x" + "0".repeat(40) })).rejects.toThrow("V3_ADDRESS_INVALID");
    await expect(direct(readers, { recipient: "0x" + "0".repeat(39) + "1" })).rejects.toThrow("V3_ADDRESS_INVALID");
    await expect(direct(readers, { recipient: "0x" + "0".repeat(39) + "2" })).rejects.toThrow("V3_ADDRESS_INVALID");
    await expect(direct(readers, { recipient: venue.swapRouter02 })).rejects.toThrow("V3_ADDRESS_INVALID");
    await expect(direct(readers, { recipient: "nope" })).rejects.toThrow("V3_ADDRESS_INVALID");
    expect((await direct(readers)).deadline - NOW).toBeLessThanOrEqual(300);
  });
  it("keeps every chain outside the shared execution list locked, and enables Optimism", async () => {
    const { readers } = sim(standard());
    const fantom: V3VenueSpec = { ...venue, chainId: 250 };
    await expect(direct(readers, { venue: fantom })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
    const plan = await direct(readers);
    await expect(revalidateV3SwapPlan({ ...plan, chainId: 250 }, readers)).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
    expect(V2_EXECUTION_CHAIN_IDS).toContain(10);
    expect(V2_EXECUTION_CHAIN_IDS).not.toContain(250);
    const op = venues.find(v => v.id === "op-univ3")!;
    const opSim = sim([{ fee: 500, a: WETH, b: USDC, liquidity: L, rate: { [lc(WETH)]: [3000n, 10n ** 12n], [lc(USDC)]: [10n ** 12n, 3000n] } }], { chainId: 10, routerFactory: op.factory, quoterFactory: op.factory });
    const remap = (to: string) => lc(to) === lc(op.factory) ? venue.factory : lc(to) === lc(op.quoterV2) ? venue.quoterV2 : lc(to) === lc(op.swapRouter02) ? venue.swapRouter02 : to;
    const opReaders: V2Readers = { ...opSim.readers, call: (rpcs, to, data, block) => opSim.readers.call(rpcs, remap(to), data, block) };
    await expect(direct(opReaders, { venue: op })).resolves.toMatchObject({ chainId: 10 });
  });
});

describe("revalidateV3SwapPlan", () => {
  it("passes when nothing moved, and checks the deadline window when given a clock", async () => {
    const { readers } = sim(standard());
    const plan = await direct(readers);
    expect((await revalidateV3SwapPlan(plan, readers)).expectedOut).toBe(plan.expectedOut);
    await expect(revalidateV3SwapPlan(plan, readers, NOW)).resolves.toBeTruthy();
    await expect(revalidateV3SwapPlan(plan, readers, NOW + 301)).rejects.toThrow("V3_DEADLINE_INVALID");
    await expect(revalidateV3SwapPlan(plan, readers, NOW - 1)).rejects.toThrow("V3_DEADLINE_INVALID");
  });
  it("aborts when the price fell below the signed minimum", async () => {
    const { s, readers } = sim(standard());
    const plan = await direct(readers);
    s.quoteDelta = plan.expectedOut - plan.amountOutMin + 1n;
    await expect(revalidateV3SwapPlan(plan, readers)).rejects.toThrow("V3_QUOTE_BELOW_MINIMUM");
    s.quoteDelta = plan.expectedOut - plan.amountOutMin;
    await expect(revalidateV3SwapPlan(plan, readers)).resolves.toBeTruthy();
  });
  it("aborts with V3_IDENTITY_MISMATCH on any identity change", async () => {
    const { s, readers } = sim(standard());
    const plan = await direct(readers);
    s.poolOffset = 7;                                  // factory now answers a different pool address
    await expect(revalidateV3SwapPlan(plan, readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
    s.poolOffset = 0;
    s.pools[0].liquidity = 0n;
    await expect(revalidateV3SwapPlan(plan, readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
    s.pools[0].liquidity = L; s.routerFactory = "0x" + "22".repeat(20);
    await expect(revalidateV3SwapPlan(plan, readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
    s.routerFactory = venue.factory; s.swapToken0 = true;
    await expect(revalidateV3SwapPlan(plan, readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
    s.swapToken0 = false; s.diverge = true;
    await expect(revalidateV3SwapPlan(plan, readers)).rejects.toThrow("V01_PRICE_RPC_DIVERGENCE");
  });
  it("refuses a plan whose calldata no longer matches its fields", async () => {
    const { readers } = sim(standard());
    const plan = await direct(readers);
    const other = await direct(readers, { recipient: "0x" + "cd".repeat(20) });
    await expect(revalidateV3SwapPlan({ ...plan, swap: { ...plan.swap, data: other.swap.data } }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    await expect(revalidateV3SwapPlan({ ...plan, amountOutMin: plan.amountOutMin - 1n }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    await expect(revalidateV3SwapPlan({ ...plan, deadline: plan.deadline + 1 }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    await expect(revalidateV3SwapPlan({ ...plan, approval: { ...plan.approval, amount: AMOUNT + 1n } }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    await expect(revalidateV3SwapPlan({ ...plan, approval: { ...plan.approval, spender: "0x" + "33".repeat(20) } }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const inner = ROUTER.encodeFunctionData("exactInputSingle", [{ tokenIn: WETH, tokenOut: USDC, fee: 3000, recipient: RECIPIENT, amountIn: AMOUNT, amountOutMinimum: plan.amountOutMin, sqrtPriceLimitX96: 0n }]);
    await expect(revalidateV3SwapPlan({ ...plan, swap: { ...plan.swap, data: ROUTER.encodeFunctionData("multicall", [plan.deadline, [inner]]) } }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    await expect(revalidateV3SwapPlan({ ...plan, swap: { ...plan.swap, data: ROUTER.encodeFunctionData("multicall", [plan.deadline, [inner, inner]]) } }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
  });
  it("checks the whole path bytes of a two-hop plan", async () => {
    const { readers } = sim(twoHop());
    const plan = await direct(readers, { path: [WETH, X, USDC], fees: [500, 500] });
    const swapped = ROUTER.encodeFunctionData("exactInput", [{ path: encodeV3Path([WETH, X, USDC], [3000, 500]), recipient: RECIPIENT, amountIn: AMOUNT, amountOutMinimum: plan.amountOutMin }]);
    await expect(revalidateV3SwapPlan({ ...plan, swap: { ...plan.swap, data: ROUTER.encodeFunctionData("multicall", [plan.deadline, [swapped]]) } }, readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    await expect(revalidateV3SwapPlan(plan, readers)).resolves.toBeTruthy();
  });
});

describe("bestRoute", () => {
  const run = (readers: V2Readers, v3 = [venue]) => bestRoute([v2market], v3, WETH, USDC, AMOUNT, readers, 84532, [X]);
  it("ranks V2 and V3 candidates in one best-first list with planner hints", async () => {
    const { readers } = sim(twoHop());
    const routes = await run(readers);
    const v2out = v2AmountOut(AMOUNT, 20n * 10n ** 18n, 300_000_000n, v2market.feeBps);
    expect(routes.map(r => r.kind).sort()).toEqual(["v2", "v3", "v3", "v3"]);
    for (let i = 1; i < routes.length; i++) expect(routes[i - 1].amountOut >= routes[i].amountOut).toBe(true);
    expect(routes.filter(r => r.best)).toHaveLength(1);
    expect(routes[0].best).toBe(true);
    // The two-hop path through X (10 * 400 per WETH) beats the 3000 direct tiers; the V2 pool is worst.
    expect(routes[0]).toMatchObject({ kind: "v3", hops: 2, amountOut: AMOUNT * 4000n / 10n ** 12n, planner: { kind: "v3", venueId: venue.id, fees: [500, 500] } });
    expect(routes[routes.length - 1]).toMatchObject({ kind: "v2", amountOut: v2out, planner: { kind: "v2", marketIds: [v2market.id] } });
    expect(routes.find(r => r.kind === "v3" && r.hops === 1 && r.planner.kind === "v3" && r.planner.fees[0] === 500)!.amountOut).toBe(AMOUNT * 3000n / 10n ** 12n);
    expect(new Set(routes.map(r => r.id)).size).toBe(routes.length);
  });
  it("lets V2 win when its pool is deeper, and a planner hint feeds the matching builder", async () => {
    const { s, readers } = sim(standard());
    for (const p of s.pools) p.rate[lc(WETH)] = [1000n, 10n ** 12n];   // V3 pools at 1000 USDC per WETH
    s.v2 = { r0: 3_000_000_000_000n, r1: 1_000n * 10n ** 18n };        // a deep V2 pool at 3000 USDC per WETH
    const routes = await run(readers);
    expect(routes[0].kind).toBe("v2");
    s.v2 = { r0: 300_000_000n, r1: 20n * 10n ** 18n };
    const second = await run(readers);
    expect(second[0].kind).toBe("v3");
    const hint = second[0].planner;
    if (hint.kind !== "v3") throw new Error("expected a v3 hint");
    const plan = await direct(readers, { venue: venues.find(v => v.id === hint.venueId), path: hint.path, fees: hint.fees });
    expect(plan.expectedOut).toBe(second[0].amountOut);
  });
  it("asks again when a read fails once, so a passing hiccup does not change the answer", async () => {
    const steady = await run(sim(standard()).readers);
    const base = sim(standard()).readers;
    let failures = 0;
    const hiccup: typeof base = { ...base, call: async (rpcs, to, data, block) => { if (failures < 1) { failures++; throw new Error("V01_PRICE_RPC_FAILED"); } return base.call(rpcs, to, data, block); } };
    const again = await run(hiccup);
    expect(failures).toBe(1);
    expect(again.map(r => [r.id, r.amountOut])).toEqual(steady.map(r => [r.id, r.amountOut]));
  });
  it("drops a V3 venue whose reads fail or disagree and keeps the V2 route", async () => {
    for (const over of [{ failV3: true }, { diverge: true }, { swapToken0: true }] as Partial<Sim>[]) {
      const routes = await run(sim(standard(), over).readers);
      expect(routes.map(r => r.kind)).toEqual(["v2"]);
    }
  });
  it("ignores venues and markets of other chains and refuses bad input", async () => {
    const { readers } = sim(standard());
    const elsewhere: V3VenueSpec = { ...venue, id: "elsewhere", chainId: 8453 };
    expect((await run(readers, [elsewhere])).map(r => r.kind)).toEqual(["v2"]);
    await expect(bestRoute([], [venue], WETH, WETH, AMOUNT, readers, 84532)).rejects.toThrow("V3_ROUTE_INVALID");
    await expect(bestRoute([], [venue], WETH, USDC, 0n, readers, 84532)).rejects.toThrow("V3_AMOUNT_INVALID");
    expect(await bestRoute([], [venue], WETH, USDC, AMOUNT, readers, 1)).toEqual([]);
  });
});
