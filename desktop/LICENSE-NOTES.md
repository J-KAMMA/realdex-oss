# Licence notes for desktop/

The RealDEX desktop app is licensed AGPL-3.0-only (see `../LICENSE`).

| Part | Origin | Licence |
| --- | --- | --- |
| `engine/` | The RealDEX engine as carried in J-KAMMA Hub (`apps/hub/lib/realdex`), itself ported from this repository | AGPL-3.0-only |
| `ui/rail-swap.mjs`, `ui/rail-swap-chart.mjs`, `ui/rail-swap-tokens.mjs`, `ui/wallet-logos.mjs`, `ui/swap-view.mjs` and their tests | Hub Desktop (`apps/hub-desktop/ui`) | AGPL-3.0-only |
| `src-tauri/src/realdex_fetch.rs`; the transaction, fee and signing code in `src-tauri/src/wallet.rs` | Hub Desktop (`apps/hub-desktop/src-tauri/src`) | AGPL-3.0-only |
| `ui/logos/*.svg` | spothq/cryptocurrency-icons, unmodified (see `ui/logos/SOURCES.md`) | CC0-1.0 (`ui/logos/LICENSE.md`) |
| `ui/realdex-tokens.mjs` | Generated from the Uniswap default token list plus a short supplement | GPL-3.0-or-later (data) |
| `ui/realdex.mjs` | Bundle of `engine/` and ethers 6 (MIT) | AGPL-3.0-only (engine), MIT (ethers) |
| Rust dependencies (Tauri, k256, aes-gcm, pbkdf2, bip39, reqwest, rusb, rfd and others) | crates.io | MIT and/or Apache-2.0 (bip39, trezor-client: CC0-1.0) |
| libusb, built from source by libusb1-sys and linked into the binary (Trezor over USB) | libusb.info | LGPL-2.1-or-later; the complete source of this app is public, so the binary can be rebuilt against a modified libusb |

The icon in `src-tauri/icons/` is drawn for this app (`source.svg`).
