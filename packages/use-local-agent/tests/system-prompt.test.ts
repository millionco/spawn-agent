import type { NewSessionRequest, PromptRequest } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { SessionId } from "../src/types";

describe("systemPrompt routing", () => {
  it("forwards systemPrompt via _meta for claude adapter id", async () => {
    let captured: NewSessionRequest | undefined;
    const session = await connectMockAgent(
      {
        newSession: (request) => {
          captured = request;
          return { sessionId: "s1" };
        },
      },
      { adapterId: "claude" },
    );

    await session.agent.createSession({ cwd: "/tmp", systemPrompt: "Be terse" });
    expect((captured?._meta as { systemPrompt?: string })?.systemPrompt).toBe("Be terse");
    await session.close();
  });

  it("does NOT forward systemPrompt via _meta for non-claude adapter", async () => {
    let captured: NewSessionRequest | undefined;
    const session = await connectMockAgent(
      {
        newSession: (request) => {
          captured = request;
          return { sessionId: "s1" };
        },
      },
      { adapterId: "codex" },
    );

    await session.agent.createSession({ cwd: "/tmp", systemPrompt: "Be terse" });
    expect(captured?._meta).toBeUndefined();
    await session.close();
  });

  it("prepends systemPrompt to first text block for non-claude provider", async () => {
    let captured: PromptRequest | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: (request) => {
          captured = request;
          return { stopReason: "end_turn" };
        },
      },
      { adapterId: "codex" },
    );

    const sessionId = (await session.agent.createSession({
      cwd: "/tmp",
      systemPrompt: "You are helpful.",
    })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "Solve x" }).completion;

    const block = captured?.prompt[0];
    expect(block?.type).toBe("text");
    if (block?.type === "text") {
      expect(block.text).toBe("You are helpful.\n\nSolve x");
    }
    await session.close();
  });

  it("does NOT prepend systemPrompt for claude adapter id", async () => {
    let captured: PromptRequest | undefined;
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: (request) => {
          captured = request;
          return { stopReason: "end_turn" };
        },
      },
      { adapterId: "claude" },
    );

    const sessionId = (await session.agent.createSession({
      cwd: "/tmp",
      systemPrompt: "You are helpful.",
    })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "Solve x" }).completion;

    const block = captured?.prompt[0];
    if (block?.type === "text") {
      expect(block.text).toBe("Solve x");
    }
    await session.close();
  });

  it("modelPreference is applied via setSessionConfigOption before prompt", async () => {
    const ordered: string[] = [];
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      setSessionConfigOption: (request) => {
        ordered.push(`setConfig:${request.configId}=${"value" in request ? request.value : "?"}`);
        return { configOptions: [] };
      },
      prompt: () => {
        ordered.push("prompt");
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, {
      prompt: "go",
      modelPreference: { configId: "model", value: "fast" },
    }).completion;

    expect(ordered).toEqual(["setConfig:model=fast", "prompt"]);
    await session.close();
  });

  it("modelPreference failures do not abort the prompt", async () => {
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      setSessionConfigOption: () => {
        throw new Error("invalid value");
      },
      prompt: () => ({ stopReason: "end_turn" }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const result = await session.agent.prompt(sessionId, {
      prompt: "go",
      modelPreference: { configId: "model", value: "broken" },
    }).completion;
    expect(result.stopReason).toBe("end_turn");
    await session.close();
  });
});
