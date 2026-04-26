import { describe, expect, it } from "vite-plus/test";
import { AgentInactivityError } from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { Clock } from "../src/utils/clock";
import type { SessionId } from "../src/types";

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

describe("inactivity watchdog", () => {
  it("fails both iterator and completion with AgentInactivityError after timeout", async () => {
    const { clock, advance } = makeFakeClock();
    let resolvePrompt: ((value: { stopReason: "end_turn" }) => void) | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: () =>
          new Promise<{ stopReason: "end_turn" }>((resolveResponse) => {
            resolvePrompt = resolveResponse;
          }),
      },
      { inactivityTimeoutMs: 1000, clock },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });

    await new Promise((resolveSleep) => setImmediate(resolveSleep));
    advance(1500);
    const iter = stream[Symbol.asyncIterator]();
    await expect(iter.next()).rejects.toBeInstanceOf(AgentInactivityError);
    await expect(stream.completion).rejects.toBeInstanceOf(AgentInactivityError);
    resolvePrompt?.({ stopReason: "end_turn" });
    await session.close();
  });

  it("activity resets the timer", async () => {
    const { clock, advance } = makeFakeClock();
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          for (let chunkIndex = 0; chunkIndex < 3; chunkIndex += 1) {
            await new Promise((resolveSleep) => setImmediate(resolveSleep));
            await conn.sessionUpdate({
              sessionId: request.sessionId,
              update: {
                sessionUpdate: "agent_message_chunk",
                content: { type: "text", text: `chunk-${chunkIndex} ` },
              },
            });
            advance(700);
          }
          return { stopReason: "end_turn" };
        },
      },
      { inactivityTimeoutMs: 1000, clock },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const result = await session.agent.prompt(sessionId, { prompt: "hi" }).completion;
    expect(result.text).toBe("chunk-0 chunk-1 chunk-2 ");
    await session.close();
  });
});
