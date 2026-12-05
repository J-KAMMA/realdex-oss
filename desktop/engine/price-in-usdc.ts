// Client-side only: never import from server code. Prices a token in USDC for the Hub wallet's all-networks total.
// Everything is read on the device through the same machinery as the swap: planCrosschain (same chain, token -> USDC) with
// liveV2Readers (every read must agree on at least two public RPC hosts) and the Kyber route hint, which narrows the search
// and is never an answer. No account address is sent anywhere: the plan is built for the dead address. Nothing is signed.
import { ACROSS_CHAINS } from "./across";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import { CROSSCHAIN_WRAPPED_NATIVE, NATIVE_TOKEN, planCrosschain, practicalCandidates, type CrosschainPlan, type PlanCrosschainInput } from "./crosschain";
import { parseClammVenues } from "./clamm-route";
import { parseCurveVenues } from "./curve-route";
import { parseBlackholeVenues } from "./blackhole-route";
import { parseDodoVenues } from "./dodo-route";
import { parseLbVenues } from "./lb-route";
import { parseMarketList } from "./uniswap-v2-market";
import { chartEndpoints } from "./pair-chart";
import { parsePsmVenues } from "./psm-route";
import { kyberRouteHints } from "./route-hints";
import { parseSolidlyVenues } from "./solidly-route";
import { readPastedToken } from "./token-info";
import { parseV3Venues } from "./v3-route";
import { parseV4Venues } from "./v4-route";
import { parseWoofiVenues } from "./woofi-route";
import { liveV2Readers, type V2Readers } from "./v2-route";
import clammExample from "./clamm-venues.example.json";
import curveExample from "./curve-venues.example.json";
import blackholeExample from "./blackhole-venues.example.json";
import dodoExample from "./dodo-venues.example.json";
import lbExample from "./lb-venues.example.json";
import marketExample from "./market-list.example.json";
import psmExample from "./psm-venues.example.json";
import solidlyExample from "./solidly-venues.example.json";
import v3Example from "./v3-venues.example.json";
import v4Example from "./v4-venues.example.json";
import woofiExample from "./woofi-venues.example.json";

/** The answer is given up after about this long (null). */
export const PRICE_TIMEOUT_MS = 8_000;
/** A quoted price is reused for this long, per chain and token. */
export const PRICE_CACHE_MS = 60_000;
/**
 * Reference size of the quote, in USDC base units (6 decimals): about $300, inside the $100-$1000 the brief asks for. The price
 * is read once on a size like this and scaled linearly to the asked amount, so a tiny balance and a huge one both get the
 * marginal price of a modest trade, not one distorted by the price impact of the whole balance (or by a pool's minimum size).
 */
export const PRICE_REFERENCE_USDC = 300_000_000n;
const ACCEPT_MIN = 10_000_000n, ACCEPT_MAX = 1_000_000_000n;
const DEAD = "0x000000000000000000000000000000000000dead";
const ZERO = "0x0000000000000000000000000000000000000000";

type Rate = { refAmount: bigint; refOut: bigint };
export type PriceDeps = {
  plan?: (input: PlanCrosschainInput) => Promise<CrosschainPlan>;
  readers?: V2Readers;
  now?: () => number;
  timeoutMs?: number;
};

let venueLists: Pick<PlanCrosschainInput, "v2Markets" | "v3Venues" | "solidlyVenues" | "woofiVenues" | "dodoVenues" | "psmVenues" | "v4Venues" | "lbVenues" | "blackholeVenues" | "clammVenues" | "curveVenues"> | null = null;
const venues = () => (venueLists ??= {
  v2Markets: parseMarketList(marketExample as never), v3Venues: parseV3Venues(v3Example as never), solidlyVenues: parseSolidlyVenues(solidlyExample as never),
  woofiVenues: parseWoofiVenues(woofiExample as never), dodoVenues: parseDodoVenues(dodoExample as never), psmVenues: parsePsmVenues(psmExample as never),
  v4Venues: parseV4Venues(v4Example as never), lbVenues: parseLbVenues(lbExample as never), blackholeVenues: parseBlackholeVenues(blackholeExample as never),
  clammVenues: parseClammVenues(clammExample as never), curveVenues: parseCurveVenues(curveExample as never),
});

const cache = new Map<string, { at: number; rate: Rate | null }>();
const inflight = new Map<string, Promise<Rate | null>>();
/** Forgets every remembered price (for tests and for a manual refresh). */
export function clearPriceInUsdcCache(): void { cache.clear(); inflight.clear(); }

export const usdcAddress = (chainId: number): string | null => {
  const a = CCTP_V2_CHAINS[chainId]?.usdc ?? ACROSS_CHAINS[chainId]?.tokens.USDC;
  return a ? a.toLowerCase() : null;
};
const rpcsOf = (chainId: number): string[] => [...(CCTP_V2_CHAINS[chainId]?.rpcs ?? ACROSS_CHAINS[chainId]?.rpcs ?? chartEndpoints(chainId) ?? [])];

