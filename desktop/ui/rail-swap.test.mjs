import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createRailSwap, installRealdexFetch, swapModel, SWAP_CHAIN_IDS, SEARCH_SOFT_MS } from './rail-swap.mjs';
import hosts from './realdex-hosts.mjs';
const { JSDOM } = createRequire(new URL('../package.json', import.meta.url))('jsdom');

const ADDRESS = '0x1111111111111111111111111111111111111111';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test('the fetch shim sends only listed hosts through realdex_fetch, and keeps every other request as it was', async () => {
  const calls = [], passed = [];
  const win = { fetch: async (input) => { passed.push(String(input)); return new Response('x'); } };
  const invoke = async (name, args) => { calls.push([name, args]); return { status: 429, body: '{}' }; };
  await installRealdexFetch(win, invoke, async () => hosts);
  const rpc = hosts.rpc[0];
  const res = await win.fetch(rpc, { method: 'POST', body: '{"jsonrpc":"2.0"}' });
  assert.equal(res.status, 429);
  assert.deepEqual(calls[0], ['realdex_fetch', { method: 'POST', url: rpc, body: '{"jsonrpc":"2.0"}' }]);
  await win.fetch('https://aggregator-api.kyberswap.com/base/api/v1/routes?tokenIn=0x1');
  assert.equal(calls[1][1].method, 'GET');
  assert.equal(calls[1][1].body, null);
  await win.fetch(rpc + 'x', { method: 'POST', body: '{}' });
  await win.fetch('https://example.com/');
  await win.fetch(rpc);
  assert.equal(calls.length, 2, 'a near-miss URL, another host and a GET to an RPC host are not sent through Rust');
  assert.equal(passed.length, 3);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(win.fetch(rpc, { method: 'POST', body: '{}', signal: controller.signal }), { name: 'AbortError' });
});

test('the host list holds only https RPC URLs and the four GET prefixes', () => {
  assert.ok(hosts.rpc.length > 10);
  for (const url of hosts.rpc) assert.match(url, /^https:\/\/[a-z0-9.-]+(\/[A-Za-z0-9._~/-]*)?$/);
  assert.deepEqual(hosts.get, ['https://app.across.to/api/', 'https://iris-api.circle.com/', 'https://iris-api-sandbox.circle.com/', 'https://aggregator-api.kyberswap.com/']);
});

test('the model offers only chains the device wallet signs on, with USDC on each', async () => {
  const r = await import('./realdex.mjs');
  const m = swapModel(r);
  assert.ok(m.chains.length >= 4);
  for (const id of [130, 480, 59144, 57073, 100]) assert.ok(m.chains.includes(id), `new chain ${id}`);
  for (const id of m.chains) {
    assert.ok(SWAP_CHAIN_IDS.includes(id));
    if ([1, 10, 137, 8453, 42161, 43114].includes(id)) assert.ok(m.tokens(id).some((t) => t.symbol === 'USDC'), `USDC on ${id}`);
  }
  const q = m.input({ fromChainId: 8453, toChainId: 42161, tokenIn: m.tokens(8453)[0].address, tokenOut: m.tokens(42161)[0].address, amountIn: 1n, hinted: true }, ADDRESS);
  assert.equal(q.account, ADDRESS);
  assert.equal(q.recipient, ADDRESS);
  assert.equal(q.slippageBps, 50);
  assert.equal(typeof q.routeHints, 'function');
  assert.ok(q.v4Venues.length >= 4 && q.v4Venues.every((v) => v.label.startsWith('Uniswap V4')), 'Uniswap V4 is searched');
});

