// Ported from J-KAMMA/realdex-oss src/v01/V01CrosschainPanel.tsx (AGPL-3.0-only). Client-side only: never import from server code.
import { xsplitApprovalKeys, xsplitPermitCount } from "./xsplit";
import type { UnifiedXSplitRoute } from "./v3-route";

/** One plain line before signing a cross-venue split: how many legs and transactions, that each leg has its own minimum, and whether it can stop half-way. */
export function xsplitNote(route: UnifiedXSplitRoute, partialFillPossible: boolean): string {
  const legs = route.planner.legs.length, txs = xsplitApprovalKeys(route).length + xsplitPermitCount(route) + legs;
  return `${legs}本に分けて交換します（取引${txs}回・各本に最低受取があります）。${partialFillPossible ? "途中で止まると、一部だけ交換済みになります。" : "一括で実行され、一部だけ交換済みにはなりません。"}`;
}

/** The route-list label of a cross-venue split: the number of routes and the venue behind each. */
export function xsplitRouteLabel(route: UnifiedXSplitRoute): string {
  return `分割 ${route.planner.legs.length}経路（${route.planner.legs.map(l => l.route.label).join("・")}）`;
}
