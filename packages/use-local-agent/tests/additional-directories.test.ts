import type { NewSessionRequest } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import { CapabilityNotSupportedError } from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";

describe("additionalDirectories", () => {
  it("forwards additionalDirectories when capability is advertised", async () => {
    let captured: NewSessionRequest | undefined;
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: {
          sessionCapabilities: { additionalDirectories: {} },
        },
      }),
      newSession: (request) => {
        captured = request;
        return { sessionId: "s1" };
      },
    });

    await session.agent.createSession({
      cwd: "/tmp",
      additionalDirectories: ["/extra/one", "/extra/two"],
    });
    expect(captured?.additionalDirectories).toEqual(["/extra/one", "/extra/two"]);
    await session.close();
  });

  it("rejects additionalDirectories when capability is not advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({ protocolVersion: 1, agentCapabilities: {} }),
    });

    await expect(
      session.agent.createSession({
        cwd: "/tmp",
        additionalDirectories: ["/extra"],
      }),
    ).rejects.toBeInstanceOf(CapabilityNotSupportedError);
    await session.close();
  });

  it("rejects relative additional directory paths", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: {
          sessionCapabilities: { additionalDirectories: {} },
        },
      }),
    });

    await expect(
      session.agent.createSession({
        cwd: "/tmp",
        additionalDirectories: ["./relative"],
      }),
    ).rejects.toThrow(/absolute paths/);
    await session.close();
  });
});
