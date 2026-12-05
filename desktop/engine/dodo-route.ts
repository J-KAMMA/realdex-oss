// Ported from J-KAMMA/realdex-oss src/v01/dodo-route.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Pure planning for DODO V2 pools (DPP, DSP and DVM: on-chain PMM pools) through DODOV2Proxy02.
// Nothing here signs, sends or approves anything: it only reads (every answer agreed across every
// listed host at one block) and builds a plan the caller must still show to the user and have
// signed locally. Execution is gated by the same V2_EXECUTION_CHAIN_IDS constant as V2 and V3.
//
// Trust. The proxy does not check the pools it is given, and it pulls the user's tokens into the
// first one. A pool is therefore accepted only if one of the listed official DODO factories
// registers it (factory.getDODOPool(base, quote) names it) for exactly its own base and quote.
// Route hints from an outside finder may name pools, never amounts: a hinted pool goes through the
// same registry check, and every amount is read from the pool's own querySellBase/querySellQuote.
//
// Why the proxy and not the pool. A pool's sellBase/sellQuote reads its input from the token
// balance it already holds, so the tokens must be moved in first. Only the official
// DODOApproveProxy can pull a user's tokens into a pool, and only an allowed proxy may call it;
// DODOV2Proxy02.dodoSwapV2TokenToToken is that one atomic path (claim, hop pools, balance check
// against a minimum). It has no broker fee and takes no fee of its own. Its output goes to the
// sender, so a plan exists only when the recipient is the sender.

// Where dodo-venues.example.json's addresses come from (read 2026-12-03, each also checked on chain):
//  - DODO's contract list, linked from docs.dodoex.io/en/developer/contracts/dodo-v1-v2/contracts-address:
//    https://api.dodoex.io/dodo-contract/list?version=v1,v2 gives, for chain 8453 and 42161, "DODOV2Proxy"
//    (the DODOV2Proxy02 code, whose source is github.com/DODOEX/contractV2 contracts/SmartRoute/DODOV2Proxy02.sol),
//    DODOApprove, DODOApproveProxy, DVMFactory, DPPFactory and DSPFactory.
//  - Arbitrum's second DPP factory (0xDdB1...94A9) is not in that list; it is what the listed proxy itself
//    returns from _DPP_FACTORY_(), so it is the proxy's own factory.
//  - On chain: proxy._DODO_APPROVE_PROXY_() = approveProxy, approveProxy._DODO_APPROVE_() = approve,
//    approve._DODO_PROXY_() = approveProxy, approveProxy.isAllowedProxy(proxy) = true, and on both chains
//    proxy._DVM_FACTORY_() = the listed DVMFactory (assertLinkage repeats the first four at every plan).
//  - Avalanche (43114) and Linea (59144), added 2026-12-04 from the same DODO list: Avalanche DODOV2Proxy 0x2cD1...Ea26, DODOApprove 0xCFea...e470,
//    DODOApproveProxy 0x96a7...3Dc4, DVM/DPP/DSP factories 0xfF13...8aE6a, 0xb786...655a, 0x2b0d...D2fE; Linea DODOV2Proxy 0x4CAD...5F33,
//    DODOApprove 0x6de4...BeB1, DODOApproveProxy 0xCb3d...495e, DVM/DPP/DSP factories 0xc0F9...60f7, 0x97bB...6A83, 0x2933...DEBEE. On chain the four
//    linkage reads of assertLinkage pass on both, and a pool Kyber routed through (Avalanche 0x2939...1B34, DPP; Linea DVM/DPP/DSP pools) is listed by the matching
//    factory. Polygon is left out: the list's DODOV2Proxy there (0x4589...ef0d) is not allowed by its own DODOApproveProxy's current approve proxy (isAllowedProxy is false).
export const DODO_VENUES_SCHEMA = "realdex.dodo-venues.v1";
const MAX_VENUES = 30;
const MAX_FACTORIES = 8;
const MAX_INTERMEDIATES = 4;
/** Registered pools read per factory and direction when no hint names the pools (the lists can run past a hundred on Base). */
export const DODO_MAX_POOLS_PER_FACTORY = 8;
const MAX_DIRECT_ROUTES = 3;
const ZERO = "0x0000000000000000000000000000000000000000";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "proxy", "approve", "approveProxy", "factories"] as const;

