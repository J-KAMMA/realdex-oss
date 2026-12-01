import { describe, expect, it } from "vitest";
import { Wallet, ZeroHash } from "ethers";
import {
  CCTP_V2_CHAINS, addressToBytes32, assertCctpBurnCalldata, buildCctpBurnPlan, buildCctpMintPlan, cctpMaxFee, encodeCctpV2Message, formatUsdc,
  parseCctpFees, parseCctpV2Message, readCctpFees, verifyCctpChain, verifyCctpMessage, waitForCctpAttestation,
  type CctpBurnPlan, type CctpFees, type CctpV2Chain, type CctpV2Message,
} from "./cctp-v2";
import type { V2Readers } from "./v2-route";

const BASE = CCTP_V2_CHAINS[8453], ARB = CCTP_V2_CHAINS[42161], BASE_SEPOLIA = CCTP_V2_CHAINS[84532], ARB_SEPOLIA = CCTP_V2_CHAINS[421614];
const NOW = 1_800_000_000;
const word = (n: bigint | number) => "0x" + BigInt(n).toString(16).padStart(64, "0");
const wordOf = (address: string) => "0x" + "0".repeat(24) + address.slice(2).toLowerCase();

type Overrides = { localTransmitter?: string; domain?: number; decimals?: number; chainId?: number; used?: Set<string>; usedValue?: bigint };
/** A fake chain that answers the identity reads, and usedNonces, for the table entry whose first host it is called with. */
function readersFor(overrides: Partial<Record<number, Overrides>> = {}): V2Readers {
  const byRpc = (rpcs: string[]) => { const c = Object.values(CCTP_V2_CHAINS).find(x => x.rpcs[0] === rpcs[0])!; return { c, o: overrides[c.chainId] ?? {} }; };
  return {
    chainId: async rpcs => { const { c, o } = byRpc(rpcs); return o.chainId ?? c.chainId; },
    head: async () => 1000,
    call: async (rpcs, to, data) => {
      const { c, o } = byRpc(rpcs);
      const sel = data.slice(0, 10);
      if (to.toLowerCase() === c.tokenMessenger.toLowerCase() && sel === "0x2c121921") return wordOf(o.localTransmitter ?? c.messageTransmitter);
      if (to.toLowerCase() === c.messageTransmitter.toLowerCase() && sel === "0x8d3638f4") return word(o.domain ?? c.domain);
      if (to.toLowerCase() === c.usdc.toLowerCase() && sel === "0x313ce567") return word(o.decimals ?? 6);
      if (to.toLowerCase() === c.messageTransmitter.toLowerCase() && sel === "0xfeb61724") return word(o.usedValue ?? (o.used?.has("0x" + data.slice(10)) ? 1n : 0n));
      return "0x"; // an address with no code answers nothing
    },
  };
}

const FEES = (over: Partial<CctpFees> = {}): CctpFees => ({ sourceDomain: 6, destinationDomain: 3, readAt: NOW, milliBps: { fast: 1300n, standard: 0n }, ...over });
const burner = Wallet.createRandom().address, recipient = Wallet.createRandom().address;
const plan = (over: Partial<Parameters<typeof buildCctpBurnPlan>[0]> = {}) => buildCctpBurnPlan({ from: BASE, to: ARB, amount: 1_000_000_000n, recipient, burner, speed: "standard", nowSeconds: NOW, readers: readersFor(), fees: FEES(), ...over });

type MessageOver = Partial<Omit<CctpV2Message, "body">> & { body?: Partial<CctpV2Message["body"]> };
function messageFor(p: CctpBurnPlan, over: MessageOver = {}): string {
  const from = CCTP_V2_CHAINS[p.sourceChainId], to = CCTP_V2_CHAINS[p.destinationChainId];
  const base: CctpV2Message = {
    version: 1, sourceDomain: from.domain, destinationDomain: to.domain, nonce: "0x" + "ab".repeat(32),
    sender: addressToBytes32(from.tokenMessenger), recipient: addressToBytes32(to.tokenMessenger), destinationCaller: ZeroHash,
    minFinalityThreshold: p.minFinalityThreshold, finalityThresholdExecuted: 2000,
    body: { version: 1, burnToken: addressToBytes32(from.usdc), mintRecipient: addressToBytes32(p.recipient), amount: p.amount, messageSender: addressToBytes32(p.burner), maxFee: p.maxFee, feeExecuted: 0n, expirationBlock: 0n },
  };
  return encodeCctpV2Message({ ...base, ...over, body: { ...base.body, ...over.body } });
}

