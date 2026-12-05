// New for RealDEX (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { isRpcReadFailure } from "./price-history";
import { V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Curve pools (StableSwap plain and meta, StableSwap-NG, CryptoSwap, Tricrypto-NG, TwoCrypto-NG) as one venue per chain. Nothing here signs, sends or
// approves anything: it only reads (agreed across every listed host at one block) and builds a plan the caller must still show to the user and have
// signed locally. Execution is gated by the same V2_EXECUTION_CHAIN_IDS constant as the other venues.
//
// Pools are found on chain, never from Curve's web API: each listed registry (the Ethereum MetaRegistry, the Main and CryptoSwap registries, and the
// factories, all Curve's own contracts, pinned in curve-venues.example.json after checking on chain that each answers pool_count and
// find_pool_for_coins) is asked find_pool_for_coins(from, to, i) and get_coin_indices(pool, from, to), which also say whether the indices are
// the pool's underlying coins (meta and lending pools). The pool is then asked for its own coins (they must be the two tokens), for its balance of
// the token it pays out, and for its own get_dy / get_dy_underlying at the amount. The amount out is that read and nothing else.
//
// Swap: the user approves exactly the amount to the pool itself (the spender is the pool: there is no router of ours), then
// exchange(i, j, dx, min_dy) or exchange_underlying(i, j, dx, min_dy). The pool pays msg.sender, so a Curve route is searched only for swaps
// whose output goes to the signing account (the caller enforces it, as for DODO) and the plan refuses any other recipient. Stable pools take
// int128 indices, crypto pools uint256; both selectors are tried on the pool and the one it answers is the one used.
// Curve is a hint-gated venue: KyberSwap's route (no address sent) says when a Curve pool is worth reading, see route-hints.ts. Native ETH pools
// (use_eth) are not planned: both tokens must be ERC-20 addresses.

export const CURVE_VENUES_SCHEMA = "realdex.curve-venues.v1";
const MAX_VENUES = 10, MAX_REGISTRIES = 8;
/** find_pool_for_coins is asked for indices 0 to MAX_INDEX - 1 of every registry. */
const MAX_INDEX = 6;
/** Most distinct pools priced per pair, and most of those (best amounts first) whose coins and balances are then proved and returned. */
const MAX_PRICED = 10, MAX_RETURNED = 3;
const ZERO = "0x0000000000000000000000000000000000000000";
const ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "registries"] as const;

