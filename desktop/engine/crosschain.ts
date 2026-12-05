// Ported from J-KAMMA/realdex-oss src/v01/crosschain.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, id } from "ethers";
import { agreedAnswers, rpc } from "./price-history";
import {
  CCTP_V2_CHAINS, buildCctpBurnPlan, buildCctpMintPlan, cctpMaxFee, readCctpFees, verifyCctpChain,
  type CctpAttestation, type CctpBurnPlan, type CctpFees, type CctpMintPlan, type CctpSpeed, type CctpV2Chain,
} from "./cctp-v2";
import {
  ACROSS_CHAINS, ACROSS_DELIVERS_NATIVE, acrossTokenAddress, buildAcrossDepositPlan, liveAcrossQuoteReader, verifyAcrossChain,
  type AcrossAsset, type AcrossChain, type AcrossDepositPlan, type AcrossQuote, type AcrossQuoteReader, type AcrossStateRecord,
} from "./across";
import type { V2MarketSpec } from "./uniswap-v2-market";
import { buildPsmSwapPlan, psmCounterparts, psmGuessOut, quotePsmVenues, revalidatePsmSwapPlan, type PsmRouteQuote, type PsmSwapPlan, type PsmVenueSpec } from "./psm-route";
import { buildSolidlySwapPlan, revalidateSolidlySwapPlan, type SolidlySwapPlan, type SolidlyVenueSpec } from "./solidly-route";
import { buildWoofiSwapPlan, revalidateWoofiSwapPlan, type WoofiSwapPlan, type WoofiVenueSpec } from "./woofi-route";
import { buildLbSwapPlan, revalidateLbSwapPlan, type LbSwapPlan, type LbVenueSpec } from "./lb-route";
import { buildCurveSwapPlan, revalidateCurveSwapPlan, type CurveSwapPlan, type CurveVenueSpec } from "./curve-route";
import { buildClammSwapPlan, revalidateClammSwapPlan, type ClammSwapPlan, type ClammVenueSpec } from "./clamm-route";
import { buildBlackholeSwapPlan, revalidateBlackholeSwapPlan, type BlackholeSwapPlan, type BlackholeVenueSpec } from "./blackhole-route";
import { buildDodoSwapPlan, revalidateDodoSwapPlan, type DodoSwapPlan, type DodoVenueSpec } from "./dodo-route";
import { V4_PERMIT2, buildV4SwapPlan, quoteV4Venues, revalidateV4SwapPlan, v4PermitApproveData, type V4SwapPlan, type V4VenueSpec } from "./v4-route";
import { XSPLIT_MAX_LEGS, legPools, searchCrossVenueSplit, xsplitApprovalKeys, xsplitPermitCount } from "./xsplit";
import { hintedRoute, type RouteHint, type RouteHintReader } from "./route-hints";
import { HOP_EARLY_START_MS, HOP_HINT_GRACE_MS, XHOP_MAX_MS, hopBeatsBest, hopMinOut, hopPaths, hopTriggered, hopWorthWaiting, searchHopChains, untilPassed, type HopChain } from "./hop-route";
import { V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, buildV2RoutePlan, revalidateV2RoutePlan, type V2Readers, type V2RoutePlan } from "./v2-route";
import { sharedReads, urgentReaders } from "./shared-reads";
import { bestRoute, buildV3SplitSwapPlan, buildV3SwapPlan, revalidateV3SplitSwapPlan, revalidateV3SwapPlan, unifyPsmQuote, type MoreVenues, type SearchedRoute, type UnifiedRoute, type UnifiedXSplitRoute, type VenueReadFailure, type V3SplitSwapPlan, type V3SwapPlan, type V3VenueSpec, type XSplitLegRoute } from "./v3-route";

// "Optimal swap + bridge": plans and steps for moving value from (chain A, token X) to (chain B,
// token Y) as  [swap X -> USDC on A]  ->  [Circle CCTP V2 burn on A, mint on B]  ->  [swap USDC -> Y
// on B]. Nothing here signs or sends. Planning is read-only (every read agreed across the listed
// hosts); each step builder reuses the existing plan builders, which re-prove the venue at a fresh
// block, and returns calldata the caller must show to the user and have signed locally.
// The user's own account signs every transaction on both chains; no relayer, forwarder or custody.

// ---- Constants ----

/** Default slippage applied to every swap stage, in basis points. */
export const CROSSCHAIN_DEFAULT_SLIPPAGE_BPS = 50;
/**
 * Conservative gas units per transaction, used only to rank candidates (never to set a gas limit).
 * They are deliberately above typical use so a candidate is not flattered. Source: typical mainnet
 * receipts for ERC-20 approve, Uniswap V2/V3 router swaps, CCTP V2 depositForBurn / receiveMessage.
 */
export const CROSSCHAIN_GAS_UNITS = Object.freeze({
  approve: 60_000n,
  v2Swap1: 200_000n, v2Swap2: 320_000n,
  v3Swap1: 220_000n, v3Swap2: 350_000n,
  /** UniversalRouter V4_SWAP through one pool, plus the Permit2.approve that precedes it. */
  v4Swap1: 320_000n,
  /** LBRouter swapExactTokensForTokens through one or two Liquidity Book pools (each walks its bins; a wide move costs more). */
  lbSwap1: 230_000n, lbSwap2: 380_000n,
  /** Blackhole RouterV2 through one v2 pool: a router, a helper and one pool, with its fee accounting. */
  blackholeSwap1: 260_000n,
  /** A router of a concentrated-liquidity fork (SushiSwap V3, Ramses and Algebra families) through one or two pools. */
  clammSwap1: 230_000n, clammSwap2: 360_000n,
  /** Curve exchange on one pool (meta and lending pools through exchange_underlying cost more, so the larger figure is used). */
  curveSwap1: 300_000n,
  /** LitePSM sellGem/buyGem: two token transfers and a fee branch; Sky's USDS wrapper adds a join and an exit, so the larger figure is used. */
  psmSwap: 230_000n,
  cctpBurn: 250_000n,
  cctpMint: 200_000n,
  /** Across SpokePool.deposit: a token transfer in, a counter and one event. */
  acrossDeposit: 200_000n,
  /** WETH9 deposit(): a balance write and one event. */
  wrap: 45_000n,
});
/** Estimated wall-clock time, not a guarantee: fast attestations usually land within a minute, standard ones wait for finality (15 to 20 minutes). */
export const CROSSCHAIN_TIME_ESTIMATE_SECONDS = Object.freeze({ fast: 60, standard: 1200, perSwap: 15 });
/** Gas hosts whose eth_gasPrice differ by more than this factor are treated as disagreeing: the gas is then reported as not priced. */
export const CROSSCHAIN_GAS_DIVERGENCE_FACTOR = 2n;
/** Reference size of the wrapped-native quote that converts gas into a token (scaled linearly). */
const GAS_QUOTE_REFERENCE_WEI = 10n ** 15n;
const MAX_SAME_CHAIN_CANDIDATES = 3;

/** Wrapped native token per chain, to convert gas into tokens. Overridable with `wrappedNative`. */
export const CROSSCHAIN_WRAPPED_NATIVE: Readonly<Record<number, string>> = Object.freeze({
  1: "0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2",
  10: "0x4200000000000000000000000000000000000006",
  56: "0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c",
  137: "0x0d500b1d8e8ef31e21c99d1db9a6444d3adf1270",
  8453: "0x4200000000000000000000000000000000000006",
  42161: "0x82af49447d8a07e3bd95bd0d56f35241523fbab1",
  43114: "0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7",
  84532: "0x4200000000000000000000000000000000000006",
  // 2026-12-03: symbol, decimals and WETH9 deposit/withdraw checked on two public RPCs per chain.
  100: "0xe91d153e0b41518a2ce8dd3d7944fa863463a97d",
  130: "0x4200000000000000000000000000000000000006",
  143: "0x3bd359c1119da7da1d913d1c4d2b7c461115433a",
  480: "0x4200000000000000000000000000000000000006",
  57073: "0x4200000000000000000000000000000000000006",
  59144: "0xe5d7c2a44ffddf6b295a15c148167daaaf5cf34f",
  7777777: "0x4200000000000000000000000000000000000006",
});

/** The conventional placeholder for a chain's native coin (ETH, AVAX, POL) in a token field. */
export const NATIVE_TOKEN = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";

const ERC20 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);
const TRANSFER_TOPIC = id("Transfer(address,address,uint256)");
const ZERO_TOPIC = "0x" + "0".repeat(64);
const ZERO = "0x0000000000000000000000000000000000000000";

const norm = (value: string): string => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("CROSSCHAIN_INPUT_INVALID"); } };
const bad = (): never => { throw new Error("CROSSCHAIN_INPUT_INVALID"); };

// ---- Types ----

export type CrosschainReasonCode =
  | "CROSSCHAIN_SAME_TOKEN" | "CROSSCHAIN_NATIVE_UNSUPPORTED" | "CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED" | "CROSSCHAIN_BRIDGE_UNSUPPORTED" | "CROSSCHAIN_NETWORK_MIX"
  | "CROSSCHAIN_IDENTITY_FAILED" | "CROSSCHAIN_FEE_UNAVAILABLE" | "CROSSCHAIN_SPEED_UNAVAILABLE" | "CROSSCHAIN_AMOUNT_TOO_SMALL"
  | "CROSSCHAIN_NO_SOURCE_ROUTE" | "CROSSCHAIN_NO_DESTINATION_ROUTE" | "CROSSCHAIN_NO_ROUTE" | "CROSSCHAIN_ROUTE_CHANGED" | "CROSSCHAIN_VENUE_READ_FAILED"
  | "ACROSS_FEE_UNAVAILABLE" | "ACROSS_AMOUNT_OUT_OF_RANGE" | "ACROSS_AMOUNT_TOO_LOW";
/** The venue or market ids a route reads (a split: those of every leg). */
const routeVenueIds = (route: UnifiedRoute): string[] => route.kind === "v2" ? [...route.planner.marketIds] : route.kind === "xsplit" ? route.planner.legs.flatMap(l => routeVenueIds(l.route)) : [route.planner.venueId];
const PLAN_HEAD_KEEP_MS = 8_000;
export type CrosschainRejection = { code: CrosschainReasonCode; speed?: CctpSpeed; /** Set on rejections that belong to the Across bridge (and the token it would carry). */ provider?: "across"; asset?: AcrossAsset; detail?: string };

export type CrosschainStepKind = "wrap" | "swap" | "psm-swap" | "hop-swap" | "source-swap" | "burn" | "attestation" | "mint" | "destination-swap" | "across-deposit" | "across-fill";
export type CrosschainStepSummary = { kind: CrosschainStepKind; chainId: number; /** ERC-20 approvals this step may need (counted even if an allowance already exists). */ approvals: number; /** Transactions the user signs for this step, approvals included. */ signatures: number };

export type StagePair = { expectedOut: bigint; minOut: bigint };
export type CrosschainGas = {
  /** True only when every chain's gas was converted into tokenOut. */
  priced: boolean;
  /** Gas units assumed per chain, and the cost in the chain's native token (wei) when a price was read. */
  units: Record<number, bigint>;
  wei: Record<number, bigint | null>;
  /** Total gas converted into tokenOut base units; null when not priced. */
  inTokenOut: bigint | null;
};
export type CrosschainCandidate = {
  id: string;
  /** "bridge" is Circle CCTP; "across" is Across Protocol. */
  kind: "swap" | "bridge" | "across";
  speed: CctpSpeed | null;
  sourceRoute: UnifiedRoute | null;
  destinationRoute: UnifiedRoute | null;
  /** Same-chain candidates only: a Sky/Maker PSM hop that runs first (USDC to DAI or USDS, or back), then `sourceRoute` carries its output on to tokenOut. */
  firstRoute?: UnifiedRoute | null;
  /**
   * Same-chain candidates only: a chain of hops through one or two middle tokens, each hop on the venue that is best for it (hop-route.ts), carried out as one
   * transaction per hop (steps hop-swap, then swap). `sourceRoute` is the last hop. Each hop has its own approval and amountOutMin, and the next hop is quoted
   * again on what the previous one really paid.
   */
  hopRoutes?: UnifiedRoute[];
  steps: CrosschainStepSummary[];
  signatures: { byChain: Record<number, number>; total: number };
  /** An estimate, not a promise. */
  estimatedSeconds: number;
  stages: {
    sourceSwap: (StagePair & { amountIn: bigint }) | null;
    burn: { amount: bigint; minAmount: bigint; expectedFee: bigint; maxFee: bigint; expectedMinted: bigint; minMinted: bigint } | null;
    destinationSwap: (StagePair & { amountInExpected: bigint; amountInMin: bigint }) | null;
    /** Present only on Across candidates. `amount` is the deposit (the source swap's expected output), `outputAmount` what the relayer must deliver, `minOutput` the floor a fresh quote must still meet at execution. */
    across?: { asset: AcrossAsset; /** The recipient is paid in the chain's native token (WETH routes), not the token. */ deliversNative: boolean; sourceToken: string; destinationToken: string; amount: bigint; minAmount: bigint; outputAmount: bigint; minOutput: bigint; quoteTimestamp: number; fillDeadline: number };
  };
  /** What the recipient should get in tokenOut units, and the least they get if every stage slips fully (swap minimums compound on the MINIMUM minted amount). */
  expectedOut: bigint;
  minOut: bigint;
  fees: {
    sourcePoolFeeBps: number | null; destinationPoolFeeBps: number | null;
    /** Circle's published fee at the expected amount, and the cap carried by the burn. USDC base units; zero for no bridge. */
    circleExpected: bigint; circleMax: bigint;
    /** Across candidates only: the bridge provider's whole fee (relayer + LP) in the bridged token at the expected amount. RealDEX adds nothing. */
    across?: { asset: AcrossAsset; totalRelayFee: bigint; lpFee: bigint; relayerFee: bigint };
    gas: CrosschainGas;
  };
  /** expectedOut minus gas when priced, else expectedOut alone ("gas not priced"). */
  netOut: bigint;
  gasNotPriced: boolean;
  /**
   * True when the swap is several separate transactions, so a later one can fail after an earlier one succeeded (a cross-venue split
   * sent without an atomic batch, or a chain of hops, where a stop half-way leaves the user holding the middle token). Each leg still holds its own amountOutMin and nothing moves through a contract of ours. The screen
   * shows this before the user signs.
   */
  partialFillPossible?: boolean;
};

/** When `nativeIn` is true the user pays in the chain's native coin: `tokenIn` is then its wrapped token and the first step wraps `amountIn`. */
export type CrosschainRequest = { fromChainId: number; toChainId: number; tokenIn: string; tokenOut: string; amountIn: bigint; account: string; recipient: string; slippageBps: number; nativeIn?: boolean };
export type CrosschainPlan = { request: CrosschainRequest; candidates: CrosschainCandidate[]; rejections: CrosschainRejection[] };

/** Reads the chain's gas price in wei from every host; the caller decides how to treat disagreement. */
export type GasPriceReader = (rpcs: readonly string[]) => Promise<bigint>;

