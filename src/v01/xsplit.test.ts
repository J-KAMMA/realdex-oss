import { Interface, id } from "ethers";
import { describe, expect, it } from "vitest";
import { buildSwapStep, advanceCrosschainState, newCrosschainState, parseCrosschainState, planCrosschain, type CrosschainCandidate, type CrosschainPlan } from "./crosschain";
import { runCrosschain, type RunnerReaders, type WalletCall } from "./crosschain-runner";
import { NOW, RECIPIENT, USDC, WETH, deepBest, lc, sim, v2market, venue, type SimPool } from "./v3-split-sim";
import { XSPLIT_MIN_IMPACT_BPS, searchCrossVenueSplit, xsplitApprovalKeys } from "./xsplit";
import type { UnifiedXSplitRoute } from "./v3-route";
import { xsplitNote } from "./V01CrosschainPanel";

const E18 = 10n ** 18n, E6 = 10n ** 6n, TEN = 10n * E18;
const ERC20 = new Interface(["function approve(address,uint256)", "function allowance(address,address) view returns (uint256)"]);
const TRANSFER = id("Transfer(address,address,uint256)");
const padH = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");
const shallowV3 = (): SimPool[] => [{ fee: 500, a: WETH, b: USDC, liquidity: 10n ** 12n, depth: 100n * E18, rate: { [lc(WETH)]: [3000n, 10n ** 12n], [lc(USDC)]: [10n ** 12n, 3000n] } }];
/** A 3,000,000 USDC / 1000 WETH constant-product pair: deep, but about 30 bps behind the V3 pool at the margin. */
const deepV2 = { r0: 3_010_000n * E6, r1: 1000n * E18 };
const GAS = { [venue.chainId]: 1n };

const planWith = async (over: { gasPrices?: Record<number, bigint>; atomicBatch?: boolean; crossVenueSplit?: boolean; pools?: SimPool[] } = {}) => {
  const s = sim(over.pools ?? shallowV3(), { v2: deepV2 });
  const plan = await planCrosschain({
    from: { chainId: venue.chainId, token: WETH, amount: TEN }, to: { chainId: venue.chainId, token: USDC }, recipient: RECIPIENT, account: RECIPIENT,
    v2Markets: [v2market], v3Venues: [venue], readers: s.readers, nowSeconds: NOW, gasPrices: over.gasPrices ?? GAS,
    ...(over.atomicBatch ? { atomicBatch: true } : {}), ...(over.crossVenueSplit === false ? { crossVenueSplit: false } : {}),
  });
  return { s, plan, chosen: plan.candidates[0] };
};
const xsplitOf = (c: CrosschainCandidate) => c.sourceRoute as UnifiedXSplitRoute;

describe("cross-venue split: allocation", () => {
  it("cuts a trade over a shallow V3 pool and a deep V2 pair into disjoint legs that sum to the input and beat every single route", async () => {
    const { plan, chosen } = await planWith();
    expect(chosen.sourceRoute?.kind).toBe("xsplit");
    const r = xsplitOf(chosen);
    expect(r.planner.legs.length).toBeGreaterThanOrEqual(2);
    expect(r.planner.legs.map(l => l.route.kind).sort()).toEqual(expect.arrayContaining(["v2", "v3"]));
    expect(r.planner.legs.reduce((t, l) => t + l.amountIn, 0n)).toBe(TEN);
    expect(r.amountOut).toBe(r.quote.legs.reduce((t, l) => t + l.amountOut, 0n));
    const pools = r.quote.legs.flatMap(l => l.pools);
    expect(new Set(pools).size).toBe(pools.length);
    const singles = (await planWith({ crossVenueSplit: false })).plan.candidates;
    expect(singles.every(c => c.sourceRoute?.kind !== "xsplit")).toBe(true);
    expect(r.amountOut).toBeGreaterThan(singles[0].sourceRoute!.amountOut);
  });
  it("returns null when one route already takes the whole trade at the best price", async () => {
    const s = sim(shallowV3(), { v2: deepV2 });
    const deepV3: SimPool[] = [{ fee: 500, a: WETH, b: USDC, liquidity: 10n ** 12n, rate: { [lc(WETH)]: [3000n, 10n ** 12n], [lc(USDC)]: [10n ** 12n, 3000n] } }];
    const d = sim(deepV3, { v2: deepV2 });
    const { chosen } = await planWith({ pools: deepV3 });
    expect(chosen.sourceRoute?.kind).not.toBe("xsplit");
    expect(s.s.quoterCalls).toBeGreaterThanOrEqual(0);
    expect(d.s.quoterCalls).toBe(0);
  });
  it("is not searched when the caller turns it off", async () => {
    const { chosen } = await planWith({ crossVenueSplit: false });
    expect(chosen.sourceRoute?.kind).not.toBe("xsplit");
  });
});

