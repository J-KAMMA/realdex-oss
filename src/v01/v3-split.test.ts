import { Interface, id } from "ethers";
import { describe, expect, it } from "vitest";
import golden from "./v3-split-golden.json";
import { GOLDEN_CASES } from "./v3-split-golden-cases";
import { buildSwapStep, planCrosschain } from "./crosschain";
import { runCrosschain, type RunnerReaders, type WalletCall } from "./crosschain-runner";
import { NOW, RECIPIENT, USDC, WETH, X, lc, shallowBest, sim, venue, type SimPool } from "./v3-split-sim";
import { bestRoute, buildV3SplitSwapPlan, revalidateV3SplitSwapPlan, type UnifiedRoute, type UnifiedV3SplitRoute, type V3SplitSwapPlan } from "./v3-route";

const E18 = 10n ** 18n;
const ROUTER = new Interface([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
  "function exactInput((bytes path, address recipient, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function multicall(uint256 deadline, bytes[] data) payable returns (bytes[] results)",
]);
const pool = (fee: number, a: string, b: string, rateAB: [bigint, bigint], depth?: bigint): SimPool => ({ fee, a, b, liquidity: 10n ** 12n, depth, rate: { [lc(a)]: rateAB, [lc(b)]: [rateAB[1], rateAB[0]] } });
const splitOf = (routes: UnifiedRoute[]) => routes.find((r): r is UnifiedV3SplitRoute => r.kind === "v3split");
const search = (pools: SimPool[], amount: bigint, mids: string[] = []) => { const s = sim(pools); return bestRoute([], [venue], WETH, USDC, amount, s.readers, venue.chainId, mids, [], true).then(routes => ({ routes, s })); };
const applySlippage = (amount: bigint, bps: number) => (amount * BigInt(10_000 - bps)) / 10_000n;

/** A two-pool venue (500 shallow, 3000 deep) and a trade that a single path cannot carry cheaply. */
const TEN = 10n * E18;
const buildFrom = async (routes: UnifiedRoute[], s: ReturnType<typeof sim>, over: { slippageBps?: number } = {}) => {
  const route = splitOf(routes)!;
  return buildV3SplitSwapPlan({ venue, legs: route.planner.legs, slippageBps: over.slippageBps ?? 50, recipient: RECIPIENT, nowSeconds: NOW, readers: s.readers });
};

describe("split routing: when it runs", () => {
  it("does not read anything extra for a small trade", async () => {
    const { routes, s } = await search(shallowBest(), 10n ** 15n);
    expect(splitOf(routes)).toBeUndefined();
    expect(s.s.quoterCalls).toBe(4); // one per direct tier plus the single 10% probe; no split search
  });
  it("stays off below 5 bps of impact and runs above it", async () => {
    // impact of the whole trade against its first tenth is 0.9a/(D+a): D = 2000 -> 4.5 bps, D = 1000 -> 9 bps
    const two = (depth: bigint) => [pool(500, WETH, USDC, [3000n, 10n ** 12n], depth), pool(3000, WETH, USDC, [2999n, 10n ** 12n], depth)];
    const below = await search(two(2000n * E18), E18);
    expect(below.s.s.quoterCalls).toBe(3); // two tiers plus the probe
    expect(splitOf(below.routes)).toBeUndefined();
    const above = await search(two(1000n * E18), E18);
    expect(above.s.s.quoterCalls).toBeGreaterThan(3);
  });
  it("is not searched when the venue has one path only", async () => {
    const { routes, s } = await search([pool(500, WETH, USDC, [3000n, 10n ** 12n], 5n * E18)], TEN);
    expect(splitOf(routes)).toBeUndefined();
    expect(s.s.quoterCalls).toBe(1);
  });
});

