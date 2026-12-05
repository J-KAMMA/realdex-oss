// Ported from J-KAMMA/realdex-oss src/v01/v4-route.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { AbiCoder, Interface, getAddress, keccak256, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { isRpcReadFailure } from "./price-history";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Pure planning for Uniswap V4 pools. Nothing here signs, sends or approves anything: it only reads (agreed
// across every listed host at one block) and builds a plan the caller must still show to the user and have
// signed locally. Execution is gated by the same V2_EXECUTION_CHAIN_IDS constant as the other venues.
//
// V4 keeps every pool inside one PoolManager, so there is no getPool: a pool is the PoolKey
// (currency0, currency1, fee, tickSpacing, hooks) and its id is keccak256(abi.encode(key)). We try the tiers a venue
// lists, ask StateView whether the pool exists (initialised price, non-zero liquidity), and read the amount out
// from the official V4Quoter (`quoteExactInputSingle`, an eth_call). Execution goes through the official
// UniversalRouter (V4_SWAP: SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE) with Permit2 as the payer, so a swap needs
//   1. token.approve(Permit2, amountIn)               exact amount
//   2. Permit2.approve(token, router, amountIn, exp)  exact amount, expires with the plan's deadline (5 minutes)
//   3. UniversalRouter.execute(...)
// That is 3 transactions, or one wallet request with an EIP-5792 batch. Neither allowance is ever larger than the
// amount in, and the swap spends all of both (Permit2 lowers its allowance on each pull), so both end at 0.
// RealDEX takes no fee: the plan has no fee recipient, and TAKE sends the whole output to the recipient.
//
// Hooks. A V4 hook runs inside the swap and can change its result or take funds, so a pool is accepted only when
// hooks is the zero address, or when the hook's address is in the venue's own `hookAllowlist` (empty for now).
// This holds for discovered pools and for pool keys that an outside route finder names.
//
// Native ETH. V4 pools hold the native coin as currency 0x0, but every route here moves ERC-20 tokens (the planner
// wraps first), so a pool with currency 0x0 is skipped (V4_NATIVE_POOL_SKIPPED); a WETH route would need an unwrap
// inside the swap, which is not built. Keys and ids are still encoded correctly for currency 0x0.

// Where the listed addresses come from (docs: developers.uniswap.org/docs/protocols/v4/deployments, fetched 2026-12-03,
// and each checked on chain on Ethereum, Optimism, Base, Arbitrum One and Polygon the same day: code is present at
// every address, and V4Quoter.poolManager(), StateView.poolManager() and UniversalRouter.poolManager() all return the
// listed PoolManager). Permit2 is 0x000000000022D473030F116dDEE9F6B43aC78BA3 on every chain, and is the only Permit2
// a venue may name.
export const V4_PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
export const V4_VENUES_SCHEMA = "realdex.v4-venues.v1";
const MAX_VENUES = 30;
const MAX_TIERS = 16;
const MAX_HOOKS = 16;
const MAX_STABLES = 16;
const ZERO = "0x0000000000000000000000000000000000000000";
const ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
/** How many of a venue's live pools are offered as routes (the best by amount out). */
const MAX_POOLS_PER_VENUE = 2;
const MAX_HINTED_KEYS = 8;
const UINT128_MAX = (1n << 128n) - 1n;
const UINT160_MAX = (1n << 160n) - 1n;
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "poolManager", "stateView", "quoter", "universalRouter", "permit2", "tiers", "stableTiers", "stablecoins", "hookAllowlist"] as const;

export type V4Tier = { fee: number; tickSpacing: number };
export type V4VenueSpec = {
  id: string; label: string; kind: "uniswap-v4"; chainId: number; rpcs: string[];
  poolManager: string; stateView: string; quoter: string; universalRouter: string; permit2: string;
  /** Fee (millionths) and tick spacing pairs tried for every pair of tokens. */
  tiers: V4Tier[];
  /** Extra pairs tried only when both tokens are in `stablecoins`. */
  stableTiers: V4Tier[];
  stablecoins: string[];
  /** Hook addresses whose pools are accepted. Empty: only pools with no hook. */
  hookAllowlist: string[];
};
export type V4PoolKey = { currency0: string; currency1: string; fee: number; tickSpacing: number; hooks: string };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("V4_VENUES_ADDRESS_INVALID"); } };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("V4_ADDRESS_INVALID"); } };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

