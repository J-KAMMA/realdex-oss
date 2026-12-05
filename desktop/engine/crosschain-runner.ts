// Ported from J-KAMMA/realdex-oss src/v01/crosschain-runner.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { getAddress, id } from "ethers";
import { agreedAnswers, rpc } from "./price-history";
import {
  ACROSS_CHAINS, acrossRelayDataFromRecord, acrossRelayHash, parseAcrossDeposit, readAcrossFill, liveAcrossQuoteReader,
  type AcrossDepositPlan, type AcrossQuoteReader, type AcrossStateRecord,
} from "./across";
import { CCTP_V2_CHAINS, verifyCctpMessage, waitForCctpAttestation, type CctpBurnPlan, type CctpFees, type CctpV2Chain } from "./cctp-v2";
import {
  CROSSCHAIN_WRAPPED_NATIVE, acrossRecipientFor, advanceCrosschainState, buildAcrossDepositStep, buildBurnStep, buildDestinationSwapStep, buildMintStep, buildSourceSwapStep, buildSwapStep, mintRecipientFor, newCrosschainState, usdcMintedFromLogs,
  type BuiltStep, type CrosschainCandidate, type CrosschainPlan, type CrosschainState, type StepCall,
} from "./crosschain";
import { hopStillHolds } from "./hop-route";
import type { V2MarketSpec } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import type { V3VenueSpec } from "./v3-route";
import type { LbVenueSpec } from "./lb-route";
import type { BlackholeVenueSpec } from "./blackhole-route";
import type { ClammVenueSpec } from "./clamm-route";
import type { CurveVenueSpec } from "./curve-route";
import type { SolidlyVenueSpec } from "./solidly-route";
import type { WoofiVenueSpec } from "./woofi-route";
import type { DodoVenueSpec } from "./dodo-route";
import type { PsmVenueSpec } from "./psm-route";
import { decodeV4PermitAllowance, v4PermitAllowanceCall } from "./v4-route";
import type { V4VenueSpec } from "./v4-route";
import type { UnifiedXSplitRoute } from "./v3-route";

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
  /**
   * One request for approve + action; used when present. It returns the hash of the transaction that carries the last call (the action).
   * A cross-venue split sends every allowance and every swap in the one request and needs the transaction of each swap: a wallet that
   * runs them all in one transaction (an atomic EIP-5792 batch) returns that one hash; a wallet that sends them as separate transactions
   * returns the hash of each swap, in order (as many as the batch had swaps).
   */
  sendBatch?(chainId: number, calls: WalletCall[]): Promise<string | string[]>;
};

export type ReceiptLog = { address: string; topics: readonly string[]; data: string };
export type AgreedReceipt = { status: boolean; blockHash: string; logs: ReceiptLog[] };
/** Block-pinned reads plus agreed receipts. `receipt` returns null while pending and must throw if hosts disagree. */
export type RunnerReaders = V2Readers & { receipt: (rpcs: readonly string[], txHash: string) => Promise<AgreedReceipt | null> };

export type RunnerStatusCode = "switch" | "approve" | "send" | "wait" | "attest" | "fill" | "done";
export type RunnerStatus = (code: RunnerStatusCode, detail: { index: number; kind: string; chainId: number }) => void;

