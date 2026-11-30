import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AbiCoder, Interface, SigningKey, Wallet, ZeroHash, hexlify, id, keccak256, randomBytes } from "ethers";
import { CCTP_V2_CHAINS, buildCctpBurnPlan, buildCctpMintPlan, encodeCctpV2Message, parseCctpV2Message, verifyCctpChain, verifyCctpMessage, type CctpBurnPlan, type CctpFees } from "./cctp-v2";
import type { V2Readers } from "./v2-route";

// Circle CCTP V2 USDC bridge, Base to Arbitrum One, on two local anvil forks of the real
// mainnet contracts. Nothing reaches a public network: the forks only read state. The burn is
// real (the pinned TokenMessengerV2 burns real forked USDC); Circle's part is played by a
// throwaway attester key that the forked MessageTransmitterV2's own attester manager enables.
// No key is loaded from anywhere: every key is created here at run time.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.cctp-fork.config.ts
const ANVIL = process.env.REALDEX_ANVIL ?? "anvil";
const BASE = CCTP_V2_CHAINS[8453], ARB = CCTP_V2_CHAINS[42161];
const BASE_FORK = process.env.REALDEX_CCTP_BASE_FORK_URL ?? "https://mainnet.base.org";
const ARB_FORK = process.env.REALDEX_CCTP_ARB_FORK_URL ?? "https://arb1.arbitrum.io/rpc";
const PORT = 19545 + Math.floor(Math.random() * 500) * 2;

const USDC = new Interface(["function balanceOf(address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);
const MT = new Interface(["event MessageSent(bytes message)", "function attesterManager() view returns (address)", "function enableAttester(address)", "function setSignatureThreshold(uint256)", "function isEnabledAttester(address) view returns (bool)"]);
const MESSAGE_SENT = id("MessageSent(bytes)");

type Node = { url: string; process?: ChildProcess; call: (method: string, params?: unknown[]) => Promise<any>; send: (from: string, to: string, data: string) => Promise<{ status: string; logs: Array<{ address: string; topics: string[]; data: string }> }>; view: (to: string, data: string) => Promise<bigint> };
let nextId = 0;
function node(url: string): Node {
  const call = async (method: string, params: unknown[] = []): Promise<any> => {
    const response = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++nextId, method, params }) });
    const body = await response.json() as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(body.error.message);
    return body.result;
  };
  const send = async (from: string, to: string, data: string) => {
    const hash = await call("eth_sendTransaction", [{ from, to, data, value: "0x0" }]);
    for (let i = 0; i < 100; i++) {
      const receipt = await call("eth_getTransactionReceipt", [hash]);
      if (receipt) return receipt;
      await new Promise(r => setTimeout(r, 200));
    }
    throw new Error("receipt not found: " + hash);
  };
  const view = async (to: string, data: string) => BigInt(await call("eth_call", [{ to, data }, "latest"]));
  return { url, call, send, view };
}
const base = node(`http://127.0.0.1:${PORT}`), arb = node(`http://127.0.0.1:${PORT + 1}`);

