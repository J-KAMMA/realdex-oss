import { Interface, id, keccak256 } from "ethers";
import { describe, expect, it } from "vitest";
import {
  ACROSS_CHAINS, ACROSS_REFUSED_CHAIN_IDS, ACROSS_SELECTORS, acrossRelayDataFromRecord, acrossRelayHash, acrossTokenAddress, buildAcrossDepositPlan, checkAcrossQuoteTiming, liveAcrossQuoteReader,
  parseAcrossDeposit, parseAcrossQuote, readAcrossFill, verifyAcrossChain, type AcrossChain, type AcrossQuote, type AcrossQuoteRequest, type AcrossStateRecord,
} from "./across";
import { CCTP_V2_CHAINS, type CctpFees } from "./cctp-v2";
import { advanceCrosschainState, newCrosschainState, parseCrosschainState, planCrosschain, type CrosschainCandidate, type CrosschainPlan, type PlanCrosschainInput } from "./crosschain";
import { runCrosschain, type CrosschainWallet, type RunnerReaders, type RunnerStatusCode, type WalletCall } from "./crosschain-runner";
import type { V2MarketSpec } from "./uniswap-v2-market";
import { V2_EXECUTION_CHAIN_IDS, v2AmountOut } from "./v2-route";

const BASE = ACROSS_CHAINS[8453], ARB = ACROSS_CHAINS[42161], INK = ACROSS_CHAINS[57073];
const CB = CCTP_V2_CHAINS[8453], CA = CCTP_V2_CHAINS[42161];
const lc = (s: string) => s.toLowerCase();
const WETH_BASE = lc(BASE.tokens.WETH!), WETH_ARB = lc(ARB.tokens.WETH!), USDC_BASE = lc(BASE.tokens.USDC!), USDC_ARB = lc(ARB.tokens.USDC!), WETH_INK = lc(INK.tokens.WETH!);
const ACCOUNT = "0x" + "ab".repeat(20), RECIPIENT = "0x" + "cd".repeat(20);
const NOW = 1_800_000_000, E18 = 10n ** 18n, E6 = 10n ** 6n;
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");
const TRANSFER = id("Transfer(address,address,uint256)");
const EVENT = new Interface(["event FundsDeposited(bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 indexed destinationChainId, uint256 indexed depositId, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityDeadline, bytes32 indexed depositor, bytes32 recipient, bytes32 exclusiveRelayer, bytes message)"]);
const DEPOSIT = new Interface(["function deposit(bytes32 depositor, bytes32 recipient, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message)"]);
const word = (a: string) => "0x" + "0".repeat(24) + lc(a).slice(2);

// ---- Mock world: two pools per chain and Across's SpokePools ----

type Pool = { market: V2MarketSpec; rBase: bigint; rQuote: bigint };
let counter = 1;
function pool(chainId: number, rpcs: readonly string[], idn: string, weth: string, usdc: string, rW: bigint, rU: bigint): Pool {
  const n = counter++;
  return { market: { id: idn, label: idn, kind: "uniswap-v2", chainId, blockSeconds: 2, rpcs: [...rpcs], factory: "0x" + "f1".repeat(20), router: "0x" + "e1".repeat(20), feeBps: 30, pair: "0x" + (0xbb00 + n).toString(16).padStart(40, "0"), base: { symbol: "WETH", address: weth, decimals: 18 }, quote: { symbol: "USDC", address: usdc, decimals: 6 } }, rBase: rW, rQuote: rU };
}
const POOLS = [pool(8453, BASE.rpcs, "base-a", WETH_BASE, USDC_BASE, 1000n * E18, 3_000_000n * E6), pool(42161, ARB.rpcs, "arb-a", WETH_ARB, USDC_ARB, 2000n * E18, 6_100_000n * E6)];
const markets = POOLS.map(p => p.market);
const CHAINS: AcrossChain[] = [BASE, ARB, INK];

type Sim = {
  now: Record<number, number>; allowance: bigint; fillPolls: number; fillAfter: number; expectedHash: string | null; fillStatusOverride: bigint | null;
  receipts: Map<string, { status: boolean; blockHash: string; logs: { address: string; topics: string[]; data: string }[] }>; sends: { chainId: number; call: WalletCall }[]; n: number; depositId: bigint; wrongNative: boolean; quoteCalls: bigint[];
};
const newSim = (): Sim => ({ now: {}, allowance: 0n, fillPolls: 0, fillAfter: 0, expectedHash: null, fillStatusOverride: null, receipts: new Map(), sends: [], n: 0, depositId: 777n, wrongNative: false, quoteCalls: [] });

