import { bestRoute, type SearchedRoute, type V3VenueSpec } from "./v3-route";
import type { V2MarketSpec } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import type { SolidlyVenueSpec } from "./solidly-route";
import type { WoofiVenueSpec } from "./woofi-route";
import type { DodoSearch, DodoVenueSpec } from "./dodo-route";
import type { PsmVenueSpec } from "./psm-route";
import { v4PoolId, v4PoolKey, type V4PoolKey, type V4VenueSpec } from "./v4-route";

/**
 * Which listed venues and middle tokens an outside route finder would use for a swap. A hint only
 * narrows the search: every pool is still proven and every amount read and agreed on two public
 * hosts, and the outside finder's amounts, calldata and order are never used. For DODO the hint may
 * also name pool addresses; each is still checked against DODO's on-chain factory registry.
 */
export type RouteHint = {
  v3VenueIds: string[]; v2: boolean; solidlyVenueIds: string[]; intermediates: string[];
  /**
   * What the outside finder says the trade pays over the venue kinds we sent. It is only a trigger: when our own
   * narrowed result is more than WIDEN_BELOW_HINT_BPS below it, the whole list is searched too. It is never an
   * answer, never ranked, never shown, and never lowers or raises any amount we read ourselves.
   */
  quotedOut?: bigint;
  /** WOOFi venues the outside finder routed through; omitted when it named none. */
  woofiVenueIds?: string[];
  /** DODO V2 venue ids and pool addresses the outside finder routed through; the pools are only pointers, each is re-proved against its factory. */
  dodoVenueIds?: string[]; dodoPools?: string[];
  /** PSM venues the outside finder routed through (Sky/Maker LitePSM); omitted when it named none. */
  psmVenueIds?: string[];
  /** Uniswap V4 venues the finder routed through; omitted when it named none. */
  v4VenueIds?: string[];
  /**
   * The pool keys of the finder's V4 swaps. A pointer only: each is hashed against the pool id the finder gave, must pass the
   * venue's hook rule and is checked against the PoolManager's state before it is quoted. Never read as a price or a route.
   */
  v4Keys?: V4PoolKey[];
  /**
   * Whether the finder's route used one of our Slipstream venue ids. Only an explicit false lets the narrowed search
   * leave the later Slipstream deployments unread; absent means unknown and they are read.
   */
  clNamed?: boolean;
  /**
   * The pool addresses of the finder's Slipstream swaps. Only a pointer to a deployment: each is asked for its factory(),
   * and only the later deployments of ours with that factory are searched. Never read as a price or a route.
   */
  clPools?: string[];
};
export type RouteHintQuery = {
  chainId: number; tokenIn: string; tokenOut: string; amountIn: bigint;
  v2Markets: readonly V2MarketSpec[]; v3Venues: readonly V3VenueSpec[]; solidlyVenues: readonly SolidlyVenueSpec[]; woofiVenues?: readonly WoofiVenueSpec[]; dodoVenues?: readonly DodoVenueSpec[]; psmVenues?: readonly PsmVenueSpec[]; v4Venues?: readonly V4VenueSpec[];
};
/** Returns null when it has no usable hint; the caller then searches every listed route. */
export type RouteHintReader = (query: RouteHintQuery) => Promise<RouteHint | null>;

const ADDRESS = /^0x[0-9a-f]{40}$/;
const norm = (a: string) => a.toLowerCase();

/** KyberSwap's chain names, for the chains it serves. */
export const KYBER_CHAINS: Readonly<Record<number, string>> = { 1: "ethereum", 10: "optimism", 56: "bsc", 137: "polygon", 8453: "base", 42161: "arbitrum", 43114: "avalanche", 59144: "linea" };

