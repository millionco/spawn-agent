import { defineConfig } from "vite-plus";

export default defineConfig({
  pack: {
    entry: [
      "src/index.ts",
      "src/adapters/index.ts",
      "src/ai-sdk/index.ts",
      "src/testing/mock-agent.ts",
    ],
    format: ["esm"],
    dts: true,
    sourcemap: true,
  },
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