describe("CCTP V2 chain table", () => {
  it("is frozen and holds the pinned mainnet and testnet chains", () => {
    expect(Object.isFrozen(CCTP_V2_CHAINS)).toBe(true);
    expect(Object.isFrozen(BASE) && Object.isFrozen(BASE.rpcs)).toBe(true);
    expect(Object.keys(CCTP_V2_CHAINS)).toEqual(["1", "10", "130", "137", "143", "146", "480", "999", "1329", "8453", "42161", "43114", "59144", "84532", "421614"]);
    expect([BASE, ARB, BASE_SEPOLIA, ARB_SEPOLIA].map(c => c.domain)).toEqual([6, 3, 6, 3]);
    const domains = Object.values(CCTP_V2_CHAINS).filter(c => c.network === "mainnet").map(c => [c.chainId, c.domain]);
    expect(Object.fromEntries(domains)).toEqual({ 1: 0, 10: 2, 130: 10, 137: 7, 143: 15, 146: 13, 480: 14, 999: 19, 1329: 16, 8453: 6, 42161: 3, 43114: 1, 59144: 11 });
    expect(BASE.irisHost).toBe("https://iris-api.circle.com");
    expect(ARB_SEPOLIA.irisHost).toBe("https://iris-api-sandbox.circle.com");
    for (const c of Object.values(CCTP_V2_CHAINS)) { expect(new Set(c.rpcs).size).toBe(c.rpcs.length); expect(c.rpcs.length).toBeGreaterThanOrEqual(2); expect(c.rpcs.length).toBeLessThanOrEqual(4); }
    for (const c of Object.values(CCTP_V2_CHAINS).filter(x => x.network === "mainnet")) {
      expect(c.tokenMessenger).toBe("0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d");
      expect(c.messageTransmitter).toBe("0x81D40F21F12A8F0E3252Bccb954D722d4c464B64");
      expect(c.irisHost).toBe("https://iris-api.circle.com");
    }
    const all = Object.values(CCTP_V2_CHAINS);
    expect(new Set(all.map(c => c.rpcs[0])).size).toBe(all.length); // the readers' test double finds a chain by its first host
    expect(new Set(all.flatMap(c => c.rpcs)).size).toBe(all.reduce((n, c) => n + c.rpcs.length, 0)); // no host serves two chains
    expect(new Set(all.filter(c => c.network === "mainnet").map(c => c.domain)).size).toBe(13);
  });
});

describe("verifyCctpChain", () => {
  it("accepts a chain whose contracts answer as pinned", async () => {
    expect(await verifyCctpChain(BASE, readersFor())).toEqual({ chainId: 8453, domain: 6, block: 1000 });
  });
  it("refuses a table look-alike", async () => {
    await expect(verifyCctpChain({ ...BASE }, readersFor())).rejects.toThrow("CCTP_CHAIN_UNKNOWN");
  });
  for (const [name, over] of Object.entries({
    "a wrong chain id": { chainId: 1 },
    "a different transmitter": { localTransmitter: "0x" + "11".repeat(20) },
    "a wrong domain": { domain: 7 },
    "wrong decimals": { decimals: 18 },
  } as Record<string, Overrides>)) {
    it(`fails closed on ${name}`, async () => {
      await expect(verifyCctpChain(BASE, readersFor({ 8453: over }))).rejects.toThrow("CCTP_IDENTITY_MISMATCH");
    });
  }
  it("fails closed when a contract has no code, or the hosts disagree", async () => {
    const empty: V2Readers = { ...readersFor(), call: async () => "0x" };
    await expect(verifyCctpChain(BASE, empty)).rejects.toThrow("CCTP_IDENTITY_MISMATCH");
    const split: V2Readers = { ...readersFor(), call: async () => { throw new Error("V01_PRICE_RPC_DIVERGENCE"); } };
    await expect(verifyCctpChain(BASE, split)).rejects.toThrow("CCTP_IDENTITY_MISMATCH");
  });
});

