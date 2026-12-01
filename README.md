# RealDEX

RealDEX is a local-server swap tool. You run it on your own machine: a small
Node.js application serves a read-only discovery node and a private wallet UI on
localhost, and a set of Solidity/non-EVM adapters lets you quote, review and
sign swaps across several chain families. There is no operator: no hosted
front end, no relay, no fee recipient and no default route are provided by the
project. Pools, RPC endpoints and relays are whatever you configure yourself.

Fees paid on a swap stay in the pool you swap against (they accrue to its
liquidity providers); the contracts contain no protocol fee or treasury address.

## Build and run

Requirements: Node.js 24.14.0 (see `.node-version`) and pnpm 11.25.0
(`packageManager` in `package.json`).

```sh
pnpm install --frozen-lockfile
pnpm build                    # type-check and build the web UI
node app/cli.mjs doctor       # check the local environment
node app/cli.mjs start        # start the node (read-only) and wallet services
```

`start` prints a private wallet link; open it locally and do not share it.
Options: `--directory PATH`, `--node-port 8787`, `--wallet-port 8790`,
`--ui-port 8780`, `--no-ui`. `start-realdex.sh` / `start-realdex.cmd` wrap the same command.

After `pnpm build`, `start` also serves the web UI at `http://127.0.0.1:8780/`
(loopback only; without a build it prints a reminder and starts the rest).
Docker alternative: `docker build -t realdex .` then
`docker run --rm -p 127.0.0.1:8780:8780 realdex`. The image sets `REALDEX_BIND_ALL=1`
so the UI listens inside the container; publish it only on host loopback as shown.
The node and wallet stay loopback-bound inside the container, so the container
serves the UI only; use the host command above for the wallet.

Tests: `pnpm test` (contracts, UI, release plan), `node app/ci.mjs --suite all
--jobs 3 --output /new/path` (full local acceptance), `node dev/source-hygiene.mjs
<branch>` (secret/path scan of all reachable history).

Wallets connect through injected browser providers (EIP-1193 / EIP-6963).
WalletConnect and Reown are not used (their licence is incompatible with
AGPL-3.0).

## Supported chains

- EVM: the LocalSwap constant-product pool, factory, router and ERC-4337-style
  smart account in `contracts/`; a registry of about 90 EVM network plans in
  `node/examples/evm-network-plans/`; wallet connection through EIP-6963.
  Selectable networks: Base, Arbitrum One, Base Sepolia, Arbitrum Sepolia,
  or any chain you configure by hand (see below).
- Non-EVM adapters (see `wallet/non-evm/`, `node/examples/multichain/`):
  Solana (incl. SPL), Bitcoin (PSBT), Cosmos / IBC (incl. Injective), Aptos,
  Stellar, Internet Computer, and read-only request formats for Algorand, NEAR,
  Starknet, Substrate, Sui, Tezos, TON, Tron and XRP Ledger.
- Cross-chain: Circle CCTP route review and a bounded IBC relayer (`relay/`).
  The swap-and-bridge planner also compares Across Protocol (relayer fills, WETH and
  USDC, `src/v01/across.ts`) with CCTP by amount received and time: the fastest route within 0.1% of the best amount comes first. Across's own
  relayer and LP fee is the only fee; RealDEX adds none. `pnpm test:crosschain-fork`
  (with `REALDEX_ANVIL`) runs a real Across deposit on a Base fork and a relayer fill
  on an Arbitrum fork.

Which families can sign and send, and which are read-only or testnet-only, is
recorded per adapter in `docs/` and in `wallet/non-evm/capabilities-*.json`.

## Market view (read-only)

The swap screen shows a price chart beside the order panel. For the v0.1 test
pool it reads the pool's own Swap events and reserves from the two RPC hosts
in the verification step. Only logs both hosts return identically are used,
and any difference is refused.

Other markets come from a market list you load yourself (the + button). The
project ships no list. `src/v01/market-list.example.json` is an example: three
Uniswap V2 pairs on Base, loaded only when you press 例. Each entry names a
factory, a pair, both tokens with their decimals, and two independent public
RPC hosts. A pair is shown only if every host agrees that the factory maps the
two tokens to exactly that pair, and that the decimals match.
Free public hosts often limit eth_getLogs. When no two hosts return agreed
history, the view shows the agreed current price only.

