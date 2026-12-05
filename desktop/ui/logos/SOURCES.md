# Bundled wallet logos

Source: https://github.com/spothq/cryptocurrency-icons (CC0-1.0; `LICENSE.md` here is a copy of
https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/LICENSE.md, SPDX id CC0-1.0 per the GitHub licence API).
Files are used unmodified (`svg/color`). Chains and coins without a logo here keep a letter avatar; none is drawn or invented.
Every file was downloaded into a scratch directory first and checked (no script, `on*=` attribute, foreignObject, href, image, style or remote url) before it was copied here. Nothing is fetched at runtime.

Token logos are looked up by chain id plus lowercased contract address in `../wallet-logos.mjs` (`tokenLogo`), never by symbol. The source of each address is named next to it in that file. 2026-12-05.

| File | Origin | Used for |
| --- | --- | --- |
| eth.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/eth.svg | Ethereum (1); native ETH; WETH |
| avax.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/avax.svg | Avalanche (43114), Fuji (43113); native AVAX; WAVAX |
| matic.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/matic.svg | Polygon (137), Amoy (80002); native POL; WPOL |
| gno.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/gno.svg | Gnosis (100); GNO |
| usdc.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/usdc.svg | USDC (Circle addresses) |
| usdt.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/usdt.svg | USDT (Tether addresses) |
| dai.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/dai.svg | DAI (Ethereum); WXDAI (Gnosis) |
| btc.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/btc.svg | native BTC |
| wbtc.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/wbtc.svg | WBTC (Ethereum) |
| link.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/link.svg | LINK (Ethereum) |
| uni.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/uni.svg | UNI (Ethereum) |
| aave.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/aave.svg | AAVE (Ethereum) |
| crv.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/crv.svg | CRV (Ethereum) |
| mkr.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/mkr.svg | MKR (Ethereum) |
| snx.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/snx.svg | SNX (Ethereum) |
| bal.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/bal.svg | BAL (Ethereum) |
| 1inch.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/1inch.svg | 1INCH (Ethereum) |
| grt.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/grt.svg | GRT (Ethereum) |
| tusd.svg | https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/svg/color/tusd.svg | TUSD (Ethereum) |

## Downloaded but not bundled

comp, sushi and ape (same CC0 source) were downloaded and checked, but not bundled: no issuer or official-docs page that states their Ethereum contract address could be read (Compound docs, Sushi docs and the ApeCoin site did not show it). They can be added together with a verified address.

## Network and token brand logos not bundled (letter avatar)

Rule applied: bundle only if the terms page itself allows a third-party app to use the logo to refer to the network or token. Nothing below met that, so no logo was downloaded. Pages read on 2026-12-05.

| Name | Page read | Finding |
| --- | --- | --- |
| Base | https://github.com/base/brand-kit (brand guide PDF linked from base.org/brand) | The repo page grants no usage terms; brand.base.org returned 404. Unclear, so refused. |
| Arbitrum | https://arbitrum.io/brand-kit; https://arbitrumfoundation.notion.site/Arbitrum-One-brand-guidelines-20d0980a7bed43148e7de559ee90aa87 | The first page returned 403 and the Notion pages did not render, so no terms could be read. Refused. |
| OP Mainnet | https://optimism.io/brand; https://optimism.io/terms | Brand page only says the OP Mainnet mark is "Use only when referring to the Optimism blockchain."; Terms 9(a) say "there are no implied licenses granted". No grant to third parties. Refused. |
| Linea | no official brand page found (only lineascan.build/brandassets, the explorer's own brand) | No terms. Refused. |
| Unichain | https://unichain.org/brand-kit | Only style rules ("Use only the official logos"); no grant or approval statement. Unclear, so refused. |
| Celo | https://celo.org/brand-kit; https://celo.org/brand-kit-policy | Says the kit is for community contributors, but forbids "Modify Celo Brand Assets in any way" and the Brand Policy text could not be read. Unclear, so refused. |
| World Chain | https://worldcoin.notion.site/World-Brand-Guidelines-1188614bdf8c802ea258c5cb7c124df0 (points to world.org/brand) | No World Chain terms found; page did not render. Refused. |
| Zora | none | No official brand page found. Refused. |
| Ink | none | No official brand page found. Refused. |
| Monad | https://monad.xyz/brand-and-media-kit | Style rules only; says "For anything important, contact our team." No grant. Refused. |
| Kaia | https://docs.kaia.io/misc/brand/; https://docs.kaia.io/misc/terms-of-use/ | Asks for attribution and no modification, but states no permission for third parties; terms of use say "You will not indicate that you are associated with us." Refused. |
| JPYC | no official logo or brand page found from JPYC Inc. (jpyc.co.jp returned 403) | Nothing to read. Refused. |

No logo (letter avatar): Base, Arbitrum One, OP Mainnet, Unichain, World Chain, Celo, Zora, Monad, Linea, Ink, Kaia Kairos, Base Sepolia, and the tokens JPYC, EURC, xDAI, CELO, MON, KAIA.
