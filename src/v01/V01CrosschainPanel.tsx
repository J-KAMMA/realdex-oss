import { useMemo, useState } from "react";
import { formatUnits, parseUnits } from "ethers";
import { ACROSS_CHAINS } from "./across";
import { CCTP_V2_CHAINS, readCctpFees } from "./cctp-v2";
import { V2_EXECUTION_CHAIN_IDS, liveV2Readers } from "./v2-route";
import { parseMarketList, type V2MarketSpec } from "./uniswap-v2-market";
import { parseV3Venues, type UnifiedXSplitRoute } from "./v3-route";
import { xsplitApprovalKeys, xsplitPermitCount } from "./xsplit";
import { liveGasPriceReader, parseCrosschainState, planCrosschain, practicalCandidates, type CrosschainCandidate, type CrosschainPlan, type CrosschainState } from "./crosschain";
import { liveReceiptReader, runCrosschain, type CrosschainWallet } from "./crosschain-runner";
import marketListExample from "./market-list.example.json";
import v3VenuesExample from "./v3-venues.example.json";
import solidlyVenuesExample from "./solidly-venues.example.json";
import { parseSolidlyVenues } from "./solidly-route";
import woofiVenuesExample from "./woofi-venues.example.json";
import { parseWoofiVenues } from "./woofi-route";
import dodoVenuesExample from "./dodo-venues.example.json";
import { parseDodoVenues } from "./dodo-route";
import psmVenuesExample from "./psm-venues.example.json";
import v4VenuesExample from "./v4-venues.example.json";
import { parseV4Venues } from "./v4-route";
import { parsePsmVenues } from "./psm-route";

// The best way to get token B on chain Y from token A on chain X: optional swap to USDC,
// Circle CCTP (standard or fast), optional swap from USDC, ranked by what the recipient
// keeps after pool fees, Circle's fee and gas. Every read is agreed on two public hosts,
// every step is signed by the user's own wallet, and the run resumes after a reload.

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
type Token = { symbol: string; address: string; decimals: number };
const NAMES: Record<number, string> = { 1: "Ethereum", 10: "Optimism", 130: "Unichain", 137: "Polygon", 143: "Monad", 146: "Sonic", 480: "World Chain", 57073: "Ink", 999: "HyperEVM", 1329: "Sei", 8453: "Base", 42161: "Arbitrum", 43114: "Avalanche", 59144: "Linea", 84532: "Base Sepolia", 421614: "Arbitrum Sepolia" };
const STATE_KEY = "realdex.crosschain.v1";
const MARKETS: V2MarketSpec[] = parseMarketList(marketListExample);
const V3 = parseV3Venues(v3VenuesExample);
const SOLIDLY = parseSolidlyVenues(solidlyVenuesExample);
const WOOFI = parseWoofiVenues(woofiVenuesExample);
const DODO = parseDodoVenues(dodoVenuesExample);
const PSM = parsePsmVenues(psmVenuesExample);
const V4 = parseV4Venues(v4VenuesExample);
const STEP_NAMES: Record<string, string> = { swap: "交換", "psm-swap": "交換（PSM）", "source-swap": "交換（→USDC）", burn: "送り出し", attestation: "Circle の証明", mint: "受け取り", "destination-swap": "交換（USDC→）", "across-deposit": "送り出し（Across）", "across-fill": "Across（中継者）の受け渡し" };
const networkOf = (chainId: number) => CCTP_V2_CHAINS[chainId]?.network ?? (ACROSS_CHAINS[chainId] ? "mainnet" : undefined);

