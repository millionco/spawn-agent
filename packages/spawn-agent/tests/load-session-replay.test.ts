import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("loadSessionStreaming", () => {
  it("streams replay updates emitted during loadSession back to the caller", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { loadSession: true },
      }),
      loadSession: async (request, conn) => {
        for (let i = 0; i < 5; i += 1) {
          await conn.sessionUpdate({
            sessionId: request.sessionId,
            update: {
              sessionUpdate: "user_message_chunk",
              content: { type: "text", text: `replay-${i}` },
            },
          });
        }
        return {};
      },
    });

    const handle = session.agent.loadSessionStreaming({
      sessionId: "sess-old" as SessionId,
      cwd: "/tmp",
    });
    expect(handle.sessionId).toBe("sess-old");

    const events: AgentEvent[] = [];
    const collector = (async () => {
      for await (const event of handle.replay) events.push(event);
    })();
    await handle.completion;
    await collector;

    const rawUserMessages = events.filter(
      (event) => event.type === "raw" && event.update.sessionUpdate === "user_message_chunk",
    );
    expect(rawUserMessages.length).toBe(5);
    await session.close();
  });
});
