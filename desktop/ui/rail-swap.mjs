// 右列ウォレットの「交換」欄（RealDEX、2026-11-30 所有者決定）。
//
// 見積・経路・calldata・署名前の再確認は、この端末の中で公開RPCを2つ以上照らし合わせて行う（AGENTS.md 最初のSecurity invariant）。
// 外への通信は Rust の realdex_fetch だけを通る。許すのは ui/realdex-hosts.json に載った宛先だけ。
// 署名は wallet_send_contract（端末の確認画面）で1回ずつ行う。承認は今回の数量だけ。手数料は足さない。
// RealDEX 本体（ui/realdex.mjs、370KB）は欄を初めて開いたときに読み込む。

import { createIdbChartStore, createSwapChart } from "./rail-swap-chart.mjs";
import { searchTokens } from "./rail-swap-tokens.mjs";
import { applyLogo, chainLogo, nativeLogo, tokenLogo } from "./wallet-logos.mjs";

const STATE_KEY = "hub.rail.realdex.crosschain.v1";
const STABLE_KEY = "hub.rail.realdex.stable-reads.v1";
const PASTED_KEY = "hub.rail.realdex.pasted-tokens.v1";
const PICKED_KEY = "hub.rail.realdex.picked-tokens.v1";
const LAST_KEY = "hub.rail.realdex.last-pair.v1";
const AUTO_SEARCH_MS = 900;
/** この端末のウォレットが署名できるチェーンのうち、RealDEX が扱うもの。 */
export const SWAP_CHAIN_IDS = [1, 10, 137, 8453, 42161, 43114, 130, 480, 42220, 7777777, 143, 59144, 57073, 100];
const CHAIN_NAMES = { 1: "Ethereum", 10: "OP Mainnet", 137: "Polygon", 8453: "Base", 42161: "Arbitrum One", 43114: "Avalanche", 130: "Unichain", 480: "World Chain", 42220: "Celo", 7777777: "Zora", 143: "Monad", 59144: "Linea", 57073: "Ink", 100: "Gnosis" };
const NATIVE_SYMBOL = { 1: "ETH", 10: "ETH", 137: "POL", 8453: "ETH", 42161: "ETH", 43114: "AVAX", 100: "xDAI", 130: "ETH", 143: "MON", 480: "ETH", 57073: "ETH", 59144: "ETH", 7777777: "ETH" };
const STEP_JA = { wrap: "包む（→W）", swap: "交換", "hop-swap": "交換（途中のトークンへ）", "source-swap": "交換（→USDC）", burn: "送り出し", attestation: "Circle の証明", mint: "受け取り", "destination-swap": "交換（USDC→）", "across-deposit": "送り出し（Across）", "across-fill": "中継者の受け渡し" };
const PERMIT2 = "0x000000000022d473030f116ddee9f6b43ac78ba3";
const DOING_JA = { switch: "ネットワークを切り替えます", approve: "承認（今回の数量だけ）", send: "確認画面で確かめてください", wait: "取り込み待ち", attest: "Circle の証明待ち", done: "完了" };

const text = (document, tag, className, value) => { const node = document.createElement(tag); if (className) node.className = className; node.textContent = value; return node; };
// チェーンとトークンの画像。トークンはチェーンとアドレスで引き、記号では引かない（偽の「USDC」に本物の画像を貸さない）。無ければ頭文字のまま。
const logoMark = (document, logo, name, size) => { const node = text(document, "span", "wallet-chain-mark rail-swap-logo", [...String(name ?? "?")][0]?.toUpperCase() ?? "?"); node.setAttribute("aria-hidden", "true"); Object.assign(node.style, { display: "inline-grid", flex: "0 0 auto", width: `${size}px`, height: `${size}px`, verticalAlign: "middle" }); return applyLogo(node, logo); };

let hostsPromise = null;
const shimmed = new WeakSet();
/**
 * RealDEX の fetch を、許可した宛先だけ Rust 経由に回す。ほかの宛先は元の fetch のまま（CSPがこれまでどおり止める）。
 */
export async function installRealdexFetch(win, invoke, loadHosts) {
  if (shimmed.has(win)) return;
  hostsPromise ??= loadHosts();
  const hosts = await hostsPromise;
  const rpc = new Set(hosts.rpc), get = hosts.get;
  const original = typeof win.fetch === "function" ? win.fetch.bind(win) : globalThis.fetch;
  win.fetch = async (input, init = {}) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = String(init.method ?? "GET").toUpperCase();
    const allowed = (method === "POST" && rpc.has(url)) || (method === "GET" && get.some((p) => url.startsWith(p)));
    if (!allowed) return original(input, init);
    const signal = init.signal;
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const call = invoke("realdex_fetch", { method, url, body: method === "POST" ? String(init.body ?? "") : null });
    const aborted = signal ? new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true })) : null;
    let out;
    try { out = await (aborted ? Promise.race([call, aborted]) : call); }
    catch (error) { if (error?.name === "AbortError") throw error; throw new TypeError("realdex_fetch_failed"); }
    return new Response(String(out?.body ?? ""), { status: Number(out?.status) || 502, headers: { "content-type": "application/json" } });
  };
  shimmed.add(win);
}

const storageOf = (document) => { try { return document.defaultView?.localStorage ?? null; } catch { return null; } };

/** 市場の一覧に出ない、ぜひ選べるようにしたいトークン（チェーン別）。名前・桁は端末のRPCで確認済み（2026-12-03）。 */
export const FEATURED_TOKENS = {
  43114: [
    { symbol: "EURC", address: "0xc891eb4cbdeff6e073e859e987815ed1505c2acd", decimals: 6 },
    { symbol: "JPYC", address: "0xe7c3d8c9a439fede00d2600032d5db0be71c3c29", decimals: 18 },
  ],
};

/** RealDEX の部品を使う純粋な組み立て（試験しやすいようにDOMから分ける）。 */
/** 検索の持ち時間：読み終えた分で合意した最初の答えは1.5秒ごろから見せ、20秒で見つかった分の最良に更新し、探し続ける。45秒で打ち切る（2026-12-05）。 */
export const SEARCH_SOFT_MS = 20_000;
export const SEARCH_HARD_MS = 45_000;