function fixture({ chainId = 8453, plan, pasted, run, book, planFor, wide = false } = {}) {
  const dom = new JSDOM('<body></body>', { pretendToBeVisual: true, url: 'http://tauri.localhost/' });
  const { document } = dom.window;
  const sent = [];
  const invoke = async (name, args) => { sent.push([name, args]); if (name === 'wallet_status') return { chainId }; return '0xabc'; };
  const fake = async () => {
    const r = await import('./realdex.mjs');
    return {
      ...r,
      planCrosschain: planFor ?? (async () => plan),
      practicalCandidates: (p) => p,
      runCrosschain: run ?? (async ({ wallet, candidate, onStatus }) => { onStatus('send', { chainId: 8453, kind: 'swap' }); await wallet.send(8453, { to: '0x2222222222222222222222222222222222222222', data: '0x1234', value: 0n }); return { candidateId: candidate.id, steps: [] }; }),
      setStableReadStore: () => {},
      readPastedToken: async (id, rpcs, address) => { if (address === '0xbad') throw new Error('TOKEN_ADDRESS_INVALID'); if (!pasted) throw new Error('TOKEN_NOT_ERC20'); assert.ok(rpcs.length >= 2); return { chainId: id, address: address.toLowerCase(), decimals: 9, symbol: pasted }; },
    };
  };
  const swap = createRailSwap({ document, invoke, status: { address: ADDRESS, chainId, chainName: 'X' }, loadRealdex: fake, loadHosts: async () => hosts, wide, ...(book ? { loadTokens: async () => book } : {}) });
  document.body.append(swap.element);
  return { dom, document, sent, swap };
}
const until = async (check) => { for (let i = 0; i < 200 && !check(); i++) await flush(); assert.ok(check()); };

test('the wide centre layout puts the inputs on the left and a taller, open chart with the routes on the right; the rail keeps one column', async (t) => {
  const f = fixture({ wide: true });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const [left, right, extra] = f.swap.element.children;
  assert.equal(extra, undefined);
  assert.ok(left.classList.contains('rail-swap-inputs') && right.classList.contains('rail-swap-outcome'));
  assert.equal(f.swap.element.style.display, 'grid');
  assert.ok(left.querySelector('.rail-swap-search') && left.querySelectorAll('select').length === 4);
  const chart = right.querySelector('.rail-swap-chart');
  assert.ok(chart && chart.open, 'the chart starts open in the centre');
  assert.equal(chart, right.firstElementChild);
  assert.equal(f.swap.element.querySelector('.rail-wallet-label'), null, 'the centre view has its own heading');
  const g = fixture();
  t.after(() => g.dom.window.close());
  await until(() => g.swap.element.querySelector('.rail-swap-search'));
  assert.equal(g.swap.element.querySelector('.rail-swap-inputs'), null);
  assert.equal(g.swap.element.querySelector('.rail-swap-chart').open, false);
  assert.ok(g.swap.element.querySelector('.rail-wallet-label'));
});

test('the sending network is a choice: the wallet network when it can swap, otherwise Base', async (t) => {
  const f = fixture({ chainId: 80002 });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const [from] = f.swap.element.querySelectorAll('select');
  assert.equal(from.value, '8453');
  assert.deepEqual([...from.options].map((o) => Number(o.value)).every((id) => SWAP_CHAIN_IDS.includes(id)), true);
  const g = fixture({ chainId: 42161 });
  t.after(() => g.dom.window.close());
  await until(() => g.swap.element.querySelector('.rail-swap-search'));
  assert.equal(g.swap.element.querySelector('select').value, '42161');
});

test('picking another sending network keeps the same token symbol and clears the old routes', async (t) => {
  const f = fixture({ chainId: 8453 });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const [from, tokenIn] = f.swap.element.querySelectorAll('select');
  tokenIn.value = [...tokenIn.options].find((o) => o.textContent === 'USDC').value;
  from.value = '42161';
  from.dispatchEvent(new f.dom.window.Event('change'));
  assert.equal(tokenIn.selectedOptions[0].textContent, 'USDC');
  assert.equal(f.swap.element.querySelector('.rail-swap-run').hidden, true);
});

