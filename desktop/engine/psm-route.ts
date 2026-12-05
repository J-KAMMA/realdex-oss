// Ported from J-KAMMA/realdex-oss src/v01/psm-route.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { V2_EXECUTION_CHAIN_IDS, type V2Readers } from "./v2-route";

// Pure planning for the Sky/Maker LitePSM: USDC for DAI (and, through Sky's USDS wrapper, for USDS) at
// one to one, minus the fee the PSM itself charges (tin when selling USDC, tout when buying it).
// Nothing here signs, sends or approves anything: it only reads (agreed across every listed host at
// one block) and builds a plan the caller must still show to the user and have signed locally.
// Every number comes from the chain: tin, tout, the PSM's DAI buffer, the pocket's USDC and the
// pocket's allowance. The amount out is plain arithmetic on those agreed words, the same arithmetic
// the contract runs (checked against a mainnet fork), never a number from an outside API.
//
//   sellGem(usr, gemAmt)  USDC in, DAI/USDS out:  out = gem18 - floor(gem18 * tin / WAD)
//   buyGem(usr, gemAmt)   DAI/USDS in, USDC out:  in  = gem18 + floor(gem18 * tout / WAD)
//
// sellGem has no minimum-out argument, so the plan carries the exact quote as its minimum and the
// pre-signing re-proof refuses any quote below it. buyGem pulls exactly `in`, which is also the exact
// amount approved, so a fee that rose in between makes the transfer fail instead of costing more.
// Execution is gated by the same V2_EXECUTION_CHAIN_IDS constant as the other venues.

export const PSM_VENUES_SCHEMA = "realdex.psm-venues.v1";
const MAX_VENUES = 8;
const WAD = 10n ** 18n;
const HALTED = (1n << 256n) - 1n;
const ZERO = "0x0000000000000000000000000000000000000000";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "psm", "gem", "dai", "pocket"] as const;
const USDS_KEYS = ["token", "wrapper"] as const;

