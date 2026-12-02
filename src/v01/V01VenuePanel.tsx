import { useState } from "react";
import { Interface, formatUnits, parseUnits } from "ethers";
import type { V2MarketSpec } from "./uniswap-v2-market";
import { V2_EXECUTION_CHAIN_IDS, buildV2RoutePlan, liveV2Readers, revalidateV2RoutePlan, type V2RoutePlan } from "./v2-route";
import { bestRoute, buildV3SplitSwapPlan, buildV3SwapPlan, parseV3Venues, revalidateV3SplitSwapPlan, revalidateV3SwapPlan, type SearchedRoute, type V3SplitSwapPlan, type V3SwapPlan } from "./v3-route";
import v3VenuesExample from "./v3-venues.example.json";
import { buildSolidlySwapPlan, parseSolidlyVenues, revalidateSolidlySwapPlan, type SolidlySwapPlan } from "./solidly-route";
import solidlyVenuesExample from "./solidly-venues.example.json";
import { buildWoofiSwapPlan, parseWoofiVenues, revalidateWoofiSwapPlan, type WoofiSwapPlan } from "./woofi-route";
import woofiVenuesExample from "./woofi-venues.example.json";

const V3_VENUES = parseV3Venues(v3VenuesExample);
const SOLIDLY_VENUES = parseSolidlyVenues(solidlyVenuesExample);
const WOOFI_VENUES = parseWoofiVenues(woofiVenuesExample);
type Plan = (V2RoutePlan & { kind: "v2" }) | (V3SwapPlan & { kind: "v3" }) | (V3SplitSwapPlan & { kind: "v3split" }) | (SolidlySwapPlan & { kind: "solidly" }) | (WoofiSwapPlan & { kind: "woofi" });
const planPaths = (p: Plan): string[][] => p.kind === "v3split" ? p.route.legs.map(l => l.path) : [p.route.path];
const planRpcs = (p: Plan) => p.kind === "v2" ? p.route.legs[0].rpcs : p.route.rpcs;
const planFees = (p: Plan) => p.kind === "v2" ? p.route.legs.map(l => l.feeBps / 100 + "%") : p.kind === "v3" ? p.route.fees.map(f => f / 10000 + "%") : p.kind === "v3split" ? p.route.legs.map(l => l.fees.map(f => f / 10000 + "%").join("/")) : p.kind === "woofi" ? ["WOOFi"] : ["Solidly"];
const revalidate = (p: Plan, readers: ReturnType<typeof liveV2Readers>) => p.kind === "v2" ? revalidateV2RoutePlan(p, readers) : p.kind === "v3" ? revalidateV3SwapPlan(p, readers, Math.floor(Date.now() / 1000)) : p.kind === "v3split" ? revalidateV3SplitSwapPlan(p, readers, Math.floor(Date.now() / 1000)) : p.kind === "woofi" ? revalidateWoofiSwapPlan(p, readers, Math.floor(Date.now() / 1000)) : revalidateSolidlySwapPlan(p, readers, Math.floor(Date.now() / 1000));
import { rpc } from "./price-history";
import { readV2Journal, recordV2Sent, refreshV2Entry, updateV2Journal, type V2JournalEntry } from "./v2-journal";

// Swap panel for an existing Uniswap V2-style pool from the user's own market list.
// Quotes compare every listed venue of the same pair on the same chain. Signing is
// possible only on the chains in V2_EXECUTION_CHAIN_IDS;
// until the owner's legal review. Every step re-proves the venue on two RPC hosts.

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
const ERC20 = new Interface(["function approve(address spender, uint256 amount) returns (bool)", "function allowance(address owner, address spender) view returns (uint256)"]);
const short = (value: string) => value.slice(0, 6) + "…" + value.slice(-4);