/** eth_gasPrice from two listed hosts (a spare stands in for a busy one). Answers further apart than CROSSCHAIN_GAS_DIVERGENCE_FACTOR throw; otherwise the highest is used. */
export function liveGasPriceReader(fetchImpl: typeof fetch = fetch): GasPriceReader {
  return async rpcs => {
    if (rpcs.length < 2) throw new Error("CROSSCHAIN_GAS_UNAVAILABLE");
    const prices = await agreedAnswers(rpcs, async (endpoint, spareLeft) => { const v = await rpc(endpoint, "eth_gasPrice", [], fetchImpl, spareLeft ? 0 : 2); if (typeof v !== "string" || !/^0x[0-9a-f]+$/i.test(v)) throw new Error("CROSSCHAIN_GAS_UNAVAILABLE"); return BigInt(v); }, () => "").catch(() => { throw new Error("CROSSCHAIN_GAS_UNAVAILABLE"); });
    const max = prices.reduce((a, b) => (b > a ? b : a)), min = prices.reduce((a, b) => (b < a ? b : a));
    if (min <= 0n || max > min * CROSSCHAIN_GAS_DIVERGENCE_FACTOR) throw new Error("CROSSCHAIN_GAS_UNAVAILABLE");
    return max;
  };
}

// ---- Helpers ----

/** A split route reports the fee of each leg weighted by the share of the trade it carries. */
const routePoolFeeBps = (route: UnifiedRoute): number => route.kind === "xsplit" ? route.planner.legs.reduce((s, l) => s + routePoolFeeBps(l.route) * Number(l.amountIn), 0) / Number(route.amountIn) : route.kind === "v2" ? route.quote.legQuotes.reduce((s, l) => s + l.feeBps, 0)
  : route.kind === "v3split" ? Number(route.quote.legs.reduce((s, l) => s + BigInt(l.fees.reduce((x, f) => x + f, 0)) * l.amountIn, 0n) * 1_000n / route.quote.amountIn) / 100_000
  : route.quote.fees.reduce((s, f) => s + f, 0) / 100;
// A split sends one swap per leg and one approval per router (the planner counts one approval for every route, so only the others are added here).
const routeGasUnits = (route: UnifiedRoute): bigint => route.kind === "xsplit" ? route.planner.legs.reduce((s, l) => s + routeGasUnits(l.route), 0n) + BigInt(Math.max(0, xsplitApprovalKeys(route).length - 1)) * CROSSCHAIN_GAS_UNITS.approve : route.kind === "v4" ? CROSSCHAIN_GAS_UNITS.v4Swap1 : route.kind === "lb" ? (route.hops === 1 ? CROSSCHAIN_GAS_UNITS.lbSwap1 : CROSSCHAIN_GAS_UNITS.lbSwap2) : route.kind === "blackhole" ? CROSSCHAIN_GAS_UNITS.blackholeSwap1 : route.kind === "curve" ? CROSSCHAIN_GAS_UNITS.curveSwap1 : route.kind === "clamm" ? (route.hops === 1 ? CROSSCHAIN_GAS_UNITS.clammSwap1 : CROSSCHAIN_GAS_UNITS.clammSwap2) : route.kind === "psm" ? CROSSCHAIN_GAS_UNITS.psmSwap : route.kind === "v3split" ? route.quote.legs.reduce((s, l) => s + (l.path.length === 2 ? CROSSCHAIN_GAS_UNITS.v3Swap1 : CROSSCHAIN_GAS_UNITS.v3Swap2), 0n) : route.kind === "v2" ? (route.hops === 1 ? CROSSCHAIN_GAS_UNITS.v2Swap1 : CROSSCHAIN_GAS_UNITS.v2Swap2) : (route.hops === 1 ? CROSSCHAIN_GAS_UNITS.v3Swap1 : CROSSCHAIN_GAS_UNITS.v3Swap2);
const applySlippage = (amount: bigint, slippageBps: number) => (amount * BigInt(10_000 - slippageBps)) / 10_000n;
const MILLI = 10_000_000n;
/** Circle's published fee at this amount without the burn's cap margin: what is expected to be taken. */
const expectedCircleFee = (amount: bigint, speed: CctpSpeed, fees: CctpFees): bigint => { const r = fees.milliBps[speed]; if (r === undefined) throw new Error("CCTP_FEE_INVALID"); return (amount * r + MILLI - 1n) / MILLI; };

function approvalCall(token: string, spender: string, amount: bigint) {
  return { to: token, token, spender, amount, data: ERC20.encodeFunctionData("approve", [spender, amount]), value: 0n as const };
}

function checkSlippage(slippageBps: number): void {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("CROSSCHAIN_INPUT_INVALID");
}

// ---- Planning ----

export type PlanCrosschainInput = {
  from: { chainId: number; token: string; amount: bigint };
  to: { chainId: number; token: string };
  /** Who receives tokenOut on the destination chain. */
  recipient: string;
  /** The user's own address that signs every step on both chains; defaults to `recipient`. When tokenOut is not USDC, the minted USDC lands here before the destination swap. */
  account?: string;
  v2Markets: readonly V2MarketSpec[];
  v3Venues: readonly V3VenueSpec[];
  /** Solidly-style venues (Aerodrome, Velodrome), with their Slipstream pools; omitted, none is searched. */
  solidlyVenues?: readonly SolidlyVenueSpec[];
  /** WOOFi (WooPPV2 through WooRouterV2); omitted, none is searched. */
  woofiVenues?: readonly WoofiVenueSpec[];
  /**
   * DODO V2 pools (DPP, DSP, DVM) through DODOV2Proxy02; omitted, none is searched. The proxy pays its
   * output to the account that signs, so DODO is searched only for swaps whose output goes to `account`.
   */
  dodoVenues?: readonly DodoVenueSpec[];
  /** Sky/Maker LitePSM venues (USDC for DAI or USDS); omitted, none is searched. */
  psmVenues?: readonly PsmVenueSpec[];
  /** Uniswap V4 (pools without a hook, unless a venue lists the hook); omitted, none is searched. */
  v4Venues?: readonly V4VenueSpec[];
  /** LFJ Liquidity Book (LBRouter v2.2, pools of v2.1 and v2.2); omitted, none is searched. */
  lbVenues?: readonly LbVenueSpec[];
  /** Blackhole v2 pools through RouterV2 (Avalanche); omitted, none is searched. */
  blackholeVenues?: readonly BlackholeVenueSpec[];
  /** Concentrated-liquidity forks with their own routers (SushiSwap V3, Pharaoh, Camelot and others); omitted, none is searched. */
  clammVenues?: readonly ClammVenueSpec[];
  /** Curve pools found through Curve's own on-chain registries and factories; omitted, none is searched. A pool pays msg.sender, so Curve is searched only for swaps whose output goes to `account`. */
  curveVenues?: readonly CurveVenueSpec[];
  /**
   * Also build same-chain two-hop candidates (the PSM first, then the best route from DAI onward) as
   * steps psm-swap + swap. Off by default: on the listed Ethereum venues it never beat the best direct
   * candidate (USDT, FRAX, LUSD, GHO, PYUSD, USDe, WETH, WBTC from 100k USDC), because the DAI and USDC
   * hops of the ordinary two-hop pool routes are already searched, and it costs about two seconds more.
   */
  psmTwoHop?: boolean;
  readers: V2Readers;
  /** Circle's fee table for this route, or a function that reads it. Defaults to Iris. */
  fees?: CctpFees | ((from: CctpV2Chain, to: CctpV2Chain) => Promise<CctpFees>);
  /** Known gas prices in wei, by chain; a chain missing here is read with `readGasPrice`. */
  gasPrices?: Readonly<Record<number, bigint>>;
  readGasPrice?: GasPriceReader;
  wrappedNative?: Readonly<Record<number, string>>;
  slippageBps?: number;
  nowSeconds: number;
  /**
   * Adds Across as a second bridge, compared with Circle CCTP by net output only. Omitted, Across is
   * not considered (no request is made to Across). `quote` reads Across's suggested fees (default:
   * the live API); an unavailable quote rejects the Across candidate with ACROSS_FEE_UNAVAILABLE.
   */
  across?: { quote?: AcrossQuoteReader };
  /** The wallet sends approve + action as one atomic request (EIP-5792), so a step that needs an approval costs one signature, not two. */
  atomicBatch?: boolean;
  /** Optional outside route hints (see route-hints.ts): they narrow each swap search; amounts are still read on chain. */
  routeHints?: RouteHintReader;
  /** Start the whole-list search together with a hinted one (see hintedRoute). */
  hintParallel?: boolean;
  /**
   * Also try one trade cut over pool-disjoint routes of different venues (xsplit.ts), for same-chain swaps. On unless false. It is offered
   * only when its output, less the extra gas valued in the output token, beats the best single route; without a gas price it is not offered.
   */
  crossVenueSplit?: boolean;
  /**
   * Also try chains of hops through one or two middle tokens with a different venue per hop (hop-route.ts), for same-chain swaps. On unless false. It needs a route
   * hint (routeHints) to know which middle tokens to read and starts only when our best single route is under the finder's figure. A chain is several transactions
   * (a stop half-way leaves the middle token), so it is offered only when its net output beats the best single-transaction candidate by more than 0.1%.
   */
  crossVenueHops?: boolean;
  /** Wait for the chains of hops even when the single-route search is already done (off by default: a chain never delays the answer; set by tests and batch tools). */
  hopsMayDelay?: boolean;
  /**
   * A time budget for a same-chain swap search (the Desktop passes 20 s and 45 s). Unset, the search runs until it is done, as before. Set: if the
   * search is not done after `softMs`, the best answer the venues finished by then agreed on is handed to `onProgress` (a complete plan, its
   * rejections naming the venues still reading) while the search goes on, and the returned plan is the finished search's; at `hardMs` the search
   * stops and the returned plan is that best answer so far (or no route, naming the venues still reading). Every read is still the two-host
   * agreement; the budget only decides which finished answers are shown, never how a read is agreed. The first look at what has finished is
   * made at `firstLookMs` (default 1500, never later than `softMs`) and repeated every `stepMs` until some answer agreed, so the first agreed
   * answer is shown as soon as there is one; a better one found by `softMs` is shown again.
   */
  searchBudget?: { softMs: number; hardMs: number; /** How often a search that has shown nothing looks again at what has finished (default 4000). */ stepMs?: number; /** When the search first looks at what has finished (default 1500, at most softMs). */ firstLookMs?: number; onProgress?: (plan: CrosschainPlan) => void };
};

/**
 * Ranks every way to deliver `to.token` on `to.chainId`, best first. Never throws for an
 * unsupported or unavailable combination: it returns no candidate and a reason code. Malformed
 * input (addresses, amounts) throws CROSSCHAIN_INPUT_INVALID.
 */