test('search shows the ranked routes, the unaudited warning appears before signing, and each signature goes through wallet_send_contract', async (t) => {
  const candidate = { id: 'swap:1', kind: 'swap', signatures: { total: 2 }, expectedOut: 1500000n, estimatedSeconds: 30 };
  const f = fixture({ plan: { request: {}, candidates: [candidate], rejections: [] } });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const search = f.swap.element.querySelector('.rail-swap-search');
  const run = f.swap.element.querySelector('.rail-swap-run');
  const warning = f.swap.element.querySelector('.rail-swap-warning');
  assert.ok(run.hidden && warning.hidden);
  f.swap.element.querySelector('input[inputmode="decimal"]').value = '1';
  search.click();
  await until(() => f.swap.element.querySelector('.rail-swap-candidate'));
  assert.match(f.swap.element.querySelector('.rail-swap-candidate').textContent, /★ 同じチェーンで交換 · 署名2回/);
  assert.ok(!run.hidden && !warning.hidden);
  assert.match(warning.textContent, /未監査/);
  run.click();
  await until(() => /完了しました/.test(f.swap.element.textContent));
  const send = f.sent.find(([name]) => name === 'wallet_send_contract');
  assert.deepEqual(send[1], { chainId: 8453, to: '0x2222222222222222222222222222222222222222', valueWei: '0x0', data: '0x1234', summary: '交換・ブリッジ：交換（Base）' });
});

test('a pasted token is read on two hosts, kept on the device, marked ⚠ and named with its address', async (t) => {
  const f = fixture({ chainId: 8453, pasted: 'PEPE' });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const input = f.swap.element.querySelector('.rail-swap-paste input');
  const [addIn] = f.swap.element.querySelectorAll('.rail-swap-add');
  input.value = '0x' + 'Ab'.repeat(20);
  addIn.click();
  await until(() => f.swap.element.querySelectorAll('select')[1].selectedOptions[0]?.textContent === '⚠ PEPE');
  const warn = f.swap.element.querySelector('.rail-swap-unverified');
  assert.equal(warn.hidden, false);
  assert.match(warn.textContent, /未確認/);
  assert.match(warn.textContent, new RegExp('0x' + 'ab'.repeat(20)));
  assert.match(f.dom.window.localStorage.getItem('hub.rail.realdex.pasted-tokens.v1'), /PEPE/);
});

test('a pasted address that is not a token on that network is refused with a note', async (t) => {
  const f = fixture({ chainId: 8453 });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  f.swap.element.querySelector('.rail-swap-paste input').value = '0x' + '12'.repeat(20);
  f.swap.element.querySelectorAll('.rail-swap-add')[1].click();
  await until(() => /読めませんでした/.test(f.swap.element.querySelector('.rail-swap-paste-note').textContent));
  assert.equal(f.swap.element.querySelector('.rail-swap-unverified').hidden, true);
});

test('the chain coin is offered first on the sending side only, and is planned as the native placeholder', async (t) => {
  const candidate = { id: 'swap:1', kind: 'swap', signatures: { total: 3 }, expectedOut: 1n, estimatedSeconds: 30 };
  const f = fixture({ chainId: 8453, plan: { request: {}, candidates: [candidate], rejections: [] } });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const [, tokenIn, , tokenOut] = f.swap.element.querySelectorAll('select');
  assert.equal(tokenIn.options[0].textContent, 'ETH');
  assert.equal(tokenIn.value, '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee');
  assert.ok(![...tokenOut.options].some((o) => o.value === '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'));
});

test('switching the sending network to one without the same symbol selects its coin first', async (t) => {
  const f = fixture({ chainId: 43114 });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const [from, tokenIn] = f.swap.element.querySelectorAll('select');
  assert.equal(tokenIn.selectedOptions[0].textContent, 'AVAX');
  tokenIn.value = tokenIn.options[tokenIn.options.length - 1].value;
  const last = tokenIn.selectedOptions[0].textContent;
  from.value = '8453';
  from.dispatchEvent(new f.dom.window.Event('change'));
  const now = tokenIn.selectedOptions[0].textContent;
  assert.ok(now === last || now === 'ETH', now);
  if (now !== last) assert.equal(tokenIn.selectedIndex, 0);
});