async function waitForReceipt(rpcs: readonly string[], hash: string, timeoutMs = 180_000): Promise<"success" | "failed"> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const receipts = await Promise.all(rpcs.map(endpoint => rpc(endpoint, "eth_getTransactionReceipt", [hash]).catch(() => null))) as ({ status?: string; blockHash?: string } | null)[];
    if (receipts.every(r => r && r.blockHash) && receipts.every(r => r!.blockHash === receipts[0]!.blockHash && r!.status === receipts[0]!.status)) return receipts[0]!.status === "0x1" ? "success" : "failed";
    await new Promise(resolve => setTimeout(resolve, 3_000));
  }
  throw new Error("V2_RECEIPT_TIMEOUT");
}

export function V01VenuePanel(props: { market: V2MarketSpec; markets: readonly V2MarketSpec[]; wallet?: Eip1193 }) {
  const { market } = props;
  const [sellBase, setSellBase] = useState(true);
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState("0.50");
  const [quotes, setQuotes] = useState<SearchedRoute[]>();
  const [venue, setVenue] = useState("");
  const [plan, setPlan] = useState<Plan>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [journal, setJournal] = useState<V2JournalEntry[]>(() => readV2Journal());
  const reloadJournal = () => setJournal(readV2Journal());
  const tokenIn = sellBase ? market.base : market.quote, tokenOut = sellBase ? market.quote : market.base;
  const executable = V2_EXECUTION_CHAIN_IDS.includes(market.chainId);
  // Every listed pool on this chain may serve as a leg: direct venues and two-hop routes.
  const venues = props.markets.filter(m => m.chainId === market.chainId);
  const symbolOf = (address: string) => { const a = address.toLowerCase(); for (const m of props.markets) { if (m.base.address === a) return m.base.symbol; if (m.quote.address === a) return m.quote.symbol; } return address.slice(0, 6); };
  const venueOf = (id: string) => (venues.find(m => m.id === id)?.label.split(" · ")[1] ?? id).replace(" V2", "");
  const routeLabel = (q: SearchedRoute) => q.kind === "v3split" ? (V3_VENUES.find(v => v.id === q.planner.venueId)?.label.split(" · ")[0] ?? "V3") + " 分割 " + q.planner.legs.map(l => Math.round(Number(l.amountIn * 100n / q.amountIn)) + "% " + l.fees.map(f => f / 10000 + "%").join("/")).join(" + ") : q.kind === "v2" ? venueOf(q.planner.marketIds[0]) + " V2" + (q.hops === 2 ? " · " + q.quote.path.map(symbolOf).join("→") : "") : ((q.kind === "solidly" ? SOLIDLY_VENUES : q.kind === "woofi" ? WOOFI_VENUES : V3_VENUES).find((v: { id: string; label: string }) => v.id === q.planner.venueId)?.label.split(" · ")[0] ?? "V3") + " " + q.planner.fees.map(f => f / 10000 + "%").join("/") + (q.hops === 2 ? " · " + q.planner.path.map(symbolOf).join("→") : "");
  const reset = () => { setQuotes(undefined); setPlan(undefined); setStatus(""); setError(""); };
  const step = async (work: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError("");
    try { await work(); } catch (reason) { setError(message(reason)); } finally { setBusy(false); }
  };

  const quote = () => step(async () => {
    setPlan(undefined);
    const amountIn = parseUnits(amount.trim() || "0", tokenIn.decimals);
    const readers = liveV2Readers();
    const list = await bestRoute(venues, V3_VENUES, tokenIn.address, tokenOut.address, amountIn, readers, market.chainId, [], SOLIDLY_VENUES, false, WOOFI_VENUES);
    if (!list.length) throw new Error("V2_NO_LIQUIDITY");
    setQuotes(list); setVenue(list.find(q => q.best)?.id ?? list[0].id);
  });

  const prepare = () => step(async () => {
    const chosen = quotes?.find(q => q.id === venue);
    if (!chosen || !props.wallet) throw new Error("V2_WALLET_REQUIRED");
    const [account] = await props.wallet.request({ method: "eth_requestAccounts" }) as string[];
    const slippageBps = Math.round(Number(slippage) * 100);
    const common = { amountIn: parseUnits(amount.trim(), tokenIn.decimals), slippageBps, recipient: account, nowSeconds: Math.floor(Date.now() / 1000), readers: liveV2Readers() };
    let next: Plan;
    if (chosen.planner.kind === "v2") {
      const legs = chosen.planner.marketIds.map(id => venues.find(m => m.id === id));
      if (legs.some(l => !l)) throw new Error("V2_ROUTE_INVALID");
      next = { ...(await buildV2RoutePlan({ ...common, legs: legs as V2MarketSpec[], tokenIn: tokenIn.address })), kind: "v2" };
    } else if (chosen.planner.kind === "woofi") {
      const planner = chosen.planner;
      const venue = WOOFI_VENUES.find(v => v.id === planner.venueId);
      if (!venue) throw new Error("WOOFI_ROUTE_INVALID");
      next = { ...(await buildWoofiSwapPlan({ ...common, venue, tokenIn: tokenIn.address, tokenOut: tokenOut.address })), kind: "woofi" };
    } else if (chosen.planner.kind === "solidly") {
      const planner = chosen.planner;
      const venue = SOLIDLY_VENUES.find(v => v.id === planner.venueId);
      if (!venue) throw new Error("SOLIDLY_ROUTE_INVALID");
      next = { ...(await buildSolidlySwapPlan({ ...common, venue, routes: planner.routes })), kind: "solidly" };
    } else if (chosen.planner.kind === "v3split") {
      const planner = chosen.planner;
      const v3 = V3_VENUES.find(v => v.id === planner.venueId);
      if (!v3) throw new Error("V3_ROUTE_INVALID");
      const { amountIn: _total, ...rest } = common;
      next = { ...(await buildV3SplitSwapPlan({ ...rest, venue: v3, legs: planner.legs })), kind: "v3split" };
    } else {
      const v3 = V3_VENUES.find(v => v.id === (chosen.planner as { venueId: string }).venueId);
      if (!v3) throw new Error("V3_ROUTE_INVALID");
      next = { ...(await buildV3SwapPlan({ ...common, venue: v3, path: chosen.planner.path, fees: chosen.planner.fees })), kind: "v3" };
    }
    setPlan(next); setStatus("");
  });

  const execute = () => step(async () => {
    if (!plan || !props.wallet) throw new Error("V2_PLAN_REQUIRED");
    if (plan.deadline * 1000 <= Date.now() + 30_000) throw new Error("V2_PLAN_EXPIRED");
    const wallet = props.wallet;
    const chainId = Number(BigInt(await wallet.request({ method: "eth_chainId" }) as string));
    if (chainId !== plan.chainId) throw new Error("WALLET_NETWORK_CHANGED");
    const [from] = await wallet.request({ method: "eth_requestAccounts" }) as string[];
    if (from.toLowerCase() !== plan.route.recipient) throw new Error("V2_ACCOUNT_CHANGED");
    const readers = liveV2Readers();
    await revalidate(plan, readers);
    const rpcs = planRpcs(plan);
    const head = await readers.head(rpcs);
    const allowance = BigInt(await readers.call(rpcs, plan.approval.token, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]), head));
    // Recorded before any wallet request, so a reload cannot lose a sent transaction.
    const entryId = plan.quoteFingerprint.slice(2, 18) + "-" + Date.now().toString(36);
    const needsApproval = allowance < plan.approval.amount;
    if (!recordV2Sent({ id: entryId, createdAt: Date.now(), chainId: plan.chainId, rpcs: [...rpcs], marketIds: plan.kind === "v2" ? plan.route.legs.map(l => l.marketId) : [plan.route.venueId], path: plan.kind === "v3split" ? [plan.route.tokenIn, plan.route.tokenOut] : [...plan.route.path],
      amountIn: plan.route.amountIn.toString(), amountOutMin: plan.amountOutMin.toString(), expectedOut: plan.expectedOut.toString(), status: needsApproval ? "approving" : "swapping" })) throw new Error("V2_JOURNAL_NOT_SAVED");
    reloadJournal();
    if (needsApproval) {
      setStatus("① 承認をウォレットで確認してください（今回の数量だけ）");
      const approveHash = await wallet.request({ method: "eth_sendTransaction", params: [{ from, to: plan.approval.token, data: ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]), value: "0x0" }] }) as string;
      updateV2Journal(entryId, { approvalHash: approveHash }); reloadJournal();
      setStatus("① 承認の取り込み待ち " + short(approveHash));
      if (await waitForReceipt(rpcs, approveHash) !== "success") { updateV2Journal(entryId, { status: "failed" }); reloadJournal(); throw new Error("V2_APPROVAL_FAILED"); }
      updateV2Journal(entryId, { status: "approval-confirmed" }); updateV2Journal(entryId, { status: "swapping" });
      await revalidate(plan, readers);
    }
    setStatus("② 交換をウォレットで確認してください");
    const swapHash = await wallet.request({ method: "eth_sendTransaction", params: [{ from, to: plan.swap.to, data: plan.swap.data, value: "0x0" }] }) as string;
    updateV2Journal(entryId, { swapHash }); reloadJournal();
    setStatus("② 交換の取り込み待ち " + short(swapHash));
    const result = await waitForReceipt(rpcs, swapHash);
    updateV2Journal(entryId, { status: result === "success" ? "confirmed" : "failed" }); reloadJournal();
    setPlan(undefined); setQuotes(undefined);
    setStatus(result === "success" ? "✓ 交換が取り込まれました " + swapHash : "✕ 交換は失敗しました（revert） " + swapHash);
  });

  const fmt = (value: bigint, decimals: number) => Number(formatUnits(value, decimals)).toLocaleString("ja-JP", { maximumFractionDigits: 6 });
  return <section className="v01-card v01-swap v01-venue" aria-labelledby="venue-title">
    <h2 id="venue-title"><span className="v01-num" aria-hidden="true">⇄</span>{market.base.symbol}/{market.quote.symbol}</h2>
    {!executable && <p className="v01-lock" role="status">🔒 このチェーンの交換は有効にしていません · 見積りと比較のみ</p>}
    <div className="v01-row v01-row-wide">
      <label>売る<select value={sellBase ? "base" : "quote"} disabled={busy} onChange={e => { setSellBase(e.target.value === "base"); reset(); }}>
        <option value="base">{market.base.symbol} → {market.quote.symbol}</option><option value="quote">{market.quote.symbol} → {market.base.symbol}</option></select></label>
      <button type="button" className="v01-flip" aria-label="交換方向を入れ替える" disabled={busy} onClick={() => { setSellBase(!sellBase); reset(); }}>⇅</button>
      <label className="v01-amount">数量（{tokenIn.symbol}）<input inputMode="decimal" value={amount} disabled={busy} placeholder="0.0" onChange={e => { setAmount(e.target.value); reset(); }} /></label>
    </div>
    <label className="v01-inline">スリッページ（%・0〜5）<input inputMode="decimal" value={slippage} disabled={busy} onChange={e => { setSlippage(e.target.value); setPlan(undefined); }} /></label>
    <button type="button" disabled={busy || !amount.trim()} onClick={quote}>各プールの見積り</button>
    {quotes && <table className="v01-venues"><thead><tr><th></th><th>プール</th><th>受取</th><th>影響</th></tr></thead><tbody>
      {quotes.map(q => <tr key={q.id} className={q.best ? "v01-best" : ""}>
        <td><input type="radio" name="venue" aria-label={routeLabel(q)} checked={venue === q.id} disabled={busy} onChange={() => { setVenue(q.id); setPlan(undefined); }} /></td>
        <td title={q.label}>{q.best ? "★ " : ""}{routeLabel(q)}</td>
        <td>{fmt(q.amountOut, tokenOut.decimals)}</td><td>{q.priceImpactBps == null ? "—" : (q.priceImpactBps / 100).toFixed(2) + "%"}</td></tr>)}
    </tbody></table>}
    {quotes && executable && <button type="button" disabled={busy || !venue || !props.wallet} onClick={prepare}>{props.wallet ? "この内容で準備" : "ウォレットを選んでください"}</button>}
    {plan && <div className="v01-review"><dl>
      <dt>支払</dt><dd>{fmt(plan.route.amountIn, tokenIn.decimals)} {tokenIn.symbol}</dd>
      <dt>予想受取</dt><dd>{fmt(plan.expectedOut, tokenOut.decimals)} {tokenOut.symbol}</dd>
      <dt>最低受取</dt><dd>{fmt(plan.amountOutMin, tokenOut.decimals)} {tokenOut.symbol}</dd>
      <dt>承認</dt><dd>今回の {fmt(plan.approval.amount, tokenIn.decimals)} {tokenIn.symbol} のみ</dd>
      <dt>交換先</dt><dd>{plan.swap.to}</dd>
      <dt>経路</dt><dd>{planPaths(plan).map(path => path.map(symbolOf).join(" → ")).join(" + ")}</dd>
      <dt>手数料</dt><dd>{planFees(plan).join(" + ")} · プールの流動性提供者へ。RealDEX の取り分はありません</dd>
      <dt>期限</dt><dd>{new Date(plan.deadline * 1000).toLocaleTimeString()}</dd>
    </dl>
      {plan.chainId !== 84532 && <p className="v01-lock">⚠ 本番チェーンの実際の資産です。未監査のソフトです。失っても困らない額で使ってください。</p>}
      <p className="v01-caution">承認と交換は別の取引です。送信前に2つのRPCで取引先と価格をもう一度確かめます。送信後は取り消せるとは限りません。</p>
      <button type="button" className="v01-primary" disabled={busy} onClick={execute}>署名して交換（ウォレットで確認）</button>
    </div>}
    {(status || busy) && <p className="v01-state" aria-live="polite">{busy && !status ? "…" : status}</p>}
    {error && <p className="v01-warning" role="alert">{error}</p>}
    {journal.some(e => e.chainId === market.chainId) && <details className="v01-journal" open={journal.some(e => e.chainId === market.chainId && !(e.status === "confirmed" || e.status === "failed"))}>
      <summary>送信記録</summary>
      <ul>{journal.filter(e => e.chainId === market.chainId).slice(0, 8).map(e => <li key={e.id}>
        <span>{new Date(e.createdAt).toLocaleString()}</span> <span>{e.path.map(symbolOf).join("→")}</span>{" "}
        <b className={e.status === "confirmed" ? "v01-up" : e.status === "failed" ? "v01-down" : ""}>{JOURNAL_LABEL[e.status]}</b>
        {e.swapHash && <code title={e.swapHash}> {short(e.swapHash)}</code>}
        {!(e.status === "confirmed" || e.status === "failed") && <button type="button" disabled={busy} aria-label="取り込みを照会" onClick={() => step(async () => { await refreshV2Entry(e, (endpoint, method, params) => rpc(endpoint, method, params)); reloadJournal(); })}>↻</button>}
      </li>)}</ul>
    </details>}
  </section>;
}

