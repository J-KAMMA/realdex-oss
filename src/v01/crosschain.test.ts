import { describe, expect, it } from "vitest";
import { CCTP_V2_CHAINS, type CctpFees } from "./cctp-v2";
import {
  CROSSCHAIN_GAS_UNITS, CROSSCHAIN_STATE_SCHEMA, NATIVE_TOKEN, advanceCrosschainState, buildBurnStep, buildDestinationSwapStep, buildSourceSwapStep, compareCandidates, rankCandidates, practicalCandidates, type CrosschainPlan,
  mintRecipientFor, newCrosschainState, nextCrosschainStep, parseCrosschainState, planCrosschain, usdcMintedFromLogs, type CrosschainCandidate, type PlanCrosschainInput,
} from "./crosschain";
import type { V2MarketSpec } from "./uniswap-v2-market";
import { v2AmountOut, type V2Readers } from "./v2-route";

const BASE = CCTP_V2_CHAINS[8453], ARB = CCTP_V2_CHAINS[42161];
const lc = (s: string) => s.toLowerCase();
const USDC_BASE = lc(BASE.usdc), USDC_ARB = lc(ARB.usdc);
const WETH_BASE = "0x4200000000000000000000000000000000000006", WETH_ARB = "0x82af49447d8a07e3bd95bd0d56f35241523fbab1";
const TKN = "0x" + "77".repeat(20), NOTHING = "0x" + "99".repeat(20);
const ACCOUNT = "0x" + "ab".repeat(20), RECIPIENT = "0x" + "cd".repeat(20);
const NOW = 1_800_000_000;
const E18 = 10n ** 18n, E6 = 10n ** 6n;
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");

type Pool = { market: V2MarketSpec; rBase: bigint; rQuote: bigint };
let counter = 1;
function pool(chain: typeof BASE, id: string, base: [string, string], quote: [string, string], rBase: bigint, rQuote: bigint, factory: string, router: string): Pool {
  const n = counter++;
  const market: V2MarketSpec = {
    id, label: id, kind: "uniswap-v2", chainId: chain.chainId, blockSeconds: 2, rpcs: [...chain.rpcs], factory, router, feeBps: 30,
    pair: "0x" + (0xaa00 + n).toString(16).padStart(40, "0"),
    base: { symbol: base[0], address: base[1], decimals: base[0] === "WETH" || base[0] === "TKN" ? 18 : 6 }, quote: { symbol: quote[0], address: quote[1], decimals: 6 },
  };
  return { market, rBase, rQuote };
}
const F1 = "0x" + "f1".repeat(20), F2 = "0x" + "f2".repeat(20), R1 = "0x" + "e1".repeat(20), R2 = "0x" + "e2".repeat(20);
const baseA = pool(BASE, "base-a", ["WETH", WETH_BASE], ["USDC", USDC_BASE], 1000n * E18, 3_000_000n * E6, F1, R1);
const baseB = pool(BASE, "base-b", ["WETH", WETH_BASE], ["USDC", USDC_BASE], 1000n * E18, 2_500_000n * E6, F2, R2);
const arbA = pool(ARB, "arb-a", ["WETH", WETH_ARB], ["USDC", USDC_ARB], 2000n * E18, 6_100_000n * E6, F1, R1);
const arbT = pool(ARB, "arb-tkn", ["TKN", TKN], ["USDC", USDC_ARB], 500_000n * E18, 1_000_000n * E6, F1, R1);
const POOLS = [baseA, baseB, arbA, arbT];
const markets = POOLS.map(p => p.market);

type Fault = { chainIdFails?: boolean };
function readersFor(fault: Fault = {}): V2Readers {
  const chainOf = (rpcs: string[]) => [BASE, ARB].find(c => c.rpcs[0] === rpcs[0])!.chainId;
  return {
    chainId: async rpcs => { if (fault.chainIdFails) throw new Error("V01_PRICE_RPC_DIVERGENCE"); return chainOf(rpcs); },
    head: async () => 1000,
    call: async (rpcs, to, data) => {
      const t = lc(to), chain = CCTP_V2_CHAINS[chainOf(rpcs)];
      if (t === lc(chain.tokenMessenger) && data === "0x2c121921") return "0x" + pad(chain.messageTransmitter);
      if (t === lc(chain.messageTransmitter) && data === "0x8d3638f4") return "0x" + pad(BigInt(chain.domain));
      if (t === lc(chain.usdc) && data === "0x313ce567") return "0x" + pad(6n);
      if (t === lc(chain.messageTransmitter) && data.startsWith("0xfeb61724")) return "0x" + pad(0n);
      for (const p of POOLS) {
        const m = p.market, [lo, hi] = BigInt(m.base.address) < BigInt(m.quote.address) ? [m.base.address, m.quote.address] : [m.quote.address, m.base.address];
        if (t === lc(m.router!) && data === "0xc45a0155") return "0x" + pad(m.factory);
        if (t === lc(m.factory) && data.startsWith("0xe6a43905") && [pad(m.base.address) + pad(m.quote.address), pad(m.quote.address) + pad(m.base.address)].includes(data.slice(10, 138)) && m.chainId === chain.chainId) return "0x" + pad(m.pair);
        if (t === lc(m.pair)) {
          if (data === "0x0dfe1681") return "0x" + pad(lo);
          if (data === "0xd21220a7") return "0x" + pad(hi);
          if (data === "0x0902f1ac") return "0x" + (lo === m.base.address ? pad(p.rBase) + pad(p.rQuote) : pad(p.rQuote) + pad(p.rBase)) + pad(0n);
        }
      }
      throw new Error("unexpected read " + to + " " + data.slice(0, 10));
    },
  };
}

