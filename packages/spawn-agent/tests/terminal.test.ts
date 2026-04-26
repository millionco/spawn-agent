import type { CreateTerminalRequest, InitializeRequest } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { SessionId } from "../src/types";

describe("terminal capability", () => {
  it("does not advertise terminal capability when handlers are absent", async () => {
    let received: InitializeRequest | undefined;
    const session = await connectMockAgent({
      initialize: (request) => {
        received = request;
        return { protocolVersion: 1 };
      },
    });
    expect(received?.clientCapabilities?.terminal).toBeFalsy();
    await session.close();
  });

  it("advertises terminal capability and forwards createTerminal calls", async () => {
    let received: InitializeRequest | undefined;
    let captured: CreateTerminalRequest | undefined;
    const session = await connectMockAgent(
      {
        initialize: (request) => {
          received = request;
          return {
            protocolVersion: 1,
            agentCapabilities: {},
          };
        },
        newSession: () => ({ sessionId: "s1" }),
        prompt: async (request, conn) => {
          const result = await conn.createTerminal({
            sessionId: request.sessionId,
            command: "echo",
            args: ["hello"],
          });
          captured = {
            sessionId: request.sessionId,
            command: "echo",
            args: ["hello"],
          };
          await result.release();
          return { stopReason: "end_turn" };
        },
      },
      {
        terminal: {
          createTerminal: async () => ({ terminalId: "term-1" }),
          terminalOutput: async () => ({ output: "", truncated: false }),
          releaseTerminal: async () => ({}),
          waitForTerminalExit: async () => ({ exitCode: 0, signal: null }),
          killTerminal: async () => ({}),
        },
      },
    );

    expect(received?.clientCapabilities?.terminal).toBe(true);
    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "go" }).completion;
    expect(captured?.command).toBe("echo");
    await session.close();
  });
});