export function swapModel(r) {
  const markets = r.parseMarketList(r.marketListExample);
  const venues = r.parseV3Venues(r.v3VenuesExample);
  const solidlyVenues = r.parseSolidlyVenues(r.solidlyVenuesExample);
  const woofiVenues = r.parseWoofiVenues(r.woofiVenuesExample);
  const dodoVenues = r.parseDodoVenues(r.dodoVenuesExample);
  const psmVenues = r.parsePsmVenues(r.psmVenuesExample);
  const v4Venues = r.parseV4Venues(r.v4VenuesExample);
  const lbVenues = r.parseLbVenues(r.lbVenuesExample);
  const blackholeVenues = r.parseBlackholeVenues(r.blackholeVenuesExample);
  const clammVenues = r.parseClammVenues(r.clammVenuesExample);
  const curveVenues = r.parseCurveVenues(r.curveVenuesExample);
  const hints = r.kyberRouteHints();
  const tokens = (chainId) => {
    const map = new Map();
    const usdc = r.CCTP_V2_CHAINS[chainId]?.usdc ?? r.ACROSS_CHAINS[chainId]?.tokens.USDC;
    if (usdc) map.set(usdc.toLowerCase(), { symbol: "USDC", address: usdc.toLowerCase(), decimals: 6 });
    const weth = r.ACROSS_CHAINS[chainId]?.tokens.WETH;
    if (weth && !map.has(weth.toLowerCase())) map.set(weth.toLowerCase(), { symbol: "WETH", address: weth.toLowerCase(), decimals: 18 });
    for (const m of markets) if (m.chainId === chainId) for (const t of [m.base, m.quote]) if (!map.has(t.address)) map.set(t.address, t);
    for (const t of FEATURED_TOKENS[chainId] ?? []) if (!map.has(t.address)) map.set(t.address, t);
    return [...map.values()];
  };
  const chains = SWAP_CHAIN_IDS.filter((id) => (tokens(id).length > 0 || venues.some((v) => v.chainId === id)) && chainRpcs(r, id).length >= 2);
  const input = (q, account) => ({
    from: { chainId: q.fromChainId, token: q.tokenIn, amount: q.amountIn }, to: { chainId: q.toChainId, token: q.tokenOut },
    recipient: account, account, v2Markets: markets, v3Venues: venues, solidlyVenues, woofiVenues, dodoVenues, psmVenues, v4Venues, lbVenues, blackholeVenues, clammVenues, curveVenues, readers: r.liveV2Readers(),
    readGasPrice: r.liveGasPriceReader(), slippageBps: 50, nowSeconds: Math.floor(Date.now() / 1000), across: {}, atomicBatch: false,
    ...(q.hinted ? { routeHints: hints } : {}),
    ...(q.progress ? { searchBudget: { softMs: SEARCH_SOFT_MS, hardMs: SEARCH_HARD_MS, onProgress: q.progress } } : {}),
  });
  return { markets, venues, solidlyVenues, woofiVenues, dodoVenues, psmVenues, v4Venues, lbVenues, blackholeVenues, clammVenues, curveVenues, tokens, chains, input };
}

/** そのチェーンの公開RPC：ブリッジの設定にあればそれ、なければ取引所の設定から（どれも realdex-hosts に載ったもの）。 */
export const chainRpcs = (r, id) => [...(r.CCTP_V2_CHAINS[id]?.rpcs ?? r.ACROSS_CHAINS[id]?.rpcs ?? r.chartEndpoints?.(id) ?? [])];

/** 分割の経路名：本数と、各本の取引所。 */
export const xsplitTitle = (route) => `分割 ${route.planner.legs.length}経路（${route.planner.legs.map((l) => l.route.label).join("・")}）`;
/** 段をつなぐ経路の名前：段数と、各段の取引所。 */
export const hopTitle = (c) => `連続 ${c.hopRoutes.length}段（${c.hopRoutes.map((x) => x.label).join(" → ")}）`;
export const candidateTitle = (c) => (c.kind === "swap" && c.hopRoutes?.length ? hopTitle(c) : c.kind === "swap" && c.sourceRoute?.kind === "xsplit" ? xsplitTitle(c.sourceRoute) : c.kind === "swap" ? "同じチェーンで交換" : c.kind === "across" ? "Across（中継者）" : `CCTP ${c.speed === "fast" ? "高速" : "通常"}`);
export const seconds = (s) => (s < 120 ? `${s}秒` : `約${Math.round(s / 60)}分`);