const tier = (value: unknown): V4Tier => {
  const bad = () => new Error("V4_VENUES_ENTRY_INVALID");
  if (!value || typeof value !== "object" || Array.isArray(value)) throw bad();
  const item = value as Record<string, unknown>;
  if (Object.keys(item).sort().join() !== "fee,tickSpacing") throw bad();
  // The fee flag for dynamic fees (0x800000) is above this bound on purpose: dynamic-fee pools need a hook.
  if (!Number.isSafeInteger(item.fee) || (item.fee as number) < 0 || (item.fee as number) > 1_000_000) throw bad();
  if (!Number.isSafeInteger(item.tickSpacing) || (item.tickSpacing as number) < 1 || (item.tickSpacing as number) > 32_767) throw bad();
  return { fee: item.fee as number, tickSpacing: item.tickSpacing as number };
};

/** Validates a user-supplied V4 venue list. Unknown fields, kinds or shapes are refused. */
export function parseV4Venues(input: unknown): V4VenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (keys.some(key => !(key in item)) || Object.keys(item).some(name => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "V4_VENUES_INVALID");
  if (list.schema !== V4_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("V4_VENUES_INVALID");
  const venues = list.venues.map((value): V4VenueSpec => {
    const item = exact(value, VENUE_KEYS, "V4_VENUES_ENTRY_INVALID");
    if (item.kind !== "uniswap-v4") throw new Error("V4_VENUES_KIND_UNSUPPORTED");
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("V4_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("V4_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("V4_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const poolManager = address(item.poolManager), stateView = address(item.stateView), quoter = address(item.quoter), universalRouter = address(item.universalRouter), permit2 = address(item.permit2);
    if (new Set([poolManager, stateView, quoter, universalRouter]).size !== 4) throw new Error("V4_VENUES_ENTRY_INVALID");
    if (permit2 !== V4_PERMIT2) throw new Error("V4_VENUES_PERMIT2_UNSUPPORTED");
    if (!Array.isArray(item.tiers) || item.tiers.length < 1 || item.tiers.length > MAX_TIERS || !Array.isArray(item.stableTiers) || item.stableTiers.length > MAX_TIERS) throw new Error("V4_VENUES_ENTRY_INVALID");
    const tiers = item.tiers.map(tier), stableTiers = item.stableTiers.map(tier);
    if (!Array.isArray(item.stablecoins) || item.stablecoins.length > MAX_STABLES || !Array.isArray(item.hookAllowlist) || item.hookAllowlist.length > MAX_HOOKS) throw new Error("V4_VENUES_ENTRY_INVALID");
    const stablecoins = item.stablecoins.map(address), hookAllowlist = item.hookAllowlist.map(address);
    if (hookAllowlist.includes(ZERO)) throw new Error("V4_VENUES_ENTRY_INVALID");
    return { id: item.id, label: item.label, kind: "uniswap-v4", chainId: item.chainId as number, rpcs, poolManager, stateView, quoter, universalRouter, permit2, tiers, stableTiers, stablecoins, hookAllowlist };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("V4_VENUES_ENTRY_INVALID");
  return venues;
}

// ---- PoolKey and pool id ----

const coder = AbiCoder.defaultAbiCoder();

/** The key for two currencies, ordered as V4 requires (currency0 < currency1), with the given fee tier and hook. */
export function v4PoolKey(a: string, b: string, fee: number, tickSpacing: number, hooks: string = ZERO): V4PoolKey {
  const x = normalize(a), y = normalize(b), h = normalize(hooks);
  if (x === y) throw new Error("V4_ROUTE_INVALID");
  const [currency0, currency1] = BigInt(x) < BigInt(y) ? [x, y] : [y, x];
  return { currency0, currency1, fee, tickSpacing, hooks: h };
}

/** keccak256(abi.encode(currency0, currency1, fee, tickSpacing, hooks)): the id the PoolManager and StateView use. */
export function v4PoolId(key: V4PoolKey): string {
  return keccak256(coder.encode(["address", "address", "uint24", "int24", "address"], [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
}

/** True for the zero address, or for a hook the venue's own list names. */
export const v4HookAllowed = (venue: { hookAllowlist: readonly string[] }, hooks: string): boolean => same(hooks, ZERO) || venue.hookAllowlist.some(h => same(h, hooks));

/**
 * Refuses a key that is not safe to quote or send: unordered or native currencies, a fee or spacing out of range
 * (the dynamic-fee flag included), and any hook the venue does not list.
 */
export function assertV4KeyAcceptable(venue: { hookAllowlist: readonly string[] }, key: V4PoolKey): void {
  const c0 = normalize(key.currency0), c1 = normalize(key.currency1);
  if (c0 === ZERO || c1 === ZERO || c0 === ETH_PLACEHOLDER || c1 === ETH_PLACEHOLDER) throw new Error("V4_NATIVE_POOL_SKIPPED");
  if (BigInt(c0) >= BigInt(c1)) throw new Error("V4_ROUTE_INVALID");
  if (!Number.isSafeInteger(key.fee) || key.fee < 0 || key.fee > 1_000_000 || !Number.isSafeInteger(key.tickSpacing) || key.tickSpacing < 1 || key.tickSpacing > 32_767) throw new Error("V4_ROUTE_INVALID");
  if (!v4HookAllowed(venue, normalize(key.hooks))) throw new Error("V4_HOOK_NOT_ALLOWED");
}

// ---- ABIs ----

const POOL_KEY = "tuple(address currency0, address currency1, uint24 fee, int24 tickSpacing, address hooks)";
const STATE_VIEW = new Interface([
  "function poolManager() view returns (address)",
  "function getSlot0(bytes32 poolId) view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
  "function getLiquidity(bytes32 poolId) view returns (uint128 liquidity)",
]);
const QUOTER = new Interface([
  "function poolManager() view returns (address)",
  `function quoteExactInputSingle(tuple(${POOL_KEY} poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) returns (uint256 amountOut, uint256 gasEstimate)`,
]);
const ROUTER = new Interface([
  "function poolManager() view returns (address)",
  "function execute(bytes commands, bytes[] inputs, uint256 deadline) payable",
]);
const PERMIT2 = new Interface([
  "function approve(address token, address spender, uint160 amount, uint48 expiration)",
  "function allowance(address user, address token, address spender) view returns (uint160 amount, uint48 expiration, uint48 nonce)",
]);
const ERC20 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);

// UniversalRouter command and v4-periphery action codes (Commands.sol, Actions.sol).
const V4_SWAP_COMMAND = "0x10";
const ACTION_SWAP_EXACT_IN_SINGLE = 0x06, ACTION_SETTLE_ALL = 0x0c, ACTION_TAKE = 0x0e;
const ACTIONS = "0x" + [ACTION_SWAP_EXACT_IN_SINGLE, ACTION_SETTLE_ALL, ACTION_TAKE].map(n => n.toString(16).padStart(2, "0")).join("");
const SWAP_PARAMS = `tuple(${POOL_KEY} poolKey, bool zeroForOne, uint128 amountIn, uint128 amountOutMinimum, bytes hookData)`;

const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("V4_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };

type V4Ref = Pick<V4VenueSpec, "chainId" | "rpcs" | "poolManager" | "stateView" | "quoter" | "universalRouter">;
type Ctx = { identity: Map<string, Promise<void>> };
const newCtx = (): Ctx => ({ identity: new Map() });

async function assertChain(v: V4Ref, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("V4_CHAIN_MISMATCH");
}

/** Anything that is not a plain host failure is the contract refusing: it is named, never retried as a quote. */
const asRejection = (code: string) => (reason: unknown): never => {
  if (reason instanceof Error && (isRpcReadFailure(reason) || reason.message.startsWith("V4_"))) throw reason;
  throw new Error(code);
};

/** The quoter, StateView and UniversalRouter must all point at the listed PoolManager. */
async function assertIdentity(v: V4Ref, readers: V2Readers, block: number): Promise<void> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const [q, s, r] = await Promise.all([call(v.quoter, QUOTER.encodeFunctionData("poolManager")), call(v.stateView, STATE_VIEW.encodeFunctionData("poolManager")), call(v.universalRouter, ROUTER.encodeFunctionData("poolManager"))]);
  const pm = v.poolManager.toLowerCase();
  if (wordAddress(q) !== pm || wordAddress(s) !== pm || wordAddress(r) !== pm) throw new Error("V4_IDENTITY_MISMATCH");
}

/** The pool must exist in the PoolManager: an initialised price and non-zero liquidity (StateView, at this block). */
async function assertPoolLive(v: V4Ref, id: string, readers: V2Readers, block: number, failure: string): Promise<void> {
  const call = (data: string) => readers.call(v.rpcs, v.stateView, data, block);
  const liquidity = await call(STATE_VIEW.encodeFunctionData("getLiquidity", [id])).catch(asRejection(failure));
  if (!isWord(liquidity)) throw new Error("V4_IDENTITY_MISMATCH");
  if (BigInt(liquidity) <= 0n) throw new Error(failure);
  const slot0 = await call(STATE_VIEW.encodeFunctionData("getSlot0", [id])).catch(asRejection(failure));
  let sqrtPrice: bigint;
  try { sqrtPrice = BigInt((STATE_VIEW.decodeFunctionResult("getSlot0", slot0) as unknown as bigint[])[0]); } catch { throw new Error("V4_IDENTITY_MISMATCH"); }
  if (sqrtPrice <= 0n) throw new Error(failure);
}

/** Proves the venue and the pool at one block, then reads the amount out from the official V4Quoter. */
async function proveSwap(v: V4Ref, key: V4PoolKey, hookAllowlist: readonly string[], tokenIn: string, amountIn: bigint, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx()): Promise<{ amountOut: bigint }> {
  assertV4KeyAcceptable({ hookAllowlist }, key);
  if (!same(tokenIn, key.currency0) && !same(tokenIn, key.currency1)) throw new Error("V4_ROUTE_INVALID");
  if (amountIn > UINT128_MAX) throw new Error("V4_AMOUNT_INVALID");
  const lk = `${v.chainId}|${v.poolManager}|${v.quoter}|${v.stateView}|${v.universalRouter}|${block}`;
  let identity = ctx.identity.get(lk);
  if (!identity) { identity = assertIdentity(v, readers, block); ctx.identity.set(lk, identity); }
  await identity;
  await assertPoolLive(v, v4PoolId(key), readers, block, failure);
  const zeroForOne = same(tokenIn, key.currency0);
  const raw = await readers.call(v.rpcs, v.quoter, QUOTER.encodeFunctionData("quoteExactInputSingle", [{ poolKey: key, zeroForOne, exactAmount: amountIn, hookData: "0x" }]), block).catch(asRejection("V4_QUOTE_REJECTED"));
  if (typeof raw !== "string" || !/^0x[0-9a-f]{128}$/i.test(raw)) throw new Error("V4_QUOTE_REJECTED");
  const amountOut = BigInt("0x" + raw.slice(2, 66));
  if (amountOut <= 0n) throw new Error(failure);
  return { amountOut };
}

/** One pool of one venue at one amount, proved and quoted at the readers' head block (see quoteV3Path). */
export async function quoteV4Pool(v: V4VenueSpec, key: V4PoolKey, tokenIn: string, amount: bigint, readers: V2Readers): Promise<{ amountOut: bigint }> {
  await assertChain(v, readers);
  return proveSwap(v, key, v.hookAllowlist, normalize(tokenIn), amount, readers, await readers.head(v.rpcs), "V4_POOL_NOT_FOUND");
}

// ---- Quotes for the unified list ----

export type V4RouteQuote = {
  id: string; venueId: string; label: string; chainId: number;
  /** Token addresses in swap order (always a single hop through one pool). */
  path: string[]; pools: string[]; poolId: string; key: V4PoolKey;
  /** Pool fee in millionths (3000 is 0.3%), the same unit as V3. */
  fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1; best: false;
};

/** The keys tried for a pair on a venue: every listed tier, the stable tiers for a stablecoin pair, then pool keys an outside finder named (still checked). */
export function candidateKeys(venue: V4VenueSpec, a: string, b: string, named: readonly V4PoolKey[] = []): V4PoolKey[] {
  const stable = venue.stablecoins.includes(a) && venue.stablecoins.includes(b);
  const tiers = [...venue.tiers, ...(stable ? venue.stableTiers : [])];
  const out = new Map<string, V4PoolKey>();
  for (const t of tiers) { const key = v4PoolKey(a, b, t.fee, t.tickSpacing); out.set(v4PoolId(key), key); }
  let extra = 0;
  for (const key of named) {
    if (extra >= MAX_HINTED_KEYS) break;
    try {
      if (!((same(key.currency0, a) && same(key.currency1, b)) || (same(key.currency0, b) && same(key.currency1, a)))) continue;
      assertV4KeyAcceptable(venue, key);
      const id = v4PoolId(key);
      if (!out.has(id)) { out.set(id, { ...key, currency0: normalize(key.currency0), currency1: normalize(key.currency1), hooks: normalize(key.hooks) }); extra++; }
    } catch { /* a named key that is refused is simply not tried */ }
  }
  return [...out.values()];
}

/**
 * Quotes one token pair on every listed V4 venue of the chain, agreed on all of each venue's hosts. A pool that does
 * not exist, has a hook the venue does not list, has no quote, or whose hosts disagree yields nothing; a venue
 * whose identity does not check yields nothing. At most MAX_POOLS_PER_VENUE pools per venue are returned.
 */
export async function quoteV4Venues(venues: readonly V4VenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, readers: V2Readers, named: readonly V4PoolKey[] = []): Promise<V4RouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("V4_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b || a === ETH_PLACEHOLDER || b === ETH_PLACEHOLDER || a === ZERO || b === ZERO) throw new Error("V4_ROUTE_INVALID");
  const one = async (v: V4VenueSpec): Promise<V4RouteQuote[]> => {
    await assertChain(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx();
    const quotes = (await Promise.all(candidateKeys(v, a, b, named).map(async (key): Promise<V4RouteQuote | null> => {
      try {
        const proof = await proveSwap(v, key, v.hookAllowlist, a, amountIn, readers, block, "V4_POOL_NOT_FOUND", ctx);
        const id = v4PoolId(key);
        return { id: `v4:${v.id}:${id.slice(2, 10)}`, venueId: v.id, label: v.label, chainId: v.chainId, path: [a, b], pools: [id], poolId: id, key, fees: [key.fee], tokenIn: a, tokenOut: b, amountIn, amountOut: proof.amountOut, hops: 1, best: false };
      } catch { return null; }
    }))).filter((q): q is V4RouteQuote => q !== null);
    quotes.sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1));
    return quotes.slice(0, MAX_POOLS_PER_VENUE);
  };
  return (await Promise.all(venues.map(v => one(v).catch(() => [] as V4RouteQuote[])))).flat();
}

// ---- Plans ----

export type V4SwapPlan = {
  chainId: number;
  /** token.approve(Permit2, amountIn): exact. */
  approval: { token: string; spender: string; amount: bigint };
  /** Permit2.approve(token, universalRouter, amountIn, expiration): exact amount, expires with the plan. */
  permit: { to: string; data: string; value: 0n; token: string; spender: string; amount: bigint; expiration: number };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  /** Passed to the router's own deadline check, and the Permit2 allowance expires at the same time. */
  deadline: number;
  quoteFingerprint: string;
  route: {
    venueId: string; rpcs: string[]; poolManager: string; stateView: string; quoter: string; universalRouter: string; permit2: string; hookAllowlist: string[];
    key: V4PoolKey; poolId: string; pools: string[]; path: string[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number;
  };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** Encodes execute(V4_SWAP) for one exact-input single-pool swap paid by the caller through Permit2 and taken by `recipient`. */
function encodeSwap(key: V4PoolKey, zeroForOne: boolean, tokenIn: string, tokenOut: string, amountIn: bigint, amountOutMin: bigint, recipient: string, deadline: number): string {
  const swap = coder.encode([SWAP_PARAMS], [{ poolKey: key, zeroForOne, amountIn, amountOutMinimum: amountOutMin, hookData: "0x" }]);
  const settle = coder.encode(["address", "uint256"], [tokenIn, amountIn]);
  // TAKE with amount 0 is OPEN_DELTA: everything the swap is owed, to `recipient`.
  const take = coder.encode(["address", "address", "uint256"], [tokenOut, recipient, 0n]);
  const input = coder.encode(["bytes", "bytes[]"], [ACTIONS, [swap, settle, take]]);
  return ROUTER.encodeFunctionData("execute", [V4_SWAP_COMMAND, [input], deadline]);
}

/** Decodes the calldata and requires every field to equal the plan, the pool key to hash to its id, and the allowances to be exact. */
function assertCalldata(plan: V4SwapPlan): void {
  const r = plan.route, bad = () => new Error("V4_CALLDATA_MISMATCH");
  const key = r.key;
  if (r.path.length !== 2 || !same(r.path[0], r.tokenIn) || !same(r.path[1], r.tokenOut) || same(r.tokenIn, r.tokenOut)) throw bad();
  assertV4KeyAcceptable({ hookAllowlist: r.hookAllowlist }, key);
  const zeroForOne = same(r.tokenIn, key.currency0);
  if (!(zeroForOne ? same(r.tokenOut, key.currency1) : (same(r.tokenIn, key.currency1) && same(r.tokenOut, key.currency0)))) throw bad();
  if (v4PoolId(key) !== r.poolId || r.pools.length !== 1 || r.pools[0] !== r.poolId) throw bad();
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0 || r.amountIn <= 0n || r.amountIn > UINT128_MAX || r.amountIn > UINT160_MAX) throw bad();
  if (!same(r.permit2, V4_PERMIT2)) throw bad();
  // Allowance 1: the token to Permit2, exactly the amount in.
  if (!same(plan.approval.token, r.tokenIn) || !same(plan.approval.spender, V4_PERMIT2) || plan.approval.amount !== r.amountIn) throw bad();
  // Allowance 2: Permit2 to the UniversalRouter, exactly the amount in, expiring with the plan.
  const p = plan.permit;
  if (!same(p.to, V4_PERMIT2) || p.value !== 0n || !same(p.token, r.tokenIn) || !same(p.spender, r.universalRouter) || p.amount !== r.amountIn || p.expiration !== plan.deadline) throw bad();
  const approve = PERMIT2.parseTransaction({ data: p.data, value: 0n });
  if (!approve || approve.name !== "approve" || !same(approve.args[0], r.tokenIn) || !same(approve.args[1], r.universalRouter) || BigInt(approve.args[2]) !== r.amountIn || Number(approve.args[3]) !== plan.deadline) throw bad();
  if (!same(plan.swap.to, r.universalRouter) || plan.swap.value !== 0n) throw bad();
  const exec = ROUTER.parseTransaction({ data: plan.swap.data, value: 0n });
  if (!exec || exec.name !== "execute" || exec.args[0] !== V4_SWAP_COMMAND || exec.args[1].length !== 1 || Number(exec.args[2]) !== plan.deadline) throw bad();
  let actions: string, params: string[];
  try { [actions, params] = coder.decode(["bytes", "bytes[]"], exec.args[1][0]) as unknown as [string, string[]]; } catch { throw bad(); }
  if (actions !== ACTIONS || params.length !== 3) throw bad();
  let swap: { poolKey: { currency0: string; currency1: string; fee: bigint; tickSpacing: bigint; hooks: string }; zeroForOne: boolean; amountIn: bigint; amountOutMinimum: bigint; hookData: string };
  try { swap = coder.decode([SWAP_PARAMS], params[0])[0]; } catch { throw bad(); }
  const k = swap.poolKey;
  if (!same(k.currency0, key.currency0) || !same(k.currency1, key.currency1) || Number(k.fee) !== key.fee || Number(k.tickSpacing) !== key.tickSpacing || !same(k.hooks, key.hooks)) throw bad();
  if (swap.zeroForOne !== zeroForOne || BigInt(swap.amountIn) !== r.amountIn || BigInt(swap.amountOutMinimum) !== plan.amountOutMin || swap.hookData !== "0x") throw bad();
  const [settleToken, settleMax] = coder.decode(["address", "uint256"], params[1]);
  if (!same(settleToken, r.tokenIn) || BigInt(settleMax) !== r.amountIn) throw bad();
  const [takeToken, takeTo, takeAmount] = coder.decode(["address", "address", "uint256"], params[2]);
  if (!same(takeToken, r.tokenOut) || !same(takeTo, r.recipient) || BigInt(takeAmount) !== 0n) throw bad();
}

/**
 * Builds a swap plan for one V4 pool: approve Permit2 for exactly `amountIn`, approve the UniversalRouter in Permit2
 * for exactly `amountIn` until the deadline, then execute a single exact-input swap with `amountOutMin`. Execution
 * stays gated by V2_EXECUTION_CHAIN_IDS. Both tokens must be ERC-20 addresses.
 */
export async function buildV4SwapPlan(input: { venue: V4VenueSpec; key: V4PoolKey; tokenIn: string; tokenOut: string; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<V4SwapPlan> {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n || amountIn > UINT128_MAX) throw new Error("V4_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("V4_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("V4_DEADLINE_INVALID");
  const recipient = normalize(input.recipient), tokenIn = normalize(input.tokenIn), tokenOut = normalize(input.tokenOut);
  const router = venue.universalRouter.toLowerCase(), manager = venue.poolManager.toLowerCase();
  if (recipient === ZERO || recipient === router || recipient === manager || recipient === V4_PERMIT2) throw new Error("V4_ADDRESS_INVALID");
  if (tokenIn === tokenOut || tokenIn === ETH_PLACEHOLDER || tokenOut === ETH_PLACEHOLDER || tokenIn === ZERO || tokenOut === ZERO) throw new Error("V4_ROUTE_INVALID");
  const key = v4PoolKey(input.key.currency0, input.key.currency1, input.key.fee, input.key.tickSpacing, input.key.hooks);
  assertV4KeyAcceptable(venue, key);
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await proveSwap(venue, key, venue.hookAllowlist, tokenIn, amountIn, readers, block, "V4_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n || amountOutMin > UINT128_MAX) throw new Error("V4_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const poolId = v4PoolId(key);
  const zeroForOne = tokenIn === key.currency0;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: V4_PERMIT2, amount: amountIn },
    permit: { to: V4_PERMIT2, data: PERMIT2.encodeFunctionData("approve", [tokenIn, router, amountIn, deadline]), value: 0n as const, token: tokenIn, spender: router, amount: amountIn, expiration: deadline },
    swap: { to: router, data: encodeSwap(key, zeroForOne, tokenIn, tokenOut, amountIn, amountOutMin, recipient, deadline), value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { venueId: venue.id, rpcs: [...venue.rpcs], poolManager: manager, stateView: venue.stateView.toLowerCase(), quoter: venue.quoter.toLowerCase(), universalRouter: router, permit2: V4_PERMIT2, hookAllowlist: [...venue.hookAllowlist], key, poolId, pools: [poolId], path: [tokenIn, tokenOut], tokenIn, tokenOut, amountIn, recipient, slippageBps, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.v4-route-quote.v1", base.chainId, manager, router, poolId, tokenIn, tokenOut, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: V4SwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the venue (PoolManager linkage), the pool (initialised, liquid, hook still acceptable) and the quote at
 * a fresh agreed block just before signing. A changed identity aborts with V4_IDENTITY_MISMATCH, a pool that is gone
 * with V4_POOL_NOT_FOUND, a quote below the signed minimum with V4_QUOTE_BELOW_MINIMUM. With `nowSeconds` it also
 * refuses an expired plan or one dated further out than 300 s.
 */
export async function revalidateV4SwapPlan(plan: V4SwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("V4_DEADLINE_INVALID");
  const r = plan.route;
  const ref: V4Ref = { chainId: plan.chainId, rpcs: r.rpcs, poolManager: r.poolManager, stateView: r.stateView, quoter: r.quoter, universalRouter: r.universalRouter };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await proveSwap(ref, r.key, r.hookAllowlist, r.tokenIn, r.amountIn, readers, block, "V4_POOL_NOT_FOUND");
  if (proof.amountOut < plan.amountOutMin) throw new Error("V4_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}

/** Permit2.approve(token, spender, amount, expiration) call data: the allowance of one or several V4 legs through the same router. */
export const v4PermitApproveData = (token: string, spender: string, amount: bigint, expiration: number): string => PERMIT2.encodeFunctionData("approve", [token, spender, amount, expiration]);
/** The ERC-20 approve call data for allowance 1 (kept here so the encoding sits next to the amount it must equal). */
export const v4ApprovalData = (spender: string, amount: bigint): string => ERC20.encodeFunctionData("approve", [spender, amount]);
/** Permit2.allowance(user, token, spender) call data, and its decoding: what the runner reads to see whether allowance 2 already covers a swap. */
export const v4PermitAllowanceCall = (user: string, token: string, spender: string): string => PERMIT2.encodeFunctionData("allowance", [user, token, spender]);
export function decodeV4PermitAllowance(raw: string): { amount: bigint; expiration: number } {
  if (typeof raw !== "string" || !/^0x[0-9a-f]{192}$/i.test(raw)) throw new Error("V4_ALLOWANCE_UNREADABLE");
  return { amount: BigInt("0x" + raw.slice(2, 66)), expiration: Number(BigInt("0x" + raw.slice(66, 130))) };
}
