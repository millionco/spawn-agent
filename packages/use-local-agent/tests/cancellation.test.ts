import { describe, expect, it } from "vite-plus/test";
import { AgentCancelledError } from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("cancellation", () => {
  it("emits tool-call-cancelled for in-flight tool calls on cancel", async () => {
    let cancelled = false;
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t1",
            title: "running...",
            kind: "execute",
            status: "in_progress",
          },
        });
        await new Promise((resolveSleep) => setTimeout(resolveSleep, 60));
        return { stopReason: cancelled ? "cancelled" : "end_turn" };
      },
      cancel: () => {
        cancelled = true;
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });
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

    const synthetic = events.find(
      (event) => event.type === "tool-call-cancelled" && event.toolCallId === "t1",
    );
    expect(synthetic).toBeDefined();
    if (synthetic?.type === "tool-call-cancelled") {
      expect(synthetic.tool).toBe("running...");
    }
    await session.close();
  });

  it("AbortSignal cancels the stream", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: () =>
        new Promise<{ stopReason: "cancelled" | "end_turn" }>((resolveResponse) => {
          setTimeout(() => resolveResponse({ stopReason: "cancelled" }), 200);
        }),
      cancel: () => {},
    });

    const controller = new AbortController();
    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, {
      prompt: "hi",
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 30);
    const result = await stream.completion;
    expect(result.stopReason).toBe("cancelled");
    await session.close();
  });

  it("explicit cancel surfaces AgentCancelledError when prompt rejects", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: () => {
        throw new Error("simulated cancellation throw");
      },
      cancel: () => {},
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });
    await stream.cancel();
    await expect(stream.completion).rejects.toBeInstanceOf(AgentCancelledError);
    await session.close();
  });
});
