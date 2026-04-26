import { describe, expect, it } from "vite-plus/test";
import { PENDING_UPDATE_BUFFER_LIMIT_PER_SESSION } from "../src/constants";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("per-session buffered update cap", () => {
  it("drops oldest buffered updates beyond PENDING_UPDATE_BUFFER_LIMIT_PER_SESSION", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: () => ({ stopReason: "end_turn" }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;

    const overflow = PENDING_UPDATE_BUFFER_LIMIT_PER_SESSION + 50;
    for (let index = 0; index < overflow; index += 1) {
      await session.mockConnection.sessionUpdate({
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `chunk-${index}` },
        },
      });
    }
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 30));

    const stream = session.agent.prompt(sessionId, { prompt: "go" });
    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);

    const textDeltas = events.filter((event) => event.type === "text-delta");
    expect(textDeltas.length).toBe(PENDING_UPDATE_BUFFER_LIMIT_PER_SESSION);
    if (textDeltas[0]?.type === "text-delta") {
      expect(textDeltas[0].text).toBe(
        `chunk-${overflow - PENDING_UPDATE_BUFFER_LIMIT_PER_SESSION}`,
      );
    }
    await session.close();
  });
});