// The forks answer for every host in the table: one local node stands in for both, which is the point of a fork test.
const forkOf = (rpcs: string[]) => rpcs[0] === BASE.rpcs[0] ? base : rpcs[0] === ARB.rpcs[0] ? arb : (() => { throw new Error("unexpected host " + rpcs[0]); })();
const readers: V2Readers = {
  chainId: async rpcs => Number(BigInt(await forkOf(rpcs).call("eth_chainId"))),
  head: async rpcs => Number(BigInt(await forkOf(rpcs).call("eth_blockNumber"))),
  call: async (rpcs, to, data, block) => String(await forkOf(rpcs).call("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(),
};

// A fixed fee table: the test must not depend on what Circle publishes today.
const fees = (): CctpFees => ({ sourceDomain: 6, destinationDomain: 3, readAt: Math.floor(Date.now() / 1000), milliBps: { fast: 1300n, standard: 0n } });

async function startAnvil(forkUrl: string, port: number, chainId: number): Promise<ChildProcess> {
  const child = spawn(ANVIL, ["--fork-url", forkUrl, "--port", String(port), "--chain-id", String(chainId), "--retries", "8", "--timeout", "60000", "--silent"], { stdio: "ignore" });
  const n = node(`http://127.0.0.1:${port}`);
  for (let i = 0; i < 200; i++) { try { await n.call("eth_blockNumber"); return child; } catch { await new Promise(r => setTimeout(r, 300)); } }
  child.kill("SIGTERM");
  throw new Error("anvil did not start on " + port);
}

/** Gives `holder` forked USDC by writing the FiatToken balance mapping; finds the slot by trying and reading balanceOf back. */
async function fundUsdc(holder: string, amount: bigint): Promise<void> {
  const abi = AbiCoder.defaultAbiCoder();
  for (let slot = 0; slot < 24; slot++) {
    const key = keccak256(abi.encode(["address", "uint256"], [holder, slot]));
    await base.call("anvil_setStorageAt", [BASE.usdc, key, "0x" + amount.toString(16).padStart(64, "0")]);
    if (await base.view(BASE.usdc, USDC.encodeFunctionData("balanceOf", [holder])) === amount) return;
    await base.call("anvil_setStorageAt", [BASE.usdc, key, ZeroHash]);
  }
  throw new Error("USDC balance slot not found");
}

/** Plays Circle on Arbitrum: a throwaway attester is enabled by the contract's own attester manager, and signs the message. */
async function attest(message: string, executed: { nonce: string; finalityThresholdExecuted: number; feeExecuted: bigint }, attester: { privateKey: string }): Promise<{ message: string; attestation: string }> {
  const parsed = parseCctpV2Message(message);
  const filled = encodeCctpV2Message({ ...parsed, nonce: executed.nonce, finalityThresholdExecuted: executed.finalityThresholdExecuted, body: { ...parsed.body, feeExecuted: executed.feeExecuted } });
  // MessageTransmitterV2 recovers signers from keccak256(message) directly, 65 bytes each (r, s, v), in strictly increasing signer order. One signer, threshold one.
  const attestation = new SigningKey(attester.privateKey).sign(keccak256(filled)).serialized;
  return { message: filled, attestation };
}

let attesterManager: string;
const attester = Wallet.createRandom();
const dev = { base: "", arb: "" };

describe("CCTP V2 Base to Arbitrum One on mainnet forks", () => {
  beforeAll(async () => {
    const [b, a] = await Promise.all([startAnvil(BASE_FORK, PORT, 8453), startAnvil(ARB_FORK, PORT + 1, 42161)]);
    base.process = b; arb.process = a;
    dev.base = (await base.call("eth_accounts") as string[])[0];
    dev.arb = (await arb.call("eth_accounts") as string[])[0];

    // Arbitrum: enable the throwaway attester and lower the threshold to one signature.
    attesterManager = "0x" + (await arb.call("eth_call", [{ to: ARB.messageTransmitter, data: MT.encodeFunctionData("attesterManager") }, "latest"]) as string).slice(26);
    await arb.call("anvil_setBalance", [attesterManager, "0x" + (10n ** 18n).toString(16)]);
    await arb.call("anvil_impersonateAccount", [attesterManager]);
    expect((await arb.send(attesterManager, ARB.messageTransmitter, MT.encodeFunctionData("enableAttester", [attester.address]))).status).toBe("0x1");
    expect((await arb.send(attesterManager, ARB.messageTransmitter, MT.encodeFunctionData("setSignatureThreshold", [1]))).status).toBe("0x1");
    expect(await arb.view(ARB.messageTransmitter, MT.encodeFunctionData("isEnabledAttester", [attester.address]))).toBe(1n);
  }, 180_000);
  afterAll(() => { base.process?.kill("SIGTERM"); arb.process?.kill("SIGTERM"); });

  it("proves both chains' identity on the forks", async () => {
    expect((await verifyCctpChain(BASE, readers)).domain).toBe(6);
    expect((await verifyCctpChain(ARB, readers)).domain).toBe(3);
  });

  async function burn(speed: "standard" | "fast", amount: bigint): Promise<{ plan: CctpBurnPlan; message: string; recipient: string }> {
    const recipient = Wallet.createRandom().address;
    await fundUsdc(dev.base, amount);
    const plan = await buildCctpBurnPlan({ from: BASE, to: ARB, amount, recipient, burner: dev.base, speed, readers, fees: fees() });
    expect((await base.send(dev.base, plan.approval.to, plan.approval.data)).status).toBe("0x1");
    const receipt = await base.send(dev.base, plan.burn.to, plan.burn.data);
    expect(receipt.status).toBe("0x1");
    expect(await base.view(BASE.usdc, USDC.encodeFunctionData("balanceOf", [dev.base]))).toBe(0n);
    const sent = receipt.logs.filter(l => l.topics[0] === MESSAGE_SENT && l.address.toLowerCase() === BASE.messageTransmitter.toLowerCase());
    expect(sent).toHaveLength(1);
    const [message] = AbiCoder.defaultAbiCoder().decode(["bytes"], sent[0].data) as unknown as [string];
    return { plan, message, recipient };
  }

  it("burns on Base at standard speed, mints on Arbitrum exactly amount minus the fee, and refuses a second receive", async () => {
    const amount = 25_000_000n; // 25 USDC
    const { plan, message, recipient } = await burn("standard", amount);
    expect(plan.maxFee).toBe(0n);
    // The burn event carries no nonce yet: Circle fills it in with the attestation.
    expect(parseCctpV2Message(message).nonce).toBe(ZeroHash);
    const nonce = hexlify(randomBytes(32));
    const attested = await attest(message, { nonce, finalityThresholdExecuted: 2000, feeExecuted: 0n }, attester);
    const parsed = verifyCctpMessage(attested.message, plan);
    expect(parsed.nonce).toBe(nonce);

    const mint = await buildCctpMintPlan({ to: ARB, message: attested.message, attestation: attested.attestation, readers, plan });
    expect(mint.expectedMinted).toBe(amount);
    const before = await arb.view(ARB.usdc, USDC.encodeFunctionData("balanceOf", [recipient]));
    expect(before).toBe(0n);
    expect((await arb.send(dev.arb, mint.mint.to, mint.mint.data)).status).toBe("0x1");
    expect(await arb.view(ARB.usdc, USDC.encodeFunctionData("balanceOf", [recipient]))).toBe(before + mint.expectedMinted);

    await expect(buildCctpMintPlan({ to: ARB, message: attested.message, attestation: attested.attestation, readers, plan })).rejects.toThrow("CCTP_ALREADY_RECEIVED");
    // The contract agrees: replaying the same receive is refused on chain too.
    await expect(arb.send(dev.arb, mint.mint.to, mint.mint.data)).rejects.toThrow();
  }, 120_000);

  it("burns at fast speed with a fee cap, and the recipient receives exactly amount minus the fee taken", async () => {
    const amount = 1_000_000_000n; // 1000 USDC
    const { plan, message, recipient } = await burn("fast", amount);
    expect(plan.maxFee).toBe(180_000n);
    const feeExecuted = 130_000n;
    const nonce = hexlify(randomBytes(32));
    const attested = await attest(message, { nonce, finalityThresholdExecuted: 1000, feeExecuted }, attester);
    verifyCctpMessage(attested.message, plan);
    const mint = await buildCctpMintPlan({ to: ARB, message: attested.message, attestation: attested.attestation, readers, plan });
    expect(mint.expectedMinted).toBe(amount - feeExecuted);
    expect((await arb.send(dev.arb, mint.mint.to, mint.mint.data)).status).toBe("0x1");
    expect(await arb.view(ARB.usdc, USDC.encodeFunctionData("balanceOf", [recipient]))).toBe(amount - feeExecuted);
    await expect(buildCctpMintPlan({ to: ARB, message: attested.message, attestation: attested.attestation, readers, plan })).rejects.toThrow("CCTP_ALREADY_RECEIVED");
  }, 120_000);

  it("refuses a message the attester signed for a different amount than planned", async () => {
    const { plan, message } = await burn("standard", 5_000_000n);
    const forged = parseCctpV2Message(message);
    const tampered = encodeCctpV2Message({ ...forged, nonce: "0x" + "cd".repeat(32), finalityThresholdExecuted: 2000, body: { ...forged.body, amount: 50_000_000n } });
    expect(() => verifyCctpMessage(tampered, plan)).toThrow("CCTP_MESSAGE_MISMATCH");
  }, 60_000);
});

// A second pair on its own two forks: Optimism to Base, fast speed, so the table's newer
// mainnet entries are exercised by a real burn and a real receive too.
const OP = CCTP_V2_CHAINS[10];
const OP_FORK = process.env.REALDEX_CCTP_OP_FORK_URL ?? "https://mainnet.optimism.io";
const BASE2_FORK = process.env.REALDEX_CCTP_BASE_FORK_URL ?? "https://mainnet.base.org";
const op = node(`http://127.0.0.1:${PORT + 2}`), base2 = node(`http://127.0.0.1:${PORT + 3}`);
const forkOf2 = (rpcs: string[]) => rpcs[0] === OP.rpcs[0] ? op : rpcs[0] === BASE.rpcs[0] ? base2 : (() => { throw new Error("unexpected host " + rpcs[0]); })();
const readers2: V2Readers = {
  chainId: async rpcs => Number(BigInt(await forkOf2(rpcs).call("eth_chainId"))),
  head: async rpcs => Number(BigInt(await forkOf2(rpcs).call("eth_blockNumber"))),
  call: async (rpcs, to, data, block) => String(await forkOf2(rpcs).call("eth_call", [{ to, data }, "0x" + block.toString(16)])).toLowerCase(),
};
const fees2 = (): CctpFees => ({ sourceDomain: 2, destinationDomain: 6, readAt: Math.floor(Date.now() / 1000), milliBps: { fast: 1300n, standard: 0n } });

describe("CCTP V2 Optimism to Base on mainnet forks", () => {
  const dev2 = { op: "", base: "" };
  beforeAll(async () => {
    const [o, b] = await Promise.all([startAnvil(OP_FORK, PORT + 2, 10), startAnvil(BASE2_FORK, PORT + 3, 8453)]);
    op.process = o; base2.process = b;
    dev2.op = (await op.call("eth_accounts") as string[])[0];
    dev2.base = (await base2.call("eth_accounts") as string[])[0];
    const manager = "0x" + (await base2.call("eth_call", [{ to: BASE.messageTransmitter, data: MT.encodeFunctionData("attesterManager") }, "latest"]) as string).slice(26);
    await base2.call("anvil_setBalance", [manager, "0x" + (10n ** 18n).toString(16)]);
    await base2.call("anvil_impersonateAccount", [manager]);
    expect((await base2.send(manager, BASE.messageTransmitter, MT.encodeFunctionData("enableAttester", [attester.address]))).status).toBe("0x1");
    expect((await base2.send(manager, BASE.messageTransmitter, MT.encodeFunctionData("setSignatureThreshold", [1]))).status).toBe("0x1");
  }, 180_000);
  afterAll(() => { op.process?.kill("SIGTERM"); base2.process?.kill("SIGTERM"); });

  async function fundOp(holder: string, amount: bigint): Promise<void> {
    const abi = AbiCoder.defaultAbiCoder();
    for (let slot = 0; slot < 24; slot++) {
      const key = keccak256(abi.encode(["address", "uint256"], [holder, slot]));
      await op.call("anvil_setStorageAt", [OP.usdc, key, "0x" + amount.toString(16).padStart(64, "0")]);
      if (await op.view(OP.usdc, USDC.encodeFunctionData("balanceOf", [holder])) === amount) return;
      await op.call("anvil_setStorageAt", [OP.usdc, key, ZeroHash]);
    }
    throw new Error("USDC balance slot not found");
  }

  it("proves both chains' identity and carries a fast burn across with exactly amount minus the fee", async () => {
    expect((await verifyCctpChain(OP, readers2)).domain).toBe(2);
    expect((await verifyCctpChain(BASE, readers2)).domain).toBe(6);
    const amount = 200_000_000n; // 200 USDC
    const recipient = Wallet.createRandom().address;
    await fundOp(dev2.op, amount);
    const plan = await buildCctpBurnPlan({ from: OP, to: BASE, amount, recipient, burner: dev2.op, speed: "fast", readers: readers2, fees: fees2() });
    expect(plan.maxFee).toBe(36_000n);
    expect((await op.send(dev2.op, plan.approval.to, plan.approval.data)).status).toBe("0x1");
    const receipt = await op.send(dev2.op, plan.burn.to, plan.burn.data);
    expect(receipt.status).toBe("0x1");
    expect(await op.view(OP.usdc, USDC.encodeFunctionData("balanceOf", [dev2.op]))).toBe(0n);
    const sent = receipt.logs.filter(l => l.topics[0] === MESSAGE_SENT && l.address.toLowerCase() === OP.messageTransmitter.toLowerCase());
    expect(sent).toHaveLength(1);
    const [message] = AbiCoder.defaultAbiCoder().decode(["bytes"], sent[0].data) as unknown as [string];
    const feeExecuted = 26_000n;
    const attested = await attest(message, { nonce: hexlify(randomBytes(32)), finalityThresholdExecuted: 1000, feeExecuted }, attester);
    verifyCctpMessage(attested.message, plan);
    const mint = await buildCctpMintPlan({ to: BASE, message: attested.message, attestation: attested.attestation, readers: readers2, plan });
    expect(mint.expectedMinted).toBe(amount - feeExecuted);
    expect((await base2.send(dev2.base, mint.mint.to, mint.mint.data)).status).toBe("0x1");
    expect(await base2.view(BASE.usdc, USDC.encodeFunctionData("balanceOf", [recipient]))).toBe(amount - feeExecuted);
    await expect(buildCctpMintPlan({ to: BASE, message: attested.message, attestation: attested.attestation, readers: readers2, plan })).rejects.toThrow("CCTP_ALREADY_RECEIVED");
  }, 180_000);
});
