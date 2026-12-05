// Ported from J-KAMMA/realdex-oss src/v01/xsplit.ts (AGPL-3.0-only). Client-side only: never import from server code.
import type { V2MarketSpec } from "./uniswap-v2-market";
import { readV2PairState, v2AmountOut, type V2Readers } from "./v2-route";
import { quoteV3Path, type UnifiedRoute, type UnifiedXSplitRoute, type V3VenueSpec, type XSplitLegRoute } from "./v3-route";
import { quoteSolidlyRoute, type SolidlyVenueSpec } from "./solidly-route";
import { quoteV4Pool, type V4VenueSpec } from "./v4-route";
import { isRpcReadFailure } from "./price-history";
import { quoteWoofiVenues, type WoofiVenueSpec } from "./woofi-route";
import { quoteDodoVenues, type DodoVenueSpec } from "./dodo-route";
import { quoteLbRoute, type LbVenueSpec } from "./lb-route";
import { quoteClammRoute, type ClammVenueSpec } from "./clamm-route";
import { quoteBlackholePool, type BlackholeVenueSpec } from "./blackhole-route";
import { quoteCurvePool, type CurveVenueSpec } from "./curve-route";

// Cross-venue split. One trade cut into pool-disjoint routes of different venues (Uniswap V3, Pancake V3, Aerodrome, Uniswap V4,
// V2 pairs, WOOFi, DODO), because one pool's price moves with the size sent through it while another pool's does not. The amount is
// handed out in 5% chunks, each to the route whose own on-chain quote gains most from it. Every number is an on-chain read agreed on
// the listed hosts (the readers already require that); no outside quote, amount or ranking is used. Nothing here sends anything, and
// RealDEX has no router contract of its own: the legs are separate swaps through each venue's own router, signed by the user.

/** The trade is handed out in steps of this share: 100 / XSPLIT_CHUNKS percent. */
export const XSPLIT_CHUNKS = 20n;
/** Most legs one split may use, and most routes considered for it. Legs beyond XSPLIT_BASE_LEGS must each pay for themselves (XSPLIT_LEG_MIN_GAIN_BPS). */
export const XSPLIT_MAX_LEGS = 10;
export const XSPLIT_MAX_CANDIDATES = 16;
/** The legs a split may have on gas alone (a leg stays while it raises the output net of its gas). */
export const XSPLIT_BASE_LEGS = 5;
/**
 * A leg past XSPLIT_BASE_LEGS is added only if it raises the output, net of its own gas, by at least this many basis points of the trade. Every leg costs a signature
 * and a transaction (about a minute for the user), so a leg that adds less is not worth it: the ranking already prefers fewer signatures inside 0.1%.
 */
export const XSPLIT_LEG_MIN_GAIN_BPS = 10n;
/** Longest the wider search (stage B) may run once it starts, and never past the caller's soft deadline: the narrower answer is already in hand and must not wait long for it. */
export const XSPLIT_WIDE_MAX_MS = 8_000;
/** Curve pools among the candidates: a pair often has many (each small), and they would crowd out the deeper pools that carry a large trade. */
export const XSPLIT_MAX_CURVE_CANDIDATES = 2;
/**
 * Most distinct (route, amount) quotes one search may ask for. Past it the search keeps the best allocation it has already priced (the
 * pruning passes stop); if there is none yet it ends and leaves the single routes as they were.
 */
export const XSPLIT_MAX_QUOTES = 700;
/** Longest the search itself may run once it starts (reading, allocating, pruning), whatever the caller's budget: the single routes are already known and a slow split must not hold the answer. */
export const XSPLIT_MAX_MS = 25_000;
/** How many chunks ahead the greedy loop reads for the route that took the last one (reads only; counted against the budget only when asked). */
export const XSPLIT_QUOTE_AHEAD = 2n;
/**
 * A split is searched only when the whole trade's rate is worse than a small part of it (a tenth on V3, which the venue search reads anyway;
 * a hundredth otherwise, one extra quote) by more than this many basis points. Below it the search costs thousands of reads for a gain the gas eats.
 */