test('a Uniswap V4 swap sends the runner its venues, and its Permit2 step is its own wallet_send_contract confirmation named in plain Japanese', async (t) => {
  const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';
  const candidate = { id: 'swap:1', kind: 'swap', signatures: { total: 3 }, expectedOut: 1500000n, estimatedSeconds: 30 };
  let seen;
  const run = async ({ wallet, candidate: c, onStatus, v4Venues }) => {
    seen = v4Venues;
    onStatus('approve', { chainId: 1, kind: 'swap' });
    await wallet.send(1, { to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data: '0x095ea7b3', value: 0n });
    await wallet.send(1, { to: PERMIT2, data: '0x87517c45', value: 0n });
    onStatus('send', { chainId: 1, kind: 'swap' });
    await wallet.send(1, { to: '0x66a9893cc07d91d95644aedd05d03f95e1dba8af', data: '0x3593564c', value: 0n });
    return { candidateId: c.id, steps: [] };
  };
  const f = fixture({ plan: { request: {}, candidates: [candidate], rejections: [] }, run });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  f.swap.element.querySelector('input[inputmode="decimal"]').value = '1';
  f.swap.element.querySelector('.rail-swap-search').click();
  await until(() => f.swap.element.querySelector('.rail-swap-candidate'));
  f.swap.element.querySelector('.rail-swap-run').click();
  await until(() => /完了しました/.test(f.swap.element.textContent));
  assert.ok(seen.length >= 4 && seen.some((v) => v.chainId === 1));
  const sends = f.sent.filter(([name]) => name === 'wallet_send_contract').map(([, args]) => args);
  assert.deepEqual(sends.map((a) => a.summary), ['交換・ブリッジ：交換（Ethereum）', '交換・ブリッジ：Permit2 の承認（Ethereum）', '交換・ブリッジ：交換（Ethereum）']);
  assert.equal(sends[1].to, PERMIT2);
  assert.equal(sends[1].valueWei, '0x0');
});

