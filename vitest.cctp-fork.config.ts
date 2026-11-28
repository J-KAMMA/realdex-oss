import { defineConfig } from "vitest/config";

// The Circle CCTP V2 bridge end-to-end test on two local anvil forks of Base and Arbitrum One
// mainnet, on its own. It needs an anvil binary and network access to fork from, so it is
// excluded from the offline vitest.config.ts (where it could only report as pending). Nothing
// is signed with a stored key and nothing reaches a public network: the forks only read state.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.cctp-fork.config.ts
export default defineConfig({
  test: {
    include: ["src/v01/cctp-v2.fork.test.ts"],
    environment: "node",
    minWorkers: 1,
    maxWorkers: 1,
    testTimeout: 180_000,
    hookTimeout: 180_000
  }
});
