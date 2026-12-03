import { defineConfig } from "vitest/config";

// The swap + CCTP bridge + swap test (src/v01/crosschain.ts) end to end on two local anvil forks of
// Base and Arbitrum One mainnet, on its own. It needs an anvil binary and network access to fork
// from, so it is excluded from the offline vitest.config.ts (where it could only report as
// pending). The same file also runs the Across route: a real SpokePool deposit on the Base fork
// and a relayer's real fillRelay on the Arbitrum fork. Nothing is signed with a stored key and nothing reaches a public network: the forks
// only read state.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.crosschain-fork.config.ts
export default defineConfig({
  test: {
    include: ["src/v01/crosschain.fork.test.ts", "src/v01/crosschain-slipstream.fork.test.ts", "src/v01/woofi.fork.test.ts", "src/v01/crosschain-dodo.fork.test.ts", "src/v01/crosschain-slipstream-multihop.fork.test.ts", "src/v01/crosschain-psm.fork.test.ts", "src/v01/v4.fork.test.ts", "src/v01/crosschain-xsplit.fork.test.ts", "src/v01/crosschain-xsplit-woofi.fork.test.ts"],
    environment: "node",
    minWorkers: 1,
    maxWorkers: 1,
    testTimeout: 300_000,
    hookTimeout: 180_000
  }
});