function readersFor(sim: Sim): RunnerReaders {
  const chainOf = (rpcs: readonly string[]) => CHAINS.find(c => c.rpcs[0] === rpcs[0])!;
  return {
    chainId: async rpcs => chainOf(rpcs).chainId, head: async () => 1000,
    call: async (rpcs, to, data) => {
      const t = lc(to), c = chainOf(rpcs), cctp = CCTP_V2_CHAINS[c.chainId];
      if (t === lc(c.spokePool)) {
        if (data === ACROSS_SELECTORS.chainId) return "0x" + pad(BigInt(c.chainId));
        if (data === ACROSS_SELECTORS.wrappedNativeToken) return "0x" + pad(sim.wrongNative ? "0x" + "11".repeat(20) : c.wrappedNative);
        if (data === ACROSS_SELECTORS.getCurrentTime) return "0x" + pad(BigInt(sim.now[c.chainId] ?? NOW));
        if (data === ACROSS_SELECTORS.depositQuoteTimeBuffer) return "0x" + pad(3600n);
        if (data === ACROSS_SELECTORS.fillDeadlineBuffer) return "0x" + pad(21600n);
        if (data.startsWith(ACROSS_SELECTORS.fillStatuses)) {
          if (sim.fillStatusOverride !== null) return "0x" + pad(sim.fillStatusOverride);
          sim.fillPolls++;
          return "0x" + pad(sim.expectedHash && data.slice(10) === sim.expectedHash.slice(2) && sim.fillPolls > sim.fillAfter ? 2n : 0n);
        }
      }
      if (data === ACROSS_SELECTORS.decimals) { if (t === lc(c.tokens.WETH!)) return "0x" + pad(18n); if (t === lc(c.tokens.USDC!)) return "0x" + pad(6n); }
      if (data.startsWith("0xdd62ed3e")) return "0x" + pad(sim.allowance);
      if (cctp) {
        if (t === lc(cctp.tokenMessenger) && data === "0x2c121921") return "0x" + pad(cctp.messageTransmitter);
        if (t === lc(cctp.messageTransmitter) && data === "0x8d3638f4") return "0x" + pad(BigInt(cctp.domain));
      }
      for (const p of POOLS) {
        const m = p.market, [lo, hi] = BigInt(m.base.address) < BigInt(m.quote.address) ? [m.base.address, m.quote.address] : [m.quote.address, m.base.address];
        if (t === lc(m.router!) && data === "0xc45a0155") return "0x" + pad(m.factory);
        if (t === lc(m.factory) && data.startsWith("0xe6a43905") && m.chainId === c.chainId) return "0x" + pad(m.pair);
        if (t === lc(m.pair)) {
          if (data === "0x0dfe1681") return "0x" + pad(lo);
          if (data === "0xd21220a7") return "0x" + pad(hi);
          if (data === "0x0902f1ac") return "0x" + (lo === m.base.address ? pad(p.rBase) + pad(p.rQuote) : pad(p.rQuote) + pad(p.rBase)) + pad(0n);
        }
      }
      throw new Error("unexpected read " + to + " " + data.slice(0, 10));
    },
    receipt: async (_rpcs, hash) => sim.receipts.get(hash) ?? null,
  };
}

/** A quote shaped like Across's answer, with a fee in basis points of the amount (a fifth of it is LP fee). */
function mkQuote(req: AcrossQuoteRequest, feeBps = 20n, over: Partial<AcrossQuote> = {}): AcrossQuote {
  const total = (req.amount * feeBps) / 10_000n;
  return {
    readAt: NOW, originChainId: req.from.chainId, destinationChainId: req.to.chainId, inputToken: acrossTokenAddress(req.from, req.asset), outputToken: acrossTokenAddress(req.to, req.asset),
    inputAmount: req.amount, outputAmount: req.amount - total, totalRelayFee: total, lpFee: total / 5n, relayerFee: total - total / 5n,
    quoteTimestamp: NOW - 30, fillDeadline: NOW + 7200, estimatedFillTimeSec: 4, minDeposit: 1000n, maxDeposit: 10n ** 30n, maxDepositInstant: 10n ** 29n, ...over,
  };
}
const fees: CctpFees = { sourceDomain: CB.domain, destinationDomain: CA.domain, readAt: NOW, milliBps: { fast: 1300n, standard: 0n } };
const baseInput = (sim: Sim, over: Partial<PlanCrosschainInput> = {}): PlanCrosschainInput => ({
  from: { chainId: 8453, token: WETH_BASE, amount: E18 }, to: { chainId: 42161, token: WETH_ARB }, recipient: RECIPIENT, account: ACCOUNT, v2Markets: markets, v3Venues: [], readers: readersFor(sim), fees,
  readGasPrice: async () => { throw new Error("no gas"); }, nowSeconds: NOW, across: { quote: async r => mkQuote(r) }, ...over,
});

// ---- The table ----

describe("Across chain table", () => {
  it("lists only verified chains with well-formed, distinct addresses and at least two hosts", () => {
    expect(Object.keys(ACROSS_CHAINS).map(Number).sort((a, b) => a - b)).toEqual([1, 10, 130, 137, 480, 8453, 42161, 57073, 59144]);
    for (const c of Object.values(ACROSS_CHAINS)) {
      expect(c.spokePool).toMatch(/^0x[0-9a-fA-F]{40}$/);
      expect(c.rpcs.length).toBeGreaterThanOrEqual(2);
      expect(c.tokens.WETH && c.tokens.USDC).toBeTruthy();
      expect(new Set([c.tokens.WETH!, c.tokens.USDC!].map(lc)).size).toBe(2);
      expect(Object.isFrozen(c)).toBe(true);
    }
  });
  it("pins the SpokePool addresses of the chains the fork test exercises", () => {
    expect(BASE.spokePool).toBe("0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64");
    expect(ARB.spokePool).toBe("0xe35e9842fceaCA96570B734083f4a58e8F7C5f2A");
    expect(ACROSS_CHAINS[1].spokePool).toBe("0x5c7BCd6E7De5423a257D81B442095A1a6ced35C5");
  });
  it("never includes chain 250, and every chain it does include can host swaps or is a plain endpoint", () => {
    expect(ACROSS_REFUSED_CHAIN_IDS).toContain(250);
    expect(ACROSS_CHAINS[250]).toBeUndefined();
    expect(V2_EXECUTION_CHAIN_IDS).not.toContain(250);
  });
  it("refuses a look-alike chain object", async () => {
    const lookalike = { ...BASE, spokePool: "0x" + "99".repeat(20) };
    await expect(verifyAcrossChain(lookalike, readersFor(newSim()))).rejects.toThrow("ACROSS_CHAIN_UNKNOWN");
  });
});

// ---- Quote ----

