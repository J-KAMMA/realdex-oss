// Ported from J-KAMMA/realdex-oss src/v01/cctp-v2.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { Interface, ZeroHash, getAddress } from "ethers";
import { liveV2Readers, type V2Readers } from "./v2-route";

// A minimal Circle CCTP V2 USDC bridge between two EVM chains, signed end to end by the user.
// There is no forwarder, relayer or BridgeKit in this path: the user approves USDC, burns it on
// the source chain, waits for Circle's attestation, then mints on the destination themselves.
// Nothing here signs or sends: it reads (agreed across every listed host), checks, and builds
// calldata the caller must still show to the user and have signed locally.

export type CctpNetwork = "mainnet" | "testnet";
export type CctpSpeed = "standard" | "fast";
export type CctpV2Chain = {
  readonly network: CctpNetwork;
  readonly chainId: number;
  readonly domain: number;
  readonly usdc: string;
  readonly tokenMessenger: string;
  readonly messageTransmitter: string;
  readonly rpcs: readonly string[];
  readonly irisHost: string;
};

const IRIS_MAINNET = "https://iris-api.circle.com";
const IRIS_TESTNET = "https://iris-api-sandbox.circle.com";
const TM_MAINNET = "0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d";
const MT_MAINNET = "0x81D40F21F12A8F0E3252Bccb954D722d4c464B64";
const TM_TESTNET = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";
const MT_TESTNET = "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275";

const chain = (c: CctpV2Chain): CctpV2Chain => Object.freeze({ ...c, rpcs: Object.freeze([...c.rpcs]) });