test('a 2-leg split shows its note and label before signing, then sends an exact approval and each leg through wallet_send_contract in order, each with its own summary', async (t) => {
  const ROUTER = '0x66a9893cc07d91d95644aedd05d03f95e1dba8af', ROUTER_B = '0x2626664c2603336e57b271c5c0b26f421741e481';
  const leg = (id, label, venueId) => ({ route: { id, label, kind: 'v3', planner: { venueId } }, amountIn: 500000n });
  const sourceRoute = { kind: 'xsplit', planner: { kind: 'xsplit', legs: [leg('a', 'Uniswap V3 0.05%', 'uni-v3'), leg('b', 'PancakeSwap V3 0.01%', 'pancake-v3')], partialFillPossible: true } };
  const candidate = { id: 'swap:xsplit', kind: 'swap', signatures: { total: 4 }, expectedOut: 1500000n, estimatedSeconds: 40, sourceRoute, partialFillPossible: true };
  const run = async ({ wallet, candidate: c, onStatus }) => {
    onStatus('approve', { chainId: 1, kind: 'swap' });
    await wallet.send(1, { to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data: '0x095ea7b3aa', value: 0n });
    onStatus('approve', { chainId: 1, kind: 'swap' });
    await wallet.send(1, { to: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', data: '0x095ea7b3bb', value: 0n });
    onStatus('send', { chainId: 1, kind: 'swap' });
    await wallet.send(1, { to: ROUTER, data: '0x3593564c01', value: 0n });
    onStatus('send', { chainId: 1, kind: 'swap' });
    await wallet.send(1, { to: ROUTER_B, data: '0x3593564c02', value: 0n });
    return { candidateId: c.id, steps: [] };
  };
  const f = fixture({ plan: { request: {}, candidates: [candidate], rejections: [] }, run });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  f.swap.element.querySelector('input[inputmode="decimal"]').value = '1';
  f.swap.element.querySelector('.rail-swap-search').click();
  await until(() => f.swap.element.querySelector('.rail-swap-candidate'));
  assert.match(f.swap.element.querySelector('.rail-swap-candidate-name').textContent, /分割 2経路（Uniswap V3 0\.05%・PancakeSwap V3 0\.01%）/);
  const note = f.swap.element.querySelector('.rail-swap-split-note');
  assert.equal(note.hidden, false);
  assert.match(note.textContent, /2本に分けて交換します（取引4回・各本に最低受取があります）/);
  assert.match(note.textContent, /途中で止まると、一部だけ交換済みになります/);
  f.swap.element.querySelector('.rail-swap-run').click();
  await until(() => /完了しました/.test(f.swap.element.textContent));
  const sends = f.sent.filter(([name]) => name === 'wallet_send_contract').map(([, args]) => args);
  assert.deepEqual(sends.map((a) => a.to.toLowerCase()), ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', ROUTER, ROUTER_B]);
  assert.deepEqual(sends.map((a) => a.data), ['0x095ea7b3aa', '0x095ea7b3bb', '0x3593564c01', '0x3593564c02']);
  assert.deepEqual(sends.map((a) => a.summary), ['交換・ブリッジ：取引所の承認（今回の数量だけ）（Ethereum）', '交換・ブリッジ：取引所の承認（今回の数量だけ）（Ethereum）', '交換・ブリッジ：分割交換 1/2本目（Ethereum）', '交換・ブリッジ：分割交換 2/2本目（Ethereum）']);
});

const BOOK = { tokens: [
  { chainId: 8453, address: '0x' + 'cd'.repeat(20), symbol: 'DEGEN', name: 'Degen', decimals: 9 },
  { chainId: 8453, address: '0x' + 'ef'.repeat(20), symbol: 'ODD', name: 'Odd decimals', decimals: 18 },
  { chainId: 42161, address: '0x' + '9a'.repeat(20), symbol: 'DEGEN', name: 'Degen on Arbitrum', decimals: 9 },
] };
const typeSearch = (f, value) => { const input = f.swap.element.querySelector('.rail-swap-paste input'); input.value = value; input.dispatchEvent(new f.dom.window.Event('input')); };

test('a token found by name is re-read on two hosts, kept without ⚠, and offered only on the side whose network has it', async (t) => {
  const f = fixture({ chainId: 8453, pasted: 'DEGEN', book: BOOK });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const [from, , to] = f.swap.element.querySelectorAll('select');
  to.value = '8453'; to.dispatchEvent(new f.dom.window.Event('change'));
  typeSearch(f, 'deg');
  const rows = f.swap.element.querySelectorAll('.rail-swap-hits [role="listitem"]');
  assert.equal(rows.length, 1, 'only the Base DEGEN while both sides are Base');
  assert.deepEqual([...rows[0].querySelectorAll('button')].map((b) => b.textContent), ['渡す', '受け取る']);
  assert.equal(f.swap.element.querySelector('.rail-swap-paste-buttons').hidden, true);
  rows[0].querySelector('button').click();
  await until(() => f.swap.element.querySelectorAll('select')[1].selectedOptions[0]?.textContent === 'DEGEN');
  assert.equal(f.swap.element.querySelector('.rail-swap-unverified').hidden, true);
  assert.match(f.dom.window.localStorage.getItem('hub.rail.realdex.picked-tokens.v1'), /cdcd/);
  assert.equal(from.value, '8453');
  to.value = '42161'; to.dispatchEvent(new f.dom.window.Event('change'));
  typeSearch(f, 'DEGEN');
  const split = [...f.swap.element.querySelectorAll('.rail-swap-hits [role="listitem"]')].map((r) => [...r.querySelectorAll('button')].map((b) => b.textContent).join());
  assert.deepEqual(split, ['渡す', '受け取る']);
});

test('a listed token whose real decimals differ from the list is refused', async (t) => {
  const f = fixture({ chainId: 8453, pasted: 'ODD', book: BOOK });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  typeSearch(f, 'odd');
  f.swap.element.querySelector('.rail-swap-hits button').click();
  await until(() => /桁が違う/.test(f.swap.element.querySelector('.rail-swap-paste-note').textContent));
  assert.equal(f.dom.window.localStorage.getItem('hub.rail.realdex.picked-tokens.v1'), null);
});

test('an address missing from the list falls back to the paste buttons; a miss by name says so', async (t) => {
  const f = fixture({ chainId: 8453, book: BOOK });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  typeSearch(f, '0x' + '12'.repeat(20));
  assert.equal(f.swap.element.querySelector('.rail-swap-paste-buttons').hidden, false);
  typeSearch(f, 'zzzz');
  assert.match(f.swap.element.querySelector('.rail-swap-paste-note').textContent, /一覧に見つかりません/);
});

test('flip swaps the two sides, the last pair comes back next time, and the balance offers 最大 for a token', async (t) => {
  const f = fixture({ chainId: 8453 });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  // after the sheet has wrapped fetch: answer the balance reads directly
  f.dom.window.fetch = async (url, init) => { const { method } = JSON.parse(init.body); return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: method === 'eth_call' ? '0x' + (2500000n).toString(16) : '0x0' })); };
  const [from, tokenIn, to, tokenOut] = f.swap.element.querySelectorAll('select');
  tokenIn.value = [...tokenIn.options].find((o) => o.textContent === 'USDC').value;
  tokenIn.dispatchEvent(new f.dom.window.Event('change'));
  await until(() => /残高 2.5 USDC/.test(f.swap.element.querySelector('.rail-swap-balance-text').textContent));
  const max = f.swap.element.querySelector('.rail-swap-max');
  assert.equal(max.hidden, false);
  max.click();
  assert.equal(f.swap.element.querySelector('input[inputmode="decimal"]').value, '2.5');
  const before = { from: from.value, to: to.value, out: tokenOut.value, in: tokenIn.value };
  f.swap.element.querySelector('.rail-swap-flip').click();
  assert.equal(from.value, before.to);
  assert.equal(to.value, before.from);
  assert.equal(tokenIn.value, before.out);
  assert.equal(tokenOut.value, before.in);
  const saved = JSON.parse(f.dom.window.localStorage.getItem('hub.rail.realdex.last-pair.v1'));
  assert.equal(String(saved.from), before.to);
});

