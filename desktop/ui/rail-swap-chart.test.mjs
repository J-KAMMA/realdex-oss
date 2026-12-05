import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { chartSvg, createIdbChartStore, createSwapChart, formatPrice, spanLabel } from './rail-swap-chart.mjs';
const { JSDOM } = createRequire(new URL('../package.json', import.meta.url))('jsdom');

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const doc = () => new JSDOM('<body></body>', { pretendToBeVisual: true }).window.document;
const WETH = { symbol: 'WETH', address: '0x4200000000000000000000000000000000000006', decimals: 18 };
const USDC = { symbol: 'USDC', address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6 };
const POOL = { chainId: 8453, address: '0xd0b53d9277642d899df5c87a3966a349a798f224', token0: WETH.address, token1: USDC.address, fee: 500, venue: 'Uniswap V3' };
const CANDLES = [
  { time: 0, open: 3000, high: 3010, low: 2990, close: 3005, volume: 1 },
  { time: 3600, open: 3005, high: 3006, low: 2950, close: 2960, volume: 2 },
];

test('prices and spans read short', () => {
  assert.equal(formatPrice(3512.44), '3,512');
  assert.equal(formatPrice(12.345), '12.35');
  assert.equal(formatPrice(0.000123456), '0.0001235');
  assert.equal(formatPrice(0), '—');
  assert.equal(formatPrice(NaN), '—');
  assert.equal(spanLabel(1800), '30分');
  assert.equal(spanLabel(4 * 3600), '4時間');
  assert.equal(spanLabel(8 * 86400), '8日');
});

