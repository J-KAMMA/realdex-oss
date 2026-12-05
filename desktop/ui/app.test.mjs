import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, readdirSync } from 'node:fs';
import { startApp, tokenLister } from './app.mjs';
const { JSDOM } = createRequire(new URL('../package.json', import.meta.url))('jsdom');

const ADDRESS = '0x1111111111111111111111111111111111111111';
const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

async function boot(status) {
  const { window } = new JSDOM(html.replace(/<script[^>]*><\/script>/, ''), { url: 'http://tauri.localhost/' });
  const { document } = window;
  const calls = [], handlers = {};
  const invoke = async (name, args) => {
    calls.push([name, args]);
    if (name === 'wallet_status') return { chains: [{ chainId: 43114, name: 'Avalanche C-Chain', symbol: 'AVAX' }], chainId: 43114, chainName: 'Avalanche C-Chain', symbol: 'AVAX', ...status };
    if (name === 'wallet_balance') return { chainId: 43114, raw: '0' };
    return null;
  };
  const listen = async (event, handler) => { handlers[event] = handler; return () => {}; };
  const swaps = [];
  const createSwap = (options) => { swaps.push(options); const element = document.createElement('section'); element.className = 'rail-swap-sheet'; return { element }; };
  const app = await startApp({ document, invoke, listen, createSwap, loadRealdex: async () => { throw new Error('not needed'); } });
  await flush();
  return { window, document, calls, handlers, swaps, app };
}

test('the standalone page opens on the swap screen, with the wallet a tab away', async () => {
  const { document, swaps } = await boot({ exists: true, locked: true, address: ADDRESS });
  assert.equal(document.getElementById('view-swap').hidden, false);
  assert.equal(document.getElementById('view-wallet').hidden, true);
  assert.equal(document.querySelector('[data-tab="swap"]').getAttribute('aria-selected'), 'true');
  assert.equal(swaps.length, 1);
  assert.equal(swaps[0].wide, true);
  assert.equal(document.getElementById('wallet-chip').textContent, '🔒 0x1111…1111');
  document.querySelector('[data-tab="wallet"]').click();
  assert.equal(document.getElementById('view-swap').hidden, true);
  assert.equal(document.getElementById('view-wallet').hidden, false);
  assert.match(document.getElementById('view-wallet').textContent, /ロック中/);
  document.querySelector('[data-tab="swap"]').click(); await flush();
  assert.equal(swaps.length, 1, 'coming back keeps the same swap sheet');
});

test('without a wallet the swap screen points to the wallet screen', async () => {
  const { document, swaps } = await boot({ exists: false, locked: true, address: null });
  assert.equal(swaps.length, 0);
  const go = [...document.querySelectorAll('#swap-view-root button')].find((b) => b.textContent === 'ウォレットへ');
  go.click();
  assert.equal(document.getElementById('view-wallet').hidden, false);
  assert.ok([...document.querySelectorAll('#view-wallet button')].some((b) => b.textContent === '新しく作る'));
});

test('a signing request is only previewed: the page has no approve button and cannot answer', async () => {
  const { document, calls, handlers } = await boot({ exists: true, locked: false, address: ADDRESS });
  const detail = '【未監査・本物の資産】RealDEX は未監査のプログラムです。\nネットワーク Avalanche C-Chain (chain ID 43114)\ncalldata 2 bytes:\n0x1234';
  handlers['wallet-confirm-preview']({ payload: { summary: '交換', detail } });
  const dialog = document.querySelector('dialog.confirm');
  assert.ok(dialog.open || dialog.hasAttribute('open'));
  assert.equal(dialog.querySelector('.confirm-detail').textContent, detail);
  assert.equal(dialog.querySelectorAll('button').length, 0);
  handlers['wallet-confirm-closed']({ payload: {} });
  assert.ok(!dialog.open && !dialog.hasAttribute('open'));
  assert.equal(dialog.querySelector('.confirm-detail').textContent, '');
  assert.ok(!calls.some(([n]) => /confirm/.test(n)), 'no confirm command exists');
  for (const file of ['app.mjs', 'confirm-dialog.mjs', 'main.mjs']) {
    assert.doesNotMatch(readFileSync(new URL(`./${file}`, import.meta.url), 'utf8'), /wallet_confirm_respond/, file);
  }
});

test('an idle lock from Rust repaints the wallet chip and screen', async () => {
  const state = { exists: true, locked: false, address: ADDRESS };
  const { document, handlers } = await boot(state);
  assert.equal(document.getElementById('wallet-chip').textContent, '0x1111…1111');
  state.locked = true;
  await handlers['wallet-locked']({}); await flush(); await flush();
  assert.equal(document.getElementById('wallet-chip').textContent, '🔒 0x1111…1111');
  assert.match(document.getElementById('view-wallet').textContent, /ロック中/);
});

test('the wallet token list comes from the swap engine list for that chain', async () => {
  const list = tokenLister(async () => (await import('./realdex.mjs')));
  const tokens = await list(43114);
  assert.ok(tokens.some((t) => t.symbol === 'USDC' && t.address === '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e' && t.decimals === 6));
  assert.ok(tokens.every((t) => /^0x[0-9a-f]{40}$/.test(t.address)));
});

test('the page loads nothing from the network and the app copy carries no slogans', () => {
  assert.doesNotMatch(html, /https?:\/\//);
  assert.match(html, /<script type="module" src="\.\/main\.mjs"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="\.\/tokens\.css">/);
  const own = ['app.mjs', 'main.mjs', 'wallet-view.mjs', 'confirm-dialog.mjs', 'swap-view.mjs', 'errors.mjs'];
  for (const file of own) {
    const source = readFileSync(new URL(`./${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|https?:\/\//, file);
    assert.doesNotMatch(source, /console\.(log|info|debug)/, file);
  }
});

test('colours are semantic: raw colours only in tokens.css, which defines light and dark', () => {
  const tokens = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
  const names = (block) => [...block.matchAll(/(--[a-z0-9-]+):/g)].map((m) => m[1]);
  const [light, dark] = tokens.split('@media (prefers-color-scheme: dark)');
  const lightColours = names(light).filter((n) => new RegExp(`${n}:\\s*(#|rgb)`).test(light));
  assert.ok(lightColours.length >= 10);
  for (const n of lightColours) assert.ok(names(dark).includes(n), `${n} has no dark value`);
  const dir = new URL('./', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => /\.(css|mjs|html)$/.test(f) && f !== 'tokens.css' && f !== 'realdex.mjs' && f !== 'realdex-tokens.mjs' && !f.endsWith('.test.mjs'))) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b(?![-\w])(?=[;\s,)"'])|\brgba?\(|\bhsla?\(/, file);
  }
});
