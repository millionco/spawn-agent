import { describe, expect, it } from "vite-plus/test";
import type { AgentAdapter } from "../src/adapter";
import { AgentUnauthenticatedError } from "../src/errors";
import { SpawnAgent } from "../src/spawn-agent";

const echoStderrAdapter = (script: string): AgentAdapter => ({
  id: "stderr-fixture",
  displayName: "Stderr Fixture",
  resolve: async () => ({
    bin: process.execPath,
    args: ["-e", script],
    env: {},
  }),
});

const initRespondingAgent = (preInitStderr: string, postInitStderr: string): string => `
const { Readable } = require("node:stream");
let inputBuffer = "";
process.stdin.on("data", (chunk) => {
  inputBuffer += chunk.toString("utf8");
  let newlineIndex = inputBuffer.indexOf("\\n");
  while (newlineIndex !== -1) {
    const line = inputBuffer.slice(0, newlineIndex);
    inputBuffer = inputBuffer.slice(newlineIndex + 1);
    if (line.trim().length === 0) {
      newlineIndex = inputBuffer.indexOf("\\n");
      continue;
    }
    let msg;
    try {
      msg = JSON.parse(line);
    } catch (error) {
      newlineIndex = inputBuffer.indexOf("\\n");
      continue;
    }
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentCapabilities: {},
        },
      }) + "\\n");
      setTimeout(() => process.stderr.write(${JSON.stringify(postInitStderr)} + "\\n"), 30);
    }
    newlineIndex = inputBuffer.indexOf("\\n");
  }
});
process.stderr.write(${JSON.stringify(preInitStderr)} + "\\n");
`;

describe("stderr fatal detection gating", () => {
  it("auth-failure stderr after init triggers AgentUnauthenticatedError on next session", async () => {
    const lines: string[] = [];
    const fatals: unknown[] = [];

    const agent = await SpawnAgent.connect(
      echoStderrAdapter(initRespondingAgent("", "Authentication failed")),
      {
        inactivityTimeoutMs: 0,
        initializeTimeoutMs: 5_000,
        onStderr: (line) => {
          lines.push(line);
        },
      },
    );

    await new Promise((resolveSleep) => setTimeout(resolveSleep, 100));
    try {
      await agent.createSession({ cwd: "/tmp" });
    } catch (error) {
      fatals.push(error);
    }
    expect(fatals[0]).toBeInstanceOf(AgentUnauthenticatedError);
    expect(lines.some((line) => /authentication failed/i.test(line))).toBe(true);
    await agent.close();
  });

  it("pre-init stderr matches do not crash and surface only via onStderr", async () => {
    const lines: string[] = [];
    const agent = await SpawnAgent.connect(
      echoStderrAdapter(initRespondingAgent("Authentication failed", "")),
      {
        inactivityTimeoutMs: 0,
        initializeTimeoutMs: 5_000,
        onStderr: (line) => {
          lines.push(line);
        },
      },
    );
    expect(lines.some((line) => /authentication failed/i.test(line))).toBe(true);
    expect(agent.protocolVersion).toBe(1);
    await agent.close();
  });
});
