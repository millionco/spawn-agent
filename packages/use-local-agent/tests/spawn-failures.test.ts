import { describe, expect, it } from "vite-plus/test";
import type { AgentAdapter } from "../src/adapter";
import { AgentConnectionClosedError, AgentSpawnError, LocalAgentError } from "../src/errors";
import { LocalAgent } from "../src/local-agent";

const missingBinAdapter = (): AgentAdapter => ({
  id: "missing",
  displayName: "Missing Adapter",
  resolve: async () => ({
    bin: "/path/that/does/not/exist/definitely-not-real-binary-xyz",
    args: [],
    env: {},
  }),
});

const exitImmediatelyAdapter = (): AgentAdapter => ({
  id: "exit-fast",
  displayName: "Exit Fast Adapter",
  resolve: async () => ({
    bin: process.execPath,
    args: ["-e", "process.exit(7)"],
    env: {},
  }),
});

describe("spawn / init fast-fail", () => {
  it("spawn ENOENT surfaces AgentSpawnError without unhandled rejection", async () => {
    const captured: unknown[] = [];
    const onUnhandled = (reason: unknown): void => {
      captured.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      await expect(
        LocalAgent.connect(missingBinAdapter(), {
          inactivityTimeoutMs: 0,
          initializeTimeoutMs: 30_000,
        }),
      ).rejects.toBeInstanceOf(AgentSpawnError);
      await new Promise((resolveSleep) => setTimeout(resolveSleep, 30));
      expect(captured).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("subprocess exit before initialize raises AgentConnectionClosedError quickly", async () => {
    const start = Date.now();
    await expect(
      LocalAgent.connect(exitImmediatelyAdapter(), {
        inactivityTimeoutMs: 0,
        initializeTimeoutMs: 30_000,
      }),
    ).rejects.toBeInstanceOf(LocalAgentError);
    const elapsed = Date.now() - start;
    expect(elapsed).toBeLessThan(2_000);
  });

  it("subprocess exit before initialize: error tagged ConnectionClosed", async () => {
    let thrown: unknown;
    try {
      await LocalAgent.connect(exitImmediatelyAdapter(), {
        inactivityTimeoutMs: 0,
        initializeTimeoutMs: 30_000,
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AgentConnectionClosedError);
  });
});
