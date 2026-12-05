// Cross-venue hop paths: one trade carried through a middle token (or two), each hop on the venue that is best for that hop at the amount
// really flowing through it. Client-side only: never import from server code.
//
// A "hop" is anything the route search can return: a SearchedRoute is a venue's quote at an amount plus the planner that builds it, and
// buildSwapStep builds any of them (Uniswap V2/V3/V4, Solidly, WOOFi, DODO, PSM, LFJ Liquidity Book, Blackhole, the concentrated-liquidity
// forks, and a Curve venue once bestRoute lists it). A hop quoter is therefore just `(tokenIn, tokenOut, amountIn) => routes`; nothing
// here names a venue, so a venue added to the search is a hop with no change in this file.
//
// RealDEX owns no router. A chain of hops is carried out as one transaction per hop, each through that venue's own router with its own
// amountOutMin, unless a single already-deployed router takes the whole path (see lb-route.ts: LFJ LBRouter v2.2 chains Liquidity Book
// pools and Trader Joe V1 pairs in one call). Those atomic paths come out of the ordinary route search as single routes and compete
// with the sequential chains below on net output only; a sequential chain is offered only when it beats the best of them by more than
// XHOP_MIN_GAIN_BPS net of gas, because it costs extra signatures and time and, if it stops half-way, leaves the user holding the
// middle token. The outside route finder's hint only says which middle tokens (and so which venues) are worth reading; every amount here
// is read on chain by the same two-host agreement as any other route, and none of the finder's amounts, calldata or order is used.
import type { SearchedRoute } from "./v3-route";
import type { RouteHint } from "./route-hints";

/** Most hops one path may have (two middle tokens). */
export const XHOP_MAX_HOPS = 3;
/** Most token paths searched for one trade, in the finder's order: each costs a full route search per hop. */
export const XHOP_MAX_PATHS = 3;
/**
 * A chain of hops is offered only when it beats the best single-transaction route (net of gas) by more than this many basis points. It equals
 * CROSSCHAIN_NEAR_BEST_BPS and XSPLIT_MIN_GAIN_BPS: inside that band the ranking prefers fewer signatures and less time, so a chain that gains
 * less could never lead and would only cost extra signatures.
 */
export const XHOP_MIN_GAIN_BPS = 10n;
/** The hop search starts only when our best single route is more than this many basis points under the finder's own figure (a trigger, never an answer). */
export const XHOP_TRIGGER_BPS = 10n;
/** Longest the hop search may run once it starts, whatever the caller's budget: the single routes are already known and a slow chain must not hold the answer. */
export const XHOP_MAX_MS = 20_000;
/** Only a gap this large under the finder's figure is worth keeping the answer waiting for the chains (a smaller one never has been: the chains then only run beside the single-route search). */
export const HOP_WAIT_GAP_BPS = 40n;
/**
 * A single-route search still running this long after the plan started also starts the hop chains beside it (their first hop does not depend on it), so a chain that
 * wins is found inside the soft budget. A search that is done sooner never starts them unless the gap to the finder's figure asks for it: no extra reads for quick searches.
 */
export const HOP_EARLY_START_MS = 2_000;
/** After the single-route search is done, how long a finder hint that has not come yet is still waited for. */
export const HOP_HINT_GRACE_MS = 1_500;

/** Quotes the best routes for one hop at the amount that flows into it, best first. `last` is true for the hop that pays the recipient. */
export type HopQuoter = (tokenIn: string, tokenOut: string, amountIn: bigint, last: boolean) => Promise<SearchedRoute[]>;
export type HopChain = { path: string[]; routes: SearchedRoute[]; amountOut: bigint };

const lc = (s: string) => s.toLowerCase();

/**
 * The token paths worth reading: those the finder's own routes took (tokenIn, one or two middle tokens, tokenOut), in its order, each once.
 * Only the finder's paths count: without a hint nothing is searched (the finder is what says a middle token pays, and every read is a cost).
 */
export function hopPaths(tokenIn: string, tokenOut: string, hint: Pick<RouteHint, "paths"> | null, max: number = XHOP_MAX_PATHS): string[][] {
  const a = lc(tokenIn), b = lc(tokenOut);
  const out: string[][] = [], seen = new Set<string>();
  for (const raw of hint?.paths ?? []) {
    const path = raw.map(lc);
    if (path.length < 3 || path.length > XHOP_MAX_HOPS + 1 || path[0] !== a || path[path.length - 1] !== b || new Set(path).size !== path.length) continue;
    const key = path.join(">");
    if (seen.has(key)) continue;
    seen.add(key); out.push(path);
    if (out.length >= max) break;
  }
  return out;
}

/** True when the search should run: our best single route is more than XHOP_TRIGGER_BPS below the finder's figure, or the finder gave none. */
export function hopTriggered(bestSingleOut: bigint, hint: Pick<RouteHint, "quotedOut"> | null): boolean {
  if (!hint) return false;
  if (hint.quotedOut === undefined) return true;
  return bestSingleOut * 10_000n < hint.quotedOut * (10_000n - XHOP_TRIGGER_BPS);
}

