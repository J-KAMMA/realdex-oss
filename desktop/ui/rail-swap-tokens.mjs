// Token search over the bundled list (ui/realdex-tokens.mjs). Pure, no DOM.
const ADDRESS = /^0x[0-9a-f]{40}$/;

export function tokensOn(list, chainId) {
  return (list?.tokens ?? []).filter((t) => t.chainId === chainId);
}

export function searchTokens(list, chainId, query, limit = 20) {
  const q = String(query ?? '').trim().toLowerCase();
  const pool = tokensOn(list, chainId);
  if (!q) return pool.slice(0, limit);
  if (ADDRESS.test(q)) return pool.filter((t) => t.address === q).slice(0, limit);
  const rank = (t) => {
    const s = t.symbol.toLowerCase();
    if (s === q) return 0;
    if (s.startsWith(q)) return 1;
    if (t.name.toLowerCase().includes(q)) return 2;
    return -1;
  };
  return pool
    .map((t, i) => ({ t, r: rank(t), i }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.t);
}