export function createRailSwap({ document, invoke, status, describeError = String, isCurrent = () => true, wide = false, loadRealdex = () => import("./realdex.mjs"), loadHosts = async () => (await import("./realdex-hosts.mjs")).default, loadTokens = async () => (await import("./realdex-tokens.mjs")).default }) {
  const element = document.createElement("section");
  element.className = "rail-wallet-sheet rail-swap-sheet";
  element.setAttribute("aria-label", "交換・ブリッジ");
  const note = text(document, "p", "wallet-note rail-swap-note", "交換の部品を読み込んでいます…");
  note.setAttribute("role", "status");
  // 中央の画面は見出し（交換・ブリッジ）を持つので、部品の小見出しは右列のときだけ。
  if (!wide) element.prepend(text(document, "strong", "rail-wallet-label", "交換・ブリッジ"));
  element.append(note);
  const storage = storageOf(document);
  let r = null, model = null, plan = null, busy = false, book = null;
  // チャートの記録はこの端末の IndexedDB だけに貯める（送らない・共有しない）。
  let chartStore = null;
  try { chartStore = createIdbChartStore(document.defaultView?.indexedDB); } catch { chartStore = null; }

  const select = (options, value) => { const node = document.createElement("select"); node.className = "rail-wallet-input rail-swap-select"; for (const [v, label] of options) { const o = document.createElement("option"); o.value = String(v); o.textContent = label; node.append(o); } if (value !== undefined) node.value = String(value); return node; };
  const field = (label, control) => { const node = text(document, "label", "rail-wallet-field", label); node.append(control); return node; };
  const readState = () => { try { const v = storage?.getItem(STATE_KEY); return v ? r.parseCrosschainState(v) : null; } catch { return null; } };
  const saveState = (s) => { try { if (s) storage?.setItem(STATE_KEY, JSON.stringify(s)); else storage?.removeItem(STATE_KEY); } catch { /* the chain is the record */ } };

  async function start() {
    try {
      await installRealdexFetch(document.defaultView, invoke, loadHosts);
      r = await loadRealdex();
      r.setStableReadStore({ load: () => { try { return storage?.getItem(STABLE_KEY) ?? null; } catch { return null; } }, save: (t) => { try { storage?.setItem(STABLE_KEY, t); } catch { /* convenience only */ } } });
      model = swapModel(r);
      try { book = await loadTokens(); } catch { book = null; /* the search is a convenience; pasting an address still works */ }
    } catch (error) { if (isCurrent()) note.textContent = `交換の部品を読み込めませんでした。${describeError(error)}`; return; }
    if (!isCurrent()) return;
    build();
  }

  // 貼ったアドレスのトークン：2つのRPCで読み、この端末にだけ覚える。一覧では ⚠ を付け、未確認として扱う。
  let memoryPasted = [];
  const readPasted = () => { try { const v = storage ? JSON.parse(storage.getItem(PASTED_KEY) ?? "[]") : memoryPasted; return Array.isArray(v) ? v.filter((t) => t && Number.isInteger(t.chainId) && /^0x[0-9a-f]{40}$/.test(t.address) && Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 36 && (t.symbol === null || /^[A-Za-z0-9.+_-]{1,12}$/.test(t.symbol))).slice(0, 100) : []; } catch { return []; } };
  const savePasted = (t) => { memoryPasted = [t, ...memoryPasted.filter((x) => !(x.chainId === t.chainId && x.address === t.address))].slice(0, 100); try { storage?.setItem(PASTED_KEY, JSON.stringify([t, ...readPasted().filter((x) => !(x.chainId === t.chainId && x.address === t.address))].slice(0, 100))); } catch { /* a convenience only */ } };
  // 一覧（同梱の公開トークン一覧）から選んだトークン：チェーンとアドレスだけ覚え、名前と桁は一覧から引く。
  let memoryPicked = [];
  const readPicked = () => { try { const v = storage ? JSON.parse(storage.getItem(PICKED_KEY) ?? "[]") : memoryPicked; return Array.isArray(v) ? v.filter((t) => t && Number.isInteger(t.chainId) && /^0x[0-9a-f]{40}$/.test(t.address)).slice(0, 100) : []; } catch { return []; } };
  const savePicked = (t) => { const next = [{ chainId: t.chainId, address: t.address }, ...readPicked().filter((x) => !(x.chainId === t.chainId && x.address === t.address))].slice(0, 100); memoryPicked = next; try { storage?.setItem(PICKED_KEY, JSON.stringify(next)); } catch { /* a convenience only */ } };
  const pickedOn = (id) => (book ? readPicked().filter((p) => p.chainId === id).map((p) => book.tokens.find((t) => t.chainId === id && t.address === p.address)).filter(Boolean).map((t) => ({ symbol: t.symbol, address: t.address, decimals: t.decimals })) : []);
  const allTokens = (id) => { const listed = [...model.tokens(id)]; const seen = new Set(listed.map((t) => t.address)); for (const t of pickedOn(id)) if (!seen.has(t.address)) { seen.add(t.address); listed.push(t); } return [...listed, ...readPasted().filter((t) => t.chainId === id && !seen.has(t.address)).map((t) => ({ symbol: t.symbol ?? `${t.address.slice(0, 6)}…${t.address.slice(-4)}`, address: t.address, decimals: t.decimals, pasted: true }))]; };
  // そのチェーンの通貨（ETH・AVAX・POL）はそのまま送れる。RealDEX が最初に包む（署名が1回増える）。
  const nativeOf = (id) => (r.CROSSCHAIN_WRAPPED_NATIVE[id] && NATIVE_SYMBOL[id] ? [{ symbol: NATIVE_SYMBOL[id], address: r.NATIVE_TOKEN, decimals: 18 }] : []);
  const sendable = (id) => [...nativeOf(id), ...allTokens(id)];
  const rpcsOf = (id) => chainRpcs(r, id);

  function build() {
    // 送るネットワークは選べる。初期値はウォレットで選択中のもの（扱えなければ Base）。
    // 違うネットワークを選んだときは、実行の最初にウォレットのネットワークを切り替える（状態の行に出す）。
    let fromId = model.chains.includes(status.chainId) ? status.chainId : 8453;
    const label = (t) => [t.address, t.pasted ? `⚠ ${t.symbol}` : t.symbol];
    const tokenList = (id) => allTokens(id).map(label);
    const sendList = (id) => sendable(id).map(label);
    const chainOptions = model.chains.map((id) => [id, CHAIN_NAMES[id]]);
    const fromChain = select(chainOptions, fromId);
    const tokenIn = select(sendList(fromId));
    const toChain = select(chainOptions, fromId === 42161 ? 8453 : 42161);
    const tokenOut = select(tokenList(Number(toChain.value)));
    const pickOut = () => { const want = tokenOut.value; tokenOut.replaceChildren(...select(tokenList(Number(toChain.value))).children); const list = allTokens(Number(toChain.value)); tokenOut.value = list.some((t) => t.address === want) ? want : (list.find((t) => t.address !== tokenIn.value) ?? list[0])?.address ?? ""; };
    pickOut();
    // 前回の組を戻す（この端末だけ）。今も扱えるものだけ。
    const restore = () => {
      let last = null;
      try { last = JSON.parse(storage?.getItem(LAST_KEY) ?? "null"); } catch { last = null; }
      if (!last || !model.chains.includes(last.from) || !model.chains.includes(last.to)) return;
      if (!sendable(last.from).some((t) => t.address === last.tokenIn) || !allTokens(last.to).some((t) => t.address === last.tokenOut)) return;
      fromId = last.from; fromChain.value = String(fromId);
      tokenIn.replaceChildren(...select(sendList(fromId)).children); tokenIn.value = last.tokenIn;
      toChain.value = String(last.to); pickOut(); tokenOut.value = last.tokenOut;
    };
    restore();
    const remember = () => { try { storage?.setItem(LAST_KEY, JSON.stringify({ from: fromId, tokenIn: tokenIn.value, to: Number(toChain.value), tokenOut: tokenOut.value })); } catch { /* a convenience only */ } };
    fromChain.onchange = () => {
      const symbol = tokenIn.selectedOptions?.[0]?.textContent;
      fromId = Number(fromChain.value);
      tokenIn.replaceChildren(...select(sendList(fromId)).children);
      const same = sendable(fromId).find((t) => (t.pasted ? `⚠ ${t.symbol}` : t.symbol) === symbol);
      tokenIn.value = (same ?? sendable(fromId)[0])?.address ?? "";
      plan = null; results.replaceChildren(); runButton.hidden = warning.hidden = splitNote.hidden = impactWarning.hidden = true;
    };
    toChain.onchange = () => { plan = null; results.replaceChildren(); pickOut(); };
    tokenIn.onchange = tokenOut.onchange = () => { plan = null; results.replaceChildren(); };
    const amount = document.createElement("input");
    amount.type = "text"; amount.className = "rail-wallet-input"; amount.inputMode = "decimal"; amount.maxLength = 30; amount.placeholder = "0"; amount.autocomplete = "off";
    amount.oninput = () => { plan = null; results.replaceChildren(); runButton.hidden = warning.hidden = splitNote.hidden = impactWarning.hidden = true; scheduleSearch(); };
    const results = document.createElement("div");
    results.className = "rail-swap-results";
    const searchButton = text(document, "button", "btn btn-secondary rail-swap-search", "最適な経路を探す");
    searchButton.type = "button";
    const runButton = text(document, "button", "btn btn-primary rail-swap-run", "内容を確認して実行");
    runButton.type = "button"; runButton.hidden = true;
    const warning = text(document, "p", "wallet-mainnet-warning rail-swap-warning", "未監査のプログラムで、本物の資産が動きます。署名のたびに確認画面で中身を確かめてください。");
    warning.hidden = true;
    // 分割の経路を選んでいるときだけ、署名前に出す1行（本数・取引回数・各本の最低受取・途中停止）。
    const splitNote = text(document, "p", "wallet-note rail-swap-split-note", "");
    splitNote.hidden = true;
    const showSplitNote = () => { const c = plan?.candidates.find((x) => x.id === choice); const route = c?.sourceRoute; if (c?.kind === "swap" && c.hopRoutes?.length) { const chainId = plan.request.fromChainId, txs = c.steps.reduce((n, x) => n + x.approvals, 0) + c.steps.length; splitNote.textContent = r.xhopNote(c.hopRoutes, txs, (a) => allTokens(chainId).find((t) => t.address === String(a).toLowerCase())?.symbol ?? `${String(a).slice(0, 6)}…`); splitNote.hidden = false; } else if (c?.kind === "swap" && route?.kind === "xsplit") { splitNote.textContent = r.xsplitNote(route, c.partialFillPossible === true); splitNote.hidden = false; } else { splitNote.textContent = ""; splitNote.hidden = true; } };
    const progress = text(document, "p", "wallet-note rail-swap-progress", "");
    progress.setAttribute("role", "status");

    const token = (id, address) => sendable(id).find((t) => t.address === address);
    const tokenMark = (id, t, size) => logoMark(document, t?.address === r.NATIVE_TOKEN ? nativeLogo(NATIVE_SYMBOL[id]) : tokenLogo(id, t?.address), t?.symbol, size);
    // 「売る」「買う」の画像つきボタンと受取額（組み立ては下の「一般的なDEXの形」で）。
    let refreshMarks = () => {}, showOut = () => {}, pickerSide = null;

    // 残高：送るトークンの残高を表示だけのために読む（公開RPCを順に、最初に答えたもの）。最大はERC-20だけ（通貨は手数料ぶんが要るため）。
    const balanceRow = document.createElement("div");
    balanceRow.className = "rail-swap-balance";
    Object.assign(balanceRow.style, { display: "flex", alignItems: "center", gap: "6px", justifyContent: "flex-end" });
    const balanceText = text(document, "span", "wallet-note rail-swap-balance-text", "");
    const maxButton = text(document, "button", "btn btn-secondary rail-swap-max", "最大"); maxButton.type = "button"; maxButton.hidden = true;
    balanceRow.append(balanceText, maxButton);
    let balance = null, balanceSeq = 0;
    const rpcJson = async (url, method, params) => { const res = await document.defaultView.fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }); const body = await res.json(); if (typeof body?.result !== "string" || !/^0x[0-9a-f]*$/i.test(body.result)) throw new Error("rpc"); return BigInt(body.result === "0x" ? "0x0" : body.result); };
    const readBalance = async () => {
      const mine = ++balanceSeq, id = fromId, t = token(id, tokenIn.value);
      balance = null; balanceText.textContent = ""; maxButton.hidden = true;
      if (!t || !status.address) return;
      const owner = status.address.toLowerCase();
      for (const url of rpcsOf(id)) {
        try {
          const value = t.address === r.NATIVE_TOKEN ? await rpcJson(url, "eth_getBalance", [owner, "latest"]) : await rpcJson(url, "eth_call", [{ to: t.address, data: `0x70a08231${owner.slice(2).padStart(64, "0")}` }, "latest"]);
          if (mine !== balanceSeq) return;
          balance = { value, decimals: t.decimals, native: t.address === r.NATIVE_TOKEN };
          balanceText.textContent = `残高 ${r.formatUnits(value, t.decimals)} ${t.symbol}`;
          maxButton.hidden = balance.native || value === 0n;
          return;
        } catch { /* try the next host */ }
      }
    };
    maxButton.onclick = () => { if (!balance || balance.native) return; amount.value = r.formatUnits(balance.value, balance.decimals); amount.dispatchEvent(new document.defaultView.Event("input")); };

    // 送る側と受け取る側を入れ替える。
    const flipButton = text(document, "button", "btn btn-secondary rail-swap-flip", "⇅ 入れ替え"); flipButton.type = "button";
    flipButton.onclick = () => {
      if (busy) return;
      const nextFrom = Number(toChain.value), nextIn = tokenOut.value, nextTo = fromId, nextOut = tokenIn.value === r.NATIVE_TOKEN ? r.CROSSCHAIN_WRAPPED_NATIVE[fromId] : tokenIn.value;
      fromId = nextFrom; fromChain.value = String(fromId);
      tokenIn.replaceChildren(...select(sendList(fromId)).children); tokenIn.value = nextIn;
      toChain.value = String(nextTo); pickOut();
      if (allTokens(nextTo).some((t) => t.address === nextOut)) tokenOut.value = nextOut;
      for (const c of [fromChain, tokenIn, toChain, tokenOut]) c.dispatchEvent(new document.defaultView.Event("change"));
    };

    // 数量を打ち終えたら自動で探す（ボタンも残す）。打ち直したら古い答えは捨てる。
    let autoTimer = null;
    let searchSeq = 0;
    const scheduleSearch = () => {
      clearTimeout(autoTimer);
      const t = token(fromId, tokenIn.value);
      let v = 0n;
      try { v = t ? r.parseUnits(amount.value.trim(), t.decimals) : 0n; } catch { v = 0n; }
      if (v > 0n) autoTimer = setTimeout(() => { if (!busy && isCurrent()) void searchButton.onclick({ auto: true }); }, AUTO_SEARCH_MS);
    };
    const setBusy = (on, { keepAmount = false } = {}) => { busy = on; for (const c of [fromChain, tokenIn, toChain, tokenOut, searchButton, runButton, flipButton]) c.disabled = on; amount.disabled = on && !keepAmount; };

    searchButton.onclick = async () => {
      if (busy) return;
      const tIn = token(fromId, tokenIn.value), toId = Number(toChain.value), tOut = token(toId, tokenOut.value);
      let amountIn;
      try { amountIn = r.parseUnits(amount.value.trim(), tIn.decimals); } catch { amountIn = 0n; }
      if (!tIn || !tOut || amountIn <= 0n) { progress.textContent = "数量が正しくありません。"; amount.focus(); return; }
      if (fromId === toId && tIn.address === tOut.address) { progress.textContent = "同じトークンです。"; return; }
      clearTimeout(autoTimer);
      const asked = `${fromId}|${tIn.address}|${toId}|${tOut.address}|${amount.value.trim()}`;
      const stillAsked = () => asked === `${fromId}|${tokenIn.value}|${Number(toChain.value)}|${tokenOut.value}|${amount.value.trim()}`;
      remember();
      setBusy(true, { keepAmount: true }); progress.textContent = "経路を探しています…"; results.replaceChildren(); runButton.hidden = warning.hidden = splitNote.hidden = impactWarning.hidden = true;
      // 読み終えた分で合意した最初の答え（1.5秒ごろ）と20秒時点の最良を先に見せ、残りは探し続ける。見せたあとは入力も戻す（打ち直せば古い答えは捨てる）。
      const mine = ++searchSeq;
      const onProgress = (interim) => {
        if (!isCurrent() || mine !== searchSeq || !stillAsked()) return;
        const shown = r.practicalCandidates(interim);
        if (!shown.candidates.length) return;
        plan = shown; renderCandidates(tOut);
        progress.textContent = "さらに良い経路を探しています…";
        // 途中の答えは見せるだけで、署名はさせない（GMX では途中の答えが最終の 0.13％ だった。2026-12-04 実測）。
        runButton.hidden = true;
        setBusy(false);
      };
      try {
        const next = await r.planCrosschain(model.input({ fromChainId: fromId, toChainId: toId, tokenIn: tIn.address, tokenOut: tOut.address, amountIn, hinted: true, progress: onProgress }, status.address.toLowerCase()));
        if (!isCurrent() || mine !== searchSeq) return;
        if (!stillAsked()) { progress.textContent = ""; return; }
        plan = r.practicalCandidates(next);
        if (!plan.candidates.length) { progress.textContent = `経路が見つかりませんでした（${next.rejections[0]?.code ?? "CROSSCHAIN_NO_ROUTE"}）。`; return; }
        renderCandidates(tOut);
        progress.textContent = "";
        runButton.hidden = warning.hidden = false;
        if (fromId === toId) void measureImpact({ chainId: fromId, tIn, tOut, amountIn, shown: plan, stillAsked });
      } catch (error) { if (isCurrent() && mine === searchSeq) progress.textContent = describeError(error); }
      finally { if (isCurrent() && mine === searchSeq) { setBusy(false); if (!stillAsked()) scheduleSearch(); } }
    };

    let choice = "";
    const renderCandidates = (tOut) => {
      choice = plan.candidates[0].id;
      showSplitNote();
      const list = document.createElement("ul");
      list.className = "rail-swap-candidates";
      for (const [i, c] of plan.candidates.entries()) {
        const row = document.createElement("li");
        const label = text(document, "label", "rail-swap-candidate", "");
        const radio = document.createElement("input");
        radio.type = "radio"; radio.name = "rail-swap-choice"; radio.value = c.id; radio.checked = i === 0;
        radio.onchange = () => { choice = c.id; showSplitNote(); showImpactWarning(); showOut(); };
        const name = text(document, "span", "rail-swap-candidate-name", `${i === 0 ? "★ " : ""}${candidateTitle(c)} · 署名${c.signatures.total}回`);
        const out = text(document, "span", "rail-swap-candidate-out", `${r.formatUnits(c.expectedOut, tOut.decimals)} ${tOut.symbol}`);
        const outMark = tokenMark(Number(toChain.value), tOut, 16); outMark.style.marginRight = "4px"; out.prepend(outMark);
        const time = text(document, "span", "rail-swap-candidate-time", seconds(c.estimatedSeconds));
        const impact = text(document, "span", "rail-swap-candidate-impact", "");
        impact.dataset.candidate = c.id;
        label.append(radio, name, out, time, impact);
        row.append(label);
        list.append(row);
      }
      results.replaceChildren(list);
    };

    // 価格への影響：とても小さい量（1/1000、足りなければ1/100）で同じ組を見積もり、その交換比率より何％少なく受け取るか。
    // 表示だけで、順位には使わない（順位は受取額と時間だけ）。プールの手数料は両方に入るので含まない。
    // 小さい量の見積もりも経路の候補（Kyber）で絞る。絞らないとBaseで約30秒、絞ると約7秒で、比率は同じか良い（2026-12-03 実測）。
    const IMPACT_WARN_BPS = 100, IMPACT_DANGER_BPS = 300;
    const impactWarning = text(document, "p", "wallet-mainnet-warning rail-swap-impact-warning", "");
    impactWarning.hidden = true;
    let impacts = new Map();
    const showImpactWarning = () => {
      const bps = impacts.get(choice);
      impactWarning.hidden = !(bps >= IMPACT_DANGER_BPS);
      impactWarning.textContent = bps >= IMPACT_DANGER_BPS ? `価格への影響が大きい取引です（${(bps / 100).toFixed(2)}％）。量を減らすか、分けて交換することを考えてください。` : "";
    };
    const measureImpact = async ({ chainId, tIn, tOut, amountIn, shown, stillAsked }) => {
      impacts = new Map(); showImpactWarning();
      for (const node of results.querySelectorAll(".rail-swap-candidate-impact")) node.textContent = "減る分 …";
      let refIn = 0n, refOut = 0n;
      try {
        for (const div of [1000n, 100n]) {
          const small = amountIn / div;
          if (small <= 0n) continue;
          const ref = r.practicalCandidates(await r.planCrosschain(model.input({ fromChainId: chainId, toChainId: chainId, tokenIn: tIn.address, tokenOut: tOut.address, amountIn: small, hinted: true }, status.address.toLowerCase())));
          const best = ref.candidates.reduce((m, c) => (c.expectedOut > m ? c.expectedOut : m), 0n);
          if (best >= 1000n) { refIn = small; refOut = best; break; }
        }
      } catch { refOut = 0n; }
      if (plan !== shown || !stillAsked() || !isCurrent()) return;
      for (const node of results.querySelectorAll(".rail-swap-candidate-impact")) {
        const c = shown.candidates.find((x) => x.id === node.dataset.candidate);
        if (!c || refOut === 0n) { node.textContent = ""; continue; }
        // 1 - (受取/量) ÷ (小さい量の受取/小さい量)
        const raw = 10_000n - (c.expectedOut * refIn * 10_000n) / (amountIn * refOut);
        const bps = Number(raw < 0n ? 0n : raw);
        impacts.set(c.id, bps);
        // 減る分：小さい量の比率のまま交換できた場合の受取から、この経路の受取を引いた量。
        const fair = (amountIn * refOut) / refIn;
        const lost = fair > c.expectedOut ? fair - c.expectedOut : 0n;
        const lostText = Number(r.formatUnits(lost, tOut.decimals)).toLocaleString("en-US", { maximumSignificantDigits: 4 });
        node.textContent = `−${lostText} ${tOut.symbol}（−${(bps / 100).toFixed(2)}％）`;
        node.title = "少ない量で交換したときの比率と比べて、受け取りが減る分";
        node.style.color = bps >= IMPACT_DANGER_BPS ? "var(--danger)" : bps >= IMPACT_WARN_BPS ? "var(--warning-text)" : "";
      }
      showImpactWarning();
    };

    // 分割（xsplit）は取引が複数になる。承認は今回の数量だけ、続いて各本の交換を1本ずつ、確認画面ごとに名指しする。
    const deviceWallet = (candidate, resume) => {
      let step = "", code = "";
      const split = candidate?.kind === "swap" && candidate.sourceRoute?.kind === "xsplit" ? candidate.sourceRoute.planner.legs.length : 0;
      let sentLegs = split ? (resume?.steps.find((s) => s.kind === "swap")?.legTxHashes?.length ?? 0) : 0;
      const label = (call) => {
        if (String(call.to).toLowerCase() === PERMIT2) return "Permit2 の承認";
        if (split && code === "send") return `分割交換 ${++sentLegs}/${split}本目`;
        if (split) return "取引所の承認（今回の数量だけ）";
        return STEP_JA[step] ?? step;
      };
      return {
        wallet: {
          account: async () => status.address.toLowerCase(),
          chainId: async () => Number((await invoke("wallet_status"))?.chainId ?? 0),
          switchChain: async (id) => { await invoke("wallet_select_chain", { chainId: id }); },
          send: async (chainId, call) => String(await invoke("wallet_send_contract", { chainId, to: call.to, valueWei: `0x${BigInt(call.value).toString(16)}`, data: call.data, summary: `交換・ブリッジ：${label(call)}（${CHAIN_NAMES[chainId] ?? chainId}）` })),
        },
        onStatus: (c, d) => { code = c; step = d.kind; progress.textContent = `${CHAIN_NAMES[d.chainId] ?? d.chainId} · ${STEP_JA[d.kind] ?? d.kind} · ${DOING_JA[c] ?? c}`; },
      };
    };

    const execute = async (resume) => {
      if (busy) return;
      searchSeq++; // 探し続けている検索があっても、これから実行する経路は変えない
      setBusy(true);
      try {
        let active = plan;
        if (resume) active = await r.planCrosschain(model.input({ ...resume.request, amountIn: BigInt(resume.request.amountIn) }, status.address.toLowerCase()));
        const candidate = active?.candidates.find((c) => c.id === (resume?.candidateId ?? choice));
        if (!active || !candidate) throw new Error("CROSSCHAIN_NO_ROUTE");
        const from = r.CCTP_V2_CHAINS[active.request.fromChainId], to = r.CCTP_V2_CHAINS[active.request.toChainId];
        const device = deviceWallet(candidate, resume);
        const final = await r.runCrosschain({
          plan: active, candidate, state: resume ?? undefined, wallet: device.wallet,
          readers: { ...r.liveV2Readers(), receipt: r.liveReceiptReader() },
          v2Markets: model.markets, v3Venues: model.venues, solidlyVenues: model.solidlyVenues, woofiVenues: model.woofiVenues, dodoVenues: model.dodoVenues, psmVenues: model.psmVenues, v4Venues: model.v4Venues, lbVenues: model.lbVenues, blackholeVenues: model.blackholeVenues, clammVenues: model.clammVenues, curveVenues: model.curveVenues, ...(candidate.kind === "bridge" && from && to ? { fees: () => r.readCctpFees(from, to) } : {}),
          onState: saveState, onStatus: device.onStatus,
        });
        saveState(final);
        if (isCurrent()) { progress.textContent = "✓ 完了しました"; resumeRow.hidden = true; }
      } catch (error) { if (isCurrent()) progress.textContent = describeError(error); }
      finally { if (isCurrent()) setBusy(false); }
    };
    runButton.onclick = () => void execute(null);

    const resumeRow = document.createElement("div");
    resumeRow.className = "rail-swap-resume";
    const pending = readState();
    resumeRow.hidden = !(pending && pending.steps.some((s) => s.status !== "confirmed"));
    if (!resumeRow.hidden) {
      const go = text(document, "button", "btn btn-secondary", "途中の交換を続ける");
      go.type = "button";
      go.onclick = () => void execute(readState());
      resumeRow.append(text(document, "p", "wallet-note", "途中で止まった交換があります。"), go);
    }

    const pasteInput = document.createElement("input");
    pasteInput.type = "text"; pasteInput.className = "rail-wallet-input mono"; pasteInput.placeholder = "名前・記号・0x…"; pasteInput.maxLength = 42; pasteInput.setAttribute("aria-label", "トークンを探す"); pasteInput.spellcheck = false; pasteInput.autocomplete = "off";
    const pasteNote = text(document, "p", "wallet-note rail-swap-paste-note", "");
    pasteNote.setAttribute("role", "status");
    const unverified = text(document, "p", "wallet-mainnet-warning rail-swap-unverified", "");
    const showUnverified = () => { const list = [token(fromId, tokenIn.value), token(Number(toChain.value), tokenOut.value)].filter((t) => t?.pasted); unverified.hidden = !list.length; unverified.textContent = list.length ? `⚠ は未確認のトークンです。名前は偽れます。アドレスを確かめてください：${list.map((t) => t.address).join(" / ")}` : ""; };
    const addTo = (side) => async () => {
      const id = side === "in" ? fromId : Number(toChain.value);
      pasteNote.textContent = "確認しています…";
      try {
        const t = await r.readPastedToken(id, rpcsOf(id), pasteInput.value.trim(), r.liveV2Readers());
        savePasted(t);
        const target = side === "in" ? tokenIn : tokenOut;
        target.replaceChildren(...select(side === "in" ? sendList(id) : tokenList(id)).children);
        target.value = t.address;
        pasteInput.value = ""; pasteNote.textContent = ""; plan = null; results.replaceChildren(); runButton.hidden = warning.hidden = splitNote.hidden = impactWarning.hidden = true;
        showUnverified(); refreshMarks(); closePicker(); chart.setPair(chartPair()); remember(); void readBalance(); scheduleSearch();
      } catch (error) { pasteNote.textContent = error?.message === "TOKEN_ADDRESS_INVALID" ? "アドレスが正しくありません。" : "このネットワークのトークンとして読めませんでした。"; }
    };
    // 一覧から選ぶ：名前・記号・アドレスで探す。選んだら2つのRPCで読み直し、桁が一覧と同じときだけ使う。
    const hits = document.createElement("div");
    hits.className = "rail-swap-hits";
    hits.setAttribute("role", "list");
    const choose = (t, side) => async () => {
      const id = t.chainId;
      pasteNote.textContent = "確認しています…";
      try {
        const live = await r.readPastedToken(id, rpcsOf(id), t.address, r.liveV2Readers());
        if (live.decimals !== t.decimals) { pasteNote.textContent = "一覧と実際の桁が違うため使えません。"; return; }
        savePicked(t);
        const target = side === "in" ? tokenIn : tokenOut;
        target.replaceChildren(...select(side === "in" ? sendList(id) : tokenList(id)).children);
        target.value = t.address;
        pasteInput.value = ""; hits.replaceChildren(); pasteNote.textContent = ""; plan = null; results.replaceChildren(); runButton.hidden = warning.hidden = splitNote.hidden = impactWarning.hidden = true;
        showUnverified(); refreshMarks(); closePicker(); chart.setPair(chartPair()); remember(); void readBalance(); scheduleSearch();
      } catch { pasteNote.textContent = "このネットワークのトークンとして読めませんでした。"; }
    };
    const showHits = () => {
      const q = pasteInput.value.trim();
      const toId = Number(toChain.value);
      const ids = pickerSide ? [pickerSide === "in" ? fromId : toId] : fromId === toId ? [fromId] : [fromId, toId];
      const found = q && book ? ids.flatMap((id) => searchTokens(book, id, q, 6)) : [];
      hits.replaceChildren(...found.map((t) => {
        const row = document.createElement("div");
        row.setAttribute("role", "listitem");
        Object.assign(row.style, { display: "flex", alignItems: "center", gap: "6px", marginTop: "4px" });
        const name = text(document, "span", "rail-swap-hit-name", `${t.symbol} · ${t.name}${ids.length > 1 ? ` · ${CHAIN_NAMES[t.chainId] ?? t.chainId}` : ""}`);
        Object.assign(name.style, { flex: "1", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" });
        name.title = t.address;
        row.append(logoMark(document, tokenLogo(t.chainId, t.address), t.symbol, 18), name);
        for (const [side, label, id] of [["in", "渡す", fromId], ["out", "受け取る", toId]]) {
          if (t.chainId !== id || (pickerSide && pickerSide !== side)) continue;
          const b = text(document, "button", "btn btn-secondary rail-swap-pick", label); b.type = "button"; b.onclick = choose(t, side); row.append(b);
        }
        return row;
      }));
      const address = /^0x[0-9a-fA-F]{40}$/.test(q);
      pasteButtons.hidden = !address || found.length > 0;
      if (!found.length && q && !address) pasteNote.textContent = book ? "一覧に見つかりません。アドレスを貼ると追加できます。" : "";
      else if (pasteNote.textContent.startsWith("一覧に見つかりません")) pasteNote.textContent = "";
    };
    pasteInput.addEventListener("input", showHits);
    const addIn = text(document, "button", "btn btn-secondary rail-swap-add", "渡す側に追加"); addIn.type = "button"; addIn.onclick = addTo("in");
    const addOut = text(document, "button", "btn btn-secondary rail-swap-add", "受け取る側に追加"); addOut.type = "button"; addOut.onclick = addTo("out");
    const pasteButtons = document.createElement("div"); pasteButtons.className = "rail-swap-paste-buttons"; pasteButtons.append(addIn, addOut);
    pasteButtons.hidden = true;
    for (const c of [fromChain, toChain]) c.addEventListener("change", showHits);
    for (const c of [fromChain, tokenIn, toChain, tokenOut]) c.addEventListener("change", showUnverified);
    showUnverified();
    // チャート：同じネットワークの組だけ。送るトークンの値段を、受け取るトークンで表す（そのチェーンの通貨は包んだ版のプールを読む）。
    const chart = createSwapChart({ document, r, v3Venues: model.venues, rpcsOf: (id) => r.chartEndpoints(id), describeError, store: chartStore, ...(wide ? { height: 260, open: true } : {}) });
    const chartPair = () => {
      const toId = Number(toChain.value), tIn = token(fromId, tokenIn.value), tOut = token(toId, tokenOut.value);
      if (fromId !== toId || !tIn || !tOut) return null;
      const wrap = (t) => (t.address === r.NATIVE_TOKEN ? (r.CROSSCHAIN_WRAPPED_NATIVE[fromId] ? { ...t, address: r.CROSSCHAIN_WRAPPED_NATIVE[fromId] } : null) : t);
      const base = wrap(tIn), quote = wrap(tOut);
      if (!base || !quote || base.address === quote.address) return null;
      return { chainId: fromId, base: { symbol: tIn.symbol, address: base.address, decimals: base.decimals }, quote: { symbol: tOut.symbol, address: quote.address, decimals: quote.decimals } };
    };
    for (const c of [fromChain, tokenIn, toChain, tokenOut]) c.addEventListener("change", () => { refreshMarks(); chart.setPair(chartPair()); remember(); scheduleSearch(); });
    for (const c of [fromChain, tokenIn]) c.addEventListener("change", () => void readBalance());
    void readBalance();
    chart.setPair(chartPair());
    note.remove();
    // 一般的なDEXの形（2026-12-05 所有者依頼）：「売る」「買う」の2枚、間に入れ替え、下に大きなボタン1つ。
    // ネットワークとトークンは画像つきのボタンから選ぶ。元の選択欄は隠して状態の持ち主に残す（探す・実行の処理は変えない）。
    // 色は意味のトークンだけ。desktop-shell.css は Hub 側の持ち物なので CSSOM で置く。
    const css = (node, style) => Object.assign(node.style, style);
    const box = (className, style, children = []) => { const node = document.createElement("div"); node.className = className; css(node, style); node.append(...children); return node; };
    const caption = (value) => { const node = text(document, "span", "rail-swap-caption", value); css(node, { fontSize: "var(--type-caption)", color: "var(--muted)", minWidth: "0", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }); return node; };
    const line = (children) => box("rail-swap-line", { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", minWidth: "0" }, children);
    const selects = box("rail-swap-selects", {}, [fromChain, tokenIn, toChain, tokenOut]);
    selects.hidden = true;
    const big = { flex: "1", minWidth: "0", fontSize: "32px", lineHeight: "1.2", fontWeight: "600", fontVariantNumeric: "tabular-nums", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" };
    css(amount, { ...big, border: "0", background: "transparent", padding: "0", height: "auto", boxShadow: "none", color: "var(--text)" });
    amount.setAttribute("aria-label", "売る数量");
    const outAmount = text(document, "div", "rail-swap-out-amount", "0");
    css(outAmount, { ...big, color: "var(--text)" });
    outAmount.setAttribute("aria-live", "polite");
    const sellNet = caption(""), buyNet = caption(""), rateText = caption("");
    const tokenButton = (side) => {
      const node = document.createElement("button"); node.type = "button"; node.className = "btn btn-secondary rail-swap-token";
      css(node, { display: "inline-flex", alignItems: "center", gap: "8px", flex: "0 0 auto", height: "40px", padding: "4px 12px 4px 6px", borderRadius: "var(--ds-radius-pill)", fontSize: "17px", fontWeight: "700", whiteSpace: "nowrap" });
      node.onclick = () => openPicker(side);
      return node;
    };
    const sellToken = tokenButton("in"), buyToken = tokenButton("out");
    const paintToken = (node, chainId, t) => {
      const mark = box("rail-swap-token-mark", { position: "relative", width: "28px", height: "28px", flex: "0 0 auto" }, [tokenMark(chainId, t, 28)]);
      const net = logoMark(document, chainLogo(chainId), CHAIN_NAMES[chainId], 14);
      css(net, { position: "absolute", right: "-4px", bottom: "-4px", boxShadow: "0 0 0 2px var(--content-nested)" });
      mark.append(net);
      node.replaceChildren(mark, text(document, "span", "rail-swap-token-symbol", t ? (t.pasted ? `⚠ ${t.symbol}` : t.symbol) : "選ぶ"), text(document, "span", "rail-swap-token-caret", "▾"));
      node.setAttribute("aria-label", `${t?.symbol ?? "トークン"}（${CHAIN_NAMES[chainId] ?? chainId}）を選び直す`);
      node.title = t ? `${CHAIN_NAMES[chainId] ?? chainId} · ${t.address}` : "";
    };
    const outToken = () => { const id = Number(toChain.value); return token(id, tokenOut.value) ?? allTokens(id).find((t) => t.address === tokenOut.value); };
    refreshMarks = () => {
      const toId = Number(toChain.value);
      paintToken(sellToken, fromId, token(fromId, tokenIn.value)); paintToken(buyToken, toId, outToken());
      sellNet.textContent = CHAIN_NAMES[fromId] ?? String(fromId); buyNet.textContent = CHAIN_NAMES[toId] ?? String(toId);
    };
    const short = (value, digits) => Number(value).toLocaleString("en-US", { maximumSignificantDigits: digits });
    showOut = () => {
      const c = plan?.candidates.find((x) => x.id === choice) ?? plan?.candidates[0], tIn = token(fromId, tokenIn.value), tOut = outToken();
      if (!c || !tIn || !tOut) { outAmount.textContent = "0"; rateText.textContent = ""; return; }
      const got = r.formatUnits(c.expectedOut, tOut.decimals);
      outAmount.textContent = short(got, 8); outAmount.title = got;
      const sent = Number(amount.value.trim());
      rateText.textContent = sent > 0 ? `1 ${tIn.symbol} ≈ ${short(Number(got) / sent, 6)} ${tOut.symbol}` : "";
    };
    new document.defaultView.MutationObserver(() => showOut()).observe(results, { childList: true });
    const panel = (label, top, bottom) => box("rail-swap-panel", { display: "flex", flexDirection: "column", gap: "8px", padding: "16px", borderRadius: "var(--radius-lg)", background: "var(--content-nested)", minWidth: "0" }, [caption(label), line(top), line(bottom)]);
    const sell = panel("売る", [amount, sellToken], [sellNet, balanceRow]);
    const buy = panel("買う", [outAmount, buyToken], [buyNet, rateText]);
    flipButton.textContent = "↓"; flipButton.title = "売ると買うを入れ替える"; flipButton.setAttribute("aria-label", "売ると買うを入れ替える");
    css(flipButton, { position: "relative", zIndex: "1", alignSelf: "center", width: "40px", height: "40px", minHeight: "0", margin: "-18px 0", padding: "0", borderRadius: "12px", border: "4px solid var(--panel)", fontSize: "18px" });
    const card = box("rail-swap-card", { position: "relative", display: "flex", flexDirection: "column", gap: "4px", padding: "8px", borderRadius: "var(--radius-lg)", border: "1px solid var(--line)", background: "var(--panel)", minWidth: "0" }, [sell, flipButton, buy]);
    // ボタンは1つだけ見せる：答えが出るまでは「探す」、署名できる答えが出たら「交換する」。
    runButton.textContent = "交換する";
    for (const b of [searchButton, runButton]) css(b, { width: "100%", height: "52px", borderRadius: "var(--radius-lg)", fontSize: "17px", fontWeight: "700" });
    new document.defaultView.MutationObserver(() => { searchButton.hidden = !runButton.hidden; }).observe(runButton, { attributes: true, attributeFilter: ["hidden"] });

    // トークンを選ぶ画面：カードの上に重ねる。上にネットワーク、下にトークン。名前・記号・アドレスで探せる（一覧と貼り付けは今までどおり2つのRPCで読む）。
    const picker = box("rail-swap-picker", { position: "absolute", inset: "0", zIndex: "5", display: "none", flexDirection: "column", gap: "12px", padding: "16px", borderRadius: "var(--radius-lg)", background: "var(--panel)", overflow: "auto" });
    picker.setAttribute("role", "dialog");
    const pickerTitle = text(document, "strong", "rail-swap-picker-title", "");
    const closeButton = text(document, "button", "btn btn-secondary rail-swap-picker-close", "✕"); closeButton.type = "button"; closeButton.setAttribute("aria-label", "閉じる");
    css(closeButton, { width: "36px", height: "36px", minHeight: "0", padding: "0", borderRadius: "var(--ds-radius-pill)" });
    const chips = box("rail-swap-picker-chains", { display: "flex", flexWrap: "wrap", gap: "6px" });
    const list = box("rail-swap-picker-list", { display: "flex", flexDirection: "column", gap: "2px" });
    list.setAttribute("role", "listbox");
    css(pasteInput, { height: "44px", borderRadius: "var(--radius-lg)" });
    pasteInput.placeholder = "名前・記号・アドレスで探す";
    const finder = box("rail-swap-paste", { display: "flex", flexDirection: "column", gap: "8px" }, [pasteInput, list, hits, pasteButtons, pasteNote]);
    picker.append(line([pickerTitle, closeButton]), chips, finder);
    const sideChain = () => (pickerSide === "in" ? fromId : Number(toChain.value));
    const renderPicker = () => {
      if (!pickerSide) return;
      const id = sideChain(), chainSelect = pickerSide === "in" ? fromChain : toChain, tokenSelect = pickerSide === "in" ? tokenIn : tokenOut;
      pickerTitle.textContent = pickerSide === "in" ? "売るトークン" : "買うトークン";
      chips.replaceChildren(...model.chains.map((cid) => {
        const chip = document.createElement("button"); chip.type = "button"; chip.className = "btn btn-secondary rail-swap-chain-chip";
        css(chip, { display: "inline-flex", alignItems: "center", gap: "6px", height: "32px", minHeight: "0", padding: "0 10px 0 4px", borderRadius: "var(--ds-radius-pill)", background: cid === id ? "var(--selected)" : "" });
        chip.setAttribute("aria-pressed", String(cid === id));
        chip.append(logoMark(document, chainLogo(cid), CHAIN_NAMES[cid], 22), text(document, "span", "", CHAIN_NAMES[cid] ?? String(cid)));
        chip.onclick = () => { if (cid === sideChain()) return; chainSelect.value = String(cid); chainSelect.dispatchEvent(new document.defaultView.Event("change")); renderPicker(); showHits(); };
        return chip;
      }));
      const q = pasteInput.value.trim().toLowerCase();
      const own = (pickerSide === "in" ? sendable(id) : allTokens(id)).filter((t) => !q || String(t.symbol).toLowerCase().includes(q) || t.address.includes(q));
      list.replaceChildren(...own.map((t) => {
        const row = document.createElement("button"); row.type = "button"; row.className = "rail-swap-picker-token";
        row.setAttribute("role", "option"); row.setAttribute("aria-selected", String(t.address === tokenSelect.value));
        css(row, { display: "flex", alignItems: "center", gap: "12px", width: "100%", padding: "8px", border: "0", borderRadius: "var(--radius-md)", background: t.address === tokenSelect.value ? "var(--selected)" : "transparent", color: "var(--text)", textAlign: "left", cursor: "pointer" });
        const names = box("", { display: "flex", flexDirection: "column", minWidth: "0" }, [text(document, "strong", "", t.pasted ? `⚠ ${t.symbol}` : t.symbol), caption(t.address === r.NATIVE_TOKEN ? `${CHAIN_NAMES[id]} の通貨` : `${t.address.slice(0, 6)}…${t.address.slice(-4)}`)]);
        row.append(tokenMark(id, t, 32), names);
        row.onclick = () => { tokenSelect.value = t.address; tokenSelect.dispatchEvent(new document.defaultView.Event("change")); closePicker(); };
        return row;
      }));
    };
    function openPicker(side) {
      if (busy) return;
      pickerSide = side; pasteInput.value = ""; hits.replaceChildren(); pasteNote.textContent = ""; pasteButtons.hidden = true;
      addIn.hidden = side !== "in"; addOut.hidden = side !== "out";
      renderPicker();
      css(card, { minHeight: "520px" }); picker.style.display = "flex";
      pasteInput.focus();
    }
    function closePicker() {
      if (!pickerSide) return;
      const side = pickerSide;
      pickerSide = null; addIn.hidden = addOut.hidden = false; picker.style.display = "none"; card.style.minHeight = "";
      (side === "in" ? sellToken : buyToken).focus();
    }
    closeButton.onclick = closePicker;
    picker.addEventListener("keydown", (event) => { if (event.key === "Escape") closePicker(); });
    pasteInput.addEventListener("input", renderPicker);
    card.append(picker);
    refreshMarks();
    showOut();

    const before = [resumeRow, unverified, selects, card];
    const after = [splitNote, impactWarning, warning, searchButton, runButton, progress];
    if (!wide) {
      element.append(...before, ...after, results, chart.element);
      return;
    }
    // 中央の広い画面：左に交換のカード、右にチャートと経路の一覧。狭ければ1列に折り返す。
    const column = (className, children) => box(className, { display: "flex", flexDirection: "column", gap: "8px", minWidth: "0" }, children);
    const left = column("rail-swap-inputs", [...before, ...after]);
    const right = column("rail-swap-outcome", [chart.element, results]);
    css(element, { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: "24px", alignItems: "start" });
    element.replaceChildren(left, right);
  }

  void start();
  return { element };
}
