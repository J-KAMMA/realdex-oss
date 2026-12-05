// 交換欄のチャート（RealDEX、2026-12-03 所有者依頼）。
//
// 値段は、この端末から公開RPCを2つ読み、両方が同じ答えを返したプールの取引記録（Swap）だけで作る。
// 運営者のサーバー・外部の価格APIは使わない。表示だけで、取引には使わない。
// 開いたときだけ読む（RPCの負荷を勝手にかけない）。

const SVG = "http://www.w3.org/2000/svg";
const WIDTH = 300, HEIGHT = 120, PAD = 4;  // HEIGHT は右列の既定。中央の広い画面は height で大きくする。
const CACHE_MS = 60_000;

const DB_NAME = "hub.realdex-chart", DB_STORE = "records";

/**
 * 端末の中だけに取引記録を貯める（IndexedDB）。開くたびに前回からの差分だけを読む。
 * 使えないとき（プライベート状態・容量切れ）は null を返し、チャートは毎回読み直す。
 */
export function createIdbChartStore(indexedDB) {
  if (!indexedDB) return null;
  let opened = null;
  const db = () => (opened ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(DB_STORE)) req.result.createObjectStore(DB_STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { opened = null; reject(req.error); };
  }));
  const run = async (mode, op) => { const d = await db(); return new Promise((resolve, reject) => { const tx = d.transaction(DB_STORE, mode); const req = op(tx.objectStore(DB_STORE)); tx.oncomplete = () => resolve(req.result); tx.onerror = tx.onabort = () => reject(tx.error); }); };
  return {
    get: async (key) => { const v = await run("readonly", (s) => s.get(key)); return typeof v === "string" ? v : null; },
    set: (key, value) => run("readwrite", (s) => s.put(value, key)).then(() => undefined),
    keys: async () => (await run("readonly", (s) => s.getAllKeys())).map(String),
    delete: (key) => run("readwrite", (s) => s.delete(key)).then(() => undefined),
  };
}

const text = (document, tag, className, value) => { const node = document.createElement(tag); if (className) node.className = className; node.textContent = value; return node; };

/** 値段の桁：大きいものは区切り、小さいものは有効数字4桁。 */
export function formatPrice(value) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  if (value >= 1000) return Math.round(value).toLocaleString("en-US");
  if (value >= 1) return value.toFixed(value >= 100 ? 1 : 2);
  return value.toPrecision(4);
}

/** 期間の短い表記。 */
export function spanLabel(seconds) {
  if (seconds < 5400) return `${Math.max(1, Math.round(seconds / 60))}分`;
  if (seconds < 2 * 86400) return `${Math.round(seconds / 3600)}時間`;
  return `${Math.round(seconds / 86400)}日`;
}

/**
 * ローソク足のSVG。色は意味のトークン（上げ=positive、下げ=danger）だけを使う。
 * line=true は区間ごとの平均値（プールの価格記録 observe）で、高値・安値がないので線で描く。
 */
export function chartSvg(document, candles, { line = false, height = HEIGHT } = {}) {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", `0 0 ${WIDTH} ${height}`);
  svg.setAttribute("preserveAspectRatio", "none");
  svg.setAttribute("role", "img");
  svg.style.width = "100%";
  svg.style.height = `${height}px`;
  svg.style.display = "block";
  if (!candles.length) return svg;
  let lo = Infinity, hi = -Infinity;
  for (const c of candles) { lo = Math.min(lo, c.low); hi = Math.max(hi, c.high); }
  if (hi === lo) { hi *= 1.001; lo *= 0.999; }
  const y = (v) => PAD + (height - 2 * PAD) * (1 - (v - lo) / (hi - lo));
  const step = WIDTH / candles.length;
  if (line) {
    const path = document.createElementNS(SVG, "polyline");
    path.setAttribute("points", candles.map((c, i) => `${(step * i + step / 2).toFixed(2)},${y(c.close).toFixed(2)}`).join(" "));
    path.setAttribute("fill", "none");
    path.setAttribute("vector-effect", "non-scaling-stroke");
    path.style.stroke = candles.at(-1).close >= candles[0].open ? "var(--positive)" : "var(--danger)";
    path.style.strokeWidth = "1.5";
    svg.append(path);
    return svg;
  }
  const body = Math.max(1, Math.min(8, step * 0.6));
  for (const [i, c] of candles.entries()) {
    const up = c.close >= c.open;
    const color = up ? "var(--positive)" : "var(--danger)";
    const x = step * i + step / 2;
    const wick = document.createElementNS(SVG, "line");
    wick.setAttribute("x1", String(x)); wick.setAttribute("x2", String(x));
    wick.setAttribute("y1", String(y(c.high))); wick.setAttribute("y2", String(y(c.low)));
    wick.setAttribute("vector-effect", "non-scaling-stroke");
    wick.style.stroke = color;
    const rect = document.createElementNS(SVG, "rect");
    const top = y(Math.max(c.open, c.close)), bottom = y(Math.min(c.open, c.close));
    rect.setAttribute("x", String(x - body / 2)); rect.setAttribute("width", String(body));
    rect.setAttribute("y", String(top)); rect.setAttribute("height", String(Math.max(1, bottom - top)));
    rect.style.fill = color;
    svg.append(wick, rect);
  }
  return svg;
}