/** eth_getTransactionReceipt from every host; all must agree on status and blockHash, and all must have it, else null (pending). */
export function liveReceiptReader(fetchImpl: typeof fetch = fetch): RunnerReaders["receipt"] {
  return async (rpcs, txHash) => {
    if (rpcs.length < 2 || !/^0x[0-9a-f]{64}$/i.test(txHash)) throw new Error("CROSSCHAIN_RECEIPT_UNAVAILABLE");
    const all = await agreedAnswers(rpcs, async (e, spareLeft) => rpc(e, "eth_getTransactionReceipt", [txHash], fetchImpl, spareLeft ? 0 : 2) as Promise<null | { status?: string; blockHash?: string; logs?: ReceiptLog[] }>, () => "");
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
  /** Solidly-style venues the plan was searched with (Aerodrome, Velodrome); a route that names one needs it here to be built. */
  solidlyVenues?: readonly SolidlyVenueSpec[];
  /** WOOFi venues the plan was searched with; a route that names one needs it here to be built. */
  woofiVenues?: readonly WoofiVenueSpec[];
  /** DODO V2 venues the plan was searched with; a route that names one needs it here to be built. */
  dodoVenues?: readonly DodoVenueSpec[];
  /** Sky/Maker LitePSM venues the plan was searched with; a route that names one needs it here to be built. */
  psmVenues?: readonly PsmVenueSpec[];
  /** Uniswap V4 venues the plan was searched with; a route that names one needs it here to be built. */
  v4Venues?: readonly V4VenueSpec[];
  /** LFJ Liquidity Book venues the plan was searched with; a route that names one needs it here to be built. */
  lbVenues?: readonly LbVenueSpec[];
  /** Blackhole v2 venues the plan was searched with; a route that names one needs it here to be built. */
  blackholeVenues?: readonly BlackholeVenueSpec[];
  /** Slipstream-style CL venues (fee-v1, Ramses, Algebra) the plan was searched with. */
  clammVenues?: readonly ClammVenueSpec[];
  /** Curve pools the plan was searched with; a route that names one needs it here to be built. */
  curveVenues?: readonly CurveVenueSpec[];
  /** Circle's fee table; needed only by CCTP candidates. */
  fees?: CctpFees | (() => Promise<CctpFees>);
  /** Across candidates: how a fresh quote is read right before the deposit, and how long one run waits for the relayer (the deadline itself is chain time and ends the wait for good). */
  across?: { quote?: AcrossQuoteReader; pollMs?: number; timeoutMs?: number };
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
const DEPOSIT_TOPIC = id("Deposit(address,uint256)");
/** WETH9 deposit(). */
const WRAP_DATA = "0xd0e30db0";
const padAddr = (a: string) => "0x" + "0".repeat(24) + a.toLowerCase().slice(2);
const lc = (s: string) => s.toLowerCase();
const fail = (code: string, extra: Record<string, unknown> = {}): never => { throw Object.assign(new Error(code), extra); };

/**
 * Proof that a deposit() wrapped exactly `amount` for `account`, from the wrapped token itself (the address
 * comes from the constant table only). WETH9 and its forks (Ethereum, Optimism, BNB Chain, Avalanche, Base)
 * emit Deposit(dst, wad); Arbitrum's aeWETH emits Transfer(0x0, dst, wad) instead, checked on a fork.
 */
export function wrapProven(logs: readonly ReceiptLog[], wrappedToken: string, account: string, amount: bigint): boolean {
  return logs.some(l => lc(l.address) === lc(wrappedToken) && /^0x[0-9a-f]{64}$/i.test(l.data) && BigInt(l.data) === amount && (
    (l.topics.length === 2 && lc(l.topics[0]) === DEPOSIT_TOPIC && lc(l.topics[1]) === padAddr(account))
    || (l.topics.length === 3 && lc(l.topics[0]) === TRANSFER_TOPIC && BigInt(l.topics[1]) === 0n && lc(l.topics[2]) === padAddr(account))));
}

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

/** Permit2 is at one address on every chain; V4 plans name no other. */
const PERMIT2_ADDRESS = "0x000000000022D473030F116dDEE9F6B43aC78BA3";
const defaultSleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

export async function runCrosschain(input: RunCrosschainInput): Promise<CrosschainState> {
  const { plan, candidate, wallet, readers, v2Markets, v3Venues } = input;
  const solidlyVenues = input.solidlyVenues ?? [];
  const woofiVenues = input.woofiVenues ?? [];
  const dodoVenues = input.dodoVenues ?? [];
  const psmVenues = input.psmVenues ?? [];
  const v4Venues = input.v4Venues ?? [];
  const lbVenues = input.lbVenues ?? [];
  const blackholeVenues = input.blackholeVenues ?? [];
  const clammVenues = input.clammVenues ?? [];
  const curveVenues = input.curveVenues ?? [];
  const sleep = input.sleep ?? defaultSleep;
  const pollMs = input.receiptPollMs ?? 3_000, timeoutMs = input.receiptTimeoutMs ?? 10 * 60_000;
  const req = plan.request;
  let state = input.state ?? newCrosschainState(plan, candidate, Math.floor(Date.now() / 1000));
  if (state.candidateId !== candidate.id || state.steps.length !== candidate.steps.length || state.steps.some((s, i) => s.kind !== candidate.steps[i].kind || s.chainId !== candidate.steps[i].chainId)
    || state.request.account !== req.account || state.request.recipient !== req.recipient || state.request.amountIn !== req.amountIn.toString() || state.request.tokenIn !== req.tokenIn || state.request.tokenOut !== req.tokenOut
    || (state.request.nativeIn === true) !== (req.nativeIn === true)
    // A wrap step exists exactly when the user starts from the native coin, and only as the first step.
    || (req.nativeIn === true) !== (state.steps[0]?.kind === "wrap") || state.steps.some((s, i) => s.kind === "wrap" && (i !== 0 || s.chainId !== req.fromChainId))) fail("CROSSCHAIN_STATE_INVALID");
  const save = async (next: CrosschainState) => { state = next; await input.onState(state); };
  if (!input.state) await save(state);

  const now = async () => { const n = input.nowSeconds; return typeof n === "function" ? n() : n ?? Math.floor(Date.now() / 1000); };
  const getFees = async (): Promise<CctpFees> => { const f = typeof input.fees === "function" ? await input.fees() : input.fees; return f ?? fail("CROSSCHAIN_FEE_UNAVAILABLE"); };
  const acr = candidate.kind === "across" ? candidate.stages.across ?? null : null;
  const aSrc = ACROSS_CHAINS[req.fromChainId], aDst = ACROSS_CHAINS[req.toChainId];
  const src: CctpV2Chain | undefined = CCTP_V2_CHAINS[req.fromChainId], dst: CctpV2Chain | undefined = CCTP_V2_CHAINS[req.toChainId];
  const rpcsFor = (chainId: number): readonly string[] => CCTP_V2_CHAINS[chainId]?.rpcs ?? ACROSS_CHAINS[chainId]?.rpcs ?? v2Markets.find(m => m.chainId === chainId)?.rpcs ?? v3Venues.find(v => v.chainId === chainId)?.rpcs ?? solidlyVenues.find(v => v.chainId === chainId)?.rpcs ?? woofiVenues.find(v => v.chainId === chainId)?.rpcs ?? dodoVenues.find(v => v.chainId === chainId)?.rpcs ?? v4Venues.find(v => v.chainId === chainId)?.rpcs ?? lbVenues.find(v => v.chainId === chainId)?.rpcs ?? blackholeVenues.find(v => v.chainId === chainId)?.rpcs ?? clammVenues.find(v => v.chainId === chainId)?.rpcs ?? curveVenues.find(v => v.chainId === chainId)?.rpcs ?? [];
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
  /** Permit2's own allowance (V4): amount at least the need, and an expiry no earlier than the new one's. */
  const permitCovers = async (chainId: number, token: string, spender: string, amount: bigint, expiration: number): Promise<boolean> => {
    const rpcs = [...rpcsFor(chainId)];
    const head = await readers.head(rpcs);
    const a = decodeV4PermitAllowance(await readers.call(rpcs, PERMIT2_ADDRESS, v4PermitAllowanceCall(req.account, token, spender), head));
    return a.amount >= amount && a.expiration >= expiration;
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

    if (step.kind === "across-fill") {
      const rec = state.across;
      if (!rec || !aSrc || !aDst) return fail("CROSSCHAIN_STATE_INVALID");
      // The relay hash is recomputed from the request, so an edited record cannot point the wait at another deposit.
      if (acrossRelayHash(acrossRelayDataFromRecord(rec, aSrc, aDst, req.account, acrossRecipientFor(req, rec.asset)), aDst.chainId) !== rec.relayHash) return fail("CROSSCHAIN_STATE_INVALID");
      input.onStatus?.("fill", ctx);
      const wait = input.across?.pollMs ?? 5_000, attempts = Math.max(1, Math.ceil((input.across?.timeoutMs ?? 20 * 60_000) / wait));
      let filled = false;
      for (let n = 0; n < attempts && !filled; n++) {
        const status = await readAcrossFill(aDst, rec, readers);
        if (status.status === "filled") filled = true;
        else if (status.expired) {
          // The pool refuses every fill after the deadline: nothing is sent again. Across returns the deposit to the depositor on the origin chain through its own refund process.
          return fail("CROSSCHAIN_ACROSS_EXPIRED", { refund: { chainId: aSrc.chainId, asset: rec.asset, amount: rec.inputAmount, depositTxHash: state.steps[firstIndex("across-deposit")].txHash, depositId: rec.depositId, fillDeadline: rec.fillDeadline } });
        } else await sleep(wait);
      }
      if (!filled) return fail("CROSSCHAIN_ACROSS_FILL_TIMEOUT", { fillDeadline: rec.fillDeadline });
      await save(advanceCrosschainState(state, i, { status: "confirmed", amountIn: BigInt(rec.inputAmount), amountOut: BigInt(rec.outputAmount) }));
      continue;
    }

    if (step.kind === "swap" && candidate.sourceRoute?.kind === "xsplit") { await runSplit(i, candidate.sourceRoute); continue; }

    let hash: string | null = step.status === "submitted" ? step.txHash : null;
    if (!hash) {
      // An approval sent by an earlier run must settle before the allowance is read again.
      if (step.approvalTxHash) await waitReceipt(step.chainId, step.approvalTxHash, i, step.kind);
      if (step.permitTxHash) await waitReceipt(step.chainId, step.permitTxHash, i, step.kind);
      const built = await buildFor(i);
      const calls = built.calls;
      let burnAmount: bigint | undefined;
      if (step.kind === "burn") burnAmount = BigInt(built.plan === undefined ? 0 : (built.plan as CctpBurnPlan).amount);
      if (step.kind === "across-deposit") burnAmount = (built.plan as AcrossDepositPlan).amount;
      if (calls.length === 0) fail("CROSSCHAIN_STATE_INVALID");
      // A Permit2 allowance (V4 swaps only) is exact, goes to Permit2 itself, and moves no value.
      if (built.permit && (step.kind === "wrap" || built.permit.value !== 0n || lc(built.permit.to) !== lc(PERMIT2_ADDRESS) || built.permit.amount <= 0n)) fail("CROSSCHAIN_STATE_INVALID");
      // Only the wrap call moves native value, and it moves exactly the requested amount.
      if (step.kind === "wrap" ? calls.length !== 1 || built.approval !== undefined || calls[0].value !== req.amountIn : calls.some(c => c.value !== 0n) || (built.approval !== undefined && built.approval.value !== 0n)) fail("CROSSCHAIN_STATE_INVALID");
      await ensureChain(step.chainId, i, step.kind);
      const needsApproval = built.approval ? !(await allowanceCovers(step.chainId, built.approval.token, built.approval.spender, built.approval.amount)) : false;
      // The Permit2 allowance is only ever set to exactly the amount for this swap, until the plan's deadline; an existing one that already covers both is left as it is.
      const needsPermit = built.permit ? !(await permitCovers(step.chainId, built.permit.token, built.permit.spender, built.permit.amount, built.permit.expiration)) : false;
      const strip = (c: StepCall): WalletCall => ({ to: c.to, data: c.data, value: c.value });
      await save(state);
      if ((needsApproval || needsPermit) && wallet.sendBatch) {
        input.onStatus?.("approve", ctx);
        const sent = await wallet.sendBatch(step.chainId, [...(needsApproval ? [strip(built.approval!)] : []), ...(needsPermit ? [strip(built.permit!)] : []), ...calls.map(strip)]);
        hash = typeof sent === "string" ? sent : sent[sent.length - 1];
      } else {
        if (needsApproval) {
          input.onStatus?.("approve", ctx);
          const approvalHash = await wallet.send(step.chainId, strip(built.approval!));
          await save(advanceCrosschainState(state, i, { approvalTxHash: approvalHash }));
          await waitReceipt(step.chainId, approvalHash, i, step.kind);
          await save(state);
        }
        if (needsPermit) {
          input.onStatus?.("approve", ctx);
          const permitHash = await wallet.send(step.chainId, strip(built.permit!));
          await save(advanceCrosschainState(state, i, { permitTxHash: permitHash }));
          await waitReceipt(step.chainId, permitHash, i, step.kind);
          await save(state);
        }
        input.onStatus?.("send", ctx);
        hash = await wallet.send(step.chainId, strip(calls[0]));
      }
      await save(advanceCrosschainState(state, i, { status: "submitted", txHash: hash, ...(burnAmount !== undefined ? { amountIn: burnAmount } : {}) }));
      step = state.steps[i];
    }
    const receipt = await waitReceipt(step.chainId, hash, i, step.kind);
    const { amountIn, amountOut, across } = measure(i, receipt);
    await save(advanceCrosschainState(state, i, { status: "confirmed", amountIn, amountOut, ...(across ? { across } : {}) }));
  }
  input.onStatus?.("done", { index: state.steps.length, kind: "done", chainId: req.toChainId });
  return state;

  // ---- per-step helpers (closures over `state`) ----

  /**
   * A cross-venue split: one swap per leg, each through its own venue's router with its own amountOutMin, after one exact allowance per
   * router. With a batching wallet everything goes in one request. Otherwise the allowances and then the legs are sent one after the other
   * and each leg's hash is saved as soon as it is sent, so a run that stops half way resumes with the legs not yet sent (rebuilt fresh),
   * never sending one twice. A leg that fails after an earlier one succeeded leaves a partial fill: CROSSCHAIN_PARTIAL_FILL says how many
   * legs went through; the legs that did are final, and nothing here moves funds through a contract of ours.
   */
  async function runSplit(i: number, route: UnifiedXSplitRoute): Promise<void> {
    const step = state.steps[i], n = route.planner.legs.length;
    const strip = (c: StepCall): WalletCall => ({ to: c.to, data: c.data, value: c.value });
    let hashes = [...(step.legTxHashes ?? [])];
    // What an earlier run sent settles first: an allowance, and every leg it sent.
    if (step.approvalTxHash) await waitReceipt(step.chainId, step.approvalTxHash, i, step.kind);
    if (step.permitTxHash) await waitReceipt(step.chainId, step.permitTxHash, i, step.kind);
    if (hashes.length > n) fail("CROSSCHAIN_STATE_INVALID");
    for (const h of new Set(hashes)) await waitReceipt(step.chainId, h, i, step.kind);
    if (hashes.length < n) {
      const built = await buildFor(i);
      const calls = built.calls, approvals = built.approvals ?? [], permits = built.permits ?? [];
      if (calls.length !== n - hashes.length || calls.some(c => c.value !== 0n) || approvals.some(a => a.value !== 0n) || permits.some(p => p.value !== 0n || lc(p.to) !== lc(PERMIT2_ADDRESS) || p.amount <= 0n)) fail("CROSSCHAIN_STATE_INVALID");
      await ensureChain(step.chainId, i, step.kind);
      const needApprovals: typeof approvals = [], needPermits: typeof permits = [];
      for (const a of approvals) if (!(await allowanceCovers(step.chainId, a.token, a.spender, a.amount))) needApprovals.push(a);
      for (const p of permits) if (!(await permitCovers(step.chainId, p.token, p.spender, p.amount, p.expiration))) needPermits.push(p);
      await save(state);
      if (hashes.length === 0 && wallet.sendBatch) {
        input.onStatus?.("approve", { index: i, kind: step.kind, chainId: step.chainId });
        const sent = await wallet.sendBatch(step.chainId, [...needApprovals.map(strip), ...needPermits.map(strip), ...calls.map(strip)]);
        const list = typeof sent === "string" ? calls.map(() => sent) : sent;
        if (list.length !== calls.length) fail("CROSSCHAIN_BATCH_RESULT_INVALID");
        hashes = list.map(h => h.toLowerCase());
        await save(advanceCrosschainState(state, i, { status: "submitted", txHash: hashes[hashes.length - 1], legTxHashes: hashes }));
      } else {
        for (const a of needApprovals) {
          input.onStatus?.("approve", { index: i, kind: step.kind, chainId: step.chainId });
          const h = await wallet.send(step.chainId, strip(a));
          await save(advanceCrosschainState(state, i, { approvalTxHash: h }));
          await waitReceipt(step.chainId, h, i, step.kind);
        }
        for (const p of needPermits) {
          input.onStatus?.("approve", { index: i, kind: step.kind, chainId: step.chainId });
          const h = await wallet.send(step.chainId, strip(p));
          await save(advanceCrosschainState(state, i, { permitTxHash: h }));
          await waitReceipt(step.chainId, h, i, step.kind);
        }
        const first = hashes.length;
        for (let k = 0; k < calls.length; k++) {
          const done = hashes.length;
          try {
            input.onStatus?.("send", { index: i, kind: step.kind, chainId: step.chainId });
            const h = (await wallet.send(step.chainId, strip(calls[k]))).toLowerCase();
            hashes = [...hashes, h];
            await save(advanceCrosschainState(state, i, { status: "submitted", txHash: h, legTxHashes: hashes }));
            await waitReceipt(step.chainId, h, i, step.kind);
          } catch (cause) {
            // The first leg failing is an ordinary failure. Once an earlier leg went through, it is a partial fill.
            if (done > 0 || k > 0 || first > 0) throw Object.assign(new Error("CROSSCHAIN_PARTIAL_FILL"), { cause, sentLegs: hashes.length, totalLegs: n, legTxHashes: hashes });
            throw cause;
          }
        }
      }
    }
    // Every leg is sent: read what each delivered from its own receipt (a batched wallet's one transaction holds them all).
    let out = 0n;
    for (const h of new Set(hashes)) { const r = await waitReceipt(step.chainId, h, i, step.kind); out += receivedFromLogs(r.logs, req.tokenOut, req.recipient); }
    if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
    await save(advanceCrosschainState(state, i, { status: "confirmed", amountIn: req.amountIn, amountOut: out }));
  }

  async function buildFor(i: number): Promise<BuiltStep<unknown>> {
    const step = state.steps[i];
    const nowSeconds = await now();
    // `sender` is the account that signs every step; DODO's proxy pays its sender, so it is used only where the output goes to that account.
    const common = { slippageBps, nowSeconds, readers, v2Markets, v3Venues, solidlyVenues, woofiVenues, dodoVenues, psmVenues, v4Venues, lbVenues, blackholeVenues, clammVenues, curveVenues, sender: req.account };
    switch (step.kind) {
      case "wrap": {
        // The wrapped token comes from the constant table only, never from the state or the plan.
        const w = CROSSCHAIN_WRAPPED_NATIVE[step.chainId];
        if (!w || req.nativeIn !== true || step.chainId !== req.fromChainId || lc(w) !== lc(req.tokenIn)) return fail("CROSSCHAIN_STATE_INVALID");
        return { chainId: step.chainId, calls: [{ to: getAddress(w), data: WRAP_DATA, value: req.amountIn }], expectedOut: req.amountIn, minOut: req.amountIn, plan: undefined };
      }
      case "psm-swap": {
        // The PSM hop of a two-hop swap: the user's own account receives the stable token, which the next step carries on.
        const first = candidate.firstRoute;
        if (!first || state.steps[i + 1]?.kind !== "swap" || lc(first.tokenIn) !== lc(req.tokenIn)) return fail("CROSSCHAIN_STATE_INVALID");
        return buildSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, tokenOut: first.tokenOut, amountIn: req.amountIn, recipient: req.account, route: first });
      }
      case "hop-swap": {
        // A hop of a chain through a middle token: the account receives the middle token, which the next hop carries on.
        const k = hopIndex(i);
        if (k < 0) return fail("CROSSCHAIN_STATE_INVALID");
        const route = candidate.hopRoutes![k];
        const amountIn = k === 0 ? req.amountIn : BigInt(state.steps[i - 1].amountOut ?? fail("CROSSCHAIN_STATE_INVALID"));
        return holdsHop(await buildSwapStep({ ...common, chainId: step.chainId, tokenIn: route.tokenIn, tokenOut: route.tokenOut, amountIn, recipient: req.account, route }), route, amountIn);
      }
      case "swap": {
        if (candidate.hopRoutes) {
          // The last hop of a chain: exactly what the hop before it delivered, read from its receipt.
          const k = hopIndex(i), route = candidate.hopRoutes[k];
          if (k < 1 || !route || k !== candidate.hopRoutes.length - 1) return fail("CROSSCHAIN_STATE_INVALID");
          const amountIn = BigInt(state.steps[i - 1].amountOut ?? fail("CROSSCHAIN_STATE_INVALID"));
          return holdsHop(await buildSwapStep({ ...common, chainId: step.chainId, tokenIn: route.tokenIn, tokenOut: req.tokenOut, amountIn, recipient: req.recipient, route }), route, amountIn);
        }
        const p = firstIndex("psm-swap"), first = candidate.firstRoute;
        if (p >= 0) {
          // Second hop: exactly what the PSM hop delivered, read from its receipt.
          if (!first || p !== i - 1) return fail("CROSSCHAIN_STATE_INVALID");
          return buildSwapStep({ ...common, chainId: step.chainId, tokenIn: first.tokenOut, tokenOut: req.tokenOut, amountIn: BigInt(state.steps[p].amountOut ?? fail("CROSSCHAIN_STATE_INVALID")), recipient: req.recipient, route: candidate.sourceRoute ?? undefined });
        }
        // A split built after an earlier run sent some legs builds only the rest.
        return buildSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, tokenOut: req.tokenOut, amountIn: req.amountIn, recipient: req.recipient, route: candidate.sourceRoute ?? undefined, legsFrom: step.legTxHashes?.length ?? 0 });
      }
      case "source-swap": return buildSourceSwapStep({ ...common, chainId: step.chainId, tokenIn: req.tokenIn, amountIn: req.amountIn, account: req.account, route: candidate.sourceRoute ?? undefined, ...(acr ? { bridgeToken: acr.sourceToken } : {}) });
      case "burn": {
        if (!src || !dst || !state.speed) return fail("CROSSCHAIN_STATE_INVALID");
        const s = firstIndex("source-swap");
        const amount = step.amountIn !== null ? BigInt(step.amountIn) : s >= 0 ? BigInt(state.steps[s].amountOut ?? fail("CROSSCHAIN_STATE_INVALID")) : req.amountIn;
        const built = await buildBurnStep({ from: src, to: dst, amount, account: req.account, mintRecipient: mintRecipientFor(req), speed: state.speed, fees: await getFees(), nowSeconds, readers });
        burnPlanInMemory = built.plan;
        return built;
      }
      case "across-deposit": {
        if (!acr || !aSrc || !aDst) return fail("CROSSCHAIN_STATE_INVALID");
        const s = firstIndex("source-swap");
        const amount = step.amountIn !== null ? BigInt(step.amountIn) : s >= 0 ? BigInt(state.steps[s].amountOut ?? fail("CROSSCHAIN_STATE_INVALID")) : req.amountIn;
        // The quote is read now, for the amount that is really being deposited, and must still meet the floor the user was shown.
        const quote = await (input.across?.quote ?? liveAcrossQuoteReader())({ from: aSrc, to: aDst, asset: acr.asset, amount });
        if (quote.outputAmount < acr.minOutput) return fail("CROSSCHAIN_ACROSS_BELOW_MIN");
        return buildAcrossDepositStep({ from: aSrc, to: aDst, asset: acr.asset, amount, account: req.account, recipient: acrossRecipientFor(req, acr.asset), quote, readers });
      }
      case "mint": {
        if (!dst || !state.attestation) return fail("CROSSCHAIN_STATE_INVALID");
        const burn = state.steps[firstIndex("burn")];
        return buildMintStep({ to: dst, burnPlan: burnPlanFor(burn.amountIn, state.attestation.message), attested: state.attestation, readers });
      }
      case "destination-swap": {
        const m = state.steps[bridgedInIndex()];
        return buildDestinationSwapStep({ ...common, chainId: step.chainId, tokenOut: req.tokenOut, mintedAmount: BigInt(m.amountOut ?? fail("CROSSCHAIN_STATE_INVALID")), recipient: req.recipient, route: candidate.destinationRoute ?? undefined, ...(acr ? { bridgeToken: acr.destinationToken } : {}) });
      }
      default: return fail("CROSSCHAIN_STATE_INVALID");
    }
  }

  /** Which hop of a chain step i is: the number of hop steps before it (-1 when the candidate has no chain or the step does not fit it). */
  function hopIndex(i: number): number {
    const hops = candidate.hopRoutes;
    if (!hops) return -1;
    const k = state.steps.slice(0, i).filter(s => s.kind === "hop-swap").length;
    return k < hops.length && state.steps.filter(s => s.kind === "hop-swap").length === hops.length - 1 ? k : -1;
  }
  /** A hop is built only if its fresh quote still reaches what was planned for the amount that really arrived, less the allowed slippage; else the run stops before sending it (the user then holds the middle token). */
  function holdsHop<P extends { expectedOut: bigint }>(built: P, route: { amountIn: bigint; amountOut: bigint }, actualIn: bigint): P {
    if (!hopStillHolds(route.amountIn, route.amountOut, actualIn, built.expectedOut, slippageBps)) fail("CROSSCHAIN_ROUTE_CHANGED");
    return built;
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

  /** The step whose output feeds the destination swap: the CCTP mint, or the Across fill. */
  function bridgedInIndex(): number { const m = firstIndex("mint"); return m >= 0 ? m : firstIndex("across-fill"); }

  function measure(i: number, receipt: AgreedReceipt): { amountIn?: bigint; amountOut: bigint; across?: AcrossStateRecord } {
    const step = state.steps[i];
    switch (step.kind) {
      case "wrap": {
        const wrappedToken = CROSSCHAIN_WRAPPED_NATIVE[step.chainId];
        if (!wrappedToken) return fail("CROSSCHAIN_STATE_INVALID");
        // WETH9 Deposit(address indexed dst, uint256 wad), from the wrapped token itself, for this account and exactly this amount.
        if (!wrapProven(receipt.logs, wrappedToken, req.account, req.amountIn)) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: req.amountIn, amountOut: req.amountIn };
      }
      case "psm-swap": { const first = candidate.firstRoute; if (!first) return fail("CROSSCHAIN_STATE_INVALID"); const out = receivedFromLogs(receipt.logs, first.tokenOut, req.account); if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE"); return { amountIn: req.amountIn, amountOut: out }; }
      case "hop-swap": {
        const k = hopIndex(i);
        if (k < 0) return fail("CROSSCHAIN_STATE_INVALID");
        const route = candidate.hopRoutes![k], out = receivedFromLogs(receipt.logs, route.tokenOut, req.account);
        if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: k === 0 ? req.amountIn : BigInt(state.steps[i - 1].amountOut ?? fail("CROSSCHAIN_STATE_INVALID")), amountOut: out };
      }
      case "swap": {
        if (candidate.hopRoutes) {
          const out = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient);
          if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
          return { amountIn: BigInt(state.steps[i - 1].amountOut ?? fail("CROSSCHAIN_STATE_INVALID")), amountOut: out };
        }
        const p = firstIndex("psm-swap");
        const out = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient);
        if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: p >= 0 ? BigInt(state.steps[p].amountOut ?? fail("CROSSCHAIN_STATE_INVALID")) : req.amountIn, amountOut: out };
      }
      case "source-swap": { const out = receivedFromLogs(receipt.logs, acr ? acr.sourceToken : src!.usdc, req.account); if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE"); return { amountIn: req.amountIn, amountOut: out }; }
      case "burn": { const a = BigInt(step.amountIn ?? fail("CROSSCHAIN_STATE_INVALID")); return { amountIn: a, amountOut: a }; }
      case "across-deposit": {
        if (!acr || !aSrc || !aDst) return fail("CROSSCHAIN_STATE_INVALID");
        const amount = BigInt(step.amountIn ?? fail("CROSSCHAIN_STATE_INVALID"));
        const record = parseAcrossDeposit(receipt.logs, { from: aSrc, to: aDst, asset: acr.asset, amount, account: req.account, recipient: acrossRecipientFor(req, acr.asset), minOutput: acr.minOutput });
        return { amountIn: amount, amountOut: BigInt(record.outputAmount), across: record };
      }
      case "mint": {
        const out = usdcMintedFromLogs(receipt.logs, dst!.usdc, mintRecipientFor(req));
        if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE");
        return { amountIn: BigInt(state.steps[firstIndex("burn")].amountIn ?? "0"), amountOut: out };
      }
      default: { const out = receivedFromLogs(receipt.logs, req.tokenOut, req.recipient); if (out <= 0n) fail("CROSSCHAIN_OUTPUT_UNREADABLE"); return { amountIn: BigInt(state.steps[bridgedInIndex()].amountOut ?? "0"), amountOut: out }; }
    }
  }
}
