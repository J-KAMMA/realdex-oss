// Ported from J-KAMMA/realdex-oss src/v01/route-hints.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { bestRoute, type MoreVenues, type SearchedRoute, type V3VenueSpec, type VenueReadFailure } from "./v3-route";
import type { LbVenueSpec } from "./lb-route";
import type { BlackholeVenueSpec } from "./blackhole-route";
import type { ClammVenueSpec } from "./clamm-route";
import type { CurveVenueSpec } from "./curve-route";
import type { V2MarketSpec } from "./uniswap-v2-market";
import type { V2Readers } from "./v2-route";
import { sharedReads } from "./shared-reads";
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
  /** LFJ Liquidity Book venues the finder routed through ("traderjoe-v21", "traderjoe-v22"); omitted when it named none. */
  lbVenueIds?: string[];
  /** Blackhole v2 venues the finder routed through ("blackhole-v2"); omitted when it named none. */
  blackholeVenueIds?: string[];
  /** Curve venues the finder routed through ("curve", "curve-stable-ng" and the other Curve ids); omitted when it named none. The pools it used are not taken: Curve pools are found again through Curve's own registries. */
  curveVenueIds?: string[];
  /** Pool addresses of the finder's single-hop swaps of exactly this pair through Curve: pointers only, each proved against Curve's registries (see curve-route.ts). */
  curvePools?: string[];
  /** Concentrated-liquidity venues (Sushi V3, Pharaoh, Etherex, Nile, Pangolin V3, Camelot V3, QuickSwap V3, Lynex) the finder routed through; omitted when it named none. */
  clammVenueIds?: string[];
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
  /**
   * The token path of each route the finder took, from tokenIn to tokenOut (only those with a middle token; a path whose swaps do not follow one another is left out). Only a pointer to
   * which middle tokens are worth reading as separate hops (hop-route.ts): each hop is still searched and proved by us, and the finder's order, venues
   * and amounts are never used.
   */
  paths?: string[][];
};
export type RouteHintQuery = {
  chainId: number; tokenIn: string; tokenOut: string; amountIn: bigint;
  v2Markets: readonly V2MarketSpec[]; v3Venues: readonly V3VenueSpec[]; solidlyVenues: readonly SolidlyVenueSpec[]; woofiVenues?: readonly WoofiVenueSpec[]; dodoVenues?: readonly DodoVenueSpec[]; psmVenues?: readonly PsmVenueSpec[]; v4Venues?: readonly V4VenueSpec[]; lbVenues?: readonly LbVenueSpec[]; blackholeVenues?: readonly BlackholeVenueSpec[]; clammVenues?: readonly ClammVenueSpec[]; curveVenues?: readonly CurveVenueSpec[];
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
// Kyber's ids for LFJ (Trader Joe) Liquidity Book pools: "traderjoe-v21" and "traderjoe-v22" (checked on its Avalanche route API 2026-12-04, pools
// 0x9b2cc8e6... and 0x864d4e5e... = USDC/WAVAX binStep 10 v2.2). Its "traderjoe-v20" pools are other pairs than the ones on our list and "traderjoe" is the
// V1 router, so neither is mapped here; a route that names one of them gives no hint and the whole list is searched.
// "pharaoh-lb" is Pharaoh's DLMM, a v2.1 Liquidity Book (checked 2026-12-04: its pool 0x8ac5707f... = the USDC/WAVAX binStep 5 pair of DLMMFactory 0xEb480050...).
const LB_SOURCES: [RegExp, string[]][] = [[/lfj/, ["traderjoe-v21", "traderjoe-v22"]], [/pharaoh/, ["pharaoh-lb"]]];
// Kyber's id for Blackhole's v2 (non-concentrated) pools: "blackhole-v2" (checked on its Avalanche route API 2026-12-04, pool 0x65f83cca... = the USDC/EURC stable pool). Its "blackhole-v4"
// pools are concentrated-liquidity pools we do not build, so that id is deliberately not mapped.
const BLACKHOLE_SOURCES = ["blackhole-v2"];
// Kyber's ids for the concentrated-liquidity venues on our clamm list, matched on the venue id (all checked on its route APIs 2026-12-04, each answering
// with its own id and, where we could compare, our pool: nile-v2 = the Nile USDC/WETH pool 0x64bccad8..., lynex = algebra-v1 pools, quickswap-v3 =
// Algebra, pharaoh-v3 = ramses-v2 pools of our RamsesV3Factory, etherex-cl = Etherex CL, pangolin-v3 = uniswapv3 pools of PangolinV3Factory). "blackhole-v4" = Blackhole CL, Algebra Integral pools of the AlgebraFactory 0x512eb749... (pools 0x4580..., 0x8595... checked on its Avalanche route API 2026-12-05). Ids that are other pools than ours ("camelot-v4", "quickswap" V2, "pharaoh" and
// "nile" classic pools) are deliberately absent: mapping them would narrow the search to a venue that cannot reach that pool.
const CLAMM_SOURCES: [RegExp, string][] = [[/sushi-v3/, "sushiswap-v3"], [/pharaoh-cl/, "pharaoh-v3"], [/etherex-cl/, "etherex-cl"], [/nile-cl/, "nile-v2"], [/pangolin-v3/, "pangolin-v3"], [/camelot-v3/, "camelot-v3"], [/quickswap-v3/, "quickswap-v3"], [/lynex/, "lynex"], [/blackhole-cl/, "blackhole-v4"]];
// Kyber's ids for Curve pools, all valid includedSources values (checked 2026-12-05 on its Ethereum route API): "curve" (the older StableSwap, meta and CryptoSwap pools),
// "curve-stable-plain", "curve-stable-ng", "curve-stable-meta-ng", "curve-tricrypto-ng" and "curve-twocrypto-ng". "curve-llamma" (crvUSD's soft-liquidation AMM) is a different thing and is not mapped.
const CURVE_SOURCES = ["curve", "curve-stable-plain", "curve-stable-ng", "curve-stable-meta-ng", "curve-tricrypto-ng", "curve-twocrypto-ng"];
// Kyber ids whose pools we quote one hop at a time only (Blackhole CL, Algebra Integral: no two-hop path). A path that Kyber runs through one of them on every hop is therefore
// not found by that venue's own two-hop search, so the name must not make tokenWalks treat the path as inside one venue.
const SINGLE_HOP_ONLY: ReadonlySet<string> = new Set(["blackhole-v4"]);
const MAX_V4_KEYS = 8;
const sourceOf = (table: [RegExp, string][], id: string) => table.find(([re]) => re.test(id))?.[1] ?? null;

export const KYBER_HINT_TIMEOUT_MS = 2_500;
/** A narrowed search that lands further than this below the finder's own figure is repeated over every listed route. */
export const WIDEN_BELOW_HINT_BPS = 5n;
const MAX_HINT_BYTES = 200_000;
/** Most swaps (flattened) the finder's route may list before the hint is dropped. A thin pair spread over many pools lists more than 16 (Avalanche WAVAX to EURC at 10 000 USD: 22), and dropping that hint lost the chain through USDC (813 EURC instead of about 7 900). */
const MAX_HINT_ROUTES = 48;
const MAX_CL_POOLS = 8;
const MAX_CURVE_POOLS = 8;
/** factory() */
const FACTORY_SELECTOR = "0xc45a0155";

/**
 * Asks KyberSwap's keyless route API which of our listed venues it would route through. It sends
 * only the chain, the two tokens, the amount and the venue kinds; never an account or a recipient.
 */
/**
 * Token paths from a to b (at most 4 hops, no token twice) over the finder's swap pairs, only those with a middle token and a different venue on each hop (no exchange name
 * shared by every hop): a path inside one venue is already found by that venue's own two-hop search, so reading it again would only cost time.
 */
export function tokenWalks(edges: ReadonlyMap<string, ReadonlySet<string>>, a: string, b: string, max = 8): string[][] {
  const next = new Map<string, string[]>();
  for (const key of edges.keys()) { const [from, to] = key.split(">"); next.set(from, [...(next.get(from) ?? []), to]); }
  const found: string[][] = [];
  const walk = (path: string[]) => {
    const last = path[path.length - 1];
    if (last === b) { if (path.length >= 3) found.push(path); return; }
    if (path.length >= 4) return;
    for (const to of next.get(last) ?? []) if (!path.includes(to)) walk([...path, to]);
  };
  walk([a]);
  const crossVenue = (p: string[]) => { const sets = p.slice(0, -1).map((t, i) => edges.get(t + ">" + p[i + 1])!); return ![...sets[0]].some(n => sets.every(x => x.has(n))); };
  return found.filter(crossVenue).slice(0, max);
}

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
    const lb = (q.lbVenues ?? []).filter(v => v.chainId === q.chainId);
    const blackhole = (q.blackholeVenues ?? []).filter(v => v.chainId === q.chainId);
    const clamm = (q.clammVenues ?? []).filter(v => v.chainId === q.chainId);
    const curve = (q.curveVenues ?? []).filter(v => v.chainId === q.chainId);
    const clammOf = new Map<string, string[]>();
    for (const v of clamm) { const name = sourceOf(CLAMM_SOURCES, v.id); if (name) clammOf.set(name, [...(clammOf.get(name) ?? []), v.id]); }
    const lbOf = new Map<string, string[]>();
    for (const v of lb) for (const [re, names] of LB_SOURCES) if (re.test(v.id)) for (const name of names) lbOf.set(name, [...(lbOf.get(name) ?? []), v.id]);
    const sources = [...v3Of.keys(), ...clammOf.keys(), ...v2Names, ...solidlyOf.keys(), ...(woofi.length ? [WOOFI_SOURCE] : []), ...(dodoIds.length ? DODO_SOURCES : []), ...(psmIds.length ? PSM_SOURCES : []), ...(v4.length ? V4_SOURCES : []), ...lbOf.keys(), ...(blackhole.length ? BLACKHOLE_SOURCES : []), ...(curve.length ? CURVE_SOURCES : [])];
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
    if (!Array.isArray(route) || route.length === 0 || route.length > MAX_HINT_ROUTES) return null;
    const hint: RouteHint = { v3VenueIds: [], v2: false, solidlyVenueIds: [], intermediates: [], clNamed: false, clPools: [] };
    if (typeof summary?.amountOut === "string" && /^[0-9]{1,40}$/.test(summary.amountOut) && BigInt(summary.amountOut) > 0n) hint.quotedOut = BigInt(summary.amountOut);
    // The finder lists swaps in dependency order, each (tokenIn, tokenOut) pair once or several times (parallel pools): the token paths are the walks over those pairs.
    const edges = new Map<string, Set<string>>();
    for (const path of route) {
      if (!Array.isArray(path) || path.length === 0 || path.length > 4) return null;
      for (const swap of path as unknown[]) {
        const s = swap as { exchange?: unknown; tokenIn?: unknown; tokenOut?: unknown; pool?: unknown; poolExtra?: unknown };
        if (typeof s.exchange !== "string" || typeof s.tokenIn !== "string" || typeof s.tokenOut !== "string") return null;
        const tIn = norm(s.tokenIn), tOut = norm(s.tokenOut);
        if (!ADDRESS.test(tIn) || !ADDRESS.test(tOut)) return null;
        for (const t of [tIn, tOut]) if (t !== a && t !== b && !hint.intermediates.includes(t)) hint.intermediates.push(t);
        { const key = tIn + ">" + tOut; const names = edges.get(key) ?? new Set<string>(); for (const ex of s.exchange.split("/")) if (!SINGLE_HOP_ONLY.has(ex)) names.add(ex); edges.set(key, names); }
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
          // A composite id ("woofi-v3/uniswap-v4") carries the other part's poolExtra, with no V4 manager: that part is dropped like any unmapped part,
          // not the whole hint (dropping it lost the chain through USDC for Avalanche WAVAX to EURC in about half the finder's answers).
          if (!venue && parts.length > 1) { unmapped++; continue; }
          if (!venue) return null;
          hint.v4VenueIds ??= []; hint.v4Keys ??= [];
          if (!hint.v4VenueIds.includes(venue.id)) hint.v4VenueIds.push(venue.id);
          // The key is rebuilt from the finder's fields and must hash to the pool id it named; anything else is dropped.
          try {
            const key = v4PoolKey(tIn, tOut, Number(extra.fee), Number(extra.tickSpacing), typeof extra.hookAddress === "string" ? extra.hookAddress : "");
            if (typeof s.pool === "string" && norm(s.pool) === v4PoolId(key) && hint.v4Keys.length < MAX_V4_KEYS && !hint.v4Keys.some(k => v4PoolId(k) === norm(s.pool as string))) hint.v4Keys.push(key);
          } catch { /* a key that cannot be rebuilt is not used */ }
        }
        else if (lbOf.has(ex)) { hint.lbVenueIds ??= []; for (const id of lbOf.get(ex)!) if (!hint.lbVenueIds.includes(id)) hint.lbVenueIds.push(id); }
        else if (blackhole.length && BLACKHOLE_SOURCES.includes(ex)) { hint.blackholeVenueIds ??= []; for (const v of blackhole) if (!hint.blackholeVenueIds.includes(v.id)) hint.blackholeVenueIds.push(v.id); }
        else if (curve.length && CURVE_SOURCES.includes(ex)) { hint.curveVenueIds ??= []; for (const v of curve) if (!hint.curveVenueIds.includes(v.id)) hint.curveVenueIds.push(v.id); const cp = typeof s.pool === "string" ? norm(s.pool) : ""; if (tIn === a && tOut === b && ADDRESS.test(cp) && !(hint.curvePools ??= []).includes(cp) && hint.curvePools.length < MAX_CURVE_POOLS) hint.curvePools.push(cp); }
        else if (clammOf.has(ex)) { hint.clammVenueIds ??= []; for (const id of clammOf.get(ex)!) if (!hint.clammVenueIds.includes(id)) hint.clammVenueIds.push(id); }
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
    const walks = tokenWalks(edges, a, b);
    if (walks.length) hint.paths = walks;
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

/** Both searches' routes best-first, each id once (the narrowed one's proof where both found it), `best` on the first only. */
export function mergeRoutes(narrowed: readonly SearchedRoute[], all: readonly SearchedRoute[]): SearchedRoute[] {
  const seen = new Set<string>();
  const merged: SearchedRoute[] = [];
  for (const route of [...narrowed, ...all]) if (!seen.has(route.id)) { seen.add(route.id); merged.push({ ...route, best: false }); }
  merged.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1) || x.hops - y.hops || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  if (merged.length) merged[0].best = true;
  return merged;
}

/**
 * bestRoute, narrowed to the venues and middle tokens a hint names. The whole list is searched as before when there
 * is no hint, when the narrowed search finds nothing, and when the narrowed best is more than WIDEN_BELOW_HINT_BPS
 * below the finder's own figure (a hint that named venues we cannot fully reach). The result is always our own
 * on-chain proof and amounts: the finder's figure only decides whether to look wider. With `parallel` the whole-list
 * search starts at the same time as the narrowed one and is simply left unused when the narrowed answer stands.
 */
export async function hintedRoute(hints: RouteHintReader, v2Markets: readonly V2MarketSpec[], v3Venues: readonly V3VenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, chainId: number, extraIntermediates: readonly string[] = [], solidlyVenues: readonly SolidlyVenueSpec[] = [], woofiVenues: readonly WoofiVenueSpec[] = [], options: { parallel?: boolean; v4Venues?: readonly V4VenueSpec[]; more?: MoreVenues } = {}, dodo?: DodoSearch, psmVenues: readonly PsmVenueSpec[] = []): Promise<SearchedRoute[]> {
  const v4All = options.v4Venues ?? [];
  const more = options.more ?? {};
  let hint: RouteHint | null = null;
  try { hint = await hints({ chainId, tokenIn, tokenOut, amountIn, v2Markets, v3Venues, solidlyVenues, woofiVenues, ...(dodo ? { dodoVenues: dodo.venues } : {}), ...(psmVenues.length ? { psmVenues } : {}), ...(v4All.length ? { v4Venues: v4All } : {}), ...(more.lb?.length ? { lbVenues: more.lb } : {}), ...(more.blackhole?.length ? { blackholeVenues: more.blackhole } : {}), ...(more.clamm?.length ? { clammVenues: more.clamm } : {}), ...(more.curve?.length ? { curveVenues: more.curve } : {}) }); } catch { hint = null; }
  if (!hint) return bestRoute(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, readers, chainId, extraIntermediates, solidlyVenues, false, woofiVenues, dodo, psmVenues, v4All, [], more);
  // The narrowed and the whole search share one head block and one answer per identical read, so a widening
  // repeats nothing the narrowed search already agreed on. A failed read is forgotten, so a retry reads it again.
  const shared = sharedReads(readers);
  // Failures are reported for the search whose answer is returned, not for one that was started and left unused.
  const wholeFailures: VenueReadFailure[] = [], narrowedFailures: VenueReadFailure[] = [];
  // The concentrated-liquidity forks cost many reads per pair (one per fee tier or tickSpacing, per middle token), so even the whole-list search reads only the ones the
  // finder named: it prices every listed source itself, so a fork it did not name was not better. Without a hint the plain search (above) still reads them all.
  const clammNamed = () => (more.clamm ?? []).filter(v => v.chainId === chainId && (hint!.clammVenueIds ?? []).includes(v.id));
  // Curve is likewise read only where the finder named it (it was offered every Curve id, so a pool it left out was not better); without a hint the plain search reads them all.
  const curveNamed = () => (more.curve ?? []).filter(v => v.chainId === chainId && (hint!.curveVenueIds ?? []).includes(v.id));
  const whole = () => bestRoute(v2Markets, v3Venues, tokenIn, tokenOut, amountIn, shared, chainId, extraIntermediates, solidlyVenues, false, woofiVenues, dodo, psmVenues, v4All, hint.v4Keys ?? [], { ...more, clamm: clammNamed(), curve: curveNamed(), curvePools: hint.curvePools ?? [], onVenueFailure: failure => { wholeFailures.push(failure); } });
  const report = (...lists: VenueReadFailure[][]) => { for (const list of lists) for (const failure of list) more.onVenueFailure?.(failure); };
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
  const lb = (more.lb ?? []).filter(v => v.chainId === chainId && (hint!.lbVenueIds ?? []).includes(v.id));
  const blackhole = (more.blackhole ?? []).filter(v => v.chainId === chainId && (hint!.blackholeVenueIds ?? []).includes(v.id));
  const clamm = (more.clamm ?? []).filter(v => v.chainId === chainId && (hint!.clammVenueIds ?? []).includes(v.id));
  const curveHinted = curveNamed();
  const speculative = options.parallel ? whole() : null;
  speculative?.catch(() => undefined);
  const narrowed = await bestRoute(v2, v3, tokenIn, tokenOut, amountIn, shared, chainId, hint.intermediates, solidly, true, woofi, dodoHinted, psm, v4, hint.v4Keys ?? [], { lb, blackhole, clamm, curve: curveHinted, curvePools: hint.curvePools ?? [], onVenueFailure: failure => { narrowedFailures.push(failure); }, ...(more.deadlineAt !== undefined ? { deadlineAt: more.deadlineAt } : {}) });
  const behind = hint.quotedOut !== undefined && narrowed.length > 0 && narrowed[0].amountOut * 10_000n < hint.quotedOut * (10_000n - WIDEN_BELOW_HINT_BPS);
  if (narrowed.length && !behind) { report(narrowedFailures); return narrowed; }
  // Past the budget the narrowed answer stands, even when it is empty (the widening is left to the search that has no budget, which is already making it, and a
  // look made early must not start every venue's reads); the search that did not finish is reported.
  if (more.deadlineAt !== undefined && Date.now() >= more.deadlineAt) { report(narrowedFailures); more.onVenueFailure?.({ venueId: "whole-list", reads: 0, reason: "V01_SEARCH_UNFINISHED" }); return narrowed; }
  const all = await (speculative ?? whole());
  if (!all.length) { report(wholeFailures, narrowedFailures); return narrowed; }
  // The widened list keeps what the narrowed search proved: a route through a middle token only the finder named (a two-hop
  // through a token that no listed market mentions) is found by the narrowed search alone, and the whole list cannot reach it.
  report(wholeFailures, narrowedFailures);
  return mergeRoutes(narrowed, all);
}