const fees = (fast: bigint | null = 1300n, standard: bigint | null = 0n): CctpFees => ({ sourceDomain: BASE.domain, destinationDomain: ARB.domain, readAt: NOW, milliBps: { ...(fast === null ? {} : { fast }), ...(standard === null ? {} : { standard }) } });
const base = (over: Partial<PlanCrosschainInput> = {}): PlanCrosschainInput => ({
  from: { chainId: 8453, token: WETH_BASE, amount: E18 }, to: { chainId: 42161, token: WETH_ARB }, recipient: RECIPIENT, account: ACCOUNT,
  v2Markets: markets, v3Venues: [], readers: readersFor(), fees: fees(), readGasPrice: async () => { throw new Error("no gas"); }, nowSeconds: NOW, ...over,
});

const slip = (n: bigint, bps = 50n) => (n * (10_000n - bps)) / 10_000n;
const baseUsdcOut = v2AmountOut(E18, 1000n * E18, 3_000_000n * E6, 30);

describe("planCrosschain candidate enumeration", () => {
  it("offers fast and standard, each with a source swap on the better venue and a destination swap", async () => {
    const plan = await planCrosschain(base());
    expect(plan.rejections).toEqual([]);
    expect(plan.candidates.map(c => c.speed).sort()).toEqual(["fast", "standard"]);
    const c = plan.candidates.find(x => x.speed === "standard")!;
    expect(c.kind).toBe("bridge");
    expect(c.sourceRoute!.id).toBe("base-a");
    expect(c.destinationRoute!.id).toBe("arb-a");
    expect(c.steps.map(s => s.kind)).toEqual(["source-swap", "burn", "attestation", "mint", "destination-swap"]);
    expect(c.signatures.byChain).toEqual({ 8453: 4, 42161: 3 });
    expect(c.signatures.total).toBe(7);
    expect(c.stages.sourceSwap!.expectedOut).toBe(baseUsdcOut);
    expect(c.stages.burn!.expectedMinted).toBe(baseUsdcOut); // standard fee is zero
    expect(c.expectedOut).toBe(v2AmountOut(baseUsdcOut, 6_100_000n * E6, 2000n * E18, 30));
    expect(c.fees.sourcePoolFeeBps).toBe(30);
    expect(c.fees.destinationPoolFeeBps).toBe(30);
    expect(c.estimatedSeconds).toBeGreaterThan(1200);
    const f = plan.candidates.find(x => x.speed === "fast")!;
    expect(f.estimatedSeconds).toBeLessThan(120);
    expect(f.fees.circleExpected).toBe((baseUsdcOut * 1300n + 9_999_999n) / 10_000_000n);
    expect(f.fees.circleMax).toBeGreaterThan(f.fees.circleExpected);
  });

  it("skips the source swap when tokenIn is USDC and the destination swap when tokenOut is USDC", async () => {
    const both = await planCrosschain(base({ from: { chainId: 8453, token: BASE.usdc, amount: 100n * E6 }, to: { chainId: 42161, token: ARB.usdc } }));
    const std = both.candidates.find(c => c.speed === "standard")!;
    expect(std.steps.map(s => s.kind)).toEqual(["burn", "attestation", "mint"]);
    expect(std.signatures).toEqual({ byChain: { 8453: 2, 42161: 1 }, total: 3 });
    expect(std.sourceRoute).toBeNull(); expect(std.destinationRoute).toBeNull();
    expect(std.expectedOut).toBe(100n * E6);
    expect(std.minOut).toBe(100n * E6);
    const fast = both.candidates.find(c => c.speed === "fast")!;
    expect(fast.expectedOut).toBe(100n * E6 - 13_000n); // 1.3 bps of 100 USDC

    const onlyDest = await planCrosschain(base({ from: { chainId: 8453, token: BASE.usdc, amount: 100n * E6 } }));
    expect(onlyDest.candidates[0].steps.map(s => s.kind)).toEqual(["burn", "attestation", "mint", "destination-swap"]);
    const onlySrc = await planCrosschain(base({ to: { chainId: 42161, token: ARB.usdc } }));
    expect(onlySrc.candidates[0].steps.map(s => s.kind)).toEqual(["source-swap", "burn", "attestation", "mint"]);
  });

  it("compounds slippage: the destination minimum is computed from the minimum minted amount", async () => {
    const plan = await planCrosschain(base({ slippageBps: 50 }));
    for (const c of plan.candidates) {
      const burn = c.stages.burn!;
      expect(burn.minAmount).toBe(slip(c.stages.sourceSwap!.expectedOut));
      expect(burn.minMinted).toBe(burn.minAmount - (c.speed === "fast" ? (burn.minAmount * 1800n + 9_999_999n) / 10_000_000n : 0n));
      const fromMin = slip(v2AmountOut(burn.minMinted, 6_100_000n * E6, 2000n * E18, 30));
      expect(c.minOut).toBe(fromMin);
      expect(c.minOut).toBeLessThan(slip(c.expectedOut)); // strictly safer than slipping only the last stage
      expect(c.stages.destinationSwap!.minOut).toBe(c.minOut);
    }
    const none = await planCrosschain(base({ slippageBps: 0 }));
    const fastNone = none.candidates.find(c => c.speed === "fast")!;
    expect(fastNone.minOut).toBeLessThan(fastNone.expectedOut); // even at 0 slippage the fast fee cap leaves a lower floor
    for (const c of none.candidates) expect(c.minOut).toBeLessThanOrEqual(c.expectedOut);
  });
});

