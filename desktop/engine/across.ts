// Ported from J-KAMMA/realdex-oss src/v01/across.ts (AGPL-3.0-only). Client-side only: never import from server code.
import { AbiCoder, Interface, getAddress, id, keccak256 } from "ethers";
import { CCTP_V2_CHAINS } from "./cctp-v2";
import type { V2Readers } from "./v2-route";

// Across Protocol as a second bridge, signed end to end by the user. The user approves exactly the
// amount, deposits into the origin SpokePool, and a relayer (paid out of Across's own relayer and
// LP fee, which is the bridge provider's fee and the only fee on this path) fills the user's
// recipient on the destination chain. There is no RealDEX/Hub fee, spread, referral or integrator
// id anywhere: the deposit has no exclusive relayer and carries no message.
// Nothing here signs or sends: it reads (agreed across every listed host), checks, and builds
// calldata the caller must still show to the user and have signed locally. Across's
// /api/suggested-fees is advisory only: every number it returns is re-checked here, and an
// unreachable or inconsistent answer rejects the candidate (never a guess).

export type AcrossAsset = "WETH" | "USDC";
export type AcrossChain = {
  readonly chainId: number;
  readonly name: string;
  /** The SpokePool proxy. Source: across-protocol/contracts broadcast/deployed-addresses.json, cross-checked against app.across.to/api/chains and on-chain (chainId(), wrappedNativeToken()). */
  readonly spokePool: string;
  /** What the pool's wrappedNativeToken() must answer: proves the proxy is this chain's SpokePool. */
  readonly wrappedNative: string;
  /** Native-form tokens Across routes between chains, each verified on-chain (decimals) on two hosts. */
  readonly tokens: Readonly<Partial<Record<AcrossAsset, string>>>;
  readonly rpcs: readonly string[];
};

export const ACROSS_API_HOST = "https://app.across.to";
/**
 * Across's SpokePool unwraps the wrapped native token on fill and pays the recipient in the chain's
 * NATIVE token. A WETH route therefore delivers ETH (1:1 with WETH), not the WETH token: it is
 * shown as ETH, and never feeds a destination swap (the account would hold ETH, not WETH). USDC
 * arrives as the token.
 */
export const ACROSS_DELIVERS_NATIVE: Readonly<Record<AcrossAsset, boolean>> = Object.freeze({ WETH: true, USDC: false });
export const ACROSS_ASSET_DECIMALS: Readonly<Record<AcrossAsset, number>> = Object.freeze({ WETH: 18, USDC: 6 });
/** Chains this module refuses outright (Fantom/Sonic's old id): not an Across chain. */
export const ACROSS_REFUSED_CHAIN_IDS: readonly number[] = Object.freeze([250]);
/** A quote older (or newer) than the pool's allowed buffer minus this margin is not used, so the deposit cannot revert on InvalidQuoteTimestamp. */
export const ACROSS_QUOTE_MARGIN_SECONDS = 300;
/** The fill window is bounded by the pool's own limit and never more than this. */
export const ACROSS_MAX_FILL_WINDOW_SECONDS = 21_600;
/** The relayer needs time to act: a quote whose deadline is closer than this is refused. */
export const ACROSS_MIN_FILL_WINDOW_SECONDS = 600;
/** A relay fee above this share (percent) of the amount is treated as a malformed quote. */
export const ACROSS_MAX_FEE_PERCENT = 10n;
const MAX_API_BYTES = 200_000;
const ZERO = "0x0000000000000000000000000000000000000000";

const same = (chainId: number, hosts: readonly string[]): readonly string[] => CCTP_V2_CHAINS[chainId]?.rpcs ?? hosts;
const chain = (c: AcrossChain): AcrossChain => Object.freeze({ ...c, tokens: Object.freeze({ ...c.tokens }), rpcs: Object.freeze([...c.rpcs]) });

/**
 * Only chains whose SpokePool, wrapped native token and tokens were verified live on two public
 * hosts. Left out on purpose: zkSync (5216-byte zksolc bytecode cannot be probed for the deposit
 * ABI), Zora (not served by Across's own API, so no quote exists), and every chain not listed here.
 */
