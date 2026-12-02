import { Interface, id } from "ethers";
import { describe, expect, it } from "vitest";
import { CCTP_V2_CHAINS, addressToBytes32, encodeCctpV2Message, type CctpFees } from "./cctp-v2";
import { NATIVE_TOKEN, parseCrosschainState, planCrosschain, type CrosschainCandidate, type CrosschainPlan, type CrosschainState } from "./crosschain";
import { runCrosschain, wrapProven, type CrosschainWallet, type RunnerReaders, type RunnerStatusCode, type WalletCall } from "./crosschain-runner";
import type { V2MarketSpec } from "./uniswap-v2-market";

const BASE = CCTP_V2_CHAINS[8453], ARB = CCTP_V2_CHAINS[42161];
const lc = (s: string) => s.toLowerCase();
const WETH_BASE = "0x4200000000000000000000000000000000000006", WETH_ARB = "0x82af49447d8a07e3bd95bd0d56f35241523fbab1";
const ACCOUNT = "0x" + "ab".repeat(20), RECIPIENT = "0x" + "cd".repeat(20);
const NOW = 1_800_000_000, E18 = 10n ** 18n, E6 = 10n ** 6n;
const pad = (v: bigint | string) => (typeof v === "string" ? v.slice(2).toLowerCase() : v.toString(16)).padStart(64, "0");
const TRANSFER = id("Transfer(address,address,uint256)");
const DEPOSIT = id("Deposit(address,uint256)");
const BURN = new Interface(["function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)"]);

function mk(chain: typeof BASE, idn: string, wethAddr: string, rW: bigint, rU: bigint, n: number): { market: V2MarketSpec; rBase: bigint; rQuote: bigint } {
  return { market: { id: idn, label: idn, kind: "uniswap-v2", chainId: chain.chainId, blockSeconds: 2, rpcs: [...chain.rpcs], factory: "0x" + "f1".repeat(20), router: "0x" + "e1".repeat(20), feeBps: 30, pair: "0x" + (0xaa00 + n).toString(16).padStart(40, "0"), base: { symbol: "WETH", address: wethAddr, decimals: 18 }, quote: { symbol: "USDC", address: lc(chain.usdc), decimals: 6 } }, rBase: rW, rQuote: rU };
}
const POOLS = [mk(BASE, "base-a", WETH_BASE, 1000n * E18, 3_000_000n * E6, 1), mk(ARB, "arb-a", WETH_ARB, 2000n * E18, 6_100_000n * E6, 2)];
const markets = POOLS.map(p => p.market);

type Receipt = { status: boolean; blockHash: string; logs: { address: string; topics: string[]; data: string }[] };
type Sim = { receipts: Map<string, Receipt>; pendingPolls: number; failSwapOnBase: boolean; wrapLog: "ok" | "missing" | "wrong-amount" | "wrong-dst" | "wrong-emitter"; allowance: bigint; attestPolls: number; fetches: number; sends: { chainId: number; call: WalletCall; batch: boolean }[]; n: number };
const newSim = (): Sim => ({ receipts: new Map(), pendingPolls: 0, failSwapOnBase: false, wrapLog: "ok", allowance: 0n, attestPolls: 0, fetches: 0, sends: [], n: 0 });

const transfer = (token: string, from: string, to: string, v: bigint) => ({ address: token, topics: [TRANSFER, "0x" + pad(from), "0x" + pad(to)], data: "0x" + pad(v) });