export async function planCrosschain(input: PlanCrosschainInput): Promise<CrosschainPlan> {
  const { from, to, v2Markets, v3Venues } = input;
  // The route searches of one plan (each amount, the split's smaller amounts, the PSM hops) read through one memo: a read repeated at the same
  // block is made once, and a head block read within the last 8 s is reused, so the searches quote at one block. The bridge checks below read afresh.
  const readers = input.readers;
  const planStartedAt = Date.now();
  // Under a search budget the looks at what has finished (each one runs the search again over the same memo) must meet the reads the first one started, so the
  // head block is kept for the whole budget: a look made after 8 s used to read everything again at a newer block. The quotes are for showing; the plan is
  // proved again at a fresh block before anything is signed.
  const searchReaders = sharedReads(readers, input.searchBudget ? Math.max(PLAN_HEAD_KEEP_MS, input.searchBudget.hardMs) : PLAN_HEAD_KEEP_MS);
  const solidlyVenues = input.solidlyVenues ?? [];
  const woofiVenues = input.woofiVenues ?? [];
  const dodoVenues = input.dodoVenues ?? [];
  const psmVenues = input.psmVenues ?? [];
  const v4Venues = input.v4Venues ?? [];
  const lbVenues = input.lbVenues ?? [];
  const blackholeVenues = input.blackholeVenues ?? [];
  const clammVenues = input.clammVenues ?? [];
  const curveVenues = input.curveVenues ?? [];
  // A venue whose reads still failed or disagreed after the search's repeat is listed in the plan's rejections (after the other reasons), unless a candidate went through it.
  const venueFailures = new Map<string, VenueReadFailure>();
  const more: MoreVenues = { lb: lbVenues, blackhole: blackholeVenues, clamm: clammVenues, curve: curveVenues, onVenueFailure: failure => { const prior = venueFailures.get(failure.venueId); if (!prior || prior.reads < failure.reads) venueFailures.set(failure.venueId, failure); } };
  const slippageBps = input.slippageBps ?? CROSSCHAIN_DEFAULT_SLIPPAGE_BPS;
  const approvalStepSignatures = input.atomicBatch ? 1 : 2;
  // A V4 swap needs two exact allowances (token to Permit2, Permit2 to the router) before the swap: 3 signatures, or 1 as a batch.
  // A split signs one approval per router, a Permit2 allowance per V4 leg and one swap per leg: one request when the wallet batches.
  const swapApprovals = (route: UnifiedRoute): number => (route.kind === "xsplit" ? xsplitApprovalKeys(route).length + xsplitPermitCount(route) : route.kind === "v4" ? 2 : 1);
  const swapSignatures = (route: UnifiedRoute): number => (route.kind === "xsplit" ? (input.atomicBatch ? 1 : swapApprovals(route) + route.planner.legs.length) : route.kind === "v4" ? (input.atomicBatch ? 1 : 3) : approvalStepSignatures);
  checkSlippage(slippageBps);
  if (typeof from.amount !== "bigint" || from.amount <= 0n || !Number.isSafeInteger(from.chainId) || !Number.isSafeInteger(to.chainId) || !Number.isSafeInteger(input.nowSeconds) || input.nowSeconds <= 0) bad();
  const nativeIn = typeof from.token === "string" && from.token.toLowerCase() === NATIVE_TOKEN;
  const wrapped = (chainId: number): string | null => { const w = input.wrappedNative?.[chainId] ?? CROSSCHAIN_WRAPPED_NATIVE[chainId]; return w ? norm(w) : null; };
  const wrappedIn = nativeIn ? wrapped(from.chainId) : null;
  const tokenIn = norm(nativeIn ? wrappedIn ?? NATIVE_TOKEN : from.token), tokenOut = norm(to.token), recipient = norm(input.recipient), account = norm(input.account ?? input.recipient);
  if (recipient === ZERO || account === ZERO) bad();
  const request: CrosschainRequest = { fromChainId: from.chainId, toChainId: to.chainId, tokenIn, tokenOut, amountIn: from.amount, account, recipient, slippageBps, ...(nativeIn ? { nativeIn: true } : {}) };
  const rejections: CrosschainRejection[] = [];
  const done = (candidates: CrosschainCandidate[]): CrosschainPlan => {
    const ranked = rank(candidates);
    const used = new Set(ranked.flatMap(c => [c.sourceRoute, c.destinationRoute]).flatMap(r => (r ? routeVenueIds(r) : [])));
    const unread = [...venueFailures.values()].filter(f => !f.venueId.split("+").some(id => used.has(id))).map((f): CrosschainRejection => ({ code: "CROSSCHAIN_VENUE_READ_FAILED", detail: `${f.venueId}: ${f.reason} x${f.reads}` }));
    return { request, candidates: ranked, rejections: [...rejections, ...unread] };
  };
  const reject = (code: CrosschainReasonCode, extra: Partial<CrosschainRejection> = {}) => { rejections.push({ code, ...extra }); return done([]); };
  if (nativeIn && !wrappedIn) return reject("CROSSCHAIN_NATIVE_UNSUPPORTED");
  // Native in: every candidate starts with one wrap signature and carries its gas.
  const wrapUnits = nativeIn ? CROSSCHAIN_GAS_UNITS.wrap : 0n;
  const withWrap = (draft: CandidateDraft): CrosschainCandidate => candidate(nativeIn ? { ...draft, steps: [{ kind: "wrap", chainId: from.chainId, approvals: 0, signatures: 1 }, ...draft.steps] } : draft);

  // The outside finder is asked once per (chain, pair, amount) in a plan: the search, the copy of it that looks at what has finished, and each later
  // look share the answer. A missing answer is forgotten, so a later ask tries again.
  const hintMemo = new Map<string, Promise<RouteHint | null>>();
  const routeHints: RouteHintReader | undefined = input.routeHints
    ? q => {
        const key = `${q.chainId}:${q.tokenIn}:${q.tokenOut}:${q.amountIn}:${q.dodoVenues ? "d" : ""}`;
        let hint = hintMemo.get(key);
        if (!hint) {
          const mine = input.routeHints!(q).catch(() => null);
          hint = mine;
          hintMemo.set(key, mine);
          void mine.then(h => { if (h === null && hintMemo.get(key) === mine) hintMemo.delete(key); });
        }
        return hint;
      }
    : undefined;
  // The exact pair's direct Uniswap V4 pools are read first, ahead of every other venue's reads at the hosts: a few reads that decide a thin token's
  // answer (JPYC on Avalanche has only a V4 pool), started before the finder is even asked. The search below asks for the same reads and shares them.
  const primed = new Set<string>();
  const primeV4 = (chainId: number, a: string, b: string, amount: bigint): void => {
    const here = v4Venues.filter(v => v.chainId === chainId);
    const key = `${chainId}:${a}:${b}:${amount}`;
    if (!here.length || primed.has(key)) return;
    primed.add(key);
    void quoteV4Venues(here, a, b, amount, urgentReaders(searchReaders)).catch(() => undefined);
  };
  // One quote per (chain, pair, amount) for the whole plan: CCTP and Across ask for the same source
  // swap, and a second read of it can come back empty when a public host starts refusing reads.
  const routeQuotes = new Map<string, Promise<UnifiedRoute[]>>();
  // `toAccount`: the swap's output lands in the signing account. DODOV2Proxy02 can only pay its sender, so DODO joins a search only then.
  // `prime`: read the exact pair's V4 pools first (not for the split's smaller amounts: those are extra searches that must not jump the queue).
  const routesOn = (chainId: number, a: string, b: string, amount: bigint, toAccount = true, split = false, observe?: { deadlineAt: number; onVenueFailure: (failure: VenueReadFailure) => void }, prime = true): Promise<UnifiedRoute[]> => {
    // A Curve pool pays msg.sender, so Curve joins a search only when the output goes to the signing account (as DODO does).
    const moreHere: MoreVenues = toAccount ? more : { ...more, curve: [] };
    if (observe) {
      // A search with a budget: not kept in routeQuotes (the one without a budget is), but it reads through the same memo, so it repeats no read.
      const dodoObs = toAccount && dodoVenues.length ? { venues: dodoVenues, trader: account } : undefined;
      const moreObs: MoreVenues = { ...moreHere, deadlineAt: observe.deadlineAt, onVenueFailure: observe.onVenueFailure };
      return (routeHints ? hintedRoute(routeHints, v2Markets, v3Venues, a, b, amount, searchReaders, chainId, [], solidlyVenues, woofiVenues, { parallel: input.hintParallel, v4Venues, more: moreObs }, dodoObs, psmVenues) : bestRoute(v2Markets, v3Venues, a, b, amount, searchReaders, chainId, [], solidlyVenues, false, woofiVenues, dodoObs, psmVenues, v4Venues, [], moreObs)).catch(() => [] as UnifiedRoute[]);
    }
    const key = `${chainId}:${a}:${b}:${amount}:${toAccount && (dodoVenues.length || curveVenues.length) ? "d" : ""}${split ? ":x" : ""}`;
    const dodo = toAccount && dodoVenues.length ? { venues: dodoVenues, trader: account } : undefined;
    let quote = routeQuotes.get(key);
    if (!quote && split) { quote = withSplit(chainId, a, b, amount, toAccount).catch(() => [] as UnifiedRoute[]); routeQuotes.set(key, quote); }
    if (!quote) { if (prime) primeV4(chainId, a, b, amount); quote = (routeHints ? hintedRoute(routeHints, v2Markets, v3Venues, a, b, amount, searchReaders, chainId, [], solidlyVenues, woofiVenues, { parallel: input.hintParallel, v4Venues, more: moreHere }, dodo, psmVenues) : bestRoute(v2Markets, v3Venues, a, b, amount, searchReaders, chainId, [], solidlyVenues, false, woofiVenues, dodo, psmVenues, v4Venues, [], moreHere)).catch(() => [] as UnifiedRoute[]); routeQuotes.set(key, quote); }
    return quote;
  };
  /**
   * The single routes, with the best cross-venue split first when there is one worth its gas: its output (each leg quoted again at its
   * final amount) less the gas of its extra swaps and approvals, valued in `b`, must beat the best single route's output. No gas price,
   * no split.
   */
  const withSplit = async (chainId: number, a: string, b: string, amount: bigint, toAccount: boolean): Promise<UnifiedRoute[]> => {
    const routes = await routesOn(chainId, a, b, amount, toAccount, false);
    if (input.crossVenueSplit === false || routes.length === 0) return routes;
    // The split is an extra: any failure in looking for it (a read, the gas price, a leg of unusual shape) leaves the single routes as they were.
    try {
      // The gas of a set of legs in the output token, for dropping a leg whose gas costs more than it adds: the gas price and the value of gas in `b` are read once, only when a split is worth searching.
      const gas = async () => {
        const gasWei = await gasWeiOf(chainId, rpcsFor(chainId));
        if (gasWei === null) return null;
        const unit = await nativeToToken(chainId, b, GAS_QUOTE_REFERENCE_WEI);
        if (unit === null) return null;
        return (legs: readonly XSplitLegRoute[]): bigint => {
          const units = CROSSCHAIN_GAS_UNITS.approve + routeGasUnits({ kind: "xsplit", planner: { legs: legs.map(route => ({ route, amountIn: 0n })) } } as unknown as UnifiedXSplitRoute);
          return units * gasWei * unit / GAS_QUOTE_REFERENCE_WEI;
        };
      };
      const found = await searchCrossVenueSplit({
        routes, discover: smaller => routesOn(chainId, a, b, smaller, toAccount, false, undefined, false), tokenIn: a, tokenOut: b, amountIn: amount, chainId, readers: searchReaders, gas,
        ...(input.searchBudget ? { deadlineAt: planStartedAt + input.searchBudget.hardMs, softAt: planStartedAt + Math.min(input.searchBudget.softMs, input.searchBudget.hardMs) } : {}),
        env: { v2Markets, v3Venues, solidlyVenues, woofiVenues, dodoVenues, v4Venues, lbVenues, clammVenues, blackholeVenues, ...(toAccount ? { dodoTrader: account, curveVenues } : {}), onReadFailure: venueId => { const prior = venueFailures.get(venueId); venueFailures.set(venueId, { venueId, reads: (prior?.reads ?? 0) + 1, reason: "V01_PRICE_RPC_FAILED" }); } },
      }).catch(() => null);
      if (!found) return routes;
      const gasWei = await gasWeiOf(chainId, rpcsFor(chainId));
      if (gasWei === null) return routes;
      const baseUnits = CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(routes[0]), splitUnits = CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(found);
      const extraWei = splitUnits > baseUnits ? (splitUnits - baseUnits) * gasWei : 0n;
      const extra = extraWei === 0n ? 0n : await nativeToToken(chainId, b, extraWei);
      // Never above a single route quoted higher in this search, whichever the list puts first.
      const bestSingle = routes.reduce((m, r) => (r.amountOut > m ? r.amountOut : m), 0n);
      if (extra === null || found.amountOut - extra <= bestSingle) return routes;
      return [{ ...found, best: true }, ...routes.map(r => ({ ...r, best: false }))];
    } catch { return routes; }
  };
  const outputToAccount = recipient === account;
  // The second leg of a PSM two-hop is searched without the outside route hint: it adds one more outside request before the search starts, for a pair (DAI to the target) the finder is not asked about.
  const plainQuotes = new Map<string, Promise<UnifiedRoute[]>>();
  const plainRoutesOn = (chainId: number, a: string, b: string, amount: bigint): Promise<UnifiedRoute[]> => {
    const key = `${chainId}:${a}:${b}:${amount}`;
    let quote = plainQuotes.get(key);
    if (!quote) { quote = bestRoute(v2Markets, v3Venues, a, b, amount, searchReaders, chainId, [], solidlyVenues, false, woofiVenues, undefined, psmVenues).catch(() => [] as UnifiedRoute[]); plainQuotes.set(key, quote); }
    return quote;
  };
  // A chain's gas price is read once per plan; a read that failed is forgotten, so a later ask reads it again.
  const gasReads = new Map<number, Promise<bigint | null>>();
  const gasWeiOf = (chainId: number, rpcs: readonly string[]): Promise<bigint | null> => {
    const known = input.gasPrices?.[chainId];
    if (known !== undefined) return Promise.resolve(known > 0n ? known : null);
    if (!input.readGasPrice) return Promise.resolve(null);
    let read = gasReads.get(chainId);
    if (!read) {
      const readGasPrice = input.readGasPrice;
      read = (async () => { try { const p = await readGasPrice(rpcs); return p > 0n ? p : null; } catch { return null; } })();
      gasReads.set(chainId, read);
      void read.then(p => { if (p === null && gasReads.get(chainId) === read) gasReads.delete(chainId); });
    }
    return read;
  };
  const rpcsFor = (chainId: number): readonly string[] => CCTP_V2_CHAINS[chainId]?.rpcs ?? v2Markets.find(m => m.chainId === chainId)?.rpcs ?? v3Venues.find(v => v.chainId === chainId)?.rpcs ?? solidlyVenues.find(v => v.chainId === chainId)?.rpcs ?? woofiVenues.find(v => v.chainId === chainId)?.rpcs ?? dodoVenues.find(v => v.chainId === chainId)?.rpcs ?? psmVenues.find(v => v.chainId === chainId)?.rpcs ?? v4Venues.find(v => v.chainId === chainId)?.rpcs ?? lbVenues.find(v => v.chainId === chainId)?.rpcs ?? blackholeVenues.find(v => v.chainId === chainId)?.rpcs ?? clammVenues.find(v => v.chainId === chainId)?.rpcs ?? curveVenues.find(v => v.chainId === chainId)?.rpcs ?? [];
  /** native gas (wei) -> `token` base units on `chainId`, through the wrapped native token's best on-list route; null if there is none. */
  const nativeToToken = async (chainId: number, token: string, wei: bigint): Promise<bigint | null> => {
    const w = wrapped(chainId);
    if (!w) return null;
    if (w === token) return wei;
    const ref = wei < GAS_QUOTE_REFERENCE_WEI ? GAS_QUOTE_REFERENCE_WEI : wei;
    const top = (await routesOn(chainId, w, token, ref, false, false, undefined, false))[0];
    if (!top || top.amountOut <= 0n) return null;
    return (wei * top.amountOut) / ref;
  };

  // -- same chain: the plain swap, no bridge --
  if (from.chainId === to.chainId) {
    if (tokenIn === tokenOut) return reject("CROSSCHAIN_SAME_TOKEN");
    if (!V2_EXECUTION_CHAIN_IDS.includes(from.chainId)) return reject("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");
    // Two hops through the PSM: its output (read on chain, exact) feeds the best route onward to tokenOut.
    // Skipped when tokenOut is itself one PSM hop away (the direct hop is already a route), and run beside the
    // direct search, not after it, so the extra reads add no waiting.
    const psmHere = psmVenues.filter(v => v.chainId === from.chainId);
    const viaPsm = async (): Promise<{ first: UnifiedRoute; second: UnifiedRoute }[]> => {
      // USDS stays out of the two-hop search: no listed pool trades it against the usual targets, and each hop costs a full search.
      const reachable = psmCounterparts(psmHere, tokenIn);
      const hops = reachable.filter(x => !psmHere.some(v => v.usds && v.usds.token.toLowerCase() === x));
      if (!hops.length || reachable.includes(tokenOut)) return [];
      // The search for the next hop starts on the zero-fee amount while the PSM is read; it is shared (by amount) with the real one when the fee is zero.
      for (const x of hops) { const guess = psmGuessOut(psmHere, tokenIn, x, from.amount); if (guess !== null) void plainRoutesOn(from.chainId, x, tokenOut, guess); }
      const firsts = (await Promise.all(hops.map(x => quotePsmVenues(psmHere, tokenIn, x, from.amount, searchReaders).catch(() => [] as PsmRouteQuote[])))).flat();
      const seconds = await Promise.all(firsts.map(q => plainRoutesOn(from.chainId, q.tokenOut, tokenOut, q.amountOut)));
      const found: { first: UnifiedRoute; second: UnifiedRoute }[] = [];
      firsts.forEach((first, i) => { const second = seconds[i][0]; if (second && second.kind !== "psm" && second.amountOut > 0n) found.push({ first: unifyPsmQuote(first), second }); });
      found.sort((x, y) => (x.second.amountOut === y.second.amountOut ? 0 : x.second.amountOut > y.second.amountOut ? -1 : 1));
      return found.slice(0, 2);
    };
    // The gas price does not depend on the route: read it beside the search, not after it.
    if (input.readGasPrice && !input.gasPrices) void gasWeiOf(from.chainId, rpcsFor(from.chainId));
    const psmCandidates = () => (psmHere.length && input.psmTwoHop === true ? viaPsm().catch(() => []) : Promise.resolve([]));
    const budget = input.searchBudget;
    const startedAt = Date.now();
    const OBSERVE_STEP_MS = budget?.stepMs ?? 4_000;
    type Late = "late";
    const sleep = (ms: number): Promise<Late> => new Promise(resolve => setTimeout(() => resolve("late"), Math.max(0, ms)));
    const left = (ms: number) => startedAt + ms - Date.now();
    // Under a budget a read for the gas price (and for the output-token value of the gas) is not waited for past the time the search has: the candidate is then listed with its gas not priced.
    const capped = async <T,>(read: Promise<T | null>, until: number): Promise<T | null> => {
      if (!budget) return read;
      const r = await Promise.race([read, sleep(until - Date.now())]);
      return r === "late" ? null : r;
    };
    const unfinishedRejections = (seen: ReadonlyMap<string, VenueReadFailure>): CrosschainRejection[] => [...seen.values()].map((f): CrosschainRejection => ({ code: "CROSSCHAIN_VENUE_READ_FAILED", detail: `${f.venueId}: ${f.reason} x${f.reads}` }));
    const finishSame = async (direct: UnifiedRoute[], composites: { first: UnifiedRoute; second: UnifiedRoute }[], mode: "final" | "interim", seen: ReadonlyMap<string, VenueReadFailure> = new Map(), hopChains: readonly HopChain[] = []): Promise<CrosschainPlan> => {
      const routes = direct.slice(0, MAX_SAME_CHAIN_CANDIDATES);
      // The interim answer waits at most 1 s in all for the gas price; the final one until the hard budget (when there is one).
      const until = mode === "interim" ? Date.now() + 1_000 : startedAt + (budget?.hardMs ?? 0);
      if (mode === "final" && !routes.length && !composites.length && !hopChains.length) return reject("CROSSCHAIN_NO_ROUTE");
      const gasPrice = await capped(gasWeiOf(from.chainId, rpcsFor(from.chainId)), until);
      const out: CrosschainCandidate[] = [];
      for (const route of routes) {
        const units = wrapUnits + CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(route);
        const wei = gasPrice === null ? null : units * gasPrice;
        const inTokenOut = wei === null ? null : await capped(nativeToToken(from.chainId, tokenOut, wei), until);
        const expectedOut = route.amountOut, minOut = applySlippage(expectedOut, slippageBps);
        out.push(withWrap({
          id: `swap:${route.id}`, kind: "swap", speed: null, sourceRoute: route, destinationRoute: null, ...(route.kind === "xsplit" && !input.atomicBatch ? { partialFillPossible: true } : {}),
          steps: [{ kind: "swap", chainId: from.chainId, approvals: swapApprovals(route), signatures: swapSignatures(route) }],
          // A split without an atomic batch sends its legs one after another, each a swap of its own.
          estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * (route.kind === "xsplit" && !input.atomicBatch ? route.planner.legs.length : 1),
          stages: { sourceSwap: { amountIn: from.amount, expectedOut, minOut }, burn: null, destinationSwap: null },
          expectedOut, minOut,
          fees: { sourcePoolFeeBps: routePoolFeeBps(route), destinationPoolFeeBps: null, circleExpected: 0n, circleMax: 0n, gas: { priced: inTokenOut !== null, units: { [from.chainId]: units }, wei: { [from.chainId]: wei }, inTokenOut } },
        }));
      }
      for (const { first, second } of composites) {
        const units = wrapUnits + 2n * CROSSCHAIN_GAS_UNITS.approve + CROSSCHAIN_GAS_UNITS.psmSwap + routeGasUnits(second);
        const wei = gasPrice === null ? null : units * gasPrice;
        const inTokenOut = wei === null ? null : await capped(nativeToToken(from.chainId, tokenOut, wei), until);
        const expectedOut = second.amountOut, minOut = applySlippage(expectedOut, slippageBps);
        out.push(withWrap({
          id: `swap:${first.id}+${second.id}`, kind: "swap", speed: null, sourceRoute: second, destinationRoute: null, firstRoute: first,
          steps: [{ kind: "psm-swap", chainId: from.chainId, approvals: 1, signatures: approvalStepSignatures }, { kind: "swap", chainId: from.chainId, approvals: 1, signatures: approvalStepSignatures }],
          estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * 2,
          stages: { sourceSwap: { amountIn: from.amount, expectedOut, minOut }, burn: null, destinationSwap: null },
          expectedOut, minOut,
          fees: { sourcePoolFeeBps: routePoolFeeBps(first) + routePoolFeeBps(second), destinationPoolFeeBps: null, circleExpected: 0n, circleMax: 0n, gas: { priced: inTokenOut !== null, units: { [from.chainId]: units }, wei: { [from.chainId]: wei }, inTokenOut } },
        }));
      }
      // Chains of hops (final answers only). Offered only when priced and when the net output beats the best single-transaction candidate by more than XHOP_MIN_GAIN_BPS.
      if (mode === "final" && gasPrice !== null) {
        const bestNet = out.length ? out.reduce((m, c) => (c.netOut > m ? c.netOut : m), out[0].netOut) : null;
        for (const chain of hopChains) {
          const hops = chain.routes, last = hops[hops.length - 1];
          const units = wrapUnits + hops.reduce((s, r) => s + CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(r), 0n);
          const wei = units * gasPrice;
          const inTokenOut = await capped(nativeToToken(from.chainId, tokenOut, wei), until);
          if (inTokenOut === null || !hopBeatsBest(last.amountOut - inTokenOut, bestNet)) continue;
          const expectedOut = last.amountOut, minOut = hopMinOut(expectedOut, hops.length, slippageBps);
          out.push(withWrap({
            id: `swap:${hops.map(r => r.id).join("+")}`, kind: "swap", speed: null, sourceRoute: last, destinationRoute: null, hopRoutes: hops, partialFillPossible: true,
            steps: hops.map((r, k): CrosschainStepSummary => ({ kind: k === hops.length - 1 ? "swap" : "hop-swap", chainId: from.chainId, approvals: swapApprovals(r), signatures: swapSignatures(r) })),
            // One transaction (or one batched request) per hop, so the time is that of a swap times the hops, as for a split.
            estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * hops.length,
            stages: { sourceSwap: { amountIn: from.amount, expectedOut, minOut }, burn: null, destinationSwap: null },
            expectedOut, minOut,
            fees: { sourcePoolFeeBps: hops.reduce((s, r) => s + routePoolFeeBps(r), 0), destinationPoolFeeBps: null, circleExpected: 0n, circleMax: 0n, gas: { priced: true, units: { [from.chainId]: units }, wei: { [from.chainId]: wei }, inTokenOut } },
          }));
        }
      }
      return mode === "final" ? done(out) : { request, candidates: rank(out), rejections: unfinishedRejections(seen) };
    };
    // Chains of hops through one or two middle tokens, each hop on the venue best for it at the amount that reaches it (hop-route.ts). The outside finder's
    // hint only says which middle tokens are worth reading, and the search starts only when our best single route is under the finder's own figure; without a
    // hint nothing is searched. It starts beside the split search, as soon as the plain single routes are known, and is cut off at XHOP_MAX_MS and the hard budget.
    const hopCandidates = (mainDone: Promise<unknown>): Promise<HopChain[]> => hopSearch(mainDone);
    // A chain may keep the answer waiting after the single-route search is done only when the finder's hint names a path through another venue and our best
    // single route is more than HOP_WAIT_GAP_BPS under the finder's figure (a gap that size is where a chain has won), and then only up to the soft budget
    // (XHOP_MAX_MS without a budget). With a smaller gap, or none, the chains run beside the single-route search and are dropped the moment it is done. A hint
    // that has not come by HOP_HINT_GRACE_MS after that is no hint.
    const hopSearch = async (mainDone: Promise<unknown>): Promise<HopChain[]> => {
      if (input.crossVenueHops === false || !routeHints) return [];
      const mayDelay = input.hopsMayDelay === true;
      let over = false;
      mainDone.then(() => { over = true; }, () => { over = true; });
      try {
        const hintRead = routeHints({ chainId: from.chainId, tokenIn, tokenOut, amountIn: from.amount, v2Markets, v3Venues, solidlyVenues, woofiVenues, ...(outputToAccount && dodoVenues.length ? { dodoVenues } : {}), ...(psmVenues.length ? { psmVenues } : {}), ...(v4Venues.length ? { v4Venues } : {}), ...(lbVenues.length ? { lbVenues } : {}), ...(blackholeVenues.length ? { blackholeVenues } : {}), ...(clammVenues.length ? { clammVenues } : {}), ...(outputToAccount && curveVenues.length ? { curveVenues } : {}) }).catch(() => null);
        const hint = mayDelay ? await hintRead : await Promise.race([hintRead, mainDone.then(() => sleep(HOP_HINT_GRACE_MS), () => sleep(HOP_HINT_GRACE_MS)).then(() => null)]);
        const paths = hopPaths(tokenIn, tokenOut, hint);
        if (!paths.length) return [];
        // The single routes are read (or being read) through the memo: the same search the plan runs. Its verdict (is a chain worth reading, may it hold the answer) comes when it ends.
        type HopVerdict = { triggered: boolean; waits: boolean };
        let verdict: HopVerdict | null = null;
        const verdictP = routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, false).then((plain): HopVerdict => {
          const best = plain[0]?.amountOut ?? 0n;
          verdict = { triggered: hopTriggered(best, hint), waits: mayDelay || hopWorthWaiting(best, hint) };
          return verdict;
        });
        // A search that is done within HOP_EARLY_START_MS decides at once, as before. One still reading then starts the chains beside it (the first hop of a chain
        // does not need the verdict), and the verdict stops them when it says no.
        const early = await Promise.race([verdictP, sleep(HOP_EARLY_START_MS - (Date.now() - planStartedAt))]);
        if (early !== "late" && !early.triggered) return [];
        // The chains have until the soft budget. When the single-route search ends far under the finder's figure (the verdict says the answer may wait),
        // a chain still reading keeps going up to the hard budget instead: the answer shown at the soft budget cannot be signed, and the final one then
        // carries the chain if it wins. A small gap never holds the answer past the soft budget.
        let deadlineAt = Math.min(Date.now() + XHOP_MAX_MS, budget ? planStartedAt + Math.min(budget.softMs, budget.hardMs) - 500 : Infinity, budget ? planStartedAt + budget.hardMs - 1_500 : Infinity);
        if (budget) void verdictP.then(v => { if (v.triggered && v.waits) deadlineAt = Math.max(deadlineAt, planStartedAt + budget.hardMs - 1_500); }, () => undefined);
        const dropped = verdictP.then(async (v): Promise<"late" | never> => {
          if (!v.triggered) return "late";
          if (v.waits) return new Promise<never>(() => undefined);
          await mainDone.then(() => undefined, () => undefined);
          return "late";
        }, () => "late" as const);
        const found = await Promise.race([searchHopChains({ amountIn: from.amount, paths, deadlineAt: () => deadlineAt, quote: async (a, b, amount, lastHop) => { const v = verdict as HopVerdict | null; if (v && (!v.triggered || (over && !v.waits))) throw new Error("XHOP_LATE"); return (await routesOn(from.chainId, a, b, amount, lastHop ? outputToAccount : true, false, undefined, false)).filter((r): r is SearchedRoute => r.kind !== "xsplit"); } }), untilPassed(() => deadlineAt + 250).then(() => [] as HopChain[]), dropped]);
        return found === "late" ? [] : found;
      } catch { return []; }
    };
    if (!budget) {
      const main = Promise.all([routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, true), psmCandidates()]);
      const [[direct, composites], hops] = await Promise.all([main, hopCandidates(main)]);
      return finishSame(direct, composites, "final", undefined, hops);
    }
    // The search runs in full (single routes, then the split); beside it a copy of the single-route search with a deadline reads the same answers and
    // returns what the finished venues agreed on when the soft budget is over.
    const main = Promise.all([routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, true), psmCandidates()]);
    const full = Promise.all([main, hopCandidates(main)]).then(([m, h]) => [m[0], m[1], h] as const);
    full.catch(() => undefined);
    // A look is a copy of the single-route search with a deadline: it reads through the same memo, so it repeats no read, and returns what the finished venues
    // agreed on at the deadline, with the venues still reading. The looks for the soft and the hard budget start with the search, so their widening over
    // the whole list has the budget's time (a look started at its deadline would find only what the narrowed search has).
    const look = (until: number): { routes: Promise<UnifiedRoute[]>; seen: Map<string, VenueReadFailure> } => {
      const seen = new Map<string, VenueReadFailure>();
      return { seen, routes: routesOn(from.chainId, tokenIn, tokenOut, from.amount, outputToAccount, false, { deadlineAt: until, onVenueFailure: f => { const prior = seen.get(f.venueId); if (!prior || prior.reads < f.reads) seen.set(f.venueId, f); } }) };
    };
    const softAt = Math.min(budget.softMs, budget.hardMs);
    const firstLook = Math.min(softAt, budget.firstLookMs ?? 1_500);
    const softLook = look(startedAt + softAt);
    const hardLook = look(startedAt + budget.hardMs);
    const lookAt = (at: number) => (at === softAt ? softLook : at === budget.hardMs ? hardLook : look(startedAt + at));
    // The first look is early, so the first agreed answer is shown as soon as there is one; a search that has found nothing looks again every few
    // seconds (the soft and hard looks among them) up to the hard budget.
    const fullDone = full.then(() => "done" as const, () => "done" as const);
    let at = firstLook, current = lookAt(at);
    let routes: UnifiedRoute[] = [], seen = current.seen;
    const first = await Promise.race([full, sleep(left(firstLook))]);
    if (first !== "late") return finishSame(first[0], first[1], "final", undefined, first[2]);
    for (;;) {
      const pass = await Promise.race([current.routes, fullDone]);
      if (pass === "done") break;
      routes = pass; seen = current.seen;
      if (routes.length || at >= budget.hardMs) break;
      at = at < softAt ? Math.min(at + OBSERVE_STEP_MS, softAt) : Math.min(at + OBSERVE_STEP_MS, budget.hardMs);
      current = lookAt(at);
    }
    if (!routes.length) {
      const only = await Promise.race([full, sleep(left(budget.hardMs))]);
      if (only === "late") { rejections.push({ code: "CROSSCHAIN_NO_ROUTE", detail: `search budget used; still reading: ${[...seen.keys()].join(", ") || "-"}` }); return done([]); }
      return finishSame(only[0], only[1], "final", undefined, only[2]);
    }
    let interim = await finishSame(routes, [], "interim", seen);
    let shownOut = routes[0].amountOut;
    try { budget.onProgress?.(interim); } catch { /* a failing listener must not end the search */ }
    // At the soft budget the search shows what its soft look found if that is better than what was shown.
    if (left(softAt) > 0) {
      const atSoft = await Promise.race([softLook.routes, fullDone]);
      if (atSoft === "done") { const fin = await full; return finishSame(fin[0], fin[1], "final", undefined, fin[2]); }
      if (atSoft.length && atSoft[0].amountOut > shownOut) {
        shownOut = atSoft[0].amountOut;
        interim = await finishSame(atSoft, [], "interim", softLook.seen);
        try { budget.onProgress?.(interim); } catch { /* a failing listener must not end the search */ }
      }
    }
    const last = await Promise.race([full, sleep(left(budget.hardMs))]);
    if (last !== "late") return finishSame(last[0], last[1], "final", undefined, last[2]);
    // The hard budget is over: the answer is the best the venues that finished agreed on, if it beats what was shown.
    const atHard = await hardLook.routes;
    if (atHard.length && atHard[0].amountOut > shownOut) interim = await finishSame(atHard, [], "interim", hardLook.seen);
    return interim;
  }

  // -- bridges: Circle CCTP, and Across when asked for; every candidate is ranked together --
  const out: CrosschainCandidate[] = [];
  const planCctp = async (): Promise<void> => {
  const refuse = (code: CrosschainReasonCode) => { rejections.push({ code }); };
  const src = CCTP_V2_CHAINS[from.chainId], dst = CCTP_V2_CHAINS[to.chainId];
  if (!src || !dst) return refuse("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  if (src.network !== dst.network) return refuse("CROSSCHAIN_NETWORK_MIX");
  const srcUsdc = norm(src.usdc), dstUsdc = norm(dst.usdc);
  const srcSwap = tokenIn !== srcUsdc, dstSwap = tokenOut !== dstUsdc;
  if ((srcSwap && !V2_EXECUTION_CHAIN_IDS.includes(src.chainId)) || (dstSwap && !V2_EXECUTION_CHAIN_IDS.includes(dst.chainId))) return refuse("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");

  try { await twice(() => Promise.all([verifyCctpChain(src, readers), verifyCctpChain(dst, readers)])); } catch { return refuse("CROSSCHAIN_IDENTITY_FAILED"); }
  let fees: CctpFees;
  try { fees = typeof input.fees === "function" ? await input.fees(src, dst) : input.fees ?? await readCctpFees(src, dst); } catch { return refuse("CROSSCHAIN_FEE_UNAVAILABLE"); }
  if (fees.sourceDomain !== src.domain || fees.destinationDomain !== dst.domain) return refuse("CROSSCHAIN_FEE_UNAVAILABLE");

  let sourceRoute: UnifiedRoute | null = null;
  if (srcSwap) {
    sourceRoute = (await routesOn(src.chainId, tokenIn, srcUsdc, from.amount))[0] ?? null;
    if (!sourceRoute) return refuse("CROSSCHAIN_NO_SOURCE_ROUTE");
  }
  const burnExpected = sourceRoute ? sourceRoute.amountOut : from.amount;
  const burnMin = sourceRoute ? applySlippage(burnExpected, slippageBps) : from.amount;
  if (burnMin <= 0n) return refuse("CROSSCHAIN_AMOUNT_TOO_SMALL");

  // Destination quotes are cached per amount: standard (fee 0) and fast mint different amounts.
  const destQuotes = new Map<string, Promise<UnifiedRoute[]>>();
  const destRoutes = (amount: bigint) => { const k = amount.toString(); let p = destQuotes.get(k); if (!p) { p = routesOn(dst.chainId, dstUsdc, tokenOut, amount, outputToAccount); destQuotes.set(k, p); } return p; };

  // Every destination amount is known now: start their searches together instead of one by one
  // (each is cached by amount, and the loop below reads them in the same order as before).
  if (dstSwap) for (const speed of ["fast", "standard"] as const) {
    if (fees.milliBps[speed] === undefined) continue;
    try {
      const maxFeeMin = cctpMaxFee(burnMin, speed, fees), maxFee = cctpMaxFee(burnExpected, speed, fees);
      if (maxFeeMin >= burnMin || maxFee >= burnExpected) continue;
      void destRoutes(burnExpected - expectedCircleFee(burnExpected, speed, fees));
      void destRoutes(burnMin - maxFeeMin);
    } catch { /* the loop below reports it */ }
  }

  const srcGasPrice = await gasWeiOf(src.chainId, src.rpcs), dstGasPrice = await gasWeiOf(dst.chainId, dst.rpcs);
  for (const speed of ["fast", "standard"] as const) {
    if (fees.milliBps[speed] === undefined) { rejections.push({ code: "CROSSCHAIN_SPEED_UNAVAILABLE", speed }); continue; }
    let maxFeeMin: bigint, maxFee: bigint;
    try { maxFeeMin = cctpMaxFee(burnMin, speed, fees); maxFee = cctpMaxFee(burnExpected, speed, fees); } catch { rejections.push({ code: "CROSSCHAIN_FEE_UNAVAILABLE", speed }); continue; }
    if (maxFeeMin >= burnMin || maxFee >= burnExpected) { rejections.push({ code: "CROSSCHAIN_AMOUNT_TOO_SMALL", speed }); continue; }
    const circleExpected = expectedCircleFee(burnExpected, speed, fees);
    const expectedMinted = burnExpected - circleExpected, minMinted = burnMin - maxFeeMin;
    let destinationRoute: UnifiedRoute | null = null, destMin: UnifiedRoute | null = null;
    if (dstSwap) {
      destinationRoute = (await destRoutes(expectedMinted))[0] ?? null;
      if (!destinationRoute) { rejections.push({ code: "CROSSCHAIN_NO_DESTINATION_ROUTE", speed }); continue; }
      const atMin = await destRoutes(minMinted);
      destMin = atMin.find(r => r.id === destinationRoute!.id) ?? atMin[0] ?? null;
      if (!destMin) { rejections.push({ code: "CROSSCHAIN_NO_DESTINATION_ROUTE", speed }); continue; }
    }
    const expectedOut = destinationRoute ? destinationRoute.amountOut : expectedMinted;
    // The destination minimum is computed from the MINIMUM minted amount, so every stage's slippage compounds.
    const minOut = destMin ? applySlippage(destMin.amountOut, slippageBps) : minMinted;

    const srcUnits = wrapUnits + (sourceRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(sourceRoute) : 0n) + CROSSCHAIN_GAS_UNITS.approve + CROSSCHAIN_GAS_UNITS.cctpBurn;
    const dstUnits = CROSSCHAIN_GAS_UNITS.cctpMint + (destinationRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(destinationRoute) : 0n);
    const srcWei = srcGasPrice === null ? null : srcUnits * srcGasPrice, dstWei = dstGasPrice === null ? null : dstUnits * dstGasPrice;
    let inTokenOut: bigint | null = null;
    if (srcWei !== null && dstWei !== null) {
      // Both chains' gas go through USDC on their own chain, then USDC -> tokenOut at the destination quote's own rate.
      const [srcUsdcGas, dstUsdcGas] = await Promise.all([nativeToToken(src.chainId, srcUsdc, srcWei), nativeToToken(dst.chainId, dstUsdc, dstWei)]);
      if (srcUsdcGas !== null && dstUsdcGas !== null) inTokenOut = ((srcUsdcGas + dstUsdcGas) * expectedOut) / expectedMinted;
    }
    const steps: CrosschainStepSummary[] = [];
    if (sourceRoute) steps.push({ kind: "source-swap", chainId: src.chainId, approvals: swapApprovals(sourceRoute), signatures: swapSignatures(sourceRoute) });
    steps.push({ kind: "burn", chainId: src.chainId, approvals: 1, signatures: approvalStepSignatures }, { kind: "attestation", chainId: src.chainId, approvals: 0, signatures: 0 }, { kind: "mint", chainId: dst.chainId, approvals: 0, signatures: 1 });
    if (destinationRoute) steps.push({ kind: "destination-swap", chainId: dst.chainId, approvals: swapApprovals(destinationRoute), signatures: swapSignatures(destinationRoute) });
    out.push(withWrap({
      id: `xc:${speed}:${sourceRoute?.id ?? "usdc"}>${destinationRoute?.id ?? "usdc"}`, kind: "bridge", speed, sourceRoute, destinationRoute, steps,
      estimatedSeconds: CROSSCHAIN_TIME_ESTIMATE_SECONDS[speed] + CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * ((sourceRoute ? 1 : 0) + (destinationRoute ? 1 : 0)),
      stages: {
        sourceSwap: sourceRoute ? { amountIn: from.amount, expectedOut: burnExpected, minOut: burnMin } : null,
        burn: { amount: burnExpected, minAmount: burnMin, expectedFee: circleExpected, maxFee: maxFeeMin > maxFee ? maxFeeMin : maxFee, expectedMinted, minMinted },
        destinationSwap: destinationRoute && destMin ? { amountInExpected: expectedMinted, amountInMin: minMinted, expectedOut: destinationRoute.amountOut, minOut } : null,
      },
      expectedOut, minOut,
      fees: { sourcePoolFeeBps: sourceRoute ? routePoolFeeBps(sourceRoute) : null, destinationPoolFeeBps: destinationRoute ? routePoolFeeBps(destinationRoute) : null, circleExpected, circleMax: maxFee, gas: { priced: inTokenOut !== null, units: { [src.chainId]: srcUnits, [dst.chainId]: dstUnits }, wei: { [src.chainId]: srcWei, [dst.chainId]: dstWei }, inTokenOut } },
    }));
  }
  };

  /** Across: swap to WETH or USDC, deposit into the origin SpokePool, a relayer fills the destination, swap to tokenOut. */
  const planAcross = async (): Promise<void> => {
    const options = input.across;
    if (!options) return;
    const a = ACROSS_CHAINS[from.chainId], b = ACROSS_CHAINS[to.chainId];
    const refuse = (code: CrosschainReasonCode, asset?: AcrossAsset) => { rejections.push({ code, provider: "across", ...(asset ? { asset } : {}) }); };
    if (!a || !b) return refuse("CROSSCHAIN_BRIDGE_UNSUPPORTED");
    try { await twice(() => Promise.all([verifyAcrossChain(a, readers), verifyAcrossChain(b, readers)])); } catch { return refuse("CROSSCHAIN_IDENTITY_FAILED"); }
    const readQuote = options.quote ?? liveAcrossQuoteReader();
    const srcGasPrice = await gasWeiOf(a.chainId, a.rpcs), dstGasPrice = await gasWeiOf(b.chainId, b.rpcs);
    for (const asset of ["WETH", "USDC"] as const) {
      if (!a.tokens[asset] || !b.tokens[asset]) continue;
      const bridgeSrc = acrossTokenAddress(a, asset), bridgeDst = acrossTokenAddress(b, asset);
      const srcSwap = tokenIn !== bridgeSrc, dstSwap = tokenOut !== bridgeDst;
      // A WETH route pays the recipient in native ETH, so no destination swap can follow it: the USDC route covers those requests.
      if (ACROSS_DELIVERS_NATIVE[asset] && dstSwap) continue;
      if ((srcSwap && !V2_EXECUTION_CHAIN_IDS.includes(a.chainId)) || (dstSwap && !V2_EXECUTION_CHAIN_IDS.includes(b.chainId))) { refuse("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED", asset); continue; }
      let sourceRoute: UnifiedRoute | null = null;
      if (srcSwap) {
        sourceRoute = (await routesOn(a.chainId, tokenIn, bridgeSrc, from.amount))[0] ?? null;
        if (!sourceRoute) { refuse("CROSSCHAIN_NO_SOURCE_ROUTE", asset); continue; }
      }
      const depositExpected = sourceRoute ? sourceRoute.amountOut : from.amount;
      const depositMin = sourceRoute ? applySlippage(depositExpected, slippageBps) : from.amount;
      if (depositMin <= 0n) { refuse("CROSSCHAIN_AMOUNT_TOO_SMALL", asset); continue; }
      // The fee is read at the expected deposit and, when a swap comes first, at its minimum too.
      let quote: AcrossQuote, quoteMin: AcrossQuote;
      try {
        quote = await readQuote({ from: a, to: b, asset, amount: depositExpected });
        quoteMin = depositMin === depositExpected ? quote : await readQuote({ from: a, to: b, asset, amount: depositMin });
      } catch (error) {
        const code = (error as Error)?.message;
        refuse(code === "ACROSS_AMOUNT_TOO_LOW" || code === "ACROSS_AMOUNT_OUT_OF_RANGE" ? code : "ACROSS_FEE_UNAVAILABLE", asset);
        continue;
      }
      // A relayer delivers exactly outputAmount, so the destination swap's input is firm. The minimum
      // applies the user's slippage to the fee a fresh quote may move to at execution.
      const outputExpected = quote.outputAmount;
      const minOutput = applySlippage(quoteMin.outputAmount, slippageBps);
      if (minOutput <= 0n) { refuse("CROSSCHAIN_AMOUNT_TOO_SMALL", asset); continue; }
      let destinationRoute: UnifiedRoute | null = null, destMin: UnifiedRoute | null = null;
      if (dstSwap) {
        void routesOn(b.chainId, bridgeDst, tokenOut, minOutput, outputToAccount); // searched alongside the expected amount
        destinationRoute = (await routesOn(b.chainId, bridgeDst, tokenOut, outputExpected, outputToAccount))[0] ?? null;
        if (!destinationRoute) { refuse("CROSSCHAIN_NO_DESTINATION_ROUTE", asset); continue; }
        const atMin = await routesOn(b.chainId, bridgeDst, tokenOut, minOutput, outputToAccount);
        destMin = atMin.find(r => r.id === destinationRoute!.id) ?? atMin[0] ?? null;
        if (!destMin) { refuse("CROSSCHAIN_NO_DESTINATION_ROUTE", asset); continue; }
      }
      const expectedOut = destinationRoute ? destinationRoute.amountOut : outputExpected;
      const minOut = destMin ? applySlippage(destMin.amountOut, slippageBps) : minOutput;

      const srcUnits = wrapUnits + (sourceRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(sourceRoute) : 0n) + CROSSCHAIN_GAS_UNITS.approve + CROSSCHAIN_GAS_UNITS.acrossDeposit;
      const dstUnits = destinationRoute ? CROSSCHAIN_GAS_UNITS.approve + routeGasUnits(destinationRoute) : 0n;
      const srcWei = srcGasPrice === null ? null : srcUnits * srcGasPrice, dstWei = dstUnits === 0n ? 0n : dstGasPrice === null ? null : dstUnits * dstGasPrice;
      let inTokenOut: bigint | null = null;
      if (srcWei !== null && dstWei !== null) {
        // Source gas goes through the bridged token on the origin chain, then to tokenOut at the quote's own rate; destination gas goes straight to tokenOut.
        const [srcInBridge, dstInOut] = await Promise.all([nativeToToken(a.chainId, bridgeSrc, srcWei), dstWei === 0n ? Promise.resolve(0n) : nativeToToken(b.chainId, tokenOut, dstWei)]);
        if (srcInBridge !== null && dstInOut !== null) inTokenOut = (srcInBridge * expectedOut) / outputExpected + dstInOut;
      }
      const steps: CrosschainStepSummary[] = [];
      if (sourceRoute) steps.push({ kind: "source-swap", chainId: a.chainId, approvals: swapApprovals(sourceRoute), signatures: swapSignatures(sourceRoute) });
      steps.push({ kind: "across-deposit", chainId: a.chainId, approvals: 1, signatures: approvalStepSignatures }, { kind: "across-fill", chainId: b.chainId, approvals: 0, signatures: 0 });
      if (destinationRoute) steps.push({ kind: "destination-swap", chainId: b.chainId, approvals: swapApprovals(destinationRoute), signatures: swapSignatures(destinationRoute) });
      out.push(withWrap({
        id: `ac:${asset.toLowerCase()}:${sourceRoute?.id ?? "direct"}>${destinationRoute?.id ?? "direct"}`, kind: "across", speed: null, sourceRoute, destinationRoute, steps,
        estimatedSeconds: Math.max(5, quote.estimatedFillTimeSec) + CROSSCHAIN_TIME_ESTIMATE_SECONDS.perSwap * ((sourceRoute ? 1 : 0) + (destinationRoute ? 1 : 0)),
        stages: {
          sourceSwap: sourceRoute ? { amountIn: from.amount, expectedOut: depositExpected, minOut: depositMin } : null,
          burn: null,
          destinationSwap: destinationRoute && destMin ? { amountInExpected: outputExpected, amountInMin: minOutput, expectedOut: destinationRoute.amountOut, minOut } : null,
          across: { asset, deliversNative: ACROSS_DELIVERS_NATIVE[asset], sourceToken: bridgeSrc, destinationToken: bridgeDst, amount: depositExpected, minAmount: depositMin, outputAmount: outputExpected, minOutput, quoteTimestamp: quote.quoteTimestamp, fillDeadline: quote.fillDeadline },
        },
        expectedOut, minOut,
        fees: {
          sourcePoolFeeBps: sourceRoute ? routePoolFeeBps(sourceRoute) : null, destinationPoolFeeBps: destinationRoute ? routePoolFeeBps(destinationRoute) : null, circleExpected: 0n, circleMax: 0n,
          across: { asset, totalRelayFee: quote.totalRelayFee, lpFee: quote.lpFee, relayerFee: quote.relayerFee },
          gas: { priced: inTokenOut !== null, units: { [a.chainId]: srcUnits, [b.chainId]: dstUnits }, wei: { [a.chainId]: srcWei, [b.chainId]: dstWei }, inTokenOut },
        },
      }));
    }
  };

  await planCctp();
  await planAcross();
  if (!out.length && !rejections.length) rejections.push({ code: "CROSSCHAIN_NO_ROUTE" });
  return done(out);
}