Best quote and swap. For a selected pair, RealDEX quotes every listed venue of
the same two tokens on the same chain (exact Uniswap V2 formula per venue fee)
and marks the best. A list entry with a `router` (schema
`realdex.market-list.v2`) can be swapped through Router02
`swapExactTokensForTokens`. Before signing, the plan proves on both hosts that
the router belongs to the listed factory and that the factory maps the tokens
to the listed pair. It approves exactly the input amount, sets the minimum
output from the agreed reserves and your slippage (at most 5%), and sets a
deadline of at most 5 minutes. It decodes its own calldata back to check it,
re-reads the pool just before each signature, and stops if the quote has
fallen below the minimum. **Swaps are enabled on Base Sepolia, Base, Arbitrum One, Ethereum, Polygon PoS, BNB Chain and Avalanche C-Chain.**
Other chains are quote-and-compare only. The list is a constant in
`src/v01/v2-route.ts` (`V2_EXECUTION_CHAIN_IDS`), not a setting. Mainnet swaps
move real assets through unaudited software: use amounts you can afford to lose.
Whether using or distributing it is lawful where you are is for you to check.

`pnpm test:fork` (with `REALDEX_ANVIL=/path/to/anvil`) runs a real swap through
the Uniswap V2 Router02 on a local anvil fork of Base Sepolia. It checks that the
amount received equals the quote exactly and that the approval is fully used.
When another trade moves the price first, it checks that the pre-sign check stops
the swap and that the router itself reverts below the signed minimum. No key is
loaded and nothing is sent to a public network.

## Networks and contracts

The project ships no contract address and runs no frontend, relay or default
route. To swap on a network you supply the contracts.

1. Choose a network: in the app open Setup and pick one of Base (8453), Arbitrum
   One (42161), Base Sepolia (84532), Arbitrum Sepolia (421614) or the local node
   (31337), or type any RPC URL and chain ID. The chain list and its well-known
   public RPC endpoints are in `src/release/evm-networks.json`. Replace the RPC
   at any time in Setup, or at build time with `VITE_REALDEX_RPC_<chainId>`
   (comma-separated URLs).
2. Deploy your own Factory and Router with your own key and RPC:
   `npx hardhat compile`, then
   `REALDEX_DEPLOYER_PRIVATE_KEY=0x… node scripts/deployEvm.mjs --network eip155:8453`
   (add `--dry-run` to price it first; `--rpc URL` overrides the endpoint;
   `REALDEX_DEPLOYER_KEY_FILE` may name a JSON file with a `privateKey` field).
   It writes `deployments/deployment-<chainId>.json`, which contains no secret.
   Contracts you did not deploy are accepted too, if their runtime code is the
   bundled LocalSwapFactory/LocalSwapRouter v1.
3. Enter the Factory and Router addresses in Setup (pools are created from the
   Factory), or load the deployment file in Universe → Release to check it
   against two independent RPC hosts. A mainnet with no Factory configured is
   refused with `NETWORK_CONTRACTS_NOT_CONFIGURED`.

The local wallet signer (`wallet/`) takes networks from its settings file
(RPC list, genesis pin, contract policy); it accepts the L1 chains in
`wallet/lib/network.mjs`. Base and Arbitrum are used through an injected
browser wallet.

## Licence

AGPL-3.0-only. See `LICENSE`. If you run a modified version as a network
service you must offer its source to its users. The Solidity files under
`contracts/` keep their `SPDX-License-Identifier: MIT` header (changing it would
change the compiled bytecode metadata and invalidate pinned artifact hashes).
Third-party licences are listed in `THIRD_PARTY_NOTICES.md`.

Licence history: earlier snapshots of this repository were published under MIT
by "LocalSwap contributors"; that code remains available under MIT from those
snapshots.

The root `package.json` license field was changed from `MIT` to `AGPL-3.0-only`
on 2026-11-06 (together with the removal of the WalletConnect dependency), so the
release IDs and hashes recorded before that date no longer match this tree; the
next release must be re-pinned. See `docs/LICENSING.md`.

## No warranty

The software is provided as is, without warranty of any kind (AGPL-3.0 sections
15 and 16). You are responsible for complying with the law that applies to you.

Security reports: see `SECURITY.md` (design notes: `docs/SECURITY-DESIGN.md`). Contributing: see `CONTRIBUTING.md`.
Earlier README text is kept in `docs/history/README-pre-release.md`.