describe("gas folding", () => {
  const gasPrices = { 8453: 2_000_000_000n, 42161: 100_000_000n };
  it("converts both chains' gas through USDC into tokenOut when prices exist", async () => {
    const plan = await planCrosschain(base({ gasPrices }));
    const c = plan.candidates.find(x => x.speed === "standard")!;
    const U = CROSSCHAIN_GAS_UNITS;
    const srcUnits = U.approve + U.v2Swap1 + U.approve + U.cctpBurn, dstUnits = U.cctpMint + U.approve + U.v2Swap1;
    expect(c.fees.gas.units).toEqual({ 8453: srcUnits, 42161: dstUnits });
    expect(c.fees.gas.wei).toEqual({ 8453: srcUnits * 2_000_000_000n, 42161: dstUnits * 100_000_000n });
    const ref = 10n ** 15n;
    const usdcPerRef = (rW: bigint, rU: bigint) => v2AmountOut(ref, rW, rU, 30);
    const srcUsdc = (srcUnits * 2_000_000_000n * usdcPerRef(1000n * E18, 3_000_000n * E6)) / ref;
    const dstUsdc = (dstUnits * 100_000_000n * usdcPerRef(2000n * E18, 6_100_000n * E6)) / ref;
    expect(c.fees.gas.priced).toBe(true);
    expect(c.fees.gas.inTokenOut).toBe(((srcUsdc + dstUsdc) * c.expectedOut) / c.stages.burn!.expectedMinted);
    expect(c.netOut).toBe(c.expectedOut - c.fees.gas.inTokenOut!);
    expect(c.gasNotPriced).toBe(false);
  });

  it("marks the candidate 'gas not priced' and leaves netOut at the gross output when no gas price can be read", async () => {
    const plan = await planCrosschain(base());
    for (const c of plan.candidates) {
      expect(c.gasNotPriced).toBe(true);
      expect(c.fees.gas.priced).toBe(false);
      expect(c.fees.gas.inTokenOut).toBeNull();
      expect(c.fees.gas.wei[8453]).toBeNull();
      expect(c.netOut).toBe(c.expectedOut);
    }
  });

  it("reports gas separately when a chain's native token has no on-list route to USDC", async () => {
    const plan = await planCrosschain(base({ gasPrices, wrappedNative: { 42161: NOTHING } }));
    const c = plan.candidates[0];
    expect(c.gasNotPriced).toBe(true);
    expect(c.fees.gas.wei[8453]).not.toBeNull();
    expect(c.fees.gas.wei[42161]).not.toBeNull();
    expect(c.fees.gas.inTokenOut).toBeNull();
    expect(c.netOut).toBe(c.expectedOut);
  });

  it("reads an unknown chain's gas price with the supplied reader, and treats a failing reader as not priced", async () => {
    const seen: string[] = [];
    const plan = await planCrosschain(base({ gasPrices: undefined, readGasPrice: async rpcs => { seen.push(rpcs[0]); return 1_000_000_000n; } }));
    expect(seen.sort()).toEqual([ARB.rpcs[0], BASE.rpcs[0]].sort());
    expect(plan.candidates[0].gasNotPriced).toBe(false);
  });
});

