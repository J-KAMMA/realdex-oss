import { Interface } from "ethers";
import { describe, expect, it } from "vitest";
import type { V2Readers } from "./v2-route";
import { bestRoute } from "./v3-route";
import { buildPsmSwapPlan, parsePsmVenues, psmBuyCost, psmCounterparts, psmGuessOut, psmGemForBuy, psmSellOut, quotePsmVenues, revalidatePsmSwapPlan, type PsmSwapPlan, type PsmVenueSpec } from "./psm-route";
import venuesExample from "./psm-venues.example.json";

const venue = parsePsmVenues(venuesExample)[0];
const lc = (s: string) => s.toLowerCase();
const USDC = lc(venue.gem), DAI = lc(venue.dai), USDS = lc(venue.usds!.token), PSM_ADDR = lc(venue.psm), WRAP = lc(venue.usds!.wrapper), POCKET = lc(venue.pocket);
const USDT = "0xdac17f958d2ee523a2206206994597c13d831ec7";
const RECIPIENT = "0x" + "ab".repeat(20);
const WAD = 10n ** 18n, E6 = 10n ** 6n, E18 = WAD, MAX = (1n << 256n) - 1n;
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");

const PSMI = new Interface(["function tin() view returns (uint256)", "function tout() view returns (uint256)", "function gem() view returns (address)", "function dai() view returns (address)", "function pocket() view returns (address)", "function to18ConversionFactor() view returns (uint256)", "function sellGem(address usr, uint256 gemAmt) returns (uint256)", "function buyGem(address usr, uint256 gemAmt) returns (uint256)"]);
const WRAPI = new Interface(["function psm() view returns (address)", "function gem() view returns (address)", "function usds() view returns (address)", "function pocket() view returns (address)", "function live() view returns (uint256)", "function tin() view returns (uint256)", "function tout() view returns (uint256)", "function to18ConversionFactor() view returns (uint256)"]);
const ERC = new Interface(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function decimals() view returns (uint8)"]);

type State = {
  chainId: number; tin: bigint; tout: bigint; buffer: bigint; pocketGem: bigint; allowance: bigint; to18: bigint;
  psmGem: string; psmDai: string; psmPocket: string; wrapperPsm: string; wrapperGem: string; wrapperUsds: string; wrapperPocket: string; wrapperLive: bigint; wrapperTin: bigint | null; wrapperTout: bigint | null;
  gemDecimals: bigint; daiDecimals: bigint; diverge: boolean; head: number;
};
const fresh = (): State => ({
  chainId: 1, tin: 0n, tout: 0n, buffer: 800_000_000n * WAD, pocketGem: 2_800_000_000n * E6, allowance: MAX, to18: 10n ** 12n,
  psmGem: USDC, psmDai: DAI, psmPocket: POCKET, wrapperPsm: PSM_ADDR, wrapperGem: USDC, wrapperUsds: USDS, wrapperPocket: POCKET, wrapperLive: 1n, wrapperTin: null, wrapperTout: null,
  gemDecimals: 6n, daiDecimals: 18n, diverge: false, head: 1000,
});

function readersFor(s: State, onCall?: (to: string, data: string) => void): V2Readers {
  return {
    chainId: async () => s.chainId,
    head: async () => s.head,
    call: async (_rpcs, to, data) => {
      onCall?.(to, data);
      if (s.diverge) throw new Error("V01_PRICE_RPC_DIVERGENCE");
      const t = lc(to);
      const sel = data.slice(0, 10);
      const is = (i: Interface, fn: string) => sel === i.getFunction(fn)!.selector;
      if (t === PSM_ADDR) {
        if (is(PSMI, "tin")) return "0x" + pad(s.tin);
        if (is(PSMI, "tout")) return "0x" + pad(s.tout);
        if (is(PSMI, "gem")) return "0x" + pad(s.psmGem);
        if (is(PSMI, "dai")) return "0x" + pad(s.psmDai);
        if (is(PSMI, "pocket")) return "0x" + pad(s.psmPocket);
        if (is(PSMI, "to18ConversionFactor")) return "0x" + pad(s.to18);
      }
      if (t === WRAP) {
        if (is(WRAPI, "psm")) return "0x" + pad(s.wrapperPsm);
        if (is(WRAPI, "gem")) return "0x" + pad(s.wrapperGem);
        if (is(WRAPI, "usds")) return "0x" + pad(s.wrapperUsds);
        if (is(WRAPI, "pocket")) return "0x" + pad(s.wrapperPocket);
        if (is(WRAPI, "live")) return "0x" + pad(s.wrapperLive);
        if (is(WRAPI, "tin")) return "0x" + pad(s.wrapperTin ?? s.tin);
        if (is(WRAPI, "tout")) return "0x" + pad(s.wrapperTout ?? s.tout);
      }
      if (sel === ERC.getFunction("decimals")!.selector) return "0x" + pad(t === USDC ? s.gemDecimals : s.daiDecimals);
      if (t === DAI && sel === ERC.getFunction("balanceOf")!.selector) { if (lc("0x" + data.slice(-40)) !== PSM_ADDR) throw new Error("unexpected balance holder"); return "0x" + pad(s.buffer); }
      if (t === USDC && sel === ERC.getFunction("balanceOf")!.selector) { if (lc("0x" + data.slice(-40)) !== POCKET) throw new Error("unexpected balance holder"); return "0x" + pad(s.pocketGem); }
      if (t === USDC && sel === ERC.getFunction("allowance")!.selector) return "0x" + pad(s.allowance);
      throw new Error("unexpected read " + to + " " + sel);
    },
  };
}

// The arithmetic below is written out by hand (not through the module) so the module is not graded against itself.
const sellOut = (gem: bigint, tin: bigint) => { const gross = gem * 10n ** 12n; return gross - (gross * tin) / WAD; };
const buyCost = (gem: bigint, tout: bigint) => { const gross = gem * 10n ** 12n; return gross + (gross * tout) / WAD; };

describe("parsePsmVenues", () => {
  it("accepts the example list and lowercases its addresses", () => {
    expect(venue.id).toBe("eth-lite-psm");
    expect(venue.psm).toBe(PSM_ADDR);
    expect(venue.usds?.wrapper).toBe(WRAP);
  });
  it("refuses unknown fields, kinds, repeated addresses and a bad schema", () => {
    const entry = (over: Record<string, unknown>) => ({ schema: "realdex.psm-venues.v1", venues: [{ ...(venuesExample.venues[0] as Record<string, unknown>), ...over }] });
    expect(() => parsePsmVenues({ ...entry({}), extra: 1 })).toThrow("PSM_VENUES_INVALID");
    expect(() => parsePsmVenues({ schema: "x", venues: entry({}).venues })).toThrow("PSM_VENUES_INVALID");
    expect(() => parsePsmVenues(entry({ extra: 1 }))).toThrow("PSM_VENUES_ENTRY_INVALID");
    expect(() => parsePsmVenues(entry({ kind: "solidly" }))).toThrow("PSM_VENUES_KIND_UNSUPPORTED");
    expect(() => parsePsmVenues(entry({ pocket: venue.psm }))).toThrow("PSM_VENUES_ENTRY_INVALID");
    expect(() => parsePsmVenues(entry({ gem: "0x12" }))).toThrow("PSM_VENUES_ADDRESS_INVALID");
    expect(() => parsePsmVenues(entry({ rpcs: ["https://ethereum-rpc.publicnode.com"] }))).toThrow();
  });
  it("lists the tokens one hop away", () => {
    expect(psmCounterparts([venue], USDC).sort()).toEqual([DAI, USDS].sort());
    expect(psmCounterparts([venue], DAI)).toEqual([USDC]);
    expect(psmCounterparts([venue], USDT)).toEqual([]);
  });
});

describe("psmGuessOut", () => {
  it("is the zero-fee amount for a PSM hop, and null for any other pair", () => {
    expect(psmGuessOut([venue], USDC, DAI, 10_000n * E6)).toBe(10_000n * E18);
    expect(psmGuessOut([venue], DAI, USDC, 10_000n * E18)).toBe(10_000n * E6);
    expect(psmGuessOut([venue], USDC, USDS, 5n)).toBe(5n * 10n ** 12n);
    expect(psmGuessOut([venue], USDC, USDT, 5n)).toBeNull();
    expect(psmGuessOut([venue], DAI, USDC, 1n)).toBeNull();
  });
});

describe("PSM arithmetic", () => {
  it("matches the contract's floored fee in both directions", () => {
    for (const tin of [0n, 1n, 10n ** 15n, 3n * 10n ** 14n + 7n]) for (const g of [1n, 999_999n, 10_000n * E6, 123_456_789_012n]) expect(psmSellOut(g, 10n ** 12n, tin)).toBe(sellOut(g, tin));
    for (const tout of [0n, 1n, 10n ** 15n, 3n * 10n ** 14n + 7n]) for (const g of [1n, 999_999n, 10_000n * E6]) expect(psmBuyCost(g, 10n ** 12n, tout)).toBe(buyCost(g, tout));
  });
  it("buys the most USDC that the DAI pays for", () => {
    for (const tout of [0n, 1n, 10n ** 14n, 10n ** 15n + 13n]) for (const dai of [10n ** 12n, 10n ** 12n + 1n, 10_000n * E18, 10_000n * E18 + 999_999_999_999n, 1_234_567_890_123_456_789n]) {
      const g = psmGemForBuy(dai, 10n ** 12n, tout);
      expect(buyCost(g, tout) <= dai).toBe(true);
      expect(buyCost(g + 1n, tout) > dai).toBe(true);
    }
  });
});

describe("quotePsmVenues", () => {
  it("sells USDC for DAI one to one while tin is zero, and USDS through the wrapper", async () => {
    const s = fresh();
    const [dai] = await quotePsmVenues([venue], USDC, DAI, 10_000n * E6, readersFor(s));
    expect(dai.amountOut).toBe(10_000n * E18);
    expect(dai.amountInUsed).toBe(10_000n * E6);
    expect(dai.pools).toEqual([PSM_ADDR]);
    expect(dai.fees).toEqual([0]);
    const [usds] = await quotePsmVenues([venue], USDC, USDS, 10_000n * E6, readersFor(s));
    expect(usds.amountOut).toBe(10_000n * E18);
    expect(usds.pools).toEqual([WRAP]);
    expect(usds.id).toBe("psm:eth-lite-psm:sell-usds");
  });

  it("charges tin on a sell and tout on a buy, floored like the contract", async () => {
    const s = { ...fresh(), tin: 3n * 10n ** 14n, tout: 10n * 10n ** 14n + 5n };
    const [sell] = await quotePsmVenues([venue], USDC, DAI, 10_000n * E6 + 7n, readersFor(s));
    expect(sell.amountOut).toBe(sellOut(10_000n * E6 + 7n, s.tin));
    expect(sell.amountOut < (10_000n * E6 + 7n) * 10n ** 12n).toBe(true);
    expect(sell.fees).toEqual([300]);
    const daiIn = 10_000n * E18 + 12_345n;
    const [buy] = await quotePsmVenues([venue], DAI, USDC, daiIn, readersFor(s));
    expect(buyCost(buy.amountOut, s.tout) <= daiIn).toBe(true);
    expect(buyCost(buy.amountOut + 1n, s.tout) > daiIn).toBe(true);
    expect(buy.amountInUsed).toBe(buyCost(buy.amountOut, s.tout));
    expect(buy.amountIn).toBe(daiIn);
    expect(buy.fees).toEqual([1000]);
  });

  it("returns nothing for a pair that is not the PSM's", async () => {
    const s = fresh();
    let calls = 0;
    expect(await quotePsmVenues([venue], USDC, USDT, 10_000n * E6, readersFor(s, () => { calls++; }))).toEqual([]);
    expect(await quotePsmVenues([venue], DAI, USDS, 10_000n * E18, readersFor(s, () => { calls++; }))).toEqual([]);
    expect(calls).toBe(0);
  });

  const quoteWith = async (over: Partial<State>, tokenIn = USDC, tokenOut = DAI, amount = 10_000n * E6) => quotePsmVenues([venue], tokenIn, tokenOut, amount, readersFor({ ...fresh(), ...over }));

  it("fails closed when the direction is halted", async () => {
    expect(await quoteWith({ tin: MAX })).toEqual([]);
    expect(await quoteWith({ tout: MAX }, DAI, USDC, 10_000n * E18)).toEqual([]);
    // Halting one direction leaves the other open.
    expect((await quoteWith({ tout: MAX })).length).toBe(1);
    expect((await quoteWith({ tin: MAX }, DAI, USDC, 10_000n * E18)).length).toBe(1);
  });

  it("fails closed on a fee above 100% and on a fee that leaves nothing", async () => {
    expect(await quoteWith({ tin: WAD + 1n })).toEqual([]);
    expect(await quoteWith({ tin: WAD })).toEqual([]);
  });

  it("fails closed when the DAI buffer cannot cover a sell, and sells up to the buffer", async () => {
    expect(await quoteWith({ buffer: 10_000n * E18 - 1n })).toEqual([]);
    expect((await quoteWith({ buffer: 10_000n * E18 })).length).toBe(1);
    expect(await quoteWith({ buffer: 0n }, USDC, USDS)).toEqual([]);
  });

  it("fails closed when the pocket lacks USDC or has not let the PSM move it, for a buy", async () => {
    expect(await quoteWith({ pocketGem: 10_000n * E6 - 1n }, DAI, USDC, 10_000n * E18)).toEqual([]);
    expect(await quoteWith({ allowance: 10_000n * E6 - 1n }, DAI, USDC, 10_000n * E18)).toEqual([]);
    expect((await quoteWith({ pocketGem: 10_000n * E6, allowance: 10_000n * E6 }, DAI, USDC, 10_000n * E18)).length).toBe(1);
    // A sell does not touch the pocket's balance, only the PSM's DAI.
    expect((await quoteWith({ pocketGem: 0n, allowance: 0n })).length).toBe(1);
  });

  it("fails closed on a lookalike: wrong gem, dai, pocket, conversion factor or decimals", async () => {
    const other = "0x" + "11".repeat(20);
    for (const over of [{ psmGem: other }, { psmDai: other }, { psmPocket: other }, { to18: 1n }, { to18: 10n ** 11n }, { gemDecimals: 18n }, { daiDecimals: 6n }]) expect(await quoteWith(over), JSON.stringify(over, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toEqual([]);
  });

  it("fails closed on a USDS wrapper that is not Sky's: wrong psm, gem, usds, pocket, a stopped vat, or a tin that differs", async () => {
    const other = "0x" + "11".repeat(20);
    for (const over of [{ wrapperPsm: other }, { wrapperGem: other }, { wrapperUsds: other }, { wrapperPocket: other }, { wrapperLive: 0n }, { wrapperTin: 5n }]) expect(await quoteWith(over, USDC, USDS), JSON.stringify(over, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toEqual([]);
    // The DAI path does not read the wrapper, so a lookalike wrapper cannot stop it.
    expect((await quoteWith({ wrapperPsm: other, wrapperLive: 0n })).length).toBe(1);
  });

  it("fails closed when the chain is not the venue's, when hosts disagree, and on an amount that rounds to nothing", async () => {
    expect(await quoteWith({ chainId: 8453 })).toEqual([]);
    expect(await quoteWith({ diverge: true })).toEqual([]);
    expect(await quoteWith({ tout: 10n * 10n ** 17n }, DAI, USDC, 10n ** 12n - 1n)).toEqual([]);
    await expect(quotePsmVenues([venue], USDC, DAI, 0n, readersFor(fresh()))).rejects.toThrow("PSM_AMOUNT_INVALID");
    await expect(quotePsmVenues([venue], USDC, USDC, 1n, readersFor(fresh()))).rejects.toThrow("PSM_ROUTE_INVALID");
  });
});

describe("buildPsmSwapPlan and revalidatePsmSwapPlan", () => {
  const build = (s: State, over: Partial<{ venue: PsmVenueSpec; from: string; to: string; amountIn: bigint; recipient: string }> = {}) =>
    buildPsmSwapPlan({ venue: over.venue ?? venue, leg: { from: over.from ?? USDC, to: over.to ?? DAI }, amountIn: over.amountIn ?? 10_000n * E6, recipient: over.recipient ?? RECIPIENT, readers: readersFor(s) });

  it("sell: one exact USDC approval to the PSM, one sellGem to the recipient, minimum equal to the exact quote", async () => {
    const s = { ...fresh(), tin: 10n ** 14n };
    const plan = await build(s, { amountIn: 10_000n * E6 + 5n });
    expect(plan.approval).toEqual({ token: USDC, spender: PSM_ADDR, amount: 10_000n * E6 + 5n });
    expect(plan.swap.to).toBe(PSM_ADDR);
    expect(plan.swap.value).toBe(0n);
    const call = PSMI.parseTransaction({ data: plan.swap.data })!;
    expect(call.name).toBe("sellGem");
    expect(lc(call.args[0])).toBe(RECIPIENT);
    expect(call.args[1]).toBe(10_000n * E6 + 5n);
    expect(plan.expectedOut).toBe(sellOut(10_000n * E6 + 5n, s.tin));
    expect(plan.amountOutMin).toBe(plan.expectedOut);
    expect(plan.quoteFingerprint).toMatch(/^0x[0-9a-f]{64}$/);
  });

  it("buy: approves exactly what the fee-adjusted purchase costs, and sends buyGem with the USDC amount", async () => {
    const s = { ...fresh(), tout: 10n ** 15n };
    const plan = await build(s, { from: DAI, to: USDC, amountIn: 10_000n * E18 });
    const g = plan.expectedOut;
    expect(plan.approval).toEqual({ token: DAI, spender: PSM_ADDR, amount: buyCost(g, s.tout) });
    expect(plan.approval.amount <= 10_000n * E18).toBe(true);
    const call = PSMI.parseTransaction({ data: plan.swap.data })!;
    expect(call.name).toBe("buyGem");
    expect(call.args[1]).toBe(g);
  });

  it("USDS goes through Sky's wrapper: the approval and the call both target the wrapper", async () => {
    const plan = await build(fresh(), { to: USDS });
    expect(plan.swap.to).toBe(WRAP);
    expect(plan.approval.spender).toBe(WRAP);
    expect(plan.expectedOut).toBe(10_000n * E18);
  });

  it("refuses a locked chain, a bad recipient and a pair that is not the PSM's", async () => {
    const test = { ...venue, chainId: 5 };
    await expect(build({ ...fresh(), chainId: 5 }, { venue: test })).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
    for (const recipient of ["0x" + "00".repeat(20), PSM_ADDR, WRAP, POCKET, USDC, DAI, USDS]) await expect(build(fresh(), { recipient }), recipient).rejects.toThrow("PSM_ADDRESS_INVALID");
    await expect(build(fresh(), { to: USDT })).rejects.toThrow("PSM_ROUTE_INVALID");
    await expect(build(fresh(), { amountIn: 0n })).rejects.toThrow("PSM_AMOUNT_INVALID");
  });

  it("does not build when the PSM is halted, short of DAI, or when hosts disagree", async () => {
    await expect(build({ ...fresh(), tin: MAX })).rejects.toThrow("PSM_HALTED");
    await expect(build({ ...fresh(), buffer: 1n })).rejects.toThrow("PSM_BUFFER_SHORT");
    await expect(build({ ...fresh(), diverge: true })).rejects.toThrow();
    await expect(build({ ...fresh(), psmDai: "0x" + "11".repeat(20) })).rejects.toThrow("PSM_IDENTITY_MISMATCH");
  });

  it("rejects calldata that no longer matches its plan", async () => {
    const plan = await build(fresh());
    const forge = (patch: (p: PsmSwapPlan) => PsmSwapPlan) => revalidatePsmSwapPlan(patch(structuredClone(plan)), readersFor(fresh()));
    await expect(forge(p => ({ ...p, approval: { ...p.approval, amount: p.approval.amount + 1n } }))).rejects.toThrow("PSM_CALLDATA_MISMATCH");
    await expect(forge(p => ({ ...p, approval: { ...p.approval, spender: WRAP } }))).rejects.toThrow("PSM_CALLDATA_MISMATCH");
    await expect(forge(p => ({ ...p, swap: { ...p.swap, data: PSMI.encodeFunctionData("sellGem", ["0x" + "cd".repeat(20), 10_000n * E6]) } }))).rejects.toThrow("PSM_CALLDATA_MISMATCH");
    await expect(forge(p => ({ ...p, swap: { ...p.swap, data: PSMI.encodeFunctionData("sellGem", [RECIPIENT, 10_000n * E6 + 1n]) } }))).rejects.toThrow("PSM_CALLDATA_MISMATCH");
    await expect(forge(p => ({ ...p, swap: { ...p.swap, data: PSMI.encodeFunctionData("buyGem", [RECIPIENT, 10_000n * E6]) } }))).rejects.toThrow("PSM_CALLDATA_MISMATCH");
    await expect(forge(p => ({ ...p, amountOutMin: p.amountOutMin - 1n }))).rejects.toThrow("PSM_CALLDATA_MISMATCH");
  });

  it("revalidation passes on an unchanged PSM and returns the fresh quote", async () => {
    const plan = await build(fresh());
    const r = await revalidatePsmSwapPlan(plan, readersFor({ ...fresh(), head: 1005 }));
    expect(r).toEqual({ expectedOut: plan.expectedOut, block: 1005 });
  });

  it("revalidation fails closed on a raised fee, a halt, a drained buffer, a changed identity and a divergence", async () => {
    const plan = await build(fresh());
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...fresh(), tin: 1n }))).rejects.toThrow("PSM_QUOTE_BELOW_MINIMUM");
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...fresh(), tin: MAX }))).rejects.toThrow("PSM_HALTED");
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...fresh(), buffer: 10_000n * E18 - 1n }))).rejects.toThrow("PSM_BUFFER_SHORT");
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...fresh(), psmPocket: "0x" + "11".repeat(20) }))).rejects.toThrow("PSM_IDENTITY_MISMATCH");
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...fresh(), diverge: true }))).rejects.toThrow();
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...fresh(), chainId: 8453 }))).rejects.toThrow("PSM_CHAIN_MISMATCH");
  });

  it("buy revalidation fails when the fee rose (the exact approval would no longer cover the cost) and when the pocket is short", async () => {
    const s = { ...fresh(), tout: 10n ** 15n };
    const plan = await build(s, { from: DAI, to: USDC, amountIn: 10_000n * E18 });
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...s, tout: 10n ** 15n + 10n ** 12n }))).rejects.toThrow("PSM_QUOTE_BELOW_MINIMUM");
    await expect(revalidatePsmSwapPlan(plan, readersFor({ ...s, pocketGem: 1n }))).rejects.toThrow("PSM_BUFFER_SHORT");
    expect((await revalidatePsmSwapPlan(plan, readersFor(s))).expectedOut).toBe(plan.expectedOut);
  });
});

describe("the PSM in the unified list", () => {
  it("lists the PSM beside other venues and ranks it by amount out", async () => {
    const routes = await bestRoute([], [], USDC, DAI, 10_000n * E6, readersFor(fresh()), 1, [], [], false, [], undefined, [venue]);
    expect(routes.map(r => r.id)).toEqual(["psm:eth-lite-psm:sell-dai"]);
    expect(routes[0].kind).toBe("psm");
    expect(routes[0].best).toBe(true);
    expect(routes[0].amountOut).toBe(10_000n * E18);
    expect(routes[0].planner).toMatchObject({ kind: "psm", venueId: "eth-lite-psm", path: [USDC, DAI], fees: [0] });
  });
  it("is absent when the PSM fails closed, and on other chains", async () => {
    expect(await bestRoute([], [], USDC, DAI, 10_000n * E6, readersFor({ ...fresh(), tin: MAX }), 1, [], [], false, [], undefined, [venue])).toEqual([]);
    expect(await bestRoute([], [], USDC, DAI, 10_000n * E6, readersFor(fresh()), 8453, [], [], false, [], undefined, [venue])).toEqual([]);
  });
});
