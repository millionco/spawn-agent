import type { PromptRequest } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import { AgentStreamError } from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { SessionId } from "../src/types";

describe("slash command helper", () => {
  it("formats /command name with input as a text block", async () => {
    let captured: PromptRequest | undefined;
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "available_commands_update",
            availableCommands: [{ name: "web", description: "Search" }],
          },
        });
        captured = request;
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "warmup" }).completion;

    let captured2: PromptRequest | undefined;
    const session2Prompt = async (): Promise<void> => {
      const handlers = (session.agent as unknown as { id: string }).id;
      void handlers;
    };
    await session2Prompt();

    const commands = session.agent.commandsFor(sessionId);
    expect(commands.length).toBe(1);

    const stream = session.agent.prompt(sessionId, {
      command: { name: "web", input: "agent client protocol" },
    });
    await stream.completion;

    captured2 = captured;
    expect(captured2?.prompt[0]?.type).toBe("text");
    if (captured2?.prompt[0]?.type === "text") {
      expect(captured2.prompt[0].text).toBe("/web agent client protocol");
    }
    await session.close();
  });

  it("rejects unknown slash commands when commands are advertised", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "available_commands_update",
            availableCommands: [{ name: "web", description: "Search" }],
          },
        });
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "warmup" }).completion;

    const stream = session.agent.prompt(sessionId, { command: { name: "nope" } });
    await expect(stream.completion).rejects.toBeInstanceOf(AgentStreamError);
    await session.close();
  });
});
