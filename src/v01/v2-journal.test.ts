import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { V2_JOURNAL_KEY, V2_JOURNAL_MAX, canTransition, readV2Journal, recordV2Sent, refreshV2Entry, updateV2Journal, type V2JournalEntry } from "./v2-journal";

const h = (n: number) => "0x" + n.toString(16).padStart(64, "0");
const weth = "0x4200000000000000000000000000000000000006", usdc = "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913";
const entry = (n: number, over: Partial<V2JournalEntry> = {}): V2JournalEntry => ({
  id: "swap-" + n, createdAt: 1_000 + n, chainId: 8453, rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org"], marketIds: ["base-univ2-weth-usdc"],
  path: [weth, usdc], amountIn: "0.5", amountOutMin: "800.1", expectedOut: "805.25", status: "swapping", swapHash: h(n), ...over,
});

const approvingEntry = (n: number, hash: number): V2JournalEntry => { const { swapHash: _s, ...rest } = entry(n); return { ...rest, status: "approving", approvalHash: h(hash) }; };
let data: Map<string, string>;
let broken = false;
const fake = { getItem: (k: string) => { if (broken) throw new Error("denied"); return data.get(k) ?? null; }, setItem: (k: string, v: string) => { if (broken) throw new Error("denied"); data.set(k, v); } };
beforeEach(() => { data = new Map(); broken = false; (globalThis as { localStorage?: unknown }).localStorage = fake; });
afterEach(() => { delete (globalThis as { localStorage?: unknown }).localStorage; });

describe("sent-swap journal", () => {
  it("records and reads back newest first, and keeps no extra fields", () => {
    expect(recordV2Sent(entry(1))).toBe(true);
    expect(recordV2Sent(entry(2))).toBe(true);
    expect(recordV2Sent(entry(2))).toBe(false);
    expect(readV2Journal().map(e => e.id)).toEqual(["swap-2", "swap-1"]);
    expect(recordV2Sent({ ...entry(3), privateKey: "0x1" } as unknown as V2JournalEntry)).toBe(false);
  });

  it("survives corrupted or unavailable storage without throwing", () => {
    data.set(V2_JOURNAL_KEY, "{not json");
    expect(readV2Journal()).toEqual([]);
    data.set(V2_JOURNAL_KEY, JSON.stringify({ a: 1 }));
    expect(readV2Journal()).toEqual([]);
    data.set(V2_JOURNAL_KEY, JSON.stringify([entry(1), { ...entry(2), amountIn: "1e18" }, { ...entry(3), swapHash: "0x12" }, { ...entry(4), rpcs: ["https://a.example", "https://a.example"] }, { ...entry(5), status: "done" }, null, "x", { ...entry(6), extra: 1 }]));
    expect(readV2Journal().map(e => e.id)).toEqual(["swap-1"]);
    broken = true;
    expect(readV2Journal()).toEqual([]);
    expect(recordV2Sent(entry(9))).toBe(false);
    delete (globalThis as { localStorage?: unknown }).localStorage;
    expect(readV2Journal()).toEqual([]);
  });

  it("keeps only the 50 newest", () => {
    for (let n = 1; n <= V2_JOURNAL_MAX + 5; n++) expect(recordV2Sent(entry(n))).toBe(true);
    const list = readV2Journal();
    expect(list).toHaveLength(V2_JOURNAL_MAX);
    expect(list[0].id).toBe("swap-55");
    expect(list[list.length - 1].id).toBe("swap-6");
    expect(JSON.parse(data.get(V2_JOURNAL_KEY) as string)).toHaveLength(V2_JOURNAL_MAX);
  });

  it("allows only legal status moves and never replaces a recorded hash", () => {
    recordV2Sent(approvingEntry(1, 100));
    expect(readV2Journal()[0].swapHash).toBeUndefined();
    expect(updateV2Journal("swap-1", { status: "confirmed" })).toBeNull();
    expect(updateV2Journal("swap-1", { status: "approval-confirmed" })?.status).toBe("approval-confirmed");
    expect(updateV2Journal("swap-1", { status: "approving" })).toBeNull();
    expect(updateV2Journal("swap-1", { status: "swapping", swapHash: h(101) })?.swapHash).toBe(h(101));
    expect(updateV2Journal("swap-1", { swapHash: h(102) })).toBeNull();
    expect(updateV2Journal("swap-1", { approvalHash: h(103) })).toBeNull();
    expect(updateV2Journal("swap-1", { swapHash: "0xabc" })).toBeNull();
    expect(updateV2Journal("swap-1", { status: "unknown" })?.status).toBe("unknown");
    expect(updateV2Journal("swap-1", { status: "confirmed" })?.status).toBe("confirmed");
    for (const to of ["swapping", "failed", "unknown", "confirmed"] as const) expect(updateV2Journal("swap-1", { status: to })).toBeNull();
    expect(updateV2Journal("missing", { status: "failed" })).toBeNull();
    expect(updateV2Journal("swap-1", { status: "failed", id: "x" } as never)).toBeNull();
    expect(canTransition("failed", "failed")).toBe(false);
    expect(canTransition("swapping", "swapping")).toBe(true);
    expect(readV2Journal()[0].status).toBe("confirmed");
  });

  it("moves on a receipt only when both hosts agree on block hash and status", async () => {
    const receipt = (blockHash: string, status: string) => ({ blockHash, status });
    const answers = (a: unknown, b: unknown) => async (endpoint: string) => (endpoint.includes("publicnode") ? a : b);

    recordV2Sent(entry(1));
    const agree = await refreshV2Entry(entry(1), answers(receipt(h(7), "0x1"), receipt(h(7), "0x1")));
    expect(agree.status).toBe("confirmed");
    expect(readV2Journal()[0].status).toBe("confirmed");

    recordV2Sent(entry(2));
    expect((await refreshV2Entry(entry(2), answers(receipt(h(7), "0x1"), receipt(h(8), "0x1")))).status).toBe("swapping");
    expect((await refreshV2Entry(entry(2), answers(receipt(h(7), "0x1"), receipt(h(7), "0x0")))).status).toBe("swapping");
    expect((await refreshV2Entry(entry(2), answers(receipt(h(7), "0x1"), null))).status).toBe("swapping");
    expect((await refreshV2Entry(entry(2), async () => { throw new Error("down"); })).status).toBe("swapping");
    expect((await refreshV2Entry(entry(2), answers({ blockHash: h(7), status: "0x1", transactionHash: h(99) }, receipt(h(7), "0x1")))).status).toBe("swapping");
    expect(readV2Journal().find(e => e.id === "swap-2")?.status).toBe("swapping");
    expect((await refreshV2Entry(entry(2), answers(receipt(h(7), "0x0"), receipt(h(7), "0x0")))).status).toBe("failed");

    recordV2Sent(approvingEntry(3, 3));
    const stored3 = readV2Journal().find(e => e.id === "swap-3") as V2JournalEntry;
    expect((await refreshV2Entry(stored3, answers(receipt(h(5), "0x1"), receipt(h(5), "0x1")))).status).toBe("approval-confirmed");

    const done = entry(4, { status: "confirmed" });
    expect(await refreshV2Entry(done, async () => { throw new Error("must not be called"); })).toBe(done);
  });
});