type CandidateDraft = Omit<CrosschainCandidate, "signatures" | "netOut" | "gasNotPriced">;
function candidate(draft: CandidateDraft): CrosschainCandidate {
  const byChain: Record<number, number> = {};
  let total = 0;
  for (const s of draft.steps) { byChain[s.chainId] = (byChain[s.chainId] ?? 0) + s.signatures; total += s.signatures; }
  const gas = draft.fees.gas;
  return { ...draft, signatures: { byChain, total }, netOut: draft.expectedOut - (gas.inTokenOut ?? 0n), gasNotPriced: !gas.priced };
}

/** Best first: higher net output, then fewer signatures, then faster, then id (a stable total order). */
export function compareCandidates(x: CrosschainCandidate, y: CrosschainCandidate): number {
  if (x.netOut !== y.netOut) return x.netOut > y.netOut ? -1 : 1;
  if (x.signatures.total !== y.signatures.total) return x.signatures.total - y.signatures.total;
  if (x.estimatedSeconds !== y.estimatedSeconds) return x.estimatedSeconds - y.estimatedSeconds;
  return x.id < y.id ? -1 : x.id > y.id ? 1 : 0;
}
/** A candidate receiving at most this much less than the best (in basis points) counts as "about the same". */
export const CROSSCHAIN_NEAR_BEST_BPS = 10n;