/** KyberSwap's names for the kinds of venue on our lists, matched on the venue or market ID. */
const V3_SOURCES: [RegExp, string][] = [[/univ3/, "uniswapv3"], [/pancakev3/, "pancake-v3"]];
const V2_SOURCES: [RegExp, string][] = [[/univ2/, "uniswap"], [/sushiv2/, "sushiswap"], [/baseswap/, "baseswap"], [/quickv2/, "quickswap"], [/pancakev2/, "pancake"], [/joev1/, "traderjoe"], [/pangolin/, "pangolin"]];
// Kyber's ids for the venues we can build: Aerodrome and Velodrome V2 classic pools and their Slipstream pools.
// ("aerodrome-slipstream" and "velodrome-slipstream" are the plain names; Kyber itself says "-cl".) Ids we cannot
// build are deliberately absent: Kyber also routes through "aero-cl", "aerodrome-cl-2/-3", "velodrome-cl-2/-3" and
// "aero-v2-*", which are other pools than the ones on our list. A route that names one of them gives no hint and the
// whole list is searched; mapping them here narrowed the search to a venue that cannot reach that pool, and the
// narrowed search then returned a poor route instead of the best one (Optimism ETH to USDC: 785 USDC, not 1660).
const SOLIDLY_SOURCES: [RegExp, string[]][] = [
  [/aerodrome/, ["aerodrome", "aerodrome-cl", "aerodrome-slipstream"]],
  [/velodrome/, ["velodrome-v2", "velodrome-cl", "velodrome-slipstream"]],
];
// Kyber calls WooPPV2 (the WOOFi pool behind WooRouterV2) "woofi-v3"; its pool type there is "woofi-v21". Checked on the
// Optimism, Arbitrum and Base route APIs: the pool in the route is 0x5520385b..., the WooPPV2 on our list.
const WOOFI_SOURCE = "woofi-v3";
// Kyber's ids for DODO V2 pools: "dodo-dpp", "dodo-dsp" and "dodo-dvm" (plain "dodo" is not an id there).
const DODO_SOURCES = ["dodo-dpp", "dodo-dsp", "dodo-dvm"];
// Kyber's id for the Sky/Maker LitePSM, seen in its real routes for USDC to DAI (pool 0xf6e72d...) and for USDC to USDS (the USDS wrapper
// 0xa188ee...): both come back as "lite-psm", and we build both. Its other ids ("maker-psm", "usds-lite-psm", "dai-usds") are not mapped.
const PSM_SOURCES = ["lite-psm"];
// Kyber's ids for Uniswap V4 pools: "uniswap-v4" (plain pools) and "uniswap-v4-stable-stable" (its stable-pair pools, which are
// usually hooked and so are refused here unless the venue lists the hook). Both are valid includedSources values (checked 2026-12-03);
// the route's poolExtra carries router, manager, fee, tickSpacing and hookAddress.
const V4_SOURCES = ["uniswap-v4", "uniswap-v4-stable-stable"];
const MAX_V4_KEYS = 8;
const sourceOf = (table: [RegExp, string][], id: string) => table.find(([re]) => re.test(id))?.[1] ?? null;

export const KYBER_HINT_TIMEOUT_MS = 2_500;
/** A narrowed search that lands further than this below the finder's own figure is repeated over every listed route. */
export const WIDEN_BELOW_HINT_BPS = 5n;
const MAX_HINT_BYTES = 200_000;
const MAX_CL_POOLS = 8;
/** factory() */
const FACTORY_SELECTOR = "0xc45a0155";

/**
 * Asks KyberSwap's keyless route API which of our listed venues it would route through. It sends
 * only the chain, the two tokens, the amount and the venue kinds; never an account or a recipient.
 */