describe("ranking", () => {
  it("puts fast first when its fee keeps it within 0.1% of standard, and standard first when it does not", async () => {
    const plan = await planCrosschain(base()); // fast costs 1.3 bps
    expect(plan.candidates.map(c => c.speed)).toEqual(["fast", "standard"]);
    expect(plan.candidates[1].netOut).toBeGreaterThan(plan.candidates[0].netOut);
    const dear = await planCrosschain(base({ fees: fees(20_000n) })); // fast costs 20 bps
    expect(dear.candidates.map(c => c.speed)).toEqual(["standard", "fast"]);
  });

  it("breaks an exact tie by fewer signatures, then speed, then id", async () => {
    const tied = await planCrosschain(base({ fees: fees(0n, 0n) }));
    expect(tied.candidates[0].expectedOut).toBe(tied.candidates[1].expectedOut);
    expect(tied.candidates.map(c => c.speed)).toEqual(["fast", "standard"]); // same signatures: speed decides
    const [fast] = tied.candidates;
    const fewer: CrosschainCandidate = { ...fast, id: "zzz", signatures: { ...fast.signatures, total: fast.signatures.total - 1 }, estimatedSeconds: fast.estimatedSeconds + 1000 };
    expect([fast, fewer].sort(compareCandidates)[0]).toBe(fewer); // fewer signatures beats speed
    const same: CrosschainCandidate = { ...fast, id: "a" };
    expect([fast, same].sort(compareCandidates)[0]).toBe(same); // last resort: id
    const richer: CrosschainCandidate = { ...fewer, netOut: fast.netOut + 1n, signatures: { ...fast.signatures, total: 99 } };
    expect([fast, richer].sort(compareCandidates)[0]).toBe(richer); // net output outranks everything
  });
});

describe("rankCandidates: amount and time", () => {
  const mk = (id: string, netOut: bigint, estimatedSeconds: number) => ({ id, netOut, estimatedSeconds, signatures: { total: 4 } }) as unknown as CrosschainCandidate;
  it("puts the fastest candidate within 0.1% of the best first, and the rest by amount", () => {
    const slow = mk("cctp-standard", 1_000_000n, 1200), fast = mk("across", 999_000n, 20), mid = mk("cctp-fast", 999_500n, 75), far = mk("other", 998_999n, 5);
    expect(rankCandidates([slow, mid, fast, far]).map(c => c.id)).toEqual(["across", "cctp-standard", "cctp-fast", "other"]);
  });
  it("keeps the best amount first when nothing near it is faster", () => {
    const best = mk("a", 1_000_000n, 20), slower = mk("b", 999_900n, 1200);
    expect(rankCandidates([slower, best]).map(c => c.id)).toEqual(["a", "b"]);
    expect(rankCandidates([])).toEqual([]);
  });
});

describe("atomicBatch", () => {
  it("counts one signature for a step that needs an approval when the wallet batches", async () => {
    const plain = await planCrosschain(base());
    const batched = await planCrosschain(base({ atomicBatch: true }));
    expect(plain.candidates.length).toBe(batched.candidates.length);
    for (let i = 0; i < plain.candidates.length; i++) {
      const approvalSteps = plain.candidates[i].steps.filter(s => s.approvals > 0).length;
      expect(plain.candidates[i].signatures.total - batched.candidates[i].signatures.total).toBe(approvalSteps);
    }
    expect(batched.candidates.every(c => c.steps.every(s => s.signatures <= 1))).toBe(true);
  });
});

describe("routeHints", () => {
  it("asks for a hint with the chain, tokens and amount only, and a reader with no hint leaves the plan unchanged", async () => {
    const asked: Record<string, unknown>[] = [];
    const plain = await planCrosschain(base());
    const hinted = await planCrosschain(base({ routeHints: async q => { asked.push(q as unknown as Record<string, unknown>); return null; } }));
    expect(hinted.candidates.map(c => c.id)).toEqual(plain.candidates.map(c => c.id));
    for (const q of asked) { expect(Object.keys(q).sort()).toEqual(["amountIn", "chainId", "solidlyVenues", "tokenIn", "tokenOut", "v2Markets", "v3Venues", "woofiVenues"]); }
  });
});

describe("practicalCandidates", () => {
  const mk = (id: string, estimatedSeconds: number) => ({ id, estimatedSeconds }) as unknown as CrosschainCandidate;
  const plan = (...c: CrosschainCandidate[]) => ({ request: {}, candidates: c, rejections: [] }) as unknown as CrosschainPlan;
  it("drops routes slower than five minutes when a quicker one exists, keeping the order", () => {
    expect(practicalCandidates(plan(mk("standard", 1200), mk("across", 20), mk("fast", 75))).candidates.map(c => c.id)).toEqual(["across", "fast"]);
  });
  it("keeps slow routes when they are all there is", () => {
    const only = plan(mk("standard", 1200));
    expect(practicalCandidates(only)).toBe(only);
  });
});