describe("split routing: the route", () => {
  it("beats the best single path on a shallow venue, with disjoint legs whose amounts sum", async () => {
    const { routes, s } = await search(shallowBest(), TEN);
    const split = splitOf(routes)!;
    expect(split).toBeDefined();
    const singles = routes.filter(r => r.kind === "v3");
    const bestSingle = singles.reduce((m, r) => (r.amountOut > m ? r.amountOut : m), 0n);
    expect((split.amountOut - bestSingle) * 10_000n).toBeGreaterThan(bestSingle); // more than 1 bp
    expect(split.amountOut).toBe(split.quote.legs.reduce((t, l) => t + l.amountOut, 0n));
    expect(split.quote.legs.reduce((t, l) => t + l.amountIn, 0n)).toBe(TEN);
    expect(split.amountIn).toBe(TEN);
    expect(split.quote.legs.length).toBeGreaterThanOrEqual(2);
    expect(split.quote.legs.length).toBeLessThanOrEqual(3);
    const pools = split.quote.legs.flatMap(l => l.pools);
    expect(new Set(pools).size).toBe(pools.length);
    expect(split.planner.legs.map(l => l.amountIn)).toEqual(split.quote.legs.map(l => l.amountIn));
    expect(split.id).toBe("v3split:" + venue.id + ":" + split.quote.legs.map(l => l.id).join("+"));
    expect(split.id).toBe((await search(shallowBest(), TEN)).routes.find(r => r.kind === "v3split")!.id); // deterministic
    expect(split.hops).toBe(1);
    expect(s.s.quoterCalls - 3).toBeLessThanOrEqual(40); // extra calls beyond the three single quotes, probe included
    // it competes on amountOut like any route: listed first here, and flagged best
    expect(routes[0].id).toBe(split.id);
    expect(routes[0].best).toBe(true);
    expect(routes.filter(r => r.best)).toHaveLength(1);
  });
  it("never offers a split that gains 1 bp or less over the best single path", async () => {
    // the second pool is far worse at any size, so nothing is gained by using it
    const lopsided = [pool(500, WETH, USDC, [3000n, 10n ** 12n], 1000n * E18), pool(3000, WETH, USDC, [2000n, 10n ** 12n], 1000n * E18)];
    const { routes } = await search(lopsided, E18);
    expect(splitOf(routes)).toBeUndefined();
  });
  it("shares nothing between legs even when two paths use the same pool", async () => {
    // A -> USDC direct (500), and A -> X -> USDC; a second route through X's 3000 tier reuses WETH/X 500's neighbour only
    const pools = [
      pool(500, WETH, USDC, [3010n, 10n ** 12n], 40n * E18),
      pool(500, WETH, X, [10n, 1n], 300n * E18),
      pool(500, X, USDC, [295n, 10n ** 12n], 3000n * E18),
    ];
    const { routes } = await search(pools, TEN, [X]);
    const split = splitOf(routes)!;
    expect(split).toBeDefined();
    const flat = split.quote.legs.flatMap(l => l.pools);
    expect(new Set(flat).size).toBe(flat.length);
    expect(split.hops).toBe(2);
    expect(split.quote.legs.some(l => l.path.length === 3)).toBe(true);
    expect(split.quote.legs.some(l => l.path.length === 2)).toBe(true);
  });
  it("leaves the single-path list exactly as before for every old case", async () => {
    for (const c of GOLDEN_CASES) {
      const text = JSON.stringify(await c.run(), (_k, v) => (typeof v === "bigint" ? v.toString() + "n" : v), 1);
      expect(text, c.name).toBe((golden as Record<string, string>)[c.name]);
    }
  });
});