// A real /api/suggested-fees answer (WETH, Base to Arbitrum, 0.1 WETH), kept as the golden shape.
const GOLDEN = { estimatedFillTimeSec: 1, capitalFeePct: "305000000000000", capitalFeeTotal: "30500000000000", relayGasFeePct: "44907277885120", relayGasFeeTotal: "4490727788512", relayFeePct: "524571602316684", relayFeeTotal: "52457160231668", lpFeePct: "0", timestamp: "1796101019", isAmountTooLow: false, quoteBlock: "26533020", exclusiveRelayer: "0xFD03AbCAdaF3F930fA4E37Eb2f6ea3A44a41b7F0", exclusivityDeadline: 3, spokePoolAddress: "0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64", destinationSpokePoolAddress: "0xe35e9842fceaCA96570B734083f4a58e8F7C5f2A", totalRelayFee: { pct: "524571602316684", total: "52457160231668" }, relayerCapitalFee: { pct: "305000000000000", total: "30500000000000" }, relayerGasFee: { pct: "44907277885120", total: "4490727788512" }, lpFee: { pct: "174664324431564", total: "17466432443156" }, internalizedSwapFee: { pct: "0", total: "0" }, limits: { minDeposit: "294654959042960", maxDeposit: "621527632235946739839", maxDepositInstant: "99929034741178841364", maxDepositShortDelay: "621527632235946739839", recommendedDepositInstant: "99929034741178841364" }, fillDeadline: "1796108219", outputAmount: "99947542839768332", inputToken: { address: "0x4200000000000000000000000000000000000006", symbol: "WETH", decimals: 18, chainId: 8453 }, outputToken: { address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", symbol: "WETH", decimals: 18, chainId: 42161 }, id: "x" };
const REQ: AcrossQuoteRequest = { from: BASE, to: ARB, asset: "WETH", amount: 10n ** 17n };
const tweak = (f: (b: any) => void) => { const b = structuredClone(GOLDEN) as any; f(b); return b; };

describe("parseAcrossQuote", () => {
  it("accepts a real answer and derives the firm output and the bridge provider's fee", () => {
    const q = parseAcrossQuote(GOLDEN, REQ, NOW);
    expect(q.outputAmount).toBe(99947542839768332n);
    expect(q.outputAmount).toBe(REQ.amount - q.totalRelayFee);
    expect(q.totalRelayFee).toBe(52457160231668n);
    expect(q.lpFee + q.relayerFee).toBe(q.totalRelayFee);
    expect(q.quoteTimestamp).toBe(1796101019);
    expect(q.fillDeadline).toBe(1796108219);
  });
  it.each<[string, (b: any) => void, string]>([
    ["a different origin pool", b => { b.spokePoolAddress = "0x" + "12".repeat(20); }, "ACROSS_FEE_INVALID"],
    ["a different destination pool", b => { b.destinationSpokePoolAddress = "0x" + "12".repeat(20); }, "ACROSS_FEE_INVALID"],
    ["an output that is not amount minus the fee", b => { b.outputAmount = "99947542839768333"; }, "ACROSS_FEE_INVALID"],
    ["an echo of other tokens", b => { b.outputToken.address = "0xaf88d065e77c8cC2239327C5EDb3A432268e5831"; }, "ACROSS_FEE_INVALID"],
    ["an echo of another chain", b => { b.inputToken.chainId = 10; }, "ACROSS_FEE_INVALID"],
    ["an amount flagged too low", b => { b.isAmountTooLow = true; }, "ACROSS_AMOUNT_TOO_LOW"],
    ["a fee above ten percent", b => { b.totalRelayFee.total = "20000000000000000"; b.outputAmount = "80000000000000000"; }, "ACROSS_FEE_INVALID"],
    ["an LP fee above the total", b => { b.lpFee.total = "99999999999999999"; }, "ACROSS_FEE_INVALID"],
    ["an amount below the minimum", b => { b.limits.minDeposit = "100000000000000001"; }, "ACROSS_AMOUNT_OUT_OF_RANGE"],
    ["an amount above the maximum", b => { b.limits.maxDeposit = "99999999999999999"; }, "ACROSS_AMOUNT_OUT_OF_RANGE"],
    ["a non-decimal number", b => { b.totalRelayFee.total = "0x10"; }, "ACROSS_FEE_INVALID"],
    ["a deadline before the quote", b => { b.fillDeadline = "1796101000"; }, "ACROSS_FEE_INVALID"],
    ["a missing limits block", b => { delete b.limits; }, "ACROSS_FEE_INVALID"],
  ])("rejects %s", (_name, f, code) => { expect(() => parseAcrossQuote(tweak(f), REQ, NOW)).toThrow(code); });
  it("rejects a body that is not an object", () => { expect(() => parseAcrossQuote([], REQ, NOW)).toThrow("ACROSS_FEE_INVALID"); });
});

describe("liveAcrossQuoteReader", () => {
  it("asks only for the route and amount: no referrer, integrator, recipient or message", async () => {
    let url = "";
    const f = (async (u: string) => { url = u; return new Response(JSON.stringify(GOLDEN), { status: 200 }); }) as unknown as typeof fetch;
    const q = await liveAcrossQuoteReader(f)(REQ);
    const params = new URL(url).searchParams;
    expect([...params.keys()].sort()).toEqual(["amount", "destinationChainId", "inputToken", "originChainId", "outputToken"]);
    expect(url.startsWith("https://app.across.to/api/suggested-fees?")).toBe(true);
    expect(params.get("amount")).toBe("100000000000000000");
    expect(q.outputAmount).toBe(99947542839768332n);
  });
  it("fails closed when the API is down, slow, or answers garbage", async () => {
    await expect(liveAcrossQuoteReader((async () => new Response("no", { status: 503 })) as unknown as typeof fetch)(REQ)).rejects.toThrow("ACROSS_FEE_UNAVAILABLE");
    await expect(liveAcrossQuoteReader((async () => { throw new Error("offline"); }) as unknown as typeof fetch)(REQ)).rejects.toThrow("ACROSS_FEE_UNAVAILABLE");
    await expect(liveAcrossQuoteReader((async () => new Response("not json", { status: 200 })) as unknown as typeof fetch)(REQ)).rejects.toThrow("ACROSS_FEE_INVALID");
  });
});

// ---- Chain identity and the deposit ----

describe("verifyAcrossChain", () => {
  it("proves the pool, the wrapped native token and the token decimals at one block", async () => {
    const p = await verifyAcrossChain(BASE, readersFor(newSim()));
    expect(p).toEqual({ chainId: 8453, block: 1000, now: NOW, quoteTimeBuffer: 3600, fillDeadlineBuffer: 21600 });
  });
  it("fails closed when the pool reports another wrapped native token, or a host fails", async () => {
    const sim = newSim(); sim.wrongNative = true;
    await expect(verifyAcrossChain(BASE, readersFor(sim))).rejects.toThrow("ACROSS_IDENTITY_MISMATCH");
    const r = readersFor(newSim());
    await expect(verifyAcrossChain(BASE, { ...r, call: async () => { throw new Error("V01_PRICE_RPC_DIVERGENCE"); } })).rejects.toThrow("ACROSS_IDENTITY_MISMATCH");
  });
});

describe("checkAcrossQuoteTiming", () => {
  const proof = { chainId: 8453, block: 1, now: NOW, quoteTimeBuffer: 3600, fillDeadlineBuffer: 21600 };
  it("accepts a quote inside the pool's window and a deadline inside its fill window", () => { expect(() => checkAcrossQuoteTiming(mkQuote(REQ), proof)).not.toThrow(); });
  it("rejects a stale or future quote clock, a deadline too far out, and a deadline too close", () => {
    expect(() => checkAcrossQuoteTiming(mkQuote(REQ, 20n, { quoteTimestamp: NOW - 3400 }), proof)).toThrow("ACROSS_QUOTE_STALE");
    expect(() => checkAcrossQuoteTiming(mkQuote(REQ, 20n, { quoteTimestamp: NOW + 3400 }), proof)).toThrow("ACROSS_QUOTE_STALE");
    expect(() => checkAcrossQuoteTiming(mkQuote(REQ, 20n, { fillDeadline: NOW + 21601 }), proof)).toThrow("ACROSS_DEADLINE_INVALID");
    expect(() => checkAcrossQuoteTiming(mkQuote(REQ, 20n, { fillDeadline: NOW + 599 }), proof)).toThrow("ACROSS_DEADLINE_INVALID");
  });
  it("is bounded by a smaller pool limit", () => { expect(() => checkAcrossQuoteTiming(mkQuote(REQ), { ...proof, fillDeadlineBuffer: 3000 })).toThrow("ACROSS_DEADLINE_INVALID"); });
});

const depositInput = (sim: Sim, quote: AcrossQuote) => ({ from: BASE, to: ARB, asset: "WETH" as const, amount: E18, account: ACCOUNT, recipient: RECIPIENT, quote, readers: readersFor(sim) });

describe("buildAcrossDepositPlan", () => {
  it("encodes the deposit, decodes it back and matches every field; the approval is exactly the amount", async () => {
    const quote = mkQuote({ from: BASE, to: ARB, asset: "WETH", amount: E18 });
    const plan = await buildAcrossDepositPlan(depositInput(newSim(), quote));
    const d = DEPOSIT.decodeFunctionData("deposit", plan.deposit.data);
    expect(plan.deposit.to).toBe(BASE.spokePool);
    expect(plan.deposit.value).toBe(0n);
    expect([d[0], d[1], d[2], d[3]].map(lc)).toEqual([word(ACCOUNT), word(RECIPIENT), word(WETH_BASE), word(WETH_ARB)]);
    expect(d[4]).toBe(E18);
    expect(d[5]).toBe(quote.outputAmount);
    expect(d[6]).toBe(42161n);
    expect(lc(d[7])).toBe("0x" + "0".repeat(64)); // no exclusive relayer
    expect([d[8], d[9], d[10]]).toEqual([BigInt(NOW - 30), BigInt(NOW + 7200), 0n]);
    expect(d[11]).toBe("0x");
    expect(plan.approval.to).toBe(WETH_BASE);
    expect(plan.approval.spender).toBe(lc(BASE.spokePool));
    expect(plan.approval.amount).toBe(E18);
    expect(new Interface(["function approve(address,uint256)"]).decodeFunctionData("approve", plan.approval.data)[1]).toBe(E18);
    expect(plan.outputAmount + plan.totalRelayFee).toBe(E18); // the only deduction is the provider's own fee
    expect(plan.minReceived).toBe(plan.outputAmount);
  });
  it("refuses a quote for another amount, token or route, a stale quote, and an unverifiable chain", async () => {
    const q = mkQuote({ from: BASE, to: ARB, asset: "WETH", amount: E18 });
    await expect(buildAcrossDepositPlan(depositInput(newSim(), { ...q, inputAmount: E18 + 1n }))).rejects.toThrow("ACROSS_FEE_INVALID");
    await expect(buildAcrossDepositPlan(depositInput(newSim(), { ...q, outputToken: USDC_ARB }))).rejects.toThrow("ACROSS_FEE_INVALID");
    await expect(buildAcrossDepositPlan(depositInput(newSim(), { ...q, outputAmount: q.outputAmount + 1n }))).rejects.toThrow("ACROSS_FEE_INVALID");
    await expect(buildAcrossDepositPlan(depositInput(newSim(), { ...q, quoteTimestamp: NOW - 4000 }))).rejects.toThrow("ACROSS_QUOTE_STALE");
    const sim = newSim(); sim.wrongNative = true;
    await expect(buildAcrossDepositPlan(depositInput(sim, q))).rejects.toThrow("ACROSS_IDENTITY_MISMATCH");
    await expect(buildAcrossDepositPlan({ ...depositInput(newSim(), q), recipient: "0x" + "0".repeat(40) })).rejects.toThrow("ACROSS_PLAN_INVALID");
    await expect(buildAcrossDepositPlan({ ...depositInput(newSim(), q), asset: "USDC" })).rejects.toThrow("ACROSS_FEE_INVALID");
  });
});

// ---- The receipt, the relay hash and the fill ----

function depositLog(over: Partial<{ pool: string; inputToken: string; outputToken: string; amount: bigint; out: bigint; dest: bigint; id: bigint; depositor: string; recipient: string; relayer: string; message: string; deadline: number }> = {}) {
  const o = { pool: BASE.spokePool, inputToken: WETH_BASE, outputToken: WETH_ARB, amount: E18, out: E18 - 2_000_000_000_000_000n, dest: 42161n, id: 777n, depositor: ACCOUNT, recipient: RECIPIENT, relayer: "0x" + "0".repeat(40), message: "0x", deadline: NOW + 7200, ...over };
  const log = EVENT.encodeEventLog(EVENT.getEvent("FundsDeposited")!, [word(o.inputToken), word(o.outputToken), o.amount, o.out, o.dest, o.id, NOW - 30, o.deadline, 0, word(o.depositor), word(o.recipient), word(o.relayer), o.message]);
  return { address: o.pool, topics: log.topics, data: log.data };
}
const expectFor = (over: Record<string, unknown> = {}) => ({ from: BASE, to: ARB, asset: "WETH" as const, amount: E18, account: ACCOUNT, recipient: RECIPIENT, minOutput: E18 - 3_000_000_000_000_000n, ...over });

describe("parseAcrossDeposit and the relay hash", () => {
  it("reads the single FundsDeposited event and returns the record, whose relay hash the destination pool is asked about", () => {
    const rec = parseAcrossDeposit([depositLog()], expectFor());
    expect(rec).toMatchObject({ asset: "WETH", depositId: "777", inputAmount: E18.toString(), outputAmount: (E18 - 2_000_000_000_000_000n).toString(), fillDeadline: NOW + 7200, quoteTimestamp: NOW - 30 });
    const data = acrossRelayDataFromRecord(rec as AcrossStateRecord, BASE, ARB, ACCOUNT, RECIPIENT);
    expect(acrossRelayHash(data, 42161)).toBe(rec.relayHash);
    expect(acrossRelayHash({ ...data, depositId: 778n }, 42161)).not.toBe(rec.relayHash);
    expect(acrossRelayHash(data, 10)).not.toBe(rec.relayHash);
    expect(rec.relayHash).toMatch(/^0x[0-9a-f]{64}$/);
  });
  it.each<[string, Record<string, unknown>, string]>([
    ["another amount", { amount: E18 + 1n }, "ACROSS_DEPOSIT_MISMATCH"],
    ["another recipient", { recipient: "0x" + "ee".repeat(20) }, "ACROSS_DEPOSIT_MISMATCH"],
    ["another depositor", { account: "0x" + "ee".repeat(20) }, "ACROSS_DEPOSIT_MISMATCH"],
    ["an output below the floor", { minOutput: E18 }, "ACROSS_DEPOSIT_MISMATCH"],
  ])("rejects a deposit event with %s", (_n, over, code) => { expect(() => parseAcrossDeposit([depositLog()], expectFor(over))).toThrow(code); });
  it.each<[string, Parameters<typeof depositLog>[0]]>([
    ["an exclusive relayer", { relayer: "0x" + "ee".repeat(20) }],
    ["a message", { message: "0x1234" }],
    ["another destination", { dest: 10n }],
    ["another output token", { outputToken: USDC_ARB }],
  ])("rejects an event carrying %s", (_n, over) => { expect(() => parseAcrossDeposit([depositLog(over)], expectFor())).toThrow("ACROSS_DEPOSIT_MISMATCH"); });
  it("rejects a missing, doubled or foreign event", () => {
    expect(() => parseAcrossDeposit([], expectFor())).toThrow("ACROSS_DEPOSIT_UNREADABLE");
    expect(() => parseAcrossDeposit([depositLog(), depositLog()], expectFor())).toThrow("ACROSS_DEPOSIT_UNREADABLE");
    expect(() => parseAcrossDeposit([depositLog({ pool: "0x" + "12".repeat(20) })], expectFor())).toThrow("ACROSS_DEPOSIT_UNREADABLE");
  });
});

describe("readAcrossFill", () => {
  const record = (): AcrossStateRecord => parseAcrossDeposit([depositLog()], expectFor());
  it("reports unfilled, filled and expired from the destination pool at one agreed block", async () => {
    const sim = newSim(), rec = record();
    expect(await readAcrossFill(ARB, rec, readersFor(sim))).toMatchObject({ status: "unfilled", expired: false });
    sim.expectedHash = rec.relayHash; sim.fillAfter = 0;
    expect(await readAcrossFill(ARB, rec, readersFor(sim))).toMatchObject({ status: "filled", expired: false });
    const late = newSim(); late.now[42161] = rec.fillDeadline + 1;
    expect(await readAcrossFill(ARB, rec, readersFor(late))).toMatchObject({ status: "unfilled", expired: true });
    late.expectedHash = rec.relayHash;
    expect((await readAcrossFill(ARB, rec, readersFor(late))).expired).toBe(false); // a fill that made it is never "expired"
  });
  it("fails closed on an answer that is not a fill status", async () => {
    const sim = newSim(); sim.fillStatusOverride = 9n;
    await expect(readAcrossFill(ARB, record(), readersFor(sim))).rejects.toThrow("ACROSS_FILL_UNREADABLE");
  });
});

// ---- Planning and ranking ----

describe("planCrosschain with Across", () => {
  it("does not touch Across unless asked", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { across: undefined }));
    expect(plan.candidates.every(c => c.kind !== "across")).toBe(true);
    expect(plan.rejections).toEqual([]);
  });
  it("offers a direct WETH candidate next to CCTP, ranked by net output only, and the direct path wins on a small fee", async () => {
    const plan = await planCrosschain(baseInput(newSim()));
    expect(plan.rejections).toEqual([]);
    const across = plan.candidates.filter(c => c.kind === "across");
    expect(across.map(c => c.id)).toContain("ac:weth:direct>direct");
    const direct = across.find(c => c.id === "ac:weth:direct>direct")!;
    expect(direct.steps.map(s => s.kind)).toEqual(["across-deposit", "across-fill"]);
    expect(direct.signatures).toEqual({ byChain: { 8453: 2, 42161: 0 }, total: 2 });
    expect(direct.speed).toBeNull();
    expect(direct.stages.across!.deliversNative).toBe(true); // the pool unwraps WETH: the recipient is paid in ETH
    expect(direct.expectedOut).toBe(E18 - (E18 * 20n) / 10_000n);
    expect(direct.fees.across).toEqual({ asset: "WETH", totalRelayFee: (E18 * 20n) / 10_000n, lpFee: (E18 * 20n) / 10_000n / 5n, relayerFee: (E18 * 20n) / 10_000n - (E18 * 20n) / 10_000n / 5n });
    expect(direct.fees.circleExpected).toBe(0n);
    expect(direct.stages.across).toMatchObject({ asset: "WETH", sourceToken: WETH_BASE, destinationToken: WETH_ARB, amount: E18, outputAmount: direct.expectedOut });
    expect(direct.minOut).toBeLessThan(direct.expectedOut);
    expect(plan.candidates[0].id).toBe(direct.id); // 0.2% beats two pool swaps
    for (let i = 1; i < plan.candidates.length; i++) expect(plan.candidates[i - 1].netOut >= plan.candidates[i].netOut).toBe(true);
  });
  it("lets CCTP win when Across's fee is higher, with no preference for either provider", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { across: { quote: async r => mkQuote(r, 900n) } }));
    expect(plan.candidates[0].kind).toBe("bridge");
    const best = Math.max(...plan.candidates.filter(c => c.kind === "across").map(c => Number(c.netOut)));
    expect(Number(plan.candidates[0].netOut)).toBeGreaterThan(best);
  });
  it("builds source and destination swaps around a USDC deposit and compounds slippage on the firm output", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { from: { chainId: 8453, token: WETH_BASE, amount: E18 } }));
    const c = plan.candidates.find(x => x.id.startsWith("ac:usdc:"))!;
    expect(c.steps.map(s => s.kind)).toEqual(["source-swap", "across-deposit", "across-fill", "destination-swap"]);
    const usdcOut = v2AmountOut(E18, 1000n * E18, 3_000_000n * E6, 30);
    expect(c.stages.sourceSwap!.expectedOut).toBe(usdcOut);
    expect(c.stages.across!.amount).toBe(usdcOut);
    expect(c.stages.across!.outputAmount).toBe(usdcOut - (usdcOut * 20n) / 10_000n);
    expect(c.stages.destinationSwap!.amountInExpected).toBe(c.stages.across!.outputAmount); // the relayer delivers exactly this
    expect(c.minOut).toBeLessThan(c.expectedOut);
    expect(c.signatures.total).toBe(6);
  });
  it("never follows a WETH route with a destination swap (the recipient holds ETH, not WETH): a USDC request goes through the USDC route", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { to: { chainId: 42161, token: USDC_ARB } }));
    const across = plan.candidates.filter(c => c.kind === "across");
    expect(across.map(c => c.id.split(":")[1])).toEqual(["usdc"]);
    expect(across[0].steps.map(s => s.kind)).toEqual(["source-swap", "across-deposit", "across-fill"]);
    expect(across[0].stages.across!.deliversNative).toBe(false);
  });
  it("reads each swap quote once per plan, so a host that refuses later reads cannot hide the Across USDC route", async () => {
    const sim = newSim(), inner = readersFor(sim), basePair = lc(POOLS[0].market.pair);
    let reserveReads = 0;
    const readers: RunnerReaders = { ...inner, call: async (rpcs, to, data, block) => { if (lc(to) === basePair && data === "0x0902f1ac" && ++reserveReads > 1) throw new Error("429"); return inner.call(rpcs, to, data, block); } };
    const plan = await planCrosschain(baseInput(sim, { readers, to: { chainId: 42161, token: USDC_ARB } }));
    expect(plan.rejections.filter(r => r.provider === "across")).toEqual([]);
    expect(plan.candidates.some(c => c.kind === "across")).toBe(true);
    expect(plan.candidates.some(c => c.kind === "bridge")).toBe(true);
  });
  it("rejects the Across candidate with ACROSS_FEE_UNAVAILABLE when the quote is down, and still returns CCTP", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { across: { quote: async () => { throw new Error("ACROSS_FEE_UNAVAILABLE"); } } }));
    expect(plan.candidates.length).toBeGreaterThan(0);
    expect(plan.candidates.every(c => c.kind !== "across")).toBe(true);
    expect(plan.rejections.filter(r => r.provider === "across").map(r => r.code)).toEqual(["ACROSS_FEE_UNAVAILABLE", "ACROSS_FEE_UNAVAILABLE"]);
    const all = await planCrosschain(baseInput(newSim(), { across: { quote: async () => { throw new Error("weird") } } }));
    expect(all.rejections.some(r => r.code === "ACROSS_FEE_UNAVAILABLE")).toBe(true);
  });
  it("carries range rejections as their own reason codes", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { across: { quote: async () => { throw new Error("ACROSS_AMOUNT_OUT_OF_RANGE"); } } }));
    expect(plan.rejections.some(r => r.provider === "across" && r.code === "ACROSS_AMOUNT_OUT_OF_RANGE")).toBe(true);
  });
  it("reaches an Across-only chain with a plain token transfer and no swap venue", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { to: { chainId: 57073, token: WETH_INK } }));
    expect(plan.candidates.map(c => c.id)).toEqual(["ac:weth:direct>direct"]);
    expect(plan.rejections.map(r => r.code)).toContain("CROSSCHAIN_BRIDGE_UNSUPPORTED"); // CCTP has no Ink: that is CCTP's rejection, not a failure of the plan
    // The USDC variant would need a destination swap on Ink, and there is no pool: Across's own rejection, with its provider tag.
    expect(plan.rejections.filter(r => r.provider === "across").map(r => [r.code, r.asset])).toEqual([["CROSSCHAIN_NO_DESTINATION_ROUTE", "USDC"]]);
  });
  it("never swaps on a chain outside V2_EXECUTION_CHAIN_IDS and refuses 250 and unlisted chains", async () => {
    const plan = await planCrosschain(baseInput(newSim(), { to: { chainId: 57073, token: "0x" + "77".repeat(20) } }));
    expect(plan.candidates).toEqual([]);
    const none = await planCrosschain(baseInput(newSim(), { to: { chainId: 250, token: WETH_ARB } }));
    expect(none.candidates).toEqual([]);
    expect(none.rejections.map(r => r.code)).toContain("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  });
  it("treats an unverifiable chain as an identity failure of Across alone", async () => {
    const sim = newSim(); sim.wrongNative = true;
    const plan = await planCrosschain(baseInput(sim));
    expect(plan.rejections.some(r => r.provider === "across" && r.code === "CROSSCHAIN_IDENTITY_FAILED")).toBe(true);
  });
});

// ---- State ----

describe("state with an Across deposit", () => {
  it("round-trips through JSON, requires the record once the deposit is confirmed, and reads an old state as having none", async () => {
    const plan = await planCrosschain(baseInput(newSim()));
    const chosen = plan.candidates.find(c => c.id === "ac:weth:direct>direct")!;
    let state = newCrosschainState(plan, chosen, NOW);
    expect(state.across).toBeNull();
    const rec = parseAcrossDeposit([depositLog()], expectFor());
    const hash = "0x" + "12".repeat(32);
    expect(() => advanceCrosschainState(state, 0, { status: "confirmed", txHash: hash, amountIn: E18, amountOut: 1n })).toThrow("CROSSCHAIN_STATE_INVALID"); // no record
    state = advanceCrosschainState(state, 0, { status: "confirmed", txHash: hash, amountIn: E18, amountOut: BigInt(rec.outputAmount), across: rec });
    expect(parseCrosschainState(JSON.stringify(state))).toEqual(state);
    const { across: _drop, ...legacy } = newCrosschainState(plan, chosen, NOW);
    expect(parseCrosschainState(legacy).across).toBeNull();
    expect(() => parseCrosschainState({ ...state, across: undefined, steps: state.steps })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(() => parseCrosschainState({ ...state, across: { ...state.across!, relayHash: "0x12" } })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(() => parseCrosschainState({ ...state, across: null })).toThrow("CROSSCHAIN_STATE_INVALID");
    expect(() => advanceCrosschainState(newCrosschainState(plan, chosen, NOW), 1, { across: rec })).toThrow("CROSSCHAIN_STATE_INVALID");
    // The fill step is waited on: it takes no transaction hash.
    const filled = advanceCrosschainState(state, 1, { status: "confirmed", amountIn: E18, amountOut: BigInt(rec.outputAmount) });
    expect(filled.steps[1]).toMatchObject({ kind: "across-fill", status: "confirmed", txHash: null });
  });
});

// ---- The runner ----

function wallet(sim: Sim, over: { chain?: number } = {}): CrosschainWallet & { chain: number } {
  const w = {
    chain: over.chain ?? 8453, account: async () => ACCOUNT, chainId: async () => w.chain,
    switchChain: async (idn: number) => { w.chain = idn; },
    send: async (chainId: number, call: WalletCall) => {
      expect(chainId).toBe(w.chain);
      sim.sends.push({ chainId, call });
      const hash = "0x" + (++sim.n + 0x2000).toString(16).padStart(64, "0");
      const t = lc(call.to);
      const logs: { address: string; topics: string[]; data: string }[] = [];
      if (t === lc(BASE.spokePool)) {
        const d = DEPOSIT.decodeFunctionData("deposit", call.data);
        const amount = d[4] as bigint, out = d[5] as bigint;
        logs.push(depositLog({ amount, out, id: sim.depositId, inputToken: WETH_BASE, outputToken: WETH_ARB, depositor: ACCOUNT, recipient: lc(String(d[1]).replace(/^0x0{24}/, "0x")), deadline: Number(d[9]) }));
        const rec = parseAcrossDeposit(logs, { from: BASE, to: ARB, asset: "WETH", amount, account: ACCOUNT, recipient: lc(String(d[1]).replace(/^0x0{24}/, "0x")), minOutput: 1n });
        sim.expectedHash = rec.relayHash;
      } else if (POOLS.some(p => lc(p.market.router!) === t)) logs.push({ address: chainId === 8453 ? USDC_BASE : WETH_ARB, topics: [TRANSFER, "0x" + pad("0x" + "11".repeat(20)), "0x" + pad(chainId === 8453 ? ACCOUNT : RECIPIENT)], data: "0x" + pad(chainId === 8453 ? 111n * E6 : 5n * E18) });
      sim.receipts.set(hash, { status: true, blockHash: "0x" + "bb".repeat(32), logs });
      return hash;
    },
  };
  return w as CrosschainWallet & { chain: number };
}
async function setup(sim: Sim, id = "ac:weth:direct>direct"): Promise<{ plan: CrosschainPlan; candidate: CrosschainCandidate }> {
  const plan = await planCrosschain(baseInput(sim));
  return { plan, candidate: plan.candidates.find(c => c.id === id)! };
}
function run(sim: Sim, p: { plan: CrosschainPlan; candidate: CrosschainCandidate }, w: CrosschainWallet, extra: Partial<Parameters<typeof runCrosschain>[0]> = {}) {
  const states: ReturnType<typeof newCrosschainState>[] = [], codes: RunnerStatusCode[] = [];
  const promise = runCrosschain({
    ...p, wallet: w, readers: readersFor(sim), v2Markets: markets, v3Venues: [], nowSeconds: NOW, sleep: async () => {}, receiptPollMs: 10, receiptTimeoutMs: 100,
    across: { quote: async r => { sim.quoteCalls.push(r.amount); return mkQuote(r); }, pollMs: 1, timeoutMs: 20 },
    onState: s => { states.push(structuredClone(s)); }, onStatus: c => { codes.push(c); }, ...extra,
  });
  return { promise, states, codes };
}

describe("runCrosschain with an Across candidate", () => {
  it("approves exactly, deposits, persists the record before waiting, and finishes when the destination pool reports the fill", async () => {
    const sim = newSim(), p = await setup(sim); sim.fillAfter = 2;
    const w = wallet(sim), r = run(sim, p, w);
    const final = await r.promise;
    expect(final.steps.map(s => s.status)).toEqual(["confirmed", "confirmed"]);
    expect(sim.sends.map(s => lc(s.call.to))).toEqual([WETH_BASE, lc(BASE.spokePool)]); // approve, deposit; nothing on the destination chain
    expect(sim.quoteCalls).toEqual([E18]);                                             // a fresh quote for the real amount
    const approve = new Interface(["function approve(address,uint256)"]).decodeFunctionData("approve", sim.sends[0].call.data);
    expect(approve[1]).toBe(E18);
    expect(final.across).toMatchObject({ asset: "WETH", depositId: "777", inputAmount: E18.toString() });
    expect(final.steps[0].amountOut).toBe(p.candidate.stages.across!.outputAmount.toString());
    expect(final.steps[1].amountOut).toBe(final.steps[0].amountOut);
    // The record is on disk (state saved) before the fill wait begins.
    const firstWait = r.codes.indexOf("fill");
    expect(firstWait).toBeGreaterThan(-1);
    const savedBeforeFill = r.states.findIndex(s => s.across !== null && s.steps[1].status === "pending");
    expect(savedBeforeFill).toBeGreaterThan(-1);
    expect(sim.fillPolls).toBeGreaterThan(2);
    expect(r.codes.at(-1)).toBe("done");
    for (const s of r.states) expect(parseCrosschainState(JSON.stringify(s))).toEqual(s);
  });
  it("resumes a submitted deposit by its receipt without sending it again", async () => {
    const sim = newSim(), p = await setup(sim); sim.fillAfter = 0;
    const w = wallet(sim);
    // First run: the process dies right after the deposit transaction is sent and recorded.
    const seen: ReturnType<typeof newCrosschainState>[] = [];
    const first = run(sim, p, w, { onState: s => { seen.push(structuredClone(s)); if (s.steps[0].status === "submitted") throw new Error("PAGE_CLOSED"); } });
    await expect(first.promise).rejects.toThrow("PAGE_CLOSED");
    const submitted = seen.at(-1)!;
    expect(submitted.steps[0]).toMatchObject({ status: "submitted" });
    expect(submitted.across).toBeNull();
    const sendsBefore = sim.sends.length;
    const second = run(sim, p, wallet(sim), { state: parseCrosschainState(JSON.stringify(submitted)) });
    const final = await second.promise;
    expect(sim.sends.length).toBe(sendsBefore); // no second deposit
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    expect(final.across!.depositId).toBe("777");
  });
  it("resumes inside the fill wait from the saved record alone", async () => {
    const sim = newSim(), p = await setup(sim); sim.fillAfter = 1000;
    const first = run(sim, p, wallet(sim), { across: { quote: async r => mkQuote(r), pollMs: 1, timeoutMs: 5 } });
    await expect(first.promise).rejects.toThrow("CROSSCHAIN_ACROSS_FILL_TIMEOUT");
    const saved = first.states.at(-1)!;
    expect(saved.steps.map(s => s.status)).toEqual(["confirmed", "pending"]);
    const sends = sim.sends.length;
    sim.fillAfter = 0;
    const final = await run(sim, p, wallet(sim), { state: parseCrosschainState(JSON.stringify(saved)) }).promise;
    expect(sim.sends.length).toBe(sends);
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
  });
  it("reports expiry with the refund details and never resends", async () => {
    const sim = newSim(), p = await setup(sim); sim.fillAfter = 1000; sim.now[42161] = NOW + 8000;
    const r = run(sim, p, wallet(sim));
    const error = await r.promise.then(() => null, e => e as Error & { refund?: Record<string, unknown> });
    expect(error?.message).toBe("CROSSCHAIN_ACROSS_EXPIRED");
    expect(error?.refund).toMatchObject({ chainId: 8453, asset: "WETH", amount: E18.toString(), depositId: "777", fillDeadline: NOW + 7200 });
    expect(typeof error?.refund?.depositTxHash).toBe("string");
    expect(sim.sends).toHaveLength(2);
    // Resuming reports the same thing and still sends nothing.
    const again = run(sim, p, wallet(sim), { state: r.states.at(-1) });
    await expect(again.promise).rejects.toThrow("CROSSCHAIN_ACROSS_EXPIRED");
    expect(sim.sends).toHaveLength(2);
  });
  it("stops before the wallet when the fresh quote falls below the floor the user was shown", async () => {
    const sim = newSim(), p = await setup(sim);
    const r = run(sim, p, wallet(sim), { across: { quote: async q => mkQuote(q, 900n), pollMs: 1, timeoutMs: 5 } });
    await expect(r.promise).rejects.toThrow("CROSSCHAIN_ACROSS_BELOW_MIN");
    expect(sim.sends).toEqual([]);
  });
  it("stops when the quote is unavailable at execution time", async () => {
    const sim = newSim(), p = await setup(sim);
    const r = run(sim, p, wallet(sim), { across: { quote: async () => { throw new Error("ACROSS_FEE_UNAVAILABLE"); } } });
    await expect(r.promise).rejects.toThrow("ACROSS_FEE_UNAVAILABLE");
    expect(sim.sends).toEqual([]);
  });
  it("refuses a saved record whose relay hash was edited", async () => {
    const sim = newSim(), p = await setup(sim); sim.fillAfter = 1000;
    const first = run(sim, p, wallet(sim), { across: { quote: async r => mkQuote(r), pollMs: 1, timeoutMs: 5 } });
    await expect(first.promise).rejects.toThrow("CROSSCHAIN_ACROSS_FILL_TIMEOUT");
    const saved = structuredClone(first.states.at(-1)!);
    saved.across!.relayHash = keccak256("0x1234");
    await expect(run(sim, p, wallet(sim), { state: saved }).promise).rejects.toThrow("CROSSCHAIN_STATE_INVALID");
  });
});