describe("fees", () => {
  const response = [{ finalityThreshold: 1000, minimumFee: 1.3 }, { finalityThreshold: 2000, minimumFee: 0 }];
  it("parses the Iris shape into milli-basis-points", () => {
    expect(parseCctpFees(response, 6, 3, NOW).milliBps).toEqual({ fast: 1300n, standard: 0n });
  });
  for (const [name, body] of Object.entries({
    "a non-array": { finalityThreshold: 1000, minimumFee: 1 },
    "an empty array": [],
    "an unknown threshold": [{ finalityThreshold: 1500, minimumFee: 1 }],
    "a duplicate threshold": [{ finalityThreshold: 1000, minimumFee: 1 }, { finalityThreshold: 1000, minimumFee: 2 }],
    "a string fee": [{ finalityThreshold: 1000, minimumFee: "1" }],
    "a negative fee": [{ finalityThreshold: 1000, minimumFee: -1 }],
    "a fee above 100 bps": [{ finalityThreshold: 1000, minimumFee: 101 }],
    "a fee finer than a milli-bp": [{ finalityThreshold: 1000, minimumFee: 1.00001 }],
    "an extra key": [{ finalityThreshold: 1000, minimumFee: 1, extra: 1 }],
    "a missing key": [{ finalityThreshold: 1000 }],
  } as Record<string, unknown>)) it(`rejects ${name}`, () => expect(() => parseCctpFees(body, 6, 3, NOW)).toThrow("CCTP_FEE_INVALID"));

  it("reads from the Iris host of the network, by domain", async () => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => { seen.push(url); return new Response(JSON.stringify(response)); }) as unknown as typeof fetch;
    const fees = await readCctpFees(BASE, ARB, fetchImpl);
    expect(seen).toEqual(["https://iris-api.circle.com/v2/burn/USDC/fees/6/3"]);
    expect(fees.milliBps.fast).toBe(1300n);
    await readCctpFees(BASE_SEPOLIA, ARB_SEPOLIA, fetchImpl);
    expect(seen[1]).toBe("https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/6/3");
  });
  it("fails closed on HTTP errors, junk and mixed networks", async () => {
    const status = (code: number, body = "[]") => (async () => new Response(body, { status: code })) as unknown as typeof fetch;
    await expect(readCctpFees(BASE, ARB, status(500))).rejects.toThrow("CCTP_FEE_INVALID");
    await expect(readCctpFees(BASE, ARB, status(200, "not json"))).rejects.toThrow("CCTP_FEE_INVALID");
    await expect(readCctpFees(BASE, ARB, status(200, "[]"))).rejects.toThrow("CCTP_FEE_INVALID");
    await expect(readCctpFees(BASE, ARB, (async () => { throw new TypeError("down"); }) as unknown as typeof fetch)).rejects.toThrow("CCTP_FEE_INVALID");
    await expect(readCctpFees(BASE, ARB_SEPOLIA, status(200, JSON.stringify(response)))).rejects.toThrow("CCTP_NETWORK_MIX");
  });

  it("rounds the cap up, and adds 0.5 bps of headroom only to fast", () => {
    // 1000 USDC at 1.3 bps is 0.13 USDC; fast adds 0.5 bps (0.05 USDC): 1.8 bps is 0.18 USDC.
    expect(cctpMaxFee(1_000_000_000n, "fast", FEES())).toBe(180_000n);
    expect(cctpMaxFee(1_000_000_000n, "standard", FEES())).toBe(0n);
    // 1.8 bps of 1 USDC is 180 units exactly; of 1_000_001 units it is 180.00018, which rounds up to 181.
    expect(cctpMaxFee(1_000_000n, "fast", FEES())).toBe(180n);
    expect(cctpMaxFee(1_000_001n, "fast", FEES())).toBe(181n);
    expect(cctpMaxFee(1n, "fast", FEES())).toBe(1n);
    expect(cctpMaxFee(1_000_000n, "standard", FEES({ milliBps: { standard: 1n } }))).toBe(1n);
    expect(() => cctpMaxFee(1_000_000n, "fast", FEES({ milliBps: { standard: 0n } }))).toThrow("CCTP_FEE_INVALID");
    expect(() => cctpMaxFee(0n, "fast", FEES())).toThrow("CCTP_PLAN_INVALID");
    expect(formatUsdc(180_000n)).toBe("0.180000");
    expect(formatUsdc(1_234_567_890n)).toBe("1234.567890");
  });
});