/**
 * Best first. The fastest candidate within CROSSCHAIN_NEAR_BEST_BPS (0.1%) of the best net output
 * leads, so a 20-minute route does not top one that is seconds long for a few hundredths of a
 * percent; the rest follow compareCandidates. Only amount and time decide the order.
 */
export function rankCandidates(list: readonly CrosschainCandidate[]): CrosschainCandidate[] {
  const sorted = [...list].sort(compareCandidates);
  if (sorted.length < 2) return sorted;
  const best = sorted[0].netOut;
  const near = sorted.filter(c => c.netOut * 10_000n >= best * (10_000n - CROSSCHAIN_NEAR_BEST_BPS));
  const lead = near.reduce((a, c) => (c.estimatedSeconds < a.estimatedSeconds ? c : a));
  return [lead, ...sorted.filter(c => c !== lead)];
}
const rank = rankCandidates;

/** Runs a check once more when it fails: a busy host must not drop a bridge from one search and not the next. A real mismatch fails both times. */
const twice = async <T>(check: () => Promise<T>): Promise<T> => { try { return await check(); } catch { return await check(); } };

/** A route that lands within this many seconds is practical; CCTP standard (about 20 minutes) is not. */
export const CROSSCHAIN_PRACTICAL_SECONDS = 300;