export type CurveVenueSpec = { id: string; label: string; kind: "curve"; chainId: number; rpcs: string[]; registries: string[] };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("CURVE_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied Curve venue list. Unknown fields, kinds or shapes are refused. */
export function parseCurveVenues(input: unknown): CurveVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (keys.some(key => !(key in item)) || Object.keys(item).some(name => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "CURVE_VENUES_INVALID");
  if (list.schema !== CURVE_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("CURVE_VENUES_INVALID");
  const venues = list.venues.map((value): CurveVenueSpec => {
    const item = exact(value, VENUE_KEYS, "CURVE_VENUES_ENTRY_INVALID");
    if (item.kind !== "curve") throw new Error("CURVE_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("CURVE_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    if (!Array.isArray(item.registries) || item.registries.length < 1 || item.registries.length > MAX_REGISTRIES) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    const registries = item.registries.map(address);
    if (new Set(registries).size !== registries.length || registries.includes(ZERO)) throw new Error("CURVE_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "curve", chainId: item.chainId as number, rpcs, registries };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("CURVE_VENUES_ENTRY_INVALID");
  return venues;
}

const REGISTRY = new Interface(["function find_pool_for_coins(address,address,uint256) view returns (address)", "function get_coin_indices(address,address,address) view returns (int128,int128,bool)"]);
const POOL = new Interface([
  "function coins(uint256) view returns (address)", "function base_coins(uint256) view returns (address)",
  "function get_dy(int128,int128,uint256) view returns (uint256)", "function get_dy(uint256,uint256,uint256) view returns (uint256)",
  "function get_dy_underlying(int128,int128,uint256) view returns (uint256)", "function get_dy_underlying(uint256,uint256,uint256) view returns (uint256)",
  "function exchange(int128,int128,uint256,uint256)", "function exchange(uint256,uint256,uint256,uint256)",
  "function exchange_underlying(int128,int128,uint256,uint256)", "function exchange_underlying(uint256,uint256,uint256,uint256)",
]);
const ERC20 = new Interface(["function balanceOf(address) view returns (uint256)"]);

/** int128 indices (StableSwap and NG) or uint256 indices (CryptoSwap, Tricrypto-NG, TwoCrypto-NG). */
export type CurveFamily = "int128" | "uint256";
const SIG = {
  int128: { dy: "get_dy(int128,int128,uint256)", dyU: "get_dy_underlying(int128,int128,uint256)", ex: "exchange(int128,int128,uint256,uint256)", exU: "exchange_underlying(int128,int128,uint256,uint256)" },
  uint256: { dy: "get_dy(uint256,uint256,uint256)", dyU: "get_dy_underlying(uint256,uint256,uint256)", ex: "exchange(uint256,uint256,uint256,uint256)", exU: "exchange_underlying(uint256,uint256,uint256,uint256)" },
} as const;

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const word = (data: string) => { if (!isWord(data)) throw new Error("CURVE_IDENTITY_MISMATCH"); return BigInt(data); };
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("CURVE_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("CURVE_ADDRESS_INVALID"); } };

type CurveRef = Pick<CurveVenueSpec, "chainId" | "rpcs" | "registries">;
type Call = (to: string, data: string) => Promise<string>;
type Listed = { pool: string; registry: string };
/** What one pool says for the pair: indices and whether they are underlying coins (listed by a registry), and which selector family it answers. */
type Shape = { i: number; j: number; underlying: boolean; family: CurveFamily };
type Priced = Listed & Shape & { amountOut: bigint };
export type CurveProof = { pool: string; registry: string; i: number; j: number; underlying: boolean; family: CurveFamily; amountOut: bigint };

async function assertChain(v: CurveRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("CURVE_CHAIN_MISMATCH");
}

/** Every pool the listed registries name for the pair, in registry order, each once. A read that failed or disagreed is not an empty answer: with nothing found it is raised. */
async function listPools(v: CurveRef, a: string, b: string, call: Call): Promise<Listed[]> {
  let failure: unknown = null;
  const rows = await Promise.all(v.registries.map(registry => Promise.all(Array.from({ length: MAX_INDEX }, async (_, i) => {
    try { const pool = wordAddress(await call(registry, REGISTRY.encodeFunctionData("find_pool_for_coins", [a, b, i]))); return pool === ZERO ? null : { pool, registry }; }
    catch (error) { if (isRpcReadFailure(error)) failure = error; return null; }
  }))));
  const seen = new Set<string>(), out: Listed[] = [];
  for (const row of rows) for (const p of row) if (p && !seen.has(p.pool)) { seen.add(p.pool); out.push(p); }
  if (!out.length && failure) throw failure;
  return out;
}

/**
 * The registry's own get_coin_indices: the two indices only. Its third word means different things in different registries (an underlying flag in the Main
 * registry, the MetaRegistry and the older factories, a swap type in StableSwap-NG factories), so it is not used: whether the indices are the pool's own coins or
 * a meta pool's underlying coins is decided by reading the pool's coins (see priceListed).
 */
async function readIndices(registry: string, pool: string, a: string, b: string, call: Call): Promise<{ i: number; j: number }> {
  const raw = await call(registry, REGISTRY.encodeFunctionData("get_coin_indices", [pool, a, b]));
  if (!/^0x[0-9a-f]{128}([0-9a-f]{64})?$/i.test(raw)) throw new Error("CURVE_IDENTITY_MISMATCH");
  const i = BigInt("0x" + raw.slice(2, 66)), j = BigInt("0x" + raw.slice(66, 130));
  if (i > 7n || j > 7n || i === j) throw new Error("CURVE_IDENTITY_MISMATCH");
  return { i: Number(i), j: Number(j) };
}

/**
 * Pool addresses a route finder named for this pair, each checked on chain: a listed registry must answer get_coin_indices for it (a registry reverts for a pool it
 * does not hold), and the pool then goes through the same coin proof and quote as a listed one. An address no registry knows is dropped.
 */
async function namedPools(v: CurveRef, a: string, b: string, named: readonly string[], call: Call): Promise<Listed[]> {
  const seen = new Set<string>(), out: Listed[] = [];
  const rows = await Promise.all([...new Set(named.map(p => p.toLowerCase()))].slice(0, MAX_PRICED).map(async pool => {
    for (const registry of v.registries) {
      try { await readIndices(registry, pool, a, b, call); return { pool, registry }; } catch (error) { if (isRpcReadFailure(error)) throw error; }
    }
    return null;
  }));
  for (const row of rows) if (row && !seen.has(row.pool)) { seen.add(row.pool); out.push(row); }
  return out;
}

/** The pool's own get_dy (or get_dy_underlying), by the selector family it answers; a revert on one family tries the other. */
async function readDy(pool: string, s: { i: number; j: number; underlying: boolean }, amount: bigint, call: Call, family?: CurveFamily): Promise<{ family: CurveFamily; amountOut: bigint }> {
  const fams: CurveFamily[] = family ? [family] : ["int128", "uint256"];
  let last: unknown = new Error("CURVE_POOL_NOT_FOUND");
  for (const f of fams) {
    try { return { family: f, amountOut: word(await call(pool, POOL.encodeFunctionData(s.underlying ? SIG[f].dyU : SIG[f].dy, [s.i, s.j, amount]))) }; }
    catch (error) { if (isRpcReadFailure(error)) throw error; last = error; }
  }
  throw last;
}

/**
 * The pool's coin at an index: its own coins(i), or for underlying indices a meta pool's coin 0 and base_coins(i - 1). Lending pools (cToken, aToken and
 * Iron Bank pools, whose underlying coins are not their coins and whose quotes lean on stale lending rates) have no base_coins, so an underlying index of
 * theirs fails this proof and the pool is left out.
 */
async function coinAt(pool: string, k: number, underlying: boolean, call: Call): Promise<string> {
  if (!underlying) return wordAddress(await call(pool, POOL.encodeFunctionData("coins", [k])));
  return wordAddress(await call(pool, k === 0 ? POOL.encodeFunctionData("coins", [0]) : POOL.encodeFunctionData("base_coins", [k - 1])));
}

/** A plain pool that is to pay out `out` must hold at least that much of the token (a meta pool's underlying output sits in its base pool, so it is not asked). */
async function proveBalance(pool: string, s: Shape, b: string, out: bigint, call: Call): Promise<void> {
  if (s.underlying) return;
  if (word(await call(b, ERC20.encodeFunctionData("balanceOf", [pool]))) < out) throw new Error("CURVE_POOL_NOT_FOUND");
}

/**
 * Prices one listed pool for the pair: the registry's indices, then the pool's own coins decide the reading. If coins(i) and coins(j) are the two tokens it is a plain
 * exchange; otherwise, if a meta pool's coin 0 and base_coins are, it is exchange_underlying; anything else (a lending pool, other tokens) is left out. The amount out is the pool's own
 * get_dy or get_dy_underlying. Null when the pool has no such pair or cannot take the amount.
 */
async function priceListed(l: Listed, a: string, b: string, amount: bigint, call: Call, family?: CurveFamily): Promise<Priced | null> {
  try {
    const { i, j } = await readIndices(l.registry, l.pool, a, b, call);
    const quote = (underlying: boolean) => readDy(l.pool, { i, j, underlying }, amount, call, family);
    const [ci, cj, plain] = await Promise.all([coinAt(l.pool, i, false, call).catch(rethrowRead), coinAt(l.pool, j, false, call).catch(rethrowRead), quote(false).catch(rethrowRead)]);
    if (ci === a && cj === b) return plain && plain.amountOut > 0n ? { ...l, i, j, underlying: false, ...plain } : null;
    const [ui, uj] = await Promise.all([coinAt(l.pool, i, true, call).catch(rethrowRead), coinAt(l.pool, j, true, call).catch(rethrowRead)]);
    if (ui !== a || uj !== b) return null;
    const dy = await quote(true);
    return dy.amountOut > 0n ? { ...l, i, j, underlying: true, ...dy } : null;
  } catch (error) { if (isRpcReadFailure(error)) throw error; return null; }
}
/** A failed or disagreeing read is raised; a revert is "no answer" (null), which the caller reads as "not this pool". */
const rethrowRead = (error: unknown): null => { if (isRpcReadFailure(error)) throw error; return null; };

const asProof = (p: Priced): CurveProof => ({ pool: p.pool, registry: p.registry, i: p.i, j: p.j, underlying: p.underlying, family: p.family, amountOut: p.amountOut });

/**
 * Proves one named pool at one block and prices it: a listed registry still names it for the pair (find_pool_for_coins), the registry's
 * coin indices equal `expect` when given, the pool's coins at those indices are the two tokens, it holds what it would pay out, and its
 * own get_dy answers. Raises CURVE_IDENTITY_MISMATCH for a changed pool and CURVE_POOL_NOT_FOUND for one that no longer quotes.
 */
async function proveSwap(v: CurveRef, a: string, b: string, pool: string, amount: bigint, call: Call, expect?: Shape): Promise<CurveProof> {
  const listed = (await listPools(v, a, b, call)).find(l => l.pool === pool);
  if (!listed) throw new Error("CURVE_IDENTITY_MISMATCH");
  const priced = await priceListed(listed, a, b, amount, call, expect?.family);
  if (!priced) throw new Error("CURVE_POOL_NOT_FOUND");
  if (expect && (priced.i !== expect.i || priced.j !== expect.j || priced.underlying !== expect.underlying)) throw new Error("CURVE_IDENTITY_MISMATCH");
  await proveBalance(pool, priced, b, priced.amountOut, call);
  return asProof(priced);
}

// ---- Quotes for the unified list ----

export type CurveRouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  /** Always one hop through one pool. `fees` is not read from the pool and is 0 here; the amount out already includes it. */
  pool: string; i: number; j: number; underlying: boolean; family: CurveFamily;
  path: string[]; pools: string[]; fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1; best: false;
};

/** One named pool at one amount (the split search's leg quote): proved and quoted at the readers' head block. */
export async function quoteCurvePool(v: CurveVenueSpec, pool: string, from: string, to: string, amount: bigint, readers: V2Readers, expect?: Shape): Promise<CurveProof> {
  await assertChain(v, readers);
  const block = await readers.head(v.rpcs);
  return proveSwap(v, normalize(from), normalize(to), normalize(pool), amount, (t, d) => readers.call(v.rpcs, t, d, block), expect);
}

/**
 * Quotes one token pair on every listed Curve venue of the chain: up to MAX_PRICED pools the registries name are proved (their own coins are the two tokens) and priced by their own get_dy, and
 * the best MAX_RETURNED of them that also hold what they would pay out are returned. `named` is the pool addresses a route finder gave for the pair (pointers only). Reads that fail or disagree leave that pool out.
 */
export async function quoteCurveVenues(venues: readonly CurveVenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, named: readonly string[] = []): Promise<CurveRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CURVE_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b || a === ETH_PLACEHOLDER || b === ETH_PLACEHOLDER) throw new Error("CURVE_ROUTE_INVALID");
  const one = async (v: CurveVenueSpec): Promise<CurveRouteQuote[]> => {
    await assertChain(v, readers);
    const block = await readers.head(v.rpcs);
    const call: Call = (t, d) => readers.call(v.rpcs, t, d, block);
    // Pools a route finder named for this exact pair (proved against the registries) are priced alone; without any, the registries' own lists are.
    const pointed = named.length ? await namedPools(v, a, b, named, call) : [];
    const listed = pointed.length ? pointed : (await listPools(v, a, b, call)).slice(0, MAX_PRICED);
    const priced = (await Promise.all(listed.map(l => priceListed(l, a, b, amountIn, call).catch(() => null)))).filter((p): p is Priced => p !== null);
    priced.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1));
    const proven = await Promise.all(priced.slice(0, MAX_RETURNED).map(p => proveBalance(p.pool, p, b, p.amountOut, call).then(() => p, () => null)));
    return proven.filter((p): p is Priced => p !== null).map(p => ({ id: `curve:${v.id}:${p.pool}`, venueId: v.id, label: v.label, chainId: v.chainId, pool: p.pool, i: p.i, j: p.j, underlying: p.underlying, family: p.family, path: [a, b], pools: [p.pool], fees: [0], tokenIn: a, tokenOut: b, amountIn, amountOut: p.amountOut, hops: 1 as const, best: false as const }));
  };
  return (await Promise.all(venues.map(v => one(v).catch(() => [] as CurveRouteQuote[])))).flat();
}

// ---- Plans ----

export type CurveSwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; registries: string[]; pools: string[]; path: string[]; i: number; j: number; underlying: boolean; family: CurveFamily; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** Decodes the calldata and requires every field to equal the plan: the one pool, its exact indices and selector, the signed minimum and an approval of exactly the amount to that pool. */
function assertCalldata(plan: CurveSwapPlan): void {
  const r = plan.route, bad = () => new Error("CURVE_CALLDATA_MISMATCH");
  if (r.path.length !== 2 || r.pools.length !== 1 || !same(r.path[0], r.tokenIn) || !same(r.path[1], r.tokenOut) || same(r.tokenIn, r.tokenOut) || same(r.tokenIn, ETH_PLACEHOLDER) || same(r.tokenOut, ETH_PLACEHOLDER)) throw bad();
  if (!same(plan.swap.to, r.pools[0]) || !same(plan.approval.spender, r.pools[0]) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  if (plan.amountOutMin <= 0n || plan.amountOutMin > plan.expectedOut) throw bad();
  const parsed = POOL.parseTransaction({ data: plan.swap.data, value: 0n });
  const sig = r.underlying ? SIG[r.family].exU : SIG[r.family].ex;
  if (!parsed || parsed.signature !== sig) throw bad();
  const [i, j, dx, minDy] = parsed.args;
  if (Number(i) !== r.i || Number(j) !== r.j || BigInt(dx) !== r.amountIn || BigInt(minDy) !== plan.amountOutMin) throw bad();
}

/**
 * Builds a swap plan for one named Curve pool: approve the pool for exactly `amountIn`, then exchange (or exchange_underlying) with min_dy from
 * the quote and the slippage. The pool pays msg.sender, so `recipient` must be the account that signs (`sender`). Execution stays gated by
 * V2_EXECUTION_CHAIN_IDS. Both tokens must be ERC-20 addresses.
 */
export async function buildCurveSwapPlan(input: { venue: CurveVenueSpec; pool: string; tokenIn: string; tokenOut: string; amountIn: bigint; slippageBps: number; recipient: string; sender: string; readers: V2Readers; expect?: Shape }): Promise<CurveSwapPlan> {
  const { venue, amountIn, slippageBps, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CURVE_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("CURVE_SLIPPAGE_INVALID");
  const recipient = normalize(input.recipient), sender = normalize(input.sender), tokenIn = normalize(input.tokenIn), tokenOut = normalize(input.tokenOut), pool = normalize(input.pool);
  if (recipient === ZERO || recipient !== sender) throw new Error("CURVE_RECIPIENT_UNSUPPORTED");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER || tokenOut === ETH_PLACEHOLDER) throw new Error("CURVE_ROUTE_INVALID");
  if (pool === recipient || pool === tokenIn || pool === tokenOut) throw new Error("CURVE_ADDRESS_INVALID");
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap(venue, tokenIn, tokenOut, pool, amountIn, (t, d) => readers.call(venue.rpcs, t, d, block), input.expect);
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("CURVE_AMOUNT_INVALID");
  const sig = proof.underlying ? SIG[proof.family].exU : SIG[proof.family].ex;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: pool, amount: amountIn },
    swap: { to: pool, data: POOL.encodeFunctionData(sig, [proof.i, proof.j, amountIn, amountOutMin]), value: 0n as const },
    amountOutMin, expectedOut,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], registries: [...venue.registries], pools: [pool], path: [tokenIn, tokenOut], i: proof.i, j: proof.j, underlying: proof.underlying, family: proof.family, tokenIn, tokenOut, amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.curve-route-quote.v1", base.chainId, pool, proof.i, proof.j, proof.underlying, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), recipient, block])));
  const plan: CurveSwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the pool at a fresh agreed block just before signing: a listed registry must still name it with the planned indices, its coins must
 * still be the two tokens, and its own quote must not fall below the signed minimum. A changed identity aborts with CURVE_IDENTITY_MISMATCH, a
 * lower quote with CURVE_QUOTE_BELOW_MINIMUM; a read that fails or disagrees fails closed.
 */
export async function revalidateCurveSwapPlan(plan: CurveSwapPlan, readers: V2Readers): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  const r = plan.route;
  const ref: CurveRef = { chainId: plan.chainId, rpcs: r.rpcs, registries: r.registries };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap(ref, r.tokenIn, r.tokenOut, r.pools[0], r.amountIn, (t, d) => readers.call(r.rpcs, t, d, block), { i: r.i, j: r.j, underlying: r.underlying, family: r.family });
  if (proof.amountOut < plan.amountOutMin) throw new Error("CURVE_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

/**
 * A Curve pool as one hop of a longer route: `quote(amountIn)` prices any amount straight from the pool at an agreed block (null when the pool cannot take it), and `build`
 * makes the approval and the exchange call. The pool pays msg.sender, so as a hop it must be run as its own transaction from the signer (a following hop is a later call by
 * the same account); it cannot pay a next venue's router directly.
 */
export function curveHop(venue: CurveVenueSpec, pool: string, tokenIn: string, tokenOut: string, expect?: Shape) {
  return {
    venueId: venue.id, pool, tokenIn, tokenOut, paysSender: true as const,
    quote: async (amountIn: bigint, readers: V2Readers): Promise<bigint | null> => { try { const p = await quoteCurvePool(venue, pool, tokenIn, tokenOut, amountIn, readers, expect); return p.amountOut > 0n ? p.amountOut : null; } catch { return null; } },
    build: (a: { amountIn: bigint; slippageBps: number; sender: string; readers: V2Readers }) => buildCurveSwapPlan({ venue, pool, tokenIn, tokenOut, amountIn: a.amountIn, slippageBps: a.slippageBps, recipient: a.sender, sender: a.sender, readers: a.readers, ...(expect ? { expect } : {}) }),
  };
}
