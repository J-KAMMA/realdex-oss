import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createWalletView, formatUnits, shortAddress } from './wallet-view.mjs';
const { JSDOM } = createRequire(new URL('../package.json', import.meta.url))('jsdom');

const ADDRESS = '0x1111111111111111111111111111111111111111';
const CHAINS = [{ chainId: 43114, name: 'Avalanche C-Chain', symbol: 'AVAX' }, { chainId: 8453, name: 'Base', symbol: 'ETH' }];
const PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function fakeWallet(start) {
  const state = { exists: false, locked: true, address: null, chainId: 43114, ...start };
  const calls = [];
  const invoke = async (name, args) => {
    calls.push([name, args]);
    switch (name) {
      case 'wallet_status': return { ...state, chainName: CHAINS.find((c) => c.chainId === state.chainId).name, symbol: CHAINS.find((c) => c.chainId === state.chainId).symbol, chains: CHAINS };
      case 'wallet_create': Object.assign(state, { exists: true, locked: false, address: ADDRESS }); return { address: ADDRESS, phrase: PHRASE };
      case 'wallet_import': if (!args.secret) throw new Error('wallet_secret_invalid'); Object.assign(state, { exists: true, locked: false, address: ADDRESS }); return { address: ADDRESS };
      case 'wallet_unlock': if (args.password !== 'correct horse') throw new Error('wallet_password_wrong'); state.locked = false; return { address: ADDRESS };
      case 'wallet_lock': state.locked = true; return null;
      case 'wallet_select_chain': state.chainId = args.chainId; return { chainId: args.chainId };
      case 'wallet_balance': return { chainId: args.chainId, raw: args.token ? '1234500' : '1500000000000000000' };
      case 'trezor_accounts': if (state.trezorFail) throw new Error(state.trezorFail); return Array.from({ length: args.count }, (_, i) => ({ index: args.start + i, address: '0x' + String(args.start + i).padStart(40, 'a') }));
      case 'trezor_use': Object.assign(state, { signer: 'trezor', exists: true, locked: false, address: '0x' + String(args.index).padStart(40, 'a'), trezor: { index: args.index, address: '0x' + String(args.index).padStart(40, 'a') } }); return null;
      case 'wallet_use_device_key': Object.assign(state, { signer: 'device', trezor: null, exists: false, locked: true, address: null }); return null;
      case 'wallet_remove': Object.assign(state, { exists: false, locked: true, address: null }); return null;
      default: throw new Error(`unexpected ${name}`);
    }
  };
  return { state, calls, invoke };
}

const setup = async (start, extra = {}) => {
  const { document } = new JSDOM('<body></body>').window;
  const wallet = fakeWallet(start);
  let changes = 0;
  const view = createWalletView({ document, invoke: wallet.invoke, describeError: (e) => `E:${e.message}`, onChange: () => changes++, listTokens: async (id) => (id === 43114 ? [{ symbol: 'USDC', address: '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e', decimals: 6 }] : []), ...extra });
  document.body.append(view.element);
  await view.refresh();
  await flush();
  return { document, view, wallet, changes: () => changes };
};
const button = (root, label) => [...root.querySelectorAll('button')].find((b) => b.textContent === label);

test('formatUnits and shortAddress', () => {
  assert.equal(formatUnits('1500000000000000000', 18), '1.5');
  assert.equal(formatUnits('1234500', 6), '1.2345');
  assert.equal(formatUnits('0', 6), '0');
  assert.equal(formatUnits('1000000', 6), '1');
  assert.equal(shortAddress(ADDRESS), '0x1111…1111');
});

test('with no wallet: create asks for a password twice, shows the 12 words once, then clears them', async () => {
  const { document, view, wallet, changes } = await setup();
  assert.ok(button(view.element, '新しく作る') && button(view.element, '読み込む'));
  button(view.element, '新しく作る').click();
  const [first, again] = view.element.querySelectorAll('input[type="password"]');
  first.value = 'correct horse'; again.value = 'correct hors';
  button(view.element, '作る').click(); await flush();
  assert.match(view.element.textContent, /一致しません/);
  assert.equal(wallet.calls.filter(([n]) => n === 'wallet_create').length, 0);
  again.value = 'correct horse';
  button(view.element, '作る').click(); await flush(); await flush();
  assert.deepEqual(wallet.calls.find(([n]) => n === 'wallet_create')[1], { password: 'correct horse' });
  assert.equal(first.value, '', 'the password field is cleared');
  const words = [...view.element.querySelectorAll('.wallet-phrase li')].map((li) => li.textContent);
  assert.deepEqual(words, PHRASE.split(' '));
  assert.ok(changes() >= 1);
  button(view.element, '書き留めました').click(); await flush();
  assert.equal(view.element.querySelector('.wallet-phrase'), null);
  assert.doesNotMatch(document.body.textContent, /abandon/, 'the phrase is gone from the page');
  assert.match(view.element.textContent, new RegExp(ADDRESS));
});

test('import passes the secret and the password to Rust only, and shows errors in words', async () => {
  const { view, wallet } = await setup();
  button(view.element, '読み込む').click();
  const secret = view.element.querySelector('textarea');
  const [first, again] = view.element.querySelectorAll('input[type="password"]');
  first.value = again.value = 'correct horse';
  button(view.element, '読み込む').click(); await flush(); await flush();
  assert.match(view.element.textContent, /E:wallet_secret_invalid/);
  secret.value = PHRASE;
  button(view.element, '読み込む').click(); await flush(); await flush();
  assert.deepEqual(wallet.calls.find(([n, a]) => n === 'wallet_import' && a.secret)[1], { secret: PHRASE, password: 'correct horse' });
  assert.equal(secret.value, '');
  assert.match(view.element.textContent, new RegExp(ADDRESS));
});