describe("same-chain requests", () => {
  it("return the plain swap with no bridge, best route first", async () => {
    const plan = await planCrosschain(base({ from: { chainId: 8453, token: WETH_BASE, amount: E18 }, to: { chainId: 8453, token: BASE.usdc }, gasPrices: { 8453: 1_000_000_000n } }));
    expect(plan.rejections).toEqual([]);
    expect(plan.candidates.map(c => c.kind)).toEqual(["swap", "swap"]);
    expect(plan.candidates[0].sourceRoute!.id).toBe("base-a");
    expect(plan.candidates[0].expectedOut).toBe(baseUsdcOut);
    expect(plan.candidates[0].steps).toEqual([{ kind: "swap", chainId: 8453, approvals: 1, signatures: 2 }]);
    expect(plan.candidates[0].speed).toBeNull();
    expect(plan.candidates[0].stages.burn).toBeNull();
    expect(plan.candidates[0].fees.circleMax).toBe(0n);
    expect(plan.candidates[0].gasNotPriced).toBe(false);
  });
  it("refuses an identical token pair and a chain that is not enabled for swaps", async () => {
    expect((await planCrosschain(base({ from: { chainId: 8453, token: WETH_BASE, amount: E18 }, to: { chainId: 8453, token: WETH_BASE } }))).rejections[0].code).toBe("CROSSCHAIN_SAME_TOKEN");
    const plan = await planCrosschain(base({ from: { chainId: 999, token: WETH_BASE, amount: E18 }, to: { chainId: 999, token: USDC_BASE } }));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections[0].code).toBe("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");
  });
});

describe("refusals carry a reason code", () => {
  it("never mixes mainnet and testnet", async () => {
    const plan = await planCrosschain(base({ from: { chainId: 8453, token: BASE.usdc, amount: E6 }, to: { chainId: 84532, token: CCTP_V2_CHAINS[84532].usdc } }));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections).toEqual([{ code: "CROSSCHAIN_NETWORK_MIX" }]);
  });
  it("refuses chains outside the CCTP table, and swaps on chains outside V2_EXECUTION_CHAIN_IDS", async () => {
    expect((await planCrosschain(base({ to: { chainId: 5555, token: WETH_ARB } }))).rejections[0].code).toBe("CROSSCHAIN_BRIDGE_UNSUPPORTED");
    // Sonic (146) is a CCTP chain but swaps there are not enabled.
    expect((await planCrosschain(base({ from: { chainId: 146, token: WETH_BASE, amount: E18 } }))).rejections[0].code).toBe("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");
  });
  it("fails closed when the hosts disagree about chain identity", async () => {
    const plan = await planCrosschain(base({ readers: readersFor({ chainIdFails: true }) }));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections[0].code).toBe("CROSSCHAIN_IDENTITY_FAILED");
  });
  it("reports missing routes, missing fees and a missing fast tier", async () => {
    expect((await planCrosschain(base({ to: { chainId: 42161, token: NOTHING } }))).rejections.map(r => r.code)).toEqual(["CROSSCHAIN_NO_DESTINATION_ROUTE", "CROSSCHAIN_NO_DESTINATION_ROUTE"]);
    expect((await planCrosschain(base({ from: { chainId: 8453, token: NOTHING, amount: E18 } }))).rejections[0].code).toBe("CROSSCHAIN_NO_SOURCE_ROUTE");
    expect((await planCrosschain(base({ fees: async () => { throw new Error("iris down"); } }))).rejections[0].code).toBe("CROSSCHAIN_FEE_UNAVAILABLE");
    const noFast = await planCrosschain(base({ fees: fees(null, 0n) }));
    expect(noFast.candidates.map(c => c.speed)).toEqual(["standard"]);
    expect(noFast.rejections).toEqual([{ code: "CROSSCHAIN_SPEED_UNAVAILABLE", speed: "fast" }]);
    const tiny = await planCrosschain(base({ from: { chainId: 8453, token: BASE.usdc, amount: 1n }, to: { chainId: 42161, token: ARB.usdc } }));
    expect(tiny.candidates.map(c => c.speed)).toEqual(["standard"]);
    expect(tiny.rejections).toEqual([{ code: "CROSSCHAIN_AMOUNT_TOO_SMALL", speed: "fast" }]);
  });
  it("rejects malformed input with CROSSCHAIN_INPUT_INVALID", async () => {
    await expect(planCrosschain(base({ from: { chainId: 8453, token: "0x12", amount: E18 } }))).rejects.toThrow("CROSSCHAIN_INPUT_INVALID");
    await expect(planCrosschain(base({ from: { chainId: 8453, token: WETH_BASE, amount: 0n } }))).rejects.toThrow("CROSSCHAIN_INPUT_INVALID");
    await expect(planCrosschain(base({ slippageBps: 9_000 }))).rejects.toThrow("CROSSCHAIN_INPUT_INVALID");
    await expect(planCrosschain(base({ recipient: "0x" + "0".repeat(40) }))).rejects.toThrow("CROSSCHAIN_INPUT_INVALID");
  });
});