export const ACROSS_CHAINS: Readonly<Record<number, AcrossChain>> = Object.freeze({
  1: chain({ chainId: 1, name: "Ethereum", spokePool: "0x5c7BCd6E7De5423a257D81B442095A1a6ced35C5", wrappedNative: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", tokens: { WETH: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", USDC: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48" }, rpcs: same(1, []) }),
  10: chain({ chainId: 10, name: "Optimism", spokePool: "0x6f26Bf09B1C792e3228e5467807a900A503c0281", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85" }, rpcs: same(10, []) }),
  130: chain({ chainId: 130, name: "Unichain", spokePool: "0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x078D782b760474a361dDA0AF3839290b0EF57AD6" }, rpcs: same(130, []) }),
  137: chain({ chainId: 137, name: "Polygon", spokePool: "0x9295ee1d8C5b022Be115A2AD3c30C72E34e7F096", wrappedNative: "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", tokens: { WETH: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", USDC: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359" }, rpcs: same(137, []) }),
  480: chain({ chainId: 480, name: "World Chain", spokePool: "0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x79A02482A880bCE3F13e09Da970dC34db4CD24d1" }, rpcs: same(480, []) }),
  8453: chain({ chainId: 8453, name: "Base", spokePool: "0x09aea4b2242abC8bb4BB78D537A67a245A7bEC64", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" }, rpcs: same(8453, []) }),
  42161: chain({ chainId: 42161, name: "Arbitrum", spokePool: "0xe35e9842fceaCA96570B734083f4a58e8F7C5f2A", wrappedNative: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", tokens: { WETH: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", USDC: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831" }, rpcs: same(42161, []) }),
  57073: chain({ chainId: 57073, name: "Ink", spokePool: "0xeF684C38F94F48775959ECf2012D7E864ffb9dd4", wrappedNative: "0x4200000000000000000000000000000000000006", tokens: { WETH: "0x4200000000000000000000000000000000000006", USDC: "0x2D270e6886d130D724215A266106e6832161EAEd" }, rpcs: same(57073, ["https://rpc-gel.inkonchain.com", "https://rpc-qnd.inkonchain.com", "https://ink-rpc.publicnode.com"]) }),
  59144: chain({ chainId: 59144, name: "Linea", spokePool: "0x7E63A5f1a8F0B4d0934B2f2327DAED3F6bb2ee75", wrappedNative: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", tokens: { WETH: "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", USDC: "0x176211869cA2b568f2A7D4EE941E073a821EE1ff" }, rpcs: same(59144, []) }),
});

const SPOKE = new Interface([
  "function deposit(bytes32 depositor, bytes32 recipient, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 destinationChainId, bytes32 exclusiveRelayer, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityParameter, bytes message) payable",
  "function chainId() view returns (uint256)",
  "function wrappedNativeToken() view returns (address)",
  "function getCurrentTime() view returns (uint256)",
  "function depositQuoteTimeBuffer() view returns (uint32)",
  "function fillDeadlineBuffer() view returns (uint32)",
  "function fillStatuses(bytes32) view returns (uint256)",
  "event FundsDeposited(bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 indexed destinationChainId, uint256 indexed depositId, uint32 quoteTimestamp, uint32 fillDeadline, uint32 exclusivityDeadline, bytes32 indexed depositor, bytes32 recipient, bytes32 exclusiveRelayer, bytes message)",
]);
const ERC20 = new Interface(["function approve(address spender, uint256 amount) returns (bool)"]);
const DECIMALS = "0x313ce567";
const FUNDS_DEPOSITED_TOPIC = id("FundsDeposited(bytes32,bytes32,uint256,uint256,uint256,uint256,uint32,uint32,uint32,bytes32,bytes32,bytes32,bytes)");
const RELAY_TUPLE = "tuple(bytes32 depositor, bytes32 recipient, bytes32 exclusiveRelayer, bytes32 inputToken, bytes32 outputToken, uint256 inputAmount, uint256 outputAmount, uint256 originChainId, uint256 depositId, uint32 fillDeadline, uint32 exclusivityDeadline, bytes message)";

/** Selectors the module depends on, exposed so offline readers and tests do not duplicate them. */
export const ACROSS_SELECTORS = Object.freeze({
  chainId: SPOKE.getFunction("chainId")!.selector,
  wrappedNativeToken: SPOKE.getFunction("wrappedNativeToken")!.selector,
  getCurrentTime: SPOKE.getFunction("getCurrentTime")!.selector,
  depositQuoteTimeBuffer: SPOKE.getFunction("depositQuoteTimeBuffer")!.selector,
  fillDeadlineBuffer: SPOKE.getFunction("fillDeadlineBuffer")!.selector,
  fillStatuses: SPOKE.getFunction("fillStatuses")!.selector,
  deposit: SPOKE.getFunction("deposit")!.selector,
  decimals: DECIMALS,
});

const lower = (a: string) => a.toLowerCase();
const fail = (code: string): never => { throw new Error(code); };
const normAddress = (value: string): string => { try { if (typeof value !== "string" || !/^0x[0-9a-f]{40}$/i.test(value)) throw 0; return getAddress(value.toLowerCase()).toLowerCase(); } catch { return fail("ACROSS_PLAN_INVALID"); } };
const toWord = (address: string): string => "0x" + "0".repeat(24) + normAddress(address).slice(2);
const fromWord = (value: string): string => { if (!/^0x[0-9a-f]{64}$/i.test(value) || !/^0{24}/.test(value.slice(2))) return fail("ACROSS_IDENTITY_MISMATCH"); return "0x" + value.slice(26).toLowerCase(); };
const wordNumber = (value: string): bigint => { if (!/^0x[0-9a-f]{64}$/i.test(value)) return fail("ACROSS_IDENTITY_MISMATCH"); return BigInt(value); };

/** A table entry, by identity: a look-alike object with other addresses is refused. */
export function assertKnownAcrossChain(value: AcrossChain): AcrossChain {
  const known = ACROSS_CHAINS[value?.chainId];
  if (!known || known !== value || ACROSS_REFUSED_CHAIN_IDS.includes(value.chainId)) throw new Error("ACROSS_CHAIN_UNKNOWN");
  return known;
}
export const acrossTokenAddress = (c: AcrossChain, asset: AcrossAsset): string => {
  const token = assertKnownAcrossChain(c).tokens[asset];
  if (!token) throw new Error("ACROSS_TOKEN_UNSUPPORTED");
  return lower(token);
};
/** Which asset (if any) an address is on this chain. */
export const acrossAssetOf = (c: AcrossChain, token: string): AcrossAsset | null => (["WETH", "USDC"] as const).find(a => c.tokens[a] !== undefined && lower(c.tokens[a]!) === lower(token)) ?? null;

// ---- Chain identity ----

export type AcrossChainProof = { chainId: number; block: number; /** The chain's own clock at that block (the pool's getCurrentTime). */ now: number; quoteTimeBuffer: number; fillDeadlineBuffer: number };

/**
 * Proves at one block, on every host of the chain, that the table entry is what it says: the RPC
 * chain id matches, the pool reports that chain id and the pinned wrapped native token, and every
 * listed token has its published decimals. Every answer is a 32-byte word returned by contract
 * code, so a missing contract fails as well. Any disagreement between hosts fails closed.
 */
export async function verifyAcrossChain(target: AcrossChain, readers: V2Readers): Promise<AcrossChainProof> {
  const c = assertKnownAcrossChain(target);
  try {
    if (await readers.chainId([...c.rpcs]) !== c.chainId) throw new Error("ACROSS_IDENTITY_MISMATCH");
    const block = await readers.head([...c.rpcs]);
    const read = (to: string, data: string) => readers.call([...c.rpcs], to, data, block);
    const tokens = (Object.entries(c.tokens) as [AcrossAsset, string][]);
    // One read at a time: free public hosts rate-limit bursts, and a burst here would fail closed for no reason.
    const results: string[] = [];
    for (const [to, data] of [[c.spokePool, ACROSS_SELECTORS.chainId], [c.spokePool, ACROSS_SELECTORS.wrappedNativeToken], [c.spokePool, ACROSS_SELECTORS.getCurrentTime],
      [c.spokePool, ACROSS_SELECTORS.depositQuoteTimeBuffer], [c.spokePool, ACROSS_SELECTORS.fillDeadlineBuffer], ...tokens.map(([, address]) => [address, DECIMALS])] as [string, string][]) results.push(await read(to, data));
    const [poolChain, wrapped, now, quoteBuffer, fillBuffer, ...decimals] = results;
    if (wordNumber(poolChain) !== BigInt(c.chainId)) throw new Error("ACROSS_IDENTITY_MISMATCH");
    if (fromWord(wrapped) !== lower(c.wrappedNative)) throw new Error("ACROSS_IDENTITY_MISMATCH");
    tokens.forEach(([asset], i) => { if (wordNumber(decimals[i]) !== BigInt(ACROSS_ASSET_DECIMALS[asset])) throw new Error("ACROSS_IDENTITY_MISMATCH"); });
    const t = wordNumber(now), qb = wordNumber(quoteBuffer), fb = wordNumber(fillBuffer);
    if (t <= 0n || t > 2n ** 40n || qb <= BigInt(ACROSS_QUOTE_MARGIN_SECONDS) || qb > 2n ** 32n || fb < BigInt(ACROSS_MIN_FILL_WINDOW_SECONDS) || fb > 2n ** 32n) throw new Error("ACROSS_IDENTITY_MISMATCH");
    return { chainId: c.chainId, block, now: Number(t), quoteTimeBuffer: Number(qb), fillDeadlineBuffer: Number(fb) };
  } catch (error) {
    if ((error as Error)?.message === "ACROSS_IDENTITY_MISMATCH") throw error;
    throw new Error("ACROSS_IDENTITY_MISMATCH");
  }
}

// ---- Fee quote (advisory) ----

export type AcrossQuoteRequest = { from: AcrossChain; to: AcrossChain; asset: AcrossAsset; amount: bigint };
export type AcrossQuote = {
  readAt: number;
  originChainId: number; destinationChainId: number; inputToken: string; outputToken: string;
  inputAmount: bigint;
  /** What the recipient receives: inputAmount minus totalRelayFee. This is the figure the user signs. */
  outputAmount: bigint;
  /** The whole bridge-provider fee (relayer capital + relayer gas + LP fee), in the bridged token. */
  totalRelayFee: bigint; lpFee: bigint; relayerFee: bigint;
  quoteTimestamp: number; fillDeadline: number; estimatedFillTimeSec: number;
  minDeposit: bigint; maxDeposit: bigint; maxDepositInstant: bigint;
};
export type AcrossQuoteReader = (request: AcrossQuoteRequest) => Promise<AcrossQuote>;

const DEC = /^(0|[1-9][0-9]*)$/;
const decimal = (v: unknown): bigint => (typeof v === "string" && DEC.test(v) && v.length <= 78 ? BigInt(v) : fail("ACROSS_FEE_INVALID"));
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nested = (v: unknown, key: string): Record<string, unknown> => { if (!isObject(v) || !isObject(v[key])) return fail("ACROSS_FEE_INVALID"); return v[key] as Record<string, unknown>; };

/** Strict parse of /api/suggested-fees. Anything off throws ACROSS_FEE_INVALID; it never repairs a field. */
export function parseAcrossQuote(body: unknown, request: AcrossQuoteRequest, readAt: number): AcrossQuote {
  const from = assertKnownAcrossChain(request.from), to = assertKnownAcrossChain(request.to);
  if (typeof request.amount !== "bigint" || request.amount <= 0n || from.chainId === to.chainId) throw new Error("ACROSS_PLAN_INVALID");
  if (!isObject(body)) return fail("ACROSS_FEE_INVALID");
  if (body.isAmountTooLow !== false) return fail("ACROSS_AMOUNT_TOO_LOW");
  if (typeof body.spokePoolAddress !== "string" || lower(body.spokePoolAddress) !== lower(from.spokePool)) return fail("ACROSS_FEE_INVALID");
  if (body.destinationSpokePoolAddress !== undefined && (typeof body.destinationSpokePoolAddress !== "string" || lower(body.destinationSpokePoolAddress) !== lower(to.spokePool))) return fail("ACROSS_FEE_INVALID");
  const tokenIn = acrossTokenAddress(from, request.asset), tokenOut = acrossTokenAddress(to, request.asset);
  const echoIn = nested(body, "inputToken"), echoOut = nested(body, "outputToken");
  if (typeof echoIn.address !== "string" || lower(echoIn.address) !== tokenIn || echoIn.chainId !== from.chainId) return fail("ACROSS_FEE_INVALID");
  if (typeof echoOut.address !== "string" || lower(echoOut.address) !== tokenOut || echoOut.chainId !== to.chainId) return fail("ACROSS_FEE_INVALID");
  const total = decimal(nested(body, "totalRelayFee").total), lp = decimal(nested(body, "lpFee").total);
  const limits = nested(body, "limits");
  const minDeposit = decimal(limits.minDeposit), maxDeposit = decimal(limits.maxDeposit), maxDepositInstant = decimal(limits.maxDepositInstant);
  const outputAmount = decimal(body.outputAmount);
  const quoteTimestamp = Number(decimal(body.timestamp)), fillDeadline = Number(decimal(body.fillDeadline));
  const eta = body.estimatedFillTimeSec;
  if (typeof eta !== "number" || !Number.isFinite(eta) || eta < 0 || eta > ACROSS_MAX_FILL_WINDOW_SECONDS) return fail("ACROSS_FEE_INVALID");
  if (lp > total || total >= request.amount || total * 100n > request.amount * ACROSS_MAX_FEE_PERCENT) return fail("ACROSS_FEE_INVALID");
  if (outputAmount !== request.amount - total) return fail("ACROSS_FEE_INVALID");
  if (minDeposit > maxDeposit || request.amount < minDeposit || request.amount > maxDeposit) return fail("ACROSS_AMOUNT_OUT_OF_RANGE");
  if (!Number.isSafeInteger(quoteTimestamp) || !Number.isSafeInteger(fillDeadline) || quoteTimestamp <= 0 || fillDeadline <= quoteTimestamp || fillDeadline > 2 ** 32 - 1) return fail("ACROSS_FEE_INVALID");
  return { readAt, originChainId: from.chainId, destinationChainId: to.chainId, inputToken: tokenIn, outputToken: tokenOut, inputAmount: request.amount, outputAmount, totalRelayFee: total, lpFee: lp, relayerFee: total - lp, quoteTimestamp, fillDeadline, estimatedFillTimeSec: Math.ceil(eta), minDeposit, maxDeposit, maxDepositInstant };
}

/** Reads Across's suggested fees for one route and amount from the browser. No referrer, integrator id, recipient or message is sent. */
export function liveAcrossQuoteReader(fetchImpl: typeof fetch = fetch, host: string = ACROSS_API_HOST): AcrossQuoteReader {
  return async request => {
    const from = assertKnownAcrossChain(request.from), to = assertKnownAcrossChain(request.to);
    const query = new URLSearchParams({ inputToken: acrossTokenAddress(from, request.asset), outputToken: acrossTokenAddress(to, request.asset), originChainId: String(from.chainId), destinationChainId: String(to.chainId), amount: request.amount.toString() });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    let text: string;
    try {
      const response = await fetchImpl(`${host}/api/suggested-fees?${query}`, { method: "GET", signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store", redirect: "error" });
      text = await response.text();
      if (!response.ok || text.length > MAX_API_BYTES) throw new Error("ACROSS_FEE_UNAVAILABLE");
    } catch { throw new Error("ACROSS_FEE_UNAVAILABLE"); } finally { clearTimeout(timer); }
    let body: unknown;
    try { body = JSON.parse(text); } catch { throw new Error("ACROSS_FEE_INVALID"); }
    return parseAcrossQuote(body, request, Math.floor(Date.now() / 1000));
  };
}
export const readAcrossQuote: AcrossQuoteReader = request => liveAcrossQuoteReader()(request);

/** The quote's clock must sit inside the pool's accepted window around its own chain clock, and its deadline inside the pool's fill window. */
export function checkAcrossQuoteTiming(quote: AcrossQuote, proof: AcrossChainProof): void {
  const window = Math.min(proof.quoteTimeBuffer, 3600) - ACROSS_QUOTE_MARGIN_SECONDS;
  if (Math.abs(proof.now - quote.quoteTimestamp) > window) throw new Error("ACROSS_QUOTE_STALE");
  const limit = proof.now + Math.min(proof.fillDeadlineBuffer, ACROSS_MAX_FILL_WINDOW_SECONDS);
  if (quote.fillDeadline > limit || quote.fillDeadline < proof.now + ACROSS_MIN_FILL_WINDOW_SECONDS) throw new Error("ACROSS_DEADLINE_INVALID");
}

// ---- Deposit plan ----

export type AcrossRelayData = {
  depositor: string; recipient: string; exclusiveRelayer: string; inputToken: string; outputToken: string;
  inputAmount: bigint; outputAmount: bigint; originChainId: number; depositId: bigint; fillDeadline: number; exclusivityDeadline: number; message: "0x";
};
export type AcrossDepositPlan = {
  originChainId: number; destinationChainId: number; asset: AcrossAsset; spokePool: string;
  depositor: string; recipient: string; inputToken: string; outputToken: string;
  amount: bigint;
  /** The firm output signed into the deposit; also the least the recipient receives (a relayer fills exactly this). */
  outputAmount: bigint; minReceived: bigint;
  totalRelayFee: bigint; lpFee: bigint; relayerFee: bigint;
  quoteTimestamp: number; fillDeadline: number; estimatedFillTimeSec: number;
  approval: { to: string; spender: string; amount: bigint; data: string; value: 0n };
  deposit: { to: string; data: string; value: 0n };
  verifiedAt: { origin: number; destination: number };
  createdAt: number;
};

export type BuildAcrossDepositInput = { from: AcrossChain; to: AcrossChain; asset: AcrossAsset; amount: bigint; account: string; recipient: string; quote: AcrossQuote; readers: V2Readers };

export async function buildAcrossDepositPlan(input: BuildAcrossDepositInput): Promise<AcrossDepositPlan> {
  const from = assertKnownAcrossChain(input.from), to = assertKnownAcrossChain(input.to);
  if (from.chainId === to.chainId) throw new Error("ACROSS_PLAN_INVALID");
  const { amount, quote, asset } = input;
  if (typeof amount !== "bigint" || amount <= 0n || (asset !== "WETH" && asset !== "USDC")) throw new Error("ACROSS_PLAN_INVALID");
  const account = normAddress(input.account), recipient = normAddress(input.recipient);
  if (account === ZERO || recipient === ZERO) throw new Error("ACROSS_PLAN_INVALID");
  const tokenIn = acrossTokenAddress(from, asset), tokenOut = acrossTokenAddress(to, asset);
  if (quote.originChainId !== from.chainId || quote.destinationChainId !== to.chainId || quote.inputToken !== tokenIn || quote.outputToken !== tokenOut || quote.inputAmount !== amount) throw new Error("ACROSS_FEE_INVALID");
  if (quote.outputAmount !== amount - quote.totalRelayFee || quote.outputAmount <= 0n || amount < quote.minDeposit || amount > quote.maxDeposit) throw new Error("ACROSS_FEE_INVALID");
  const [origin, destination] = await Promise.all([verifyAcrossChain(from, input.readers), verifyAcrossChain(to, input.readers)]);
  checkAcrossQuoteTiming(quote, origin);

  const args = [toWord(account), toWord(recipient), toWord(tokenIn), toWord(tokenOut), amount, quote.outputAmount, BigInt(to.chainId), toWord(ZERO), quote.quoteTimestamp, quote.fillDeadline, 0, "0x"] as const;
  const deposit = { to: from.spokePool, data: SPOKE.encodeFunctionData("deposit", [...args]), value: 0n as const };
  const approval = { to: tokenIn, spender: lower(from.spokePool), amount, data: ERC20.encodeFunctionData("approve", [from.spokePool, amount]), value: 0n as const };

  // Decode what will be sent and compare every field with the plan before handing it out.
  const d = SPOKE.decodeFunctionData("deposit", deposit.data);
  const expect: [string, unknown, unknown][] = [
    ["depositor", d[0], args[0]], ["recipient", d[1], args[1]], ["inputToken", d[2], args[2]], ["outputToken", d[3], args[3]], ["inputAmount", d[4], amount], ["outputAmount", d[5], quote.outputAmount],
    ["destinationChainId", d[6], BigInt(to.chainId)], ["exclusiveRelayer", d[7], toWord(ZERO)], ["quoteTimestamp", d[8], BigInt(quote.quoteTimestamp)], ["fillDeadline", d[9], BigInt(quote.fillDeadline)], ["exclusivityParameter", d[10], 0n], ["message", d[11], "0x"],
  ];
  for (const [, got, want] of expect) if (typeof want === "string" ? lower(String(got)) !== lower(want) : BigInt(got as bigint) !== want) throw new Error("ACROSS_CALLDATA_MISMATCH");
  const a = ERC20.decodeFunctionData("approve", approval.data);
  if (lower(a[0]) !== lower(from.spokePool) || BigInt(a[1]) !== amount) throw new Error("ACROSS_CALLDATA_MISMATCH");

  return {
    originChainId: from.chainId, destinationChainId: to.chainId, asset, spokePool: lower(from.spokePool), depositor: account, recipient, inputToken: tokenIn, outputToken: tokenOut,
    amount, outputAmount: quote.outputAmount, minReceived: quote.outputAmount, totalRelayFee: quote.totalRelayFee, lpFee: quote.lpFee, relayerFee: quote.relayerFee,
    quoteTimestamp: quote.quoteTimestamp, fillDeadline: quote.fillDeadline, estimatedFillTimeSec: quote.estimatedFillTimeSec, approval, deposit,
    verifiedAt: { origin: origin.block, destination: destination.block }, createdAt: origin.now,
  };
}

// ---- The deposit's receipt, the relay hash and the fill ----

export type AcrossLog = { address: string; topics: readonly string[]; data: string };
/** What the persisted state keeps about a confirmed deposit; everything else is derived from the request. */
export type AcrossStateRecord = { asset: AcrossAsset; depositId: string; relayHash: string; quoteTimestamp: number; fillDeadline: number; inputAmount: string; outputAmount: string };

export const acrossRelayHash = (data: AcrossRelayData, destinationChainId: number): string => {
  const tuple = [toWord(data.depositor), toWord(data.recipient), toWord(data.exclusiveRelayer), toWord(data.inputToken), toWord(data.outputToken), data.inputAmount, data.outputAmount, BigInt(data.originChainId), data.depositId, data.fillDeadline, data.exclusivityDeadline, data.message];
  return keccak256(AbiCoder.defaultAbiCoder().encode([RELAY_TUPLE, "uint256"], [tuple, BigInt(destinationChainId)]));
};

/** The relay data the destination pool hashes, rebuilt from a state record and the request it belongs to. */
export function acrossRelayDataFromRecord(record: AcrossStateRecord, from: AcrossChain, to: AcrossChain, account: string, recipient: string): AcrossRelayData {
  return {
    depositor: normAddress(account), recipient: normAddress(recipient), exclusiveRelayer: ZERO, inputToken: acrossTokenAddress(from, record.asset), outputToken: acrossTokenAddress(to, record.asset),
    inputAmount: BigInt(record.inputAmount), outputAmount: BigInt(record.outputAmount), originChainId: from.chainId, depositId: BigInt(record.depositId), fillDeadline: record.fillDeadline, exclusivityDeadline: 0, message: "0x",
  };
}

/**
 * Finds the single FundsDeposited event the origin pool emitted and checks it against what was
 * asked for: tokens, amount, depositor, recipient, destination, no exclusive relayer, no message.
 * Returns the record to persist (its relay hash is what the destination pool reports a fill under).
 */
export function parseAcrossDeposit(logs: readonly AcrossLog[], expected: { from: AcrossChain; to: AcrossChain; asset: AcrossAsset; amount: bigint; account: string; recipient: string; minOutput: bigint }): AcrossStateRecord & { outputAmount: string } {
  const from = assertKnownAcrossChain(expected.from), to = assertKnownAcrossChain(expected.to);
  const pool = lower(from.spokePool);
  const mine = logs.filter(l => lower(l.address) === pool && l.topics.length > 0 && lower(l.topics[0]) === FUNDS_DEPOSITED_TOPIC);
  if (mine.length !== 1) return fail("ACROSS_DEPOSIT_UNREADABLE");
  let parsed;
  try { parsed = SPOKE.parseLog({ topics: [...mine[0].topics], data: mine[0].data }); } catch { return fail("ACROSS_DEPOSIT_UNREADABLE"); }
  if (!parsed) return fail("ACROSS_DEPOSIT_UNREADABLE");
  const a = parsed.args;
  const tokenIn = acrossTokenAddress(from, expected.asset), tokenOut = acrossTokenAddress(to, expected.asset);
  const ok = lower(fromWord(a.inputToken)) === tokenIn && lower(fromWord(a.outputToken)) === tokenOut && BigInt(a.inputAmount) === expected.amount && BigInt(a.destinationChainId) === BigInt(to.chainId)
    && lower(fromWord(a.depositor)) === normAddress(expected.account) && lower(fromWord(a.recipient)) === normAddress(expected.recipient) && fromWord(a.exclusiveRelayer) === ZERO && a.message === "0x"
    && BigInt(a.exclusivityDeadline) === 0n && BigInt(a.outputAmount) >= expected.minOutput && BigInt(a.outputAmount) > 0n && BigInt(a.outputAmount) < BigInt(a.inputAmount);
  if (!ok) return fail("ACROSS_DEPOSIT_MISMATCH");
  const data: AcrossRelayData = {
    depositor: normAddress(expected.account), recipient: normAddress(expected.recipient), exclusiveRelayer: ZERO, inputToken: tokenIn, outputToken: tokenOut, inputAmount: BigInt(a.inputAmount), outputAmount: BigInt(a.outputAmount),
    originChainId: from.chainId, depositId: BigInt(a.depositId), fillDeadline: Number(a.fillDeadline), exclusivityDeadline: 0, message: "0x",
  };
  return { asset: expected.asset, depositId: data.depositId.toString(), relayHash: acrossRelayHash(data, to.chainId), quoteTimestamp: Number(a.quoteTimestamp), fillDeadline: data.fillDeadline, inputAmount: data.inputAmount.toString(), outputAmount: data.outputAmount.toString() };
}

export type AcrossFillStatus = { status: "unfilled" | "slow-fill-requested" | "filled"; /** True once the destination chain's clock passed the deadline without a fill: the pool refuses every later fill. */ expired: boolean; block: number; now: number };

/** The destination pool's fillStatuses(relayHash) and clock at one block agreed by every host. */
export async function readAcrossFill(to: AcrossChain, record: AcrossStateRecord, readers: V2Readers): Promise<AcrossFillStatus> {
  const c = assertKnownAcrossChain(to);
  const relayHash = record.relayHash;
  if (!/^0x[0-9a-f]{64}$/i.test(relayHash)) throw new Error("ACROSS_PLAN_INVALID");
  const block = await readers.head([...c.rpcs]);
  const [status, now] = await Promise.all([
    readers.call([...c.rpcs], c.spokePool, ACROSS_SELECTORS.fillStatuses + relayHash.slice(2), block),
    readers.call([...c.rpcs], c.spokePool, ACROSS_SELECTORS.getCurrentTime, block),
  ]);
  const s = wordNumber(status), t = Number(wordNumber(now));
  if (s > 2n) return fail("ACROSS_FILL_UNREADABLE");
  const name = s === 2n ? "filled" : s === 1n ? "slow-fill-requested" : "unfilled";
  return { status: name, expired: name !== "filled" && t > record.fillDeadline, block, now: t };
}