export function kyberRouteHints(fetchImpl: typeof fetch = fetch, base = "https://aggregator-api.kyberswap.com"): RouteHintReader {
  return async q => {
    const slug = KYBER_CHAINS[q.chainId];
    const a = norm(q.tokenIn), b = norm(q.tokenOut);
    if (!slug || !ADDRESS.test(a) || !ADDRESS.test(b) || q.amountIn <= 0n) return null;
    const v3 = q.v3Venues.filter(v => v.chainId === q.chainId);
    const v2 = q.v2Markets.filter(m => m.chainId === q.chainId);
    const solidly = q.solidlyVenues.filter(v => v.chainId === q.chainId);
    const v3Of = new Map<string, string[]>(), solidlyOf = new Map<string, string[]>(), v2Names = new Set<string>();
    for (const v of v3) { const s = sourceOf(V3_SOURCES, v.id); if (s) v3Of.set(s, [...(v3Of.get(s) ?? []), v.id]); }
    for (const m of v2) { const s = sourceOf(V2_SOURCES, m.id); if (s) v2Names.add(s); }
    for (const v of solidly) for (const [re, names] of SOLIDLY_SOURCES) if (re.test(v.id)) for (const s of names) solidlyOf.set(s, [...(solidlyOf.get(s) ?? []), v.id]);
    const woofi = (q.woofiVenues ?? []).filter(v => v.chainId === q.chainId);
    const dodoIds = (q.dodoVenues ?? []).filter(v => v.chainId === q.chainId).map(v => v.id);
    const v4 = (q.v4Venues ?? []).filter(v => v.chainId === q.chainId);
    const psmIds = (q.psmVenues ?? []).filter(v => v.chainId === q.chainId).map(v => v.id);
    const sources = [...v3Of.keys(), ...v2Names, ...solidlyOf.keys(), ...(woofi.length ? [WOOFI_SOURCE] : []), ...(dodoIds.length ? DODO_SOURCES : []), ...(psmIds.length ? PSM_SOURCES : []), ...(v4.length ? V4_SOURCES : [])];
    if (!sources.length) return null;
    const url = `${base}/${slug}/api/v1/routes?tokenIn=${a}&tokenOut=${b}&amountIn=${q.amountIn.toString()}&includedSources=${sources.join(",")}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), KYBER_HINT_TIMEOUT_MS);
    let body: unknown;
    try {
      const response = await fetchImpl(url, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
      if (!response.ok) return null;
      const text = await response.text();
      if (text.length > MAX_HINT_BYTES) return null;
      body = JSON.parse(text);
    } catch { return null; } finally { clearTimeout(timer); }
    const summary = (body as { data?: { routeSummary?: { route?: unknown; amountOut?: unknown } } } | null)?.data?.routeSummary;
    const route = summary?.route;
    if (!Array.isArray(route) || route.length === 0 || route.length > 16) return null;
    const hint: RouteHint = { v3VenueIds: [], v2: false, solidlyVenueIds: [], intermediates: [], clNamed: false, clPools: [] };
    if (typeof summary?.amountOut === "string" && /^[0-9]{1,40}$/.test(summary.amountOut) && BigInt(summary.amountOut) > 0n) hint.quotedOut = BigInt(summary.amountOut);
    for (const path of route) {
      if (!Array.isArray(path) || path.length === 0 || path.length > 4) return null;
      for (const swap of path as unknown[]) {
        const s = swap as { exchange?: unknown; tokenIn?: unknown; tokenOut?: unknown; pool?: unknown; poolExtra?: unknown };
        if (typeof s.exchange !== "string" || typeof s.tokenIn !== "string" || typeof s.tokenOut !== "string") return null;
        const tIn = norm(s.tokenIn), tOut = norm(s.tokenOut);
        if (!ADDRESS.test(tIn) || !ADDRESS.test(tOut)) return null;
        for (const t of [tIn, tOut]) if (t !== a && t !== b && !hint.intermediates.includes(t)) hint.intermediates.push(t);
        const parts = s.exchange.includes("/") ? s.exchange.split("/") : [s.exchange];
        let unmapped = 0;
        for (const ex of parts) {
        if (v3Of.has(ex)) { for (const id of v3Of.get(ex)!) if (!hint.v3VenueIds.includes(id)) hint.v3VenueIds.push(id); }
        else if (solidlyOf.has(ex)) { if (/-cl$|slipstream/.test(ex)) { hint.clNamed = true; const pool = typeof s.pool === "string" ? norm(s.pool) : ""; if (ADDRESS.test(pool) && !hint.clPools!.includes(pool) && hint.clPools!.length < MAX_CL_POOLS) hint.clPools!.push(pool); } for (const id of solidlyOf.get(ex)!) if (!hint.solidlyVenueIds.includes(id)) hint.solidlyVenueIds.push(id); }
        else if (ex === WOOFI_SOURCE && woofi.length) { hint.woofiVenueIds ??= []; for (const v of woofi) if (!hint.woofiVenueIds.includes(v.id)) hint.woofiVenueIds.push(v.id); }
        else if (v4.length && V4_SOURCES.includes(ex)) {
          const extra = (s.poolExtra ?? {}) as { manager?: unknown; router?: unknown; fee?: unknown; tickSpacing?: unknown; hookAddress?: unknown };
          const manager = typeof extra.manager === "string" ? norm(extra.manager) : "", router = typeof extra.router === "string" ? norm(extra.router) : "";
          const venue = v4.find(v => v.poolManager === manager && v.universalRouter === router);
          if (!venue) return null;
          hint.v4VenueIds ??= []; hint.v4Keys ??= [];
          if (!hint.v4VenueIds.includes(venue.id)) hint.v4VenueIds.push(venue.id);
          // The key is rebuilt from the finder's fields and must hash to the pool id it named; anything else is dropped.
          try {
            const key = v4PoolKey(tIn, tOut, Number(extra.fee), Number(extra.tickSpacing), typeof extra.hookAddress === "string" ? extra.hookAddress : "");
            if (typeof s.pool === "string" && norm(s.pool) === v4PoolId(key) && hint.v4Keys.length < MAX_V4_KEYS && !hint.v4Keys.some(k => v4PoolId(k) === norm(s.pool as string))) hint.v4Keys.push(key);
          } catch { /* a key that cannot be rebuilt is not used */ }
        }
        else if (psmIds.length && PSM_SOURCES.includes(ex)) { hint.psmVenueIds = hint.psmVenueIds ?? []; for (const id of psmIds) if (!hint.psmVenueIds.includes(id)) hint.psmVenueIds.push(id); }
        else if (v2Names.has(ex)) hint.v2 = true;
        else if (dodoIds.length && DODO_SOURCES.includes(ex)) {
          // Only the pool address is taken; it is checked against DODO's factory registry before it is used.
          const pool = typeof s.pool === "string" ? norm(s.pool) : "";
          if (!ADDRESS.test(pool)) return null;
          hint.dodoVenueIds = [...new Set([...(hint.dodoVenueIds ?? []), ...dodoIds])];
          if (!(hint.dodoPools ?? []).includes(pool)) hint.dodoPools = [...(hint.dodoPools ?? []), pool];
        }
        else if (parts.length === 1) return null;
        else unmapped++; // a composite id ("woofi-v3/uniswapv3") keeps the parts we can build and drops the rest
        }
        if (parts.length > 1 && unmapped === parts.length) return null;
      }
    }
    return hint;
  };
}

const withoutLaterDeployments = (v: SolidlyVenueSpec): SolidlyVenueSpec => { const { slipstreamMore: _later, ...rest } = v; return rest; };

/**
 * The later Slipstream deployments worth searching for a hint. None when the finder named no Slipstream venue. When it
 * named some and gave their pool addresses, only the deployments whose factory is the one a named pool reports (asked on
 * the hosts, at one block); a pool of a factory we do not list keeps none of them here, and the widening step covers it.
 * Any failure keeps every deployment.
 */
async function laterDeploymentsFor(v: SolidlyVenueSpec, hint: RouteHint, readers: V2Readers): Promise<SolidlyVenueSpec> {
  if (!v.slipstreamMore) return v;
  if (hint.clNamed === false) return withoutLaterDeployments(v);
  if (!hint.clPools?.length) return v;
  try {
    const block = await readers.head(v.rpcs);
    const factories = new Set<string>();
    for (const pool of hint.clPools) {
      const raw = await readers.call(v.rpcs, pool, FACTORY_SELECTOR, block);
      if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) return v;
      factories.add("0x" + raw.slice(-40).toLowerCase());
    }
    const keep = v.slipstreamMore.filter(c => factories.has(c.factory.toLowerCase()));
    return keep.length ? { ...v, slipstreamMore: keep } : withoutLaterDeployments(v);
  } catch { return v; }
}

/**
 * Readers that remember each answer for one search: the head per host list, the chain id, and each (to, data, block).
 * Every answer was already agreed by the underlying readers; this only avoids asking the same question twice.
 */
function sharedReads(readers: V2Readers): V2Readers {
  const memo = <T>(cache: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> => {
    let p = cache.get(key);
    if (!p) { p = read(); cache.set(key, p); p.catch(() => cache.delete(key)); }
    return p;
  };
  const ids = new Map<string, Promise<number>>(), heads = new Map<string, Promise<number>>(), calls = new Map<string, Promise<string>>();
  return {
    chainId: rpcs => memo(ids, String(rpcs), () => readers.chainId(rpcs)),
    head: rpcs => memo(heads, String(rpcs), () => readers.head(rpcs)),
    call: (rpcs, to, data, block) => memo(calls, `${String(rpcs)}|${to.toLowerCase()}|${data}|${block}`, () => readers.call(rpcs, to, data, block)),
  };
}

/**
 * bestRoute, narrowed to the venues and middle tokens a hint names. The whole list is searched as before when there
 * is no hint, when the narrowed search finds nothing, and when the narrowed best is more than WIDEN_BELOW_HINT_BPS
 * below the finder's own figure (a hint that named venues we cannot fully reach). The result is always our own
 * on-chain proof and amounts: the finder's figure only decides whether to look wider. With `parallel` the whole-list
 * search starts at the same time as the narrowed one and is simply left unused when the narrowed answer stands.
 */
export async function hintedRoute(hints: RouteHintReader, v2Markets: readonly V2MarketSpec[], v3Venues: readonly V3VenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, chainId: number, extraIntermediates: readonly string[] = [], solidlyVenues: readonly SolidlyVenueSpec[] = [], woofiVenues: readonly WoofiVenueSpec[] = [], options: { parallel?: boolean; v4Venues?: readonly V4VenueSpec[] } = {}, dodo?: DodoSearch, psmVenues: readonly PsmVenueSpec[] = []): Promise<SearchedRoute[]> {
  const v4All = options.v4Venues ?? [];
  let hint: RouteHint | null = null;
  try { hint = await hints({ chainId, tokenIn, tokenOut, amountIn, v2Markets, v3Venues, solidlyVenues, woofiVenues, ...(dodo ? { dodoVenues: dodo.venues } : {}), ...(psmVenues.length ? { psmVenues } : {}), ...(v4All.length ? { v4Venues: v4All } : {}) }); } catch { hint = null; }
  if (!hint) return bestRoute(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, readers, chainId, extraIntermediates, solidlyVenues, false, woofiVenues, dodo, psmVenues, v4All);
  // The narrowed and the whole search share one head block and one answer per identical read, so a widening
  // repeats nothing the narrowed search already agreed on. A failed read is forgotten, so a retry reads it again.
  const shared = sharedReads(readers);
  const whole = () => bestRoute(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, shared, chainId, extraIntermediates, solidlyVenues, false, woofiVenues, dodo, psmVenues, v4All, hint.v4Keys ?? []);
  const v3 = v3Venues.filter(v => v.chainId === chainId && hint!.v3VenueIds.includes(v.id));
  const v2 = hint.v2 ? v2Markets : [];
  // A finder route that touched no Slipstream venue of ours cannot be a route through a later deployment, so those
  // are left unread in the narrowed search (the whole-list widening still reads them).
  const solidly = await Promise.all(solidlyVenues.filter(v => v.chainId === chainId && hint!.solidlyVenueIds.includes(v.id)).map(v => laterDeploymentsFor(v, hint!, shared)));
  const woofi = woofiVenues.filter(v => v.chainId === chainId && (hint!.woofiVenueIds ?? []).includes(v.id));
  // DODO is searched only where the hint named it, and only in the pools it named.
  const dodoHinted = dodo && hint.dodoPools?.length ? { venues: dodo.venues.filter(v => v.chainId === chainId && (hint!.dodoVenueIds ?? []).includes(v.id)), trader: dodo.trader, pools: hint.dodoPools } : undefined;
  // A PSM venue costs no read unless the pair is its own (USDC with DAI or USDS), so every listed one stays in the narrowed search: the finder's route need not name it for it to win.
  const psm = psmVenues.filter(v => v.chainId === chainId);
  const v4 = v4All.filter(v => v.chainId === chainId && (hint!.v4VenueIds ?? []).includes(v.id));
  const speculative = options.parallel ? whole() : null;
  speculative?.catch(() => undefined);
  const narrowed = await bestRoute(v2, v3, tokenIn, tokenOut, amountIn, shared, chainId, hint.intermediates, solidly, true, woofi, dodoHinted, psm, v4, hint.v4Keys ?? []);
  const behind = hint.quotedOut !== undefined && narrowed.length > 0 && narrowed[0].amountOut * 10_000n < hint.quotedOut * (10_000n - WIDEN_BELOW_HINT_BPS);
  if (narrowed.length && !behind) return narrowed;
  const all = await (speculative ?? whole());
  return all.length ? all : narrowed;
}