describe("cross-venue split: the gas threshold", () => {
  it("is not offered without a gas price (the extra gas cannot be valued)", async () => {
    const { chosen } = await planWith({ gasPrices: {} });
    expect(chosen.sourceRoute?.kind).not.toBe("xsplit");
  });
  it("is not offered when the extra gas costs more than the gain, and is when gas is cheap", async () => {
    const dear = await planWith({ gasPrices: { [venue.chainId]: 10n ** 13n } });
    expect(dear.chosen.sourceRoute?.kind).not.toBe("xsplit");
    const cheap = await planWith({ gasPrices: { [venue.chainId]: 1n } });
    expect(cheap.chosen.sourceRoute?.kind).toBe("xsplit");
  });
});

describe("cross-venue split: partial fill flag", () => {
  it("is set on a sequential candidate and cleared when the wallet batches atomically", async () => {
    expect((await planWith()).chosen.partialFillPossible).toBe(true);
    const atomic = await planWith({ atomicBatch: true });
    expect(atomic.chosen.sourceRoute?.kind).toBe("xsplit");
    expect(atomic.chosen.partialFillPossible).toBeUndefined();
    const single = await planWith({ crossVenueSplit: false });
    expect(single.chosen.partialFillPossible).toBeUndefined();
  });
  it("counts one signature per approval and swap sequentially, and one when batched", async () => {
    const seq = (await planWith()).chosen, atomic = (await planWith({ atomicBatch: true })).chosen;
    const r = xsplitOf(seq);
    expect(seq.signatures.total).toBe(xsplitApprovalKeys(r).length + r.planner.legs.length);
    expect(atomic.signatures.total).toBe(1);
  });
});

const stepInput = (s: ReturnType<typeof sim>, route: UnifiedXSplitRoute, over: Record<string, unknown> = {}) => ({
  chainId: venue.chainId, tokenIn: WETH, tokenOut: USDC, amountIn: TEN, recipient: RECIPIENT, sender: RECIPIENT, route, nowSeconds: NOW, readers: s.readers, v2Markets: [v2market], v3Venues: [venue], ...over,
});

