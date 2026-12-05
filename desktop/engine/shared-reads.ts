// New for RealDEX (AGPL-3.0-only). Client-side only: never import from server code.
import { urgentReads } from "./price-history";
import type { V2Readers } from "./v2-route";

/**
 * Readers that remember each answer for one search: the head per host list, the chain id, and each (to, data, block).
 * Every answer was already agreed by the underlying readers; this only avoids asking the same question twice. A failed
 * read is forgotten, so a retry reads it again. With `headKeepMs` a head is reused only that long, so a search that
 * runs for a while still moves on to newer blocks (the default keeps one head for the whole search).
 */
export function sharedReads(readers: V2Readers, headKeepMs = Infinity): V2Readers {
  const memo = <T>(cache: Map<string, Promise<T>>, key: string, read: () => Promise<T>): Promise<T> => {
    let p = cache.get(key);
    if (!p) { p = read(); cache.set(key, p); p.catch(() => { if (cache.get(key) === p) cache.delete(key); }); }
    return p;
  };
  const ids = new Map<string, Promise<number>>(), calls = new Map<string, Promise<string>>();
  const heads = new Map<string, { p: Promise<number>; at: number }>();
  return {
    chainId: rpcs => memo(ids, String(rpcs), () => readers.chainId(rpcs)),
    head: rpcs => {
      const key = String(rpcs), now = Date.now(), kept = heads.get(key);
      if (kept && now - kept.at < headKeepMs) return kept.p;
      const entry = { p: readers.head(rpcs), at: now };
      heads.set(key, entry);
      entry.p.catch(() => { if (heads.get(key) === entry) heads.delete(key); });
      return entry.p;
    },
    call: (rpcs, to, data, block) => memo(calls, `${String(rpcs)}|${to.toLowerCase()}|${data}|${block}`, () => readers.call(rpcs, to, data, block)),
  };
}

/**
 * The same readers, with every read they start put ahead of the queued ordinary reads at its host (see urgentReads). Used for the few reads that
 * decide a search early; the hosts asked and the agreement required are unchanged.
 */
export function urgentReaders(readers: V2Readers): V2Readers {
  return { chainId: rpcs => urgentReads(() => readers.chainId(rpcs)), head: rpcs => urgentReads(() => readers.head(rpcs)), call: (rpcs, to, data, block) => urgentReads(() => readers.call(rpcs, to, data, block)) };
}