describe("buildCctpBurnPlan", () => {
  it("builds an exact approval and a depositForBurn that decode back to the request", async () => {
    const p = await plan();
    expect(p.approval.to).toBe(BASE.usdc);
    expect(p.approval.spender).toBe(BASE.tokenMessenger);
    expect(p.burn.to).toBe(BASE.tokenMessenger);
    expect(p.burn.data.startsWith("0x8e0250ee")).toBe(true);
    expect(p.approval.data.startsWith("0x095ea7b3")).toBe(true);
    expect(p.maxFee).toBe(0n);
    expect(p.minFinalityThreshold).toBe(2000);
    expect(p.minReceived).toBe(1_000_000_000n);
    expect(p.recipient).toBe(recipient);
    expect(() => assertCctpBurnCalldata(p)).not.toThrow();
  });
  it("uses the fast threshold and fee cap for fast", async () => {
    const p = await plan({ speed: "fast" });
    expect(p.minFinalityThreshold).toBe(1000);
    expect(p.maxFee).toBe(180_000n);
    expect(p.feeDisplay).toBe("0.180000");
    expect(p.minReceived).toBe(999_820_000n);
  });
  it("detects tampered calldata", async () => {
    const p = await plan();
    const evil = Wallet.createRandom().address;
    const other = await plan({ recipient: evil });
    expect(() => assertCctpBurnCalldata({ ...p, burn: other.burn })).toThrow("CCTP_PLAN_INVALID");
    expect(() => assertCctpBurnCalldata({ ...p, approval: { ...p.approval, data: p.approval.data.slice(0, -1) + "f" } })).toThrow("CCTP_PLAN_INVALID");
    expect(() => assertCctpBurnCalldata({ ...p, maxFee: 5n })).toThrow("CCTP_PLAN_INVALID");
  });
  it("refuses mixing mainnet and testnet, in either direction", async () => {
    await expect(plan({ to: ARB_SEPOLIA, fees: FEES() })).rejects.toThrow("CCTP_NETWORK_MIX");
    await expect(plan({ from: BASE_SEPOLIA })).rejects.toThrow("CCTP_NETWORK_MIX");
    const OP = CCTP_V2_CHAINS[10];
    await expect(plan({ from: OP, to: ARB_SEPOLIA, fees: FEES() })).rejects.toThrow("CCTP_NETWORK_MIX");
    await expect(plan({ from: BASE_SEPOLIA, to: OP, fees: FEES() })).rejects.toThrow("CCTP_NETWORK_MIX");
  });
  it("works on the testnet pair", async () => {
    const p = await plan({ from: BASE_SEPOLIA, to: ARB_SEPOLIA });
    expect(p.network).toBe("testnet");
    expect(p.approval.spender).toBe(BASE_SEPOLIA.tokenMessenger);
  });
  it("refuses bad amounts, recipients, speeds and the same chain", async () => {
    await expect(plan({ amount: 0n })).rejects.toThrow("CCTP_PLAN_INVALID");
    await expect(plan({ amount: -1n })).rejects.toThrow("CCTP_PLAN_INVALID");
    // 1 unit at fast carries a 1 unit cap: the fee would eat the whole amount.
    await expect(plan({ amount: 1n, speed: "fast" })).rejects.toThrow("CCTP_PLAN_INVALID");
    await expect(plan({ recipient: "0x" + "00".repeat(20) })).rejects.toThrow("CCTP_PLAN_INVALID");
    await expect(plan({ recipient: "not an address" })).rejects.toThrow();
    await expect(plan({ speed: "instant" as never })).rejects.toThrow("CCTP_PLAN_INVALID");
    await expect(plan({ to: BASE })).rejects.toThrow("CCTP_PLAN_INVALID");
    await expect(plan({ to: { ...ARB } })).rejects.toThrow("CCTP_CHAIN_UNKNOWN");
  });
  it("refuses stale, mismatched or missing fees", async () => {
    await expect(plan({ fees: FEES({ readAt: NOW - 301 }) })).rejects.toThrow("CCTP_FEE_INVALID");
    await expect(plan({ fees: FEES({ readAt: NOW + 3600 }) })).rejects.toThrow("CCTP_FEE_INVALID");
    await expect(plan({ fees: FEES({ sourceDomain: 3, destinationDomain: 6 }) })).rejects.toThrow("CCTP_FEE_INVALID");
    await expect(plan({ speed: "fast", fees: FEES({ milliBps: { standard: 0n } }) })).rejects.toThrow("CCTP_FEE_INVALID");
  });
  it("fails closed when either chain's identity does not hold", async () => {
    await expect(plan({ readers: readersFor({ 8453: { domain: 9 } }) })).rejects.toThrow("CCTP_IDENTITY_MISMATCH");
    await expect(plan({ readers: readersFor({ 42161: { localTransmitter: "0x" + "22".repeat(20) } }) })).rejects.toThrow("CCTP_IDENTITY_MISMATCH");
  });
});