/**
 * The routes to offer: those that land within CROSSCHAIN_PRACTICAL_SECONDS, in their order. Slower
 * routes are offered only when nothing faster exists. Resuming a transfer must use the full plan.
 */
export function practicalCandidates(plan: CrosschainPlan): CrosschainPlan {
  const quick = plan.candidates.filter(c => c.estimatedSeconds <= CROSSCHAIN_PRACTICAL_SECONDS);
  return quick.length ? { ...plan, candidates: quick } : plan;
}

// ---- Step builders ----

export type StepCall = { to: string; data: string; value: bigint };
export type StepApproval = StepCall & { token: string; spender: string; amount: bigint };
/** A Permit2 allowance (V4): Permit2.approve(token, spender, amount, expiration), sent after `approval` and before `calls`. */
export type StepPermit = StepCall & { token: string; spender: string; amount: bigint; expiration: number };
/**
 * `approval`/`permit` belong to one swap. A cross-venue split has several swaps: `calls` holds one swap per leg, in leg order, and `approvals`
 * / `permits` hold one exact allowance per spender (the summed amount of the legs that use it), none of them in `approval`/`permit`.
 */
export type BuiltStep<P> = { chainId: number; calls: StepCall[]; approval?: StepApproval; permit?: StepPermit; approvals?: StepApproval[]; permits?: StepPermit[]; expectedOut: bigint; minOut: bigint; plan: P };
/** The legs of a built split: each leg is a whole swap step of its own (own router, own approval, own amountOutMin), built exactly as planned. */
export type XSplitSwapPlan = { chainId: number; /** First leg built; earlier ones were sent by an earlier run. */ legsFrom: number; legs: { route: XSplitLegRoute; step: BuiltStep<SwapStepPlan> }[]; expectedOut: bigint; amountOutMin: bigint; partialFillPossible: true };
export type SwapStepPlan = { kind: "v2"; plan: V2RoutePlan } | { kind: "v3"; plan: V3SwapPlan } | { kind: "v3split"; plan: V3SplitSwapPlan } | { kind: "solidly"; plan: SolidlySwapPlan } | { kind: "woofi"; plan: WoofiSwapPlan } | { kind: "dodo"; plan: DodoSwapPlan } | { kind: "psm"; plan: PsmSwapPlan } | { kind: "v4"; plan: V4SwapPlan } | { kind: "lb"; plan: LbSwapPlan } | { kind: "blackhole"; plan: BlackholeSwapPlan } | { kind: "clamm"; plan: ClammSwapPlan } | { kind: "curve"; plan: CurveSwapPlan } | { kind: "xsplit"; plan: XSplitSwapPlan } | { kind: "none" };

export type SwapStepInput = { chainId: number; tokenIn: string; tokenOut: string; amountIn: bigint; /** Receives the swap output. */ recipient: string; slippageBps?: number; nowSeconds: number; readers: V2Readers; v2Markets: readonly V2MarketSpec[]; v3Venues: readonly V3VenueSpec[]; /** Solidly-style venues, searched with the others; omitted, none. */ solidlyVenues?: readonly SolidlyVenueSpec[]; /** WOOFi venues, searched with the others; omitted, none. */ woofiVenues?: readonly WoofiVenueSpec[]; /** Sky/Maker LitePSM venues, searched with the others; omitted, none. */ psmVenues?: readonly PsmVenueSpec[]; /** DODO V2 venues; searched only when `sender` is given and is the recipient (the proxy pays its sender). */ dodoVenues?: readonly DodoVenueSpec[]; /** Uniswap V4 venues, searched with the others; omitted, none. */ v4Venues?: readonly V4VenueSpec[]; /** LFJ Liquidity Book venues, searched with the others; omitted, none. */ lbVenues?: readonly LbVenueSpec[]; /** Blackhole v2 venues, searched with the others; omitted, none. */ blackholeVenues?: readonly BlackholeVenueSpec[]; clammVenues?: readonly ClammVenueSpec[]; /** Curve pools; searched only when `sender` is given and is the recipient (the pool pays msg.sender). */ curveVenues?: readonly CurveVenueSpec[]; /** The account that signs this swap. */ sender?: string; /** A route from planning to build and re-prove; omitted, the best route is quoted afresh. */ route?: UnifiedRoute; /** With `route`: build exactly that route, without searching again (a leg of a split, whose pools were already chosen). */ trustedRoute?: boolean; /** A split only: the first leg to build (the ones before it were already sent). */ legsFrom?: number };

/** The tokens a planned route passes through besides its two ends. */
function plannedMiddles(route: UnifiedRoute, tokenIn: string, tokenOut: string): string[] {
  const paths = route.kind === "xsplit" ? route.planner.legs.flatMap(l => [l.route.kind === "v2" ? l.route.quote.path : l.route.planner.path]) : route.kind === "v3split" ? route.planner.legs.map(l => l.path) : route.kind === "v2" ? [route.quote.path] : [route.planner.path];
  return [...new Set(paths.flat().map(norm))].filter(t => t !== tokenIn && t !== tokenOut);
}

/** Re-quotes on `amountIn`, builds the plan with the existing builders, revalidates it and returns the call(s). */
export async function buildSwapStep(input: SwapStepInput): Promise<BuiltStep<SwapStepPlan>> {
  const slippageBps = input.slippageBps ?? CROSSCHAIN_DEFAULT_SLIPPAGE_BPS;
  checkSlippage(slippageBps);
  if (typeof input.amountIn !== "bigint" || input.amountIn <= 0n) bad();
  if (!V2_EXECUTION_CHAIN_IDS.includes(input.chainId)) throw new Error("CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED");
  const tokenIn = norm(input.tokenIn), tokenOut = norm(input.tokenOut), recipient = norm(input.recipient);
  const solidlyVenues = input.solidlyVenues ?? [], woofiVenues = input.woofiVenues ?? [];
  const dodoVenues = input.dodoVenues ?? [];
  const psmVenues = input.psmVenues ?? [];
  const v4Venues = input.v4Venues ?? [];
  const more: MoreVenues = { lb: input.lbVenues ?? [], blackhole: input.blackholeVenues ?? [], clamm: input.clammVenues ?? [], curve: input.sender !== undefined && norm(input.sender) === recipient ? input.curveVenues ?? [] : [] };
  // A pool key the planner took from a route finder is not on the venue's tier list, so the route's own key is offered to the fresh search (it still passes the hook rule and the state check).
  const v4Named = input.route?.kind === "v4" ? [input.route.planner.key] : [];
  const sender = input.sender === undefined ? null : norm(input.sender);
  // A planned DODO route is re-quoted in its own pools (each still checked against the factory registry), so it can be found again however many pools the pair has.
  const plannedPools = input.route?.kind === "dodo" ? input.route.planner.legs.map(l => l.pool) : undefined;
  const dodo = dodoVenues.length && sender !== null && sender === recipient ? { venues: dodoVenues, trader: sender, ...(plannedPools ? { pools: plannedPools } : {}) } : undefined;
  // The fresh quote searches the middle tokens the planned route went through (a route hint may have named
  // one that the market list does not), so the planned path can be rebuilt. A route the user was shown is
  // built as shown or not at all: if the fresh quote no longer lists it (a pool lost liquidity, a spacing
  // stopped quoting), the build is refused and the caller plans again, never swapped for another path.
  const planned = input.route;
  if (planned?.kind === "xsplit") return buildXSplitStep(input, planned, slippageBps);
  const routes = input.trustedRoute && planned ? [planned] : await bestRoute(input.v2Markets, input.v3Venues, tokenIn, tokenOut, input.amountIn, input.readers, input.chainId, planned ? plannedMiddles(planned, tokenIn, tokenOut) : [], solidlyVenues, false, woofiVenues, dodo, psmVenues, v4Venues, v4Named, more);
  if (!routes.length) throw new Error("CROSSCHAIN_NO_ROUTE");
  const route = planned ? routes.find(r => r.id === planned.id) : routes[0];
  if (!route) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
  // A V4 route is a pool key: the id carries only the start of the pool id, so the whole pool id must be the planned one.
  if (planned?.kind === "v4" && (route.kind !== "v4" || route.planner.poolId !== planned.planner.poolId)) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
  const { amountIn, readers, nowSeconds } = input;
  if (route.planner.kind === "v2") {
    const ids = route.planner.marketIds;
    const legs = ids.map(mid => input.v2Markets.find(m => m.id === mid && m.chainId === input.chainId));
    if (legs.some(l => !l)) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    const plan = await buildV2RoutePlan({ legs: legs as V2MarketSpec[], tokenIn, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateV2RoutePlan(plan, readers);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "v2", plan } };
  }
  if (route.planner.kind === "solidly") {
    const planner = route.planner;
    // The id already names every leg's tickSpacing (cl200-cl100), but the legs are compared too: the pools built are exactly the pools planned.
    if (planned && planned.planner.kind === "solidly") {
      const was = planned.planner.routes, now = planner.routes;
      if (was.length !== now.length || was.some((l, i) => l.from.toLowerCase() !== now[i].from.toLowerCase() || l.to.toLowerCase() !== now[i].to.toLowerCase() || l.stable !== now[i].stable || l.factory.toLowerCase() !== now[i].factory.toLowerCase() || l.tickSpacing !== now[i].tickSpacing)) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue = solidlyVenues.find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Approves exactly amountIn to the router that the route needs (the classic Router or the Slipstream SwapRouter), then re-proves every pool at a fresh agreed block.
    const plan = await buildSolidlySwapPlan({ venue, routes: planner.routes, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateSolidlySwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "solidly", plan } };
  }
  if (route.planner.kind === "woofi") {
    const planner = route.planner;
    const venue = woofiVenues.find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Approves exactly amountIn to WooRouterV2 (rebateTo is the zero address), then re-proves router, pool, oracle and quote at a fresh agreed block.
    const plan = await buildWoofiSwapPlan({ venue, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateWoofiSwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "woofi", plan } };
  }
  if (route.planner.kind === "lb") {
    const planner = route.planner;
    // The id names every hop's binStep and version, but the legs are compared too: the pools built are exactly the pools planned.
    if (planned && planned.planner.kind === "lb") {
      const was = planned.planner.legs, now = planner.legs;
      if (was.length !== now.length || was.some((l, i) => l.pair.toLowerCase() !== now[i].pair.toLowerCase() || l.binStep !== now[i].binStep || l.version !== now[i].version || l.from.toLowerCase() !== now[i].from.toLowerCase() || l.to.toLowerCase() !== now[i].to.toLowerCase())) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue = (input.lbVenues ?? []).find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Approves exactly amountIn to the LBRouter (Path of binStep, version and token per hop), then re-proves router linkage, every pool and the quote at a fresh agreed block.
    const plan = await buildLbSwapPlan({ venue, legs: planner.legs, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateLbSwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "lb", plan } };
  }
  if (route.planner.kind === "blackhole") {
    const planner = route.planner;
    // The id names venue and pool kind, but the pool address is compared too: the pool that receives the user's tokens is exactly the planned one.
    if (planned && planned.planner.kind === "blackhole" && planned.planner.pair.toLowerCase() !== planner.pair.toLowerCase()) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    const venue = (input.blackholeVenues ?? []).find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Approves exactly amountIn to RouterV2 (route: pair, from, to, stable, concentrated=false, receiver=recipient), then re-proves router, factory, helper, pool and quote at a fresh agreed block.
    const plan = await buildBlackholeSwapPlan({ venue, stable: planner.stable, pair: planner.pair, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateBlackholeSwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "blackhole", plan } };
  }
  if (route.planner.kind === "clamm") {
    const planner = route.planner;
    // The id names every hop's fee or tickSpacing, but the legs are compared too: the pools built are exactly the pools planned.
    if (planned && planned.planner.kind === "clamm") {
      const was = planned.planner.legs, now = planner.legs;
      if (was.length !== now.length || was.some((l, i) => l.pool.toLowerCase() !== now[i].pool.toLowerCase() || l.param !== now[i].param || l.from.toLowerCase() !== now[i].from.toLowerCase() || l.to.toLowerCase() !== now[i].to.toLowerCase())) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue = (input.clammVenues ?? []).find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Approves exactly amountIn to the venue's router (which pays the recipient directly), then re-proves router linkage, every pool and the quote at a fresh agreed block.
    const plan = await buildClammSwapPlan({ venue, legs: planner.legs, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateClammSwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "clamm", plan } };
  }
  if (route.planner.kind === "curve") {
    const planner = route.planner;
    // The id names venue and pool, but the pool address is compared too: the pool that receives the user's tokens is exactly the planned one.
    if (planned && planned.planner.kind === "curve" && planned.planner.pool.toLowerCase() !== planner.pool.toLowerCase()) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    const venue = (input.curveVenues ?? []).find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue || sender === null) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Approves exactly amountIn to the pool itself, then exchange(i, j, dx, min_dy) (the pool pays the sender); the registry listing, the pool's coins and its own quote are re-proved at a fresh agreed block.
    const plan = await buildCurveSwapPlan({ venue, pool: planner.pool, tokenIn, tokenOut, amountIn, slippageBps, recipient, sender, readers, expect: { i: planner.i, j: planner.j, underlying: planner.underlying, family: planner.family } });
    await revalidateCurveSwapPlan(plan, readers);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "curve", plan } };
  }
  if (route.planner.kind === "v4") {
    const planner = route.planner;
    const venue = v4Venues.find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Two exact allowances (token to Permit2, Permit2 to the UniversalRouter until the deadline), then the swap; the pool and quote are re-proved at a fresh agreed block.
    const plan = await buildV4SwapPlan({ venue, key: planner.key, tokenIn, tokenOut, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidateV4SwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), permit: { ...plan.permit }, expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "v4", plan } };
  }
  if (route.planner.kind === "dodo") {
    const planner = route.planner;
    const venue = dodoVenues.find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue || sender === null) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // One approval of exactly amountIn to DODOApprove, one dodoSwapV2TokenToToken to the proxy (no broker fee, output to the sender); every pool is re-proved against the factory registry at a fresh agreed block.
    const plan = await buildDodoSwapPlan({ venue, legs: planner.legs, amountIn, slippageBps, recipient, sender, nowSeconds, readers });
    await revalidateDodoSwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "dodo", plan } };
  }
  if (route.planner.kind === "psm") {
    const planner = route.planner;
    // The id names venue and direction, but the venue and the leg are compared too: the PSM and pair built are exactly those planned.
    if (planned && planned.planner.kind === "psm") {
      const was = planned.planner;
      if (was.venueId !== planner.venueId || was.leg.from.toLowerCase() !== planner.leg.from.toLowerCase() || was.leg.to.toLowerCase() !== planner.leg.to.toLowerCase()) throw new Error("CROSSCHAIN_ROUTE_CHANGED");
    }
    const venue = psmVenues.find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // Approves exactly what the PSM takes (the USDC, or the DAI/USDS the fee-adjusted buy costs) and re-proves tin/tout, the DAI buffer and the pocket at a fresh agreed block.
    const plan = await buildPsmSwapPlan({ venue, leg: planner.leg, amountIn, slippageBps, recipient, nowSeconds, readers });
    await revalidatePsmSwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "psm", plan } };
  }
  if (route.planner.kind === "v3split") {
    const planner = route.planner;
    const venue = input.v3Venues.find(v => v.id === planner.venueId && v.chainId === input.chainId);
    if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
    // One approval of the total and one multicall; each leg is re-proved at a fresh block before the call is returned.
    const plan = await buildV3SplitSwapPlan({ venue, legs: planner.legs, slippageBps, recipient, nowSeconds, readers });
    await revalidateV3SplitSwapPlan(plan, readers, nowSeconds);
    return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "v3split", plan } };
  }
  const { venueId, path, fees } = route.planner;
  const venue = input.v3Venues.find(v => v.id === venueId && v.chainId === input.chainId);
  if (!venue) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
  const plan = await buildV3SwapPlan({ venue, path, fees, amountIn, slippageBps, recipient, nowSeconds, readers });
  await revalidateV3SwapPlan(plan, readers, nowSeconds);
  return { chainId: plan.chainId, calls: [{ to: plan.swap.to, data: plan.swap.data, value: 0n }], approval: approvalCall(plan.approval.token, plan.approval.spender, plan.approval.amount), expectedOut: plan.expectedOut, minOut: plan.amountOutMin, plan: { kind: "v3", plan } };
}