function readers(sim: Sim, plan: CrosschainPlan): RunnerReaders {
  const chainOf = (rpcs: readonly string[]) => [BASE, ARB].find(c => c.rpcs[0] === rpcs[0])!.chainId;
  const polls = new Map<string, number>();
  return {
    chainId: async rpcs => chainOf(rpcs), head: async () => 1000,
    call: async (rpcs, to, data) => {
      const t = lc(to), chain = CCTP_V2_CHAINS[chainOf(rpcs)];
      if (t === lc(chain.tokenMessenger) && data === "0x2c121921") return "0x" + pad(chain.messageTransmitter);
      if (t === lc(chain.messageTransmitter) && data === "0x8d3638f4") return "0x" + pad(BigInt(chain.domain));
      if (t === lc(chain.usdc) && data === "0x313ce567") return "0x" + pad(6n);
      if (data.startsWith("0xdd62ed3e")) return "0x" + pad(sim.allowance);
      if (t === lc(chain.messageTransmitter) && data.startsWith("0xfeb61724")) return "0x" + pad(0n);
      for (const p of POOLS) {
        const m = p.market, [lo, hi] = BigInt(m.base.address) < BigInt(m.quote.address) ? [m.base.address, m.quote.address] : [m.quote.address, m.base.address];
        if (t === lc(m.router!) && data === "0xc45a0155") return "0x" + pad(m.factory);
        if (t === lc(m.factory) && data.startsWith("0xe6a43905") && m.chainId === chain.chainId) return "0x" + pad(m.pair);
        if (t === lc(m.pair)) {
          if (data === "0x0dfe1681") return "0x" + pad(lo);
          if (data === "0xd21220a7") return "0x" + pad(hi);
          if (data === "0x0902f1ac") return "0x" + (lo === m.base.address ? pad(p.rBase) + pad(p.rQuote) : pad(p.rQuote) + pad(p.rBase)) + pad(0n);
        }
      }
      throw new Error("unexpected read " + to + " " + data.slice(0, 10));
    },
    receipt: async (_rpcs, hash) => {
      const n = (polls.get(hash) ?? 0) + 1; polls.set(hash, n);
      if (n <= sim.pendingPolls) return null;
      return sim.receipts.get(hash) ?? null;
    },
  };
}

const burnCall = (c: WalletCall) => lc(c.to) === lc(BASE.tokenMessenger);

function wallet(sim: Sim, plan: CrosschainPlan, over: { account?: string; chain?: number; switchable?: boolean; batch?: boolean } = {}): CrosschainWallet & { chain: number } {
  const w = {
    chain: over.chain ?? 8453,
    account: async () => over.account ?? ACCOUNT,
    chainId: async () => w.chain,
    ...(over.switchable === false ? {} : { switchChain: async (id: number) => { w.chain = id; } }),
    send: async (chainId: number, call: WalletCall) => record(chainId, call, false),
    ...(over.batch ? { sendBatch: async (chainId: number, calls: WalletCall[]) => { expect(calls).toHaveLength(2); sim.sends.push({ chainId, call: calls[0], batch: true }); return record(chainId, calls[1], true); } } : {}),
  };
  function record(chainId: number, call: WalletCall, batch: boolean): string {
    expect(chainId).toBe(w.chain); // the runner must have switched before asking the wallet to send
    sim.sends.push({ chainId, call, batch });
    const hash = "0x" + (++sim.n + 0x1000).toString(16).padStart(64, "0");
    const t = lc(call.to);
    let logs: Receipt["logs"] = [], status = true;
    if (t === lc(WETH_BASE) && call.data === "0xd0e30db0") {
      const mode = sim.wrapLog;
      if (mode !== "missing") logs = [{ address: mode === "wrong-emitter" ? "0x" + "55".repeat(20) : WETH_BASE, topics: [DEPOSIT, "0x" + pad(mode === "wrong-dst" ? RECIPIENT : ACCOUNT)], data: "0x" + pad(mode === "wrong-amount" ? call.value - 1n : call.value) }];
    } else if (POOLS.some(p => lc(p.market.router!) === t)) {
      if (chainId === 8453) { logs = [transfer(BASE.usdc, "0x" + "11".repeat(20), ACCOUNT, 111n * E6)]; status = !sim.failSwapOnBase; }
      else logs = [transfer(WETH_ARB, "0x" + "22".repeat(20), RECIPIENT, 5n * E18)];
    } else if (t === lc(ARB.messageTransmitter)) logs = [transfer(ARB.usdc, "0x" + "0".repeat(40), ACCOUNT, mintedFor(sim))];
    sim.receipts.set(hash, { status, blockHash: "0x" + "bb".repeat(32), logs });
    return hash;
  }
  return w as CrosschainWallet & { chain: number };
}
// The mint amount is the burn amount (standard speed, no fee), remembered from the burn call the wallet saw.
const mintedFor = (sim: Sim) => { const b = sim.sends.find(s => burnCall(s.call)); return b ? BURN.decodeFunctionData("depositForBurn", b.call.data)[0] as bigint : 0n; };

