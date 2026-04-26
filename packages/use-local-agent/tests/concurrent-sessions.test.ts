import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("concurrent sessions", () => {
  it("two sessions receive only their own updates", async () => {
    let counter = 0;
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: `s${++counter}` }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: `from ${request.sessionId}` },
          },
        });
        return { stopReason: "end_turn" };
      },
    });

    const a = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const b = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;

    const [resultA, resultB] = await Promise.all([
      session.agent.prompt(a, { prompt: "hi a" }).completion,
      session.agent.prompt(b, { prompt: "hi b" }).completion,
    ]);

    expect(resultA.text).toBe("from s1");
    expect(resultB.text).toBe("from s2");
    expect(resultA.sessionId).not.toBe(resultB.sessionId);
    await session.close();
  });

  it("session updates that arrive before prompt buffer per-session", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: () => ({ stopReason: "end_turn" }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.mockConnection.sessionUpdate({
      sessionId,
      update: {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: "buffered " },
      },
    });
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
    const stream = session.agent.prompt(sessionId, { prompt: "x" });
    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);
    expect(events[0]?.type).toBe("text-delta");
    if (events[0]?.type === "text-delta") expect(events[0].text).toBe("buffered ");
    await session.close();
  });

  it("rejects starting a second prompt on a session with one already active", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: () =>
        new Promise<{ stopReason: "end_turn" }>((resolveResponse) => {
          setTimeout(() => resolveResponse({ stopReason: "end_turn" }), 50);
        }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const first = session.agent.prompt(sessionId, { prompt: "a" });
    expect(() => session.agent.prompt(sessionId, { prompt: "b" })).toThrow(
      /already has an active prompt/,
    );
    await first.completion;
    await session.close();
  });
});