/** What a venue's own builder says when the pool it was asked for is no longer what it was planned to be. */
const LEG_GONE = /(?:_POOL_NOT_FOUND|_IDENTITY_MISMATCH|_POOL_NOT_REGISTERED|_ROUTE_INVALID|_QUOTE_REJECTED|ORACLE_STALE|POOL_PAUSED)$/;

/** The pools a built swap goes through, as its own plan names them. */
function builtPools(step: SwapStepPlan): string[] | null {
  switch (step.kind) {
    case "v2": return step.plan.route.legs.map(l => l.pair.toLowerCase());
    case "v4": return [step.plan.route.poolId.toLowerCase()];
    case "v3": case "v3split": case "solidly": case "woofi": case "dodo": case "lb": case "blackhole": case "clamm": case "curve": return step.plan.route.pools.map(p => p.toLowerCase());
    default: return null;
  }
}

/**
 * Builds a planned cross-venue split exactly as planned or refuses it with CROSSCHAIN_ROUTE_CHANGED: the same legs (same pools, same
 * amounts), each rebuilt on its own through its own venue's builder at a fresh agreed block with its own amountOutMin. There is no search
 * and no substitution: a leg whose pool is gone or changed, a leg count or amount that is not the planned one, or a built pool that is not
 * the planned pool all refuse the whole split (the caller plans again). The allowances are one per spender, exactly the summed amount of
 * the legs that use it, and each swap is its own call: nothing here moves funds through a contract of ours.
 */
async function buildXSplitStep(input: SwapStepInput, planned: UnifiedXSplitRoute, slippageBps: number): Promise<BuiltStep<SwapStepPlan>> {
  const changed = () => new Error("CROSSCHAIN_ROUTE_CHANGED");
  const tokenIn = norm(input.tokenIn), tokenOut = norm(input.tokenOut), recipient = norm(input.recipient);
  const legs = planned.planner.legs;
  const from = input.legsFrom ?? 0;
  if (legs.length < 2 || legs.length > XSPLIT_MAX_LEGS || !Number.isInteger(from) || from < 0 || from >= legs.length) throw changed();
  if (norm(planned.tokenIn) !== tokenIn || norm(planned.tokenOut) !== tokenOut || planned.amountIn !== input.amountIn || planned.chainId !== input.chainId) throw changed();
  if (legs.reduce((s, l) => s + l.amountIn, 0n) !== planned.amountIn || legs.some(l => l.amountIn <= 0n || l.route.amountIn !== l.amountIn || norm(l.route.tokenIn) !== tokenIn || norm(l.route.tokenOut) !== tokenOut)) throw changed();
  const flat = legs.flatMap(l => legPools(l.route));
  if (new Set(flat).size !== flat.length) throw changed();
  const sender = input.sender === undefined ? null : norm(input.sender);
  if (legs.some(l => l.route.kind === "dodo" || l.route.kind === "curve") && (sender === null || sender !== recipient)) throw new Error("CROSSCHAIN_ROUTE_UNKNOWN");
  const todo = legs.slice(from);
  const steps = await Promise.all(todo.map(async leg => {
    let step: BuiltStep<SwapStepPlan>;
    try { step = await buildSwapStep({ ...input, amountIn: leg.amountIn, route: leg.route, trustedRoute: true, slippageBps }); }
    catch (error) { throw error instanceof Error && LEG_GONE.test(error.message) ? changed() : error; }
    const pools = builtPools(step.plan), want = legPools(leg.route);
    if (!pools || pools.length !== want.length || pools.some((p, i) => p !== want[i])) throw changed();
    if (step.calls.length !== 1 || !step.approval) throw changed();
    return { route: leg.route, step };
  }));
  // One allowance per spender for exactly what its legs spend; a Permit2 allowance per router, likewise.
  const approvals = new Map<string, StepApproval>(), permits = new Map<string, StepPermit>();
  for (const { step } of steps) {
    const a = step.approval!, key = `${a.token.toLowerCase()}|${a.spender.toLowerCase()}`;
    const have = approvals.get(key);
    approvals.set(key, approvalCall(a.token, a.spender, (have?.amount ?? 0n) + a.amount));
    const p = step.permit;
    if (p) {
      const pk = `${p.token.toLowerCase()}|${p.spender.toLowerCase()}`, hp = permits.get(pk);
      const amount = (hp?.amount ?? 0n) + p.amount, expiration = Math.max(hp?.expiration ?? 0, p.expiration);
      permits.set(pk, { to: V4_PERMIT2, data: v4PermitApproveData(p.token, p.spender, amount, expiration), value: 0n, token: p.token, spender: p.spender, amount, expiration });
    }
  }
  const expectedOut = steps.reduce((s, x) => s + x.step.expectedOut, 0n), minOut = steps.reduce((s, x) => s + x.step.minOut, 0n);
  return {
    chainId: input.chainId, calls: steps.map(x => x.step.calls[0]), approvals: [...approvals.values()], ...(permits.size ? { permits: [...permits.values()] } : {}), expectedOut, minOut,
    plan: { kind: "xsplit", plan: { chainId: input.chainId, legsFrom: from, legs: steps, expectedOut, amountOutMin: minOut, partialFillPossible: true } },
  };
}

/** Step 1 (skipped when tokenIn is already USDC): swap tokenIn for the source chain's USDC into the user's own account. */
export function buildSourceSwapStep(input: { chainId: number; tokenIn: string; amountIn: bigint; account: string; slippageBps?: number; nowSeconds: number; readers: V2Readers; v2Markets: readonly V2MarketSpec[]; v3Venues: readonly V3VenueSpec[]; solidlyVenues?: readonly SolidlyVenueSpec[]; woofiVenues?: readonly WoofiVenueSpec[]; dodoVenues?: readonly DodoVenueSpec[]; psmVenues?: readonly PsmVenueSpec[]; v4Venues?: readonly V4VenueSpec[]; lbVenues?: readonly LbVenueSpec[]; blackholeVenues?: readonly BlackholeVenueSpec[]; clammVenues?: readonly ClammVenueSpec[]; curveVenues?: readonly CurveVenueSpec[]; route?: UnifiedRoute; /** The token the next bridge carries (Across: WETH or USDC); default is the chain's CCTP USDC. */ bridgeToken?: string }): Promise<BuiltStep<SwapStepPlan>> {
  const token = input.bridgeToken ?? CCTP_V2_CHAINS[input.chainId]?.usdc;
  if (!token) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  return buildSwapStep({ ...input, tokenOut: token, recipient: input.account, sender: input.account });
}

/** Step 2: approve and burn exactly `amount` USDC (the actual source-swap output, read from the balance delta). */
export async function buildBurnStep(input: { from: CctpV2Chain; to: CctpV2Chain; amount: bigint; account: string; mintRecipient: string; speed: CctpSpeed; fees: CctpFees; nowSeconds?: number; readers: V2Readers }): Promise<BuiltStep<CctpBurnPlan>> {
  const plan = await buildCctpBurnPlan({ from: input.from, to: input.to, amount: input.amount, recipient: input.mintRecipient, burner: input.account, speed: input.speed, nowSeconds: input.nowSeconds, readers: input.readers, fees: input.fees });
  return {
    chainId: plan.sourceChainId,
    calls: [{ to: plan.burn.to, data: plan.burn.data, value: 0n }],
    approval: { to: plan.approval.to, data: plan.approval.data, value: 0n, token: plan.approval.to, spender: plan.approval.spender, amount: plan.approval.amount },
    expectedOut: plan.amount - expectedCircleFee(plan.amount, plan.speed, input.fees), minOut: plan.minReceived, plan,
  };
}

/** Step 3: after Iris attests, verify the message against the burn plan and build the destination receive. The minted amount is exact: amount minus the fee the message states. */
export async function buildMintStep(input: { to: CctpV2Chain; burnPlan: CctpBurnPlan; attested: Pick<CctpAttestation, "message" | "attestation">; readers: V2Readers }): Promise<BuiltStep<CctpMintPlan>> {
  const plan = await buildCctpMintPlan({ to: input.to, message: input.attested.message, attestation: input.attested.attestation, readers: input.readers, plan: input.burnPlan });
  return { chainId: plan.chainId, calls: [{ to: plan.mint.to, data: plan.mint.data, value: 0n }], expectedOut: plan.expectedMinted, minOut: plan.expectedMinted, plan };
}

/** Sums the USDC the mint transaction created for `holder`: Transfer(0x0 -> holder) logs of the USDC contract. Use it, or a balance delta, as the destination swap's input. */
export function usdcMintedFromLogs(logs: ReadonlyArray<{ address: string; topics: readonly string[]; data: string }>, usdc: string, holder: string): bigint {
  const token = norm(usdc), to = "0x" + "0".repeat(24) + norm(holder).slice(2);
  let total = 0n;
  for (const l of logs) {
    if (l.address.toLowerCase() !== token || l.topics.length !== 3 || l.topics[0].toLowerCase() !== TRANSFER_TOPIC || l.topics[1].toLowerCase() !== ZERO_TOPIC || l.topics[2].toLowerCase() !== to) continue;
    if (!/^0x[0-9a-f]{64}$/i.test(l.data)) throw new Error("CROSSCHAIN_INPUT_INVALID");
    total += BigInt(l.data);
  }
  return total;
}

/**
 * Step 4 (skipped when tokenOut is USDC; then an empty step returns the amount unchanged): re-quotes
 * on the ACTUAL minted amount, re-applies slippage, builds and revalidates the swap into `recipient`.
 */
export async function buildDestinationSwapStep(input: { chainId: number; tokenOut: string; mintedAmount: bigint; recipient: string; slippageBps?: number; nowSeconds: number; readers: V2Readers; v2Markets: readonly V2MarketSpec[]; v3Venues: readonly V3VenueSpec[]; solidlyVenues?: readonly SolidlyVenueSpec[]; woofiVenues?: readonly WoofiVenueSpec[]; dodoVenues?: readonly DodoVenueSpec[]; psmVenues?: readonly PsmVenueSpec[]; v4Venues?: readonly V4VenueSpec[]; lbVenues?: readonly LbVenueSpec[]; blackholeVenues?: readonly BlackholeVenueSpec[]; clammVenues?: readonly ClammVenueSpec[]; curveVenues?: readonly CurveVenueSpec[]; /** The account that signs the swap; DODO and Curve are used only when it is also the recipient. */ sender?: string; route?: UnifiedRoute; /** The token the bridge delivered (Across: WETH or USDC); default is the chain's CCTP USDC. */ bridgeToken?: string }): Promise<BuiltStep<SwapStepPlan>> {
  const bridged = input.bridgeToken ?? CCTP_V2_CHAINS[input.chainId]?.usdc;
  if (!bridged) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  if (typeof input.mintedAmount !== "bigint" || input.mintedAmount <= 0n) bad();
  if (norm(input.tokenOut) === norm(bridged)) return { chainId: input.chainId, calls: [], expectedOut: input.mintedAmount, minOut: input.mintedAmount, plan: { kind: "none" } };
  return buildSwapStep({ chainId: input.chainId, tokenIn: bridged, tokenOut: input.tokenOut, amountIn: input.mintedAmount, recipient: input.recipient, slippageBps: input.slippageBps, nowSeconds: input.nowSeconds, readers: input.readers, v2Markets: input.v2Markets, v3Venues: input.v3Venues, solidlyVenues: input.solidlyVenues, woofiVenues: input.woofiVenues, dodoVenues: input.dodoVenues, psmVenues: input.psmVenues, v4Venues: input.v4Venues, lbVenues: input.lbVenues, blackholeVenues: input.blackholeVenues, clammVenues: input.clammVenues, curveVenues: input.curveVenues, sender: input.sender, route: input.route });
}