describe("step builders", () => {
  it("source swap re-proves and returns the approval and swap with the plan's minimum", async () => {
    const step = await buildSourceSwapStep({ chainId: 8453, tokenIn: WETH_BASE, amountIn: E18, account: ACCOUNT, slippageBps: 50, nowSeconds: NOW, readers: readersFor(), v2Markets: markets, v3Venues: [] });
    expect(step.chainId).toBe(8453);
    expect(step.expectedOut).toBe(baseUsdcOut);
    expect(step.minOut).toBe(slip(baseUsdcOut));
    expect(step.calls).toHaveLength(1);
    expect(step.calls[0].value).toBe(0n);
    expect(step.approval).toMatchObject({ token: WETH_BASE, amount: E18, to: WETH_BASE });
    expect(lc(step.approval!.spender)).toBe(lc(step.calls[0].to));
  });
  it("burn step carries the exact amount, the approval, and a minimum below the expectation by the fee cap", async () => {
    const step = await buildBurnStep({ from: BASE, to: ARB, amount: 100n * E6, account: ACCOUNT, mintRecipient: ACCOUNT, speed: "fast", fees: fees(), nowSeconds: NOW, readers: readersFor() });
    expect(step.chainId).toBe(8453);
    expect(step.approval!.amount).toBe(100n * E6);
    expect(step.plan.maxFee).toBe(18_000n);
    expect(step.expectedOut).toBe(100n * E6 - 13_000n);
    expect(step.minOut).toBe(100n * E6 - 18_000n);
  });
  it("destination swap re-quotes on the ACTUAL minted amount and recomputes slippage", async () => {
    const minted = 1_234_567_890n; // not what planning assumed
    const step = await buildDestinationSwapStep({ chainId: 42161, tokenOut: WETH_ARB, mintedAmount: minted, recipient: RECIPIENT, slippageBps: 100, nowSeconds: NOW, readers: readersFor(), v2Markets: markets, v3Venues: [] });
    const quote = v2AmountOut(minted, 6_100_000n * E6, 2000n * E18, 30);
    expect(step.expectedOut).toBe(quote);
    expect(step.minOut).toBe(slip(quote, 100n));
    expect(step.approval!.amount).toBe(minted);
    const pass = await buildDestinationSwapStep({ chainId: 42161, tokenOut: ARB.usdc, mintedAmount: minted, recipient: RECIPIENT, nowSeconds: NOW, readers: readersFor(), v2Markets: markets, v3Venues: [] });
    expect(pass).toMatchObject({ calls: [], expectedOut: minted, minOut: minted });
    expect(pass.approval).toBeUndefined();
    await expect(buildDestinationSwapStep({ chainId: 42161, tokenOut: WETH_ARB, mintedAmount: 0n, recipient: RECIPIENT, nowSeconds: NOW, readers: readersFor(), v2Markets: markets, v3Venues: [] })).rejects.toThrow("CROSSCHAIN_INPUT_INVALID");
  });
  it("mints USDC to the recipient directly when tokenOut is USDC, else to the signing account", () => {
    const r = { toChainId: 42161, account: ACCOUNT, recipient: RECIPIENT };
    expect(mintRecipientFor({ ...r, tokenOut: ARB.usdc })).toBe(RECIPIENT);
    expect(mintRecipientFor({ ...r, tokenOut: WETH_ARB })).toBe(ACCOUNT);
  });
  it("reads minted USDC from Transfer logs of the USDC contract only, from the zero address to the holder", () => {
    const t = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", zero = "0x" + "0".repeat(64), to = "0x" + "0".repeat(24) + ACCOUNT.slice(2);
    const log = (address: string, topics: string[], v: bigint) => ({ address, topics, data: "0x" + pad(v) });
    const logs = [
      log(USDC_ARB, [t, zero, to], 90n), log(USDC_ARB, [t, zero, to], 10n),
      log(USDC_ARB, [t, zero, "0x" + "0".repeat(24) + RECIPIENT.slice(2)], 500n), // someone else (the fee recipient)
      log(WETH_ARB, [t, zero, to], 700n), log(USDC_ARB, [t, to, zero], 800n),
    ];
    expect(usdcMintedFromLogs(logs, ARB.usdc, ACCOUNT)).toBe(100n);
  });
});