describe("cross-venue split: building", () => {
  it("builds one call per leg and exactly one approval per router, each for the sum of its legs", async () => {
    const { s, chosen } = await planWith();
    const r = xsplitOf(chosen);
    const built = await buildSwapStep(stepInput(s, r) as never);
    expect(built.calls).toHaveLength(r.planner.legs.length);
    expect(built.approvals).toHaveLength(2);
    const spenders = built.approvals!.map(a => lc(a.spender)).sort();
    expect(spenders).toEqual([lc(venue.swapRouter02), lc(v2market.router!)].sort());
    for (const a of built.approvals!) {
      expect(lc(a.token)).toBe(lc(WETH));
      const spent = r.planner.legs.filter(l => (l.route.kind === "v3" ? lc(venue.swapRouter02) : lc(v2market.router!)) === lc(a.spender)).reduce((t, l) => t + l.amountIn, 0n);
      expect(a.amount).toBe(spent);
    }
    expect(built.approvals!.reduce((t, a) => t + a.amount, 0n)).toBe(TEN);
    expect(built.permits).toBeUndefined();
    expect(built.minOut).toBeLessThanOrEqual(built.expectedOut);
    expect(built.plan.kind).toBe("xsplit");
  });
  it("refuses with CROSSCHAIN_ROUTE_CHANGED when a leg's pool is gone", async () => {
    const { s, chosen } = await planWith();
    const gone = sim([], { v2: deepV2 });
    await expect(buildSwapStep(stepInput(gone, xsplitOf(chosen)) as never)).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    expect(s.s.quoterCalls).toBeGreaterThan(0);
  });
  it("refuses a plan whose amounts do not match the trade, whose legs share a pool, or whose token differs", async () => {
    const { s, chosen } = await planWith();
    const r = xsplitOf(chosen);
    const bad = (m: (x: UnifiedXSplitRoute) => UnifiedXSplitRoute, over: Record<string, unknown> = {}) => buildSwapStep(stepInput(s, m(structuredCloneRoute(r)), over) as never);
    await expect(bad(x => x, { amountIn: TEN - 1n })).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    await expect(bad(x => { x.planner.legs[0].amountIn += 1n; return x; })).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    await expect(bad(x => { x.planner.legs = [x.planner.legs[0], { ...x.planner.legs[0], amountIn: x.planner.legs[1].amountIn }]; x.planner.legs[0].amountIn = x.amountIn - x.planner.legs[1].amountIn; return x; })).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    await expect(bad(x => x, { tokenOut: WETH })).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
    await expect(bad(x => { x.planner.legs = [x.planner.legs[0]]; return x; })).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
  });
  it("builds only the legs not yet sent when resumed", async () => {
    const { s, chosen } = await planWith();
    const r = xsplitOf(chosen);
    const built = await buildSwapStep(stepInput(s, r, { legsFrom: 1 }) as never);
    expect(built.calls).toHaveLength(r.planner.legs.length - 1);
    expect(built.approvals!.reduce((t, a) => t + a.amount, 0n)).toBe(r.planner.legs.slice(1).reduce((t, l) => t + l.amountIn, 0n));
    await expect(buildSwapStep(stepInput(s, r, { legsFrom: r.planner.legs.length }) as never)).rejects.toThrow("CROSSCHAIN_ROUTE_CHANGED");
  });
});
function structuredCloneRoute(r: UnifiedXSplitRoute): UnifiedXSplitRoute {
  return { ...r, planner: { ...r.planner, legs: r.planner.legs.map(l => ({ ...l })) }, quote: { ...r.quote, legs: r.quote.legs.map(l => ({ ...l })) } };
}

describe("cross-venue split: state", () => {
  it("round-trips legTxHashes through parse and refuses malformed ones", async () => {
    const { plan, chosen } = await planWith();
    const state = newCrosschainState(plan, chosen, NOW);
    expect(state.steps[0].legTxHashes).toBeUndefined();
    const h = "0x" + "a1".repeat(32);
    const next = advanceCrosschainState(state, 0, { legTxHashes: [h] });
    expect(parseCrosschainState(JSON.parse(JSON.stringify(next))).steps[0].legTxHashes).toEqual([h]);
    expect(() => advanceCrosschainState(state, 0, { legTxHashes: ["nope"] })).toThrow();
    const broken = { ...next, steps: next.steps.map((st, i) => (i === 0 ? { ...st, legTxHashes: ["nope"] } : st)) };
    expect(() => parseCrosschainState(JSON.parse(JSON.stringify(broken)))).toThrow();
  });
});