/** True when the gap to the finder's figure is large enough that the answer may wait for the chains once the single-route search is done. */
export function hopWorthWaiting(bestSingleOut: bigint, hint: Pick<RouteHint, "quotedOut"> | null): boolean {
  if (!hint || hint.quotedOut === undefined) return false;
  return bestSingleOut * 10_000n < hint.quotedOut * (10_000n - HOP_WAIT_GAP_BPS);
}

/** Every searched route can carry one hop: the route is built as shown, at whatever amount reaches it. */
const isHop = (route: SearchedRoute): boolean => route.amountOut > 0n;

/**
 * Each path is carried hop by hop: the best route for the first pair at the whole amount, the best route for the next pair at exactly what
 * that one pays, and so on. A hop with no agreed route (nothing listed, a read that failed or whose hosts disagreed) drops the whole path:
 * nothing is guessed. Paths run side by side; the chains found come back best first.
 */
export async function searchHopChains(input: { amountIn: bigint; paths: readonly (readonly string[])[]; quote: HopQuoter; /** A time, or a getter for one that may move later (the plan extends it when the gap to the finder's figure is large). */ deadlineAt?: number | (() => number) }): Promise<HopChain[]> {
  const deadline = input.deadlineAt;
  const at = (): number | undefined => (typeof deadline === "function" ? deadline() : deadline);
  const expired = () => { const d = at(); return d !== undefined && Date.now() > d; };
  const run = async (path: readonly string[]): Promise<HopChain | null> => {
    let amount = input.amountIn;
    const routes: SearchedRoute[] = [];
    for (let i = 0; i < path.length - 1; i++) {
      if (expired()) return null;
      const list = (await input.quote(path[i], path[i + 1], amount, i === path.length - 2)).filter(isHop);
      const top = list[0];
      if (!top || lc(top.tokenIn) !== lc(path[i]) || lc(top.tokenOut) !== lc(path[i + 1]) || top.amountIn !== amount) return null;
      routes.push(top);
      amount = top.amountOut;
    }
    return { path: [...path], routes, amountOut: amount };
  };
  // Chains are kept as they finish: at the deadline the ones done stand, and a path still reading does not take them with it.
  const done: HopChain[] = [];
  const all = Promise.all(input.paths.map(p => run(p).then(c => { if (c) done.push(c); }, () => undefined)));
  if (deadline === undefined) await all;
  else await Promise.race([all, untilPassed(() => at()!)]);
  return [...done].sort((x, y) => (x.amountOut === y.amountOut ? 0 : x.amountOut > y.amountOut ? -1 : 1));
}

/** Resolves once the time `deadline()` names has passed, looking again when it is reached (the deadline may have moved later meanwhile). */
export async function untilPassed(deadline: () => number): Promise<void> {
  for (;;) {
    const left = deadline() - Date.now();
    if (left <= 0) return;
    await new Promise<void>(resolve => setTimeout(resolve, Math.min(left, 2_147_483_647)));
  }
}

/** The least the recipient gets if every hop slips fully: the slippage compounds once per hop. */
export function hopMinOut(expectedOut: bigint, hops: number, slippageBps: number): bigint {
  let v = expectedOut;
  for (let i = 0; i < hops; i++) v = (v * BigInt(10_000 - slippageBps)) / 10_000n;
  return v;
}

/**
 * Before a hop is built for real, its fresh quote must still reach what was planned for the amount that actually arrived (scaled linearly
 * from the planned amount), less the slippage the user allowed. A hop that no longer does means a price moved on either hop: the run stops
 * there and sends nothing more.
 */
export function hopStillHolds(plannedIn: bigint, plannedOut: bigint, actualIn: bigint, freshOut: bigint, slippageBps: number): boolean {
  if (plannedIn <= 0n || actualIn <= 0n) return false;
  const scaled = (plannedOut * actualIn) / plannedIn;
  return freshOut >= (scaled * BigInt(10_000 - slippageBps)) / 10_000n;
}

/** The gain gate: the chain must beat the best single-transaction route by more than XHOP_MIN_GAIN_BPS, both net of gas. With no best to compare with (or none that is positive), any positive chain is offered. */
export function hopBeatsBest(chainNet: bigint, bestNet: bigint | null): boolean {
  if (bestNet === null || bestNet <= 0n) return chainNet > 0n && chainNet > (bestNet ?? 0n);
  return chainNet * 10_000n > bestNet * (10_000n + XHOP_MIN_GAIN_BPS);
}

/** The route-list label of a chain: the venue behind each hop. */
export function hopRouteLabel(routes: readonly Pick<SearchedRoute, "label">[]): string {
  return `${routes.length}段（${routes.map(r => r.label).join(" → ")}）`;
}

/**
 * One plain line before signing a chain of hops that are separate transactions: how many steps and transactions, that each has its own
 * minimum, and that a stop half-way leaves the user holding the middle token. `symbolOf` names a token (the address when unknown).
 */
export function xhopNote(routes: readonly Pick<SearchedRoute, "tokenOut">[], transactions: number, symbolOf: (token: string) => string = t => t): string {
  const hops = routes.length;
  const middles = routes.slice(0, -1).map(r => symbolOf(r.tokenOut)).join("・");
  return `${hops}段に分けて交換します（取引${transactions}回・各段に最低受取があります）。途中で止まると、途中の${middles}を持ったままになります。`;
}
