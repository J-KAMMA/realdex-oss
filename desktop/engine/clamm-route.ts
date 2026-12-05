// New for RealDEX (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, getAddress, keccak256, solidityPacked, toUtf8Bytes } from "ethers";
import { assertDistinctPublicRpcEndpoints } from "./public-rpc";
import { isRpcReadFailure } from "./price-history";
import { V2_DEADLINE_SECONDS, V2_EXECUTION_CHAIN_IDS, V2_MAX_SLIPPAGE_BPS, type V2Readers } from "./v2-route";

// Pure planning for concentrated-liquidity forks whose router and quoter are not Uniswap's SwapRouter02 and QuoterV2: SushiSwap V3 and Nile
// (Uniswap V3 pools keyed by fee, router takes a deadline in the struct), Pharaoh and Etherex (Ramses V3: pools keyed by tickSpacing) and
// Algebra v1 (Camelot AMMv3, QuickSwap V3, Lynex: one pool per pair, dynamic fee). Nothing here signs, sends or approves anything: it only
// reads (agreed across every listed host at one block) and builds a plan the caller must still show to the user and have signed locally.
// Execution is gated by the same V2_EXECUTION_CHAIN_IDS constant as the other venues. RealDEX takes no fee.
//
// Trust. A pool is accepted only when the venue's own factory lists it for exactly these tokens (and fee or tickSpacing), the pool itself
// reports the same tokens, factory and fee or tickSpacing, the router and the quoter belong to the listed factory (Ramses: to the pool
// deployer the factory names), and the quoter prices the whole path. The amount is the quoter's; a route proof repeats at a fresh agreed block
// right before signing. The approval is for exactly the input amount, to the router, and the router pays `to` directly.
//
// Styles (checked against each deployment's verified source or bytecode and on chain, 2026-12-04):
//   fee-v1          getPool(a,b,uint24 fee); quoter QuoterV2 struct (tokenIn, tokenOut, amountIn, fee, limit); router exactInputSingle
//                   (tokenIn, tokenOut, fee, recipient, deadline, amountIn, amountOutMinimum, limit) and exactInput (path, recipient, deadline, ...).
//   ramses          getPool(a,b,int24 tickSpacing); the same shapes with tickSpacing in place of fee; path hops carry a 3-byte tickSpacing.
//   algebra         poolByPair(a,b); quoter quoteExactInputSingle(tokenIn, tokenOut, amountIn, limit) with positional arguments; router
//                   exactInputSingle (tokenIn, tokenOut, recipient, deadline, amountIn, amountOutMinimum, limit); path is the tokens only.
//   algebra-struct  as algebra, but the quoter takes the four arguments as one struct (Lynex).
// The quoted amount is always the first word of the quoter's answer.
//   algebra-integral  Algebra Integral with custom pool deployers (Blackhole CL): factory.customPoolByPair(deployer, a, b); the venue lists its deployers and a leg's `param` is the 1-based slot of its deployer;
//                   quoter quoteExactInputSingle((tokenIn, tokenOut, deployer, amountIn, limitSqrtPrice)); router exactInputSingle((tokenIn, tokenOut, deployer, recipient, deadline, amountIn, amountOutMinimum, limitSqrtPrice)). Single-hop only.
//   fee-dyn         as fee-v1, but the pool's own fee() moves (Pangolin V3): the router and quoter take the factory tier and fee() is shown, not compared.
//
// Where the listed addresses come from (every one also read on chain: code present, router and quoter naming the factory or pool deployer, a known pool resolving):
//   SushiSwap V3   sushi.com/docs deployment lists and the sushiswap/v3-periphery deployments, per chain; Nile CL (Linea) and Camelot V3 (Arbitrum) and Lynex (Linea) and
//   QuickSwap V3 (Polygon) from their own docs; Pharaoh CL (Avalanche) from docs.phar.gg/pages/contract-addresses (RamsesV3Factory, SwapRouter, QuoterV2); Etherex (Linea)
//   from its docs; Pangolin V3 from docs.pangolin.exchange/developers/contracts-and-integration-reference/avalanche-v3 (PangolinV3Factory, SwapRouter, PangolinV3Quoter).
// Blackhole CL (Algebra Integral, Avalanche) from docs.blackhole.xyz/technical-amm-documentation (swapRouter, quoterV2, factory, per-tick-spacing pool deployers), checked on chain 2026-12-05: router and quoter name the factory, each deployer resolves its pools through customPoolByPair.
// Not listed because an address could not be verified both ways: Camelot v4, QuickSwap v4, Pharaoh's legacy CL factory.