/**
 * チャート欄。pair() が今の組（同じチェーンの2トークン）か null を返す。
 * r は RealDEX 本体（findChartPool・readPairChart）、rpcsOf はそのチェーンの公開RPC。
 */
export function createSwapChart({ document, r, v3Venues, rpcsOf, describeError = String, store = null, height = HEIGHT, open = false }) {
  const element = document.createElement("details");
  element.open = open;
  element.className = "rail-swap-chart";
  const summary = text(document, "summary", "", "チャート");
  const head = document.createElement("div");
  head.className = "rail-swap-chart-head";
  // 並びだけ CSSOM で付ける（desktop-shell.css は Hub 側の持ち物）。色は付けない。
  Object.assign(head.style, { display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: "8px", marginTop: "6px" });
  const pairName = text(document, "span", "rail-swap-chart-pair", "");
  const price = text(document, "strong", "rail-swap-chart-price", "");
  head.append(pairName, price);
  const plot = document.createElement("div");
  plot.className = "rail-swap-chart-plot";
  const foot = text(document, "p", "wallet-note rail-swap-chart-foot", "");
  foot.setAttribute("role", "status");
  element.append(summary, head, plot, foot);

  let current = null, seq = 0, timer = null, pruned = false;
  const cache = new Map();

  const show = (p, chart) => {
    pairName.textContent = `${p.base.symbol}/${p.quote.symbol}`;
    price.textContent = formatPrice(chart.lastPrice ?? chart.candles.at(-1)?.close ?? NaN);
    const oracle = chart.source === "oracle";
    plot.replaceChildren(chartSvg(document, chart.candles, { line: oracle, height }));
    const fee = chart.pool.fee ? ` ${Number((chart.pool.fee / 10_000).toFixed(4))}%` : "";
    const kept = chart.stored ? ` · この端末に記録${chart.gaps ? `（欠け${chart.gaps}か所）` : ""}` : "";
    // 記録があるとき trades は今回増えた分だけなので、件数は出さない。
    foot.textContent = (oracle ? `${chart.pool.venue}${fee} · 直近${spanLabel(chart.toTime - chart.fromTime)} · 平均` : chart.stored ? `${chart.pool.venue}${fee} · 直近${spanLabel(chart.toTime - chart.fromTime)}` : chart.trades ? `${chart.pool.venue}${fee} · 直近${spanLabel(chart.toTime - chart.fromTime)} · ${chart.trades}件` : `${chart.pool.venue}${fee} · 直近${spanLabel(chart.toTime - chart.fromTime)}の取引なし`) + kept;
  };

  async function load() {
    const p = current;
    const mine = ++seq;
    if (!p) { pairName.textContent = price.textContent = ""; plot.replaceChildren(); foot.textContent = "同じネットワークの2つを選ぶと出ます"; return; }
    const key = `${p.chainId}|${p.base.address}|${p.quote.address}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) { show(p, hit.chart); return; }
    pairName.textContent = `${p.base.symbol}/${p.quote.symbol}`;
    price.textContent = "";
    plot.replaceChildren();
    foot.textContent = "読んでいます…";
    try {
      const endpoints = rpcsOf(p.chainId);
      const pool = await r.findChartPool({ chainId: p.chainId, endpoints, tokenA: p.base.address, tokenB: p.quote.address, v3Venues });
      if (mine !== seq) return;
      if (!pool) { foot.textContent = "この組のプールが見つかりません"; return; }
      const chart = await r.readPairChart({ endpoints, pool, base: p.base, quote: p.quote, ...(store ? { store } : {}) });
      if (store && chart.stored && !pruned) { pruned = true; void r.pruneChartStore?.(store).catch(() => {}); }
      if (mine !== seq) return;
      cache.set(key, { at: Date.now(), chart });
      show(p, chart);
    } catch (error) { if (mine === seq) foot.textContent = `読めませんでした。${describeError(error)}`; }
  }

  element.addEventListener("toggle", () => { if (element.open) void load(); });

  return {
    element,
    /** 組が変わったとき。開いているときだけ、少し待ってから読み直す。 */
    setPair(next) {
      const same = current && next && current.chainId === next.chainId && current.base.address === next.base.address && current.quote.address === next.quote.address;
      current = next;
      if (same || !element.open) return;
      clearTimeout(timer);
      timer = setTimeout(() => void load(), 400);
    },
  };
}
