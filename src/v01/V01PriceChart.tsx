import { useEffect, useMemo, useRef, useState } from "react";
import { toCandles, type V01Candle, type V01Market } from "./price-history";

const INTERVALS = [["1分", 60], ["15分", 900], ["1時間", 3_600], ["4時間", 14_400], ["1日", 86_400]] as const;
const HEIGHT = 440, AXIS_W = 72, AXIS_H = 26, PAD_T = 12, VOL_RATIO = 0.2;

const fmt = (value: number) => {
  if (!Number.isFinite(value)) return "—";
  const digits = value >= 1000 ? 2 : value >= 1 ? 4 : 6;
  return value.toLocaleString("ja-JP", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};
const clock = (time: number, interval: number) => {
  const d = new Date(time * 1000);
  return interval >= 86_400 ? `${d.getMonth() + 1}/${d.getDate()}` : `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
function ticks(min: number, max: number, count: number): number[] {
  const span = max - min || Math.abs(max) || 1, raw = span / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + step * 1e-9; v += step) out.push(v);
  return out;
}

export type ChartMarketTab = { id: string; label: string; base: string; quote: string; sub: string; readOnly: boolean };

export function V01PriceChart(props: { market?: V01Market; state: "idle" | "loading" | "ready" | "error"; onRefresh: () => void; canRefresh: boolean;
  tabs: ChartMarketTab[]; selected: string; onSelect: (id: string) => void; onLoadList: () => void; onLoadExample?: () => void; listError?: string; bridgeOpen?: boolean; onBridge?: () => void; crossOpen?: boolean; onCross?: () => void }) {
  const { market, state } = props;
  const tab = props.tabs.find(t => t.id === props.selected) ?? props.tabs[0];
  const [interval, setInterval_] = useState(900);
  const [hover, setHover] = useState<number | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const measure = () => { if (el.clientWidth > 0) setWidth(Math.max(280, Math.floor(el.clientWidth))); };
    measure();
    // Layout may not be settled at mount; re-measure shortly after as well.
    const timers = [50, 300, 1000].map(ms => setTimeout(measure, ms));
    window.addEventListener("resize", measure);
    const ro = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    ro?.observe(el);
    return () => { timers.forEach(clearTimeout); window.removeEventListener("resize", measure); ro?.disconnect(); };
  }, []);

  const candles = useMemo(() => market ? toCandles(market.trades, interval) : [], [market, interval]);
  const last = market?.lastPrice ?? candles[candles.length - 1]?.close ?? null;
  const first = candles[0]?.open;
  const change = last !== null && first ? (last - first) / first : null;
  const shown: V01Candle | undefined = hover !== null ? candles[hover] : candles[candles.length - 1];

  const plotW = width - AXIS_W, plotH = HEIGHT - AXIS_H - PAD_T, priceH = plotH * (1 - VOL_RATIO);
  const view = useMemo(() => {
    const prices = candles.flatMap(c => [c.high, c.low]).concat(last !== null ? [last] : []);
    if (!prices.length) return null;
    let lo = Math.min(...prices), hi = Math.max(...prices);
    const padding = (hi - lo || hi * 0.02 || 1) * 0.08; lo -= padding; hi += padding;
    const slot = candles.length ? Math.min(24, Math.max(4, plotW / Math.max(candles.length, 30))) : 8;
    const maxVol = Math.max(...candles.map(c => c.volume), 1e-18);
    return { lo, hi, slot, maxVol, y: (p: number) => PAD_T + (hi - p) / (hi - lo) * priceH, x: (i: number) => plotW - (candles.length - i - 0.5) * slot };
  }, [candles, last, plotW, priceH]);

  const empty = state === "idle" ? "⌁ 公開RPCを2つ入れて ↻" : state === "loading" ? "… 読み込み中" : state === "error" ? "✕ 2つのRPCから一致する記録を読めません" : !candles.length && last === null ? "○ 取引なし" : "";

  return <section className="v01-chart" aria-label={`${tab.base}/${tab.quote} 価格チャート`}>
    {props.tabs.length > 0 && <div className="v01-markets" role="tablist" aria-label="市場">{props.tabs.map(t =>
      <button key={t.id} type="button" role="tab" aria-selected={t.id === tab.id} title={t.label} onClick={() => props.onSelect(t.id)}>{t.base}/{t.quote}<small> {t.sub}{t.readOnly ? " · 表示のみ" : ""}</small></button>)}
      {props.onCross && <button type="button" className="v01-addlist" aria-pressed={!!props.crossOpen} title="チェーンをまたいで最適な交換とブリッジ" onClick={props.onCross}>⇉ 最適</button>}
      {props.onBridge && <button type="button" className="v01-addlist" aria-pressed={!!props.bridgeOpen} title="USDC をチェーン間で移す（Circle CCTP）" onClick={props.onBridge}>⇆ ブリッジ</button>}
      <button type="button" className="v01-addlist" title="市場の一覧（JSON）を読み込む" aria-label="市場の一覧を読み込む" onClick={props.onLoadList}>＋</button>
      {props.onLoadExample && <button type="button" className="v01-addlist" title="同梱の例（Base の Uniswap V2）を読み込む" onClick={props.onLoadExample}>例</button>}
      {props.listError && <span className="v01-down" role="alert">{props.listError}</span>}</div>}
    <div className="v01-chart-bar">
      <strong className="v01-pair" title={tab.label}>{tab.base}<span>/</span>{tab.quote}</strong>
      <span className="v01-last">{last !== null ? fmt(last) : "—"}</span>
      {change !== null && <span className={change >= 0 ? "v01-up" : "v01-down"}>{change >= 0 ? "+" : ""}{(change * 100).toFixed(2)}%</span>}
      <span className="v01-intervals" role="group" aria-label="足の長さ">{INTERVALS.map(([label, seconds]) =>
        <button key={seconds} type="button" aria-pressed={interval === seconds} onClick={() => { setInterval_(seconds); setHover(null); }}>{label}</button>)}</span>
      <button type="button" className="v01-refresh" title="再読み込み" aria-label="チャートを再読み込み" disabled={!props.canRefresh || state === "loading"} onClick={props.onRefresh}>↻</button>
    </div>
    <div className="v01-ohlc" aria-live="off">{shown ? <>
      <span>始 <b>{fmt(shown.open)}</b></span><span>高 <b>{fmt(shown.high)}</b></span><span>安 <b>{fmt(shown.low)}</b></span>
      <span>終 <b className={shown.close >= shown.open ? "v01-up" : "v01-down"}>{fmt(shown.close)}</b></span><span>量 <b>{fmt(shown.volume)}</b> {tab.base}</span></> : <span>{tab.quote} / {tab.base} · {market?.historyUnavailable ? "履歴はRPCが出さないため現在値のみ · " : market ? `直近${Math.max(1, Math.round((market.head - market.fromBlock) * 2 / 3600))}時間 · ` : ""}2つのRPCで一致した記録だけ</span>}</div>
    <div className="v01-chart-box" ref={box}>
      <svg width={width} height={HEIGHT} role="img" aria-label={empty || `ローソク足 ${candles.length}本`} onMouseLeave={() => setHover(null)}
        onMouseMove={e => { if (!view || !candles.length) return; const x = e.clientX - e.currentTarget.getBoundingClientRect().left; const i = Math.round((x - plotW) / view.slot + candles.length - 0.5); setHover(i >= 0 && i < candles.length ? i : null); }}>
        <rect className="v01-plot-bg" x={0} y={0} width={plotW} height={HEIGHT - AXIS_H} />
        {view && ticks(view.lo, view.hi, 6).map(p => <g key={p}><line className="v01-grid" x1={0} x2={plotW} y1={view.y(p)} y2={view.y(p)} /><text className="v01-axis" x={plotW + 8} y={view.y(p) + 4}>{fmt(p)}</text></g>)}
        {view && candles.map((c, i) => {
          if (i % Math.max(1, Math.round(90 / view.slot)) !== 0 || view.x(i) < 24 || view.x(i) > plotW - 24) return null;
          return <g key={"t" + c.time}><line className="v01-grid" x1={view.x(i)} x2={view.x(i)} y1={PAD_T} y2={HEIGHT - AXIS_H} /><text className="v01-axis" x={view.x(i)} y={HEIGHT - 8} textAnchor="middle">{clock(c.time, interval)}</text></g>;
        })}
        {view && candles.map((c, i) => {
          const x = view.x(i), up = c.close >= c.open, body = Math.max(1, Math.abs(view.y(c.open) - view.y(c.close))), w = Math.max(1, view.slot * 0.7);
          const vh = c.volume / view.maxVol * plotH * VOL_RATIO * 0.9;
          return <g key={c.time} className={up ? "v01-c-up" : "v01-c-down"}>
            <rect className="v01-vol" x={x - w / 2} y={HEIGHT - AXIS_H - vh} width={w} height={vh} />
            <line x1={x} x2={x} y1={view.y(c.high)} y2={view.y(c.low)} />
            <rect x={x - w / 2} y={Math.min(view.y(c.open), view.y(c.close))} width={w} height={body} />
          </g>;
        })}
        {view && last !== null && <g className="v01-lastline"><line x1={0} x2={plotW} y1={view.y(last)} y2={view.y(last)} /><rect x={plotW} y={view.y(last) - 10} width={AXIS_W} height={20} rx={3} /><text x={plotW + 8} y={view.y(last) + 4}>{fmt(last)}</text></g>}
        {view && hover !== null && <line className="v01-cross" x1={view.x(hover)} x2={view.x(hover)} y1={PAD_T} y2={HEIGHT - AXIS_H} />}
        <line className="v01-axis-line" x1={plotW} x2={plotW} y1={0} y2={HEIGHT - AXIS_H} />
        <line className="v01-axis-line" x1={0} x2={width} y1={HEIGHT - AXIS_H} y2={HEIGHT - AXIS_H} />
      </svg>
      {empty && <p className="v01-chart-empty" role="status">{empty}</p>}
    </div>
  </section>;
}