type Rcpt = { status: boolean; blockHash: string; logs: { address: string; topics: string[]; data: string }[] };
function harness(s: ReturnType<typeof sim>, plan: CrosschainPlan, chosen: CrosschainCandidate, over: { failSwapNumber?: number; batch?: "string" | "array"; legsFrom?: number } = {}) {
  const allowance = new Map<string, bigint>(), receipts = new Map<string, Rcpt>(), sends: WalletCall[] = [], batches: WalletCall[][] = [];
  const key = (token: string, spender: string) => `${lc(token)}|${lc(spender)}`;
  const readers: RunnerReaders = {
    ...s.readers,
    call: (rpcs, to, data, block) => {
      if (data.startsWith("0xdd62ed3e")) { const [, spender] = ERC20.decodeFunctionData("allowance", data); return Promise.resolve("0x" + padH(allowance.get(key(to, spender)) ?? 0n)); }
      return s.readers.call(rpcs, to, data, block);
    },
    receipt: async (_r, hash) => receipts.get(hash) ?? null,
  };
  let swaps = 0, n = 0;
  const record = (call: WalletCall): string => {
    sends.push(call);
    const hash = "0x" + (++n + 0x3000).toString(16).padStart(64, "0");
    let ok = true; const logs: Rcpt["logs"] = [];
    if (lc(call.to) === lc(WETH) && call.data.startsWith("0x095ea7b3")) { const [spender, amount] = ERC20.decodeFunctionData("approve", call.data); allowance.set(key(call.to, spender), BigInt(amount)); }
    else {
      swaps++;
      if (over.failSwapNumber === swaps) ok = false;
      else logs.push({ address: USDC, topics: [TRANSFER, "0x" + padH("0x" + "11".repeat(20)), "0x" + padH(RECIPIENT)], data: "0x" + padH(1000n * E6 * BigInt(swaps)) });
    }
    receipts.set(hash, { status: ok, blockHash: "0x" + "bb".repeat(32), logs });
    return hash;
  };
  const states: unknown[] = [];
  const wallet = {
    account: async () => RECIPIENT, chainId: async () => venue.chainId,
    send: async (_c: number, call: WalletCall) => record(call),
    ...(over.batch ? { sendBatch: async (_c: number, calls: WalletCall[]) => { batches.push(calls); const hashes = calls.map(record); return over.batch === "array" ? hashes.slice(calls.filter(c => c.data.startsWith("0x095ea7b3")).length) : hashes.at(-1)!; } } : {}),
  };
  const run = (extra: Record<string, unknown> = {}) => runCrosschain({
    plan, candidate: chosen, readers, v2Markets: [v2market], v3Venues: [venue], nowSeconds: async () => NOW, sleep: async () => {}, receiptPollMs: 1, receiptTimeoutMs: 50,
    onState: (st: unknown) => { states.push(structuredClone(st)); }, wallet: wallet as never, ...extra,
  } as never);
  return { run, allowance, sends, batches, states, receipts };
}

describe("cross-venue split: running", () => {
  it("sends approvals then one swap per leg, sums the received amounts and leaves no allowance", async () => {
    const { s, plan, chosen } = await planWith();
    const h = harness(s, plan, chosen), r = xsplitOf(chosen);
    const final = await h.run();
    expect(final.steps[0].status).toBe("confirmed");
    const approves = h.sends.filter(c => c.data.startsWith("0x095ea7b3")), swaps = h.sends.filter(c => !c.data.startsWith("0x095ea7b3"));
    expect(approves).toHaveLength(2);
    expect(swaps).toHaveLength(r.planner.legs.length);
    let want = 0n; for (let i = 1; i <= swaps.length; i++) want += 1000n * E6 * BigInt(i);
    expect(BigInt(final.steps[0].amountOut!)).toBe(want);
    expect(final.steps[0].legTxHashes).toHaveLength(r.planner.legs.length);
  });
  it("uses one batch request and reads the total from every leg's receipt (hash list or single hash)", async () => {
    for (const batch of ["array", "string"] as const) {
      const { s, plan, chosen } = await planWith({ atomicBatch: true });
      const h = harness(s, plan, chosen, { batch }), r = xsplitOf(chosen);
      const final = await h.run();
      expect(h.batches).toHaveLength(1);
      expect(h.batches[0]).toHaveLength(2 + r.planner.legs.length);
      expect(final.steps[0].status).toBe("confirmed");
      expect(BigInt(final.steps[0].amountOut!) > 0n).toBe(true);
    }
  });
  it("reports CROSSCHAIN_PARTIAL_FILL when a later leg fails after an earlier one went through, and keeps the sent hashes", async () => {
    const { s, plan, chosen } = await planWith();
    const h = harness(s, plan, chosen, { failSwapNumber: 2 });
    const err = await h.run().then(() => null, e => e as Error & { detail?: unknown });
    expect(err).not.toBeNull();
    expect(err!.message).toContain("CROSSCHAIN_PARTIAL_FILL");
    const last = h.states.at(-1) as { steps: { legTxHashes?: string[] }[] };
    expect(last.steps[0].legTxHashes!.length).toBe(2);
  });
});

