import type { V2MarketSpec } from "./uniswap-v2-market";
import { readV2PairState, v2AmountOut, type V2Readers } from "./v2-route";
import { quoteV3Path, type UnifiedRoute, type UnifiedXSplitRoute, type V3VenueSpec, type XSplitLegRoute } from "./v3-route";
import { quoteSolidlyRoute, type SolidlyVenueSpec } from "./solidly-route";
import { quoteV4Pool, type V4VenueSpec } from "./v4-route";
import { quoteWoofiVenues, type WoofiVenueSpec } from "./woofi-route";
import { quoteDodoVenues, type DodoVenueSpec } from "./dodo-route";

// Cross-venue split. One trade cut into pool-disjoint routes of different venues (Uniswap V3, Pancake V3, Aerodrome, Uniswap V4,
// V2 pairs, WOOFi, DODO), because one pool's price moves with the size sent through it while another pool's does not. The amount is
// handed out in 5% chunks, each to the route whose own on-chain quote gains most from it. Every number is an on-chain read agreed on
// the listed hosts (the readers already require that); no outside quote, amount or ranking is used. Nothing here sends anything, and
// RealDEX has no router contract of its own: the legs are separate swaps through each venue's own router, signed by the user.

/** The trade is handed out in steps of this share: 100 / XSPLIT_CHUNKS percent. */
export const XSPLIT_CHUNKS = 20n;
/** Most legs one split may use, and most routes considered for it. */
export const XSPLIT_MAX_LEGS = 4;
export const XSPLIT_MAX_CANDIDATES = 6;
/** Most distinct (route, amount) quotes one search may ask for; one more aborts the search and leaves the single routes as they were. */
export const XSPLIT_MAX_QUOTES = 160;
/** How many chunks ahead the greedy loop reads for the route that took the last one (reads only; counted against the budget only when asked). */
export const XSPLIT_QUOTE_AHEAD = 2n;
/**
 * A split is searched only when the whole trade's rate is worse than a small part of it (a tenth on V3, which the venue search reads anyway;
 * a hundredth otherwise, one extra quote) by more than this many basis points. Below it the search costs thousands of reads for a gain the gas eats.
 */
export const XSPLIT_MIN_IMPACT_BPS = 10n;
/** The small part the gate quotes when no price impact was learned for free: 1 / XSPLIT_PROBE_DIVISOR of the trade. */
export const XSPLIT_PROBE_DIVISOR = 100n;

