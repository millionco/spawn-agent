import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { Clock } from "../src/utils/clock";
import type { AgentEvent, SessionId } from "../src/types";

const makeFakeClock = (): {
  clock: Clock;
  advance: (ms: number) => void;
} => {
  let current = 0;
  const handles = new Set<{ deadline: number; callback: () => void }>();
  const clock: Clock = {
    now: () => current,
    setTimeout: (callback, ms) => {
      const handle = { deadline: current + ms, callback };
      handles.add(handle);
      return {
        clear: () => handles.delete(handle),
      };
    },
  };
  const advance = (ms: number): void => {
    current += ms;
    for (const handle of [...handles]) {
      if (current >= handle.deadline) {
        handles.delete(handle);
        handle.callback();
      }
    }
  };
  return { clock, advance };
};

describe("inactivity watchdog respects pending permissions", () => {
  it("does not fire while a permission request is open in stream mode", async () => {
    const { clock, advance } = makeFakeClock();
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const response = await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t1", title: "edit" },
            options: [{ optionId: "ok", name: "Allow", kind: "allow_once" }],
          });
          if (response.outcome.outcome !== "selected") {
            return { stopReason: "cancelled" };
          }
          return { stopReason: "end_turn" };
        },
      },
      { permission: "stream", inactivityTimeoutMs: 1_000, clock },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });
    const iter = stream[Symbol.asyncIterator]();
    const first = await iter.next();
    expect((first.value as AgentEvent | undefined)?.type).toBe("permission-request");

    advance(5_000);
    if (first.value && first.value.type === "permission-request") {
      first.value.request.respond("ok");
    }
    const result = await stream.completion;
    expect(result.stopReason).toBe("end_turn");
    await session.close();
  });
});