export const XSPLIT_MIN_IMPACT_BPS = 10n;
/** The small part the gate quotes when no price impact was learned for free: 1 / XSPLIT_PROBE_DIVISOR of the trade. */
export const XSPLIT_PROBE_DIVISOR = 100n;
/**
 * A split is offered only when it beats the best single route (net of gas) by more than this many basis points. It equals CROSSCHAIN_NEAR_BEST_BPS: inside that band the
 * ranking prefers fewer signatures and less time, so a split that gains less could never lead and would only cost extra signatures.
 */
export const XSPLIT_MIN_GAIN_BPS = 10n;

export type XSplitEnv = {
  v2Markets: readonly V2MarketSpec[]; v3Venues: readonly V3VenueSpec[]; solidlyVenues: readonly SolidlyVenueSpec[]; woofiVenues: readonly WoofiVenueSpec[]; dodoVenues: readonly DodoVenueSpec[]; v4Venues: readonly V4VenueSpec[];
  /** The account DODO prices for; DODO legs are used only when it is given (the proxy pays its sender). */
  dodoTrader?: string;
  /** LFJ Liquidity Book, concentrated-liquidity fork and Blackhole venues; a leg of those kinds is quoted only when its venue is listed here. */
  lbVenues?: readonly LbVenueSpec[]; clammVenues?: readonly ClammVenueSpec[]; blackholeVenues?: readonly BlackholeVenueSpec[];
  /** Curve pools; a leg of that kind is quoted only when its venue is listed here (the caller lists them only where the output goes to the signing account, as for DODO). */
  curveVenues?: readonly CurveVenueSpec[];
  /** Told when a leg's read failed twice (not "the pool cannot take that amount"), so the caller can show that the leg was not read. */
  onReadFailure?: (venueId: string) => void;
};

const lc = (s: string) => s.toLowerCase();

