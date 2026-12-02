import { describe, expect, it } from "vitest";
import { decodeSymbol, readPastedToken } from "./token-info";
import type { V2Readers } from "./v2-route";

const enc = (s: string) => "0x" + (32).toString(16).padStart(64, "0") + s.length.toString(16).padStart(64, "0") + Buffer.from(s).toString("hex").padEnd(64, "0");
const b32 = (s: string) => "0x" + Buffer.from(s).toString("hex").padEnd(64, "0");
const TOKEN = "0x1111111111111111111111111111111111111111";
const readers = (answers: Record<string, string | Error>, chainId = 8453): V2Readers => ({
  chainId: async () => chainId,
  head: async () => 100,
  call: async (_r, _to, data) => { const a = answers[data]; if (a instanceof Error || a === undefined) throw a ?? new Error("V01_PRICE_RPC_REVERTED"); return a; },
});

describe("decodeSymbol", () => {
  it("reads ABI strings and bytes32 symbols, and drops anything that is not short plain ASCII", () => {
    expect(decodeSymbol(enc("PEPE"))).toBe("PEPE");
    expect(decodeSymbol(b32("MKR"))).toBe("MKR");
    expect(decodeSymbol(enc("USDC‮"))).toBeNull();
    expect(decodeSymbol(enc("A VERY LONG NAME"))).toBeNull();
    expect(decodeSymbol("0x")).toBeNull();
  });
});

describe("readPastedToken", () => {
  it("returns decimals and symbol read at one block", async () => {
    expect(await readPastedToken(8453, ["a", "b"], TOKEN.toUpperCase().replace("0X", "0x"), readers({ "0x313ce567": "0x" + "12".padStart(64, "0"), "0x95d89b41": enc("PEPE") }))).toEqual({ chainId: 8453, address: TOKEN, decimals: 18, symbol: "PEPE" });
  });
  it("keeps a token whose symbol cannot be read, with no symbol", async () => {
    expect((await readPastedToken(8453, ["a", "b"], TOKEN, readers({ "0x313ce567": "0x" + "6".padStart(64, "0") }))).symbol).toBeNull();
  });
  it("refuses a bad address, another chain, a contract with no decimals, and absurd decimals", async () => {
    await expect(readPastedToken(8453, ["a", "b"], "0x123", readers({}))).rejects.toThrow("TOKEN_ADDRESS_INVALID");
    await expect(readPastedToken(8453, ["a", "b"], "0x" + "0".repeat(40), readers({}))).rejects.toThrow("TOKEN_ADDRESS_INVALID");
    await expect(readPastedToken(8453, ["a", "b"], TOKEN, readers({}, 1))).rejects.toThrow("TOKEN_CHAIN_MISMATCH");
    await expect(readPastedToken(8453, ["a", "b"], TOKEN, readers({}))).rejects.toThrow("TOKEN_NOT_ERC20");
    await expect(readPastedToken(8453, ["a", "b"], TOKEN, readers({ "0x313ce567": "0x" + "ff".padStart(64, "0") }))).rejects.toThrow("TOKEN_NOT_ERC20");
  });
});
