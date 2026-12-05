// Ported from J-KAMMA/realdex-oss src/v01/solidly-route.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, solidityPacked, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { assertMetaquoterLinkage, metaquoteRoute } from "./slipstream-metaquoter";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Pure planning for Solidly-style AMMs (Aerodrome on Base, Velodrome V2 on Optimism): volatile
// (x*y=k) and stable (x^3*y + y^3*x) pools through the Router's Route[] swaps, and optionally their
// Slipstream concentrated-liquidity pools through the CL SwapRouter. Nothing here signs, sends or
// approves anything: it only reads (agreed across every listed host at one block) and builds a
// plan the caller must still show to the user and have signed locally. Execution is gated by the
// same V2_EXECUTION_CHAIN_IDS constant as V2 and V3.

export const SOLIDLY_VENUES_SCHEMA = "realdex.solidly-venues.v1";
const MAX_VENUES = 30;
const MAX_INTERMEDIATES = 4;
const MAX_SLIPSTREAMS = 4;
const MAX_TICK_SPACING = 8_388_607;
const ZERO = "0x0000000000000000000000000000000000000000";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "factory", "router"] as const;
const SLIPSTREAM_KEYS = ["factory", "quoter", "swapRouter"] as const;

export type SolidlySlipstreamSpec = { factory: string; quoter: string; swapRouter: string; /** "metaquoter": `quoter` is a pool-addressed Metaquoter (Aero's newest CL factories, which ship no QuoterV2). */ quoterKind?: "metaquoter" };
export type SolidlyVenueSpec = { id: string; label: string; kind: "solidly"; chainId: number; rpcs: string[]; factory: string; router: string; slipstream?: SolidlySlipstreamSpec; /** Later Slipstream deployments of the same venue (new factory, quoter and router); each route names its own factory. */ slipstreamMore?: SolidlySlipstreamSpec[] };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("SOLIDLY_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied Solidly venue list. Unknown fields, kinds or shapes are refused. */
export function parseSolidlyVenues(input: unknown): SolidlyVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], optional: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    const names = Object.keys(item);
    if (keys.some(key => !(key in item)) || names.some(name => !keys.includes(name) && !optional.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], [], "SOLIDLY_VENUES_INVALID");
  if (list.schema !== SOLIDLY_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("SOLIDLY_VENUES_INVALID");
  const venues = list.venues.map((value): SolidlyVenueSpec => {
    const item = exact(value, VENUE_KEYS, ["slipstream", "slipstreamMore"], "SOLIDLY_VENUES_ENTRY_INVALID");
    if (item.kind !== "solidly") throw new Error("SOLIDLY_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("SOLIDLY_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const factory = address(item.factory), router = address(item.router);
    const addresses = [factory, router];
    const cl = (value: unknown): SolidlySlipstreamSpec => {
      const s = exact(value, SLIPSTREAM_KEYS, ["quoterKind"], "SOLIDLY_VENUES_ENTRY_INVALID");
      if ("quoterKind" in s && s.quoterKind !== "metaquoter") throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
      const spec: SolidlySlipstreamSpec = { factory: address(s.factory), quoter: address(s.quoter), swapRouter: address(s.swapRouter), ...(s.quoterKind ? { quoterKind: "metaquoter" as const } : {}) };
      addresses.push(spec.factory, spec.quoter, spec.swapRouter);
      return spec;
    };
    let slipstream: SolidlySlipstreamSpec | undefined, slipstreamMore: SolidlySlipstreamSpec[] | undefined;
    if ("slipstream" in item) slipstream = cl(item.slipstream);
    if ("slipstreamMore" in item) {
      if (!slipstream || !Array.isArray(item.slipstreamMore) || item.slipstreamMore.length < 1 || item.slipstreamMore.length > MAX_SLIPSTREAMS) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
      slipstreamMore = item.slipstreamMore.map(cl);
    }
    if (new Set(addresses).size !== addresses.length) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "solidly", chainId: item.chainId as number, rpcs, factory, router, ...(slipstream ? { slipstream } : {}), ...(slipstreamMore ? { slipstreamMore } : {}) };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("SOLIDLY_VENUES_ENTRY_INVALID");
  return venues;
}

const FACTORY = new Interface(["function getPool(address,address,bool) view returns (address)", "function isPool(address) view returns (bool)", "function getFee(address,bool) view returns (uint256)"]);
const POOL = new Interface([
  "function token0() view returns (address)", "function token1() view returns (address)", "function stable() view returns (bool)",
  "function getReserves() view returns (uint256,uint256,uint256)", "function getAmountOut(uint256,address) view returns (uint256)",
]);
const ROUTER = new Interface([
  "function defaultFactory() view returns (address)",
  "function getAmountsOut(uint256 amountIn, (address from, address to, bool stable, address factory)[] routes) view returns (uint256[] amounts)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (address from, address to, bool stable, address factory)[] routes, address to, uint256 deadline) returns (uint256[] amounts)",
]);
const CL_FACTORY = new Interface(["function getPool(address,address,int24) view returns (address)", "function tickSpacings() view returns (int24[])"]);
const CL_POOL = new Interface([
  "function token0() view returns (address)", "function token1() view returns (address)", "function factory() view returns (address)",
  "function tickSpacing() view returns (int24)", "function liquidity() view returns (uint128)", "function fee() view returns (uint24)",
]);
const CL_QUOTER = new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList, uint256 gasEstimate)", "function factory() view returns (address)"]);
const CL_ROUTER = new Interface([
  "function factory() view returns (address)",
  "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)",
  "function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)",
]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const word = (data: string) => { if (!isWord(data)) throw new Error("SOLIDLY_IDENTITY_MISMATCH"); return BigInt(data); };
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("SOLIDLY_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const wordBool = (data: string) => { const v = word(data); if (v > 1n) throw new Error("SOLIDLY_IDENTITY_MISMATCH"); return v === 1n; };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("SOLIDLY_ADDRESS_INVALID"); } };
const isSpacing = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= MAX_TICK_SPACING;

/** One hop. A classic leg is a Router `Route`; a leg with `tickSpacing` is a Slipstream pool (`stable` false). A route is all classic or all Slipstream of one factory, never mixed. */
export type SolidlyLeg = { from: string; to: string; stable: boolean; factory: string; tickSpacing?: number };

type SolidlyRef = Pick<SolidlyVenueSpec, "chainId" | "rpcs" | "factory" | "router" | "slipstream" | "slipstreamMore">;
type PoolRead = { pool: string; feePips: number };
type Ctx = { pools: Map<string, Promise<PoolRead>>; linkage: Map<string, Promise<void>>; spacings: Map<string, Promise<number[]>> };
const newCtx = (): Ctx => ({ pools: new Map(), linkage: new Map(), spacings: new Map() });
/** A Slipstream factory's listed tick spacings at one block, read once per ctx however many pools ask. */
function clSpacings(s: SolidlySlipstreamSpec, v: SolidlyRef, readers: V2Readers, block: number, ctx: Ctx): Promise<number[]> {
  const key = `${s.factory}|${block}`;
  let p = ctx.spacings.get(key);
  if (!p) { p = readers.call(v.rpcs, s.factory, CL_FACTORY.encodeFunctionData("tickSpacings"), block).then(raw => (CL_FACTORY.decodeFunctionResult("tickSpacings", raw)[0] as bigint[]).map(Number)); ctx.spacings.set(key, p); }
  return p;
}
/** True for a route made only of Slipstream legs (one or two hops). */
const isCl = (legs: readonly SolidlyLeg[]) => legs.length >= 1 && legs.every(l => l.tickSpacing !== undefined);

/**
 * Slipstream's own path encoding: token (20 bytes), int24 tickSpacing (3 bytes, big endian), token, ...
 * It is only ever sent to a Slipstream SwapRouter's exactInput and QuoterV2's quoteExactInput,
 * never to a Uniswap SwapRouter02 multicall.
 */
export function encodeSlipstreamPath(legs: readonly SolidlyLeg[]): string {
  if (!isCl(legs) || legs.some(l => !isSpacing(l.tickSpacing))) throw new Error("SOLIDLY_ROUTE_INVALID");
  return solidityPacked(["address", ...legs.flatMap(() => ["int24", "address"])], [legs[0].from, ...legs.flatMap(l => [l.tickSpacing, l.to])]);
}
const clSpecs = (v: Pick<SolidlyVenueSpec, "slipstream" | "slipstreamMore">): SolidlySlipstreamSpec[] => (v.slipstream ? [v.slipstream, ...(v.slipstreamMore ?? [])] : []);
const clSpecFor = (v: Pick<SolidlyVenueSpec, "slipstream" | "slipstreamMore">, factory: string) => clSpecs(v).find(c => same(c.factory, factory));

async function assertChain(v: SolidlyRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("SOLIDLY_CHAIN_MISMATCH");
}

/** The Router must take the listed factory as its default one. */
async function assertClassicLinkage(v: SolidlyRef, readers: V2Readers, block: number): Promise<void> {
  const listed = await readers.call(v.rpcs, v.router, ROUTER.encodeFunctionData("defaultFactory"), block);
  if (wordAddress(listed) !== v.factory.toLowerCase()) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
}

/** The CL SwapRouter and the quoter must both belong to the listed CL factory. */
async function assertClLinkage(v: SolidlyRef, s: SolidlySlipstreamSpec, readers: V2Readers, block: number): Promise<void> {
  if (s.quoterKind === "metaquoter") return assertMetaquoterLinkage(v.rpcs, s, readers, block);
  const [router, quoter] = await Promise.all([s.swapRouter, s.quoter].map(to => readers.call(v.rpcs, to, CL_ROUTER.encodeFunctionData("factory"), block)));
  if (wordAddress(router) !== s.factory.toLowerCase() || wordAddress(quoter) !== s.factory.toLowerCase()) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
}

/** Proves factory.getPool(a, b, stable) is a live pool of exactly these tokens and kind, listed by isPool, with reserves. */
async function readClassicPool(v: SolidlyRef, a: string, b: string, stable: boolean, readers: V2Readers, block: number, failure: string): Promise<PoolRead> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const listed = wordAddress(await call(v.factory, FACTORY.encodeFunctionData("getPool", [a, b, stable])));
  if (listed === ZERO) throw new Error(failure);
  const [isPool, t0, t1, st, reserves, fee] = await Promise.all([
    call(v.factory, FACTORY.encodeFunctionData("isPool", [listed])), call(listed, POOL.encodeFunctionData("token0")), call(listed, POOL.encodeFunctionData("token1")),
    call(listed, POOL.encodeFunctionData("stable")), call(listed, POOL.encodeFunctionData("getReserves")), call(v.factory, FACTORY.encodeFunctionData("getFee", [listed, stable])),
  ]);
  const [lo, hi] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  if (!wordBool(isPool) || wordAddress(t0) !== lo.toLowerCase() || wordAddress(t1) !== hi.toLowerCase() || wordBool(st) !== stable || !/^0x[0-9a-f]{192}$/i.test(reserves)) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  if (BigInt("0x" + reserves.slice(2, 66)) <= 0n || BigInt("0x" + reserves.slice(66, 130)) <= 0n) throw new Error(failure);
  const bps = word(fee);
  if (bps > 10_000n) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return { pool: listed, feePips: Number(bps) * 100 };
}

/** Proves the Slipstream factory maps (a, b, tickSpacing) to a live pool of exactly these tokens and spacing. */
async function readClPool(v: SolidlyRef, s: SolidlySlipstreamSpec, a: string, b: string, tickSpacing: number, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx()): Promise<PoolRead> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  let listedSpacings: number[];
  try { listedSpacings = await clSpacings(s, v, readers, block, ctx); } catch { throw new Error("SOLIDLY_IDENTITY_MISMATCH"); }
  if (!listedSpacings.includes(tickSpacing)) throw new Error(failure);
  const listed = wordAddress(await call(s.factory, CL_FACTORY.encodeFunctionData("getPool", [a, b, tickSpacing])));
  if (listed === ZERO) throw new Error(failure);
  const [t0, t1, factory, spacing, liquidity, fee] = await Promise.all(["token0", "token1", "factory", "tickSpacing", "liquidity", "fee"].map(name => call(listed, CL_POOL.encodeFunctionData(name))));
  const [lo, hi] = BigInt(a) < BigInt(b) ? [a, b] : [b, a];
  if (wordAddress(t0) !== lo.toLowerCase() || wordAddress(t1) !== hi.toLowerCase() || wordAddress(factory) !== s.factory.toLowerCase() || word(spacing) !== BigInt(tickSpacing)) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  if (word(liquidity) <= 0n) throw new Error(failure);
  const feePips = Number(word(fee));
  if (feePips > 1_000_000) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return { pool: listed, feePips };
}

type RouteProof = { pools: string[]; amountOut: bigint; feePips: number[] };

/** Reads every pool of the route and quotes it, all at one block on every host. Classic routes are priced by each pool's own getAmountOut and cross-checked against the Router's getAmountsOut. */
async function proveRoute(v: SolidlyRef, legs: readonly SolidlyLeg[], amountIn: bigint, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx(), expectedPools?: readonly string[]): Promise<RouteProof> {
  const cl = isCl(legs);
  const spec = cl ? clSpecFor(v, legs[0].factory) : undefined;
  if (cl && !spec) throw new Error("SOLIDLY_ROUTE_INVALID");
  const lk = `${v.chainId}|${v.factory}|${v.router}|${spec ? spec.swapRouter + "|" + spec.quoter : "classic"}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) { linked = spec ? assertClLinkage(v, spec, readers, block) : assertClassicLinkage(v, readers, block); ctx.linkage.set(lk, linked); }
  const reads = legs.map(leg => {
    const key = `${v.chainId}|${spec ? spec.factory : v.factory}|${leg.from}|${leg.to}|${cl ? "t" + leg.tickSpacing : leg.stable ? "s" : "v"}|${block}`;
    let p = ctx.pools.get(key);
    if (!p) { p = spec ? readClPool(v, spec, leg.from, leg.to, leg.tickSpacing as number, readers, block, failure, ctx) : readClassicPool(v, leg.from, leg.to, leg.stable, readers, block, failure); ctx.pools.set(key, p); }
    return p;
  });
  const [, ...pools] = await Promise.all([linked, ...reads]);
  if (expectedPools && (expectedPools.length !== pools.length || pools.some((p, i) => !same(p.pool, expectedPools[i])))) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  let amountOut: bigint;
  try {
    if (cl && spec!.quoterKind === "metaquoter") {
      amountOut = await metaquoteRoute(v.rpcs, spec!, pools.map(p => p.pool), legs[0].from, [legs[0].from, ...legs.map(l => l.to)], amountIn, readers, block);
    } else if (cl) {
      const s = spec!;
      const single = async (leg: SolidlyLeg, amount: bigint) => BigInt(CL_QUOTER.decodeFunctionResult("quoteExactInputSingle", await readers.call(v.rpcs, s.quoter, CL_QUOTER.encodeFunctionData("quoteExactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, amountIn: amount, tickSpacing: leg.tickSpacing, sqrtPriceLimitX96: 0n }]), block))[0]);
      if (legs.length === 1) amountOut = await single(legs[0], amountIn);
      else {
        // The two-hop quote from the quoter's own path walk must equal the legs quoted one after the other, at the same block.
        const chained = async () => { let amount = amountIn; for (const leg of legs) { amount = await single(leg, amount); if (amount <= 0n) throw new Error(failure); } return amount; };
        const [whole, parts] = await Promise.all([
          readers.call(v.rpcs, s.quoter, CL_QUOTER.encodeFunctionData("quoteExactInput", [encodeSlipstreamPath(legs), amountIn]), block).then(raw => BigInt(CL_QUOTER.decodeFunctionResult("quoteExactInput", raw)[0])),
          chained(),
        ]);
        if (whole !== parts) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
        amountOut = whole;
      }
    } else {
      let amount = amountIn;
      for (let i = 0; i < legs.length; i++) {
        amount = word(await readers.call(v.rpcs, pools[i].pool, POOL.encodeFunctionData("getAmountOut", [amount, legs[i].from]), block));
        if (amount <= 0n) throw new Error(failure);
      }
      const raw = await readers.call(v.rpcs, v.router, ROUTER.encodeFunctionData("getAmountsOut", [amountIn, legs.map(l => ({ from: l.from, to: l.to, stable: l.stable, factory: l.factory }))]), block);
      const amounts = (ROUTER.decodeFunctionResult("getAmountsOut", raw)[0] as bigint[]).map(BigInt);
      if (amounts.length !== legs.length + 1 || amounts[0] !== amountIn || amounts[amounts.length - 1] !== amount) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
      amountOut = amount;
    }
  } catch (reason) {
    if (reason instanceof Error && (reason.message === failure || reason.message === "SOLIDLY_IDENTITY_MISMATCH")) throw reason;
    throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  }
  if (amountOut <= 0n) throw new Error(failure);
  return { pools: pools.map(p => p.pool), amountOut, feePips: pools.map(p => p.feePips) };
}

/** One route of one venue at one amount, proved and quoted at the readers' head block (see quoteV3Path). */
export async function quoteSolidlyRoute(v: SolidlyVenueSpec, legs: readonly SolidlyLeg[], amount: bigint, readers: V2Readers): Promise<RouteProof> {
  await assertChain(v, readers);
  return proveRoute(v, legs, amount, readers, await readers.head(v.rpcs), "SOLIDLY_POOL_NOT_FOUND");
}

// ---- Quotes for the unified list ----

export type SolidlyRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  legs: SolidlyLeg[];
  /** Token addresses in swap order, length 2 (direct) or 3 (two-hop). */
  path: string[]; pools: string[];
  /** Pool fee of each leg in millionths (3000 is 0.3%), as the factory reports it. */
  fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1 | 2; best: boolean;
};

async function quoteVenue(v: SolidlyVenueSpec, a: string, b: string, amountIn: bigint, intermediates: readonly string[], readers: V2Readers): Promise<SolidlyRouteQuote[]> {
  await assertChain(v, readers);
  const block = await readers.head(v.rpcs);
  const ctx = newCtx();
  const classicLeg = (from: string, to: string, stable: boolean): SolidlyLeg => ({ from, to, stable, factory: v.factory });
  const quote = async (legs: SolidlyLeg[], amount: bigint) => {
    try { return { legs, ...await proveRoute(v, legs, amount, readers, block, "SOLIDLY_POOL_NOT_FOUND", ctx) }; } catch { return null; }
  };
  const bestLeg = async (from: string, to: string, amount: bigint) => {
    const tries = (await Promise.all([false, true].map(stable => quote([classicLeg(from, to, stable)], amount)))).filter((q): q is NonNullable<typeof q> => q !== null);
    return tries.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1))[0] ?? null;
  };
  const out: SolidlyRouteQuote[] = [];
  const push = (q: NonNullable<Awaited<ReturnType<typeof quote>>>) => {
    const path = [q.legs[0].from, ...q.legs.map(l => l.to)];
    // The first Slipstream deployment keeps its plain ids; a later one carries its factory's first hex digits.
    const tag = q.legs.map(l => (l.tickSpacing !== undefined ? "cl" + l.tickSpacing + (v.slipstream && !same(l.factory, v.slipstream.factory) ? "#" + l.factory.slice(2, 8) : "") : l.stable ? "s" : "v")).join("-");
    out.push({ id: `solidly:${v.id}:${tag}${q.legs.length === 2 ? "@" + path[1].slice(2, 8) : ""}`, venueId: v.id, label: v.label, chainId: v.chainId, legs: q.legs, path, pools: q.pools, fees: q.feePips, tokenIn: a, tokenOut: b, amountIn, amountOut: q.amountOut, hops: q.legs.length === 1 ? 1 : 2, best: false });
  };
  // Direct routes, each middle token and the concentrated pools are tried at the same time (they
  // share pool reads through ctx); the results are listed in the same order as before.
  const twoHop = async (x: string) => {
    if (x === a || x === b) return null;
    const first = await bestLeg(a, x, amountIn);
    if (!first) return null;
    const second = await bestLeg(x, b, first.amountOut);
    if (!second) return null;
    return quote([first.legs[0], second.legs[0]], amountIn);
  };
  // Slipstream, per deployment: every listed tick spacing directly, and two hops through each middle token
  // (the best spacing of each leg, as the classic search does). The path is quoted whole by that deployment's
  // own quoter and re-checked leg by leg in proveRoute. A path stays inside one deployment and never mixes
  // with a classic leg.
  const concentrated = async () => {
    const one = async (c: SolidlySlipstreamSpec) => {
      let spacings: number[] = [];
      try { spacings = (await clSpacings(c, v, readers, block, ctx)).filter(isSpacing).slice(0, 12); } catch { spacings = []; }
      if (!spacings.length) return [];
      const leg = (from: string, to: string, tickSpacing: number): SolidlyLeg => ({ from, to, stable: false, factory: c.factory, tickSpacing });
      const bestClLeg = async (from: string, to: string, amount: bigint) => {
        const tries = (await Promise.all(spacings.map(ts => quote([leg(from, to, ts)], amount)))).filter((q): q is NonNullable<typeof q> => q !== null);
        return tries.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1))[0] ?? null;
      };
      const clTwoHop = async (x: string) => {
        if (x === a || x === b) return null;
        const first = await bestClLeg(a, x, amountIn);
        if (!first) return null;
        const second = await bestClLeg(x, b, first.amountOut);
        if (!second) return null;
        return quote([first.legs[0], second.legs[0]], amountIn);
      };
      const [direct, hops] = await Promise.all([
        Promise.all(spacings.map(ts => quote([leg(a, b, ts)], amountIn))),
        Promise.all(intermediates.slice(0, MAX_INTERMEDIATES).map(clTwoHop)),
      ]);
      return [...direct, ...hops];
    };
    return (await Promise.all(clSpecs(v).map(one))).flat();
  };
  const [direct, hops, cl] = await Promise.all([
    Promise.all([false, true].map(stable => quote([classicLeg(a, b, stable)], amountIn))),
    Promise.all(intermediates.slice(0, MAX_INTERMEDIATES).map(twoHop)),
    concentrated(),
  ]);
  for (const q of direct) if (q) push(q);
  for (const q of hops) if (q) push(q);
  for (const q of cl) if (q) push(q);
  return out;
}

/** Quotes every route of one Solidly venue for a token pair, agreed on all of its hosts. A venue whose reads fail or disagree yields nothing. */
export async function quoteSolidlyVenues(venues: readonly SolidlyVenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, intermediates: readonly string[], readers: V2Readers): Promise<SolidlyRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("SOLIDLY_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b) throw new Error("SOLIDLY_ROUTE_INVALID");
  const mids = intermediates.map(normalize).filter(x => x !== a && x !== b);
  return (await Promise.all(venues.map(v => quoteVenue(v, a, b, amountIn, mids, readers).catch(() => [] as SolidlyRouteQuote[])))).flat();
}

// ---- Plans ----

export type SolidlySwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; factory: string; router: string; slipstream?: SolidlySlipstreamSpec; pools: string[]; legs: SolidlyLeg[]; path: string[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

const routeStruct = (l: SolidlyLeg) => ({ from: l.from, to: l.to, stable: l.stable, factory: l.factory });

function encodeSwap(legs: readonly SolidlyLeg[], recipient: string, amountIn: bigint, amountOutMin: bigint, deadline: number): string {
  if (isCl(legs)) {
    if (legs.length > 1) return CL_ROUTER.encodeFunctionData("exactInput", [{ path: encodeSlipstreamPath(legs), recipient, deadline, amountIn, amountOutMinimum: amountOutMin }]);
    const l = legs[0];
    return CL_ROUTER.encodeFunctionData("exactInputSingle", [{ tokenIn: l.from, tokenOut: l.to, tickSpacing: l.tickSpacing, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }]);
  }
  return ROUTER.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, legs.map(routeStruct), recipient, deadline]);
}

/** Shape rules for a route: one or two classic legs of one factory, or exactly one Slipstream leg. */
function assertRouteShape(legs: readonly SolidlyLeg[], factory: string, slipstreams: readonly SolidlySlipstreamSpec[], tokenIn: string, tokenOut: string): void {
  const bad = () => new Error("SOLIDLY_CALLDATA_MISMATCH");
  if (legs.length < 1 || legs.length > 2) throw bad();
  const path = [legs[0].from, ...legs.map(l => l.to)];
  if (new Set(path.map(t => t.toLowerCase())).size !== path.length) throw bad();
  legs.forEach((l, i) => { if (i > 0 && !same(l.from, legs[i - 1].to)) throw bad(); });
  if (!same(path[0], tokenIn) || !same(path[path.length - 1], tokenOut)) throw bad();
  if (legs.some(l => l.tickSpacing !== undefined)) {
    // All Slipstream, all of one listed deployment: a classic leg beside a Slipstream one has no single router to send it to.
    if (legs.some(l => !isSpacing(l.tickSpacing) || l.stable || !same(l.factory, legs[0].factory)) || !slipstreams.some(c => same(legs[0].factory, c.factory))) throw bad();
  } else if (legs.some(l => !same(l.factory, factory))) throw bad();
}

/** Decodes the calldata and requires every field, including each route's stable flag and factory, to equal the plan. */
function assertCalldata(plan: SolidlySwapPlan): void {
  const r = plan.route, bad = () => new Error("SOLIDLY_CALLDATA_MISMATCH");
  assertRouteShape(r.legs, r.factory, r.slipstream ? [r.slipstream] : [], r.tokenIn, r.tokenOut);
  if (r.pools.length !== r.legs.length || r.path.length !== r.legs.length + 1 || r.path.some((t, i) => !same(t, i === 0 ? r.legs[0].from : r.legs[i - 1].to))) throw bad();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad();
  const cl = isCl(r.legs);
  const target = cl ? r.slipstream!.swapRouter : r.router;
  if (!same(plan.swap.to, target) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  if (cl && r.legs.length > 1) {
    const parsed = CL_ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
    if (!parsed || parsed.name !== "exactInput") throw bad();
    const p = parsed.args[0];
    if (String(p.path).toLowerCase() !== encodeSlipstreamPath(r.legs).toLowerCase() || !same(p.recipient, r.recipient) || BigInt(p.deadline) !== BigInt(plan.deadline)
      || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin) throw bad();
    return;
  }
  if (cl) {
    const parsed = CL_ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
    if (!parsed || parsed.name !== "exactInputSingle") throw bad();
    const p = parsed.args[0], l = r.legs[0];
    if (!same(p.tokenIn, l.from) || !same(p.tokenOut, l.to) || BigInt(p.tickSpacing) !== BigInt(l.tickSpacing as number) || !same(p.recipient, r.recipient) || BigInt(p.deadline) !== BigInt(plan.deadline)
      || BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin || BigInt(p.sqrtPriceLimitX96) !== 0n) throw bad();
    return;
  }
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw bad();
  const [amountIn, amountOutMin, routes, to, deadline] = parsed.args;
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline) || !same(to, r.recipient) || routes.length !== r.legs.length) throw bad();
  routes.forEach((q: { from: string; to: string; stable: boolean; factory: string }, i: number) => {
    const l = r.legs[i];
    if (!same(q.from, l.from) || !same(q.to, l.to) || q.stable !== l.stable || !same(q.factory, l.factory)) throw bad();
  });
}

/**
 * Builds a swap plan for a Solidly-style route. `routes` are the legs in swap order: one or two
 * classic legs of the venue's factory (each naming volatile or stable), or exactly one Slipstream leg
 * (with `tickSpacing`). Execution stays gated by V2_EXECUTION_CHAIN_IDS.
 */
export async function buildSolidlySwapPlan(input: { venue: SolidlyVenueSpec; routes: readonly SolidlyLeg[]; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<SolidlySwapPlan> {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("SOLIDLY_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("SOLIDLY_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("SOLIDLY_DEADLINE_INVALID");
  const recipient = normalize(input.recipient);
  const router = venue.router.toLowerCase(), clRouters = clSpecs(venue).map(c => c.swapRouter.toLowerCase());
  if (recipient === ZERO || recipient === router || clRouters.includes(recipient)) throw new Error("SOLIDLY_ADDRESS_INVALID");
  const legs: SolidlyLeg[] = input.routes.map(l => ({ from: normalize(l.from), to: normalize(l.to), stable: l.stable === true, factory: normalize(l.factory), ...(l.tickSpacing !== undefined ? { tickSpacing: l.tickSpacing } : {}) }));
  if (legs.length < 1) throw new Error("SOLIDLY_ROUTE_INVALID");
  try { assertRouteShape(legs, venue.factory, clSpecs(venue), legs[0].from, legs[legs.length - 1].to); } catch { throw new Error("SOLIDLY_ROUTE_INVALID"); }
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveRoute(venue, legs, amountIn, readers, block, "SOLIDLY_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("SOLIDLY_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const cl = isCl(legs);
  const spec = cl ? clSpecFor(venue, legs[0].factory)! : venue.slipstream;
  const target = cl ? spec!.swapRouter.toLowerCase() : router;
  const path = [legs[0].from, ...legs.map(l => l.to)];
  const base = {
    chainId: venue.chainId,
    approval: { token: path[0], spender: target, amount: amountIn },
    swap: { to: target, data: encodeSwap(legs, recipient, amountIn, amountOutMin, deadline), value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], factory: venue.factory.toLowerCase(), router, ...(spec ? { slipstream: { factory: spec.factory.toLowerCase(), quoter: spec.quoter.toLowerCase(), swapRouter: spec.swapRouter.toLowerCase(), ...(spec.quoterKind ? { quoterKind: spec.quoterKind } : {}) } } : {}), pools: proof.pools, legs, path, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.solidly-route-quote.v1", base.chainId, target, base.route.factory, proof.pools, legs.map(l => [l.from, l.to, l.stable, l.factory, l.tickSpacing ?? null]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: SolidlySwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the venue at a fresh agreed block just before signing. A changed pool identity aborts
 * with SOLIDLY_IDENTITY_MISMATCH; a quote below the signed minimum with SOLIDLY_QUOTE_BELOW_MINIMUM.
 * With `nowSeconds` it also refuses an expired deadline or one further out than 300 s.
 */
export async function revalidateSolidlySwapPlan(plan: SolidlySwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("SOLIDLY_DEADLINE_INVALID");
  const r = plan.route;
  const ref: SolidlyRef = { chainId: plan.chainId, rpcs: r.rpcs, factory: r.factory, router: r.router, slipstream: r.slipstream };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveRoute(ref, r.legs, r.amountIn, readers, block, "SOLIDLY_IDENTITY_MISMATCH", newCtx(), r.pools);
  if (proof.amountOut < plan.amountOutMin) throw new Error("SOLIDLY_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
