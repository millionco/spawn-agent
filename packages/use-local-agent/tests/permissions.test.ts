import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";

describe("permission policies", () => {
  it("auto-allow picks allow_always then allow_once then first option", async () => {
    let chosen: string | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const response = await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t1", title: "edit" },
            options: [
              { optionId: "reject", name: "Reject", kind: "reject_once" },
              { optionId: "ok-once", name: "Allow once", kind: "allow_once" },
              { optionId: "ok-always", name: "Allow always", kind: "allow_always" },
            ],
          });
          if (response.outcome.outcome === "selected") chosen = response.outcome.optionId;
          return { stopReason: "end_turn" };
        },
      },
      { permission: "auto-allow" },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "hi" }).completion;
    expect(chosen).toBe("ok-always");
    await session.close();
  });

  it("auto-allow-once prefers allow_once over allow_always", async () => {
    let chosen: string | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const response = await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t1", title: "edit" },
            options: [
              { optionId: "ok-always", name: "Allow always", kind: "allow_always" },
              { optionId: "ok-once", name: "Allow once", kind: "allow_once" },
            ],
          });
          if (response.outcome.outcome === "selected") chosen = response.outcome.optionId;
          return { stopReason: "end_turn" };
        },
      },
      { permission: "auto-allow-once" },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "hi" }).completion;
    expect(chosen).toBe("ok-once");
    await session.close();
  });

  it("auto-reject picks a reject option", async () => {
    let chosen: string | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const response = await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t1", title: "edit" },
            options: [
              { optionId: "ok", name: "Ok", kind: "allow_once" },
              { optionId: "no", name: "No", kind: "reject_once" },
            ],
          });
          if (response.outcome.outcome === "selected") chosen = response.outcome.optionId;
          return { stopReason: "end_turn" };
        },
      },
      { permission: "auto-reject" },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "hi" }).completion;
    expect(chosen).toBe("no");
    await session.close();
  });

  it("stream policy emits permission-request events and respects respond()", async () => {
    let chosen: string | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const response = await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t1", title: "edit" },
            options: [
              { optionId: "allow", name: "Allow", kind: "allow_once" },
              { optionId: "deny", name: "Deny", kind: "reject_once" },
            ],
          });
          if (response.outcome.outcome === "selected") chosen = response.outcome.optionId;
          return { stopReason: "end_turn" };
        },
      },
      { permission: "stream" },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });
    const events: AgentEvent[] = [];
    for await (const event of stream) {
      events.push(event);
      if (event.type === "permission-request") event.request.respond("allow");
    }
    await stream.completion;
    expect(chosen).toBe("allow");
    expect(events.some((event) => event.type === "permission-request")).toBe(true);
    await session.close();
  });

  it("auto-allow falls back to first option when no allow_* kind is present", async () => {
    let chosen: string | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const response = await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t1", title: "edit" },
            options: [
              { optionId: "first", name: "First", kind: "reject_once" },
              { optionId: "second", name: "Second", kind: "reject_always" },
            ],
          });
          if (response.outcome.outcome === "selected") chosen = response.outcome.optionId;
          return { stopReason: "end_turn" };
        },
      },
      { permission: "auto-allow" },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "hi" }).completion;
    expect(chosen).toBe("first");
    await session.close();
  });

  it("custom function policy is called", async () => {
    let receivedToolId: string | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t-custom", title: "edit" },
            options: [{ optionId: "ok", name: "Ok", kind: "allow_once" }],
          });
          return { stopReason: "end_turn" };
        },
      },
      {
        permission: async (request) => {
          receivedToolId = request.toolCall.toolCallId;
          return { outcome: { outcome: "selected", optionId: "ok" } };
        },
      },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "hi" }).completion;
    expect(receivedToolId).toBe("t-custom");
    await session.close();
  });

  it("cancel resolves pending permissions with cancelled outcome (stream mode)", async () => {
    let permissionOutcome: string | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const response = await conn.requestPermission({
            sessionId: request.sessionId,
            toolCall: { toolCallId: "t1", title: "edit" },
            options: [{ optionId: "ok", name: "Ok", kind: "allow_once" }],
          });
          permissionOutcome = response.outcome.outcome;
          return { stopReason: "cancelled" };
        },
        cancel: () => {},
      },
      { permission: "stream" },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, { prompt: "hi" });

    const iter = stream[Symbol.asyncIterator]();
    const first = await iter.next();
    expect(first.value?.type).toBe("permission-request");
    await stream.cancel();
    await stream.completion.catch(() => {});
    expect(permissionOutcome).toBe("cancelled");
    await session.close();
  });
});