/** The only chains this bridge will touch. Mainnet and testnet entries are never mixed in one transfer. */
export const CCTP_V2_CHAINS: Readonly<Record<number, CctpV2Chain>> = Object.freeze({
  8453: chain({ network: "mainnet", chainId: 8453, domain: 6, usdc: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://base-rpc.publicnode.com", "https://base.drpc.org", "https://mainnet.base.org"], irisHost: IRIS_MAINNET }),
  42161: chain({ network: "mainnet", chainId: 42161, domain: 3, usdc: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://arb1.arbitrum.io/rpc", "https://arbitrum.drpc.org", "https://arbitrum-one-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  1: chain({ network: "mainnet", chainId: 1, domain: 0, usdc: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://ethereum-rpc.publicnode.com", "https://eth.drpc.org", "https://eth.rpc.blxrbdn.com", "https://ethereum.reth.rs/rpc"], irisHost: IRIS_MAINNET }),
  10: chain({ network: "mainnet", chainId: 10, domain: 2, usdc: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://mainnet.optimism.io", "https://1rpc.io/op", "https://optimism-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  130: chain({ network: "mainnet", chainId: 130, domain: 10, usdc: "0x078D782b760474a361dDA0AF3839290b0EF57AD6", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://mainnet.unichain.org", "https://unichain-rpc.publicnode.com", "https://unichain.drpc.org"], irisHost: IRIS_MAINNET }),
  137: chain({ network: "mainnet", chainId: 137, domain: 7, usdc: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://polygon.drpc.org", "https://1rpc.io/matic", "https://polygon-bor-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  143: chain({ network: "mainnet", chainId: 143, domain: 15, usdc: "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.monad.xyz", "https://monad-mainnet.drpc.org"], irisHost: IRIS_MAINNET }),
  146: chain({ network: "mainnet", chainId: 146, domain: 13, usdc: "0x29219dd400f2Bf60E5a23d13Be72B486D4038894", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.soniclabs.com", "https://sonic-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  480: chain({ network: "mainnet", chainId: 480, domain: 14, usdc: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://worldchain-mainnet.g.alchemy.com/public", "https://480.rpc.thirdweb.com", "https://worldchain.drpc.org"], irisHost: IRIS_MAINNET }),
  999: chain({ network: "mainnet", chainId: 999, domain: 19, usdc: "0xb88339CB7199b77E23DB6E890353E22632Ba630f", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.hyperliquid.xyz/evm", "https://hyperliquid.drpc.org"], irisHost: IRIS_MAINNET }),
  1329: chain({ network: "mainnet", chainId: 1329, domain: 16, usdc: "0xe15fC38F6D8c56aF07bbCBe3BAf5708A2Bf42392", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://evm-rpc.sei-apis.com", "https://sei-evm-rpc.publicnode.com"], irisHost: IRIS_MAINNET }),
  43114: chain({ network: "mainnet", chainId: 43114, domain: 1, usdc: "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://avalanche-c-chain-rpc.publicnode.com", "https://avalanche.drpc.org", "https://avax.api.pocket.network", "https://api.avax.network/ext/bc/C/rpc"], irisHost: IRIS_MAINNET }),
  59144: chain({ network: "mainnet", chainId: 59144, domain: 11, usdc: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", tokenMessenger: TM_MAINNET, messageTransmitter: MT_MAINNET, rpcs: ["https://rpc.linea.build", "https://linea-rpc.publicnode.com", "https://1rpc.io/linea"], irisHost: IRIS_MAINNET }),
  84532: chain({ network: "testnet", chainId: 84532, domain: 6, usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e", tokenMessenger: TM_TESTNET, messageTransmitter: MT_TESTNET, rpcs: ["https://base-sepolia-rpc.publicnode.com", "https://sepolia.base.org"], irisHost: IRIS_TESTNET }),
  421614: chain({ network: "testnet", chainId: 421614, domain: 3, usdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d", tokenMessenger: TM_TESTNET, messageTransmitter: MT_TESTNET, rpcs: ["https://sepolia-rollup.arbitrum.io/rpc", "https://arbitrum-sepolia-rpc.publicnode.com"], irisHost: IRIS_TESTNET }),
});

/** minFinalityThreshold per speed: 2000 is finalized (standard), 1000 is confirmed (fast). */
export const CCTP_FINALITY: Readonly<Record<CctpSpeed, number>> = Object.freeze({ standard: 2000, fast: 1000 });
/**
 * Fast transfers are charged a fee the attester sets at attestation time, and Circle may nudge the
 * published rate between our read and the burn. maxFee is only a cap (the fee actually taken is
 * feeExecuted), so a fast burn carries 0.5 bps of headroom on top of the published minimum. A
 * standard burn carries none: its published fee is used as is (currently 0).
 */
export const CCTP_FAST_MARGIN_MILLI_BPS = 500n;
export const CCTP_FEE_MAX_AGE_SECONDS = 300;
const MILLI_BPS_PER_UNIT = 10_000_000n; // basis points * 1000, over 10_000
const MAX_FEE_MILLI_BPS = 100_000; // a published fee above 100 bps is treated as malformed
const MAX_IRIS_BYTES = 1_000_000;
const MESSAGE_HEADER_BYTES = 148;
const MESSAGE_BODY_BYTES = 228;
const MESSAGE_BYTES = MESSAGE_HEADER_BYTES + MESSAGE_BODY_BYTES; // a plain burn carries no hook data
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

const ERC20 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);
const TOKEN_MESSENGER = new Interface(["function depositForBurn(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold)"]);
const TRANSMITTER = new Interface(["function receiveMessage(bytes message, bytes attestation) returns (bool)"]);

const SEL = {
  decimals: "0x313ce567",
  localMessageTransmitter: "0x2c121921",
  localDomain: "0x8d3638f4",
  usedNonces: "0xfeb61724",
} as const;

const word = (value: string) => value.replace(/^0x/, "").padStart(64, "0");
const wordAddress = (value: string): string => {
  if (!/^0x[0-9a-f]{64}$/i.test(value) || !/^0{24}/.test(value.slice(2))) throw new Error("CCTP_IDENTITY_MISMATCH");
  return "0x" + value.slice(26).toLowerCase();
};
const wordNumber = (value: string): bigint => {
  if (!/^0x[0-9a-f]{64}$/i.test(value)) throw new Error("CCTP_IDENTITY_MISMATCH");
  return BigInt(value);
};
const lower = (a: string) => a.toLowerCase();

/** A table entry, by identity: a look-alike object with other addresses is refused. */
function assertKnownChain(value: CctpV2Chain): CctpV2Chain {
  const known = CCTP_V2_CHAINS[value?.chainId];
  if (!known || known !== value) throw new Error("CCTP_CHAIN_UNKNOWN");
  return known;
}

export function addressToBytes32(address: string): string {
  const a = getAddress(address);
  if (a === ZERO_ADDRESS) throw new Error("CCTP_PLAN_INVALID");
  return "0x" + "0".repeat(24) + a.slice(2).toLowerCase();
}

// ---- 2. Chain identity ----

export type CctpChainProof = { chainId: number; domain: number; block: number };

/**
 * Proves, on every host of the chain at one block, that the table entry is what it says: the
 * RPC chain id matches, the TokenMessengerV2 points at the pinned MessageTransmitterV2, that
 * transmitter reports the pinned domain, and USDC has 6 decimals. Every answer is a 32-byte
 * word returned by contract code (an address without code would answer empty), so a missing
 * contract fails as well. Any disagreement between hosts fails closed.
 */
export async function verifyCctpChain(target: CctpV2Chain, readers: V2Readers): Promise<CctpChainProof> {
  const c = assertKnownChain(target);
  try {
    if (await readers.chainId([...c.rpcs]) !== c.chainId) throw new Error("CCTP_IDENTITY_MISMATCH");
    const block = await readers.head([...c.rpcs]);
    const read = (to: string, data: string) => readers.call([...c.rpcs], to, data, block);
    const [localTransmitter, domain, decimals] = await Promise.all([
      read(c.tokenMessenger, SEL.localMessageTransmitter),
      read(c.messageTransmitter, SEL.localDomain),
      read(c.usdc, SEL.decimals),
    ]);
    if (wordAddress(localTransmitter) !== lower(c.messageTransmitter)) throw new Error("CCTP_IDENTITY_MISMATCH");
    if (wordNumber(domain) !== BigInt(c.domain)) throw new Error("CCTP_IDENTITY_MISMATCH");
    if (wordNumber(decimals) !== 6n) throw new Error("CCTP_IDENTITY_MISMATCH");
    return { chainId: c.chainId, domain: c.domain, block };
  } catch (error) {
    // Divergence between hosts, a failed read and a wrong answer all mean the same thing here.
    if ((error as Error)?.message === "CCTP_IDENTITY_MISMATCH") throw error;
    throw new Error("CCTP_IDENTITY_MISMATCH");
  }
}

// ---- 3. Fees ----

/** Fee tiers in milli-basis-points (1.3 bps is 1300n), so no float ever reaches the fee math. */
export type CctpFees = { sourceDomain: number; destinationDomain: number; readAt: number; milliBps: { fast?: bigint; standard?: bigint } };

export function parseCctpFees(body: unknown, sourceDomain: number, destinationDomain: number, readAt: number): CctpFees {
  if (!Array.isArray(body) || body.length < 1 || body.length > 2) throw new Error("CCTP_FEE_INVALID");
  const milliBps: { fast?: bigint; standard?: bigint } = {};
  for (const entry of body) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error("CCTP_FEE_INVALID");
    const keys = Object.keys(entry).sort();
    if (keys.length !== 2 || keys[0] !== "finalityThreshold" || keys[1] !== "minimumFee") throw new Error("CCTP_FEE_INVALID");
    const { finalityThreshold, minimumFee } = entry as { finalityThreshold: unknown; minimumFee: unknown };
    if (typeof minimumFee !== "number" || !Number.isFinite(minimumFee) || minimumFee < 0) throw new Error("CCTP_FEE_INVALID");
    const scaled = Math.round(minimumFee * 1000);
    if (scaled > MAX_FEE_MILLI_BPS || Math.abs(scaled / 1000 - minimumFee) > 1e-9) throw new Error("CCTP_FEE_INVALID");
    const speed = finalityThreshold === CCTP_FINALITY.fast ? "fast" : finalityThreshold === CCTP_FINALITY.standard ? "standard" : null;
    if (!speed || milliBps[speed] !== undefined) throw new Error("CCTP_FEE_INVALID");
    milliBps[speed] = BigInt(scaled);
  }
  return { sourceDomain, destinationDomain, readAt, milliBps };
}

/** Reads Circle's published minimum fees for one route from the Iris host of that network. */
export async function readCctpFees(source: CctpV2Chain, destination: CctpV2Chain, fetchImpl: typeof fetch = fetch): Promise<CctpFees> {
  const src = assertKnownChain(source), dst = assertKnownChain(destination);
  assertSameNetwork(src, dst);
  const url = `${src.irisHost}/v2/burn/USDC/fees/${src.domain}/${dst.domain}`;
  const text = await irisGet(url, fetchImpl, "CCTP_FEE_INVALID");
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new Error("CCTP_FEE_INVALID"); }
  return parseCctpFees(body, src.domain, dst.domain, Math.floor(Date.now() / 1000));
}

/** ceil(amount * milliBps / 10_000_000), plus the fast-speed margin. Fast without a published fast tier is refused. */
export function cctpMaxFee(amount: bigint, speed: CctpSpeed, fees: CctpFees): bigint {
  if (typeof amount !== "bigint" || amount <= 0n) throw new Error("CCTP_PLAN_INVALID");
  const published = fees.milliBps[speed];
  if (published === undefined) throw new Error("CCTP_FEE_INVALID");
  const rate = speed === "fast" ? published + CCTP_FAST_MARGIN_MILLI_BPS : published;
  return (amount * rate + MILLI_BPS_PER_UNIT - 1n) / MILLI_BPS_PER_UNIT;
}

/** A USDC base-unit amount shown with 6 decimals, for the fee line the user confirms. */
export function formatUsdc(units: bigint): string {
  const whole = units / 1_000_000n, frac = (units % 1_000_000n).toString().padStart(6, "0");
  return `${whole}.${frac}`;
}

async function irisGet(url: string, fetchImpl: typeof fetch, failure: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchImpl(url, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
    const text = await response.text();
    if (!response.ok || text.length > MAX_IRIS_BYTES) throw new Error(failure);
    return text;
  } catch { throw new Error(failure); } finally { clearTimeout(timer); }
}

function assertSameNetwork(a: CctpV2Chain, b: CctpV2Chain) {
  if (a.network !== b.network) throw new Error("CCTP_NETWORK_MIX");
  if (a.chainId === b.chainId) throw new Error("CCTP_PLAN_INVALID");
}

// ---- 4. Burn plan ----

export type CctpBurnPlan = {
  network: CctpNetwork;
  sourceChainId: number; destinationChainId: number;
  sourceDomain: number; destinationDomain: number;
  speed: CctpSpeed; minFinalityThreshold: number;
  burner: string; recipient: string; amount: bigint; maxFee: bigint;
  /** The most the user can lose to fees on this transfer, and the least they will receive. */
  feeDisplay: string; minReceived: bigint;
  approval: { to: string; spender: string; amount: bigint; data: string; value: 0n };
  burn: { to: string; data: string; value: 0n };
  verifiedAt: { source: number; destination: number };
  createdAt: number;
};

export async function buildCctpBurnPlan(input: { from: CctpV2Chain; to: CctpV2Chain; amount: bigint; recipient: string; burner: string; speed: CctpSpeed; nowSeconds?: number; readers: V2Readers; fees: CctpFees }): Promise<CctpBurnPlan> {
  const from = assertKnownChain(input.from), to = assertKnownChain(input.to);
  assertSameNetwork(from, to);
  const { amount, speed, readers, fees } = input;
  if (speed !== "standard" && speed !== "fast") throw new Error("CCTP_PLAN_INVALID");
  if (typeof amount !== "bigint" || amount <= 0n) throw new Error("CCTP_PLAN_INVALID");
  const now = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(now) || now <= 0) throw new Error("CCTP_PLAN_INVALID");
  if (fees.sourceDomain !== from.domain || fees.destinationDomain !== to.domain) throw new Error("CCTP_FEE_INVALID");
  if (!(fees.readAt <= now + 60) || now - fees.readAt > CCTP_FEE_MAX_AGE_SECONDS) throw new Error("CCTP_FEE_INVALID");
  const recipient = getAddress(input.recipient), burner = getAddress(input.burner);
  if (recipient === ZERO_ADDRESS || burner === ZERO_ADDRESS) throw new Error("CCTP_PLAN_INVALID");
  const maxFee = cctpMaxFee(amount, speed, fees);
  if (maxFee >= amount) throw new Error("CCTP_PLAN_INVALID");
  const [source, destination] = await Promise.all([verifyCctpChain(from, readers), verifyCctpChain(to, readers)]);
  const minFinalityThreshold = CCTP_FINALITY[speed];

  const approvalData = ERC20.encodeFunctionData("approve", [from.tokenMessenger, amount]);
  const burnData = TOKEN_MESSENGER.encodeFunctionData("depositForBurn", [amount, to.domain, addressToBytes32(recipient), from.usdc, ZeroHash, maxFee, minFinalityThreshold]);
  const plan: CctpBurnPlan = {
    network: from.network,
    sourceChainId: from.chainId, destinationChainId: to.chainId, sourceDomain: from.domain, destinationDomain: to.domain,
    speed, minFinalityThreshold, burner, recipient, amount, maxFee,
    feeDisplay: formatUsdc(maxFee), minReceived: amount - maxFee,
    approval: { to: from.usdc, spender: from.tokenMessenger, amount, data: approvalData, value: 0n },
    burn: { to: from.tokenMessenger, data: burnData, value: 0n },
    verifiedAt: { source: source.block, destination: destination.block },
    createdAt: now,
  };
  assertCctpBurnCalldata(plan);
  return plan;
}

/** Decodes the plan's own calldata and checks every field against the plan. Throws CCTP_PLAN_INVALID. */
export function assertCctpBurnCalldata(plan: CctpBurnPlan): void {
  const from = CCTP_V2_CHAINS[plan.sourceChainId], to = CCTP_V2_CHAINS[plan.destinationChainId];
  if (!from || !to || from.network !== to.network || from.network !== plan.network) throw new Error("CCTP_PLAN_INVALID");
  try {
    const approve = ERC20.decodeFunctionData("approve", plan.approval.data);
    const burn = TOKEN_MESSENGER.decodeFunctionData("depositForBurn", plan.burn.data);
    const ok =
      lower(plan.approval.to) === lower(from.usdc) && lower(plan.approval.spender) === lower(from.tokenMessenger) &&
      lower(approve[0]) === lower(from.tokenMessenger) && approve[1] === plan.amount && plan.approval.amount === plan.amount && plan.approval.value === 0n &&
      lower(plan.burn.to) === lower(from.tokenMessenger) && plan.burn.value === 0n &&
      burn[0] === plan.amount && burn[1] === BigInt(to.domain) && burn[2] === addressToBytes32(plan.recipient) &&
      lower(burn[3]) === lower(from.usdc) && burn[4] === ZeroHash && burn[5] === plan.maxFee && burn[6] === BigInt(CCTP_FINALITY[plan.speed]) &&
      plan.minFinalityThreshold === CCTP_FINALITY[plan.speed] && plan.amount > 0n && plan.maxFee < plan.amount && plan.sourceDomain === from.domain && plan.destinationDomain === to.domain;
    if (!ok) throw new Error("CCTP_PLAN_INVALID");
  } catch { throw new Error("CCTP_PLAN_INVALID"); }
}

// ---- 5. Attestation and message ----

export type CctpAttestation = { message: string; attestation: string; eventNonce: string };

/**
 * Polls Iris for the burn transaction until its message is complete. Exactly one message must
 * belong to the transaction; anything else is ambiguous and refused. Waits are bounded.
 */
export async function waitForCctpAttestation(input: { from: CctpV2Chain; txHash: string; fetchImpl?: typeof fetch; pollMs?: number; timeoutMs?: number }): Promise<CctpAttestation> {
  const from = assertKnownChain(input.from);
  if (!/^0x[0-9a-fA-F]{64}$/.test(input.txHash)) throw new Error("CCTP_ATTESTATION_INVALID");
  const fetchImpl = input.fetchImpl ?? fetch;
  const pollMs = input.pollMs ?? 5_000, timeoutMs = input.timeoutMs ?? 20 * 60_000;
  const url = `${from.irisHost}/v2/messages/${from.domain}?transactionHash=${input.txHash}`;
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const found = await readAttestationOnce(url, fetchImpl);
    if (found) return found;
    if (Date.now() + pollMs > deadline) throw new Error("CCTP_ATTESTATION_TIMEOUT");
    await new Promise(resolve => setTimeout(resolve, pollMs));
  }
}

async function readAttestationOnce(url: string, fetchImpl: typeof fetch): Promise<CctpAttestation | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  let text: string;
  try {
    const response = await fetchImpl(url, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
    if (response.status === 404) return null; // not indexed yet
    text = await response.text();
    if (response.status === 429 || response.status >= 500) return null; // Iris is busy: ask again
    if (!response.ok || text.length > MAX_IRIS_BYTES) throw new Error("CCTP_ATTESTATION_INVALID");
  } catch (error) {
    if ((error as Error)?.message === "CCTP_ATTESTATION_INVALID") throw error;
    return null; // network error or timeout: keep polling until the overall deadline
  } finally { clearTimeout(timer); }
  let body: unknown;
  try { body = JSON.parse(text); } catch { throw new Error("CCTP_ATTESTATION_INVALID"); }
  const messages = (body as { messages?: unknown })?.messages;
  if (!Array.isArray(messages)) throw new Error("CCTP_ATTESTATION_INVALID");
  if (messages.length === 0) return null;
  if (messages.length !== 1) throw new Error("CCTP_ATTESTATION_AMBIGUOUS");
  const m = messages[0] as { status?: unknown; message?: unknown; attestation?: unknown; eventNonce?: unknown; cctpVersion?: unknown };
  if (typeof m !== "object" || m === null) throw new Error("CCTP_ATTESTATION_INVALID");
  if (m.cctpVersion !== undefined && m.cctpVersion !== 2) throw new Error("CCTP_ATTESTATION_INVALID");
  if (m.status !== "complete") return null;
  if (typeof m.message !== "string" || !isHexBytes(m.message) || hexByteLength(m.message) !== MESSAGE_BYTES) throw new Error("CCTP_ATTESTATION_INVALID");
  if (typeof m.attestation !== "string" || !isHexBytes(m.attestation) || hexByteLength(m.attestation) % 65 !== 0 || hexByteLength(m.attestation) === 0) throw new Error("CCTP_ATTESTATION_INVALID");
  return { message: m.message.toLowerCase(), attestation: m.attestation.toLowerCase(), eventNonce: typeof m.eventNonce === "string" ? m.eventNonce : "" };
}

const isHexBytes = (v: string) => /^0x(?:[0-9a-fA-F]{2})+$/.test(v);
const hexByteLength = (v: string) => (v.length - 2) / 2;

export type CctpV2Message = {
  version: number; sourceDomain: number; destinationDomain: number; nonce: string;
  sender: string; recipient: string; destinationCaller: string;
  minFinalityThreshold: number; finalityThresholdExecuted: number;
  body: { version: number; burnToken: string; mintRecipient: string; amount: bigint; messageSender: string; maxFee: bigint; feeExecuted: bigint; expirationBlock: bigint };
};

/** Strict parse of a V2 burn message with no hook data: exact length, versions and layout, else CCTP_MESSAGE_INVALID. */
export function parseCctpV2Message(message: string): CctpV2Message {
  if (typeof message !== "string" || !isHexBytes(message) || hexByteLength(message) !== MESSAGE_BYTES) throw new Error("CCTP_MESSAGE_INVALID");
  const hex = message.slice(2).toLowerCase();
  const u = (byteOffset: number, bytes: number) => BigInt("0x" + hex.slice(byteOffset * 2, (byteOffset + bytes) * 2));
  const w = (byteOffset: number) => "0x" + hex.slice(byteOffset * 2, (byteOffset + 32) * 2);
  const b = MESSAGE_HEADER_BYTES;
  const parsed: CctpV2Message = {
    version: Number(u(0, 4)), sourceDomain: Number(u(4, 4)), destinationDomain: Number(u(8, 4)), nonce: w(12),
    sender: w(44), recipient: w(76), destinationCaller: w(108),
    minFinalityThreshold: Number(u(140, 4)), finalityThresholdExecuted: Number(u(144, 4)),
    body: { version: Number(u(b, 4)), burnToken: w(b + 4), mintRecipient: w(b + 36), amount: u(b + 68, 32), messageSender: w(b + 100), maxFee: u(b + 132, 32), feeExecuted: u(b + 164, 32), expirationBlock: u(b + 196, 32) },
  };
  if (parsed.version !== 1 || parsed.body.version !== 1) throw new Error("CCTP_MESSAGE_INVALID");
  return parsed;
}

const bytes32Address = (value: string): string | null => /^0x0{24}[0-9a-f]{40}$/.test(value) ? getAddress("0x" + value.slice(26)) : null;

/**
 * Requires an attested message to be exactly the transfer the user planned: right domains, the
 * pinned TokenMessengerV2 on both ends, the planned token, recipient, amount, burner and max fee,
 * no destination caller, a filled-in nonce, and a fee within the cap. Returns the parsed message.
 */
export function verifyCctpMessage(message: string, plan: CctpBurnPlan): CctpV2Message {
  const from = CCTP_V2_CHAINS[plan.sourceChainId], to = CCTP_V2_CHAINS[plan.destinationChainId];
  if (!from || !to || from.network !== to.network) throw new Error("CCTP_MESSAGE_MISMATCH");
  const m = parseCctpV2Message(message);
  const fail = (): never => { throw new Error("CCTP_MESSAGE_MISMATCH"); };
  if (m.sourceDomain !== from.domain || m.destinationDomain !== to.domain) fail();
  if (m.nonce === ZeroHash) fail(); // an attested message always carries Circle's nonce
  if (m.sender !== addressToBytes32(from.tokenMessenger) || m.recipient !== addressToBytes32(to.tokenMessenger)) fail();
  if (m.destinationCaller !== ZeroHash) fail();
  if (m.minFinalityThreshold !== plan.minFinalityThreshold) fail();
  if (m.finalityThresholdExecuted !== 1000 && m.finalityThresholdExecuted !== 2000) fail();
  if (m.finalityThresholdExecuted < m.minFinalityThreshold) fail();
  if (m.body.burnToken !== addressToBytes32(from.usdc)) fail();
  if (m.body.mintRecipient !== addressToBytes32(plan.recipient)) fail();
  if (m.body.amount !== plan.amount) fail();
  if (m.body.messageSender !== addressToBytes32(plan.burner)) fail();
  if (m.body.maxFee !== plan.maxFee) fail();
  if (m.body.feeExecuted > plan.maxFee) fail();
  return m;
}

// ---- 6. Mint plan ----

export type CctpMintPlan = {
  chainId: number; domain: number; nonce: string;
  recipient: string; amount: bigint; feeExecuted: bigint;
  /** What the recipient receives: amount minus the fee Circle took. */
  expectedMinted: bigint;
  mint: { to: string; data: string; value: 0n };
  verifiedAt: number;
};

export async function buildCctpMintPlan(input: { to: CctpV2Chain; message: string; attestation: string; readers: V2Readers; plan?: CctpBurnPlan }): Promise<CctpMintPlan> {
  const to = assertKnownChain(input.to);
  const { readers } = input;
  if (typeof input.attestation !== "string" || !isHexBytes(input.attestation) || hexByteLength(input.attestation) % 65 !== 0) throw new Error("CCTP_ATTESTATION_INVALID");
  const parsed = input.plan ? verifyCctpMessage(input.message, input.plan) : parseCctpV2Message(input.message);
  if (input.plan && input.plan.destinationChainId !== to.chainId) throw new Error("CCTP_MESSAGE_MISMATCH");
  // Without a burn plan the message still has to come from a sibling chain's TokenMessenger on this network and be addressed to ours.
  const source = Object.values(CCTP_V2_CHAINS).find(c => c.network === to.network && c.domain === parsed.sourceDomain && c.chainId !== to.chainId);
  const recipient = bytes32Address(parsed.body.mintRecipient);
  if (!source || parsed.destinationDomain !== to.domain || parsed.sender !== addressToBytes32(source.tokenMessenger) || parsed.recipient !== addressToBytes32(to.tokenMessenger) || parsed.body.burnToken !== addressToBytes32(source.usdc) || !recipient || recipient === ZERO_ADDRESS || parsed.nonce === ZeroHash) throw new Error("CCTP_MESSAGE_MISMATCH");
  if (parsed.destinationCaller !== ZeroHash || parsed.body.feeExecuted > parsed.body.maxFee || parsed.body.feeExecuted >= parsed.body.amount) throw new Error("CCTP_MESSAGE_MISMATCH");

  const proof = await verifyCctpChain(to, readers);
  // usedNonces(bytes32) on MessageTransmitterV2 is 0 until the message is received, then 1.
  const used = wordNumber(await readers.call([...to.rpcs], to.messageTransmitter, SEL.usedNonces + word(parsed.nonce), proof.block));
  if (used === 1n) throw new Error("CCTP_ALREADY_RECEIVED");
  if (used !== 0n) throw new Error("CCTP_IDENTITY_MISMATCH");

  const data = TRANSMITTER.encodeFunctionData("receiveMessage", [lower(input.message), lower(input.attestation)]);
  const decoded = TRANSMITTER.decodeFunctionData("receiveMessage", data);
  if (lower(decoded[0]) !== lower(input.message) || lower(decoded[1]) !== lower(input.attestation)) throw new Error("CCTP_PLAN_INVALID");
  return {
    chainId: to.chainId, domain: to.domain, nonce: parsed.nonce, recipient,
    amount: parsed.body.amount, feeExecuted: parsed.body.feeExecuted, expectedMinted: parsed.body.amount - parsed.body.feeExecuted,
    mint: { to: to.messageTransmitter, data, value: 0n },
    verifiedAt: proof.block,
  };
}

/** Readers backed by the public hosts in the table; disagreement between hosts fails closed. */
export const liveCctpReaders = (fetchImpl: typeof fetch = fetch): V2Readers => liveV2Readers(fetchImpl);


/** The inverse of parseCctpV2Message: lays out a hook-free V2 burn message. Used by tests to play Circle's part. */
export function encodeCctpV2Message(m: CctpV2Message): string {
  const u = (value: bigint | number, bytes: number) => BigInt(value).toString(16).padStart(bytes * 2, "0");
  const w = (value: string) => value.slice(2).padStart(64, "0");
  return "0x" + u(m.version, 4) + u(m.sourceDomain, 4) + u(m.destinationDomain, 4) + w(m.nonce) + w(m.sender) + w(m.recipient) + w(m.destinationCaller) + u(m.minFinalityThreshold, 4) + u(m.finalityThresholdExecuted, 4)
    + u(m.body.version, 4) + w(m.body.burnToken) + w(m.body.mintRecipient) + u(m.body.amount, 32) + w(m.body.messageSender) + u(m.body.maxFee, 32) + u(m.body.feeExecuted, 32) + u(m.body.expirationBlock, 32);
}
