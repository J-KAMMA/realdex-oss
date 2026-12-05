import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mountSwapView } from './swap-view.mjs';
const { JSDOM } = createRequire(new URL('../package.json', import.meta.url))('jsdom');

const ADDRESS = '0x1111111111111111111111111111111111111111';

test('without a device wallet the view says so, offers the wallet screen, and builds nothing', async () => {
  const { document } = new JSDOM('<body><div id="r"></div></body>').window;
  const root = document.querySelector('#r');
  let asked = 0;
  await mountSwapView({ document, root, invoke: async () => ({ exists: false, address: null }), onNeedWallet: () => asked++ });
  assert.match(root.textContent, /ウォレットを作るか読み込むと使えます/);
  assert.equal(root.querySelector('.rail-swap-sheet'), null);
  root.querySelector('button').click();
  assert.equal(asked, 1);
});

test('the view mounts the swap sheet wide, keeps it on reopen, and rebuilds when the network or address changes', async () => {
  const { document } = new JSDOM('<body><div id="r"></div></body>', { url: 'http://tauri.localhost/' }).window;
  const root = document.querySelector('#r');
  let chainId = 8453, address = ADDRESS;
  const made = [];
  const createSwap = (options) => { made.push(options); const element = document.createElement('section'); element.className = 'rail-swap-sheet'; return { element }; };
  const invoke = async (name) => (name === 'wallet_status' ? { exists: true, locked: true, address, chainId } : null);
  await mountSwapView({ document, root, invoke, createSwap });
  const first = root.querySelector('.rail-swap-sheet.swap-view-sheet');
  assert.ok(first);
  assert.equal(made[0].wide, true);
  assert.equal(made[0].status.address, ADDRESS, 'a locked wallet still quotes: the address is known without the key');
  await mountSwapView({ document, root, invoke, createSwap });
  assert.equal(root.querySelector('.rail-swap-sheet'), first, 'reopening keeps the same sheet');
  chainId = 43114;
  await mountSwapView({ document, root, invoke, createSwap });
  assert.notEqual(root.querySelector('.rail-swap-sheet'), first);
  const second = root.querySelector('.rail-swap-sheet');
  address = '0x2222222222222222222222222222222222222222';
  await mountSwapView({ document, root, invoke, createSwap });
  assert.notEqual(root.querySelector('.rail-swap-sheet'), second);
  assert.equal(made.length, 3);
});

test('a status error is shown in words and nothing is mounted', async () => {
  const { document } = new JSDOM('<body><div id="r"></div></body>').window;
  const root = document.querySelector('#r');
  await mountSwapView({ document, root, invoke: async () => { throw new Error('wallet_store_invalid'); }, describeError: () => '読めません。' });
  assert.match(root.textContent, /ウォレットを開けません。読めません。/);
});