export const CLAMM_VENUES_SCHEMA = "realdex.clamm-venues.v1";
const MAX_VENUES = 40;
const MAX_INTERMEDIATES = 4;
const MAX_PARAMS = 12;
const ZERO = "0x0000000000000000000000000000000000000000";
const ETH_PLACEHOLDER = "0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
const VENUE_KEYS = ["id", "label", "kind", "chainId", "rpcs", "style", "factory", "quoter", "router", "params"] as const;
const VENUE_KEYS_INTEGRAL = [...VENUE_KEYS, "deployers"] as const;

/** "fee-dyn" is the original v3-periphery ABI with a pool fee that moves (Pangolin V3): the router and quoter take the factory tier, and the pool's own fee() is the live fee, so it is shown but not compared with the tier. */
export type ClammStyle = "fee-v1" | "fee-dyn" | "ramses" | "algebra" | "algebra-struct" | "algebra-integral";
const STYLES: readonly ClammStyle[] = ["fee-v1", "fee-dyn", "ramses", "algebra", "algebra-struct", "algebra-integral"];
const isFee = (style: ClammStyle) => style === "fee-v1" || style === "fee-dyn";
const abiOf = (style: ClammStyle): "fee-v1" | "ramses" | "algebra" | "algebra-struct" | "algebra-integral" => (style === "fee-dyn" ? "fee-v1" : style);
const isAlgebra = (style: ClammStyle) => style === "algebra" || style === "algebra-struct";
const isIntegral = (style: ClammStyle) => style === "algebra-integral";

/** `params` are the fee tiers (fee-v1) or tick spacings (ramses) to try; Algebra venues have one pool per pair and list none. */
export type ClammVenueSpec = { id: string; label: string; kind: "clamm"; chainId: number; rpcs: string[]; style: ClammStyle; factory: string; quoter: string; router: string; params: number[]; /** algebra-integral only: the custom pool deployers; a leg's param is the 1-based slot of its deployer, and params is 1..deployers.length. */ deployers?: string[] };

const address = (value: unknown) => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("CLAMM_VENUES_ADDRESS_INVALID"); } };

/** Validates a user-supplied venue list. Unknown fields, styles or shapes are refused. */
export function parseClammVenues(input: unknown): ClammVenueSpec[] {
  const exact = (value: unknown, keys: readonly string[], code: string): Record<string, unknown> => {
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(code);
    const item = value as Record<string, unknown>;
    if (keys.some(key => !(key in item)) || Object.keys(item).some(name => !keys.includes(name))) throw new Error(code);
    return item;
  };
  const list = exact(input, ["schema", "venues"], "CLAMM_VENUES_INVALID");
  if (list.schema !== CLAMM_VENUES_SCHEMA || !Array.isArray(list.venues) || list.venues.length < 1 || list.venues.length > MAX_VENUES) throw new Error("CLAMM_VENUES_INVALID");
  const venues = list.venues.map((value): ClammVenueSpec => {
    const item = exact(value, (value as { style?: unknown } | null)?.style === "algebra-integral" ? VENUE_KEYS_INTEGRAL : VENUE_KEYS, "CLAMM_VENUES_ENTRY_INVALID");
    if (item.kind !== "clamm" || typeof item.style !== "string" || !(STYLES as readonly string[]).includes(item.style)) throw new Error("CLAMM_VENUES_KIND_UNSUPPORTED");
    const style = item.style as ClammStyle;
    if (typeof item.id !== "string" || !/^[a-z0-9-]{1,48}$/.test(item.id) || typeof item.label !== "string" || item.label.length < 1 || item.label.length > 60) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    if (!Number.isSafeInteger(item.chainId) || (item.chainId as number) <= 0) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    if (!Array.isArray(item.rpcs) || item.rpcs.some(url => typeof url !== "string")) throw new Error("CLAMM_VENUES_RPC_INVALID");
    const rpcs = assertDistinctPublicRpcEndpoints(item.rpcs as string[]);
    const params = item.params;
    const max = isFee(style) ? 100_000 : 0x7fffff;
    if (!Array.isArray(params) || params.length > MAX_PARAMS || (isAlgebra(style) ? params.length !== 0 : params.length < 1) || params.some(p => !Number.isInteger(p) || (p as number) < 1 || (p as number) > max) || new Set(params).size !== params.length) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    const factory = address(item.factory), quoter = address(item.quoter), router = address(item.router);
    if (new Set([factory, quoter, router]).size !== 3) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    let deployers: string[] | undefined;
    if (isIntegral(style)) {
      if (!Array.isArray(item.deployers) || item.deployers.length < 1 || item.deployers.length > MAX_PARAMS) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
      deployers = (item.deployers as unknown[]).map(address);
      if (new Set([...deployers, factory, quoter, router]).size !== deployers.length + 3 || (params as number[]).some((p, i) => p !== i + 1) || (params as number[]).length !== deployers.length) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
    }
    return { id: item.id, label: item.label, kind: "clamm", chainId: item.chainId as number, rpcs, style, factory, quoter, router, params: [...(params as number[])], ...(deployers ? { deployers } : {}) };
  });
  if (new Set(venues.map(v => v.id)).size !== venues.length) throw new Error("CLAMM_VENUES_ENTRY_INVALID");
  return venues;
}

