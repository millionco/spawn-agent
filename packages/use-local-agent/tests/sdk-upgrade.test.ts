import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("SDK 0.20 reliability fixes proxy through use-local-agent", () => {
  it("response and notification arriving together preserves logical ordering (PR #130)", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        // Emit chunks then return — simulates the SDK 0.19.2 race fix
        // where notifications enqueued during a response handler must
        // run AFTER the response handler completes.
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "a" },
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "b" },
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

    expect(result.text).toBe("ab");
    const types = events.map((event) => event.type);
    expect(types[0]).toBe("text-delta");
    expect(types[1]).toBe("text-delta");
    expect(types.at(-1)).toBe("finish");
    await session.close();
  });
});