/**
 * Across step 2: approve exactly `amount` of the bridged token and deposit it into the origin
 * SpokePool. `quote` must be a fresh read for exactly this amount (the runner reads it right before
 * building); the deposit signs outputAmount = amount minus the quoted fee. Nothing is sent from here.
 */
export async function buildAcrossDepositStep(input: { from: AcrossChain; to: AcrossChain; asset: AcrossAsset; amount: bigint; account: string; recipient: string; quote: AcrossQuote; readers: V2Readers }): Promise<BuiltStep<AcrossDepositPlan>> {
  const plan = await buildAcrossDepositPlan(input);
  return {
    chainId: plan.originChainId,
    calls: [{ to: plan.deposit.to, data: plan.deposit.data, value: 0n }],
    approval: { to: plan.approval.to, data: plan.approval.data, value: 0n, token: plan.approval.to, spender: plan.approval.spender, amount: plan.approval.amount },
    expectedOut: plan.outputAmount, minOut: plan.minReceived, plan,
  };
}

/** Where the bridged token must land: the recipient directly when tokenOut is that token, else the user's own account that signs the destination swap. */
export const acrossRecipientFor = (request: Pick<CrosschainRequest, "toChainId" | "tokenOut" | "account" | "recipient">, asset: AcrossAsset): string => {
  const chain = ACROSS_CHAINS[request.toChainId];
  if (!chain) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  return norm(request.tokenOut) === acrossTokenAddress(chain, asset) ? request.recipient : request.account;
};

/** Where the minted USDC must land: the recipient directly when tokenOut is USDC, else the user's own account that signs the destination swap. */
export const mintRecipientFor = (request: Pick<CrosschainRequest, "toChainId" | "tokenOut" | "account" | "recipient">): string => {
  const chain = CCTP_V2_CHAINS[request.toChainId];
  if (!chain) throw new Error("CROSSCHAIN_BRIDGE_UNSUPPORTED");
  return norm(request.tokenOut) === norm(chain.usdc) ? request.recipient : request.account;
};

// ---- Resumable state ----

export const CROSSCHAIN_STATE_SCHEMA = "realdex.crosschain-state.v1";
export type StepStatus = "pending" | "submitted" | "confirmed";
/** Amounts are decimal strings so the whole state survives JSON.stringify unchanged. */
export type CrosschainStateStep = { kind: CrosschainStepKind; chainId: number; status: StepStatus; approvalTxHash: string | null; /** The Permit2 allowance of a V4 swap, kept apart from the token approval; absent on every other step. */ permitTxHash?: string; txHash: string | null; amountIn: string | null; amountOut: string | null;
  /** A cross-venue split only: the transaction of each leg sent so far, in leg order (a batched wallet reports one hash for every leg it carried). Absent on every other step. */ legTxHashes?: string[] };
export type CrosschainState = {
  schema: typeof CROSSCHAIN_STATE_SCHEMA;
  /** `nativeIn` is present (true) only when the user started from the native coin; states saved without it read as not native. */
  request: { fromChainId: number; toChainId: number; tokenIn: string; tokenOut: string; amountIn: string; account: string; recipient: string; slippageBps: number; nativeIn?: true };
  speed: CctpSpeed | null;
  candidateId: string;
  createdAt: number;
  steps: CrosschainStateStep[];
  attestation: { message: string; attestation: string; eventNonce: string } | null;
  /** Set when an Across deposit is confirmed: what the destination pool reports the fill under. Absent in states saved before Across existed (read as null). */
  across: AcrossStateRecord | null;
};

export function newCrosschainState(plan: Pick<CrosschainPlan, "request">, chosen: CrosschainCandidate, createdAt: number): CrosschainState {
  const r = plan.request;
  return {
    schema: CROSSCHAIN_STATE_SCHEMA,
    request: { fromChainId: r.fromChainId, toChainId: r.toChainId, tokenIn: r.tokenIn, tokenOut: r.tokenOut, amountIn: r.amountIn.toString(), account: r.account, recipient: r.recipient, slippageBps: r.slippageBps, ...(r.nativeIn ? { nativeIn: true as const } : {}) },
    speed: chosen.speed, candidateId: chosen.id, createdAt,
    steps: chosen.steps.map(s => ({ kind: s.kind, chainId: s.chainId, status: "pending", approvalTxHash: null, txHash: null, amountIn: null, amountOut: null })),
    attestation: null, across: null,
  };
}

/** The first step that is not confirmed, or null when everything is done. */
export const nextCrosschainStep = (state: CrosschainState): { index: number; step: CrosschainStateStep } | null => {
  const index = state.steps.findIndex(s => s.status !== "confirmed");
  return index < 0 ? null : { index, step: state.steps[index] };
};

export type StepPatch = { status?: StepStatus; approvalTxHash?: string; permitTxHash?: string; legTxHashes?: string[]; txHash?: string; amountIn?: bigint; amountOut?: bigint; attestation?: { message: string; attestation: string; eventNonce: string }; across?: AcrossStateRecord };
const HASH = /^0x[0-9a-f]{64}$/i, HEX = /^0x(?:[0-9a-f]{2})+$/i, DEC = /^(0|[1-9][0-9]*)$/;
const STATUS_ORDER: Record<StepStatus, number> = { pending: 0, submitted: 1, confirmed: 2 };

function isAcrossRecord(r: AcrossStateRecord): boolean {
  return !!r && (r.asset === "WETH" || r.asset === "USDC") && DEC.test(r.depositId) && HASH.test(r.relayHash) && DEC.test(r.inputAmount) && DEC.test(r.outputAmount)
    && Number.isSafeInteger(r.quoteTimestamp) && r.quoteTimestamp > 0 && Number.isSafeInteger(r.fillDeadline) && r.fillDeadline > r.quoteTimestamp && BigInt(r.outputAmount) > 0n && BigInt(r.outputAmount) < BigInt(r.inputAmount);
}

/** Returns a new state with `patch` applied to step `index`. Steps complete in order; a status never goes backwards. */
export function advanceCrosschainState(state: CrosschainState, index: number, patch: StepPatch): CrosschainState {
  const fail = (): never => { throw new Error("CROSSCHAIN_STATE_INVALID"); };
  const step = state.steps[index];
  if (!step) return fail();
  if (state.steps.slice(0, index).some(s => s.status !== "confirmed")) return fail();
  const next: CrosschainStateStep = { ...step };
  if (patch.status !== undefined) { if (STATUS_ORDER[patch.status] === undefined || STATUS_ORDER[patch.status] < STATUS_ORDER[step.status]) return fail(); next.status = patch.status; }
  if (patch.approvalTxHash !== undefined) { if (!HASH.test(patch.approvalTxHash)) return fail(); next.approvalTxHash = patch.approvalTxHash.toLowerCase(); }
  if (patch.permitTxHash !== undefined) { if (!HASH.test(patch.permitTxHash)) return fail(); next.permitTxHash = patch.permitTxHash.toLowerCase(); }
  if (patch.txHash !== undefined) { if (!HASH.test(patch.txHash)) return fail(); next.txHash = patch.txHash.toLowerCase(); }
  if (patch.legTxHashes !== undefined) { if (patch.legTxHashes.length > XSPLIT_MAX_LEGS || patch.legTxHashes.some(h => !HASH.test(h)) || (step.legTxHashes?.length ?? 0) > patch.legTxHashes.length) return fail(); next.legTxHashes = patch.legTxHashes.map(h => h.toLowerCase()); }
  if (patch.amountIn !== undefined) { if (patch.amountIn < 0n) return fail(); next.amountIn = patch.amountIn.toString(); }
  if (patch.amountOut !== undefined) { if (patch.amountOut < 0n) return fail(); next.amountOut = patch.amountOut.toString(); }
  let attestation = state.attestation;
  if (patch.attestation !== undefined) {
    if (step.kind !== "attestation" || !HEX.test(patch.attestation.message) || !HEX.test(patch.attestation.attestation) || typeof patch.attestation.eventNonce !== "string") return fail();
    attestation = { message: patch.attestation.message.toLowerCase(), attestation: patch.attestation.attestation.toLowerCase(), eventNonce: patch.attestation.eventNonce };
  }
  let across = state.across;
  if (patch.across !== undefined) {
    if (step.kind !== "across-deposit" || !isAcrossRecord(patch.across)) return fail();
    across = { ...patch.across, relayHash: patch.across.relayHash.toLowerCase() };
  }
  // Attestation and the Across fill are waited on, not sent: they have no transaction of their own.
  if (next.status !== "pending" && step.kind !== "attestation" && step.kind !== "across-fill" && next.txHash === null) return fail();
  if (next.status === "confirmed" && (step.kind === "attestation" ? attestation === null : step.kind === "across-deposit" ? across === null || next.amountOut === null : next.amountOut === null)) return fail();
  const steps = state.steps.map((s, i) => (i === index ? next : s));
  return { ...state, steps, attestation, across };
}

/** Strict parse of a stored state (an object or its JSON text). Anything off throws CROSSCHAIN_STATE_INVALID. */
export function parseCrosschainState(input: unknown): CrosschainState {
  const fail = (): never => { throw new Error("CROSSCHAIN_STATE_INVALID"); };
  let value: unknown = input;
  if (typeof value === "string") { try { value = JSON.parse(value); } catch { return fail(); } }
  const obj = (v: unknown, keys: readonly string[]): Record<string, unknown> => {
    if (!v || typeof v !== "object" || Array.isArray(v)) return fail();
    const o = v as Record<string, unknown>;
    if (Object.keys(o).length !== keys.length || keys.some(k => !(k in o))) return fail();
    return o;
  };
  // `across` was added later: a state saved without it is still valid and reads as null.
  const legacy = !!value && typeof value === "object" && !Array.isArray(value) && !("across" in (value as object));
  const s = obj(value, legacy ? ["schema", "request", "speed", "candidateId", "createdAt", "steps", "attestation"] : ["schema", "request", "speed", "candidateId", "createdAt", "steps", "attestation", "across"]);
  const hasNative = !!s.request && typeof s.request === "object" && !Array.isArray(s.request) && "nativeIn" in (s.request as object);
  const r = obj(s.request, hasNative ? ["fromChainId", "toChainId", "tokenIn", "tokenOut", "amountIn", "account", "recipient", "slippageBps", "nativeIn"] : ["fromChainId", "toChainId", "tokenIn", "tokenOut", "amountIn", "account", "recipient", "slippageBps"]);
  if (hasNative && r.nativeIn !== true) return fail();
  const addr = (v: unknown) => (typeof v === "string" && /^0x[0-9a-f]{40}$/.test(v) ? v : fail());
  const int = (v: unknown) => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : fail());
  const dec = (v: unknown) => (typeof v === "string" && DEC.test(v) ? v : fail());
  const decOrNull = (v: unknown) => (v === null ? null : dec(v));
  const hashOrNull = (v: unknown) => (v === null ? null : typeof v === "string" && /^0x[0-9a-f]{64}$/.test(v) ? v : fail());
  if (s.schema !== CROSSCHAIN_STATE_SCHEMA || (s.speed !== null && s.speed !== "fast" && s.speed !== "standard") || typeof s.candidateId !== "string" || !Array.isArray(s.steps) || s.steps.length < 1 || s.steps.length > 6) return fail();
  const kinds: readonly string[] = ["wrap", "swap", "psm-swap", "hop-swap", "source-swap", "burn", "attestation", "mint", "destination-swap", "across-deposit", "across-fill"];
  let seenOpen = false;
  const steps = s.steps.map((raw): CrosschainStateStep => {
    const stepKeys = ["kind", "chainId", "status", "approvalTxHash", "txHash", "amountIn", "amountOut"];
    const hasPermit = !!raw && typeof raw === "object" && "permitTxHash" in (raw as object);
    const hasLegs = !!raw && typeof raw === "object" && "legTxHashes" in (raw as object);
    const o = obj(raw, [...stepKeys, ...(hasPermit ? ["permitTxHash"] : []), ...(hasLegs ? ["legTxHashes"] : [])]);
    if (hasLegs && (!Array.isArray(o.legTxHashes) || o.legTxHashes.length > XSPLIT_MAX_LEGS || o.legTxHashes.some(h => typeof h !== "string" || !/^0x[0-9a-f]{64}$/.test(h)))) return fail();
    if (typeof o.kind !== "string" || !kinds.includes(o.kind) || (o.status !== "pending" && o.status !== "submitted" && o.status !== "confirmed")) return fail();
    // Confirmed steps form a prefix; only the next step may be in flight.
    if (o.status !== "confirmed") { if (seenOpen && o.status !== "pending") fail(); seenOpen = true; } else if (seenOpen) fail();
    return { kind: o.kind as CrosschainStepKind, chainId: int(o.chainId), status: o.status, approvalTxHash: hashOrNull(o.approvalTxHash), ...(hasPermit ? { permitTxHash: hashOrNull(o.permitTxHash) ?? fail() } : {}), txHash: hashOrNull(o.txHash), amountIn: decOrNull(o.amountIn), amountOut: decOrNull(o.amountOut), ...(hasLegs ? { legTxHashes: o.legTxHashes as string[] } : {}) };
  });
  let attestation: CrosschainState["attestation"] = null;
  if (s.attestation !== null) {
    const a = obj(s.attestation, ["message", "attestation", "eventNonce"]);
    if (typeof a.message !== "string" || !HEX.test(a.message) || typeof a.attestation !== "string" || !HEX.test(a.attestation) || typeof a.eventNonce !== "string") return fail();
    attestation = { message: a.message, attestation: a.attestation, eventNonce: a.eventNonce };
  }
  let across: AcrossStateRecord | null = null;
  if (!legacy && s.across !== null) {
    const x = obj(s.across, ["asset", "depositId", "relayHash", "quoteTimestamp", "fillDeadline", "inputAmount", "outputAmount"]);
    const record: AcrossStateRecord = { asset: x.asset as AcrossAsset, depositId: dec(x.depositId), relayHash: typeof x.relayHash === "string" && /^0x[0-9a-f]{64}$/.test(x.relayHash) ? x.relayHash : fail(), quoteTimestamp: int(x.quoteTimestamp), fillDeadline: int(x.fillDeadline), inputAmount: dec(x.inputAmount), outputAmount: dec(x.outputAmount) };
    if (!isAcrossRecord(record)) return fail();
    across = record;
  }
  if (across === null && steps.some(st => (st.kind === "across-deposit" || st.kind === "across-fill") && st.status === "confirmed")) return fail();
  return {
    schema: CROSSCHAIN_STATE_SCHEMA,
    request: { fromChainId: int(r.fromChainId), toChainId: int(r.toChainId), tokenIn: addr(r.tokenIn), tokenOut: addr(r.tokenOut), amountIn: dec(r.amountIn), account: addr(r.account), recipient: addr(r.recipient), slippageBps: int(r.slippageBps), ...(hasNative ? { nativeIn: true as const } : {}) },
    speed: s.speed as CctpSpeed | null, candidateId: s.candidateId, createdAt: int(s.createdAt), steps, attestation, across,
  };
}
