import { useState } from "react";
import { Interface, formatUnits, parseUnits } from "ethers";
import type { V2MarketSpec } from "./uniswap-v2-market";
import { V2_EXECUTION_CHAIN_IDS, bestV2Route, buildV2RoutePlan, liveV2Readers, readV2PairState, revalidateV2RoutePlan, type V2RouteQuote, type V2RoutePlan } from "./v2-route";
import { rpc } from "./price-history";
import { readV2Journal, recordV2Sent, refreshV2Entry, updateV2Journal, type V2JournalEntry } from "./v2-journal";

// Swap panel for an existing Uniswap V2-style pool from the user's own market list.
// Quotes compare every listed venue of the same pair on the same chain. Signing is
// possible only on the chains in V2_EXECUTION_CHAIN_IDS (Base Sepolia, Base, Arbitrum One);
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
  const [quotes, setQuotes] = useState<V2RouteQuote[]>();
  const [venue, setVenue] = useState("");
  const [plan, setPlan] = useState<V2RoutePlan>();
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
  const routeLabel = (q: V2RouteQuote) => venueOf(q.legs[0]) + (q.hops === 2 ? " · " + q.path.map(symbolOf).join("→") : "");
  const reset = () => { setQuotes(undefined); setPlan(undefined); setStatus(""); setError(""); };
  const step = async (work: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError("");
    try { await work(); } catch (reason) { setError(message(reason)); } finally { setBusy(false); }
  };

  const quote = () => step(async () => {
    setPlan(undefined);
    const amountIn = parseUnits(amount.trim() || "0", tokenIn.decimals);
    const readers = liveV2Readers();
    const list = await bestV2Route(venues, tokenIn.address, tokenOut.address, amountIn, async m => readV2PairState(m, readers), market.chainId);
    if (!list.length) throw new Error("V2_NO_LIQUIDITY");
    setQuotes(list); setVenue(list.find(q => q.best)?.id ?? list[0].id);
  });

  const prepare = () => step(async () => {
    const chosen = quotes?.find(q => q.id === venue);
    const legs = chosen?.legs.map(id => venues.find(m => m.id === id)!);
    if (!chosen || !legs || legs.some(l => !l) || !props.wallet) throw new Error("V2_WALLET_REQUIRED");
    const [account] = await props.wallet.request({ method: "eth_requestAccounts" }) as string[];
    const slippageBps = Math.round(Number(slippage) * 100);
    const next = await buildV2RoutePlan({ legs, tokenIn: tokenIn.address, amountIn: parseUnits(amount.trim(), tokenIn.decimals), slippageBps, recipient: account, nowSeconds: Math.floor(Date.now() / 1000), readers: liveV2Readers() });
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
    await revalidateV2RoutePlan(plan, readers);
    const rpcs = plan.route.legs[0].rpcs;
    const head = await readers.head(rpcs);
    const allowance = BigInt(await readers.call(rpcs, plan.approval.token, ERC20.encodeFunctionData("allowance", [from, plan.approval.spender]), head));
    // Recorded before any wallet request, so a reload cannot lose a sent transaction.
    const entryId = plan.quoteFingerprint.slice(2, 18) + "-" + Date.now().toString(36);
    const needsApproval = allowance < plan.approval.amount;
    if (!recordV2Sent({ id: entryId, createdAt: Date.now(), chainId: plan.chainId, rpcs: [...rpcs], marketIds: plan.route.legs.map(l => l.marketId), path: [...plan.route.path],
      amountIn: plan.route.amountIn.toString(), amountOutMin: plan.amountOutMin.toString(), expectedOut: plan.expectedOut.toString(), status: needsApproval ? "approving" : "swapping" })) throw new Error("V2_JOURNAL_NOT_SAVED");
    reloadJournal();
    if (needsApproval) {
      setStatus("① 承認をウォレットで確認してください（今回の数量だけ）");
      const approveHash = await wallet.request({ method: "eth_sendTransaction", params: [{ from, to: plan.approval.token, data: ERC20.encodeFunctionData("approve", [plan.approval.spender, plan.approval.amount]), value: "0x0" }] }) as string;
      updateV2Journal(entryId, { approvalHash: approveHash }); reloadJournal();
      setStatus("① 承認の取り込み待ち " + short(approveHash));
      if (await waitForReceipt(rpcs, approveHash) !== "success") { updateV2Journal(entryId, { status: "failed" }); reloadJournal(); throw new Error("V2_APPROVAL_FAILED"); }
      updateV2Journal(entryId, { status: "approval-confirmed" }); updateV2Journal(entryId, { status: "swapping" });
      await revalidateV2RoutePlan(plan, readers);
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
        <td title={q.legs.join(" → ")}>{q.best ? "★ " : ""}{routeLabel(q)}</td>
        <td>{fmt(q.amountOut, tokenOut.decimals)}</td><td>{(q.priceImpactBps / 100).toFixed(2)}%</td></tr>)}
    </tbody></table>}
    {quotes && executable && <button type="button" disabled={busy || !venue || !props.wallet} onClick={prepare}>{props.wallet ? "この内容で準備" : "ウォレットを選んでください"}</button>}
    {plan && <div className="v01-review"><dl>
      <dt>支払</dt><dd>{fmt(plan.route.amountIn, tokenIn.decimals)} {tokenIn.symbol}</dd>
      <dt>予想受取</dt><dd>{fmt(plan.expectedOut, tokenOut.decimals)} {tokenOut.symbol}</dd>
      <dt>最低受取</dt><dd>{fmt(plan.amountOutMin, tokenOut.decimals)} {tokenOut.symbol}</dd>
      <dt>承認</dt><dd>今回の {fmt(plan.approval.amount, tokenIn.decimals)} {tokenIn.symbol} のみ</dd>
      <dt>交換先</dt><dd>{plan.swap.to}</dd>
      <dt>経路</dt><dd>{plan.route.path.map(symbolOf).join(" → ")}</dd>
      <dt>手数料</dt><dd>{plan.route.legs.map(l => l.feeBps / 100 + "%").join(" + ")} · プールの流動性提供者へ。RealDEX の取り分はありません</dd>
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