test('locked: the address and copy are shown, a wrong password says so, the right one opens it', async () => {
  const copied = [];
  const { view } = await setup({ exists: true, locked: true, address: ADDRESS }, { copyText: async (v) => copied.push(v) });
  assert.match(view.element.textContent, /ロック中/);
  button(view.element, 'コピー').click(); await flush();
  assert.deepEqual(copied, [ADDRESS]);
  const input = view.element.querySelector('input[type="password"]');
  input.value = 'nope nope';
  button(view.element, 'ロック解除').click(); await flush(); await flush();
  assert.match(view.element.textContent, /E:wallet_password_wrong/);
  input.value = 'correct horse';
  button(view.element, 'ロック解除').click(); await flush(); await flush(); await flush();
  assert.equal(view.element.querySelector('.wallet-network').value, '43114');
});

test('open: network first, then address, then the balance of the chosen token; switching network and lock work', async () => {
  const { view, wallet } = await setup({ exists: true, locked: false, address: ADDRESS });
  await flush();
  const order = [...view.element.children].map((n) => n.className.split(' ')[0]);
  assert.deepEqual(order.slice(0, 5), ['wallet-select', 'wallet-note', 'wallet-row', 'wallet-select', 'wallet-balance']);
  assert.equal(view.element.querySelector('.wallet-balance-amount').textContent, '1.5 AVAX');
  assert.deepEqual(wallet.calls.find(([n]) => n === 'wallet_balance')[1], { chainId: 43114, token: null });
  const token = view.element.querySelector('.wallet-token');
  assert.deepEqual([...token.options].map((o) => o.textContent), ['AVAX', 'USDC']);
  token.value = '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e';
  token.dispatchEvent(new token.ownerDocument.defaultView.Event('change')); await flush();
  assert.equal(view.element.querySelector('.wallet-balance-amount').textContent, '1.2345 USDC');
  const network = view.element.querySelector('.wallet-network');
  network.value = '8453';
  network.dispatchEvent(new network.ownerDocument.defaultView.Event('change')); await flush(); await flush(); await flush();
  assert.deepEqual(wallet.calls.find(([n]) => n === 'wallet_select_chain')[1], { chainId: 8453 });
  assert.equal(view.element.querySelector('.wallet-network').value, '8453');
  assert.equal(view.element.querySelector('.wallet-balance-amount').textContent, '1.5 ETH');
  button(view.element, 'ロック').click(); await flush(); await flush();
  assert.match(view.element.textContent, /ロック中/);
});

test('the wallet screen has no swap, send or market button, and no brand of another wallet', async () => {
  const { view } = await setup({ exists: true, locked: false, address: ADDRESS });
  const labels = [...view.element.querySelectorAll('button')].map((b) => b.textContent);
  for (const label of labels) assert.doesNotMatch(label, /交換|送る|送金|購入|買う|売る/);
  assert.doesNotMatch(view.element.outerHTML, /metamask|fox/i);
});

test('Trezor: read five accounts from the device, page on, pick one; no lock or forget while it signs', async () => {
  const { view, wallet } = await setup();
  button(view.element, 'Trezor を使う').click(); await flush();
  assert.match(view.element.textContent, /USB でつなぎ/);
  button(view.element, '本体から読む').click(); await flush(); await flush();
  assert.deepEqual(wallet.calls.find(([n]) => n === 'trezor_accounts')[1], { start: 0, count: 5 });
  assert.equal(view.element.querySelectorAll('.wallet-trezor-list [role="listitem"]').length, 5);
  button(view.element, '次の5件').click(); await flush(); await flush();
  assert.deepEqual(wallet.calls.filter(([n]) => n === 'trezor_accounts').at(-1)[1], { start: 5, count: 5 });
  assert.match(view.element.querySelector('.wallet-trezor-list').textContent, /^6. 0x/);
  view.element.querySelectorAll('.wallet-trezor-list button')[1].click(); await flush(); await flush(); await flush();
  assert.deepEqual(wallet.calls.find(([n]) => n === 'trezor_use')[1], { index: 6 });
  assert.match(view.element.textContent, /Trezor · アカウント 7/);
  const labels = [...view.element.querySelectorAll('button')].map((b) => b.textContent);
  assert.ok(!labels.includes('ロック') && !labels.includes('消す'));
  button(view.element, 'この端末の鍵に戻す').click(); await flush(); await flush();
  assert.ok(wallet.calls.some(([n]) => n === 'wallet_use_device_key'));
  assert.ok(button(view.element, '新しく作る'));
});

test('Trezor: a missing or locked device is reported in words and nothing is chosen', async () => {
  const { view, wallet } = await setup({ trezorFail: 'trezor_missing' });
  button(view.element, 'Trezor を使う').click(); await flush();
  button(view.element, '本体から読む').click(); await flush(); await flush();
  assert.match(view.element.textContent, /E:trezor_missing/);
  assert.equal(wallet.calls.filter(([n]) => n === 'trezor_use').length, 0);
});
