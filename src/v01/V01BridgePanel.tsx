import { useState } from "react";
import { Interface, parseUnits } from "ethers";
import { CCTP_V2_CHAINS, buildCctpBurnPlan, buildCctpMintPlan, formatUsdc, liveCctpReaders, readCctpFees, verifyCctpMessage, waitForCctpAttestation, type CctpBurnPlan, type CctpSpeed, type CctpV2Chain } from "./cctp-v2";
import { rpc } from "./price-history";

// USDC bridge over Circle CCTP V2. The user signs both ends: the burn on the source
// chain and the receive on the destination. No relayer, forwarder or project server
// takes part; Circle's attestation API is the only outside service, and its message is
// checked field by field against the burn before anything is signed on the destination.

type Eip1193 = { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
const ERC20 = new Interface(["function allowance(address owner, address spender) view returns (uint256)"]);
const NAMES: Record<number, string> = { 1: "Ethereum", 10: "Optimism", 130: "Unichain", 137: "Polygon", 143: "Monad", 146: "Sonic", 480: "World Chain", 999: "HyperEVM", 1329: "Sei", 8453: "Base", 42161: "Arbitrum", 43114: "Avalanche", 59144: "Linea", 84532: "Base Sepolia", 421614: "Arbitrum Sepolia" };
const JOURNAL_KEY = "realdex.cctp-journal.v1";
const short = (v: string) => v.slice(0, 6) + "…" + v.slice(-4);

type Pending = { id: string; createdAt: number; burnHash: string; plan: Record<string, unknown>; status: "burned" | "received" | "failed"; mintHash?: string };
const toJson = (plan: CctpBurnPlan) => JSON.parse(JSON.stringify(plan, (_k, v) => typeof v === "bigint" ? { $big: v.toString() } : v));
const fromJson = (value: unknown): CctpBurnPlan => JSON.parse(JSON.stringify(value), (_k, v) => v && typeof v === "object" && typeof v.$big === "string" && /^\d+$/.test(v.$big) ? BigInt(v.$big) : v);
function readJournal(): Pending[] {
  try { const v = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? "[]"); return Array.isArray(v) ? v.filter(e => e && typeof e.burnHash === "string" && /^0x[0-9a-f]{64}$/i.test(e.burnHash) && e.plan).slice(0, 30) : []; } catch { return []; }
}
function writeJournal(list: Pending[]): boolean {
  try { localStorage.setItem(JOURNAL_KEY, JSON.stringify(list.slice(0, 30))); return true; } catch { return false; }
}

async function waitForReceipt(rpcs: readonly string[], hash: string, timeoutMs = 180_000): Promise<"success" | "failed"> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const r = await Promise.all(rpcs.map(endpoint => rpc(endpoint, "eth_getTransactionReceipt", [hash]).catch(() => null))) as ({ status?: string; blockHash?: string } | null)[];
    if (r.every(x => x && x.blockHash) && r.every(x => x!.blockHash === r[0]!.blockHash && x!.status === r[0]!.status)) return r[0]!.status === "0x1" ? "success" : "failed";
    await new Promise(res => setTimeout(res, 3_000));
  }
  throw new Error("CCTP_RECEIPT_TIMEOUT");
}