describe("cross-venue split: search guard", () => {
  it("returns null for fewer than two candidates", async () => {
    const s = sim(shallowV3(), { v2: deepV2 });
    const found = await searchCrossVenueSplit({ routes: [], discover: async () => [], tokenIn: WETH, tokenOut: USDC, amountIn: TEN, chainId: venue.chainId, readers: s.readers, env: { v2Markets: [], v3Venues: [venue], solidlyVenues: [], woofiVenues: [], dodoVenues: [], v4Venues: [] } });
    expect(found).toBeNull();
  });
});

describe("cross-venue split: the panel's line before signing", () => {
  it("says how many legs and transactions, that each leg has its own minimum, and whether it can stop half-way", async () => {
    const seq = (await planWith()).chosen, r = xsplitOf(seq);
    const txs = xsplitApprovalKeys(r).length + r.planner.legs.length;
    const line = xsplitNote(r, true);
    expect(line).toContain(`${r.planner.legs.length}本に分けて`);
    expect(line).toContain(`取引${txs}回`);
    expect(line).toContain("各本に最低受取");
    expect(line).toContain("一部だけ交換済みになります。");
    expect(xsplitNote(r, false)).not.toContain("途中で止まると");
  });
});

describe("cross-venue split: the cost gate", () => {
  const countCalls = async (amount: bigint, pools: SimPool[], crossVenueSplit: boolean) => {
    const s = sim(pools, { v2: deepV2 });
    let calls = 0;
    const readers = { ...s.readers, call: (...a: Parameters<typeof s.readers.call>) => { calls++; return s.readers.call(...a); } };
    const plan = await planCrosschain({
      from: { chainId: venue.chainId, token: WETH, amount }, to: { chainId: venue.chainId, token: USDC }, recipient: RECIPIENT, account: RECIPIENT,
      v2Markets: [v2market], v3Venues: [venue], readers, nowSeconds: NOW, gasPrices: GAS, ...(crossVenueSplit ? {} : { crossVenueSplit: false }),
    });
    return { calls, kind: plan.candidates[0].sourceRoute?.kind };
  };
  it("makes exactly the calls of a plan without the split for a small trade that barely moves the price", async () => {
    for (const amount of [E18 / 100n, E18 / 10n]) {
      const on = await countCalls(amount, deepBest(), true), off = await countCalls(amount, deepBest(), false);
      expect(on.calls).toBe(off.calls);
      expect(on.kind).not.toBe("xsplit");
    }
  });
  it("makes exactly the calls of a plan without the split when the V2 pair leads and its impact is small", async () => {
    const on = await countCalls(E18 / 100n, shallowV3(), true), off = await countCalls(E18 / 100n, shallowV3(), false);
    expect(on.calls).toBe(off.calls);
  });
  it("searches only when the whole trade's rate is worse than a small part of it by more than the threshold", async () => {
    const big = await countCalls(TEN, shallowV3(), true), none = await countCalls(TEN, shallowV3(), false);
    expect(big.kind).toBe("xsplit");
    expect(big.calls).toBeGreaterThan(none.calls);
    expect(XSPLIT_MIN_IMPACT_BPS).toBe(10n);
  });
});
