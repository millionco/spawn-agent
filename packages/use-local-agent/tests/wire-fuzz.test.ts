import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId, SessionUpdate } from "../src/types";

const VALID_KINDS = [
  "read",
  "edit",
  "delete",
  "move",
  "search",
  "execute",
  "think",
  "fetch",
  "other",
] as const;
const VALID_TOOL_STATUSES = ["pending", "in_progress", "completed", "failed"] as const;

const seededRandom = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
};

const randomString = (rand: () => number, max = 12): string => {
  const length = 1 + Math.floor(rand() * max);
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789 ";
  let result = "";
  for (let index = 0; index < length; index += 1) {
    result += chars[Math.floor(rand() * chars.length)];
  }
  return result;
};

const randomUpdate = (rand: () => number, toolCallId: string): SessionUpdate => {
  const kind = Math.floor(rand() * 7);
  switch (kind) {
    case 0:
      return {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: randomString(rand) },
      };
    case 1:
      return {
        sessionUpdate: "agent_thought_chunk",
        content: { type: "text", text: randomString(rand) },
      };
    case 2:
      return {
        sessionUpdate: "tool_call",
        toolCallId,
        title: randomString(rand),
        kind: VALID_KINDS[Math.floor(rand() * VALID_KINDS.length)]!,
        status: "in_progress",
      };
    case 3:
      return {
        sessionUpdate: "tool_call_update",
        toolCallId,
        status: VALID_TOOL_STATUSES[Math.floor(rand() * VALID_TOOL_STATUSES.length)]!,
      };
    case 4:
      return {
        sessionUpdate: "plan",
        entries: [
          { content: randomString(rand), priority: "medium", status: "pending" },
          { content: randomString(rand), priority: "low", status: "pending" },
        ],
      };
    case 5:
      return {
        sessionUpdate: "available_commands_update",
        availableCommands: [{ name: randomString(rand, 6), description: randomString(rand) }],
      };
    default:
      return {
        sessionUpdate: "usage_update",
        size: Math.floor(rand() * 1_000_000),
        used: Math.floor(rand() * 100_000),
      };
  }
};

describe("wire fuzz", () => {
  it("does not crash when fed 200 randomized session updates per turn", async () => {
    const rand = seededRandom(0xfeed_face);
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "fuzz-1" }),
      prompt: async (request, conn) => {
        for (let index = 0; index < 200; index += 1) {
          const update = randomUpdate(rand, `tc-${index % 5}`);
          await conn.sessionUpdate({ sessionId: request.sessionId, update });
        }
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "fuzz" });
    const events: AgentEvent[] = [];
    for await (const event of stream) {
      events.push(event);
      // Spot-check: every event has a `type` string we know about
      expect(typeof event.type).toBe("string");
    }
    const result = await stream.completion;
    expect(result.stopReason).toBe("end_turn");
    expect(events.length).toBeGreaterThan(0);
    // The terminating event must be `finish`
    expect(events.at(-1)?.type).toBe("finish");
    await session.close();
  });

  it("survives interleaved cancel under random updates", async () => {
    const rand = seededRandom(0xc0ffee);
    let cancelled = false;
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "fuzz-2" }),
      prompt: async (request, conn) => {
        for (let index = 0; index < 100; index += 1) {
          if (cancelled && index > 30) break;
          const update = randomUpdate(rand, `tc-${index % 3}`);
          await conn.sessionUpdate({ sessionId: request.sessionId, update });
          await new Promise((resolveSleep) => setTimeout(resolveSleep, 0));
        }
        return { stopReason: cancelled ? "cancelled" : "end_turn" };
      },
      cancel: () => {
        cancelled = true;
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "fuzz-cancel" });
    setTimeout(() => void stream.cancel(), 5);
    const collected: AgentEvent[] = [];
    for await (const event of stream) collected.push(event);
    await stream.completion.catch(() => {});
    await session.close();
    expect(collected.length).toBeGreaterThan(0);
  });
});