describe("split plan", () => {
  it("encodes one multicall of exactInput(Single) calls with one approval and per-leg minimums", async () => {
    const { routes, s } = await search(shallowBest(), TEN);
    const plan = await buildFrom(routes, s);
    const legs = plan.route.legs;
    expect(plan.approval).toEqual({ token: lc(WETH), spender: lc(venue.swapRouter02), amount: TEN });
    expect(plan.swap.to).toBe(lc(venue.swapRouter02));
    const outer = ROUTER.parseTransaction({ data: plan.swap.data })!;
    expect(outer.name).toBe("multicall");
    expect(BigInt(outer.args[0])).toBe(BigInt(plan.deadline));
    expect(outer.args[1]).toHaveLength(legs.length);
    outer.args[1].forEach((data: string, i: number) => {
      const inner = ROUTER.parseTransaction({ data })!;
      expect(inner.name).toBe(legs[i].fees.length === 1 ? "exactInputSingle" : "exactInput");
      const p = inner.args[0];
      expect(lc(p.recipient)).toBe(lc(RECIPIENT));
      expect(BigInt(p.amountIn)).toBe(legs[i].amountIn);
      expect(BigInt(p.amountOutMinimum)).toBe(applySlippage(legs[i].expectedOut, 50));
    });
    expect(plan.amountOutMin).toBe(legs.reduce((t, l) => t + l.amountOutMin, 0n));
    expect(plan.expectedOut).toBe(legs.reduce((t, l) => t + l.expectedOut, 0n));
    expect(legs.reduce((t, l) => t + l.amountIn, 0n)).toBe(plan.route.amountIn);
    expect((await revalidateV3SplitSwapPlan(plan, s.readers, NOW + 1)).expectedOut).toBe(plan.expectedOut);
  });
  it("plans a mixed direct and two-hop split", async () => {
    const pools = [pool(500, WETH, USDC, [3010n, 10n ** 12n], 40n * E18), pool(500, WETH, X, [10n, 1n], 300n * E18), pool(500, X, USDC, [295n, 10n ** 12n], 3000n * E18)];
    const { routes, s } = await search(pools, TEN, [X]);
    const plan = await buildFrom(routes, s);
    const names = (ROUTER.parseTransaction({ data: plan.swap.data })!.args[1] as string[]).map(d => ROUTER.parseTransaction({ data: d })!.name).sort();
    expect(names).toEqual(["exactInput", "exactInputSingle"]);
    await revalidateV3SplitSwapPlan(plan, s.readers);
  });
  it("refuses a bad request before reading", async () => {
    const { routes, s } = await search(shallowBest(), TEN);
    const legs = splitOf(routes)!.planner.legs;
    const base = { venue, slippageBps: 50, recipient: RECIPIENT, nowSeconds: NOW, readers: s.readers };
    await expect(buildV3SplitSwapPlan({ ...base, legs: [legs[0]] })).rejects.toThrow("V3_ROUTE_INVALID");
    await expect(buildV3SplitSwapPlan({ ...base, legs: [legs[0], { ...legs[1], amountIn: 0n }] })).rejects.toThrow("V3_AMOUNT_INVALID");
    await expect(buildV3SplitSwapPlan({ ...base, legs: [legs[0], { ...legs[1], fees: [123] }] })).rejects.toThrow("V3_ROUTE_INVALID");
    await expect(buildV3SplitSwapPlan({ ...base, legs: [legs[0], legs[0]] })).rejects.toThrow("V3_ROUTE_INVALID"); // same pools twice
    await expect(buildV3SplitSwapPlan({ ...base, legs, recipient: "0x" + "0".repeat(40) })).rejects.toThrow("V3_ADDRESS_INVALID");
    await expect(buildV3SplitSwapPlan({ ...base, legs, slippageBps: 5000 })).rejects.toThrow("V3_SLIPPAGE_INVALID");
  });
});

