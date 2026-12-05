// Ported from J-KAMMA/realdex-oss src/v01/token-info.ts (AGPL-3.0-only). Client-side only: never import from server code.
import type { V2Readers } from "./v2-route";

/**
 * A token the user pasted by address. Its decimals and symbol are read at one block and agreed on
 * every listed host (the readers fail closed on disagreement). The symbol is display only: a pasted
 * token is never treated as a listed one, whatever it calls itself.
 */
export type PastedToken = { chainId: number; address: string; decimals: number; symbol: string | null };

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const word = (hex: string, i: number): bigint => BigInt("0x" + (hex.slice(2 + i * 64, 2 + (i + 1) * 64) || "0"));

/** ABI string, or a bytes32 symbol from older tokens. Anything not short, plain ASCII comes back null. */
export function decodeSymbol(hex: string): string | null {
  if (!/^0x[0-9a-fA-F]*$/.test(hex) || hex.length < 66) return null;
  let bytes: number[] = [];
  if (hex.length >= 2 + 64 * 3 && word(hex, 0) === 32n) {
    const len = Number(word(hex, 1));
    if (len < 1 || len > 32 || hex.length < 2 + 128 + len * 2) return null;
    for (let i = 0; i < len; i++) bytes.push(parseInt(hex.slice(130 + i * 2, 132 + i * 2), 16));
  } else {
    for (let i = 0; i < 32; i++) bytes.push(parseInt(hex.slice(2 + i * 2, 4 + i * 2), 16));
    const end = bytes.indexOf(0);
    bytes = end < 0 ? bytes : bytes.slice(0, end);
  }
  const text = String.fromCharCode(...bytes);
  return /^[A-Za-z0-9.+_-]{1,12}$/.test(text) ? text : null;
}

/** Reads a pasted token on `rpcs` (at least two hosts). Throws TOKEN_ADDRESS_INVALID, TOKEN_CHAIN_MISMATCH or TOKEN_NOT_ERC20. */
export async function readPastedToken(chainId: number, rpcs: string[], address: string, readers: V2Readers): Promise<PastedToken> {
  if (!ADDRESS.test(address) || /^0x0{40}$/i.test(address)) throw new Error("TOKEN_ADDRESS_INVALID");
  if (await readers.chainId(rpcs) !== chainId) throw new Error("TOKEN_CHAIN_MISMATCH");
  const block = await readers.head(rpcs);
  const to = address.toLowerCase();
  let decimals: number;
  try {
    const raw = await readers.call(rpcs, to, "0x313ce567", block);
    if (!/^0x[0-9a-fA-F]{64}$/.test(raw)) throw new Error("bad");
    const d = word(raw, 0);
    if (d > 36n) throw new Error("bad");
    decimals = Number(d);
  } catch { throw new Error("TOKEN_NOT_ERC20"); }
  let symbol: string | null = null;
  try { symbol = decodeSymbol(await readers.call(rpcs, to, "0x95d89b41", block)); } catch { symbol = null; }
  return { chainId, address: to, decimals, symbol };
}
