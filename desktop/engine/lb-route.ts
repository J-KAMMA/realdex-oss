// New for RealDEX (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { isRpcReadFailure } from "./price-history";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Pure planning for LFJ (Trader Joe) Liquidity Book v2.1 and v2.2 through the LBRouter v2.2. Nothing here
// signs, sends or approves anything: it only reads (agreed across every listed host at one block) and
// builds a plan the caller must still show to the user and have signed locally. Execution is gated by the
// same V2_EXECUTION_CHAIN_IDS constant as the other venues.
//
// A pool is found in the factory's own registry (getAllLBPairs, skipping pools it marks ignoredForRouting)
// and priced by the pool itself (LBPair.getSwapOut, which must take the whole input), cross-checked against
// the router's getSwapOut at the same block. The quoter contract is never used. Execution goes through
// LBRouter.swapExactTokensForTokens with a Path of (binStep, version, token) per hop: the user approves the
// router for exactly the input amount and the router pays `to` directly. RealDEX takes no fee.
//
// Where the listed addresses come from (developers.lfj.gg/deployment-addresses/avalanche and /arbitrum,
// checked on chain on Avalanche C-Chain and Arbitrum One, 2026-12-04): LBRouter v2.2 0x18556DA13313f3532c54711497A8FedAC273220E
// and the LBFactory v2.2 0xb43120c4745967fa9b93E79C149E66B0f2D6Fe0c and v2.1 0x8e42f2F4101563bF679975178e880FD87d3eFd4e are the same on
// both chains; the router reports them through getFactory() and getFactoryV2_1(), and the verified source is joe-v2 LBRouter.sol.
// KyberSwap routes through these pools as "traderjoe-v21" and "traderjoe-v22" (see route-hints.ts).
//
// Pharaoh DLMM on Avalanche (docs.phar.gg contract addresses, checked on chain 2026-12-04): DLMMFactory 0xEb480050b016f6c6d45203D2346B68bDDDa23D4D and
// DLMMRouter 0xff2BEFC4ff86CB0f3e8D3d9D6200B7A05BF5D93d are a v2.1 Liquidity Book: the router has only getFactory() (it names the DLMMFactory), the pools report
// getTokenX/getTokenY/getBinStep/getFactory, and the router accepts Path version 2 (V2_1) and reverts for 1 and 3. Such a venue lists `factory: null`.
// Kyber calls its pools "pharaoh-lb" (poolType liquiditybook-v21).

export const LB_VENUES_SCHEMA = "realdex.lb-venues.v1";
const MAX_VENUES = 30;
const MAX_INTERMEDIATES = 4;
const MAX_PAIRS_PER_HOP = 12;
const ZERO = "0x0000000000000000000000000000000000000000";
const ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const UINT128_MAX = (1n << 128n) - 1n;
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "router", "factory", "factoryV21"] as const;

/** LBRouter's Version enum: V2_1 is 2, V2_2 is 3. The older versions are never planned. */
export const LB_VERSION_V21 = 2, LB_VERSION_V22 = 3;
export type LbVersion = typeof LB_VERSION_V21 | typeof LB_VERSION_V22;

