// Client-side only: never import from server code.
import { Interface } from "ethers";
import type { V2Readers } from "./v2-route";

// Quotes for the newest Slipstream generation (Aero's Optimism and Base CL factories, the ones Kyber
// calls "aero-cl"). Those deployments ship no QuoterV2: their SwapRouter is the usual Slipstream one
// (same exactInput path encoding), but quotes come from a Metaquoter that is addressed by pool, not by
// path. Nothing here signs or sends anything; it only reads, through the caller's agreed readers.

const METAQUOTER = new Interface([
  "function factoryRegistry() view returns (address)",
  "function quoteExactInput(address[] pools, address tokenIn, uint256 amountIn) returns (uint256 amountOut, uint160[] sqrtPriceX96AfterList, uint32[] initializedTicksCrossedList)",
  "function quoteExactInputSingleV3(address pool, address tokenIn, uint256 amountIn, uint160 sqrtPriceLimitX96) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed)",
]);
const ROUTER_FACTORY = new Interface(["function factory() view returns (address)"]);
const ZERO = "0x0000000000000000000000000000000000000000";
const wordAddress = (data: string): string => { if (typeof data !== "string" || !/^0x[0-9a-f]{64}$/i.test(data)) throw new Error("SOLIDLY_IDENTITY_MISMATCH"); return ("0x" + data.slice(-40)).toLowerCase(); };

export type MetaquoterSpec = { factory: string; quoter: string; swapRouter: string };

/** The SwapRouter must belong to the listed CL factory, and the quoter must answer with a factory registry. */
export async function assertMetaquoterLinkage(rpcs: readonly string[], s: MetaquoterSpec, readers: V2Readers, block: number): Promise<void> {
  const [router, registry] = await Promise.all([
    readers.call([...rpcs], s.swapRouter, ROUTER_FACTORY.encodeFunctionData("factory"), block),
    readers.call([...rpcs], s.quoter, METAQUOTER.encodeFunctionData("factoryRegistry"), block),
  ]);
  if (wordAddress(router) !== s.factory.toLowerCase() || wordAddress(registry) === ZERO) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
}

/**
 * The output of a one- or two-hop route over the given pools. The Metaquoter's whole-route answer must equal the
 * hops quoted one after the other at the same block, as the QuoterV2 path does for the older deployments.
 */
export async function metaquoteRoute(rpcs: readonly string[], s: MetaquoterSpec, pools: readonly string[], tokenIn: string, path: readonly string[], amountIn: bigint, readers: V2Readers, block: number): Promise<bigint> {
  const call = (data: string) => readers.call([...rpcs], s.quoter, data, block);
  const single = async (pool: string, from: string, amount: bigint) => BigInt(METAQUOTER.decodeFunctionResult("quoteExactInputSingleV3", await call(METAQUOTER.encodeFunctionData("quoteExactInputSingleV3", [pool, from, amount, 0n])))[0]);
  if (pools.length === 1) return single(pools[0], tokenIn, amountIn);
  const chained = async () => { let amount = amountIn; for (let i = 0; i < pools.length; i++) { amount = await single(pools[i], path[i], amount); if (amount <= 0n) throw new Error("SOLIDLY_POOL_NOT_FOUND"); } return amount; };
  const [whole, parts] = await Promise.all([
    call(METAQUOTER.encodeFunctionData("quoteExactInput", [[...pools], tokenIn, amountIn])).then(raw => BigInt(METAQUOTER.decodeFunctionResult("quoteExactInput", raw)[0])),
    chained(),
  ]);
  if (whole !== parts) throw new Error("SOLIDLY_IDENTITY_MISMATCH");
  return whole;
}