describe("attestation polling", () => {
  const tx = "0x" + "12".repeat(32);
  const pending = JSON.stringify({ messages: [{ status: "pending_confirmations", attestation: "PENDING", message: "0x", cctpVersion: 2 }] });
  const doneFor = (message: string, attestation = "0x" + "ee".repeat(65)) => JSON.stringify({ messages: [{ status: "complete", attestation, message, eventNonce: "0x" + "ab".repeat(32), cctpVersion: 2 }] });
  const sequence = (...responses: Array<[number, string]>) => { const urls: string[] = []; let i = 0; return { urls, fetchImpl: (async (url: string) => { urls.push(url); const [status, body] = responses[Math.min(i++, responses.length - 1)]; return new Response(body, { status }); }) as unknown as typeof fetch }; };

  it("waits through 404, busy and pending, then returns the complete message", async () => {
    const p = await plan();
    const message = messageFor(p);
    const s = sequence([404, '{"error":"Message not found"}'], [429, ""], [200, pending], [200, doneFor(message)]);
    const got = await waitForCctpAttestation({ from: BASE, txHash: tx, fetchImpl: s.fetchImpl, pollMs: 1, timeoutMs: 5000 });
    expect(got.message).toBe(message);
    expect(got.attestation).toBe("0x" + "ee".repeat(65));
    expect(s.urls).toHaveLength(4);
    expect(s.urls[0]).toBe(`https://iris-api.circle.com/v2/messages/6?transactionHash=${tx}`);
  });
  it("times out while still pending", async () => {
    const s = sequence([200, pending]);
    await expect(waitForCctpAttestation({ from: BASE, txHash: tx, fetchImpl: s.fetchImpl, pollMs: 5, timeoutMs: 30 })).rejects.toThrow("CCTP_ATTESTATION_TIMEOUT");
  });
  it("fails closed on malformed, ambiguous or truncated answers", async () => {
    const p = await plan();
    const message = messageFor(p);
    const run = (body: string) => waitForCctpAttestation({ from: BASE, txHash: tx, fetchImpl: sequence([200, body]).fetchImpl, pollMs: 1, timeoutMs: 50 });
    await expect(run("junk")).rejects.toThrow("CCTP_ATTESTATION_INVALID");
    await expect(run("{}")).rejects.toThrow("CCTP_ATTESTATION_INVALID");
    await expect(run(doneFor(message, "0x" + "ee".repeat(64)))).rejects.toThrow("CCTP_ATTESTATION_INVALID");
    await expect(run(doneFor(message.slice(0, -2)))).rejects.toThrow("CCTP_ATTESTATION_INVALID");
    await expect(run(doneFor(message, "PENDING"))).rejects.toThrow("CCTP_ATTESTATION_INVALID");
    const two = JSON.parse(doneFor(message)); two.messages.push(two.messages[0]);
    await expect(run(JSON.stringify(two))).rejects.toThrow("CCTP_ATTESTATION_AMBIGUOUS");
    await expect(waitForCctpAttestation({ from: BASE, txHash: "0x1234", fetchImpl: fetch })).rejects.toThrow("CCTP_ATTESTATION_INVALID");
  });
});