const JOURNAL_LABEL: Record<V2JournalEntry["status"], string> = { approving: "承認中", "approval-confirmed": "承認済み", swapping: "交換中", confirmed: "✓ 完了", failed: "✕ 失敗", unknown: "不明" };

function message(reason: unknown): string {
  const code = reason instanceof Error ? reason.message : "";
  if (code === "V2_EXECUTION_MAINNET_LOCKED") return "このチェーンの交換は有効にしていません。";
  if (code === "WALLET_NETWORK_CHANGED") return "ウォレットをこのプールのチェーンに合わせてください。自動では切り替えません。";
  if (code === "V2_QUOTE_BELOW_MINIMUM") return "価格が動き、最低受取を下回りました。送信していません。見積りからやり直してください。";
  if (code === "V2_NO_LIQUIDITY") return "この組み合わせで流動性のあるプールが一覧にありません。";
  if (code === "V2_RECEIPT_TIMEOUT") return "取り込みを確認できませんでした。再送せず、ウォレットの履歴を確認してください。";
  if (/^(V2_|V01_PRICE_)/.test(code)) return `確認条件を満たさないため止めました（${code}）。`;
  if (code.includes("rejected") || code.includes("denied") || (reason as { code?: number })?.code === 4001) return "ウォレットで拒否されました。";
  return "処理を完了できませんでした。送信済みの可能性があるときは再送せず、ウォレットの履歴を確認してください。";
}