export type LbVenueSpec = { id: string; label: string; kind: "lfj-lb"; chainId: number; rpcs: string[]; /** LBRouter v2.2. */ router: string; /** LBFactory v2.2; null for a router that has only the v2.1 factory (Pharaoh DLMM), whose getFactory() then names factoryV21. */ factory: string | null; /** LBFactory v2.1. */ factoryV21: string };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("LB_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied LFJ venue list. Unknown fields, kinds or shapes are refused. */
export function parseLbVenues(input: unknown): LbVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (keys.some(key => !(key in item)) || Object.keys(item).some(name => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "LB_VENUES_INVALID");
  if (list.schema !== LB_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("LB_VENUES_INVALID");
  const venues = list.venues.map((value): LbVenueSpec => {
    const item = exact(value, VENUE_KEYS, "LB_VENUES_ENTRY_INVALID");
    if (item.kind !== "lfj-lb") throw new Error("LB_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("LB_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("LB_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("LB_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const router = address(item.router), factory = item.factory === null ? null : address(item.factory), factoryV21 = address(item.factoryV21);
    if (new Set([router, factory, factoryV21].filter(a => a !== null)).size !== (factory === null ? 2 : 3)) throw new Error("LB_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "lfj-lb", chainId: item.chainId as number, rpcs, router, factory, factoryV21 };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("LB_VENUES_ENTRY_INVALID");
  return venues;
}

const FACTORY = new Interface([
  "function getAllLBPairs(address tokenX, address tokenY) view returns ((uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting)[] lbPairsAvailable)",
  "function getLBPairInformation(address tokenA, address tokenB, uint256 binStep) view returns ((uint16 binStep, address LBPair, bool createdByOwner, bool ignoredForRouting) lbPairInformation)",
]);
const PAIR = new Interface([
  "function getTokenX() view returns (address)", "function getTokenY() view returns (address)", "function getBinStep() view returns (uint16)", "function getFactory() view returns (address)",
  "function getSwapOut(uint128 amountIn, bool swapForY) view returns (uint128 amountInLeft, uint128 amountOut, uint128 fee)",
]);
const ROUTER = new Interface([
  "function getFactory() view returns (address)", "function getFactoryV2_1() view returns (address)",
  "function getSwapOut(address lbPair, uint128 amountIn, bool swapForY) view returns (uint128 amountInLeft, uint128 amountOut, uint128 fee)",
  "function swapExactTokensForTokens(uint256 amountIn, uint256 amountOutMin, (uint256[] pairBinSteps, uint8[] versions, address[] tokenPath) path, address to, uint256 deadline) returns (uint256 amountOut)",
]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("LB_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("LB_ADDRESS_INVALID"); } };
const identity = (decode: () => unknown) => { try { return decode(); } catch { throw new Error("LB_IDENTITY_MISMATCH"); } };

/** One hop: the pool a (binStep, version) of the pair names. */
export type LbLeg = { from: string; to: string; binStep: number; version: LbVersion; pair: string };

type LbRef = Pick<LbVenueSpec, "chainId" | "rpcs" | "router" | "factory" | "factoryV21">;
type Ctx = { linkage: Map<string, Promise<void>>; swaps: Map<string, Promise<SwapRead>>; sides: Map<string, Promise<string>> };
const newCtx = (): Ctx => ({ linkage: new Map(), swaps: new Map(), sides: new Map() });
type SwapRead = { amountOut: bigint; feePips: number };
const factoryOf = (v: LbRef, version: LbVersion): string => { if (version === LB_VERSION_V22) { if (v.factory === null) throw new Error("LB_IDENTITY_MISMATCH"); return v.factory; } return v.factoryV21; };

async function assertChain(v: LbRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("LB_CHAIN_MISMATCH");
}

/** The router must name both listed factories: it is the router that will resolve every pool of the Path. */
async function assertLinkage(v: LbRef, readers: V2Readers, block: number, ctx: Ctx): Promise<void> {
  const key = `${v.chainId}|${v.router}|${v.factory}|${v.factoryV21}|${block}`;
  let linked = ctx.linkage.get(key);
  if (!linked) {
    linked = (async () => {
      if (v.factory === null) {
        // A v2.1 router names its one factory through getFactory().
        if (wordAddress(await readers.call(v.rpcs, v.router, ROUTER.encodeFunctionData("getFactory"), block)) !== v.factoryV21.toLowerCase()) throw new Error("LB_IDENTITY_MISMATCH");
        return;
      }
      const [f22, f21] = await Promise.all([readers.call(v.rpcs, v.router, ROUTER.encodeFunctionData("getFactory"), block), readers.call(v.rpcs, v.router, ROUTER.encodeFunctionData("getFactoryV2_1"), block)]);
      if (wordAddress(f22) !== v.factory.toLowerCase() || wordAddress(f21) !== v.factoryV21.toLowerCase()) throw new Error("LB_IDENTITY_MISMATCH");
    })();
    ctx.linkage.set(key, linked);
    linked.catch(() => ctx.linkage.delete(key));
  }
  return linked;
}

/**
 * Every pool of the pair the two factories list and route through, as (binStep, version, pair); all are quoted. A factory whose read fails is left out here:
 * bestRoute sees the failed read and repeats the whole search once, so a transient host failure does not silently change the answer.
 */
async function listPairs(v: LbRef, from: string, to: string, readers: V2Readers, block: number): Promise<{ binStep: number; version: LbVersion; pair: string }[]> {
  const out: { binStep: number; version: LbVersion; pair: string }[] = [];
  const reads = await Promise.all(((v.factory === null ? [LB_VERSION_V21] : [LB_VERSION_V22, LB_VERSION_V21]) as readonly LbVersion[]).map(async version => {
    try {
      const raw = await readers.call(v.rpcs, factoryOf(v, version), FACTORY.encodeFunctionData("getAllLBPairs", [from, to]), block);
      return { version, entries: identity(() => FACTORY.decodeFunctionResult("getAllLBPairs", raw)[0] as unknown as { binStep: bigint; LBPair: string; ignoredForRouting: boolean }[]) as { binStep: bigint; LBPair: string; ignoredForRouting: boolean }[] };
    } catch { return { version, entries: [] }; }
  }));
  for (const { version, entries } of reads) for (const e of entries) {
    if (e.ignoredForRouting) continue;
    const pair = e.LBPair.toLowerCase();
    if (pair === ZERO || !Number.isSafeInteger(Number(e.binStep)) || Number(e.binStep) <= 0) continue;
    out.push({ binStep: Number(e.binStep), version, pair });
  }
  return out.slice(0, MAX_PAIRS_PER_HOP);
}

/**
 * Proves one leg: the factory of its version lists this pool for (from, to, binStep), the pool is not ignored for
 * routing, and the pool itself reports the same two tokens, bin step and factory. Returns the swap direction.
 */
async function proveLeg(v: LbRef, leg: LbLeg, readers: V2Readers, block: number, failure: string): Promise<{ swapForY: boolean }> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const factory = factoryOf(v, leg.version);
  const infoRaw = await call(factory, FACTORY.encodeFunctionData("getLBPairInformation", [leg.from, leg.to, leg.binStep])).catch(reason => { if (reason instanceof Error && isRpcReadFailure(reason)) throw reason; throw new Error(failure); });
  const info = identity(() => FACTORY.decodeFunctionResult("getLBPairInformation", infoRaw)[0] as unknown as { binStep: bigint; LBPair: string; ignoredForRouting: boolean });
  const listed = (info as { LBPair: string }).LBPair.toLowerCase();
  if (listed === ZERO) throw new Error(failure);
  if (listed !== leg.pair.toLowerCase() || Number((info as { binStep: bigint }).binStep) !== leg.binStep || (info as { ignoredForRouting: boolean }).ignoredForRouting) throw new Error("LB_IDENTITY_MISMATCH");
  const [x, y, step, pairFactory] = await Promise.all([PAIR.encodeFunctionData("getTokenX"), PAIR.encodeFunctionData("getTokenY"), PAIR.encodeFunctionData("getBinStep"), PAIR.encodeFunctionData("getFactory")].map(data => call(listed, data)));
  const tokenX = wordAddress(x), tokenY = wordAddress(y);
  if (!isWord(step) || Number(BigInt(step)) !== leg.binStep || wordAddress(pairFactory) !== factory.toLowerCase()) throw new Error("LB_IDENTITY_MISMATCH");
  if (!((tokenX === leg.from.toLowerCase() && tokenY === leg.to.toLowerCase()) || (tokenX === leg.to.toLowerCase() && tokenY === leg.from.toLowerCase()))) throw new Error("LB_IDENTITY_MISMATCH");
  return { swapForY: tokenX === leg.from.toLowerCase() };
}

/** The pool's own getSwapOut and (with `crossCheck`, always when a plan is built or re-proved) the router's must agree on a swap that the pool fills completely. */
function readSwap(v: LbRef, pair: string, amountIn: bigint, swapForY: boolean, readers: V2Readers, block: number, failure: string, ctx: Ctx, crossCheck = true): Promise<SwapRead> {
  const key = `${v.chainId}|${pair}|${amountIn}|${swapForY}|${crossCheck ? "x" : "p"}|${block}`;
  let p = ctx.swaps.get(key);
  if (!p) {
    p = (async () => {
      if (amountIn <= 0n || amountIn > UINT128_MAX) throw new Error(failure);
      const [fromPair, fromRouter] = await Promise.all([
        readers.call(v.rpcs, pair, PAIR.encodeFunctionData("getSwapOut", [amountIn, swapForY]), block),
        crossCheck ? readers.call(v.rpcs, v.router, ROUTER.encodeFunctionData("getSwapOut", [pair, amountIn, swapForY]), block) : Promise.resolve(null),
      ]).catch(reason => { if (reason instanceof Error && isRpcReadFailure(reason)) throw reason; throw new Error(failure); });
      const [leftA, outA, feeA] = identity(() => PAIR.decodeFunctionResult("getSwapOut", fromPair) as unknown as bigint[]) as bigint[];
      if (fromRouter !== null) {
        const [leftB, outB, feeB] = identity(() => ROUTER.decodeFunctionResult("getSwapOut", fromRouter) as unknown as bigint[]) as bigint[];
        if (leftA !== leftB || outA !== outB || feeA !== feeB) throw new Error("LB_IDENTITY_MISMATCH");
      }
      if (leftA !== 0n || outA <= 0n) throw new Error(failure);
      return { amountOut: outA, feePips: Number((feeA * 1_000_000n) / amountIn) };
    })();
    ctx.swaps.set(key, p);
  }
  return p;
}

type PathProof = { amountOut: bigint; feePips: number[] };

/** Proves every leg of a path and quotes it hop by hop, all at one block on every host. */
async function provePath(v: LbRef, legs: readonly LbLeg[], amountIn: bigint, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx()): Promise<PathProof> {
  await assertLinkage(v, readers, block, ctx);
  const directions = await Promise.all(legs.map(leg => proveLeg(v, leg, readers, block, failure)));
  let amount = amountIn;
  const feePips: number[] = [];
  for (let i = 0; i < legs.length; i++) {
    const swap = await readSwap(v, legs[i].pair, amount, directions[i].swapForY, readers, block, failure, ctx);
    amount = swap.amountOut;
    feePips.push(swap.feePips);
  }
  return { amountOut: amount, feePips };
}

// ---- Quotes for the unified list ----

export type LbRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  legs: LbLeg[];
  /** Token addresses in swap order, length 2 (direct) or 3 (two-hop). */
  path: string[]; pools: string[];
  /** Pool fee of each hop in millionths (3000 is 0.3%): the fee the pool reports for that swap, base plus variable. */
  fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1 | 2; best: false;
};

/** One route of one venue at one amount (see quoteSolidlyRoute): proved and quoted at the readers' head block. */
export async function quoteLbRoute(v: LbVenueSpec, legs: readonly LbLeg[], amount: bigint, readers: V2Readers): Promise<PathProof> {
  await assertChain(v, readers);
  return provePath(v, legs, amount, readers, await readers.head(v.rpcs), "LB_POOL_NOT_FOUND");
}

const tagOf = (legs: readonly LbLeg[]) => legs.map(l => `${l.binStep}v${l.version === LB_VERSION_V22 ? 22 : 21}`).join("-");

/**
 * Quotes one token pair on every listed LFJ venue of the chain: the best direct pool, and the best two-hop path through each
 * middle token (the best pool of each hop). Each amount is agreed on all of the venue's hosts. A venue whose reads fail or
 * disagree yields nothing.
 */
export async function quoteLbVenues(venues: readonly LbVenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, intermediates: readonly string[], readers: V2Readers): Promise<LbRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("LB_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b || a === ETH_PLACEHOLDER || b === ETH_PLACEHOLDER) throw new Error("LB_ROUTE_INVALID");
  const one = async (v: LbVenueSpec): Promise<LbRouteQuote[]> => {
    await assertChain(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx();
    await assertLinkage(v, readers, block, ctx);
    const tokenXOf = async (pair: string): Promise<string> => {
      let p = ctx.sides.get(pair);
      if (!p) { p = readers.call(v.rpcs, pair, PAIR.encodeFunctionData("getTokenX"), block).then(wordAddress); ctx.sides.set(pair, p); }
      return p;
    };
    const bestLeg = async (from: string, to: string, amount: bigint): Promise<{ leg: LbLeg; amountOut: bigint; feePips: number } | null> => {
      const pairs = await listPairs(v, from, to, readers, block);
      const tries = await Promise.all(pairs.map(async p => {
        const leg: LbLeg = { from, to, binStep: p.binStep, version: p.version, pair: p.pair };
        // The factory itself named this pool for (from, to), so the list stage reads only the swap direction and the pool's own quote;
        // the full proof (factory entry, tokens, bin step, factory of the pool) and the router cross-check run when a plan is built and re-proved.
        try {
          const swapForY = (await tokenXOf(p.pair)) === from;
          const swap = await readSwap(v, p.pair, amount, swapForY, readers, block, "LB_POOL_NOT_FOUND", ctx, false);
          return { leg, amountOut: swap.amountOut, feePips: swap.feePips };
        } catch { return null; }
      }));
      return tries.filter((t): t is NonNullable<typeof t> => t !== null).sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1))[0] ?? null;
    };
    const route = (legs: LbLeg[], amountOut: bigint, feePips: number[]): LbRouteQuote => {
      const path = [legs[0].from, ...legs.map(l => l.to)];
      return { id: `lb:${v.id}:${tagOf(legs)}${legs.length === 2 ? "@" + path[1].slice(2, 8) : ""}`, venueId: v.id, label: v.label, chainId: v.chainId, legs, path, pools: legs.map(l => l.pair), fees: feePips, tokenIn: a, tokenOut: b, amountIn, amountOut, hops: legs.length === 1 ? 1 : 2, best: false };
    };
    const twoHop = async (x: string): Promise<LbRouteQuote | null> => {
      if (x === a || x === b) return null;
      const first = await bestLeg(a, x, amountIn);
      if (!first) return null;
      const second = await bestLeg(x, b, first.amountOut);
      if (!second) return null;
      return route([first.leg, second.leg], second.amountOut, [first.feePips, second.feePips]);
    };
    const [direct, hops] = await Promise.all([
      bestLeg(a, b, amountIn),
      Promise.all([...new Set(intermediates.map(normalize))].slice(0, MAX_INTERMEDIATES).map(x => twoHop(x).catch(() => null))),
    ]);
    return [...(direct ? [route([direct.leg], direct.amountOut, [direct.feePips])] : []), ...hops.filter((q): q is LbRouteQuote => q !== null)];
  };
  return (await Promise.all(venues.map(v => one(v).catch(() => [] as LbRouteQuote[])))).flat();
}

// ---- Plans ----

export type LbSwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  /** Unix seconds: the router reverts after this time. */
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; router: string; factory: string | null; factoryV21: string; pools: string[]; legs: LbLeg[]; path: string[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** The path is contiguous from tokenIn to tokenOut, at most two hops, on versions 2.1 and 2.2 only. */
function assertLegs(r: LbSwapPlan["route"]): void {
  const bad = () => new Error("LB_CALLDATA_MISMATCH");
  if (r.legs.length < 1 || r.legs.length > 2 || r.path.length !== r.legs.length + 1 || r.pools.length !== r.legs.length) throw bad();
  if (!same(r.path[0], r.tokenIn) || !same(r.path[r.path.length - 1], r.tokenOut) || same(r.tokenIn, r.tokenOut) || same(r.tokenIn, ETH_PLACEHOLDER) || same(r.tokenOut, ETH_PLACEHOLDER)) throw bad();
  r.legs.forEach((l, i) => {
    if (!same(l.from, r.path[i]) || !same(l.to, r.path[i + 1]) || !same(l.pair, r.pools[i]) || (l.version !== LB_VERSION_V21 && l.version !== LB_VERSION_V22) || !Number.isSafeInteger(l.binStep) || l.binStep <= 0 || l.binStep > 0xffff) throw bad();
  });
}

/** Decodes the calldata and requires every field to equal the plan. */
function assertCalldata(plan: LbSwapPlan): void {
  const r = plan.route, bad = () => new Error("LB_CALLDATA_MISMATCH");
  assertLegs(r);
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad();
  if (!same(plan.swap.to, r.router) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  const parsed = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "swapExactTokensForTokens") throw bad();
  const [amountIn, amountOutMin, path, to, deadline] = parsed.args;
  const steps = (path.pairBinSteps as bigint[]).map(Number), versions = (path.versions as bigint[]).map(Number), tokens = (path.tokenPath as string[]);
  if (BigInt(amountIn) !== r.amountIn || BigInt(amountOutMin) !== plan.amountOutMin || !same(to, r.recipient) || Number(deadline) !== plan.deadline) throw bad();
  if (steps.length !== r.legs.length || versions.length !== r.legs.length || tokens.length !== r.path.length) throw bad();
  if (steps.some((s, i) => s !== r.legs[i].binStep) || versions.some((s, i) => s !== r.legs[i].version) || tokens.some((t, i) => !same(t, r.path[i]))) throw bad();
}

/**
 * Builds a swap plan for one LFJ venue: approve the router for exactly `amountIn`, then
 * LBRouter.swapExactTokensForTokens(amountIn, amountOutMin, Path, recipient, deadline). Execution stays gated by
 * V2_EXECUTION_CHAIN_IDS. Every token must be an ERC-20 address (wrapped native, not the ETH placeholder).
 */
export async function buildLbSwapPlan(input: { venue: LbVenueSpec; legs: readonly LbLeg[]; tokenIn: string; tokenOut: string; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<LbSwapPlan> {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("LB_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("LB_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("LB_DEADLINE_INVALID");
  const recipient = normalize(input.recipient), tokenIn = normalize(input.tokenIn), tokenOut = normalize(input.tokenOut);
  const router = venue.router.toLowerCase();
  if (recipient === ZERO || recipient === router) throw new Error("LB_ADDRESS_INVALID");
  const legs = input.legs.map((l): LbLeg => ({ from: normalize(l.from), to: normalize(l.to), binStep: l.binStep, version: l.version, pair: normalize(l.pair) }));
  const path = [legs[0]?.from ?? ZERO, ...legs.map(l => l.to)];
  const draft = { venueId: venue.id, rpcs: [...venue.rpcs], router, factory: venue.factory?.toLowerCase() ?? null, factoryV21: venue.factoryV21.toLowerCase(), pools: legs.map(l => l.pair), legs, path, tokenIn, tokenOut, amountIn, recipient, slippageBps, block: 0 };
  assertLegs(draft);
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await provePath(venue, legs, amountIn, readers, block, "LB_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("LB_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const pathArg = { pairBinSteps: legs.map(l => l.binStep), versions: legs.map(l => l.version), tokenPath: path };
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: ROUTER.encodeFunctionData("swapExactTokensForTokens", [amountIn, amountOutMin, pathArg, recipient, deadline]), value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { ...draft, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.lb-route-quote.v1", base.chainId, router, legs.map(l => [l.pair, l.binStep, l.version]), path, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: LbSwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the router linkage and every pool at a fresh agreed block just before signing. A pool the factory no
 * longer lists (or now ignores for routing) aborts with LB_IDENTITY_MISMATCH or LB_POOL_NOT_FOUND, a quote below the
 * signed minimum with LB_QUOTE_BELOW_MINIMUM. With `nowSeconds` it also refuses an expired plan or one dated further out than 300 s.
 */
export async function revalidateLbSwapPlan(plan: LbSwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("LB_DEADLINE_INVALID");
  const r = plan.route;
  const ref: LbRef = { chainId: plan.chainId, rpcs: r.rpcs, router: r.router, factory: r.factory, factoryV21: r.factoryV21 };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await provePath(ref, r.legs, r.amountIn, readers, block, "LB_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("LB_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
