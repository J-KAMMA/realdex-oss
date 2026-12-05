# RealDEX desktop

A desktop app with two screens: the RealDEX swap screen and a small device wallet. It needs no
Hub, no account and no server. Windows first; the code also builds for macOS and Linux.

- Quotes, routes and the check before each signature run on your machine, against at least two
  public RPCs that must agree.
- The app talks only to the hosts in `ui/realdex-hosts.json` (public RPCs, Across, Circle's
  attestation API, and KyberSwap for route hints). The page itself has no network access; every
  request goes through one Rust command that checks the exact URL.
- KyberSwap is asked only which pools to look at (chain, tokens, amount). Your address is never
  sent, and its amounts, calldata and order are not used.
- No fees, spreads or referral fees. No telemetry. No market makers or RFQ.
- Routes are ranked by the amount you receive; among routes within 0.1% of the best, the fastest
  comes first.
- Approvals are for the amount of this swap only.
- Swaps run only on the chains in the engine's `V2_EXECUTION_CHAIN_IDS`. RealDEX is unaudited
  and moves real assets: the app says so before every signature.
- No limit orders, automation, liquidity provision, staking, lending, fiat or stock tokens.

## Wallet

- Create (a new 12-word recovery phrase, shown once), import (a 12/24-word phrase or a private
  key), unlock and lock.
- The key is encrypted with your password (PBKDF2-HMAC-SHA256, 600,000 rounds, then
  AES-256-GCM) and stored in `%APPDATA%\RealDEX\wallet.json` (`~/.config/realdex` elsewhere).
  It is decrypted only into memory while unlocked. It is never sent, printed or logged.
- The phrase gives the first standard Ethereum account (m/44'/60'/0'/0/0), so it opens the same
  address in other wallets.
- Trezor: pick "Trezor を使う", read accounts m/44'/60'/0'/0/<n> from the device and choose one. The app
  talks to the device over USB from its own process only (no Bridge, no web popup, no server). It
  stores only the chosen index and the address. After our confirmation screen the device shows the
  transaction again and signs it; the app sends nothing unless the signature recovers to that
  address. Tested against a mock transport only so far.
- Each transaction is signed only after you press OK in the operating system's own dialog, whose
  text is built in Rust (network, recipient, amount, gas limit, calldata hash, and any approval
  decoded from the calldata). The page shows a read-only preview and cannot answer the dialog.
- Rust refuses unlimited approvals whatever the page sends: ERC-20 `approve` and
  `increaseAllowance`, Permit2 `approve` at 2^256-1, 2^160-1 or 2^255 and above, and
  `setApprovalForAll(true)`.
- Passwords need at least 12 characters. The key locks itself after 15 minutes without use.

## Layout

| Path | What |
| --- | --- |
| `ui/` | The page: `index.html`, `app.mjs`, the swap card (`rail-swap*.mjs`), the wallet screen, the confirmation dialog, `tokens.css` (light and dark) |
| `ui/realdex.mjs` | The engine bundle, built from `engine/` |
| `engine/` | RealDEX engine source (TypeScript) |
| `scripts/` | `build-realdex.mjs` (bundle and host list), `test-ui.mjs`, `build-release.mjs` |
| `src-tauri/` | The Rust side: fixed-host fetch, wallet, key store |

## Build and run

Requires Node 24, Rust (stable) and, on Windows, the WebView2 runtime (part of Windows 11).

```sh
cd desktop
npm ci
npm run build:realdex          # only after changing engine/; rewrites ui/realdex.mjs and the host list
npm run test:ui                # UI tests (node:test + jsdom)
cd src-tauri && cargo test     # Rust tests
cargo run                      # debug build
```

Release build (strips local paths from the binary and checks for them):

```sh
cd desktop
node scripts/build-release.mjs            # src-tauri/target/release/realdex(.exe)
node scripts/build-release.mjs --bundle   # also the NSIS installer
```

A debug build can be pointed at a scratch wallet folder with `REALDEX_DATA_DIR`. Release
builds ignore it.

## Licence

AGPL-3.0-only, like the rest of this repository. See `LICENSE-NOTES.md` for the parts that
come from elsewhere.
