import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { applyLogo, chainLogo, nativeLogo, tokenLogo, TOKEN_LOGO_COUNT, LOGO_FILES } from './wallet-logos.mjs';
const { JSDOM } = createRequire(new URL('../package.json', import.meta.url))('jsdom');

const dir = new URL('./logos/', import.meta.url);
const svgs = readdirSync(dir).filter((name) => name.endsWith('.svg'));

test('every mapped logo is bundled, and every bundled svg is mapped', () => {
  for (const file of LOGO_FILES) assert.ok(existsSync(new URL(file, dir)), file);
  assert.deepEqual([...svgs].sort(), [...LOGO_FILES].sort());
});

test('bundled svgs are small and contain no active or external content', () => {
  assert.ok(svgs.length > 0);
  for (const name of svgs) {
    const text = readFileSync(new URL(name, dir), 'utf8');
    assert.ok(Buffer.byteLength(text) < 20 * 1024, `${name} size`);
    assert.doesNotMatch(text, /<script/i, name);
    assert.doesNotMatch(text, /\son\w+\s*=/i, name);
    assert.doesNotMatch(text, /foreignObject/i, name);
    assert.doesNotMatch(text, /href\s*=/i, name);
    assert.doesNotMatch(text, /<image|<use|<style|url\(\s*['"]?https?:/i, name);
  }
});

test('licence and sources are committed alongside', () => {
  assert.match(readFileSync(new URL('LICENSE.md', dir), 'utf8'), /CC0 1\.0 Universal/);
  const sources = readFileSync(new URL('SOURCES.md', dir), 'utf8');
  for (const name of svgs) assert.ok(sources.includes(`${name}`) && sources.includes(`svg/color/${name}`), name);
});

test('lookups: known chains and native coins only, unknown ones stay letters', () => {
  assert.equal(chainLogo(137), './logos/matic.svg');
  assert.equal(chainLogo('1'), './logos/eth.svg');
  assert.equal(chainLogo(8453), null);
  assert.equal(nativeLogo('POL'), './logos/matic.svg');
  assert.equal(nativeLogo('JPYC'), null);
  assert.equal(nativeLogo('constructor'), null);
});

test('tokenLogo: canonical addresses match in any case, everything else is null', () => {
  assert.equal(tokenLogo(1, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), './logos/usdc.svg');
  assert.equal(tokenLogo('1', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48'), './logos/usdc.svg');
  assert.equal(tokenLogo(1, '0xA0B86991C6218B36C1D19D4A2E9EB0CE3606EB48'), './logos/usdc.svg');
  assert.equal(tokenLogo(43114, '0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'), './logos/usdc.svg');
  assert.equal(tokenLogo(8453, '0x4200000000000000000000000000000000000006'), './logos/eth.svg');
  assert.equal(tokenLogo(43114, '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7'), './logos/avax.svg');
  assert.equal(tokenLogo(137, '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270'), './logos/matic.svg');
  // same address on a chain where it is not listed, unknown address, and symbol-like input
  assert.equal(tokenLogo(8453, '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'), null);
  assert.equal(tokenLogo(1, '0x00000000000000000000000000000000000000aa'), null);
  assert.equal(tokenLogo(1, 'USDC'), null);
  assert.equal(tokenLogo(1, undefined), null);
  assert.equal(tokenLogo(1, '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29'), null); // JPYC: no logo bundled
  assert.ok(TOKEN_LOGO_COUNT >= 40);
});

test('every table file exists and every bundled file has a row in SOURCES.md', () => {
  const sources = readFileSync(new URL('SOURCES.md', dir), 'utf8');
  for (const name of svgs) assert.match(sources, new RegExp(`\\|\\s*${name.replace('.', '\\.')}\\s*\\|`), name);
  for (const file of LOGO_FILES) assert.ok(existsSync(new URL(file, dir)), file);
});

test('bundled svgs: no external href, image, import or remote url', () => {
  for (const name of svgs) {
    const text = readFileSync(new URL(name, dir), 'utf8');
    assert.doesNotMatch(text, /@import/i, name);
    assert.doesNotMatch(text, /url\(\s*['"]?\s*(https?:)?\/\//i, name);
    assert.doesNotMatch(text, /<script|<foreignObject|<image/i, name);
    assert.doesNotMatch(text, /\son[a-z]+\s*=/i, name);
  }
});

test('applyLogo overlays an img and restores the letter on error', () => {
  const { document } = new JSDOM('<body></body>').window;
  const el = document.createElement('span');
  el.textContent = 'P';
  applyLogo(el, './logos/matic.svg');
  const img = el.querySelector('img');
  assert.equal(img.getAttribute('alt'), '');
  assert.equal(img.getAttribute('src'), './logos/matic.svg');
  assert.ok(el.classList.contains('has-logo'));
  img.onerror();
  assert.equal(el.querySelector('img'), null);
  assert.ok(!el.classList.contains('has-logo'));
  assert.equal(el.textContent, 'P');
  const plain = document.createElement('span');
  applyLogo(plain, null);
  assert.equal(plain.querySelector('img'), null);
});
