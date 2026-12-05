import test from 'node:test';
import assert from 'node:assert/strict';
import { searchTokens, tokensOn } from './rail-swap-tokens.mjs';

const tok = (chainId, symbol, name, n) => ({ chainId, address: '0x' + String(n).padStart(40, '0'), symbol, name, decimals: 18 });
const LIST = { tokens: [
  tok(1, 'USDC', 'USD Coin', 1),
  tok(1, 'USDCX', 'Other Coin', 2),
  tok(1, 'WETH', 'Wrapped Ether', 3),
  tok(1, 'AAA', 'Usdc Lookalike', 4),
  tok(8453, 'USDC', 'USD Coin', 5),
  ...Array.from({ length: 30 }, (_, i) => tok(10, 'T' + i, 'Token ' + i, 100 + i)),
] };

test('symbol exact, then prefix, then name substring', () => {
  const r = searchTokens(LIST, 1, 'usdc');
  assert.deepEqual(r.map((t) => t.symbol), ['USDC', 'USDCX', 'AAA']);
});

test('chain filter', () => {
  assert.equal(tokensOn(LIST, 8453).length, 1);
  assert.deepEqual(searchTokens(LIST, 8453, 'weth'), []);
});

test('exact address hit, case-insensitive; other chain misses', () => {
  const a = LIST.tokens[2].address;
  assert.equal(searchTokens(LIST, 1, a.toUpperCase().replace('0X', '0x'))[0].symbol, 'WETH');
  assert.deepEqual(searchTokens(LIST, 8453, a), []);
});

test('empty query lists the chain, honouring limit', () => {
  assert.equal(searchTokens(LIST, 1, '  ').length, 4);
  assert.equal(searchTokens(LIST, 10, '').length, 20);
});

test('limit applies to matches', () => {
  assert.equal(searchTokens(LIST, 10, 'token', 5).length, 5);
});