test('typing an amount searches by itself after a pause', async (t) => {
  let plans = 0;
  const candidate = { id: 'swap:1', kind: 'swap', signatures: { total: 1 }, expectedOut: 1n, estimatedSeconds: 30 };
  const f = fixture({ plan: { request: {}, candidates: [candidate], rejections: [] } });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const amount = f.swap.element.querySelector('input[inputmode="decimal"]');
  amount.value = '1'; amount.dispatchEvent(new f.dom.window.Event('input'));
  assert.equal(f.swap.element.querySelector('.rail-swap-candidate'), null, 'not at once');
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await until(() => f.swap.element.querySelector('.rail-swap-candidate'));
  assert.equal(amount.disabled, false);
});

test('each route shows its price impact against a tiny trade, and a large one warns before signing', async (t) => {
  // 1,000,000 units in gets 900 out; a thousandth (1,000 in) gets 1,000 out at the small-trade rate: impact 1 - 0.0009/0.001 = 10%.
  const planFor = async (q) => {
    const big = q.from.amount === 1000000n;
    const c = big ? [{ id: 'swap:a', kind: 'swap', signatures: { total: 1 }, expectedOut: 900n * 10n ** 6n / 10n ** 6n * 1000n, estimatedSeconds: 30 }, { id: 'swap:b', kind: 'swap', signatures: { total: 1 }, expectedOut: 995000n, estimatedSeconds: 30 }] : [{ id: 'swap:s', kind: 'swap', signatures: { total: 1 }, expectedOut: 1000n, estimatedSeconds: 30 }];
    return { request: {}, candidates: c, rejections: [] };
  };
  const f = fixture({ planFor });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const [, tokenIn] = f.swap.element.querySelectorAll('select');
  tokenIn.value = [...tokenIn.options].find((o) => o.textContent === 'USDC').value;
  const [, , to, tokenOut] = f.swap.element.querySelectorAll('select');
  to.value = '8453'; to.dispatchEvent(new f.dom.window.Event('change'));
  tokenOut.value = [...tokenOut.options].find((o) => o.value !== tokenIn.value).value;
  f.swap.element.querySelector('input[inputmode="decimal"]').value = '1';
  f.swap.element.querySelector('.rail-swap-search').click();
  await until(() => /（−\d/.test(f.swap.element.querySelector('.rail-swap-candidate-impact')?.textContent ?? ''));
  const shown = [...f.swap.element.querySelectorAll('.rail-swap-candidate-impact')].map((n) => n.textContent);
  // 減る分：小さい量の比率なら 1,000,000 受け取れるところ、900,000 と 995,000。
  assert.match(shown[0], /^−[\d.,]+ \S+（−10\.00％）$/);
  assert.match(shown[1], /^−[\d.,]+ \S+（−0\.50％）$/);
  const lost = shown.map((s) => Number(s.match(/^−([\d.,]+)/)[1].replace(/,/g, '')));
  assert.equal(lost[0] / lost[1], 20, 'amounts lost are 100,000 and 5,000 raw units');
  const warn = f.swap.element.querySelector('.rail-swap-impact-warning');
  assert.equal(warn.hidden, false);
  assert.match(warn.textContent, /10\.00％/);
  const radios = f.swap.element.querySelectorAll('input[name="rail-swap-choice"]');
  radios[1].checked = true; radios[1].dispatchEvent(new f.dom.window.Event('change'));
  assert.equal(warn.hidden, true, 'a small impact does not warn');
});

