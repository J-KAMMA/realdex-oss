import { defineConfig } from "vitest/config";

// The Uniswap V2 swap end-to-end test on a local anvil fork of Base Sepolia, on its own.
// It needs an anvil binary and network access to fork from, so it is excluded from the
// offline vitest.config.ts (where it could only report as pending). Nothing is signed
// with a key and nothing reaches a public network: the fork only reads state.
//
//   REALDEX_ANVIL=/path/to/anvil node node_modules/vitest/vitest.mjs run --config vitest.fork.config.ts
export default defineConfig({
  test: {
    include: ["src/v01/v2-route.fork.test.ts"],
    environment: "node",
    minWorkers: 1,
    maxWorkers: 1,
    testTimeout: 120_000
  }
});