function parseAmount(amount: unknown): bigint | null {
  try {
    if (typeof amount === "bigint") return amount >= 0n ? amount : null;
    if (typeof amount === "string" && /^[0-9]{1,78}$/.test(amount.trim())) return BigInt(amount.trim());
  } catch { /* fall through */ }
  return null;
}

async function quoteOnce(chainId: number, token: string, usdc: string, amountIn: bigint, hardMs: number, deps: PriceDeps, readers: V2Readers): Promise<bigint | null> {
  const plan = deps.plan ?? planCrosschain;
  const result = await plan({
    from: { chainId, token, amount: amountIn }, to: { chainId, token: usdc }, recipient: DEAD, account: DEAD, ...venues(),
    readers, slippageBps: 50, nowSeconds: Math.floor((deps.now?.() ?? Date.now()) / 1000), atomicBatch: false,
    routeHints: kyberRouteHints(),
    searchBudget: { softMs: Math.max(500, Math.floor(hardMs / 2)), hardMs },
  });
  const best = practicalCandidates(result).candidates[0];
  return best && best.expectedOut > 0n ? best.expectedOut : null;
}

async function readRate(chainId: number, token: string, usdc: string, deps: PriceDeps, deadlineAt: number): Promise<Rate | null> {
  const readers = deps.readers ?? liveV2Readers();
  const left = () => deadlineAt - (deps.now?.() ?? Date.now());
  const rpcs = rpcsOf(chainId);
  if (rpcs.length < 2) return null;
  const decimals = (await readPastedToken(chainId, rpcs, token, readers)).decimals;
  const probe = 10n ** BigInt(decimals);
  if (left() < 800) return null;
  const probeOut = await quoteOnce(chainId, token, usdc, probe, Math.min(3_500, left() - 500), deps, readers);
  if (probeOut === null) return null;
  if (probeOut >= ACCEPT_MIN && probeOut <= ACCEPT_MAX) return { refAmount: probe, refOut: probeOut };
  // One token is worth far more or less than the reference: size the reference from the probe and quote again.
  const refAmount = probe * PRICE_REFERENCE_USDC / probeOut;
  if (refAmount > 0n && left() >= 1_500) {
    try {
      const refOut = await quoteOnce(chainId, token, usdc, refAmount, Math.min(3_500, left() - 500), deps, readers);
      if (refOut !== null) return { refAmount, refOut };
    } catch { /* the probe is still a priced answer */ }
  }
  return { refAmount: probe, refOut: probeOut };
}

/**
 * The value of `amount` of `token` on `chainId` in USDC (bigint, 6 decimals), or null.
 *  - `token` is an address. The native coin is given as the chain's wrapped-native address, as the zero address, or as the 0xeee..e placeholder.
 *  - `amount` is in the token's BASE units (wei-like): a bigint or a decimal string of digits. Not a human-readable "1.5".
 * USDC itself is returned 1:1 with no reads. Never throws: no pool or route, hosts that disagree, an unreadable token, a bad
 * argument or a timeout (about 8 s) all give null. A price is remembered for 60 s per chain and token (the rate is read at one
 * reference size and scaled, so every amount shares that one entry) and calls made at the same time share one read.
 */
export async function priceInUsdc(chainId: number, token: string, amount: bigint | string, deps: PriceDeps = {}): Promise<bigint | null> {
  try {
    const amt = parseAmount(amount);
    if (amt === null || !Number.isSafeInteger(chainId) || typeof token !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(token)) return null;
    const usdc = usdcAddress(chainId);
    if (!usdc) return null;
    let addr = token.toLowerCase();
    if (addr === usdc) return amt;
    if (addr === ZERO || addr === NATIVE_TOKEN) { const w = CROSSCHAIN_WRAPPED_NATIVE[chainId]; if (!w) return null; addr = w.toLowerCase(); if (addr === usdc) return amt; }
    if (amt === 0n) return 0n;
    const key = `${chainId}:${addr}`, now = deps.now ?? Date.now;
    let rate: Rate | null;
    const hit = cache.get(key);
    if (hit && now() - hit.at < PRICE_CACHE_MS) rate = hit.rate;
    else {
      let pending = inflight.get(key);
      if (!pending) {
        const timeoutMs = deps.timeoutMs ?? PRICE_TIMEOUT_MS;
        const started = now();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const work = readRate(chainId, addr, usdc, deps, started + timeoutMs).catch(() => null);
        const timeout = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), timeoutMs); });
        pending = Promise.race([work, timeout]).then(r => { clearTimeout(timer); cache.set(key, { at: now(), rate: r }); return r; }, () => { clearTimeout(timer); return null; }).finally(() => { inflight.delete(key); });
        inflight.set(key, pending);
      }
      rate = await pending;
    }
    return rate ? amt * rate.refOut / rate.refAmount : null;
  } catch { return null; }
}
