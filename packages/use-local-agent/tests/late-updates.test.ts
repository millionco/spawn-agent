import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("late updates after cancel", () => {
  it("forwards tool_call_update notifications received after session/cancel", async () => {
    let cancelTriggered = false;
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t1",
            title: "running",
            kind: "execute",
            status: "in_progress",
          },
        });
        // Wait until cancel arrives
        for (let attempts = 0; attempts < 50; attempts += 1) {
          if (cancelTriggered) break;
          await new Promise((resolveSleep) => setTimeout(resolveSleep, 10));
        }
        // Send a final update AFTER cancel
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId: "t1",
            status: "failed",
          },
        });
        return { stopReason: "cancelled" };
      },
      cancel: () => {
        cancelTriggered = true;
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "go" });

    const events: AgentEvent[] = [];
    const iter = stream[Symbol.asyncIterator]();
    const first = await iter.next();
    if (first.value) events.push(first.value);
    await stream.cancel();
    while (true) {
      try {
        const next = await iter.next();
        if (next.done) break;
        events.push(next.value);
      } catch {
        break;
      }
    }
    await stream.completion.catch(() => {});

    expect(events.find((event) => event.type === "tool-call-cancelled")).toBeDefined();
    const lateUpdate = events.find(
      (event) => event.type === "tool-call-update" && event.status === "failed",
    );
    expect(lateUpdate).toBeDefined();
    await session.close();
  });
});