test('each candle is a wick and a body, coloured only by semantic tokens', () => {
  const svg = chartSvg(doc(), CANDLES);
  const lines = svg.querySelectorAll('line'), rects = svg.querySelectorAll('rect');
  assert.equal(lines.length, 2);
  assert.equal(rects.length, 2);
  assert.equal(rects[0].style.fill, 'var(--positive)');
  assert.equal(rects[1].style.fill, 'var(--danger)');
  for (const node of [...lines, ...rects]) assert.doesNotMatch(node.outerHTML, /#[0-9a-f]{3,6}|rgb\(/i);
  assert.equal(chartSvg(doc(), []).children.length, 0);
});

test('oracle averages are drawn as one line, not as candles', async () => {
  const svg = chartSvg(doc(), CANDLES, { line: true });
  assert.equal(svg.querySelectorAll('rect').length, 0);
  const line = svg.querySelector('polyline');
  assert.equal(line.getAttribute('points').split(' ').length, 2);
  assert.equal(line.style.stroke, 'var(--danger)');
  const s = setup({ findChartPool: async () => POOL, readPairChart: async () => ({ pool: POOL, source: 'oracle', candles: CANDLES, intervalSeconds: 3600, fromTime: 0, toTime: 24 * 3600, lastPrice: 2960, trades: 0 }) });
  s.chart.setPair({ chainId: 8453, base: WETH, quote: USDC });
  s.open(); await flush(); await flush();
  assert.equal(s.foot(), 'Uniswap V3 0.05% · 直近24時間 · 平均');
  assert.equal(s.chart.element.querySelectorAll('polyline').length, 1);
});

function setup(r, extra = {}) {
  const document = doc();
  const reads = [];
  const chart = createSwapChart({ document, r, v3Venues: [], rpcsOf: (id) => { reads.push(id); return ['https://a.example/', 'https://b.example/']; }, describeError: (e) => e.message, ...extra });
  document.body.append(chart.element);
  const open = () => { chart.element.open = true; chart.element.dispatchEvent(new document.defaultView.Event('toggle')); };
  return { chart, open, reads, foot: () => chart.element.querySelector('.rail-swap-chart-foot').textContent, price: () => chart.element.querySelector('.rail-swap-chart-price').textContent };
}

test('nothing is read until the chart is opened, then the pair is drawn from the agreed pool', async () => {
  let calls = 0;
  const r = { findChartPool: async () => { calls++; return POOL; }, readPairChart: async (q) => { assert.equal(q.base.address, WETH.address); return { pool: POOL, candles: CANDLES, intervalSeconds: 3600, fromTime: 0, toTime: 4 * 3600, lastPrice: 2961.5, trades: 7 }; } };
  const s = setup(r);
  s.chart.setPair({ chainId: 8453, base: WETH, quote: USDC });
  await flush();
  assert.equal(calls, 0, 'closed: no RPC load');
  s.open();
  await flush(); await flush();
  assert.equal(s.price(), '2,962');
  assert.equal(s.foot(), 'Uniswap V3 0.05% · 直近4時間 · 7件');
  assert.equal(s.chart.element.querySelectorAll('rect').length, 2);
  s.chart.element.open = false; s.open();
  await flush();
  assert.equal(calls, 1, 'reopening within a minute uses the cached chart');
});

test('no pair, no pool and a failed read each say so briefly', async () => {
  const s = setup({ findChartPool: async () => null, readPairChart: async () => assert.fail('not reached') });
  s.chart.setPair(null);
  s.open(); await flush();
  assert.match(s.foot(), /同じネットワーク/);
  s.chart.setPair({ chainId: 8453, base: WETH, quote: USDC });
  s.open(); await flush(); await flush();
  assert.equal(s.foot(), 'この組のプールが見つかりません');
  const f = setup({ findChartPool: async () => { throw new Error('V01_PRICE_RPC_DIVERGENCE'); } });
  f.chart.setPair({ chainId: 8453, base: WETH, quote: USDC });
  f.open(); await flush(); await flush();
  assert.equal(f.foot(), '読めませんでした。V01_PRICE_RPC_DIVERGENCE');
});

test('a slow answer for an old pair never overwrites the newer pair', async () => {
  let release;
  const slow = new Promise((resolve) => { release = resolve; });
  let n = 0;
  const r = {
    findChartPool: async () => POOL,
    readPairChart: async (q) => { n++; if (n === 1) await slow; return { pool: POOL, candles: CANDLES, intervalSeconds: 3600, fromTime: 0, toTime: 3600, lastPrice: q.base.symbol === 'WETH' ? 3000 : 0.5, trades: 1 }; },
  };
  const s = setup(r);
  s.chart.setPair({ chainId: 8453, base: WETH, quote: USDC });
  s.open(); await flush();
  s.chart.element.open = true;
  s.chart.setPair({ chainId: 8453, base: USDC, quote: WETH });
  await new Promise((resolve) => setTimeout(resolve, 450));
  await flush(); await flush();
  release(); await flush(); await flush();
  assert.equal(s.price(), '0.5000');
});

test('with a device store the read goes through it, the foot says so, and old records are pruned once', async () => {
  const store = { get: async () => null, set: async () => {} };
  let given = null, prunes = 0;
  const r = { findChartPool: async () => POOL, pruneChartStore: async (s) => { assert.equal(s, store); prunes++; return 0; }, readPairChart: async (q) => { given = q.store; return { pool: POOL, source: 'trades', candles: CANDLES, intervalSeconds: 3600, fromTime: 0, toTime: 8 * 3600, lastPrice: 2960, trades: 1, gaps: 2, stored: true }; } };
  const s = setup(r, { store });
  s.chart.setPair({ chainId: 8453, base: WETH, quote: USDC });
  s.open(); await flush(); await flush();
  assert.equal(given, store);
  assert.equal(s.foot(), 'Uniswap V3 0.05% · 直近8時間 · この端末に記録（欠け2か所）');
  s.chart.setPair({ chainId: 8453, base: USDC, quote: WETH });
  await new Promise((resolve) => setTimeout(resolve, 450)); await flush(); await flush();
  assert.equal(prunes, 1);
});

test('the IndexedDB store is absent without IndexedDB', () => {
  assert.equal(createIdbChartStore(undefined), null);
});

test('the chart height can be raised for the wide centre view; the rail keeps 120px', () => {
  const tall = chartSvg(doc(), CANDLES, { height: 260 });
  assert.equal(tall.getAttribute('viewBox'), '0 0 300 260');
  assert.equal(tall.style.height, '260px');
  for (const rect of tall.querySelectorAll('rect')) assert.ok(Number(rect.getAttribute('y')) <= 256);
  assert.equal(chartSvg(doc(), CANDLES).style.height, '120px');
});