export type XSplitEnv = {
  v2Markets: readonly V2MarketSpec[]; v3Venues: readonly V3VenueSpec[]; solidlyVenues: readonly SolidlyVenueSpec[]; woofiVenues: readonly WoofiVenueSpec[]; dodoVenues: readonly DodoVenueSpec[]; v4Venues: readonly V4VenueSpec[];
  /** The account DODO prices for; DODO legs are used only when it is given (the proxy pays its sender). */
  dodoTrader?: string;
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
export const isXSplitLeg = (route: UnifiedRoute): route is XSplitLegRoute => route.kind === "v2" || route.kind === "v3" || route.kind === "solidly" || route.kind === "woofi" || route.kind === "v4" || (route.kind === "dodo" && route.planner.legs.length === 1);

type Quoter = (amount: bigint) => Promise<bigint | null>;

/** Prices one leg route at any amount from the chain, pinned to the readers' block; null when the pool cannot take that amount or is no longer the planned pool. */
export function legQuoter(route: XSplitLegRoute, env: XSplitEnv, readers: V2Readers): Quoter {
  const same = (pools: readonly string[]) => { const want = legPools(route); return pools.length === want.length && pools.every((p, i) => lc(p) === want[i]); };
  const guard = (read: () => Promise<bigint | null>): Promise<bigint | null> => read().catch(() => null);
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
    case "dodo": {
      const venue = env.dodoVenues.find(v => v.id === route.planner.venueId && v.chainId === route.chainId);
      const pools = route.planner.legs.map(l => l.pool);
      return amount => guard(async () => { if (!venue || !env.dodoTrader) return null; const q = (await quoteDodoVenues({ venues: [venue], trader: env.dodoTrader, pools }, route.tokenIn, route.tokenOut, amount, [], readers)).find(r => r.id === route.id); return q && same(q.pools) ? q.amountOut : null; });
    }
    case "v2": {
      const markets = route.planner.marketIds.map(id => env.v2Markets.find(m => m.id === id && m.chainId === route.chainId));
      const reserves = (async () => Promise.all(markets.map(async m => { if (!m) throw new Error("V2_MARKET_UNKNOWN"); return readV2PairState(m, readers); })))();
      reserves.catch(() => undefined);
      return amount => guard(async () => {
        const states = await reserves;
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

export type XSplitSearch = {
  /** Every single route found for the trade at its full amount, best first (the baseline the split must beat). */
  routes: readonly UnifiedRoute[];
  /** More single routes for the same pair, searched at a smaller amount by the caller: a venue that cannot take the whole trade (WOOFi, a small DODO pool) quotes there. Asked at most once, and only when a split is worth trying. */
  discover?: (amount: bigint) => Promise<readonly UnifiedRoute[]>;
  tokenIn: string; tokenOut: string; amountIn: bigint; chainId: number;
  readers: V2Readers; env: XSplitEnv;
};

/**
 * The best split of `amountIn` over pool-disjoint single routes of any listed venue, or null. The chunks go greedily to the route
 * whose quote gains most; every leg is then quoted again at its final amount at a fresh block (a pool's price moves with size, and
 * the greedy quotes were taken one chunk at a time), and the split counts only if those fresh quotes sum to more than the best single
 * route (before gas: the caller prices the extra gas). Any failed read, or a quote that stops answering, yields null.
 */
export async function searchCrossVenueSplit(input: XSplitSearch): Promise<UnifiedXSplitRoute | null> {
  const { amountIn } = input;
  const chunk = amountIn / XSPLIT_CHUNKS;
  if (chunk <= 0n || input.routes.length === 0) return null;
  const pinned = pinnedReaders(input.readers);
  const probeRoute = input.routes.find(isXSplitLeg);
  if (!probeRoute) return null;
  try {
    // Gate: a trade that barely moves the price of its best route reads nothing more. The leader's impact is known for free when it is a V3 route
    // (the venue search read a tenth of the trade); otherwise one quote of the best leg at a hundredth of the trade tells.
    // The impact of the leader when known; else the smallest impact any listed V2 or V3 route reported (the depth of the deepest market for this pair at this size).
    const impactOf = (r: UnifiedRoute): number | null => r.priceImpactBps ?? (r.kind === "v3" || r.kind === "v3split" ? r.quote.impactBps ?? null : null);
    const impacts = input.routes.map(impactOf).filter((x): x is number => typeof x === "number" && Number.isFinite(x));
    const known = impactOf(input.routes[0]) ?? (impacts.length ? Math.min(...impacts) : null);
    if (known !== null && known !== undefined) {
      if (BigInt(Math.floor(known)) <= XSPLIT_MIN_IMPACT_BPS) return null;
    } else {
      const small = amountIn / XSPLIT_PROBE_DIVISOR;
      if (small <= 0n) return null;
      const head = await legQuoter(probeRoute, input.env, pinned)(small);
      // rate(small) vs rate(full) on the same route: head / small against probeRoute.amountOut / amountIn.
      if (head === null || (head * amountIn - probeRoute.amountOut * small) * 10_000n <= head * amountIn * XSPLIT_MIN_IMPACT_BPS) return null;
    }
    const found = new Map<string, XSplitLegRoute>();
    const consider = (list: readonly UnifiedRoute[]) => { for (const r of list) if (isXSplitLeg(r) && !found.has(r.id)) found.set(r.id, r); };
    consider(input.routes);
    if (input.discover) { try { consider(await input.discover(amountIn / 4n > 0n ? amountIn / 4n : amountIn)); } catch { /* the routes already found stand */ } }
    // Best price first (a route quoted at a smaller size shows its smaller-size price), pool-disjoint, at most XSPLIT_MAX_CANDIDATES.
    const priced = [...found.values()].sort((x, y) => bigDesc(x.amountOut * 10n ** 24n / x.amountIn, y.amountOut * 10n ** 24n / y.amountIn) || (x.id < y.id ? -1 : 1));
    const cands: XSplitLegRoute[] = [], used = new Set<string>();
    for (const r of priced) {
      if (cands.length >= XSPLIT_MAX_CANDIDATES) break;
      const pools = legPools(r);
      if (pools.some(p => used.has(p))) continue;
      cands.push(r); pools.forEach(p => used.add(p));
    }
    if (cands.length < 2) return null;

    const quoters = cands.map(r => legQuoter(r, input.env, pinned));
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
    const q = (i: number, amount: bigint) => {
      const key = `${i}|${amount}`;
      if (!counted.has(key)) { if (++calls > XSPLIT_MAX_QUOTES) throw new Error("XSPLIT_BUDGET"); counted.add(key); }
      return get(i, amount);
    };
    const alloc = cands.map(() => 0n), outs = cands.map(() => 0n), dead = cands.map(() => false);
    const sizeAt = (k: bigint) => (k === XSPLIT_CHUNKS - 1n ? amountIn - chunk * (XSPLIT_CHUNKS - 1n) : chunk);
    let lead = 0;
    for (let k = 0n; k < XSPLIT_CHUNKS; k++) {
      const size = sizeAt(k);
      // The route that took the last chunk usually takes the next ones, and what it will be asked then does not depend on any answer
      // still to come: ask the next few amounts now (the same reads, only earlier). The greedy choice below is unchanged.
      if (!dead[lead]) for (let j = 1n, ahead = alloc[lead] + size; j <= XSPLIT_QUOTE_AHEAD && k + j < XSPLIT_CHUNKS; j++) { ahead += sizeAt(k + j); void get(lead, ahead); }
      const legsUsed = alloc.filter(a => a > 0n).length;
      const tries = await Promise.all(cands.map(async (_, i) => {
        if (dead[i] || (alloc[i] === 0n && legsUsed >= XSPLIT_MAX_LEGS)) return null;
        const out = await q(i, alloc[i] + size);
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
    const chosen = cands.map((route, i) => ({ route, i })).filter(({ i }) => alloc[i] > 0n);
    if (chosen.length < 2) return null;
    // Quote every leg again at its final amount, at a block read now (not the one the allocation was found at).
    const fresh = pinnedReaders(input.readers);
    const [finals, baseFresh] = await Promise.all([Promise.all(chosen.map(({ route, i }) => legQuoter(route, input.env, fresh)(alloc[i]))), legQuoter(probeRoute, input.env, fresh)(amountIn)]);
    if (finals.some(o => o === null || o <= 0n)) return null;
    const legs = chosen.map(({ route, i }, n) => ({ route, amountIn: alloc[i], amountOut: finals[n] as bigint }));
    const total = legs.reduce((s, l) => s + l.amountOut, 0n);
    // The baseline is the best single route read again at that same block (a price that moved between blocks must not pass for a gain), or a route that is not a leg kind at the amount it was quoted.
    const baseline = [baseFresh ?? probeRoute.amountOut, ...input.routes.filter(r => !isXSplitLeg(r)).map(r => r.amountOut)].reduce((a, b) => (b > a ? b : a));
    if (total <= baseline) return null;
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