describe("split plan revalidation", () => {
  const fresh = async () => { const { routes, s } = await search(shallowBest(), TEN); return { plan: await buildFrom(routes, s), s }; };
  const clone = (plan: V3SplitSwapPlan): V3SplitSwapPlan => ({ ...plan, route: { ...plan.route, legs: plan.route.legs.map(l => ({ ...l, path: [...l.path], fees: [...l.fees], pools: [...l.pools] })), pools: [...plan.route.pools] } });
  const multicallWith = (plan: V3SplitSwapPlan, edit: (calls: string[]) => string[]) => {
    const outer = ROUTER.parseTransaction({ data: plan.swap.data })!;
    return ROUTER.encodeFunctionData("multicall", [outer.args[0], edit([...outer.args[1]])]);
  };
  const innerSingle = (plan: V3SplitSwapPlan, i: number, over: Record<string, unknown>) => {
    const leg = plan.route.legs[i];
    return ROUTER.encodeFunctionData("exactInputSingle", [{ tokenIn: leg.path[0], tokenOut: leg.path[1], fee: leg.fees[0], recipient: plan.route.recipient, amountIn: leg.amountIn, amountOutMinimum: leg.amountOutMin, sqrtPriceLimitX96: 0n, ...over }]);
  };

  it("accepts the untouched plan and rejects a tampered leg amount in the plan or the calldata", async () => {
    const { plan, s } = await fresh();
    await revalidateV3SplitSwapPlan(plan, s.readers, NOW + 1);
    const a = clone(plan); a.route.legs[0].amountIn += 1n;
    await expect(revalidateV3SplitSwapPlan(a, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const b = clone(plan); b.swap = { ...b.swap, data: multicallWith(plan, calls => { calls[0] = innerSingle(plan, 0, { amountIn: plan.route.legs[0].amountIn + 1n }); return calls; }) };
    await expect(revalidateV3SplitSwapPlan(b, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const c = clone(plan); c.route.legs[0].amountIn += 1n; c.route.legs[1].amountIn -= 1n; // sums still hold, calldata does not
    await expect(revalidateV3SplitSwapPlan(c, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
  });
  it("rejects a tampered recipient, minimum, fee or path in the calldata", async () => {
    const { plan, s } = await fresh();
    const attempts: Record<string, Record<string, unknown>> = {
      recipient: { recipient: "0x" + "99".repeat(20) },
      minimum: { amountOutMinimum: 1n },
      fee: { fee: 10000 },
      tokenOut: { tokenOut: X },
      priceLimit: { sqrtPriceLimitX96: 1n },
    };
    for (const [name, over] of Object.entries(attempts)) {
      const t = clone(plan); t.swap = { ...t.swap, data: multicallWith(plan, calls => { calls[1] = innerSingle(plan, 1, over); return calls; }) };
      await expect(revalidateV3SplitSwapPlan(t, s.readers), name).rejects.toThrow("V3_CALLDATA_MISMATCH");
    }
    const r = clone(plan); r.route.recipient = "0x" + "99".repeat(20);
    await expect(revalidateV3SplitSwapPlan(r, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const p = clone(plan); p.route.legs[0].path = [WETH, X].map(lc);
    await expect(revalidateV3SplitSwapPlan(p, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
  });
  it("rejects an extra or a missing leg, a swapped order, a wrong deadline and a wrong approval", async () => {
    const { plan, s } = await fresh();
    const extra = clone(plan); extra.swap = { ...extra.swap, data: multicallWith(plan, calls => [...calls, calls[0]]) };
    await expect(revalidateV3SplitSwapPlan(extra, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const missing = clone(plan); missing.swap = { ...missing.swap, data: multicallWith(plan, calls => calls.slice(0, -1)) };
    await expect(revalidateV3SplitSwapPlan(missing, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const reordered = clone(plan); reordered.swap = { ...reordered.swap, data: multicallWith(plan, calls => [...calls].reverse()) };
    await expect(revalidateV3SplitSwapPlan(reordered, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const planDropped = clone(plan); planDropped.route.legs = planDropped.route.legs.slice(0, 1);
    await expect(revalidateV3SplitSwapPlan(planDropped, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const outer = ROUTER.parseTransaction({ data: plan.swap.data })!;
    const late = clone(plan); late.swap = { ...late.swap, data: ROUTER.encodeFunctionData("multicall", [BigInt(plan.deadline) + 1n, outer.args[1]]) };
    await expect(revalidateV3SplitSwapPlan(late, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const approval = clone(plan); approval.approval = { ...approval.approval, amount: approval.approval.amount + 1n };
    await expect(revalidateV3SplitSwapPlan(approval, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    const spender = clone(plan); spender.approval = { ...spender.approval, spender: "0x" + "77".repeat(20) };
    await expect(revalidateV3SplitSwapPlan(spender, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    await expect(revalidateV3SplitSwapPlan(plan, s.readers, plan.deadline + 1)).rejects.toThrow("V3_DEADLINE_INVALID");
  });
  it("rejects legs that share a pool, and a pool that changed", async () => {
    const { plan, s } = await fresh();
    const shared = clone(plan); shared.route.legs[1].pools = [...shared.route.legs[0].pools]; shared.route.pools = shared.route.legs.flatMap(l => l.pools);
    await expect(revalidateV3SplitSwapPlan(shared, s.readers)).rejects.toThrow("V3_CALLDATA_MISMATCH");
    s.s.poolOffset = 50; // every pool now lives at another address than the plan names
    await expect(revalidateV3SplitSwapPlan(plan, s.readers)).rejects.toThrow("V3_IDENTITY_MISMATCH");
  });
  it("rejects a leg that now quotes below its own minimum, and fails closed on a failed read", async () => {
    const { plan, s } = await fresh();
    s.s.quoteDelta = plan.route.legs.reduce((m, l) => (l.expectedOut > m ? l.expectedOut : m), 0n) / 2n; // pushes every leg far below its floor
    await expect(revalidateV3SplitSwapPlan(plan, s.readers)).rejects.toThrow("V3_QUOTE_BELOW_MINIMUM");
    s.s.quoteDelta = 0n; s.s.failV3 = true;
    await expect(revalidateV3SplitSwapPlan(plan, s.readers)).rejects.toThrow();
  });
  it("is refused on a chain whose execution is locked", async () => {
    const { plan, s } = await fresh();
    await expect(revalidateV3SplitSwapPlan({ ...plan, chainId: 999_999 }, s.readers)).rejects.toThrow("V2_EXECUTION_MAINNET_LOCKED");
  });
});

describe("crosschain swap step with a split route", () => {
  const input = (s: ReturnType<typeof sim>) => ({ chainId: venue.chainId, tokenIn: WETH, tokenOut: USDC, amountIn: TEN, recipient: RECIPIENT, nowSeconds: NOW, readers: s.readers, v2Markets: [], v3Venues: [venue] });
  it("builds one approval and one multicall call from the route the planner chose", async () => {
    const s = sim(shallowBest());
    const built = await buildSwapStep(input(s));
    expect(built.plan.kind).toBe("v3split");
    if (built.plan.kind !== "v3split") throw new Error("unreachable");
    expect(built.calls).toHaveLength(1);
    expect(built.approval!.amount).toBe(TEN);
    expect(built.calls[0].to).toBe(lc(venue.swapRouter02));
    expect(built.minOut).toBe(built.plan.plan.amountOutMin);
    expect(built.expectedOut).toBe(built.plan.plan.expectedOut);
    expect(ROUTER.parseTransaction({ data: built.calls[0].data })!.name).toBe("multicall");
  });
  it("is chosen by the planner and run by runCrosschain, which reads the total from the Transfer logs", async () => {
    const s = sim(shallowBest());
    const readers: RunnerReaders = {
      ...s.readers,
      call: (rpcs, to, data, block) => (data.startsWith("0xdd62ed3e") ? Promise.resolve("0x" + "0".repeat(64)) : s.readers.call(rpcs, to, data, block)),
      receipt: async (_rpcs, hash) => receipts.get(hash) ?? null,
    };
    const plan = await planCrosschain({ from: { chainId: venue.chainId, token: WETH, amount: TEN }, to: { chainId: venue.chainId, token: USDC }, recipient: RECIPIENT, account: RECIPIENT, v2Markets: [], v3Venues: [venue], readers, nowSeconds: NOW });
    const chosen = plan.candidates[0];
    expect(chosen.sourceRoute?.kind).toBe("v3split");
    const receipts = new Map<string, { status: boolean; blockHash: string; logs: { address: string; topics: string[]; data: string }[] }>();
    const sends: WalletCall[] = [];
    const TRANSFER = id("Transfer(address,address,uint256)");
    const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2) : v.toString(16)).padStart(64, "0");
    const final = await runCrosschain({
      plan, candidate: chosen, readers, v2Markets: [], v3Venues: [venue], nowSeconds: async () => NOW, sleep: async () => {}, receiptPollMs: 1, receiptTimeoutMs: 100, onState: () => {},
      wallet: {
        account: async () => RECIPIENT, chainId: async () => venue.chainId,
        send: async (_chainId, call) => {
          sends.push(call);
          const hash = "0x" + (sends.length + 0x2000).toString(16).padStart(64, "0");
          const logs: { address: string; topics: string[]; data: string }[] = [];
          if (lc(call.to) === lc(venue.swapRouter02)) {
            // the router pays each leg's output to the recipient, which is what the pools do on chain
            for (const data of ROUTER.parseTransaction({ data: call.data })!.args[1] as string[]) {
              const inner = ROUTER.parseTransaction({ data })!;
              logs.push({ address: USDC, topics: [TRANSFER, "0x" + pad("0x" + "11".repeat(20)), "0x" + pad(RECIPIENT)], data: "0x" + pad(BigInt(inner.args[0].amountOutMinimum) + 7n) });
            }
          }
          receipts.set(hash, { status: true, blockHash: "0x" + "bb".repeat(32), logs });
          return hash;
        },
      },
    });
    expect(final.steps.every(step => step.status === "confirmed")).toBe(true);
    expect(sends).toHaveLength(2); // one approval, one multicall
    expect(lc(sends[0].to)).toBe(lc(WETH));
    expect(lc(sends[1].to)).toBe(lc(venue.swapRouter02));
    const minimums = (ROUTER.parseTransaction({ data: sends[1].data })!.args[1] as string[]).map(d => BigInt(ROUTER.parseTransaction({ data: d })!.args[0].amountOutMinimum));
    expect(BigInt(final.steps[0].amountOut!)).toBe(minimums.reduce((t, m) => t + m + 7n, 0n));
    expect(BigInt(final.steps[0].amountOut!) >= minimums.reduce((t, m) => t + m, 0n)).toBe(true);
    expect(chosen.fees.sourcePoolFeeBps).toBeGreaterThan(0);
  });
});