export function V01BridgePanel(props: { wallet?: Eip1193 }) {
  const chains = Object.values(CCTP_V2_CHAINS);
  const [fromId, setFromId] = useState(8453);
  const [toId, setToId] = useState(42161);
  const [amount, setAmount] = useState("");
  const [speed, setSpeed] = useState<CctpSpeed>("standard");
  const [plan, setPlan] = useState<CctpBurnPlan>();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [journal, setJournal] = useState<Pending[]>(() => readJournal());
  const from = CCTP_V2_CHAINS[fromId], to = CCTP_V2_CHAINS[toId];
  const peers = chains.filter(c => c.network === from.network && c.chainId !== from.chainId);
  const step = async (work: () => Promise<void>) => {
    if (busy) return; setBusy(true); setError("");
    try { await work(); } catch (reason) { setError(message(reason)); } finally { setBusy(false); }
  };
  const account = async () => {
    if (!props.wallet) throw new Error("CCTP_WALLET_REQUIRED");
    const [a] = await props.wallet.request({ method: "eth_requestAccounts" }) as string[];
    return a.toLowerCase();
  };
  const onChain = async (target: CctpV2Chain) => {
    const id = Number(BigInt(await props.wallet!.request({ method: "eth_chainId" }) as string));
    if (id !== target.chainId) throw Object.assign(new Error("WALLET_NETWORK_CHANGED"), { want: NAMES[target.chainId] });
  };
  const update = (id: string, patch: Partial<Pending>) => { const list = readJournal().map(e => e.id === id ? { ...e, ...patch } : e); writeJournal(list); setJournal(list); };

  const prepare = () => step(async () => {
    const me = await account();
    const fees = await readCctpFees(from, to);
    const next = await buildCctpBurnPlan({ from, to, amount: parseUnits(amount.trim(), 6), recipient: me, burner: me, speed, nowSeconds: Math.floor(Date.now() / 1000), readers: liveCctpReaders(), fees });
    setPlan(next); setStatus("");
  });

  // Receive on the destination: Circle's message must match the burn exactly first.
  const receive = async (entry: Pending) => {
    const burn = fromJson(entry.plan);
    const source = CCTP_V2_CHAINS[burn.sourceChainId], dest = CCTP_V2_CHAINS[burn.destinationChainId];
    setStatus("② Circle の証明を待っています（" + (burn.speed === "fast" ? "数十秒" : "十数分") + "）");
    const att = await waitForCctpAttestation({ from: source, txHash: entry.burnHash, timeoutMs: burn.speed === "fast" ? 10 * 60_000 : 40 * 60_000 });
    verifyCctpMessage(att.message, burn);
    const mint = await buildCctpMintPlan({ to: dest, message: att.message, attestation: att.attestation, readers: liveCctpReaders(), plan: burn });
    setStatus("③ ウォレットを " + NAMES[dest.chainId] + " にして、受け取りを確認してください");
    await onChain(dest);
    const from_ = await account();
    const hash = await props.wallet!.request({ method: "eth_sendTransaction", params: [{ from: from_, to: mint.mint.to, data: mint.mint.data, value: "0x0" }] }) as string;
    update(entry.id, { mintHash: hash });
    setStatus("③ 受け取りの取り込み待ち " + short(hash));
    const result = await waitForReceipt(dest.rpcs, hash);
    update(entry.id, { status: result === "success" ? "received" : "failed" });
    setStatus(result === "success" ? `✓ ${formatUsdc(mint.expectedMinted)} USDC を ${NAMES[dest.chainId]} で受け取りました` : "✕ 受け取りは失敗しました " + hash);
  };

  const send = () => step(async () => {
    if (!plan || !props.wallet) throw new Error("CCTP_PLAN_REQUIRED");
    const me = await account();
    if (me !== plan.burner.toLowerCase()) throw new Error("CCTP_ACCOUNT_CHANGED");
    await onChain(from);
    const head = Number(BigInt(await rpc(from.rpcs[0], "eth_blockNumber", []) as string));
    const allowance = BigInt(await rpc(from.rpcs[0], "eth_call", [{ to: plan.approval.to, data: ERC20.encodeFunctionData("allowance", [me, plan.approval.spender]) }, "0x" + head.toString(16)]) as string);
    if (allowance < plan.approval.amount) {
      setStatus("① 承認をウォレットで確認してください（今回の数量だけ）");
      const h = await props.wallet.request({ method: "eth_sendTransaction", params: [{ from: me, to: plan.approval.to, data: plan.approval.data, value: "0x0" }] }) as string;
      setStatus("① 承認の取り込み待ち " + short(h));
      if (await waitForReceipt(from.rpcs, h) !== "success") throw new Error("CCTP_APPROVAL_FAILED");
    }
    setStatus("① 送り出し（USDC の消却）をウォレットで確認してください");
    const burnHash = await props.wallet.request({ method: "eth_sendTransaction", params: [{ from: me, to: plan.burn.to, data: plan.burn.data, value: "0x0" }] }) as string;
    // Saved at once, so a reload can still finish the receive.
    const entry: Pending = { id: burnHash.slice(2, 14) + Date.now().toString(36), createdAt: Date.now(), burnHash, plan: toJson(plan), status: "burned" };
    const list = [entry, ...readJournal()]; writeJournal(list); setJournal(list);
    setStatus("① 送り出しの取り込み待ち " + short(burnHash));
    if (await waitForReceipt(from.rpcs, burnHash) !== "success") { update(entry.id, { status: "failed" }); throw new Error("CCTP_BURN_FAILED"); }
    setPlan(undefined);
    await receive(entry);
  });

  return <section className="v01-card v01-swap v01-venue" aria-labelledby="bridge-title">
    <h2 id="bridge-title"><span className="v01-num" aria-hidden="true">⇆</span>USDC ブリッジ</h2>
    <div className="v01-row v01-row-wide">
      <label>送る元<select value={fromId} disabled={busy} onChange={e => { const id = Number(e.target.value); setFromId(id); const peer = chains.find(c => c.network === CCTP_V2_CHAINS[id].network && c.chainId !== id)!; setToId(peer.chainId); setPlan(undefined); }}>
        {chains.map(c => <option key={c.chainId} value={c.chainId}>{NAMES[c.chainId]}</option>)}</select></label>
      <button type="button" className="v01-flip" aria-label="送る元と送る先を入れ替える" disabled={busy || !peers.some(p => p.chainId === toId)} onClick={() => { setFromId(toId); setToId(fromId); setPlan(undefined); }}>⇅</button>
      <label>送る先<select value={toId} disabled={busy} onChange={e => { setToId(Number(e.target.value)); setPlan(undefined); }}>
        {peers.map(c => <option key={c.chainId} value={c.chainId}>{NAMES[c.chainId]}</option>)}</select></label>
    </div>
    <label className="v01-amount">数量（USDC）<input inputMode="decimal" value={amount} disabled={busy} placeholder="0.0" onChange={e => { setAmount(e.target.value); setPlan(undefined); }} /></label>
    <div className="v01-speed" role="radiogroup" aria-label="速さ">
      <label><input type="radio" name="cctp-speed" checked={speed === "standard"} disabled={busy} onChange={() => { setSpeed("standard"); setPlan(undefined); }} /> 標準（十数分・手数料ほぼ0）</label>
      <label><input type="radio" name="cctp-speed" checked={speed === "fast"} disabled={busy} onChange={() => { setSpeed("fast"); setPlan(undefined); }} /> 高速（数十秒・Circle の手数料あり）</label>
    </div>
    {from.network === "mainnet" && <p className="v01-lock">⚠ 本番の実際の USDC です。未監査のソフトです。受け取りには送る先のチェーンのガス代も要ります。</p>}
    <button type="button" disabled={busy || !amount.trim() || !props.wallet} onClick={prepare}>{props.wallet ? "見積りと準備" : "ウォレットを選んでください"}</button>
    {plan && <div className="v01-review"><dl>
      <dt>経路</dt><dd>{NAMES[plan.sourceChainId]} → {NAMES[plan.destinationChainId]} · Circle CCTP V2</dd>
      <dt>送る</dt><dd>{formatUsdc(plan.amount)} USDC</dd>
      <dt>手数料の上限</dt><dd>{plan.feeDisplay} USDC · Circle へ。RealDEX の取り分はありません</dd>
      <dt>最低受取</dt><dd>{formatUsdc(plan.minReceived)} USDC</dd>
      <dt>承認</dt><dd>今回の {formatUsdc(plan.approval.amount)} USDC のみ</dd>
      <dt>受取人</dt><dd>{plan.recipient}</dd>
    </dl>
      <p className="v01-caution">送り出し（元のチェーン）と受け取り（先のチェーン）の2回署名します。受け取る前に、Circle の証明が送り出しと一致するかを1項目ずつ確かめます。</p>
      <button type="button" className="v01-primary" disabled={busy} onClick={send}>署名して送る（ウォレットで確認）</button>
    </div>}
    {(status || busy) && <p className="v01-state" aria-live="polite">{busy && !status ? "…" : status}</p>}
    {error && <p className="v01-warning" role="alert">{error}</p>}
    {journal.length > 0 && <details className="v01-journal" open={journal.some(e => e.status === "burned")}>
      <summary>ブリッジの記録</summary>
      <ul>{journal.slice(0, 8).map(e => { const p = fromJson(e.plan); return <li key={e.id}>
        <span>{new Date(e.createdAt).toLocaleString()}</span> <span>{NAMES[p.sourceChainId]}→{NAMES[p.destinationChainId]} {formatUsdc(p.amount)} USDC</span>{" "}
        <b className={e.status === "received" ? "v01-up" : e.status === "failed" ? "v01-down" : ""}>{e.status === "received" ? "✓ 受取済み" : e.status === "failed" ? "✕ 失敗" : "受け取り待ち"}</b>
        {e.status === "burned" && <button type="button" disabled={busy || !props.wallet} onClick={() => step(() => receive(e))}>受け取る</button>}
      </li>; })}</ul>
    </details>}
  </section>;
}

function message(reason: unknown): string {
  const code = reason instanceof Error ? reason.message : "";
  if (code === "WALLET_NETWORK_CHANGED") return `ウォレットを ${(reason as { want?: string }).want ?? "対象のチェーン"} に合わせてください。自動では切り替えません。`;
  if (code === "CCTP_NETWORK_MIX") return "本番とテスト網の間では送れません。";
  if (code === "CCTP_ALREADY_RECEIVED") return "この送金はもう受け取られています。";
  if (code === "CCTP_RECEIPT_TIMEOUT") return "取り込みを確認できませんでした。再送せず、記録から「受け取る」をやり直してください。";
  if (/^CCTP_/.test(code)) return `確認条件を満たさないため止めました（${code}）。送り出し済みなら、記録から受け取りを続けられます。`;
  if (code.includes("rejected") || code.includes("denied") || (reason as { code?: number })?.code === 4001) return "ウォレットで拒否されました。";
  return "処理を完了できませんでした。送信済みの可能性があるときは再送せず、記録とウォレットの履歴を確認してください。";
}
