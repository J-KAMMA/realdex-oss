import { getAddress, id } from "ethers";
import { rpc } from "./price-history";
import { CCTP_V2_CHAINS, verifyCctpMessage, waitForCctpAttestation, type CctpBurnPlan, type CctpFees, type CctpV2Chain } from "./cctp-v2";
import {
  advanceCrosschainState, buildBurnStep, buildDestinationSwapStep, buildMintStep, buildSourceSwapStep, buildSwapStep, mintRecipientFor, newCrosschainState, usdcMintedFromLogs,
  type BuiltStep, type CrosschainCandidate, type CrosschainPlan, type CrosschainState, type StepCall,
} from "./crosschain";
import type { V2MarketSpec } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import type { V3VenueSpec } from "./v3-route";

// Executes a chosen crosschain candidate step by step and resumes from a saved CrosschainState.
// The wallet is injected, so the RealDEX screen and the Hub wallet can both drive it. Before every
// wallet request the current state is handed to `onState`; right after a send the transaction hash
// is persisted (status "submitted"); after an agreed receipt the step is persisted as confirmed.
// A step found "submitted" on resume is never sent again: its receipt is looked up by hash.

export type WalletCall = StepCall;
export type CrosschainWallet = {
  account(): Promise<string>;
  chainId(): Promise<number>;
  /** When absent and the wallet is on another chain, the run stops with WALLET_NETWORK_CHANGED (`wantedChainId` attached). */
  switchChain?(chainId: number): Promise<void>;
  send(chainId: number, call: WalletCall): Promise<string>;
  /** One request for approve + action; used when present. */
  sendBatch?(chainId: number, calls: WalletCall[]): Promise<string>;
};

export type ReceiptLog = { address: string; topics: readonly string[]; data: string };
export type AgreedReceipt = { status: boolean; blockHash: string; logs: ReceiptLog[] };
/** Block-pinned reads plus agreed receipts. `receipt` returns null while pending and must throw if hosts disagree. */
export type RunnerReaders = V2Readers & { receipt: (rpcs: readonly string[], txHash: string) => Promise<AgreedReceipt | null> };

export type RunnerStatusCode = "switch" | "approve" | "send" | "wait" | "attest" | "done";
export type RunnerStatus = (code: RunnerStatusCode, detail: { index: number; kind: string; chainId: number }) => void;

/** eth_getTransactionReceipt from every host; all must agree on status and blockHash, and all must have it, else null (pending). */
export function liveReceiptReader(fetchImpl: typeof fetch = fetch): RunnerReaders["receipt"] {
  return async (rpcs, txHash) => {
    if (rpcs.length < 2 || !/^0x[0-9a-f]{64}$/i.test(txHash)) throw new Error("CROSSCHAIN_RECEIPT_UNAVAILABLE");
    const all = await Promise.all(rpcs.map(async e => rpc(e, "eth_getTransactionReceipt", [txHash], fetchImpl) as Promise<null | { status?: string; blockHash?: string; logs?: ReceiptLog[] }>));
    if (all.some(r => r === null || r === undefined)) return null;
    const rs = all as { status?: string; blockHash?: string; logs?: ReceiptLog[] }[];
    if (rs.some(r => r.status !== rs[0].status || (r.blockHash ?? "").toLowerCase() !== (rs[0].blockHash ?? "").toLowerCase() || typeof r.blockHash !== "string" || !Array.isArray(r.logs))) throw new Error("CROSSCHAIN_RECEIPT_DIVERGENCE");
    return { status: rs[0].status === "0x1", blockHash: rs[0].blockHash!.toLowerCase(), logs: rs[0].logs! };
  };
}

export type RunCrosschainInput = {
  plan: CrosschainPlan;
  candidate: CrosschainCandidate;
  state?: CrosschainState;
  wallet: CrosschainWallet;
  readers: RunnerReaders;
  v2Markets: readonly V2MarketSpec[];
  v3Venues: readonly V3VenueSpec[];
  fees: CctpFees | (() => Promise<CctpFees>);
  /** Seconds, or a function giving the current time (chain time is best for swap deadlines). Default: wall clock. */
  nowSeconds?: number | (() => number | Promise<number>);
  onState: (state: CrosschainState) => void | Promise<void>;
  onStatus?: RunnerStatus;
  sleep?: (ms: number) => Promise<void>;
  receiptPollMs?: number;
  receiptTimeoutMs?: number;
  attestation?: { fetchImpl?: typeof fetch; pollMs?: number; timeoutMs?: number };
};