function tokensOn(chainId: number): Token[] {
  const map = new Map<string, Token>();
  const usdc = CCTP_V2_CHAINS[chainId]?.usdc ?? ACROSS_CHAINS[chainId]?.tokens.USDC;
  if (usdc) map.set(usdc.toLowerCase(), { symbol: "USDC", address: usdc.toLowerCase(), decimals: 6 });
  const weth = ACROSS_CHAINS[chainId]?.tokens.WETH;
  if (weth && !map.has(weth.toLowerCase())) map.set(weth.toLowerCase(), { symbol: "WETH", address: weth.toLowerCase(), decimals: 18 });
  for (const m of MARKETS) if (m.chainId === chainId) for (const t of [m.base, m.quote]) if (!map.has(t.address)) map.set(t.address, t);
  return [...map.values()];
}
function readSaved(): CrosschainState | null { try { const v = localStorage.getItem(STATE_KEY); return v ? parseCrosschainState(v) : null; } catch { return null; } }
function save(state: CrosschainState | null) { try { if (state) localStorage.setItem(STATE_KEY, JSON.stringify(state)); else localStorage.removeItem(STATE_KEY); } catch { /* the chain is the record */ } }

export function V01CrosschainPanel(props: { wallet?: Eip1193 }) {
  const chains = useMemo(() => [...new Set([...Object.keys(CCTP_V2_CHAINS), ...Object.keys(ACROSS_CHAINS)].map(Number))].sort((x, y) => x - y).map(chainId => ({ chainId })).filter(c => V2_EXECUTION_CHAIN_IDS.includes(c.chainId) || tokensOn(c.chainId).length > 0), []);
  const [fromId, setFromId] = useState(8453);
  const [toId, setToId] = useState(42161);
  const fromTokens = tokensOn(fromId), toTokens = tokensOn(toId);
  const [tokenIn, setTokenIn] = useState(fromTokens.find(t => t.symbol === "WETH")?.address ?? fromTokens[0]?.address ?? "");
  const [tokenOut, setTokenOut] = useState(toTokens.find(t => t.symbol === "WETH")?.address ?? toTokens[0]?.address ?? "");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState("0.5");
  const [plan, setPlan] = useState<CrosschainPlan>();
  const [choice, setChoice] = useState("");
  const [state, setState] = useState<CrosschainState | null>(() => (typeof window === "undefined" ? null : readSaved()));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const tIn = fromTokens.find(t => t.address === tokenIn) ?? fromTokens[0];
  const tOut = toTokens.find(t => t.address === tokenOut) ?? toTokens[0];
  const sameNetwork = networkOf(fromId) === networkOf(toId);
  const fmt = (v: bigint, d: number) => Number(formatUnits(v, d)).toLocaleString("ja-JP", { maximumFractionDigits: 6 });
  const run = async (work: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError("");
    try { await work(); } catch (reason) { setError(explain(reason)); } finally { setBusy(false); }
  };
  const account = async () => {
    if (!props.wallet) throw new Error("CROSSCHAIN_WALLET_REQUIRED");
    const [a] = await props.wallet.request({ method: "eth_requestAccounts" }) as string[];
    return a.toLowerCase();
  };

  const search = () => run(async () => {
    if (!tIn || !tOut) throw new Error("CROSSCHAIN_INPUT_INVALID");
    const me = props.wallet ? await account() : "0x000000000000000000000000000000000000dead";
    const next = await planCrosschain({
      from: { chainId: fromId, token: tIn.address, amount: parseUnits(amount.trim(), tIn.decimals) },
      to: { chainId: toId, token: tOut.address }, recipient: me, account: me,
      v2Markets: MARKETS, v3Venues: V3, solidlyVenues: SOLIDLY, woofiVenues: WOOFI, dodoVenues: DODO, psmVenues: PSM, v4Venues: V4, readers: liveV2Readers(), readGasPrice: liveGasPriceReader(), across: {},
      slippageBps: Math.round(Number(slippage) * 100), nowSeconds: Math.floor(Date.now() / 1000),
    });
    const shown = practicalCandidates(next); setPlan(shown); setChoice(shown.candidates[0]?.id ?? "");
    if (!next.candidates.length) throw new Error(next.rejections[0]?.code ?? "CROSSCHAIN_NO_ROUTE");
  });

  const wallet = (): CrosschainWallet => {
    const w = props.wallet!;
    return {
      account,
      chainId: async () => Number(BigInt(await w.request({ method: "eth_chainId" }) as string)),
      // The wallet shows the switch to the user; nothing changes without their confirmation.
      switchChain: async (id) => { await w.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x" + id.toString(16) }] }); },
      send: async (_id, call) => await w.request({ method: "eth_sendTransaction", params: [{ from: await account(), to: call.to, data: call.data, value: "0x" + call.value.toString(16) }] }) as string,
    };
  };

  const execute = (resume?: CrosschainState) => run(async () => {
    const chosen = resume ? undefined : plan?.candidates.find(c => c.id === choice);
    const activePlan = resume ? await replan(resume) : plan;
    const candidate = chosen ?? activePlan?.candidates.find(c => c.id === resume?.candidateId);
    if (!activePlan || !candidate) throw new Error("CROSSCHAIN_PLAN_REQUIRED");
    const from = CCTP_V2_CHAINS[activePlan.request.fromChainId], to = CCTP_V2_CHAINS[activePlan.request.toChainId];
    const cctp = candidate.kind === "bridge";
    const final = await runCrosschain({
      plan: activePlan, candidate, state: resume, wallet: wallet(),
      readers: { ...liveV2Readers(), receipt: liveReceiptReader() },
      v2Markets: MARKETS, v3Venues: V3, solidlyVenues: SOLIDLY, woofiVenues: WOOFI, dodoVenues: DODO, psmVenues: PSM, v4Venues: V4, ...(cctp && from && to ? { fees: () => readCctpFees(from, to) } : {}),
      onState: (s) => { save(s); setState(s); },
      onStatus: (code, d) => setStatus(`${NAMES[d.chainId] ?? d.chainId} · ${STEP_NAMES[d.kind] ?? d.kind} · ${{ switch: "チェーンを切り替えてください", approve: "承認（今回の数量だけ）を確認してください", send: "ウォレットで確認してください", wait: "取り込み待ち", attest: "Circle の証明待ち（標準は十数分）", fill: "Across の中継者が届けるのを待っています", done: "完了" }[code]}`),
    });
    save(final); setState(final); setStatus("✓ 完了しました");
  });

  // A resumed run needs the same candidate again: re-plan the saved request and pick it by id.
  const replan = async (s: CrosschainState): Promise<CrosschainPlan> => {
    const r = s.request;
    return planCrosschain({
      from: { chainId: r.fromChainId, token: r.tokenIn, amount: BigInt(r.amountIn) }, to: { chainId: r.toChainId, token: r.tokenOut },
      recipient: r.recipient, account: r.account, v2Markets: MARKETS, v3Venues: V3, solidlyVenues: SOLIDLY, woofiVenues: WOOFI, dodoVenues: DODO, psmVenues: PSM, v4Venues: V4, readers: liveV2Readers(), readGasPrice: liveGasPriceReader(),
      slippageBps: r.slippageBps, nowSeconds: Math.floor(Date.now() / 1000), across: {},
    });
  };

  const rowTitle = (c: CrosschainCandidate) => c.kind === "swap" ? "同じチェーンで交換" : c.kind === "across" ? "Across（中継者）" : `CCTP ${c.speed === "fast" ? "高速" : "標準"}`;
  const bridgeFee = (c: CrosschainCandidate) => c.kind === "across" && c.fees.across
    ? `Across の中継者・LP手数料 約 ${Number(formatUnits(c.fees.across.totalRelayFee, c.fees.across.asset === "WETH" ? 18 : 6)).toLocaleString("ja-JP", { maximumFractionDigits: 6 })} ${c.fees.across.asset}`
    : `Circle 約 ${Number(formatUnits(c.fees.circleExpected, 6)).toFixed(4)} USDC`;
  const minutes = (s: number) => (s < 120 ? `${s}秒` : `約${Math.round(s / 60)}分`);
  const pending = state && state.steps.some(s => s.status !== "confirmed") ? state : null;

  return <section className="v01-card v01-swap v01-venue" aria-labelledby="xc-title">
    <h2 id="xc-title"><span className="v01-num" aria-hidden="true">⇉</span>最適な交換とブリッジ</h2>
    <div className="v01-row v01-row-wide">
      <label>送る元<select value={fromId} disabled={busy} onChange={e => { const id = Number(e.target.value); setFromId(id); setTokenIn(tokensOn(id)[0]?.address ?? ""); setPlan(undefined); }}>
        {chains.map(c => <option key={c.chainId} value={c.chainId}>{NAMES[c.chainId] ?? c.chainId}</option>)}</select></label>
      <label>渡すトークン<select value={tIn?.address ?? ""} disabled={busy} onChange={e => { setTokenIn(e.target.value); setPlan(undefined); }}>
        {fromTokens.map(t => <option key={t.address} value={t.address}>{t.symbol}</option>)}</select></label>
    </div>
    <div className="v01-row v01-row-wide">
      <label>送る先<select value={toId} disabled={busy} onChange={e => { const id = Number(e.target.value); setToId(id); setTokenOut(tokensOn(id)[0]?.address ?? ""); setPlan(undefined); }}>
        {chains.map(c => <option key={c.chainId} value={c.chainId}>{NAMES[c.chainId] ?? c.chainId}</option>)}</select></label>
      <label>受け取るトークン<select value={tOut?.address ?? ""} disabled={busy} onChange={e => { setTokenOut(e.target.value); setPlan(undefined); }}>
        {toTokens.map(t => <option key={t.address} value={t.address}>{t.symbol}</option>)}</select></label>
    </div>
    <label className="v01-amount">数量（{tIn?.symbol ?? ""}）<input inputMode="decimal" value={amount} disabled={busy} placeholder="0.0" onChange={e => { setAmount(e.target.value); setPlan(undefined); }} /></label>
    <label className="v01-inline">スリッページ（%・0〜5）<input inputMode="decimal" value={slippage} disabled={busy} onChange={e => { setSlippage(e.target.value); setPlan(undefined); }} /></label>
    {!sameNetwork && <p className="v01-lock">本番とテスト網の間では送れません。</p>}
    <button type="button" disabled={busy || !amount.trim() || !sameNetwork} onClick={search}>最適な経路を探す</button>
    {plan && plan.candidates.length > 0 && <table className="v01-venues"><thead><tr><th></th><th>経路</th><th>受取</th><th>時間</th></tr></thead><tbody>
      {plan.candidates.map((c, i) => <tr key={c.id} className={i === 0 ? "v01-best" : ""}>
        <td><input type="radio" name="xc-choice" aria-label={rowTitle(c)} checked={choice === c.id} disabled={busy} onChange={() => setChoice(c.id)} /></td>
        <td title={c.steps.map(s => `${NAMES[s.chainId] ?? s.chainId}:${STEP_NAMES[s.kind] ?? s.kind}`).join(" → ")}>{i === 0 ? "★ " : ""}{rowTitle(c)} · 署名{c.signatures.total}回{c.gasNotPriced ? " · ガス別" : ""}</td>
        <td>{fmt(c.expectedOut, tOut.decimals)}{c.stages.across?.deliversNative ? " ETH" : ""}</td><td>{minutes(c.estimatedSeconds)}</td></tr>)}
    </tbody></table>}
    {plan && (() => { const c = plan.candidates.find(x => x.id === choice); if (!c) return null; return <div className="v01-review"><dl>
      <dt>受取の見込み</dt><dd>{fmt(c.expectedOut, tOut.decimals)} {tOut.symbol}</dd>
      <dt>最低受取</dt><dd>{fmt(c.minOut, tOut.decimals)} {tOut.symbol}（各段のずれを重ねても）</dd>
      <dt>手順</dt><dd>{c.steps.map(s => `${NAMES[s.chainId] ?? s.chainId}で${STEP_NAMES[s.kind] ?? s.kind}`).join(" → ")}</dd>
      <dt>手数料</dt><dd>プール {[c.fees.sourcePoolFeeBps, c.fees.destinationPoolFeeBps].filter(v => v != null).map(v => `${(v as number) / 100}%`).join(" + ") || "なし"} · {bridgeFee(c)} · RealDEX の取り分はありません</dd>
    </dl>
      {c.sourceRoute?.kind === "xsplit" && <p className="v01-lock" data-testid="xsplit-note">{xsplitNote(c.sourceRoute, c.partialFillPossible === true)}</p>}
      {c.kind === "across" && c.stages.across?.deliversNative && <p className="v01-lock">この経路では受取先に WETH ではなく ETH（ネイティブ）が届きます。数量は同じです。</p>}
      {c.kind === "across" && c.stages.across && <p className="v01-lock">期限: 中継者は約{minutes(Math.max(5, c.estimatedSeconds))}で届けます。{minutes(Math.max(0, c.stages.across.fillDeadline - c.stages.across.quoteTimestamp))}以内に届かなければ、Across の返金手順で送った元のチェーンに戻ります（再送はしません）。</p>}
      <p className="v01-lock">⚠ 本番チェーンの実際の資産です。未監査のソフトです。両方のチェーンのガス代が要ります。途中で閉じても、この画面から続きを再開できます。</p>
      <button type="button" className="v01-primary" disabled={busy || !props.wallet} onClick={() => execute()}>{props.wallet ? "署名して実行（各段でウォレットが確認）" : "ウォレットを選んでください"}</button>
    </div>; })()}
    {pending && !busy && <div className="v01-caution">途中の実行があります（{NAMES[pending.request.fromChainId]} → {NAMES[pending.request.toChainId]}）。
      <button type="button" disabled={!props.wallet} onClick={() => execute(pending)}>続ける</button></div>}
    {(status || busy) && <p className="v01-state" aria-live="polite">{busy && !status ? "…" : status}</p>}
    {error && <p className="v01-warning" role="alert">{error}</p>}
  </section>;
}

/** One plain line before signing a cross-venue split: how many legs and transactions, that each leg has its own minimum, and whether it can stop half-way. */
export function xsplitNote(route: UnifiedXSplitRoute, partialFillPossible: boolean): string {
  const legs = route.planner.legs.length, txs = xsplitApprovalKeys(route).length + xsplitPermitCount(route) + legs;
  return `${legs}本に分けて交換します（取引${txs}回・各本に最低受取があります）。${partialFillPossible ? "途中で止まると、一部だけ交換済みになります。" : "一括で実行され、一部だけ交換済みにはなりません。"}`;
}

function explain(reason: unknown): string {
  const code = reason instanceof Error ? reason.message : "";
  if (code === "WALLET_NETWORK_CHANGED") return "ウォレットのチェーンを切り替えて、もう一度「続ける」を押してください。";
  if (code === "CROSSCHAIN_ACCOUNT_CHANGED") return "ウォレットのアカウントが変わりました。始めたアカウントに戻してください。";
  if (code === "CROSSCHAIN_NETWORK_MIX") return "本番とテスト網の間では送れません。";
  if (/^CROSSCHAIN_NO_|CROSSCHAIN_SWAP_CHAIN_UNSUPPORTED|CROSSCHAIN_BRIDGE_UNSUPPORTED/.test(code)) return `この組み合わせの経路がありません（${code}）。`;
  if (code === "CROSSCHAIN_ACROSS_EXPIRED") return "期限までに中継者が届けませんでした。Across の返金手順で、送った元のチェーンに戻ります。再送はしないでください。";
  if (code === "CROSSCHAIN_ACROSS_FILL_TIMEOUT") return "中継者の受け渡しをまだ確認できません。再送せず、少し待って「続ける」を押してください。";
  if (code === "ACROSS_FEE_UNAVAILABLE") return "Across の手数料を読めませんでした。少し待ってやり直してください。";
  if (code === "CROSSCHAIN_RECEIPT_TIMEOUT") return "取り込みを確認できませんでした。再送せず、少し待って「続ける」を押してください。";
  if (code.includes("rejected") || code.includes("denied") || (reason as { code?: number })?.code === 4001) return "ウォレットで拒否されました。「続ける」でやり直せます。";
  if (/^(CROSSCHAIN_|V2_|V3_|SOLIDLY_|WOOFI_|DODO_|PSM_|V4_|CCTP_|ACROSS_|V01_PRICE_)/.test(code)) return `確認条件を満たさないため止めました（${code}）。送信済みの段は記録されています。`;
  return "処理を完了できませんでした。送信済みの段は記録されています。再送せず、「続ける」で確かめてください。";
}