describe("resumable state", () => {
  it("round-trips through JSON with bigints as strings and resumes at the first open step", async () => {
    const plan = await planCrosschain(base());
    const chosen = plan.candidates[0];
    let state = newCrosschainState(plan, chosen, NOW);
    expect(state.schema).toBe(CROSSCHAIN_STATE_SCHEMA);
    expect(state.request.amountIn).toBe(E18.toString());
    expect(nextCrosschainStep(state)!.step.kind).toBe("source-swap");
    const h = (n: number) => "0x" + n.toString(16).padStart(64, "0");
    state = advanceCrosschainState(state, 0, { status: "submitted", approvalTxHash: h(1), txHash: h(2) });
    // A Permit2 hash (V4 swaps) is kept beside the token approval, never in its place, and survives a save and load.
    const withPermit = advanceCrosschainState(state, 0, { permitTxHash: h(9) });
    expect(withPermit.steps[0]).toMatchObject({ approvalTxHash: h(1), permitTxHash: h(9) });
    expect(parseCrosschainState(JSON.stringify(withPermit))).toEqual(withPermit);
    expect(() => advanceCrosschainState(state, 0, { permitTxHash: "0x12" })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect("permitTxHash" in state.steps[0]).toBe(false);
    state = advanceCrosschainState(state, 0, { status: "confirmed", amountIn: E18, amountOut: baseUsdcOut });
    state = advanceCrosschainState(state, 1, { status: "confirmed", txHash: h(3), approvalTxHash: h(4), amountIn: baseUsdcOut, amountOut: baseUsdcOut });
    state = advanceCrosschainState(state, 2, { attestation: { message: "0x" + "ab".repeat(4), attestation: "0x" + "cd".repeat(65), eventNonce: "0x01" }, status: "confirmed", amountOut: 1n });
    const restored = parseCrosschainState(JSON.stringify(state));
    expect(restored).toEqual(state);
    expect(JSON.parse(JSON.stringify(state))).toEqual(state); // nothing needed a bigint replacer
    expect(nextCrosschainStep(restored)).toEqual({ index: 3, step: expect.objectContaining({ kind: "mint", status: "pending" }) });
  });
  it("refuses out-of-order, backwards and unproven transitions", async () => {
    const plan = await planCrosschain(base({ from: { chainId: 8453, token: BASE.usdc, amount: 100n * E6 }, to: { chainId: 42161, token: ARB.usdc } }));
    const s0 = newCrosschainState(plan, plan.candidates[0], NOW);
    const h = "0x" + "11".repeat(32);
    expect(() => advanceCrosschainState(s0, 1, { status: "submitted", txHash: h })).toThrow("CROSSCHAIN_STATE_INVALID"); // step 0 not confirmed
    expect(() => advanceCrosschainState(s0, 0, { status: "confirmed", amountOut: 1n })).toThrow("CROSSCHAIN_STATE_INVALID"); // no tx hash
    expect(() => advanceCrosschainState(s0, 0, { status: "submitted", txHash: "0x12" })).toThrow("CROSSCHAIN_STATE_INVALID");
    const done = advanceCrosschainState(s0, 0, { status: "confirmed", txHash: h, amountOut: 1n });
    expect(() => advanceCrosschainState(done, 0, { status: "pending" })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(() => advanceCrosschainState(s0, 0, { attestation: { message: "0x00", attestation: "0x00", eventNonce: "" } })).toThrow("CROSSCHAIN_STATE_INVALID"); // not the attestation step
    expect(s0.steps[0].status).toBe("pending"); // inputs are never mutated
  });
  it("rejects a state that was edited into something impossible", async () => {
    const plan = await planCrosschain(base({ from: { chainId: 8453, token: BASE.usdc, amount: 100n * E6 }, to: { chainId: 42161, token: ARB.usdc } }));
    const good = JSON.parse(JSON.stringify(newCrosschainState(plan, plan.candidates[0], NOW)));
    expect(() => parseCrosschainState(good)).not.toThrow();
    const mutate = (fn: (s: any) => void) => { const s = structuredClone(good); fn(s); return () => parseCrosschainState(s); };
    expect(mutate(s => { s.extra = 1; })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(mutate(s => { s.request.amountIn = "1.5"; })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(mutate(s => { s.request.account = "0xAB"; })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(mutate(s => { s.steps[1].status = "confirmed"; })).toThrow("CROSSCHAIN_STATE_INVALID"); // confirmed after an open step
    expect(mutate(s => { s.steps[0].status = "submitted"; s.steps[1].status = "submitted"; })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(mutate(s => { s.steps[0].txHash = "0x1"; })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(mutate(s => { s.schema = "other"; })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(() => parseCrosschainState("not json")).toThrow("CROSSCHAIN_STATE_INVALID");
  });
});

describe("planCrosschain native coin in", () => {
  const native = (over: Partial<PlanCrosschainInput> = {}) => base({ from: { chainId: 8453, token: NATIVE_TOKEN, amount: E18 }, ...over });

  it("plans like the wrapped token, with a leading wrap step and one more signature", async () => {
    const to = { chainId: 42161, token: USDC_ARB };
    const [wrapped, nat] = await Promise.all([planCrosschain(base({ to })), planCrosschain(native({ to }))]);
    expect(wrapped.request.nativeIn).toBeUndefined();
    expect(nat.request.nativeIn).toBe(true);
    expect(nat.request.tokenIn).toBe(WETH_BASE);
    expect(nat.candidates.map(c => c.id)).toEqual(wrapped.candidates.map(c => c.id));
    expect(nat.candidates.length).toBeGreaterThan(0);
    nat.candidates.forEach((c, i) => {
      const w = wrapped.candidates[i];
      expect(c.expectedOut).toBe(w.expectedOut);
      expect(c.minOut).toBe(w.minOut);
      expect(c.steps[0]).toEqual({ kind: "wrap", chainId: 8453, approvals: 0, signatures: 1 });
      expect(c.steps.slice(1)).toEqual(w.steps);
      expect(c.signatures.total).toBe(w.signatures.total + 1);
      expect(c.signatures.byChain[8453]).toBe(w.signatures.byChain[8453] + 1);
      expect(c.fees.gas.units[8453]).toBe(w.fees.gas.units[8453] + CROSSCHAIN_GAS_UNITS.wrap);
    });
  });

  it("also wraps a same-chain swap, and records the state field only for native", async () => {
    const to = { chainId: 8453, token: USDC_BASE };
    const nat = await planCrosschain(native({ to }));
    const c = nat.candidates[0];
    expect(c.steps.map(s => s.kind)).toEqual(["wrap", "swap"]);
    expect(newCrosschainState(nat, c, NOW).request.nativeIn).toBe(true);
    const plain = await planCrosschain(base({ from: { chainId: 8453, token: WETH_BASE, amount: E18 }, to }));
    const st = newCrosschainState(plain, plain.candidates[0], NOW);
    expect("nativeIn" in st.request).toBe(false);
    expect(parseCrosschainState(JSON.stringify(st))).toEqual(st);
    const ns = newCrosschainState(nat, c, NOW);
    expect(parseCrosschainState(JSON.stringify(ns))).toEqual(ns);
    expect(() => parseCrosschainState(JSON.stringify({ ...ns, request: { ...ns.request, nativeIn: false } }))).toThrow("CROSSCHAIN_STATE_INVALID");
  });

  it("refuses a chain with no wrapped native token", async () => {
    const plan = await planCrosschain(base({ from: { chainId: 999, token: NATIVE_TOKEN, amount: E18 }, to: { chainId: 42161, token: USDC_ARB } }));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections.map(r => r.code)).toEqual(["CROSSCHAIN_NATIVE_UNSUPPORTED"]);
  });

  it("refuses native to the wrapped token on the same chain", async () => {
    const plan = await planCrosschain(native({ to: { chainId: 8453, token: WETH_BASE } }));
    expect(plan.candidates).toEqual([]);
    expect(plan.rejections.map(r => r.code)).toEqual(["CROSSCHAIN_SAME_TOKEN"]);
  });
});

describe("a failing split search", () => {
  const big = () => base({ from: { chainId: 8453, token: WETH_BASE, amount: 400n * E18 }, to: { chainId: 8453, token: BASE.usdc }, gasPrices: { 8453: 1_000_000_000n } });
  it("is found for a trade that moves both pools", async () => {
    const plan = await planCrosschain(big());
    expect(plan.candidates[0].sourceRoute!.kind).toBe("xsplit");
  });
  it("never discards the single routes: a throw while costing the split falls back to them", async () => {
    let reads = 0;
    // The first read of the gas price is the split costing; the table throws once there, then answers.
    const gasPrices = new Proxy({} as Record<number, bigint>, { get: () => { if (reads++ === 0) throw new Error("gas table broke"); return 1_000_000_000n; } });
    const plan = await planCrosschain({ ...big(), gasPrices });
    expect(plan.rejections.map(r => r.code)).not.toContain("CROSSCHAIN_NO_ROUTE");
    expect(plan.candidates.length).toBeGreaterThan(0);
    expect(plan.candidates.every(c => c.sourceRoute!.kind !== "xsplit")).toBe(true);
  });
});