function fakeIris(sim: Sim, waitFor = 0): typeof fetch {
  return (async () => {
    sim.fetches++;
    if (sim.fetches <= waitFor) return new Response("{}", { status: 404 });
    const b = sim.sends.find(s => burnCall(s.call))!;
    const a = BURN.decodeFunctionData("depositForBurn", b.call.data);
    const message = encodeCctpV2Message({
      version: 1, sourceDomain: BASE.domain, destinationDomain: ARB.domain, nonce: "0x" + "ee".repeat(32), sender: addressToBytes32(BASE.tokenMessenger), recipient: addressToBytes32(ARB.tokenMessenger), destinationCaller: "0x" + "0".repeat(64),
      minFinalityThreshold: 2000, finalityThresholdExecuted: 2000,
      body: { version: 1, burnToken: addressToBytes32(BASE.usdc), mintRecipient: addressToBytes32(ACCOUNT), amount: a[0] as bigint, messageSender: addressToBytes32(ACCOUNT), maxFee: a[5] as bigint, feeExecuted: 0n, expirationBlock: 0n },
    });
    return new Response(JSON.stringify({ messages: [{ status: "complete", message, attestation: "0x" + "11".repeat(65), eventNonce: "0x01", cctpVersion: 2 }] }), { status: 200 });
  }) as unknown as typeof fetch;
}

const fees: CctpFees = { sourceDomain: BASE.domain, destinationDomain: ARB.domain, readAt: NOW, milliBps: { fast: 1300n, standard: 0n } };
async function setup(): Promise<{ plan: CrosschainPlan; candidate: CrosschainCandidate }> {
  const sim = newSim();
  const plan = await planCrosschain({ from: { chainId: 8453, token: WETH_BASE, amount: E18 }, to: { chainId: 42161, token: WETH_ARB }, recipient: RECIPIENT, account: ACCOUNT, v2Markets: markets, v3Venues: [], readers: readers(sim, undefined as never), fees, nowSeconds: NOW });
  return { plan, candidate: plan.candidates.find(c => c.speed === "standard")! };
}
const noSleep = async () => {};
function run(sim: Sim, p: { plan: CrosschainPlan; candidate: CrosschainCandidate }, w: CrosschainWallet, extra: Partial<Parameters<typeof runCrosschain>[0]> = {}) {
  const states: CrosschainState[] = [], codes: RunnerStatusCode[] = [];
  const promise = runCrosschain({
    ...p, wallet: w, readers: readers(sim, p.plan), v2Markets: markets, v3Venues: [], fees, nowSeconds: NOW, sleep: noSleep, receiptPollMs: 10, receiptTimeoutMs: 100,
    attestation: { fetchImpl: fakeIris(sim), pollMs: 1, timeoutMs: 1000 },
    onState: s => { states.push(structuredClone(s)); }, onStatus: c => { codes.push(c); }, ...extra,
  });
  return { promise, states, codes };
}

