import { parseMarketList } from "./uniswap-v2-market";
import marketExample from "./market-list.example.json";
import { bestRoute } from "./v3-route";
import { USDC, WETH, X, deepBest, sim, standard, twoHop, venue, v2market } from "./v3-split-sim";

// Routes on simulated venues that must not change when split routing is added: every case here has
// either a linear pool (no price impact) or a trade far below the split trigger.
const markets = parseMarketList(marketExample).filter(m => m.id === v2market.id);
const E18 = 10n ** 18n;

export const GOLDEN_CASES: { name: string; run: () => Promise<unknown> }[] = [
  ...[1n, 10n ** 6n, E18, 100_000n * E18].map(amount => ({ name: `standard ${amount}`, run: () => bestRoute(markets, [venue], WETH, USDC, amount, sim(standard()).readers, venue.chainId) })),
  ...[E18, 50n * E18].map(amount => ({ name: `twoHop ${amount}`, run: () => bestRoute(markets, [venue], WETH, USDC, amount, sim(twoHop()).readers, venue.chainId, [X]) })),
  ...[10n ** 15n, 10n ** 17n].map(amount => ({ name: `deep ${amount}`, run: () => bestRoute(markets, [venue], WETH, USDC, amount, sim(deepBest()).readers, venue.chainId) })),
  { name: "usdc to weth deep", run: () => bestRoute([], [venue], USDC, WETH, 5_000_000n, sim(deepBest()).readers, venue.chainId) },
];

export const jsonOf = (value: unknown) => JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() + "n" : v), 1);
