// Bundled chain, native-coin and token logos for the wallet (CC0, see ./logos/SOURCES.md).
// Only files in ./logos are ever referenced: no remote fetch, so the CSP stays at img-src 'self'.
// A chain or coin without a permissively licensed logo is simply absent here and keeps its letter avatar.

const CHAIN_LOGOS = Object.freeze({
  1: "eth",
  43114: "avax",
  137: "matic",
  100: "gno",
  43113: "avax",
  80002: "matic",
});

const NATIVE_LOGOS = Object.freeze({
  ETH: "eth",
  AVAX: "avax",
  POL: "matic",
  BTC: "btc",
});

const src = (table, key) => (Object.hasOwn(table, key) ? `./logos/${table[key]}.svg` : null);

export const chainLogo = (chainId) => src(CHAIN_LOGOS, Number(chainId));
// Native coins only: a non-native token that happens to be called "ETH" must not borrow the real logo.
export const nativeLogo = (symbol) => src(NATIVE_LOGOS, String(symbol));
// Token logos are keyed by chain id + lowercased contract address, never by symbol: a fake "USDC" on any
// address not listed here gets a letter avatar. Only canonical addresses taken from an issuer's page or from
// constants already pinned in this repo are listed; the source is named on each line.
const CIRCLE = "Circle USDC page https://developers.circle.com/stablecoins/usdc-contract-addresses";
const TETHER = "Tether supported protocols page https://tether.to/en/supported-protocols/";
const AAVE_BOOK = "Aave address book https://github.com/bgd-labs/aave-address-book (src/AaveV3Ethereum.sol)";
const ACROSS = "pinned in apps/hub/lib/realdex/across.ts (tokens.WETH / wrappedNative)";
const TOKEN_LOGO_ROWS = [
  // USDC: Circle
  [1, "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", "usdc", CIRCLE],
  [43114, "0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E", "usdc", CIRCLE],
  [137, "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", "usdc", CIRCLE],
  [8453, "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", "usdc", CIRCLE],
  [42161, "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", "usdc", CIRCLE],
  [10, "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", "usdc", CIRCLE],
  [59144, "0x176211869cA2b568f2A7D4EE941E073a821EE1ff", "usdc", CIRCLE],
  [130, "0x078D782b760474a361dDA0AF3839290b0EF57AD6", "usdc", CIRCLE],
  [480, "0x79A02482A880bCe3F13E09da970dC34dB4cD24D1", "usdc", CIRCLE],
  [42220, "0xcebA9300f2b948710d2653dD7B07f33A8B32118C", "usdc", CIRCLE],
  [143, "0x754704Bc059F8C67012fEd69BC8A327a5aafb603", "usdc", CIRCLE],
  [57073, "0x2D270e6886d130D724215A266106e6832161EAEd", "usdc", CIRCLE],
  // USDT: Tether
  [1, "0xdAC17F958D2ee523a2206206994597C13D831ec7", "usdt", TETHER],
  [43114, "0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7", "usdt", TETHER],
  [42220, "0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e", "usdt", TETHER],
  // Ethereum mainnet tokens: Aave address book (AaveV3EthereumAssets *_UNDERLYING)
  [1, "0x6B175474E89094C44Da98b954EedeAC495271d0F", "dai", AAVE_BOOK],
  [1, "0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599", "wbtc", AAVE_BOOK],
  [1, "0x514910771AF9Ca656af840dff83E8264EcF986CA", "link", AAVE_BOOK],
  [1, "0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9", "aave", AAVE_BOOK],
  [1, "0xD533a949740bb3306d119CC777fa900bA034cd52", "crv", AAVE_BOOK],
  [1, "0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2", "mkr", AAVE_BOOK],
  [1, "0xC011a73ee8576Fb46F5E1c5751cA3B9Fe0af2a6F", "snx", AAVE_BOOK],
  [1, "0xba100000625a3754423978a60c9317c58a424e3D", "bal", AAVE_BOOK],
  [1, "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984", "uni", AAVE_BOOK],
  [1, "0x111111111117dC0aa78b770fA6A738034120C302", "1inch", AAVE_BOOK],
  // GRT: The Graph contracts page https://thegraph.com/docs/en/contracts/
  [1, "0xc944E90C64B2c07662A292be6244BDf05Cda44a7", "grt", "The Graph contracts page https://thegraph.com/docs/en/contracts/"],
  // TUSD: issuer site https://tusd.io/
  [1, "0x0000000000085d4780B73119b644AE5ecd22b376", "tusd", "TrueUSD issuer site https://tusd.io/"],
  // Gnosis: GNO and wrapped xDAI (Aave address book src/AaveV3Gnosis.sol)
  [100, "0x9C58BAcC331c9aa871AFD802DB6379a98e80CEdb", "gno", "Aave address book AaveV3Gnosis GNO_UNDERLYING"],
  [100, "0xe91D153E0b41518A2Ce8Dd3D7944Fa863463a97d", "dai", "Aave address book AaveV3Gnosis WXDAI_UNDERLYING"],
  // Wrapped natives: WETH to eth, WAVAX to avax, WPOL to matic
  [1, "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", "eth", ACROSS],
  [10, "0x4200000000000000000000000000000000000006", "eth", ACROSS],
  [130, "0x4200000000000000000000000000000000000006", "eth", ACROSS],
  [137, "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", "eth", ACROSS],
  [480, "0x4200000000000000000000000000000000000006", "eth", ACROSS],
  [8453, "0x4200000000000000000000000000000000000006", "eth", ACROSS],
  [42161, "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", "eth", ACROSS],
  [57073, "0x4200000000000000000000000000000000000006", "eth", ACROSS],
  [59144, "0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f", "eth", ACROSS],
  [137, "0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270", "matic", ACROSS],
  [43114, "0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7", "avax", "Aave address book AaveV3Avalanche WAVAX_UNDERLYING"],
];
const TOKEN_LOGOS = new Map(TOKEN_LOGO_ROWS.map(([chainId, address, file]) => [`${chainId}:${address.toLowerCase()}`, file]));
export const TOKEN_LOGO_COUNT = TOKEN_LOGOS.size;
// Token contracts only: an unknown chain or address (whatever symbol it claims) returns null and keeps the letter avatar.
export const tokenLogo = (chainId, address) => {
  const file = TOKEN_LOGOS.get(`${Number(chainId)}:${String(address ?? "").toLowerCase()}`);
  return file ? `./logos/${file}.svg` : null;
};
export const LOGO_FILES = Object.freeze([...new Set([...Object.values(CHAIN_LOGOS), ...Object.values(NATIVE_LOGOS), ...TOKEN_LOGOS.values()])].map((name) => `${name}.svg`));

// Lays the logo over a letter avatar. The letter stays in the element (hidden by .has-logo) and
// comes back if the image fails to load.
export function applyLogo(element, logo) {
  if (!logo) return element;
  const img = element.ownerDocument.createElement("img");
  img.className = "wallet-logo";
  img.alt = "";
  img.decoding = "async";
  img.src = logo;
  img.onerror = () => { img.remove(); element.classList.remove("has-logo"); };
  element.classList.add("has-logo");
  element.prepend(img);
  return element;
}