const FACTORY = {
  getPoolFee: new Interface(["function getPool(address,address,uint24) view returns (address)"]),
  getPoolTs: new Interface(["function getPool(address,address,int24) view returns (address)"]),
  poolByPair: new Interface(["function poolByPair(address,address) view returns (address)"]),
  customPool: new Interface(["function customPoolByPair(address deployer, address tokenA, address tokenB) view returns (address)"]),
  deployer: new Interface(["function ramsesV3PoolDeployer() view returns (address)"]),
};
const POOL = new Interface([
  "function token0() view returns (address)", "function token1() view returns (address)", "function factory() view returns (address)", "function liquidity() view returns (uint128)",
  "function fee() view returns (uint24)", "function tickSpacing() view returns (int24)",
  "function globalState() view returns (uint160 price, int24 tick, uint16 fee, uint16 a, uint8 b, bool c)",
]);
const OWNER = new Interface(["function factory() view returns (address)", "function deployer() view returns (address)"]);
const QUOTER = {
  "fee-v1": new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  ramses: new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, int24 tickSpacing, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  algebra: new Interface(["function quoteExactInputSingle(address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  "algebra-struct": new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint160 limitSqrtPrice) params) returns (uint256 amountOut)", "function quoteExactInput(bytes path, uint256 amountIn) returns (uint256 amountOut)"]),
  "algebra-integral": new Interface(["function quoteExactInputSingle((address tokenIn, address tokenOut, address deployer, uint256 amountIn, uint160 limitSqrtPrice) params) returns (uint256 amountOut)"]),
} as const;
const EXACT_INPUT = "function exactInput((bytes path, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum) params) payable returns (uint256 amountOut)";
const ROUTER = {
  "fee-v1": new Interface(["function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)", EXACT_INPUT]),
  ramses: new Interface(["function exactInputSingle((address tokenIn, address tokenOut, int24 tickSpacing, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) payable returns (uint256 amountOut)", EXACT_INPUT]),
  algebra: new Interface(["function exactInputSingle((address tokenIn, address tokenOut, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 limitSqrtPrice) params) payable returns (uint256 amountOut)", EXACT_INPUT]),
} as const;
const ROUTER_INTEGRAL = new Interface(["function exactInputSingle((address tokenIn, address tokenOut, address deployer, address recipient, uint256 deadline, uint256 amountIn, uint256 amountOutMinimum, uint160 limitSqrtPrice) params) payable returns (uint256 amountOut)"]);
const routerOf = (style: ClammStyle) => (style === "algebra-struct" ? ROUTER.algebra : isIntegral(style) ? ROUTER_INTEGRAL : ROUTER[abiOf(style) as "fee-v1" | "ramses" | "algebra"]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const isWord = (data: string) => typeof data === "string" && /^0x[0-9a-f]{64}$/i.test(data);
const wordAddress = (data: string) => { if (!isWord(data)) throw new Error("CLAMM_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };
const wordInt = (data: string) => { if (!isWord(data)) throw new Error("CLAMM_IDENTITY_MISMATCH"); return BigInt(data); };
const normalize = (value: string) => { try { if (!/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { throw new Error("CLAMM_ADDRESS_INVALID"); } };
const identity = <T>(decode: () => T): T => { try { return decode(); } catch { throw new Error("CLAMM_IDENTITY_MISMATCH"); } };
/** The first word of a quoter answer is the amount out in every style. */
const firstWord = (raw: string) => { if (typeof raw !== "string" || !/^0x[0-9a-f]{64,}$/i.test(raw)) throw new Error("CLAMM_IDENTITY_MISMATCH"); return BigInt("0x" + raw.slice(2, 66)); };

/** One hop: the pool of (from, to) at one fee or tickSpacing (`param` is 0 on Algebra, which has one pool per pair). */
export type ClammLeg = { from: string; to: string; param: number; pool: string };

/** Packed path: token | hop id | token [| hop id | token]. The hop id is 3 bytes on fee-v1 and ramses and absent on Algebra. */
export function encodeClammPath(style: ClammStyle, legs: readonly ClammLeg[]): string {
  if (legs.length < 1 || legs.length > 2) throw new Error("CLAMM_ROUTE_INVALID");
  const types: string[] = ["address"], values: (string | number)[] = [normalize(legs[0].from)];
  for (const leg of legs) {
    if (!isAlgebra(style)) { if (!Number.isInteger(leg.param) || leg.param < 1 || leg.param > 0x7fffff) throw new Error("CLAMM_ROUTE_INVALID"); types.push("uint24"); values.push(leg.param); }
    types.push("address"); values.push(normalize(leg.to));
  }
  return solidityPacked(types, values).toLowerCase();
}

type ClammRef = Pick<ClammVenueSpec, "chainId" | "rpcs" | "style" | "factory" | "quoter" | "router" | "deployers">;
/** The custom pool deployer of an algebra-integral leg: the venue's list entry at the leg's 1-based slot. */
const deployerOf = (v: Pick<ClammRef, "deployers">, param: number): string => { const d = v.deployers?.[param - 1]; if (!d) throw new Error("CLAMM_ROUTE_INVALID"); return d; };
type Ctx = { linkage: Map<string, Promise<void>> };
const newCtx = (): Ctx => ({ linkage: new Map() });

async function assertChain(v: ClammRef, readers: V2Readers): Promise<void> {
  if (await readers.chainId(v.rpcs) !== v.chainId) throw new Error("CLAMM_CHAIN_MISMATCH");
}

/** The router and the quoter must both belong to the listed factory (Ramses: to the pool deployer the factory names). */
async function assertLinkage(v: ClammRef, readers: V2Readers, block: number, ctx: Ctx): Promise<void> {
  const key = `${v.chainId}|${v.style}|${v.factory}|${v.router}|${v.quoter}|${block}`;
  let linked = ctx.linkage.get(key);
  if (!linked) {
    const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
    linked = (async () => {
      if (v.style === "ramses") {
        const [deployer, r, q] = await Promise.all([call(v.factory, FACTORY.deployer.encodeFunctionData("ramsesV3PoolDeployer")), call(v.router, OWNER.encodeFunctionData("deployer")), call(v.quoter, OWNER.encodeFunctionData("deployer"))]);
        const d = wordAddress(deployer);
        if (d === ZERO || wordAddress(r) !== d || wordAddress(q) !== d) throw new Error("CLAMM_IDENTITY_MISMATCH");
      } else {
        const [r, q] = await Promise.all([call(v.router, OWNER.encodeFunctionData("factory")), call(v.quoter, OWNER.encodeFunctionData("factory"))]);
        if (wordAddress(r) !== v.factory.toLowerCase() || wordAddress(q) !== v.factory.toLowerCase()) throw new Error("CLAMM_IDENTITY_MISMATCH");
      }
    })();
    ctx.linkage.set(key, linked);
    linked.catch(() => ctx.linkage.delete(key));
  }
  return linked;
}

const listPoolData = (v: ClammRef, from: string, to: string, param: number) => isFee(v.style) ? FACTORY.getPoolFee.encodeFunctionData("getPool", [from, to, param])
  : isIntegral(v.style) ? FACTORY.customPool.encodeFunctionData("customPoolByPair", [deployerOf(v, param), from, to]) : v.style === "ramses" ? FACTORY.getPoolTs.encodeFunctionData("getPool", [from, to, param]) : FACTORY.poolByPair.encodeFunctionData("poolByPair", [from, to]);

const quoteSingleData = (v: ClammRef, from: string, to: string, param: number, amount: bigint) => {
  const i = QUOTER[abiOf(v.style)];
  if (v.style === "algebra") return i.encodeFunctionData("quoteExactInputSingle", [from, to, amount, 0n]);
  if (v.style === "algebra-struct") return i.encodeFunctionData("quoteExactInputSingle", [{ tokenIn: from, tokenOut: to, amountIn: amount, limitSqrtPrice: 0n }]);
  if (isIntegral(v.style)) return QUOTER["algebra-integral"].encodeFunctionData("quoteExactInputSingle", [{ tokenIn: from, tokenOut: to, deployer: deployerOf(v, param), amountIn: amount, limitSqrtPrice: 0n }]);
  return i.encodeFunctionData("quoteExactInputSingle", [isFee(v.style) ? { tokenIn: from, tokenOut: to, amountIn: amount, fee: param, sqrtPriceLimitX96: 0n } : { tokenIn: from, tokenOut: to, amountIn: amount, tickSpacing: param, sqrtPriceLimitX96: 0n }]);
};

/** The factory's own answer for (from, to, param); the zero address means no such pool. */
async function listedPool(v: ClammRef, from: string, to: string, param: number, readers: V2Readers, block: number): Promise<string> {
  return wordAddress(await readers.call(v.rpcs, v.factory, listPoolData(v, from, to, param), block));
}

/**
 * Proves one leg: the factory lists this pool for (from, to, param), and the pool itself reports the same two tokens, the same factory,
 * the same fee or tickSpacing, and holds liquidity. Returns the pool address.
 */
async function proveLeg(v: ClammRef, leg: ClammLeg, readers: V2Readers, block: number, failure: string): Promise<void> {
  const call = (to: string, data: string) => readers.call(v.rpcs, to, data, block);
  const listed = await listedPool(v, leg.from, leg.to, leg.param, readers, block);
  if (listed === ZERO) throw new Error(failure);
  if (listed !== leg.pool.toLowerCase()) throw new Error("CLAMM_IDENTITY_MISMATCH");
  const extra = v.style === "fee-v1" ? [POOL.encodeFunctionData("fee")] : v.style === "ramses" ? [POOL.encodeFunctionData("tickSpacing")] : [];
  const [t0, t1, pf, l, ...rest] = await Promise.all([POOL.encodeFunctionData("token0"), POOL.encodeFunctionData("token1"), POOL.encodeFunctionData("factory"), POOL.encodeFunctionData("liquidity"), ...extra].map(data => call(listed, data)));
  const [lo, hi] = BigInt(leg.from) < BigInt(leg.to) ? [leg.from, leg.to] : [leg.to, leg.from];
  if (wordAddress(t0) !== lo.toLowerCase() || wordAddress(t1) !== hi.toLowerCase() || wordAddress(pf) !== v.factory.toLowerCase()) throw new Error("CLAMM_IDENTITY_MISMATCH");
  if (rest.length && wordInt(rest[0]) !== BigInt(leg.param)) throw new Error("CLAMM_IDENTITY_MISMATCH");
  if (wordInt(l) <= 0n) throw new Error(failure);
}

/** The quoter's amount for one hop, or for a two-hop path (quoteExactInput). A revert is a missing route; an unreadable answer is an identity failure. */
async function quoteLegs(v: ClammRef, legs: readonly ClammLeg[], amount: bigint, readers: V2Readers, block: number, failure: string): Promise<bigint> {
  if (legs.length !== 1 && isIntegral(v.style)) throw new Error("CLAMM_ROUTE_INVALID");
  const data = legs.length === 1 ? quoteSingleData(v, legs[0].from, legs[0].to, legs[0].param, amount) : (QUOTER[abiOf(v.style)] as Interface).encodeFunctionData("quoteExactInput", [encodeClammPath(v.style, legs), amount]);
  const raw = await readers.call(v.rpcs, v.quoter, data, block).catch(reason => { if (reason instanceof Error && isRpcReadFailure(reason)) throw reason; throw new Error(failure); });
  const out = firstWord(raw);
  if (out <= 0n) throw new Error(failure);
  return out;
}

type PathProof = { amountOut: bigint };

/** Proves every leg of a path and quotes the whole path, all at one block on every host. */
async function provePath(v: ClammRef, legs: readonly ClammLeg[], amountIn: bigint, readers: V2Readers, block: number, failure: string, ctx: Ctx = newCtx()): Promise<PathProof> {
  await assertLinkage(v, readers, block, ctx);
  await Promise.all(legs.map(leg => proveLeg(v, leg, readers, block, failure)));
  return { amountOut: await quoteLegs(v, legs, amountIn, readers, block, failure) };
}

// ---- Quotes for the unified list ----

export type ClammRouteQuote = {
  id: string; venueId: string; label: string; chainId: number; style: ClammStyle;
  legs: ClammLeg[];
  /** Token addresses in swap order, length 2 (direct) or 3 (two-hop). */
  path: string[]; pools: string[];
  /** Pool fee of each hop in millionths (3000 is 0.3%). */
  fees: number[];
  tokenIn: string; tokenOut: string; amountIn: bigint; amountOut: bigint; hops: 1 | 2; best: false;
};

/** One route of one venue at one amount (see quoteLbRoute): proved and quoted at the readers' head block. */
export async function quoteClammRoute(v: ClammVenueSpec, legs: readonly ClammLeg[], amount: bigint, readers: V2Readers): Promise<PathProof> {
  await assertChain(v, readers);
  return provePath(v, legs, amount, readers, await readers.head(v.rpcs), "CLAMM_POOL_NOT_FOUND");
}

const tagOf = (legs: readonly ClammLeg[]) => legs.map(l => (l.param ? String(l.param) : "a")).join("-");

/**
 * Quotes one token pair on every listed venue of the chain: the best direct pool, and the best two-hop path through each middle token
 * (the best pool of each hop, the whole path then quoted by the quoter). Each amount is agreed on all of the venue's hosts. A venue whose
 * reads fail or disagree yields nothing.
 */
export async function quoteClammVenues(venues: readonly ClammVenueSpec[], tokenIn: string, tokenOut: string, amountIn: bigint, intermediates: readonly string[], readers: V2Readers): Promise<ClammRouteQuote[]> {
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CLAMM_AMOUNT_INVALID");
  const a = normalize(tokenIn), b = normalize(tokenOut);
  if (a === b || a === ETH_PLACEHOLDER || b === ETH_PLACEHOLDER) throw new Error("CLAMM_ROUTE_INVALID");
  const one = async (v: ClammVenueSpec): Promise<ClammRouteQuote[]> => {
    await assertChain(v, readers);
    const block = await readers.head(v.rpcs);
    const ctx = newCtx();
    await assertLinkage(v, readers, block, ctx);
    const params = isAlgebra(v.style) ? [0] : v.params;
    // The best pool of one hop. The factory itself named the pool and the quoter prices it; the full proof (pool tokens, factory, fee) runs when a plan is built and re-proved.
    const bestLeg = async (from: string, to: string, amount: bigint): Promise<{ leg: ClammLeg; amountOut: bigint } | null> => {
      const tries = await Promise.all(params.map(async param => {
        try {
          const pool = await listedPool(v, from, to, param, readers, block);
          if (pool === ZERO) return null;
          const leg: ClammLeg = { from, to, param, pool };
          return { leg, amountOut: await quoteLegs(v, [leg], amount, readers, block, "CLAMM_POOL_NOT_FOUND") };
        } catch (error) { if (error instanceof Error && isRpcReadFailure(error)) throw error; return null; }
      }));
      return tries.filter((t): t is NonNullable<typeof t> => t !== null).sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1))[0] ?? null;
    };
    /** Pool fee in millionths: the tier on fee-v1, the pool's own fee() on Ramses, globalState().fee on Algebra. */
    const feeOf = async (leg: ClammLeg): Promise<number> => {
      if (v.style === "fee-v1") return leg.param;
      const liveFee = v.style === "ramses" || v.style === "fee-dyn";
      const data = liveFee ? POOL.encodeFunctionData("fee") : POOL.encodeFunctionData("globalState");
      const raw = await readers.call(v.rpcs, leg.pool, data, block);
      if (liveFee) return Number(wordInt(raw));
      if (typeof raw !== "string" || !/^0x[0-9a-f]{64,}$/i.test(raw) || raw.length < 2 + 64 * 3) throw new Error("CLAMM_IDENTITY_MISMATCH");
      return Number(BigInt("0x" + raw.slice(2 + 128, 2 + 192)));
    };
    const route = async (legs: ClammLeg[], amountOut: bigint): Promise<ClammRouteQuote> => {
      const path = [legs[0].from, ...legs.map(l => l.to)];
      const fees = await Promise.all(legs.map(feeOf));
      return { id: `clamm:${v.id}:${tagOf(legs)}${legs.length === 2 ? "@" + path[1].slice(2, 8) : ""}`, venueId: v.id, label: v.label, chainId: v.chainId, style: v.style, legs, path, pools: legs.map(l => l.pool), fees, tokenIn: a, tokenOut: b, amountIn, amountOut, hops: legs.length === 1 ? 1 : 2, best: false };
    };
    const twoHop = async (x: string): Promise<ClammRouteQuote | null> => {
      if (x === a || x === b) return null;
      if (isIntegral(v.style)) return null;
      const first = await bestLeg(a, x, amountIn);
      if (!first) return null;
      const second = await bestLeg(x, b, first.amountOut);
      if (!second) return null;
      const legs = [first.leg, second.leg];
      // The router prices the whole path in one call; that figure (not the sum of two single quotes) is what the plan will use.
      const whole = await quoteLegs(v, legs, amountIn, readers, block, "CLAMM_POOL_NOT_FOUND");
      return route(legs, whole);
    };
    const [direct, hops] = await Promise.all([
      bestLeg(a, b, amountIn).then(d => (d ? route([d.leg], d.amountOut) : null)),
      Promise.all([...new Set(intermediates.map(normalize))].slice(0, MAX_INTERMEDIATES).map(x => twoHop(x).catch(error => { if (error instanceof Error && isRpcReadFailure(error)) throw error; return null; }))),
    ]);
    return [...(direct ? [direct] : []), ...hops.filter((q): q is ClammRouteQuote => q !== null)];
  };
  return (await Promise.all(venues.map(v => one(v).catch(() => [] as ClammRouteQuote[])))).flat();
}

// ---- Plans ----

export type ClammSwapPlan = {
  chainId: number;
  approval: { token: string; spender: string; amount: bigint };
  swap: { to: string; data: string; value: 0n };
  amountOutMin: bigint;
  expectedOut: bigint;
  /** Unix seconds: the router reverts after this time. */
  deadline: number;
  quoteFingerprint: string;
  route: { venueId: string; rpcs: string[]; style: ClammStyle; factory: string; quoter: string; router: string; /** algebra-integral: the venue's deployers, which the legs' params index. */ deployers?: string[]; pools: string[]; legs: ClammLeg[]; path: string[]; tokenIn: string; tokenOut: string; amountIn: bigint; recipient: string; slippageBps: number; block: number };
};

function assertExecutionChain(chainId: number): void {
  if (!V2_EXECUTION_CHAIN_IDS.includes(chainId)) throw new Error("V2_EXECUTION_MAINNET_LOCKED");
}

/** The path is contiguous from tokenIn to tokenOut, at most two hops, with a hop id exactly where the style has one. */
function assertLegs(r: ClammSwapPlan["route"]): void {
  const bad = () => new Error("CLAMM_CALLDATA_MISMATCH");
  if (!(STYLES as readonly string[]).includes(r.style) || r.legs.length < 1 || r.legs.length > 2 || r.path.length !== r.legs.length + 1 || r.pools.length !== r.legs.length) throw bad();
  if (!same(r.path[0], r.tokenIn) || !same(r.path[r.path.length - 1], r.tokenOut) || same(r.tokenIn, r.tokenOut) || same(r.tokenIn, ETH_PLACEHOLDER) || same(r.tokenOut, ETH_PLACEHOLDER)) throw bad();
  if (new Set(r.path.map(t => t.toLowerCase())).size !== r.path.length) throw bad();
  r.legs.forEach((l, i) => {
    if (!same(l.from, r.path[i]) || !same(l.to, r.path[i + 1]) || !same(l.pool, r.pools[i])) throw bad();
    if (isAlgebra(r.style) ? l.param !== 0 : (!Number.isInteger(l.param) || l.param < 1 || l.param > 0x7fffff)) throw bad();
    if (isIntegral(r.style) && (l.param > (r.deployers?.length ?? 0) || r.legs.length !== 1)) throw bad();
  });
}

function encodeSwap(style: ClammStyle, legs: readonly ClammLeg[], recipient: string, amountIn: bigint, amountOutMin: bigint, deadline: number, deployers?: readonly string[]): string {
  const i = routerOf(style);
  if (isIntegral(style)) { const deployer = deployers?.[legs[0].param - 1]; if (legs.length !== 1 || !deployer) throw new Error("CLAMM_ROUTE_INVALID"); return i.encodeFunctionData("exactInputSingle", [{ tokenIn: legs[0].from, tokenOut: legs[0].to, deployer, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, limitSqrtPrice: 0n }]); }
  if (legs.length === 2) return i.encodeFunctionData("exactInput", [{ path: encodeClammPath(style, legs), recipient, deadline, amountIn, amountOutMinimum: amountOutMin }]);
  const [leg] = legs;
  if (isFee(style)) return i.encodeFunctionData("exactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, fee: leg.param, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }]);
  if (style === "ramses") return i.encodeFunctionData("exactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, tickSpacing: leg.param, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, sqrtPriceLimitX96: 0n }]);
  return i.encodeFunctionData("exactInputSingle", [{ tokenIn: leg.from, tokenOut: leg.to, recipient, deadline, amountIn, amountOutMinimum: amountOutMin, limitSqrtPrice: 0n }]);
}

/** Decodes the calldata and requires every field, including the whole path, to equal the plan. */
function assertCalldata(plan: ClammSwapPlan): void {
  const r = plan.route, bad = () => new Error("CLAMM_CALLDATA_MISMATCH");
  assertLegs(r);
  if (!Number.isSafeInteger(plan.deadline) || plan.deadline <= 0) throw bad();
  if (!same(plan.swap.to, r.router) || !same(plan.swap.to, plan.approval.spender) || !same(plan.approval.token, r.tokenIn) || plan.approval.amount !== r.amountIn || plan.swap.value !== 0n) throw bad();
  const parsed = routerOf(r.style).parseTransaction({ data: plan.swap.data, value: 0n });
  if (!parsed) throw bad();
  const p = parsed.args[0];
  if (BigInt(p.amountIn) !== r.amountIn || BigInt(p.amountOutMinimum) !== plan.amountOutMin || !same(p.recipient, r.recipient) || BigInt(p.deadline) !== BigInt(plan.deadline)) throw bad();
  if (r.legs.length === 1) {
    if (parsed.name !== "exactInputSingle" || !same(p.tokenIn, r.path[0]) || !same(p.tokenOut, r.path[1])) throw bad();
    if (isFee(r.style) && BigInt(p.fee) !== BigInt(r.legs[0].param)) throw bad();
    if (r.style === "ramses" && BigInt(p.tickSpacing) !== BigInt(r.legs[0].param)) throw bad();
    if (isIntegral(r.style) && !same(p.deployer, r.deployers?.[r.legs[0].param - 1] ?? ZERO)) throw bad();
    if (BigInt(isAlgebra(r.style) || isIntegral(r.style) ? p.limitSqrtPrice : p.sqrtPriceLimitX96) !== 0n) throw bad();
  } else if (parsed.name !== "exactInput" || String(p.path).toLowerCase() !== encodeClammPath(r.style, r.legs)) throw bad();
}

/**
 * Builds a swap plan for one venue: approve the router for exactly `amountIn`, then exactInputSingle or exactInput with the recipient, a
 * deadline and the minimum out. Execution stays gated by V2_EXECUTION_CHAIN_IDS. Every token must be an ERC-20 address (wrapped native, not the ETH placeholder).
 */
export async function buildClammSwapPlan(input: { venue: ClammVenueSpec; legs: readonly ClammLeg[]; tokenIn: string; tokenOut: string; amountIn: bigint; slippageBps: number; recipient: string; nowSeconds: number; readers: V2Readers }): Promise<ClammSwapPlan> {
  const { venue, amountIn, slippageBps, nowSeconds, readers } = input;
  assertExecutionChain(venue.chainId);
  if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("CLAMM_AMOUNT_INVALID");
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > V2_MAX_SLIPPAGE_BPS) throw new Error("CLAMM_SLIPPAGE_INVALID");
  if (!Number.isSafeInteger(nowSeconds) || nowSeconds <= 0) throw new Error("CLAMM_DEADLINE_INVALID");
  const recipient = normalize(input.recipient), tokenIn = normalize(input.tokenIn), tokenOut = normalize(input.tokenOut);
  const router = venue.router.toLowerCase();
  // 0x1 and 0x2 are the router sentinels of the Uniswap family ("msg.sender", "this router"): never a real recipient.
  if (recipient === ZERO || BigInt(recipient) < 3n || recipient === router) throw new Error("CLAMM_ADDRESS_INVALID");
  const legs = input.legs.map((l): ClammLeg => ({ from: normalize(l.from), to: normalize(l.to), param: l.param, pool: normalize(l.pool) }));
  const path = [legs[0]?.from ?? ZERO, ...legs.map(l => l.to)];
  const draft = { venueId: venue.id, rpcs: [...venue.rpcs], style: venue.style, factory: venue.factory.toLowerCase(), quoter: venue.quoter.toLowerCase(), router, ...(venue.deployers ? { deployers: venue.deployers.map(d => d.toLowerCase()) } : {}), pools: legs.map(l => l.pool), legs, path, tokenIn, tokenOut, amountIn, recipient, slippageBps, block: 0 };
  assertLegs(draft);
  if (!isAlgebra(venue.style) && legs.some(l => !venue.params.includes(l.param))) throw new Error("CLAMM_ROUTE_INVALID");
  await assertChain(venue, readers);
  const block = await readers.head(venue.rpcs);
  const proof = await provePath(venue, legs, amountIn, readers, block, "CLAMM_POOL_NOT_FOUND");
  const expectedOut = proof.amountOut;
  const amountOutMin = (expectedOut * BigInt(10_000 - slippageBps)) / 10_000n;
  if (amountOutMin <= 0n) throw new Error("CLAMM_AMOUNT_INVALID");
  const deadline = nowSeconds + V2_DEADLINE_SECONDS;
  const base = {
    chainId: venue.chainId,
    approval: { token: tokenIn, spender: router, amount: amountIn },
    swap: { to: router, data: encodeSwap(venue.style, legs, recipient, amountIn, amountOutMin, deadline, draft.deployers), value: 0n as const },
    amountOutMin, expectedOut, deadline,
    route: { ...draft, block },
  };
  const quoteFingerprint = keccak256(toUtf8Bytes(JSON.stringify(["realdex.clamm-route-quote.v1", base.chainId, venue.style, router, legs.map(l => [l.pool, l.param]), path, amountIn.toString(), amountOutMin.toString(), expectedOut.toString(), deadline, recipient, block])));
  const plan: ClammSwapPlan = { ...base, quoteFingerprint };
  assertCalldata(plan);
  return plan;
}

/**
 * Re-proves the router linkage and every pool at a fresh agreed block just before signing. A pool the factory no longer lists, or that
 * reports other tokens, aborts with CLAMM_IDENTITY_MISMATCH or CLAMM_POOL_NOT_FOUND, a quote below the signed minimum with
 * CLAMM_QUOTE_BELOW_MINIMUM. With `nowSeconds` it also refuses an expired plan or one dated further out than 300 s.
 */
export async function revalidateClammSwapPlan(plan: ClammSwapPlan, readers: V2Readers, nowSeconds?: number): Promise<{ expectedOut: bigint; block: number }> {
  assertExecutionChain(plan.chainId);
  assertCalldata(plan);
  if (nowSeconds !== undefined && (!Number.isSafeInteger(nowSeconds) || plan.deadline < nowSeconds || plan.deadline > nowSeconds + V2_DEADLINE_SECONDS)) throw new Error("CLAMM_DEADLINE_INVALID");
  const r = plan.route;
  const ref: ClammRef = { chainId: plan.chainId, rpcs: r.rpcs, style: r.style, factory: r.factory, quoter: r.quoter, router: r.router, ...(r.deployers ? { deployers: r.deployers } : {}) };
  await assertChain(ref, readers);
  const block = await readers.head(r.rpcs);
  const proof = await provePath(ref, r.legs, r.amountIn, readers, block, "CLAMM_IDENTITY_MISMATCH");
  if (proof.amountOut < plan.amountOutMin) throw new Error("CLAMM_QUOTE_BELOW_MINIMUM");
  return { expectedOut: proof.amountOut, block };
}