describe("message parsing and verification", () => {
  it("round-trips every field", async () => {
    const p = await plan({ speed: "fast" });
    const m = parseCctpV2Message(messageFor(p, { body: { feeExecuted: 130_000n, expirationBlock: 77n }, finalityThresholdExecuted: 1000 }));
    expect(m).toMatchObject({ version: 1, sourceDomain: 6, destinationDomain: 3, nonce: "0x" + "ab".repeat(32), minFinalityThreshold: 1000, finalityThresholdExecuted: 1000 });
    expect(m.sender).toBe(addressToBytes32(BASE.tokenMessenger));
    expect(m.recipient).toBe(addressToBytes32(ARB.tokenMessenger));
    expect(m.body).toEqual({ version: 1, burnToken: addressToBytes32(BASE.usdc), mintRecipient: addressToBytes32(recipient), amount: 1_000_000_000n, messageSender: addressToBytes32(burner), maxFee: 180_000n, feeExecuted: 130_000n, expirationBlock: 77n });
  });
  it("rejects wrong length, version and non-hex", async () => {
    const p = await plan();
    const message = messageFor(p);
    expect(() => parseCctpV2Message(message + "00")).toThrow("CCTP_MESSAGE_INVALID");
    expect(() => parseCctpV2Message(message.slice(0, -2))).toThrow("CCTP_MESSAGE_INVALID");
    expect(() => parseCctpV2Message("0x" + "zz".repeat(376))).toThrow("CCTP_MESSAGE_INVALID");
    expect(() => parseCctpV2Message(messageFor(p, { version: 0 }))).toThrow("CCTP_MESSAGE_INVALID");
    expect(() => parseCctpV2Message(messageFor(p, { body: { version: 2 } }))).toThrow("CCTP_MESSAGE_INVALID");
    expect(() => parseCctpV2Message(1 as never)).toThrow("CCTP_MESSAGE_INVALID");
  });
  it("accepts the planned message, including a fee within the cap", async () => {
    const p = await plan({ speed: "fast" });
    expect(() => verifyCctpMessage(messageFor(p, { finalityThresholdExecuted: 1000, body: { feeExecuted: 180_000n } }), p)).not.toThrow();
    expect(() => verifyCctpMessage(messageFor(p, { finalityThresholdExecuted: 2000 }), p)).not.toThrow();
  });
  const mutations: Record<string, (p: CctpBurnPlan) => MessageOver> = {
    "another source domain": () => ({ sourceDomain: 0 }),
    "another destination domain": () => ({ destinationDomain: 2 }),
    "an unfilled nonce": () => ({ nonce: ZeroHash }),
    "another sender": () => ({ sender: addressToBytes32(Wallet.createRandom().address) }),
    "another recipient contract": () => ({ recipient: addressToBytes32(Wallet.createRandom().address) }),
    "a destination caller": () => ({ destinationCaller: addressToBytes32(Wallet.createRandom().address) }),
    "another min finality": () => ({ minFinalityThreshold: 1000 }),
    "an executed threshold below the minimum": () => ({ minFinalityThreshold: 2000, finalityThresholdExecuted: 1000 }),
    "an unknown executed threshold": () => ({ finalityThresholdExecuted: 1500 }),
    "another burn token": () => ({ body: { burnToken: addressToBytes32(Wallet.createRandom().address) } }),
    "another mint recipient": () => ({ body: { mintRecipient: addressToBytes32(Wallet.createRandom().address) } }),
    "another amount": p => ({ body: { amount: p.amount + 1n } }),
    "another burner": () => ({ body: { messageSender: addressToBytes32(Wallet.createRandom().address) } }),
    "another max fee": p => ({ body: { maxFee: p.maxFee + 1n } }),
  };
  for (const [name, mutate] of Object.entries(mutations)) it(`refuses ${name}`, async () => {
    const p = await plan();
    expect(() => verifyCctpMessage(messageFor(p, mutate(p)), p)).toThrow("CCTP_MESSAGE_MISMATCH");
  });
  it("refuses a fee above the cap", async () => {
    const p = await plan({ speed: "fast" });
    expect(() => verifyCctpMessage(messageFor(p, { finalityThresholdExecuted: 1000, body: { feeExecuted: 180_001n } }), p)).toThrow("CCTP_MESSAGE_MISMATCH");
  });
});

