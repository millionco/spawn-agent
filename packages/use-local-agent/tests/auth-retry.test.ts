import { RequestError } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import { AgentUnauthenticatedError } from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";

describe("onAuthRequired hook", () => {
  it("retries newSession after authenticate when hook returns a method id", async () => {
    let attempts = 0;
    let authenticated: string | undefined;
    const session = await connectMockAgent(
      {
        initialize: () => ({
          protocolVersion: 1,
          authMethods: [{ id: "oauth", name: "OAuth" }],
        }),
        authenticate: (request) => {
          authenticated = request.methodId;
          return {};
        },
        newSession: () => {
          attempts += 1;
          if (attempts === 1) throw RequestError.authRequired();
          return { sessionId: "s1" };
        },
      },
      {
        onAuthRequired: async (methods) => {
          expect(methods.length).toBe(1);
          return methods[0]!.id;
        },
      },
    );

    const sessionId = await session.agent.createSession({ cwd: "/tmp" });
    expect(sessionId).toBe("s1");
    expect(authenticated).toBe("oauth");
    expect(attempts).toBe(2);
    await session.close();
  });

  it("does not retry when hook returns undefined", async () => {
    const session = await connectMockAgent(
      {
        initialize: () => ({
          protocolVersion: 1,
          authMethods: [{ id: "oauth", name: "OAuth" }],
        }),
        newSession: () => {
          throw RequestError.authRequired();
        },
      },
      {
        onAuthRequired: async () => undefined,
      },
    );

    await expect(session.agent.createSession({ cwd: "/tmp" })).rejects.toBeInstanceOf(
      AgentUnauthenticatedError,
    );
    await session.close();
  });
});