test('JPYC and EURC are offered on Avalanche, and the bundled token book carries JPYC with the on-chain fields', async () => {
  const r = await import('./realdex.mjs');
  const m = swapModel(r);
  const symbols = m.tokens(43114).map((t) => t.symbol);
  for (const s of ['USDC', 'EURC', 'JPYC']) assert.ok(symbols.includes(s), `${s} on Avalanche`);
  assert.equal(m.tokens(43114).find((t) => t.symbol === 'JPYC').decimals, 18);
  const book = (await import('./realdex-tokens.mjs')).default;
  const jpyc = book.tokens.filter((t) => t.chainId === 43114 && t.address === '0xe7c3d8c9a439fede00d2600032d5db0be71c3c29');
  assert.equal(jpyc.length, 1);
  assert.deepEqual([jpyc[0].symbol, jpyc[0].name, jpyc[0].decimals], ['JPYC', 'JPY Coin', 18]);
  assert.ok(m.v4Venues.some((v) => v.id === 'avax-univ4'));
});

test('an answer found by the soft budget is shown at once but cannot be signed until the search finishes; the finished search then replaces it', async (t) => {
  const interimCandidate = { id: 'swap:first', kind: 'swap', signatures: { total: 1 }, expectedOut: 1000000n, estimatedSeconds: 30 };
  const finalCandidate = { id: 'swap:final', kind: 'swap', signatures: { total: 2 }, expectedOut: 1100000n, estimatedSeconds: 30 };
  let budget, finish;
  const planFor = (input) => new Promise((resolve) => { budget = input.searchBudget; finish = resolve; });
  const f = fixture({ planFor });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  f.swap.element.querySelector('input[inputmode="decimal"]').value = '1';
  f.swap.element.querySelector('.rail-swap-search').click();
  await until(() => budget);
  assert.equal(budget.softMs, SEARCH_SOFT_MS);
  assert.ok(budget.hardMs > budget.softMs && budget.hardMs <= 60_000, 'the search ends within a minute');
  assert.ok(f.swap.element.querySelector('.rail-swap-run').hidden, 'nothing to sign before an answer');
  budget.onProgress({ request: {}, candidates: [], rejections: [] });
  assert.equal(f.swap.element.querySelector('.rail-swap-candidate'), null, 'an empty interim shows nothing');
  budget.onProgress({ request: {}, candidates: [interimCandidate], rejections: [] });
  assert.ok(f.swap.element.querySelector('.rail-swap-candidate'));
  assert.match(f.swap.element.textContent, /さらに良い経路を探しています/);
  assert.ok(f.swap.element.querySelector('.rail-swap-run').hidden, 'an interim answer cannot be signed');
  finish({ request: {}, candidates: [finalCandidate], rejections: [] });
  await until(() => /署名2回/.test(f.swap.element.querySelector('.rail-swap-candidate')?.textContent ?? ''));
  assert.ok(!f.swap.element.querySelector('.rail-swap-run').hidden, 'the finished answer can be signed');
  assert.doesNotMatch(f.swap.element.textContent, /さらに良い経路を探しています/);
});