export type DodoVenueSpec = { id: string; label: string; kind: "dodo"; chainId: number; rpcs: string[]; proxy: string; approve: string; approveProxy: string; factories: string[] };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("DODO_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied DODO venue list. Unknown fields, kinds or shapes are refused. */
export function parseDodoVenues(input: unknown): DodoVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (keys.some(key => !(key in item)) || Object.keys(item).some(name => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "DODO_VENUES_INVALID");
  if (list.schema !== DODO_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("DODO_VENUES_INVALID");
  const venues = list.venues.map((value): DodoVenueSpec => {
    const item = exact(value, VENUE_KEYS, "DODO_VENUES_ENTRY_INVALID");
    if (item.kind !== "dodo") throw new Error("DODO_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("DODO_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("DODO_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("DODO_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    if (!Array.isArray(item.factories) || item.factories.length < 1 || item.factories.length > MAX_FACTORIES) throw new Error("DODO_VENUES_ENTRY_INVALID");
    const proxy = address(item.proxy), approve = address(item.approve), approveProxy = address(item.approveProxy);
    const factories = item.factories.map(address);
    const all = [proxy, approve, approveProxy, ...factories];
    if (new Set(all).size !== all.length) throw new Error("DODO_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "dodo", chainId: item.chainId as number, rpcs, proxy, approve, approveProxy, factories };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("DODO_VENUES_ENTRY_INVALID");
  return venues;
}

const PROXY = new Interface([
  "function _DODO_APPROVE_PROXY_() view returns (address)",
  "function dodoSwapV2TokenToToken(address fromToken, address toToken, uint256 fromTokenAmount, uint256 minReturnAmount, address[] dodoPairs, uint256 directions, bool isIncentive, uint256 deadLine) returns (uint256 returnAmount)",
]);
const APPROVE_PROXY = new Interface(["function _DODO_APPROVE_() view returns (address)", "function isAllowedProxy(address) view returns (bool)"]);
const APPROVE = new Interface(["function _DODO_PROXY_() view returns (address)"]);
const FACTORY = new Interface(["function getDODOPool(address,address) view returns (address[])", "function getDODOPoolBidirection(address,address) view returns (address[],address[])"]);
const POOL = new Interface([
  "function _BASE_TOKEN_() view returns (address)", "function _QUOTE_TOKEN_() view returns (address)", "function _LP_FEE_RATE_() view returns (uint256)",
  "function querySellBase(address trader, uint256 payBaseAmount) view returns (uint256 receiveQuoteAmount, uint256 mtFee)",
  "function querySellQuote(address trader, uint256 payQuoteAmount) view returns (uint256 receiveBaseAmount, uint256 mtFee)",
]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("DODO_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const wordBool = (data: string) => { if (!isWord(data) || BigInt(data) > 1n) throw new Error("DODO_IDENTITY_MISMATCH"); return BigInt(data) === 1n; };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("DODO_ADDRESS_INVALID"); } };
const addressList = (iface: Interface, name: string, data: string, index: number): string[] => {
  try { return (iface.decodeFunctionResult(name, data)[index] as string[]).map(a => a.toLowerCase()); } catch { throw new Error("DODO_IDENTITY_MISMATCH"); }
};

/** One hop: sell `from` into `pool` for `to`. `sellBase` says which side of the pool `from` is. */
export type DodoLeg = { pool: string; from: string; to: string; sellBase: boolean };

type DodoRef = Pick<DodoVenueSpec, "chainId" | "rpcs" | "proxy" | "approve" | "approveProxy" | "factories">;
type PoolRead = { base: string; quote: string };
type Registered = { factory: string };
type Ctx = { pools: Map<string, Promise<PoolRead>>; registry: Map<string, Promise<Registered>>; linkage: Map<string, Promise<void>> };
const newCtx = (): Ctx => ({ pools: new Map(), registry: new Map(), linkage: new Map() });

async function assertChain(v: DodoRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("DODO_CHAIN_MISMATCH");
}

/** The proxy must pull through the listed DODOApproveProxy, which must use the listed DODOApprove, which must answer to that same proxy; and the proxy must be one the approve proxy allows. */
async function assertLinkage(v: DodoRef, readers: V2Readers, block: number): Promise<void> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const [proxyApproveProxy, approveOfProxy, approveProxyOfApprove, allowed] = await Promise.all([
    call(v.proxy, PROXY.encodeFunctionData("_DODO_APPROVE_PROXY_")),
    call(v.approveProxy, APPROVE_PROXY.encodeFunctionData("_DODO_APPROVE_")),
    call(v.approve, APPROVE.encodeFunctionData("_DODO_PROXY_")),
    call(v.approveProxy, APPROVE_PROXY.encodeFunctionData("isAllowedProxy", [v.proxy])),
  ]);
  if (wordAddress(proxyApproveProxy) !== v.approveProxy.toLowerCase() || wordAddress(approveOfProxy) !== v.approve.toLowerCase()
    || wordAddress(approveProxyOfApprove) !== v.approveProxy.toLowerCase() || !wordBool(allowed)) throw new Error("DODO_IDENTITY_MISMATCH");
}

/** The pool's own base and quote token. */
async function readPoolTokens(v: DodoRef, pool: string, readers: V2Readers, block: number): Promise<PoolRead> {
  const [b, q] = await Promise.all([readers.call(v.rpcs, pool, POOL.encodeFunctionData("_BASE_TOKEN_"), block), readers.call(v.rpcs, pool, POOL.encodeFunctionData("_QUOTE_TOKEN_"), block)]);
  const base = wordAddress(b), quote = wordAddress(q);
  if (base === ZERO || quote === ZERO || base === quote) throw new Error("DODO_IDENTITY_MISMATCH");
  return { base, quote };
}

/** Proves some listed official factory registers `pool` for exactly (base, quote). Anything else is DODO_POOL_NOT_REGISTERED. */
async function readRegistration(v: DodoRef, pool: string, base: string, quote: string, readers: V2Readers, block: number): Promise<Registered> {
  const answers = await Promise.all(v.factories.map(async factory => ({ factory, pools: addressList(FACTORY, "getDODOPool", await readers.call(v.rpcs, factory, FACTORY.encodeFunctionData("getDODOPool", [base, quote]), block), 0) })));
  const hit = answers.find(a => a.pools.includes(pool));
  if (!hit) throw new Error("DODO_POOL_NOT_REGISTERED");
  return { factory: hit.factory };
}

type RouteProof = { legs: DodoLeg[]; factories: string[]; amountOut: bigint; feePips: number[] };

/** Reads and registry-checks every pool of the route and quotes it hop by hop with the pool's own query, all at one block on every host. */
async function proveRoute(v: DodoRef, legs: readonly Pick<DodoLeg, "pool" | "from" | "to">[], amountIn: bigint, trader: string, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx(), expectedPools?: readonly string[]): Promise<RouteProof> {
  const lk = `${v.chainId}|${v.proxy}|${v.approveProxy}|${v.approve}|${block}`;
  let linked = ctx.linkage.get(lk);
  if (!linked) { linked = assertLinkage(v, readers, block); ctx.linkage.set(lk, linked); }
  const reads = legs.map(async leg => {
    const pk = `${v.chainId}|${leg.pool}|${block}`;
    let tokens = ctx.pools.get(pk);
    if (!tokens) { tokens = readPoolTokens(v, leg.pool, readers, block); ctx.pools.set(pk, tokens); }
    const { base, quote } = await tokens;
    const sellBase = same(leg.from, base);
    if (!(sellBase ? same(leg.to, quote) : same(leg.from, quote) && same(leg.to, base))) throw new Error(failure);
    const rk = `${v.chainId}|${leg.pool}|${block}`;
    let reg = ctx.registry.get(rk);
    if (!reg) { reg = readRegistration(v, leg.pool, base, quote, readers, block); ctx.registry.set(rk, reg); }
    const { factory } = await reg;
    return { leg: { pool: leg.pool, from: leg.from, to: leg.to, sellBase }, factory };
  });
  const [, ...proven] = await Promise.all([linked, ...reads]);
  if (expectedPools && (expectedPools.length !== proven.length || proven.some((p, i) => !same(p.leg.pool, expectedPools[i])))) throw new Error("DODO_IDENTITY_MISMATCH");
  let amount = amountIn;
  const feePips: number[] = [];
  try {
    for (const { leg } of proven) {
      const name = leg.sellBase ? "querySellBase" : "querySellQuote";
      const raw = await readers.call(v.rpcs, leg.pool, POOL.encodeFunctionData(name, [normalize(trader), amount]), block);
      const decoded = POOL.decodeFunctionResult(name, raw);
      amount = BigInt(decoded[0]);
      if (amount <= 0n) throw new Error(failure);
      // The pool's own liquidity-provider fee, in millionths: informational, never used to price a route.
      try { feePips.push(Math.min(1_000_000, Number(BigInt(await readers.call(v.rpcs, leg.pool, POOL.encodeFunctionData("_LP_FEE_RATE_"), block)) / 1_000_000_000_000n))); } catch { feePips.push(0); }
    }
  } catch (reason) {
    if (reason instanceof Error && (reason.message === failure || reason.message === "DODO_IDENTITY_MISMATCH" || reason.message === "DODO_POOL_NOT_REGISTERED")) throw reason;
    throw new Error("DODO_IDENTITY_MISMATCH");
  }
  if (amount <= 0n) throw new Error(failure);
  return { legs: proven.map(p => p.leg), factories: proven.map(p => p.factory), amountOut: amount, feePips };
}

// ---- Quotes for the unified list ----

export type DodoRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  legs: DodoLeg[];
  /** Token addresses in swap order, length 2 (direct) or 3 (two-hop). */
  path: string[]; pools: string[];
  /** Each pool's liquidity-provider fee in millionths (3000 is 0.3%). */
  fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1 | 2; best: boolean;
};

/** Who is asking: DODO's fee model prices by trader, and a pool's swap uses tx.origin, which for a plan is the account that signs it. */
export type DodoSearch = { venues: readonly DodoVenueSpec[]; trader: string; /** Pools an outside route finder named; when present only these are tried (each still checked against the registry). */ pools?: readonly string[] };

async function quoteVenue(v: DodoVenueSpec, a: string, b: string, amountIn: bigint, intermediates: readonly string[], trader: string, hintPools: readonly string[] | undefined, readers: V2Readers): Promise<DodoRouteQuote[]> {
  await assertChain(v, readers);
  const block = await readers.head(v.rpcs);
  const ctx = newCtx();
  const quote = async (leg: Pick<DodoLeg, "pool" | "from" | "to">[], amount: bigint) => {
    try { return await proveRoute(v, leg, amount, trader, readers, block, "DODO_POOL_NOT_FOUND", ctx); } catch { return null; }
  };
  /** Registered pools of the pair: the hinted ones, or what each official factory lists for it. */
  const poolsOf = async (from: string, to: string): Promise<string[]> => {
    if (hintPools) return [...new Set(hintPools.map(p => p.toLowerCase()))];
    const lists = await Promise.all(v.factories.map(async factory => {
      try {
        const raw = await readers.call(v.rpcs, factory, FACTORY.encodeFunctionData("getDODOPoolBidirection", [from, to]), block);
        return [...addressList(FACTORY, "getDODOPoolBidirection", raw, 0).slice(0, DODO_MAX_POOLS_PER_FACTORY), ...addressList(FACTORY, "getDODOPoolBidirection", raw, 1).slice(0, DODO_MAX_POOLS_PER_FACTORY)];
      } catch { return [] as string[]; }
    }));
    return [...new Set(lists.flat())];
  };
  const bestLegs = async (from: string, to: string, amount: bigint) => {
    const found = (await Promise.all((await poolsOf(from, to)).map(async pool => { const q = await quote([{ pool, from, to }], amount); return q ? { pool, ...q } : null; }))).filter((q): q is NonNullable<typeof q> => q !== null);
    return found.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1));
  };
  const out: DodoRouteQuote[] = [];
  const push = (legs: DodoLeg[], amountOut: bigint, feePips: number[]) => {
    const path = [legs[0].from, ...legs.map(l => l.to)];
    out.push({ id: `dodo:${v.id}:${legs.map(l => l.pool.slice(2, 8)).join(">")}`, venueId: v.id, label: v.label, chainId: v.chainId, legs, path, pools: legs.map(l => l.pool), fees: feePips, tokenIn: a, tokenOut: b, amountIn, amountOut, hops: legs.length === 1 ? 1 : 2, best: false });
  };
  const twoHop = async (x: string) => {
    if (x === a || x === b) return null;
    const first = (await bestLegs(a, x, amountIn))[0];
    if (!first) return null;
    const second = (await bestLegs(x, b, first.amountOut))[0];
    if (!second || same(first.legs[0].pool, second.legs[0].pool)) return null;
    return quote([first.legs[0], second.legs[0]], amountIn);
  };
  const [direct, hops] = await Promise.all([bestLegs(a, b, amountIn), Promise.all(intermediates.slice(0, MAX_INTERMEDIATES).map(twoHop))]);
  for (const q of direct.slice(0, MAX_DIRECT_ROUTES)) push(q.legs, q.amountOut, q.feePips);
  for (const q of hops) if (q) push(q.legs, q.amountOut, q.feePips);
  return out;
}

/** Quotes every route of the DODO venues for a token pair, agreed on all of each venue's hosts. A venue whose reads fail or disagree yields nothing. */
export async function quoteDodoVenues(search: DodoSearch, tokenIn: string, tokenOut: string, amountIn: bigint, intermediates: readonly string[], readers: V2Readers): Promise<DodoRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("DODO_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut), trader = normalize(search.trader);
  if (a === b) throw new Error("DODO_ROUTE_INVALID");
  const mids = intermediates.map(normalize).filter(x => x !== a && x !== b);
  const hint = search.pools?.map(normalize);
  return (await Promise.all(search.venues.map(v => quoteVenue(v, a, b, amountIn, mids, trader, hint, readers).catch(() => [] as DodoRouteQuote[])))).flat();
}

// ---- Plans ----

export type DodoSwapPlan = {
  chainId: number;
  /** The spender is DODOApprove: the contract that really pulls the tokens, called by the approve proxy on the proxy's behalf. */
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; proxy: string; approve: string; approveProxy: string; factories: string[]; pools: string[]; legs: DodoLeg[]; path: string[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; trader: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** Bit i is 1 when hop i sells the quote token (the proxy's `directions`). */
const directionsOf = (legs: readonly DodoLeg[]) => legs.reduce((bits, l, i) => (l.sellBase ? bits : bits | (1n << BigInt(i))), 0n);

function assertRouteShape(legs: readonly DodoLeg[], tokenIn: string, tokenOut: string): void {
  const bad = () => new Error("DODO_CALLDATA_MISMATCH");
  if (legs.length < 1 || legs.length > 2) throw bad();
  const path = [legs[0].from, ...legs.map(l => l.to)];
  if (new Set(path.map(t => t.toLowerCase())).size !== path.length) throw bad();
  legs.forEach((l, i) => { if (i > 0 && !same(l.from, legs[i - 1].to)) throw bad(); });
  if (new Set(legs.map(l => l.pool.toLowerCase())).size !== legs.length) throw bad();
  if (!same(path[0], tokenIn) || !same(path[path.length - 1], tokenOut)) throw bad();
}

/** Decodes the calldata and requires every field, including each hop's direction bit and the pool order, to equal the plan. */
function assertCalldata(plan: DodoSwapPlan): void {
  const r = plan.route, bad = () => new Error("DODO_CALLDATA_MISMATCH");
  assertRouteShape(r.legs, r.tokenIn, r.tokenOut);
  if (r.pools.length !== r.legs.length || r.pools.some((p, i) => !same(p, r.legs[i].pool)) || r.path.length !== r.legs.length + 1) throw bad();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0 || plan.amountOutMin <= 0n) throw bad();
  if (!same(plan.swap.to, r.proxy) || !same(plan.approval.spender, r.approve) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  if (!same(r.recipient, r.trader)) throw bad();
  const parsed = PROXY.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed || parsed.name !== "dodoSwapV2TokenToToken") throw bad();
  const [fromToken, toToken, amountIn, minReturn, pairs, directions, incentive, deadline] = parsed.args;
  if (!same(fromToken, r.tokenIn) || !same(toToken, r.tokenOut) || BigInt(amountIn) !== r.amountIn || BigInt(minReturn) !== plan.amountOutMin || BigInt(deadline) !== BigInt(plan.deadline)
    || incentive !== false || BigInt(directions) !== directionsOf(r.legs) || pairs.length !== r.legs.length || pairs.some((p: string, i: number) => !same(p, r.legs[i].pool))) throw bad();
}

/**
 * Builds a swap plan for a DODO route: one or two pool hops through DODOV2Proxy02, one approval of
 * exactly `amountIn` to DODOApprove, a tight minimum, no incentive flag. The recipient must be the
 * sender because the proxy pays its output to msg.sender. Execution stays gated by V2_EXECUTION_CHAIN_IDS.
 */
export async function buildDodoSwapPlan(input: { venue: DodoVenueSpec; legs: readonly Pick<DodoLeg, "pool" | "from" | "to">[]; amountIn: bigint; slippageBps: number; recipient: string; sender: string; nowSeconds: number; readers: V2Readers }): Promise<DodoSwapPlan> {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("DODO_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("DODO_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("DODO_DEADLINE_INVALID");
  const recipient = normalize(input.recipient), trader = normalize(input.sender);
  if (recipient === ZERO || BigInt(recipient) < 3n) throw new Error("DODO_ADDRESS_INVALID");
  if (recipient !== trader) throw new Error("DODO_RECIPIENT_MUST_BE_SENDER");
  if ([venue.proxy, venue.approve, venue.approveProxy, ...venue.factories].some(x => same(x, recipient))) throw new Error("DODO_ADDRESS_INVALID");
  const asked = input.legs.map(l => ({ pool: normalize(l.pool), from: normalize(l.from), to: normalize(l.to) }));
  if (asked.length < 1) throw new Error("DODO_ROUTE_INVALID");
  const shape = asked.map(l => ({ ...l, sellBase: true }));
  try { assertRouteShape(shape, asked[0].from, asked[asked.length - 1].to); } catch { throw new Error("DODO_ROUTE_INVALID"); }
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveRoute(venue, asked, amountIn, trader, readers, block, "DODO_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("DODO_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const legs = proof.legs;
  const path = [legs[0].from, ...legs.map(l => l.to)];
  const proxy = venue.proxy.toLowerCase(), approve = venue.approve.toLowerCase();
  const data = PROXY.encodeFunctionData("dodoSwapV2TokenToToken", [path[0], path[path.length - 1], amountIn, amountOutMin, legs.map(l => l.pool), directionsOf(legs), false, deadline]);
  const base = {
    chainId: venue.chainId,
    approval: { token: path[0], spender: approve, amount: amountIn },
    swap: { to: proxy, data, value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], proxy, approve, approveProxy: venue.approveProxy.toLowerCase(), factories: venue.factories.map(f => f.toLowerCase()), pools: legs.map(l => l.pool), legs, path, tokenIn: path[0], tokenOut: path[path.length - 1], amountIn, recipient, trader, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.dodo-route-quote.v1", base.chainId, proxy, approve, base.route.approveProxy, legs.map(l => [l.pool, l.from, l.to, l.sellBase]), amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: DodoSwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the venue (linkage, registry membership of every pool, pool order and quote) at a fresh
 * agreed block just before signing. A changed identity aborts with DODO_IDENTITY_MISMATCH or
 * DODO_POOL_NOT_REGISTERED; a quote below the signed minimum with DODO_QUOTE_BELOW_MINIMUM.
 * With `nowSeconds` it also refuses an expired deadline or one further out than 300 s.
 */
export async function revalidateDodoSwapPlan(plan: DodoSwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("DODO_DEADLINE_INVALID");
  const r = plan.route;
  const ref: DodoRef = { chainId: plan.chainId, rpcs: r.rpcs, proxy: r.proxy, approve: r.approve, approveProxy: r.approveProxy, factories: r.factories };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveRoute(ref, r.legs, r.amountIn, r.trader, readers, block, "DODO_IDENTITY_MISMATCH", newCtx(), r.pools);
  if (proof.legs.some((l, i) => l.sellBase !== r.legs[i].sellBase)) throw new Error("DODO_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("DODO_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