export type PsmUsdsSpec = { token: string; wrapper: string };
export type PsmVenueSpec = { id: string; label: string; kind: "psm"; chainId: number; rpcs: string[]; psm: string; gem: string; dai: string; pocket: string; usds?: PsmUsdsSpec };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("PSM_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied PSM venue list. Unknown fields, kinds or shapes are refused. */
export function parsePsmVenues(input: unknown): PsmVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], optional: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    const names = Object.keys(item);
    if (keys.some(key => !(key in item)) || names.some(name => !keys.includes(name) && !optional.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], [], "PSM_VENUES_INVALID");
  if (list.schema !== PSM_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("PSM_VENUES_INVALID");
  const venues = list.venues.map((value): PsmVenueSpec => {
    const item = exact(value, VENUE_KEYS, ["usds"], "PSM_VENUES_ENTRY_INVALID");
    if (item.kind !== "psm") throw new Error("PSM_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("PSM_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("PSM_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("PSM_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const psm = address(item.psm), gem = address(item.gem), dai = address(item.dai), pocket = address(item.pocket);
    const addresses = [psm, gem, dai, pocket];
    let usds: PsmUsdsSpec | undefined;
    if ("usds" in item) {
      const u = exact(item.usds, USDS_KEYS, [], "PSM_VENUES_ENTRY_INVALID");
      usds = { token: address(u.token), wrapper: address(u.wrapper) };
      addresses.push(usds.token, usds.wrapper);
    }
    if (new Set(addresses).size !== addresses.length || addresses.includes(ZERO)) throw new Error("PSM_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "psm", chainId: item.chainId as number, rpcs, psm, gem, dai, pocket, ...(usds ? { usds } : {}) };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("PSM_VENUES_ENTRY_INVALID");
  return venues;
}

const PSM = new Interface([
  "function tin() view returns (uint256)", "function tout() view returns (uint256)", "function gem() view returns (address)", "function dai() view returns (address)",
  "function pocket() view returns (address)", "function to18ConversionFactor() view returns (uint256)",
  "function sellGem(address usr, uint256 gemAmt) returns (uint256 daiOutWad)", "function buyGem(address usr, uint256 gemAmt) returns (uint256 daiInWad)",
]);
const WRAPPER = new Interface([
  "function psm() view returns (address)", "function gem() view returns (address)", "function usds() view returns (address)", "function pocket() view returns (address)",
  "function to18ConversionFactor() view returns (uint256)", "function live() view returns (uint256)", "function tin() view returns (uint256)", "function tout() view returns (uint256)",
  "function sellGem(address usr, uint256 gemAmt) returns (uint256 usdsOutWad)", "function buyGem(address usr, uint256 gemAmt) returns (uint256 usdsInWad)",
]);
const ERC20 = new Interface(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function decimals() view returns (uint8)"]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const word = (data: string) => { if (!isWord(data)) throw new Error("PSM_IDENTITY_MISMATCH"); return BigInt(data); };
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("PSM_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("PSM_ADDRESS_INVALID"); } };

/** One hop: USDC to the PSM's DAI or USDS ("sell"), or DAI or USDS back to USDC ("buy"). */
export type PsmLeg = { from: string; to: string };
type Side = "sell" | "buy";
type PsmRef = Pick<PsmVenueSpec, "chainId" | "rpcs" | "psm" | "gem" | "dai" | "pocket" | "usds">;

/** Which way the pair runs through this venue, and through which contract (the PSM itself for DAI, Sky's wrapper for USDS); null when it is not a pair of this venue. */
function classify(v: Pick<PsmRef, "psm" | "gem" | "dai" | "usds">, from: string, to: string): { side: Side; target: string; stable: string } | null {
  const gem = v.gem.toLowerCase(), dai = v.dai.toLowerCase();
  if (same(from, gem) && same(to, dai)) return { side: "sell", target: v.psm.toLowerCase(), stable: dai };
  if (same(from, dai) && same(to, gem)) return { side: "buy", target: v.psm.toLowerCase(), stable: dai };
  if (v.usds) {
    const usds = v.usds.token.toLowerCase();
    if (same(from, gem) && same(to, usds)) return { side: "sell", target: v.usds.wrapper.toLowerCase(), stable: usds };
    if (same(from, usds) && same(to, gem)) return { side: "buy", target: v.usds.wrapper.toLowerCase(), stable: usds };
  }
  return null;
}

/** The tokens one PSM hop from `token` reaches on these venues: DAI and USDS (if listed) for USDC, USDC for either of them. Empty for any other token. */
export function psmCounterparts(venues: readonly Pick<PsmVenueSpec, "gem" | "dai" | "usds">[], token: string): string[] {
  const t = token.toLowerCase(), out = new Set<string>();
  for (const v of venues) {
    const stables = [v.dai, ...(v.usds ? [v.usds.token] : [])].map(x => x.toLowerCase());
    if (same(t, v.gem)) stables.forEach(x => out.add(x)); else if (stables.includes(t)) out.add(v.gem.toLowerCase());
  }
  return [...out];
}

/**
 * What a PSM hop would deliver at zero fee for a six-decimal gem (USDC): a guess, used only to start the
 * search for the next hop while the PSM is still being read. The quote's own amount decides; a search
 * started on a wrong guess is simply not used. null for a pair that is not one hop of these venues.
 */
export function psmGuessOut(venues: readonly Pick<PsmVenueSpec, "psm" | "gem" | "dai" | "usds">[], tokenIn: string, tokenOut: string, amountIn: bigint): bigint | null {
  for (const v of venues) { const k = classify(v, tokenIn, tokenOut); if (k) { const g = k.side === "sell" ? amountIn * 10n ** 12n : amountIn / 10n ** 12n; return g > 0n ? g : null; } }
  return null;
}

/** The fee the contract charges is floored; both formulas are the contract's own. */
export const psmSellOut = (gemAmount: bigint, to18: bigint, tin: bigint): bigint => { const gross = gemAmount * to18; return gross - (tin > 0n ? gross * tin / WAD : 0n); };
export const psmBuyCost = (gemAmount: bigint, to18: bigint, tout: bigint): bigint => { const gross = gemAmount * to18; return gross + (tout > 0n ? gross * tout / WAD : 0n); };
/** The most USDC base units that `daiIn` pays for, found by search because the fee is floored. */
export function psmGemForBuy(daiIn: bigint, to18: bigint, tout: bigint): bigint {
  let g = daiIn * WAD / (to18 * (WAD + tout));
  while (g > 0n && psmBuyCost(g, to18, tout) > daiIn) g--;
  while (psmBuyCost(g + 1n, to18, tout) <= daiIn) g++;
  return g;
}

type Proof = { target: string; side: Side; stable: string; /** USDC base units moved by the PSM. */ gemAmount: bigint; /** What the user pays (token in base units). */ amountInUsed: bigint; amountOut: bigint; /** The fee rate that applies, in WAD (1e18 is 100%). */ rate: bigint };

async function assertChain(v: PsmRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("PSM_CHAIN_MISMATCH");
}

/**
 * Reads the PSM at one block on every host and quotes `amountIn`. Fails closed: wrong contract identity,
 * a halted direction (tin or tout at its HALTED value), an amount that rounds to nothing, a DAI buffer
 * too small for a sell, or a pocket too small (or not approving the PSM enough) for a buy.
 */
async function proveLeg(v: PsmRef, leg: PsmLeg, amountIn: bigint, readers: V2Readers, block: number): Promise<Proof> {
  const k = classify(v, leg.from, leg.to);
  if (!k) throw new Error("PSM_ROUTE_INVALID");
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const viaWrapper = !same(k.target, v.psm);
  const psm = v.psm.toLowerCase();
  // Identity: the listed addresses must be what they claim to be, not a lookalike.
  const idReads: Promise<void>[] = [
    call(psm, PSM.encodeFunctionData("gem")).then(r => { if (wordAddress(r) !== v.gem.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH"); }),
    call(psm, PSM.encodeFunctionData("dai")).then(r => { if (wordAddress(r) !== v.dai.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH"); }),
    call(psm, PSM.encodeFunctionData("pocket")).then(r => { if (wordAddress(r) !== v.pocket.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH"); }),
  ];
  if (viaWrapper) {
    const w = v.usds!;
    idReads.push(
      call(w.wrapper, WRAPPER.encodeFunctionData("psm")).then(r => { if (wordAddress(r) !== psm) throw new Error("PSM_IDENTITY_MISMATCH"); }),
      call(w.wrapper, WRAPPER.encodeFunctionData("gem")).then(r => { if (wordAddress(r) !== v.gem.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH"); }),
      call(w.wrapper, WRAPPER.encodeFunctionData("usds")).then(r => { if (wordAddress(r) !== w.token.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH"); }),
      call(w.wrapper, WRAPPER.encodeFunctionData("pocket")).then(r => { if (wordAddress(r) !== v.pocket.toLowerCase()) throw new Error("PSM_IDENTITY_MISMATCH"); }),
      call(w.wrapper, WRAPPER.encodeFunctionData("live")).then(r => { if (word(r) !== 1n) throw new Error("PSM_HALTED"); }),
    );
  }
  const stableDecimals = call(k.stable, ERC20.encodeFunctionData("decimals"));
  const [to18Raw, gemDecimals, stableDec, tinRaw, toutRaw, wrapperTin, wrapperTout, daiBuffer, pocketGem, pocketAllowance] = await Promise.all([
    call(psm, PSM.encodeFunctionData("to18ConversionFactor")),
    call(v.gem, ERC20.encodeFunctionData("decimals")),
    stableDecimals,
    call(psm, PSM.encodeFunctionData("tin")),
    call(psm, PSM.encodeFunctionData("tout")),
    viaWrapper ? call(v.usds!.wrapper, WRAPPER.encodeFunctionData("tin")) : Promise.resolve(null),
    viaWrapper ? call(v.usds!.wrapper, WRAPPER.encodeFunctionData("tout")) : Promise.resolve(null),
    call(v.dai, ERC20.encodeFunctionData("balanceOf", [psm])),
    call(v.gem, ERC20.encodeFunctionData("balanceOf", [v.pocket])),
    call(v.gem, ERC20.encodeFunctionData("allowance", [v.pocket, psm])),
    ...idReads,
  ]);
  const to18 = word(to18Raw), gd = word(gemDecimals);
  if (gd > 18n || to18 !== 10n ** (18n - gd) || word(stableDec) !== 18n) throw new Error("PSM_IDENTITY_MISMATCH");
  const tin = word(tinRaw), tout = word(toutRaw);
  if (wrapperTin !== null && (word(wrapperTin) !== tin || word(wrapperTout!) !== tout)) throw new Error("PSM_IDENTITY_MISMATCH");
  const rate = k.side === "sell" ? tin : tout;
  if (rate === HALTED) throw new Error("PSM_HALTED");
  if (rate > WAD) throw new Error("PSM_FEE_INVALID");
  if (k.side === "sell") {
    const gemAmount = amountIn;
    const out = psmSellOut(gemAmount, to18, rate);
    if (out <= 0n) throw new Error("PSM_AMOUNT_TOO_SMALL");
    // The PSM pays DAI out of its own balance; below that the transfer would revert.
    if (word(daiBuffer) < out) throw new Error("PSM_BUFFER_SHORT");
    return { target: k.target, side: k.side, stable: k.stable, gemAmount, amountInUsed: gemAmount, amountOut: out, rate };
  }
  const gemAmount = psmGemForBuy(amountIn, to18, rate);
  if (gemAmount <= 0n) throw new Error("PSM_AMOUNT_TOO_SMALL");
  // The pocket must hold the USDC and have let the PSM move it.
  if (word(pocketGem) < gemAmount || word(pocketAllowance) < gemAmount) throw new Error("PSM_BUFFER_SHORT");
  return { target: k.target, side: k.side, stable: k.stable, gemAmount, amountInUsed: psmBuyCost(gemAmount, to18, rate), amountOut: gemAmount, rate };
}

// ---- Quotes for the unified list ----

export type PsmRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  leg: PsmLeg; side: Side;
  /** Token addresses in swap order (always length 2: the PSM is a single hop). */
  path: string[]; pools: string[];
  /** The PSM's own fee for this direction in millionths (3000 is 0.3%); zero while tin or tout is zero. */
  fees: number[];
  tokenIn: string; tokenOut: string;
  /** What was asked for. `amountInUsed` is what the PSM really takes: the same when selling USDC, or just under it when buying USDC (the fee is floored, a few wei of DAI can stay behind). */
  amountIn: bigint; amountInUsed: bigint; amountOut: bigint;
  hops: 1; best: boolean;
};

/** Quotes every direction of every PSM venue that matches the pair, each agreed on all of its hosts. A venue whose reads fail or disagree yields nothing. */
export async function quotePsmVenues(venues: readonly PsmVenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers): Promise<PsmRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("PSM_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b) throw new Error("PSM_ROUTE_INVALID");
  const one = async (v: PsmVenueSpec): Promise<PsmRouteQuote[]> => {
    const k = classify(v, a, b);
    if (!k) return [];
    try {
      await assertChain(v, readers);
      const block = await readers.head(v.rpcs);
      const p = await proveLeg(v, { from: a, to: b }, amountIn, readers, block);
      const kind = same(k.stable, v.dai) ? "dai" : "usds";
      return [{ id: `psm:${v.id}:${p.side}-${kind}`, venueId: v.id, label: v.label, chainId: v.chainId, leg: { from: a, to: b }, side: p.side, path: [a, b], pools: [p.target], fees: [Number(p.rate / 10n ** 12n)], tokenIn: a, tokenOut: b, amountIn, amountInUsed: p.amountInUsed, amountOut: p.amountOut, hops: 1, best: false }];
    } catch { return []; }
  };
  return (await Promise.all(venues.map(one))).flat();
}

// ---- Plans ----

export type PsmSwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  /** Equal to expectedOut: sellGem has no minimum argument, so the re-proof refuses anything lower. */
  amountOutMin: bigint;
  expectedOut: bigint;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; psm: string; gem: string; dai: string; pocket: string; usds?: PsmUsdsSpec; leg: PsmLeg; side: Side; target: string; tokenIn: string; tokenOut: string; amountIn: bigint; amountInUsed: bigint; gemAmount: bigint; recipient: string; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

const encodeSwap = (side: Side, wrapper: boolean, recipient: string, gemAmount: bigint): string => {
  const iface = wrapper ? WRAPPER : PSM;
  return iface.encodeFunctionData(side === "sell" ? "sellGem" : "buyGem", [recipient, gemAmount]);
};

/** Decodes the calldata and requires every field to equal the plan, with the approval exactly the amount the PSM takes. */
function assertCalldata(plan: PsmSwapPlan): void {
  const r = plan.route, bad = () => new Error("PSM_CALLDATA_MISMATCH");
  const k = classify(r, r.leg.from, r.leg.to);
  if (!k || k.side !== r.side || !same(k.target, r.target) || !same(r.tokenIn, r.leg.from) || !same(r.tokenOut, r.leg.to)) throw bad();
  if (!same(plan.swap.to, r.target) || !same(plan.approval.spender, r.target) || !same(plan.approval.token, r.tokenIn) || plan.swap.value !== 0n) throw bad();
  if (plan.approval.amount !== r.amountInUsed || r.amountInUsed > r.amountIn || r.gemAmount <= 0n || r.amountInUsed <= 0n || plan.expectedOut <= 0n || plan.amountOutMin !== plan.expectedOut) throw bad();
  if (r.side === "sell" ? r.gemAmount !== r.amountInUsed || r.amountInUsed !== r.amountIn : plan.expectedOut !== r.gemAmount) throw bad();
  const wrapper = !same(r.target, r.psm);
  const parsed = (wrapper ? WRAPPER : PSM).parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== (r.side === "sell" ? "sellGem" : "buyGem")) throw bad();
  if (!same(parsed.args[0], r.recipient) || BigInt(parsed.args[1]) !== r.gemAmount) throw bad();
}

/**
 * Builds a swap plan for the PSM: approve exactly the amount the PSM takes to its contract (the PSM,
 * or Sky's wrapper for USDS), then one sellGem or buyGem that delivers to `recipient`. `slippageBps` is
 * accepted for the shared shape of the builders; the PSM prices at one to one with a fixed fee, so the
 * plan's minimum is the exact quote.
 */
export async function buildPsmSwapPlan(input: { venue: PsmVenueSpec; leg: PsmLeg; amountIn: bigint; slippageBps?: number; recipient: string; nowSeconds?: number; readers: V2Readers }): Promise<PsmSwapPlan> {
  const { venue, amountIn, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("PSM_AMOUNT_INVALID");
  const recipient = normalize(input.recipient);
  const target = (venue.usds ? [venue.psm, venue.usds.wrapper] : [venue.psm]).map(x => x.toLowerCase());
  if (recipient === ZERO || target.includes(recipient) || [venue.pocket, venue.gem, venue.dai, venue.usds?.token ?? ZERO].some(x => same(x, recipient))) throw new Error("PSM_ADDRESS_INVALID");
  const leg: PsmLeg = { from: normalize(input.leg.from), to: normalize(input.leg.to) };
  const k = classify(venue, leg.from, leg.to);
  if (!k) throw new Error("PSM_ROUTE_INVALID");
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveLeg(venue, leg, amountIn, readers, block);
  const route = { venueId: venue.id, rpcs: [...venue.rpcs], psm: venue.psm.toLowerCase(), gem: venue.gem.toLowerCase(), dai: venue.dai.toLowerCase(), pocket: venue.pocket.toLowerCase(), ...(venue.usds ? { usds: { token: venue.usds.token.toLowerCase(), wrapper: venue.usds.wrapper.toLowerCase() } } : {}), leg, side: proof.side, target: proof.target, tokenIn: leg.from, tokenOut: leg.to, amountIn, amountInUsed: proof.amountInUsed, gemAmount: proof.gemAmount, recipient, block };
  const base = {
    chainId: venue.chainId,
    approval: { token: leg.from, spender: proof.target, amount: proof.amountInUsed },
    swap: { to: proof.target, data: encodeSwap(proof.side, !same(proof.target, route.psm), recipient, proof.gemAmount), value: 0n as const },
    amountOutMin: proof.amountOut, expectedOut: proof.amountOut, route,
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.psm-route-quote.v1", base.chainId, proof.target, leg.from, leg.to, proof.side, amountIn.toString(), proof.amountInUsed.toString(), proof.gemAmount.toString(), proof.amountOut.toString(), proof.rate.toString(), recipient, block])));
  const plan: PsmSwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the venue at a fresh agreed block just before signing. A changed identity aborts with
 * PSM_IDENTITY_MISMATCH; an output below the signed minimum (a raised fee) with
 * PSM_QUOTE_BELOW_MINIMUM; a halted PSM or a buffer that no longer covers the swap fails closed.
 */
export async function revalidatePsmSwapPlan(plan: PsmSwapPlan, readers: V2Readers, _nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  const r = plan.route;
  const ref: PsmRef = { chainId: plan.chainId, rpcs: r.rpcs, psm: r.psm, gem: r.gem, dai: r.dai, pocket: r.pocket, ...(r.usds ? { usds: r.usds } : {}) };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveLeg(ref, r.leg, r.amountIn, readers, block);
  // What the signed transaction will pull must not exceed what is approved; what it delivers must not fall below the signed minimum.
  if (proof.amountOut < plan.amountOutMin || proof.gemAmount !== r.gemAmount || proof.amountInUsed > plan.approval.amount) throw new Error("PSM_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