const TRANSFER_TOPIC = id("Transfer(address,address,uint256)");
const padAddr = (a: string) => "0x" + "0".repeat(24) + a.toLowerCase().slice(2);
const lc = (s: string) => s.toLowerCase();
const fail = (code: string, extra: Record<string, unknown> = {}): never => { throw Object.assign(new Error(code), extra); };

/** Sum of Transfer(any -> holder) amounts of `token` in a receipt: what a swap delivered. */
export function receivedFromLogs(logs: readonly ReceiptLog[], token: string, holder: string): bigint {
  let total = 0n;
  for (const l of logs) {
    if (lc(l.address) !== lc(token) || l.topics.length !== 3 || lc(l.topics[0]) !== TRANSFER_TOPIC || lc(l.topics[2]) !== padAddr(holder)) continue;
    if (!/^0x[0-9a-f]{64}$/i.test(l.data)) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
    total += BigInt(l.data);
  }
  return total;
}

const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export async function runCrosschain(input: RunCrosschainInput): Promise<CrosschainState> {
  const { plan, candidate, wallet, readers, v2Markets, v3Venues } = input;
  const sleep = input.sleep ?? defaultSleep;
  const pollMs = input.receiptPollMs ?? 3_000, timeoutMs = input.receiptTimeoutMs ?? 10 * 60_000;
  const req = plan.request;
  let state = input.state ?? newCrosschainState(plan, candidate, Math.floor(Date.now() / 1000));
  if (state.candidateId !== candidate.id || state.steps.length !== candidate.steps.length || state.steps.some((s, i) => s.kind !== candidate.steps[i].kind || s.chainId !== candidate.steps[i].chainId)
    || state.request.account !== req.account || state.request.recipient !== req.recipient || state.request.amountIn !== req.amountIn.toString() || state.request.tokenIn !== req.tokenIn || state.request.tokenOut !== req.tokenOut) fail("CROSSCHAIN_STATE_INVALID");
  const save = async (next: CrosschainState) => { state = next; await input.onState(state); };
  if (!input.state) await save(state);

  const now = async () => { const n = input.nowSeconds; return typeof n === "function" ? n() : n ?? Math.floor(Date.now() / 1000); };
  const getFees = async () => (typeof input.fees === "function" ? input.fees() : input.fees);
  const src: CctpV2Chain | undefined = CCTP_V2_CHAINS[req.fromChainId], dst: CctpV2Chain | undefined = CCTP_V2_CHAINS[req.toChainId];
  const rpcsFor = (chainId: number): readonly string[] => CCTP_V2_CHAINS[chainId]?.rpcs ?? v2Markets.find(m => m.chainId === chainId)?.rpcs ?? v3Venues.find(v => v.chainId === chainId)?.rpcs ?? [];
  const slippageBps = req.slippageBps;
  let burnPlanInMemory: CctpBurnPlan | null = null;

  const waitReceipt = async (chainId: number, hash: string, index: number, kind: string): Promise<AgreedReceipt> => {
    input.onStatus?.("wait", { index, kind, chainId });
    const attempts = Math.max(1, Math.ceil(timeoutMs / pollMs));
    for (let i = 0; i < attempts; i++) {
      const r = await readers.receipt(rpcsFor(chainId), hash);
      if (r) { if (!r.status) fail("CROSSCHAIN_RECEIPT_FAILED", { txHash: hash }); return r; }
      await sleep(pollMs);
    }
    return fail("CROSSCHAIN_RECEIPT_TIMEOUT", { txHash: hash });
  };
  const checkAccount = async () => { if (lc(await wallet.account()) !== lc(req.account)) fail("CROSSCHAIN_ACCOUNT_CHANGED"); };
  const ensureChain = async (chainId: number, index: number, kind: string) => {
    if (await wallet.chainId() === chainId) return;
    if (!wallet.switchChain) fail("WALLET_NETWORK_CHANGED", { wantedChainId: chainId });
    input.onStatus?.("switch", { index, kind, chainId });
    await wallet.switchChain!(chainId);
    if (await wallet.chainId() !== chainId) fail("WALLET_NETWORK_CHANGED", { wantedChainId: chainId });
  };
  const allowanceCovers = async (chainId: number, token: string, spender: string, amount: bigint): Promise<boolean> => {
    const rpcs = [...rpcsFor(chainId)];
    const head = await readers.head(rpcs);
    const raw = await readers.call(rpcs, token, "0xdd62ed3e" + padAddr(req.account).slice(2) + padAddr(spender).slice(2), head);
    if (!/^0x[0-9a-f]{64}$/i.test(raw)) fail("CROSSCHAIN_ALLOWANCE_UNREADABLE");
    return BigInt(raw) >= amount;
  };
  const firstIndex = (kind: string) => state.steps.findIndex(s => s.kind === kind);

  for (let i = 0; i < state.steps.length; i++) {
    let step = state.steps[i];
    if (step.status === "confirmed") continue;
    await checkAccount();
    const ctx = { index: i, kind: step.kind, chainId: step.chainId };

    if (step.kind === "attestation") {
      if (!state.attestation) {
        input.onStatus?.("attest", ctx);
        const burnIdx = firstIndex("burn"), burn = state.steps[burnIdx];
        if (!src || !burn?.txHash) return fail("CROSSCHAIN_STATE_INVALID");
        const got = await waitForCctpAttestation({ from: src, txHash: burn.txHash, fetchImpl: input.attestation?.fetchImpl, pollMs: input.attestation?.pollMs, timeoutMs: input.attestation?.timeoutMs });
        const burnPlan = burnPlanFor(burn.amountIn, got.message);
        verifyCctpMessage(got.message, burnPlan);
        await save(advanceCrosschainState(state, i, { attestation: { message: got.message, attestation: got.attestation, eventNonce: got.eventNonce } }));
      }
      await save(advanceCrosschainState(state, i, { status: "confirmed", amountOut: BigInt(state.steps[firstIndex("burn")].amountIn ?? "0") }));
      continue;
    }

    let hash: string | null = step.status === "submitted" ? step.txHash : null;
    if (!hash) {
      // An approval sent by an earlier run must settle before the allowance is read again.
      if (step.approvalTxHash) await waitReceipt(step.chainId, step.approvalTxHash, i, step.kind);
      const built = await buildFor(i);
      const calls = built.calls;
      let burnAmount: bigint | undefined;
      if (step.kind === "burn") burnAmount = BigInt(built.plan === undefined ? 0 : (built.plan as CctpBurnPlan).amount);
      if (calls.length === 0) fail("CROSSCHAIN_STATE_INVALID");
      await ensureChain(step.chainId, i, step.kind);
      const needsApproval = built.approval ? !(await allowanceCovers(step.chainId, built.approval.token, built.approval.spender, built.approval.amount)) : false;
      const strip = (c: StepCall): WalletCall => ({ to: c.to, data: c.data, value: c.value });
      await save(state);
      if (needsApproval && wallet.sendBatch) {
        input.onStatus?.("approve", ctx);
        hash = await wallet.sendBatch(step.chainId, [strip(built.approval!), ...calls.map(strip)]);
      } else {
        if (needsApproval) {
          input.onStatus?.("approve", ctx);
          const approvalHash = await wallet.send(step.chainId, strip(built.approval!));
          await save(advanceCrosschainState(state, i, { approvalTxHash: approvalHash }));
          await waitReceipt(step.chainId, approvalHash, i, step.kind);
          await save(state);
        }
        input.onStatus?.("send", ctx);
        hash = await wallet.send(step.chainId, strip(calls[0]));
      }
      await save(advanceCrosschainState(state, i, { status: "submitted", txHash: hash, ...(burnAmount !== undefined ? { amountIn: burnAmount } : {}) }));
      step = state.steps[i];
    }
    const receipt = await waitReceipt(step.chainId, hash, i, step.kind);
    const { amountIn, amountOut } = measure(i, receipt);
    await save(advanceCrosschainState(state, i, { status: "confirmed", amountIn, amountOut }));
  }
  input.onStatus?.("done", { index: state.steps.length, kind: "done", chainId: req.toChainId });
  return state;

  // ---- per-step helpers (closures over `state`) ----

  async function buildFor(i: number): Promise<BuiltStep<unknown>> {
    const step = state.steps[i];
    const nowSeconds = await now();
    const common = { slippageBps, nowSeconds, readers, v2Markets, v3Venues };
    switch (step.kind) {
      case "swap": return buildSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, tokenOut: req.tokenOut, amountIn: req.amountIn, recipient: req.recipient, route: candidate.sourceRoute ?? undefined });
      case "source-swap": return buildSourceSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, amountIn: req.amountIn, account: req.account, route: candidate.sourceRoute ?? undefined });
      case "burn": {
        if (!src || !dst || !state.speed) return fail("CROSSCHAIN_STATE_INVALID");
        const s = firstIndex("source-swap");
        const amount = step.amountIn !== null ? BigInt(step.amountIn) : s >= 0 ? BigInt(state.steps[s].amountOut ?? fail("CROSSCHAIN_STATE_INVALID")) : req.amountIn;
        const built = await buildBurnStep({ from: src, to: dst, amount, account: req.account, mintRecipient: mintRecipientFor(req), speed: state.speed, fees: await getFees(), nowSeconds, readers });
        burnPlanInMemory = built.plan;
        return built;
      }
      case "mint": {
        if (!dst || !state.attestation) return fail("CROSSCHAIN_STATE_INVALID");
        const burn = state.steps[firstIndex("burn")];
        return buildMintStep({ to: dst, burnPlan: burnPlanFor(burn.amountIn, state.attestation.message), attested: state.attestation, readers });
      }
      case "destination-swap": {
        const m = state.steps[firstIndex("mint")];
        return buildDestinationSwapStep({ ...common, chainId: step.chainId, tokenOut: req.tokenOut, mintedAmount: BigInt(m.amountOut ?? fail("CROSSCHAIN_STATE_INVALID")), recipient: req.recipient, route: candidate.destinationRoute ?? undefined });
      }
      default: return fail("CROSSCHAIN_STATE_INVALID");
    }
  }

  /** The burn plan the attested message is checked against. The in-memory plan of this run is exact; after a resume it is rebuilt from the state and the message's own cap (bounded to 1% of the amount). */
  function burnPlanFor(burnAmountIn: string | null, message: string): CctpBurnPlan {
    if (burnPlanInMemory) return burnPlanInMemory;
    if (!src || !dst || !state.speed || burnAmountIn === null) return fail("CROSSCHAIN_STATE_INVALID");
    const amount = BigInt(burnAmountIn);
    const maxFee = BigInt("0x" + message.slice(2 + (148 + 132) * 2, 2 + (148 + 164) * 2));
    if (maxFee * 100n > amount) fail("CROSSCHAIN_STATE_INVALID");
    return {
      network: src.network, sourceChainId: src.chainId, destinationChainId: dst.chainId, sourceDomain: src.domain, destinationDomain: dst.domain,
      speed: state.speed, minFinalityThreshold: state.speed === "fast" ? 1000 : 2000, burner: getAddress(req.account), recipient: getAddress(mintRecipientFor(req)), amount, maxFee,
      feeDisplay: "", minReceived: amount - maxFee,
      // Verification-only: nothing is ever sent from a rebuilt plan.
      approval: { to: src.usdc, spender: src.tokenMessenger, amount, data: "0x", value: 0n }, burn: { to: src.tokenMessenger, data: "0x", value: 0n },
      verifiedAt: { source: 0, destination: 0 }, createdAt: 0,
    };
  }

  function measure(i: number, receipt: AgreedReceipt): { amountIn?: bigint; amountOut: bigint } {
    const step = state.steps[i];
    switch (step.kind) {
      case "swap": { const out = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient); if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE"); return { amountIn: req.amountIn, amountOut: out }; }
      case "source-swap": { const out = receivedFromLogs(receipt.logs, src!.usdc, req.account); if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE"); return { amountIn: req.amountIn, amountOut: out }; }
      case "burn": { const a = BigInt(step.amountIn ?? fail("CROSSCHAIN_STATE_INVALID")); return { amountIn: a, amountOut: a }; }
      case "mint": {
        const out = usdcMintedFromLogs(receipt.logs, dst!.usdc, mintRecipientFor(req));
        if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: BigInt(state.steps[firstIndex("burn")].amountIn ?? "0"), amountOut: out };
      }
      default: { const out = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient); if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE"); return { amountIn: BigInt(state.steps[firstIndex("mint")].amountOut ?? "0"), amountOut: out }; }
    }
  }
}
