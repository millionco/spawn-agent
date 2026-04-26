import { describe, expect, it } from "vite-plus/test";
import { CapabilityNotSupportedError } from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { SessionId } from "../src/types";

describe("resumeSession / closeSession (SDK 0.20 stabilized)", () => {
  it("resumeSession succeeds when sessionCapabilities.resume is advertised", async () => {
    let resumed: string | undefined;
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { resume: {} } },
      }),
      resumeSession: (request) => {
        resumed = request.sessionId;
        return {};
      },
    });

    const result = await session.agent.resumeSession({
      sessionId: "abc" as SessionId,
      cwd: "/tmp",
    });
    expect(result).toBe("abc");
    expect(resumed).toBe("abc");
    await session.close();
  });

  it("resumeSession throws CapabilityNotSupportedError when not advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({ protocolVersion: 1, agentCapabilities: {} }),
    });

    await expect(
      session.agent.resumeSession({ sessionId: "abc" as SessionId, cwd: "/tmp" }),
    ).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    await session.close();
  });

  it("closeSession succeeds when sessionCapabilities.close is advertised", async () => {
    let closed: string | undefined;
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { sessionCapabilities: { close: {} } },
      }),
      newSession: () => ({ sessionId: "s1" }),
      closeSession: (request) => {
        closed = request.sessionId;
        return {};
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.closeSession(sessionId);
    expect(closed).toBe(sessionId);
    await session.close();
  });

  it("closeSession throws CapabilityNotSupportedError when not advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({ protocolVersion: 1, agentCapabilities: {} }),
      newSession: () => ({ sessionId: "s1" }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await expect(session.agent.closeSession(sessionId)).rejects.toBeInstanceOf(
      CapabilityNotSupportedError,
    );
    await session.close();
  });
});