test('an interim answer from a search that was replaced by a newer one is ignored', async (t) => {
  const stale = { id: 'swap:stale', kind: 'swap', signatures: { total: 1 }, expectedOut: 1n, estimatedSeconds: 30 };
  const budgets = [];
  const planFor = (input) => new Promise(() => { budgets.push(input.searchBudget); });
  const f = fixture({ planFor });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const amount = f.swap.element.querySelector('input[inputmode="decimal"]');
  amount.value = '1';
  f.swap.element.querySelector('.rail-swap-search').click();
  await until(() => budgets.length === 1);
  amount.value = '2';
  budgets[0].onProgress({ request: {}, candidates: [stale], rejections: [] });
  assert.equal(f.swap.element.querySelector('.rail-swap-candidate'), null, 'the amount was changed after this search began');
});

test('a chain of hops is named by its steps and venues, and its note says a stop half-way leaves the middle token', async () => {
  const { candidateTitle } = await import('./rail-swap.mjs');
  const r = await import('./realdex.mjs');
  const hops = [{ label: 'Uniswap V3', tokenOut: '0xb2' }, { label: 'Trader Joe V1', tokenOut: '0xd4' }];
  assert.equal(candidateTitle({ kind: 'swap', hopRoutes: hops, sourceRoute: hops[1] }), '連続 2段（Uniswap V3 → Trader Joe V1）');
  assert.match(r.xhopNote(hops, 4, (a) => (a === '0xb2' ? 'USDC.e' : a)), /^2段に分けて交換します（取引4回・各段に最低受取があります）。途中で止まると、途中のUSDC\.eを持ったままになります。$/);
});

test('a DEX-style card: sell and buy panels with logo token buttons, one big button, and a picker of networks and tokens', async (t) => {
  const f = fixture({ chainId: 43114, pasted: 'USDC', wide: true });
  t.after(() => f.dom.window.close());
  await until(() => f.swap.element.querySelector('.rail-swap-search'));
  const el = f.swap.element;
  const [sellBtn, buyBtn] = el.querySelectorAll('.rail-swap-token');
  const srcs = (node) => [...node.querySelectorAll('img')].map((i) => i.getAttribute('src'));
  assert.ok(srcs(sellBtn).includes('./logos/avax.svg'), 'the chain badge sits on the token');
  assert.equal(el.querySelector('.rail-swap-selects').hidden, true, 'the plain selects only hold the state');
  assert.equal(el.querySelector('.rail-swap-run').hidden, true);
  assert.equal(el.querySelector('.rail-swap-search').hidden, false);
  // picking USDC on the sell side through the picker
  sellBtn.click();
  const picker = el.querySelector('.rail-swap-picker');
  assert.equal(picker.style.display, 'flex');
  assert.ok([...el.querySelectorAll('.rail-swap-chain-chip')].some((c) => c.getAttribute('aria-pressed') === 'true' && /Avalanche/.test(c.textContent)));
  const usdc = [...el.querySelectorAll('.rail-swap-picker-token')].find((row) => row.querySelector('strong').textContent === 'USDC');
  assert.ok(srcs(usdc).includes('./logos/usdc.svg'));
  usdc.click();
  assert.equal(picker.style.display, 'none');
  assert.equal(el.querySelectorAll('select')[1].selectedOptions[0].textContent, 'USDC');
  assert.ok(srcs(el.querySelectorAll('.rail-swap-token')[0]).includes('./logos/usdc.svg'));
  // typing filters the list
  buyBtn.click();
  const input = el.querySelector('.rail-swap-paste input');
  input.value = 'wet'; input.dispatchEvent(new f.dom.window.Event('input'));
  const shown = [...el.querySelectorAll('.rail-swap-picker-token strong')].map((s) => s.textContent);
  assert.ok(shown.includes('WETH') && shown.every((x) => /WET/i.test(x)), shown.join());
  // a pasted look-alike keeps its letter and its ⚠
  input.value = '0x' + 'Cd'.repeat(20);
  const addOut = [...el.querySelectorAll('.rail-swap-add')].find((b) => !b.hidden);
  assert.match(addOut.textContent, /受け取る/);
  addOut.click();
  await until(() => el.querySelectorAll('select')[3].selectedOptions[0]?.textContent === '⚠ USDC');
  const buy = el.querySelectorAll('.rail-swap-token')[1];
  assert.match(buy.textContent, /⚠ USDC/);
  assert.ok(!srcs(buy).includes('./logos/usdc.svg'));
  assert.equal(picker.style.display, 'none');
});