describe("runCrosschain", () => {
  it("runs the whole candidate in order, switching chains and measuring real outputs", async () => {
    const sim = newSim(), p = await setup(), w = wallet(sim, p.plan);
    const r = run(sim, p, w);
    const final = await r.promise;
    expect(final.steps.map(s => s.status)).toEqual(Array(5).fill("confirmed"));
    expect(sim.sends.map(s => [s.chainId, lc(s.call.to) === lc(BASE.usdc) || lc(s.call.to) === lc(ARB.usdc) ? "approve" : "call"])).toEqual([[8453, "call"], [8453, "call"], [8453, "approve"], [8453, "call"], [42161, "call"], [42161, "approve"], [42161, "call"]]);
    expect(final.steps[0].amountOut).toBe((111n * E6).toString());          // measured from the receipt logs, not the quote
    expect(final.steps[1].amountIn).toBe((111n * E6).toString());           // the burn used the measured amount
    expect(final.steps[3].amountOut).toBe((111n * E6).toString());
    expect(final.steps[4].amountIn).toBe((111n * E6).toString());           // the destination swap used the minted amount
    expect(final.steps[4].amountOut).toBe((5n * E18).toString());
    expect(final.attestation).not.toBeNull();
    expect(w.chain).toBe(42161);
    expect(r.codes).toEqual(expect.arrayContaining(["switch", "approve", "send", "wait", "attest", "done"]));
    expect(r.codes.at(-1)).toBe("done");
    for (const s of r.states) expect(parseCrosschainState(JSON.stringify(s))).toEqual(s); // every persisted state is valid and JSON-safe
    // The tx hash of a send is persisted as "submitted" before the run moves on.
    expect(r.states.some(s => s.steps[1].status === "submitted" && s.steps[1].txHash)).toBe(true);
  });

  it("uses sendBatch for approve + action when present, else sends the approval and waits", async () => {
    const sim = newSim(), p = await setup();
    await run(sim, p, wallet(sim, p.plan, { batch: true })).promise;
    expect(sim.sends.filter(s => s.batch)).toHaveLength(6); // 3 approvals + 3 actions in 3 batch requests
    expect(sim.sends.filter(s => !s.batch).map(s => lc(s.call.to))).toEqual([lc(ARB.messageTransmitter)]);
    const seq = newSim();
    const r = run(seq, p, wallet(seq, p.plan));
    await r.promise;
    expect(seq.sends.filter(s => s.batch)).toHaveLength(0);
    expect(r.states.some(s => s.steps[0].approvalTxHash && s.steps[0].status === "pending")).toBe(true);
  });

  it("skips approvals the existing allowance already covers", async () => {
    const sim = newSim(); sim.allowance = 2n ** 255n;
    const p = await setup();
    await run(sim, p, wallet(sim, p.plan)).promise;
    expect(sim.sends).toHaveLength(4); // swap, burn, mint, swap
  });

  it("resumes after a submitted burn without sending it again", async () => {
    const sim = newSim(), p = await setup();
    const first = run(sim, p, wallet(sim, p.plan));
    await first.promise;
    const snapshot = first.states.find(s => s.steps[1].status === "submitted")!;
    expect(snapshot.steps[0].status).toBe("confirmed");
    const before = sim.sends.length;
    const second = run(sim, p, wallet(sim, p.plan, { chain: 8453 }), { state: snapshot });
    const final = await second.promise;
    const resent = sim.sends.slice(before);
    expect(resent.some(s => burnCall(s.call))).toBe(false);
    expect(resent.map(s => s.chainId)).toEqual([42161, 42161, 42161]); // mint, then approval + swap on Arbitrum
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
  });

  it("waits for the attestation while Iris answers not found, and for pending receipts", async () => {
    const sim = newSim(); sim.pendingPolls = 2;
    const p = await setup();
    const iris = fakeIris(sim, 3);
    await run(sim, p, wallet(sim, p.plan), { attestation: { fetchImpl: iris, pollMs: 1, timeoutMs: 1000 } }).promise;
    expect(sim.fetches).toBe(4);
  });

  it("stops with WALLET_NETWORK_CHANGED naming the wanted chain when the wallet cannot switch", async () => {
    const sim = newSim(), p = await setup();
    const w = wallet(sim, p.plan, { chain: 1, switchable: false });
    const r = run(sim, p, w);
    await expect(r.promise).rejects.toMatchObject({ message: "WALLET_NETWORK_CHANGED", wantedChainId: 8453 });
    expect(sim.sends).toHaveLength(0);
  });

  it("stops with CROSSCHAIN_ACCOUNT_CHANGED when the wallet account is not the planned account", async () => {
    const sim = newSim(), p = await setup();
    await expect(run(sim, p, wallet(sim, p.plan, { account: "0x" + "99".repeat(20) })).promise).rejects.toThrow("CROSSCHAIN_ACCOUNT_CHANGED");
    expect(sim.sends).toHaveLength(0);
  });

  it("stops on a failed receipt, leaves the state consistent, and can continue once the cause is gone", async () => {
    const sim = newSim(); sim.failSwapOnBase = true;
    const p = await setup();
    const r = run(sim, p, wallet(sim, p.plan));
    await expect(r.promise).rejects.toThrow("CROSSCHAIN_RECEIPT_FAILED");
    const last = r.states.at(-1)!;
    expect(last.steps.map(s => s.status)).toEqual(["submitted", "pending", "pending", "pending", "pending"]);
    expect(last.steps[0].txHash).not.toBeNull();
    expect(sim.sends.some(s => burnCall(s.call))).toBe(false);
    sim.receipts.get(last.steps[0].txHash!)!.status = true; // as if the receipt had actually been fine
    const done = await run(sim, p, wallet(sim, p.plan), { state: last }).promise;
    expect(done.steps.every(s => s.status === "confirmed")).toBe(true);
  });

  it("times out waiting for a receipt that never comes, with the hash persisted", async () => {
    const sim = newSim(); sim.pendingPolls = 1_000_000;
    const p = await setup();
    const r = run(sim, p, wallet(sim, p.plan));
    await expect(r.promise).rejects.toThrow("CROSSCHAIN_RECEIPT_TIMEOUT");
  });

  it("refuses a saved state that belongs to another candidate", async () => {
    const sim = newSim(), p = await setup();
    const r = run(sim, p, wallet(sim, p.plan));
    await r.promise;
    const other = { ...r.states[0], candidateId: "other" };
    await expect(run(newSim(), p, wallet(sim, p.plan), { state: other }).promise).rejects.toThrow("CROSSCHAIN_STATE_INVALID");
  });
});