/** Readers that ask each question once: the head (so every quote of a search sees one block), the chain id and each call. A failed read is forgotten. */
export function pinnedReaders(readers: V2Readers): V2Readers {
  const memo = <T>(cache: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> => {
    let p = cache.get(key);
    if (!p) { p = read(); cache.set(key, p); p.catch(() => cache.delete(key)); }
    return p;
  };
  const ids = new Map<string, Promise<number>>(), heads = new Map<string, Promise<number>>(), calls = new Map<string, Promise<string>>();
  return {
    chainId: rpcs => memo(ids, String(rpcs), () => readers.chainId(rpcs)),
    head: rpcs => memo(heads, String(rpcs), () => readers.head(rpcs)),
    call: (rpcs, to, data, block) => memo(calls, `${String(rpcs)}|${lc(to)}|${data}|${block}`, () => readers.call(rpcs, to, data, block)),
  };
}

/** The pools a leg route goes through (what two legs must not share). */
export function legPools(route: XSplitLegRoute): string[] {
  switch (route.kind) {
    case "v2": return route.quote.legQuotes.map(l => lc(l.pair));
    case "v4": return [lc(route.quote.poolId)];
    default: return route.quote.pools.map(lc);
  }
}

/** Routes that can be a leg: one venue's pools, priced at any amount by that venue's own on-chain read. */
export const isXSplitLeg = (route: UnifiedRoute): route is XSplitLegRoute => route.kind === "v2" || route.kind === "v3" || route.kind === "solidly" || route.kind === "woofi" || route.kind === "v4" || route.kind === "lb" || route.kind === "clamm" || route.kind === "blackhole" || route.kind === "curve" || (route.kind === "dodo" && route.planner.legs.length === 1);

export type Quoter = (amount: bigint) => Promise<bigint | null>;

/** Prices one leg route at any amount from the chain, pinned to the readers' block; null when the pool cannot take that amount or is no longer the planned pool. */
export function legQuoter(route: XSplitLegRoute, env: XSplitEnv, readers: V2Readers): Quoter {
  const same = (pools: readonly string[]) => { const want = legPools(route); return pools.length === want.length && pools.every((p, i) => lc(p) === want[i]); };
  const venueId = (): string => { const p = route.planner as { venueId?: string; marketIds?: string[] }; return p.venueId ?? p.marketIds?.join("+") ?? route.id; };
  // A pool that cannot take an amount answers null at once. A read that failed (a public host refusing a burst) is not that: it is read once more before the leg is
  // given up, because a leg lost that way used to turn a good split into a much worse single route without a word.
  const guard = (read: () => Promise<bigint | null>): Promise<bigint | null> => read().catch(async (error: unknown) => {
    if (!isRpcReadFailure(error)) return null;
    await new Promise(resolve => setTimeout(resolve, 400));
    return read().catch((again: unknown) => { if (isRpcReadFailure(again)) env.onReadFailure?.(venueId()); return null; });
  });
  switch (route.kind) {
    case "v3": {
      const venue = env.v3Venues.find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      return amount => guard(async () => { if (!venue) return null; const p = await quoteV3Path(venue, route.planner.path, route.planner.fees, amount, readers); return same(p.pools) ? p.amountOut : null; });
    }
    case "solidly": {
      const venue = env.solidlyVenues.find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      return amount => guard(async () => { if (!venue) return null; const p = await quoteSolidlyRoute(venue, route.planner.routes, amount, readers); return same(p.pools) ? p.amountOut : null; });
    }
    case "v4": {
      const venue = env.v4Venues.find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      return amount => guard(async () => { if (!venue) return null; return (await quoteV4Pool(venue, route.planner.key, route.tokenIn, amount, readers)).amountOut; });
    }
    case "woofi": {
      const venue = env.woofiVenues.find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      return amount => guard(async () => { if (!venue) return null; const q = (await quoteWoofiVenues([venue], route.tokenIn, route.tokenOut, amount, readers))[0]; return q && same(q.pools) ? q.amountOut : null; });
    }
    case "lb": {
      const venue = (env.lbVenues ?? []).find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      // The venue's own proof checks every pool of the legs against its factory at the readers' block; a pool that is gone throws and answers null.
      return amount => guard(async () => { if (!venue) return null; const p = await quoteLbRoute(venue, route.planner.legs, amount, readers); return p.amountOut > 0n ? p.amountOut : null; });
    }
    case "clamm": {
      const venue = (env.clammVenues ?? []).find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      return amount => guard(async () => { if (!venue) return null; const p = await quoteClammRoute(venue, route.planner.legs, amount, readers); return p.amountOut > 0n ? p.amountOut : null; });
    }
    case "blackhole": {
      const venue = (env.blackholeVenues ?? []).find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      return amount => guard(async () => { if (!venue) return null; const p = await quoteBlackholePool(venue, route.tokenIn, route.tokenOut, route.planner.stable, amount, readers); return lc(p.pair) === lc(route.planner.pair) && p.amountOut > 0n ? p.amountOut : null; });
    }
    case "curve": {
      const venue = (env.curveVenues ?? []).find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      const { pool, i, j, underlying, family } = route.planner;
      // The pool must still be listed by a registry with the planned indices and coins; a pool that is gone or changed throws and answers null.
      return amount => guard(async () => { if (!venue) return null; const p = await quoteCurvePool(venue, pool, route.tokenIn, route.tokenOut, amount, readers, { i, j, underlying, family }); return p.amountOut > 0n ? p.amountOut : null; });
    }
    case "dodo": {
      const venue = env.dodoVenues.find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      const pools = route.planner.legs.map(l => l.pool);
      return amount => guard(async () => { if (!venue || !env.dodoTrader) return null; const q = (await quoteDodoVenues({ venues: [venue], trader: env.dodoTrader, pools }, route.tokenIn, route.tokenOut, amount, [], readers)).find(r => r.id === route.id); return q && same(q.pools) ? q.amountOut : null; });
    }
    case "v2": {
      const markets = route.planner.marketIds.map(id => env.v2Markets.find(m => m.id === id && m.chainId === route.chainId));
      const startReads = () => { const p = (async () => Promise.all(markets.map(async m => { if (!m) throw new Error("V2_MARKET_UNKNOWN"); return readV2PairState(m, readers); })))(); p.catch(() => undefined); return p; };
      let reserves = startReads();
      return amount => guard(async () => {
        // A failed read of the reserves is started again for the next ask (the retry in guard), not kept.
        const states = await reserves.catch((error: unknown) => { reserves = startReads(); throw error; });
        let out = amount, token = lc(route.tokenIn);
        for (let i = 0; i < markets.length; i++) {
          const m = markets[i]!, s = states[i];
          const baseIsIn = token === lc(m.base.address);
          out = v2AmountOut(out, baseIsIn ? s.reserveBase : s.reserveQuote, baseIsIn ? s.reserveQuote : s.reserveBase, m.feeBps);
          token = baseIsIn ? lc(m.quote.address) : lc(m.base.address);
          if (out <= 0n) return null;
        }
        return route.planner.marketIds.length === route.quote.legs.length && same(markets.map(m => lc(m!.pair))) ? out : null;
      });
    }
  }
}

/**
 * The ERC-20 approvals a split needs, one per spender: legs through the same router share one (for exactly their summed amounts), and
 * V4 legs share the one to Permit2. The count is for fees and signature counts; the calls themselves come from the built legs.
 */
export function xsplitApprovalKeys(route: Pick<UnifiedXSplitRoute, "planner">): string[] {
  const keys = new Set<string>();
  for (const { route: leg } of route.planner.legs) {
    switch (leg.kind) {
      case "v4": keys.add("permit2"); break;
      case "curve": keys.add(`curve:${leg.planner.pool.toLowerCase()}`); break;
      case "v2": keys.add(`v2:${leg.quote.router ?? leg.quote.factory}`); break;
      case "solidly": keys.add(`solidly:${leg.planner.venueId}:${leg.planner.routes[0]?.tickSpacing !== undefined ? leg.planner.routes[0].factory.toLowerCase() : "classic"}`); break;
      default: keys.add(`${leg.kind}:${leg.planner.venueId}`);
    }
  }
  return [...keys];
}
/** Legs that also need a Permit2 allowance (V4). */
export const xsplitPermitCount = (route: Pick<UnifiedXSplitRoute, "planner">): number => route.planner.legs.filter(l => l.route.kind === "v4").length;

const bigDesc = (x: bigint, y: bigint) => (x === y ? 0 : x > y ? -1 : 1);

/** The gas of executing a set of legs as one split (every swap and approval), valued in output-token base units. */
export type XSplitGas = (legs: readonly XSplitLegRoute[]) => bigint;

export type XSplitSearch = {
  /** Every single route found for the trade at its full amount, best first (the baseline the split must beat). */
  routes: readonly UnifiedRoute[];
  /** More single routes for the same pair, searched at a smaller amount by the caller: a venue that cannot take the whole trade (WOOFi, a small DODO pool) quotes there. Asked at most once, and only when a split is worth trying. */
  discover?: (amount: bigint) => Promise<readonly UnifiedRoute[]>;
  tokenIn: string; tokenOut: string; amountIn: bigint; chainId: number;
  readers: V2Readers; env: XSplitEnv;
  /**
   * Prices the gas of a set of legs in the output token; asked once, as soon as a split is worth searching, and read only after the first allocation. It decides how many legs are
   * kept: a leg whose gas costs more than it adds is dropped. Omitted, no leg is dropped for gas; null or a failed read, no split is offered.
   */
  gas?: () => Promise<XSplitGas | null>;
  /** Epoch ms (the plan's soft budget) after which the wider search for more than XSPLIT_BASE_LEGS legs gives up and the narrower answer stands. */
  softAt?: number;
  /** Epoch ms after which the search ends (the plan's hard budget). A search cut off before it has an allocation answers null; one cut off while it prunes keeps the best it has priced. */
  deadlineAt?: number;
  /** Prices a leg route at any amount; default legQuoter over `env`. A seam for tests: the search never uses another source of prices in the product. */
  legQuoterFor?: (route: XSplitLegRoute, readers: V2Readers) => Quoter;
};

/** Candidate legs for the water-filling: best price first, and no two sharing a pool (two routes through one pool are one capacity, never two independent ones). */
export function pickCandidates(priced: readonly XSplitLegRoute[], max: number = XSPLIT_MAX_CANDIDATES): XSplitLegRoute[] {
  const cands: XSplitLegRoute[] = [], used = new Set<string>();
  let curve = 0;
  for (const r of priced) {
    if (cands.length >= max) break;
    if (r.kind === "curve" && curve >= XSPLIT_MAX_CURVE_CANDIDATES) continue;
    const pools = legPools(r);
    if (pools.some(p => used.has(p))) continue;
    cands.push(r); pools.forEach(p => used.add(p));
    if (r.kind === "curve") curve++;
  }
  return cands;
}

export type XSplitFill = { alloc: bigint[]; outs: bigint[] };

/**
 * Water-filling: the trade is cut into XSPLIT_CHUNKS equal parts and each part goes to the route (among `allowed`, at most `maxLegs` of them used) whose
 * quote at what it already holds plus that part gains most. `quote(i, x)` is a route's output for x; null means it cannot take x and it takes no more.
 * Null when no allowed route can take a part. Pure apart from the calls to `quote`/`prefetch`.
 */
export async function waterFill(a: { n: number; allowed: readonly boolean[]; amountIn: bigint; quote: (i: number, amount: bigint) => Promise<bigint | null>; prefetch?: (i: number, amount: bigint) => void; maxLegs?: number; chunks?: bigint; tick?: () => void }): Promise<XSplitFill | null> {
  const chunks = a.chunks ?? XSPLIT_CHUNKS, maxLegs = a.maxLegs ?? XSPLIT_MAX_LEGS, chunk = a.amountIn / chunks;
  if (chunk <= 0n) return null;
  const alloc = Array.from({ length: a.n }, () => 0n), outs = Array.from({ length: a.n }, () => 0n), dead = Array.from({ length: a.n }, (_, i) => !a.allowed[i]);
  const sizeAt = (k: bigint) => (k === chunks - 1n ? a.amountIn - chunk * (chunks - 1n) : chunk);
  let lead = -1;
  for (let k = 0n; k < chunks; k++) {
    a.tick?.();
    const size = sizeAt(k);
    // The route that took the last chunk usually takes the next ones, and what it will be asked then does not depend on any answer
    // still to come: ask the next few amounts now (the same reads, only earlier). The greedy choice below is unchanged.
    if (lead >= 0 && !dead[lead] && a.prefetch) for (let j = 1n, ahead = alloc[lead] + size; j <= XSPLIT_QUOTE_AHEAD && k + j < chunks; j++) { ahead += sizeAt(k + j); a.prefetch(lead, ahead); }
    const legsUsed = alloc.filter(x => x > 0n).length;
    const tries = await Promise.all(Array.from({ length: a.n }, async (_, i) => {
      if (dead[i] || (alloc[i] === 0n && legsUsed >= maxLegs)) return null;
      const out = await a.quote(i, alloc[i] + size);
      if (out === null) { dead[i] = true; return null; }
      return { i, out };
    }));
    let pick: { i: number; out: bigint } | null = null, pickGain = 0n;
    for (const t of tries) {
      if (!t) continue;
      const gain = t.out - outs[t.i];
      if (gain > 0n && (pick === null || gain > pickGain)) { pick = t; pickGain = gain; }
    }
    if (!pick) return null;
    alloc[pick.i] += size; outs[pick.i] = pick.out; lead = pick.i;
  }
  return { alloc, outs };
}

/**
 * The best split of `amountIn` over pool-disjoint single routes of any listed venue, or null. The chunks go greedily to the route
 * whose quote gains most (waterFill); when gas can be priced, the leg that delivers least is then dropped and the trade filled again
 * over the rest for as long as that raises the output net of gas, so a leg that costs more gas than it adds is not kept. Every leg is
 * then quoted again at its final amount at a fresh block (a pool's price moves with size, and the greedy quotes were taken one chunk
 * at a time), and the split counts only if those fresh quotes, net of gas, beat the best single route read again at that block.
 * Any failed read, or a quote that stops answering, yields null.
 */
export async function searchCrossVenueSplit(input: XSplitSearch): Promise<UnifiedXSplitRoute | null> {
  const { amountIn } = input;
  if (amountIn / XSPLIT_CHUNKS <= 0n || input.routes.length === 0) return null;
  const pinned = pinnedReaders(input.readers);
  const quoterFor = input.legQuoterFor ?? ((route: XSplitLegRoute, readers: V2Readers) => legQuoter(route, input.env, readers));
  const probeRoute = input.routes.find(isXSplitLeg);
  if (!probeRoute) return null;
  try {
    // Gate: a trade that barely moves the price of its best route reads nothing more. The leader's impact is known for free when it is a V3 route
    // (the venue search read a tenth of the trade); otherwise one quote of the leader at a hundredth of the trade tells.
    // A listed V2 or V3 route that reports a small impact (the deepest market for this pair at this size) ends the search at once.
    const impactOf = (r: UnifiedRoute): number | null => r.priceImpactBps ?? (r.kind === "v3" || r.kind === "v3split" ? r.quote.impactBps ?? null : null);
    const impacts = input.routes.map(impactOf).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    const leader = input.routes[0], leaderKnown = impactOf(leader);
    const known = leaderKnown ?? (impacts.length ? Math.min(...impacts) : null);
    if (known !== null && known !== undefined && BigInt(Math.floor(known)) <= XSPLIT_MIN_IMPACT_BPS) return null;
    if (leaderKnown === null || known === null) {
      const probe = isXSplitLeg(leader) ? leader : probeRoute;
      const small = amountIn / XSPLIT_PROBE_DIVISOR;
      if (small <= 0n) return null;
      const head = await quoterFor(probe, pinned)(small);
      // rate(small) vs rate(full) on the same route: head / small against probe.amountOut / amountIn.
      if (head === null || (head * amountIn - probe.amountOut * small) * 10_000n <= head * amountIn * XSPLIT_MIN_IMPACT_BPS) return null;
    }
    // Worth a search: start pricing the gas now, beside the reads below.
    const gasRead: Promise<XSplitGas | null> = input.gas ? input.gas().catch(() => null) : Promise.resolve(null);
    const found = new Map<string, XSplitLegRoute>(), rate = new Map<string, bigint>();
    // A route's price for ordering is its best: a shallow pool priced at the whole trade looks worse than it is at one part of it.
    const consider = (list: readonly UnifiedRoute[]) => {
      for (const r of list) {
        if (!isXSplitLeg(r) || r.amountIn <= 0n) continue;
        if (!found.has(r.id)) found.set(r.id, r);
        const x = r.amountOut * 10n ** 24n / r.amountIn;
        if (x > (rate.get(r.id) ?? -1n)) rate.set(r.id, x);
      }
    };
    consider(input.routes);
    if (input.discover) { try { consider(await input.discover(amountIn / 4n > 0n ? amountIn / 4n : amountIn)); } catch { /* the routes already found stand */ } }
    const priced = [...found.values()].sort((x, y) => bigDesc(rate.get(x.id)!, rate.get(y.id)!) || (x.id < y.id ? -1 : 1));
    const cands = pickCandidates(priced);
    if (cands.length < 2) return null;

    const quoters = cands.map(r => quoterFor(r, pinned));
    let calls = 0;
    const memo = new Map<string, Promise<bigint | null>>();
    const counted = new Set<string>();
    // A quote asked ahead of need is read the same way and kept in memo; it counts against the budget only once the search asks for it.
    const get = (i: number, amount: bigint) => {
      const key = `${i}|${amount}`;
      let p = memo.get(key);
      if (!p) { p = quoters[i](amount); p.catch(() => undefined); memo.set(key, p); }
      return p;
    };
    const quote = (i: number, amount: bigint) => {
      const key = `${i}|${amount}`;
      if (!counted.has(key)) { if (++calls > XSPLIT_MAX_QUOTES) throw new Error("XSPLIT_BUDGET"); counted.add(key); }
      return get(i, amount);
    };
    const stopAt = Math.min(input.deadlineAt ?? Infinity, Date.now() + XSPLIT_MAX_MS);
    const tick = () => { if (Date.now() > stopAt) throw new Error("XSPLIT_TIME"); };
    let tickNow = tick;
    const fill = (allowed: readonly boolean[], maxLegs: number = XSPLIT_MAX_LEGS) => waterFill({ n: cands.length, allowed, amountIn, quote, prefetch: (i, amount) => void get(i, amount), tick: () => tickNow(), maxLegs });
    const usedOf = (f: XSplitFill) => cands.map((_, i) => i).filter(i => f.alloc[i] > 0n);
    // Stage A is the search as it was: the first XSPLIT_MAX_CANDIDATES_BASE routes, at most XSPLIT_BASE_LEGS legs. Stage B (below) widens it only for a trade that filled all those legs.
    const baseCands = Math.min(cands.length, 10);
    const allowedA = cands.map((_, i) => i < baseCands);
    let best = await fill(allowedA, XSPLIT_BASE_LEGS);
    if (!best || usedOf(best).length < 2) return null;
    const wide = (usedOf(best).length >= XSPLIT_BASE_LEGS && cands.length > XSPLIT_BASE_LEGS) || cands.length > baseCands;
    // Drop the leg that delivers least while that raises the output net of gas. A budget or time stop here keeps what is already priced.
    const gas = await gasRead;
    // A caller that asks for gas pricing offers no split it cannot price (without a gas price the extra gas cannot be valued).
    if (input.gas && !gas) return null;
    const cost = (f: XSplitFill): bigint => (gas ? gas(usedOf(f).map(i => cands[i])) : 0n);
    const net = (f: XSplitFill): bigint => f.outs.reduce((s, o) => s + o, 0n) - cost(f);
    const stopped = (error: unknown) => { if (!(error instanceof Error && (error.message === "XSPLIT_BUDGET" || error.message === "XSPLIT_TIME"))) throw error; };
    // A leg past XSPLIT_BASE_LEGS must add at least XSPLIT_LEG_MIN_GAIN_BPS of the trade (the best single route's output stands for its value) net of gas; one that adds less is dropped.
    const legFloor = (probeRoute.amountOut * XSPLIT_LEG_MIN_GAIN_BPS) / 10_000n;
    // Drop the leg that delivers least while that raises the output net of gas (past the base legs: while it costs less than the floor).
    const prune = async (from: XSplitFill, keep?: (fill: XSplitFill) => void): Promise<XSplitFill> => {
      let cur = from, curNet = net(cur);
      for (;;) {
        const used = usedOf(cur);
        if (used.length <= 2) break;
        const drop = used.reduce((m, i) => (cur.outs[i] < cur.outs[m] ? i : m));
        const next = await fill(cands.map((_, i) => used.includes(i) && i !== drop), Math.max(XSPLIT_BASE_LEGS, used.length - 1));
        if (!next || usedOf(next).length < 2) break;
        const nextNet = net(next);
        if (nextNet <= curNet && !(used.length > XSPLIT_BASE_LEGS && nextNet + legFloor > curNet)) break;
        cur = next; curNet = nextNet; keep?.(cur);
      }
      return cur;
    };
    if (gas) {
      try { best = await prune(best, kept => { best = kept; }); } catch (error) { stopped(error); }
      // Stage B: more routes and up to XSPLIT_MAX_LEGS legs. Taken only if its net output, with every extra leg paying its floor, beats stage A's.
      if (wide) {
        const wideStop = Math.min(stopAt, Date.now() + XSPLIT_WIDE_MAX_MS, input.softAt ?? Infinity);
        tickNow = () => { if (Date.now() > wideStop) throw new Error("XSPLIT_TIME"); };
        try {
          const widened = await fill(cands.map(() => true));
          if (widened && usedOf(widened).length > usedOf(best).length) {
            const pruned = await prune(widened);
            const extraLegs = Math.max(0, usedOf(pruned).length - usedOf(best).length);
            if (usedOf(pruned).length >= 2 && net(pruned) > net(best) + BigInt(extraLegs) * legFloor) best = pruned;
          }
        } catch (error) { stopped(error); }
      }
    }
    const { alloc } = best;
    const chosen = cands.map((route, i) => ({ route, i })).filter(({ i }) => alloc[i] > 0n);
    // Quote every leg again at its final amount, at a block read now (not the one the allocation was found at).
    const fresh = pinnedReaders(input.readers);
    const [finals, baseFresh] = await Promise.all([Promise.all(chosen.map(({ route, i }) => quoterFor(route, fresh)(alloc[i]))), quoterFor(probeRoute, fresh)(amountIn)]);
    if (finals.some(o => o === null || o <= 0n)) return null;
    const legs = chosen.map(({ route, i }, n) => ({ route, amountIn: alloc[i], amountOut: finals[n] as bigint }));
    const total = legs.reduce((s, l) => s + l.amountOut, 0n);
    // The baseline is the best single route read again at that same block (a price that moved between blocks must not pass for a gain), or a route that is not a leg kind at the amount it was quoted.
    // The split's gas beyond the single route's is taken off the split: a split that the extra gas eats is not offered.
    const splitNet = total - (gas ? gas(legs.map(l => l.route)) : 0n);
    const baseNet = (baseFresh ?? probeRoute.amountOut) - (gas ? gas([probeRoute]) : 0n);
    const baseline = [baseNet, ...input.routes.filter(r => !isXSplitLeg(r)).map(r => r.amountOut)].reduce((a, b) => (b > a ? b : a));
    if (splitNet * 10_000n <= baseline * (10_000n + XSPLIT_MIN_GAIN_BPS)) return null;
    legs.sort((x, y) => (x.route.id < y.route.id ? -1 : x.route.id > y.route.id ? 1 : 0));
    const share = (l: { amountIn: bigint }) => Number((l.amountIn * 100n) / amountIn);
    const legRoutes = legs.map(l => ({ route: { ...l.route, amountIn: l.amountIn, amountOut: l.amountOut, quote: { ...l.route.quote, amountIn: l.amountIn, amountOut: l.amountOut } } as XSplitLegRoute, amountIn: l.amountIn }));
    return {
      kind: "xsplit", id: `xsplit:${legs.map(l => `${l.route.id}@${share(l)}`).join("+")}`, label: legs.map(l => `${l.route.label} ${share(l)}%`).join(" + "), chainId: input.chainId,
      tokenIn: lc(input.tokenIn), tokenOut: lc(input.tokenOut), amountIn, amountOut: total, hops: legs.some(l => l.route.hops === 2) ? 2 : 1, priceImpactBps: null, best: false,
      quote: { legs: legs.map(l => ({ id: l.route.id, kind: l.route.kind, label: l.route.label, pools: legPools(l.route), amountIn: l.amountIn, amountOut: l.amountOut })), partialFillPossible: true },
      planner: { kind: "xsplit", legs: legRoutes, partialFillPossible: true },
    };
  } catch { return null; }
}
