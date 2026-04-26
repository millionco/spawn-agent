import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("prompt event ordering", () => {
  it("emits text deltas, tool calls, and finish in order", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Hello " },
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "world" },
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t1",
            title: "Read file",
            kind: "read",
            status: "pending",
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "t1",
            status: "completed",
          },
        });
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });

    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);
    const result = await stream.completion;

    expect(events.map((event) => event.type)).toEqual([
      "text-delta",
      "text-delta",
      "tool-call",
      "tool-call-update",
      "finish",
    ]);
    expect(result.text).toBe("Hello world");
    expect(result.stopReason).toBe("end_turn");
    await session.close();
  });

  it("emits buffered updates in order before draining new ones", async () => {
    const session = await connectMockAgent({
      newSession: async () => {
        return { sessionId: "s1" };
      },
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "after" },
          },
        });
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;

    await session.mockConnection.sessionUpdate({
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "before " },
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 30));
    const stream = session.agent.prompt(sessionId, { prompt: "ignored" });
    const result = await stream.completion;
    expect(result.text).toBe("before after");
    await session.close();
  });

  it("synthesizes config-options event from newSession response on first prompt", async () => {
    const session = await connectMockAgent({
      newSession: () => ({
        sessionId: "s1",
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "fast",
            options: [
              { value: "fast", name: "Fast" },
              { value: "slow", name: "Slow" },
            ],
          },
        ],
      }),
      prompt: () => ({ stopReason: "end_turn" }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });

    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);

    expect(events[0]?.type).toBe("config-options");
    if (events[0]?.type === "config-options") {
      expect(events[0].options).toHaveLength(1);
      expect(events[0].options[0]?.id).toBe("model");
    }
    await session.close();
  });

  it("does not re-emit config-options on second prompt", async () => {
    const session = await connectMockAgent({
      newSession: () => ({
        sessionId: "s1",
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "fast",
            options: [{ value: "fast", name: "Fast" }],
          },
        ],
      }),
      prompt: () => ({ stopReason: "end_turn" }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "first" }).completion;
    const second = session.agent.prompt(sessionId, { prompt: "second" });
    const events: AgentEvent[] = [];
    for await (const event of second) events.push(event);

    expect(events.find((event) => event.type === "config-options")).toBeUndefined();
    await session.close();
  });

  it("emits typed available-commands and mode-changed events", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "available_commands_update",
            availableCommands: [{ name: "search", description: "Search" }],
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: { sessionUpdate: "current_mode_update", currentModeId: "code" },
        });
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });
    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);

    expect(events.find((event) => event.type === "available-commands")).toBeDefined();
    expect(events.find((event) => event.type === "mode-changed")).toBeDefined();
    const mode = events.find((event) => event.type === "mode-changed");
    if (mode?.type === "mode-changed") expect(mode.modeId).toBe("code");
    await session.close();
  });

  it("emits usage events with the correct UsageReport shape", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "usage_update",
            size: 200000,
            used: 12345,
          },
        });
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });
    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);

    const usage = events.find((event) => event.type === "usage");
    expect(usage).toBeDefined();
    if (usage?.type === "usage") {
      expect(usage.usage.size).toBe(200000);
      expect(usage.usage.used).toBe(12345);
    }
    const finish = events.find((event) => event.type === "finish");
    if (finish?.type === "finish") {
      expect(finish.usage?.size).toBe(200000);
    }
    await session.close();
  });
});