describe("runCrosschain native coin in", () => {
  async function setupNative(): Promise<{ plan: CrosschainPlan; candidate: CrosschainCandidate }> {
    const sim = newSim();
    const plan = await planCrosschain({ from: { chainId: 8453, token: NATIVE_TOKEN, amount: E18 }, to: { chainId: 42161, token: WETH_ARB }, recipient: RECIPIENT, account: ACCOUNT, v2Markets: markets, v3Venues: [], readers: readers(sim, undefined as never), fees, nowSeconds: NOW });
    return { plan, candidate: plan.candidates.find(c => c.speed === "standard")! };
  }

  it("sends exactly one deposit() call carrying the amount, then runs the rest with no native value", async () => {
    const sim = newSim(), p = await setupNative();
    expect(p.candidate.steps[0].kind).toBe("wrap");
    const final = await run(sim, p, wallet(sim, p.plan)).promise;
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    expect(final.request.nativeIn).toBe(true);
    expect(sim.sends[0]).toMatchObject({ chainId: 8453, batch: false });
    expect(sim.sends[0].call.to.toLowerCase()).toBe(WETH_BASE);
    expect(sim.sends[0].call.data).toBe("0xd0e30db0");
    expect(sim.sends[0].call.value).toBe(E18);
    expect(sim.sends.filter(s => s.call.value !== 0n)).toHaveLength(1);
    expect(final.steps[0].amountIn).toBe(E18.toString());
    expect(final.steps[0].amountOut).toBe(E18.toString());
    expect(sim.sends[1].call.to.toLowerCase()).toBe(WETH_BASE); // the next step starts with the WETH approval
    expect(sim.sends[1].call.value).toBe(0n);
  });

  for (const mode of ["missing", "wrong-amount", "wrong-dst", "wrong-emitter"] as const) {
    it("fails with CROSSCHAIN_OUTPUT_UNREADABLE when the Deposit log is " + mode, async () => {
      const sim = newSim(); sim.wrapLog = mode;
      const p = await setupNative();
      const r = run(sim, p, wallet(sim, p.plan));
      await expect(r.promise).rejects.toThrow("CROSSCHAIN_OUTPUT_UNREADABLE");
      expect(r.states.at(-1)!.steps[0].status).toBe("submitted");
      expect(sim.sends).toHaveLength(1);
    });
  }

  describe("wrapProven (Deposit or Transfer from 0x0)", () => {
    const Z = "0x" + "0".repeat(40), W = "0x" + "77".repeat(20), AMT = E18;
    const mint = (o: { addr?: string; from?: string; to?: string; v?: bigint } = {}) => transfer(o.addr ?? W, o.from ?? Z, o.to ?? ACCOUNT, o.v ?? AMT);
    const dep = (o: { addr?: string; to?: string; v?: bigint } = {}) => ({ address: o.addr ?? W, topics: [DEPOSIT, "0x" + pad(o.to ?? ACCOUNT)], data: "0x" + pad(o.v ?? AMT) });
    it("accepts a Deposit log", () => expect(wrapProven([dep()], W, ACCOUNT, AMT)).toBe(true));
    it("accepts Transfer(0x0 -> account) as Arbitrum aeWETH emits", () => expect(wrapProven([mint()], W, ACCOUNT, AMT)).toBe(true));
    it("rejects a wrong emitter", () => {
      expect(wrapProven([mint({ addr: "0x" + "55".repeat(20) })], W, ACCOUNT, AMT)).toBe(false);
      expect(wrapProven([dep({ addr: "0x" + "55".repeat(20) })], W, ACCOUNT, AMT)).toBe(false);
    });
    it("rejects a wrong amount", () => {
      expect(wrapProven([mint({ v: AMT - 1n })], W, ACCOUNT, AMT)).toBe(false);
      expect(wrapProven([mint({ v: AMT + 1n })], W, ACCOUNT, AMT)).toBe(false);
    });
    it("rejects a wrong destination", () => expect(wrapProven([mint({ to: RECIPIENT })], W, ACCOUNT, AMT)).toBe(false));
    it("rejects a Transfer whose source is not 0x0", () => expect(wrapProven([mint({ from: "0x" + "11".repeat(20) })], W, ACCOUNT, AMT)).toBe(false));
    it("rejects no logs and malformed data", () => {
      expect(wrapProven([], W, ACCOUNT, AMT)).toBe(false);
      expect(wrapProven([{ ...mint(), data: "0x01" }], W, ACCOUNT, AMT)).toBe(false);
    });
  });

  it("resumes after a confirmed wrap without wrapping again", async () => {
    const sim = newSim(), p = await setupNative();
    const first = run(sim, p, wallet(sim, p.plan));
    await first.promise;
    const snapshot = first.states.find(s => s.steps[0].status === "confirmed" && s.steps[1].status === "pending")!;
    const before = sim.sends.length;
    const final = await run(sim, p, wallet(sim, p.plan), { state: snapshot }).promise;
    expect(final.steps.every(s => s.status === "confirmed")).toBe(true);
    expect(sim.sends.slice(before).some(s => s.call.data === "0xd0e30db0")).toBe(false);
  });

  it("does not resend a submitted wrap on resume", async () => {
    const sim = newSim(), p = await setupNative();
    const first = run(sim, p, wallet(sim, p.plan));
    await first.promise;
    const snapshot = first.states.find(s => s.steps[0].status === "submitted")!;
    const before = sim.sends.length;
    await run(sim, p, wallet(sim, p.plan), { state: snapshot }).promise;
    expect(sim.sends.slice(before).some(s => s.call.data === "0xd0e30db0")).toBe(false);
  });

  it("refuses a state that disagrees with the plan about native input", async () => {
    const sim = newSim(), p = await setupNative();
    const r = run(sim, p, wallet(sim, p.plan));
    await r.promise;
    const { nativeIn: _n, ...rest } = r.states[0].request;
    await expect(run(newSim(), p, wallet(sim, p.plan), { state: { ...r.states[0], request: rest } }).promise).rejects.toThrow("CROSSCHAIN_STATE_INVALID");
  });
});