describe("buildCctpMintPlan", () => {
  const attestation = "0x" + "ee".repeat(65);
  it("builds receiveMessage on the destination and expects amount minus the fee taken", async () => {
    const p = await plan({ speed: "fast" });
    const message = messageFor(p, { finalityThresholdExecuted: 1000, body: { feeExecuted: 130_000n } });
    const mint = await buildCctpMintPlan({ to: ARB, message, attestation, readers: readersFor(), plan: p });
    expect(mint.mint.to).toBe(ARB.messageTransmitter);
    expect(mint.mint.data.startsWith("0x57ecfd28")).toBe(true);
    expect(mint.mint.data.toLowerCase()).toContain(message.slice(2));
    expect(mint.mint.data.toLowerCase()).toContain(attestation.slice(2));
    expect(mint).toMatchObject({ chainId: 42161, domain: 3, recipient, amount: 1_000_000_000n, feeExecuted: 130_000n, expectedMinted: 999_870_000n, nonce: "0x" + "ab".repeat(32) });
  });
  it("works without a burn plan when the message names a sibling chain's pinned contracts", async () => {
    const p = await plan();
    const mint = await buildCctpMintPlan({ to: ARB, message: messageFor(p), attestation, readers: readersFor() });
    expect(mint.expectedMinted).toBe(p.amount);
  });
  it("fails with CCTP_ALREADY_RECEIVED when the nonce is used", async () => {
    const p = await plan();
    const message = messageFor(p);
    const used = new Set(["0x" + "ab".repeat(32)]);
    await expect(buildCctpMintPlan({ to: ARB, message, attestation, readers: readersFor({ 42161: { used } }), plan: p })).rejects.toThrow("CCTP_ALREADY_RECEIVED");
  });
  it("fails closed on an unreadable or odd usedNonces answer", async () => {
    const p = await plan();
    await expect(buildCctpMintPlan({ to: ARB, message: messageFor(p), attestation, readers: readersFor({ 42161: { usedValue: 2n } }) })).rejects.toThrow("CCTP_IDENTITY_MISMATCH");
  });
  it("refuses a message for another destination, another burn plan or a bad attestation", async () => {
    const p = await plan();
    const message = messageFor(p);
    await expect(buildCctpMintPlan({ to: BASE, message, attestation, readers: readersFor() })).rejects.toThrow("CCTP_MESSAGE_MISMATCH");
    await expect(buildCctpMintPlan({ to: ARB_SEPOLIA, message, attestation, readers: readersFor() })).rejects.toThrow("CCTP_MESSAGE_MISMATCH");
    const other = await plan({ amount: 2_000_000_000n });
    await expect(buildCctpMintPlan({ to: ARB, message, attestation, readers: readersFor(), plan: other })).rejects.toThrow("CCTP_MESSAGE_MISMATCH");
    await expect(buildCctpMintPlan({ to: ARB, message, attestation: "0x" + "ee".repeat(64), readers: readersFor() })).rejects.toThrow("CCTP_ATTESTATION_INVALID");
    await expect(buildCctpMintPlan({ to: ARB, message: messageFor(p, { body: { mintRecipient: "0x" + "11".repeat(32) } }), attestation, readers: readersFor() })).rejects.toThrow("CCTP_MESSAGE_MISMATCH");
  });
  it("fails closed when the destination identity does not hold", async () => {
    const p = await plan();
    await expect(buildCctpMintPlan({ to: ARB, message: messageFor(p), attestation, readers: readersFor({ 42161: { domain: 1 } }) })).rejects.toThrow("CCTP_IDENTITY_MISMATCH");
  });
});
