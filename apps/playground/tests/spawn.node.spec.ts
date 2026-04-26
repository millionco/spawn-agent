import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { LocalAgent, type AgentAdapter, type AgentEvent, type SessionId } from "use-local-agent";

const here = dirname(fileURLToPath(import.meta.url));
const echoAgentPath = resolve(here, "../src/echo-agent.mjs");

const adapter: AgentAdapter = {
  id: "echo",
  displayName: "Echo Agent",
  resolve: async () => ({
    bin: process.execPath,
    args: [echoAgentPath],
    env: {},
  }),
};

const collect = async (events: AsyncIterable<AgentEvent>): Promise<readonly AgentEvent[]> => {
  const out: AgentEvent[] = [];
  for await (const event of events) out.push(event);
  return out;
};

test.describe("e2e: real subprocess", () => {
  test("initialize negotiates capabilities and exposes agent info", async () => {
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    expect(agent.protocolVersion).toBe(1);
    expect(agent.agentInfo?.name).toBe("echo-agent");
    expect(agent.agentCapabilities.loadSession).toBe(true);
    expect(agent.authMethods.map((method) => method.id)).toContain("test-method");
    await agent.close();
  });

  test("prompt streams text deltas through real stdio", async () => {
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    const sessionId = (await agent.createSession({ cwd: process.cwd() })) as SessionId;
    const stream = agent.prompt(sessionId, { prompt: "ping" });
    const events = await collect(stream);

    const text = events
      .filter((event) => event.type === "text-delta")
      .map((event) => (event.type === "text-delta" ? event.text : ""))
      .join("");
    expect(text.trim()).toBe("pong");

    const finish = events.find((event) => event.type === "finish");
    expect(finish?.type).toBe("finish");
    if (finish?.type === "finish") expect(finish.stopReason).toBe("end_turn");

    await agent.close();
  });

  test("emits synthetic config-options from newSession on first prompt", async () => {
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    const sessionId = (await agent.createSession({ cwd: process.cwd() })) as SessionId;
    const events = await collect(agent.prompt(sessionId, { prompt: "hi" }));
    const config = events.find((event) => event.type === "config-options");
    expect(config).toBeDefined();
    if (config?.type === "config-options") {
      expect(config.options.map((option) => option.id)).toContain("model");
    }
    await agent.close();
  });

  test("handles tool_call and tool_call_update", async () => {
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    const sessionId = (await agent.createSession({ cwd: process.cwd() })) as SessionId;
    const events = await collect(agent.prompt(sessionId, { prompt: "/tool" }));
    expect(events.find((event) => event.type === "tool-call")).toBeDefined();
    const toolUpdate = events.find(
      (event) => event.type === "tool-call-update" && event.status === "completed",
    );
    expect(toolUpdate).toBeDefined();
    await agent.close();
  });

  test("usage_update produces typed usage event", async () => {
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    const sessionId = (await agent.createSession({ cwd: process.cwd() })) as SessionId;
    const events = await collect(agent.prompt(sessionId, { prompt: "/usage" }));
    const usage = events.find((event) => event.type === "usage");
    expect(usage).toBeDefined();
    if (usage?.type === "usage") {
      expect(usage.usage.size).toBe(200000);
      expect(usage.usage.used).toBe(1234);
    }
    await agent.close();
  });

  test("auth_required JSON-RPC error becomes AgentUnauthenticatedError", async () => {
    const { AgentUnauthenticatedError } = await import("use-local-agent");
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    const sessionId = (await agent.createSession({ cwd: process.cwd() })) as SessionId;
    const stream = agent.prompt(sessionId, { prompt: "/auth" });
    await expect(stream.completion).rejects.toBeInstanceOf(AgentUnauthenticatedError);
    await agent.close();
  });

  test("session/cancel resolves with cancelled stop reason", async () => {
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    const sessionId = (await agent.createSession({ cwd: process.cwd() })) as SessionId;
    const stream = agent.prompt(sessionId, { prompt: "/cancel" });
    setTimeout(() => void stream.cancel(), 80);
    const result = await stream.completion;
    expect(result.stopReason).toBe("cancelled");
    await agent.close();
  });

  test("subprocess exit fails active stream with AgentConnectionClosedError", async () => {
    const { AgentConnectionClosedError, AgentStreamError } = await import("use-local-agent");
    const agent = await LocalAgent.connect(adapter, {
      cwd: process.cwd(),
      inactivityTimeoutMs: 0,
    });
    const sessionId = (await agent.createSession({ cwd: process.cwd() })) as SessionId;
    const stream = agent.prompt(sessionId, { prompt: "/die" });
    let caught: unknown;
    try {
      await stream.completion;
    } catch (error) {
      caught = error;
    }
    expect(caught instanceof AgentConnectionClosedError || caught instanceof AgentStreamError).toBe(
      true,
    );
    await agent.close().catch(() => {});
  });
});
