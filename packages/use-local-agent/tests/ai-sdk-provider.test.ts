import type { LanguageModelV3CallOptions, LanguageModelV3StreamPart } from "@ai-sdk/provider";
import { NoSuchModelError } from "@ai-sdk/provider";
import { describe, expect, it } from "vite-plus/test";
import { LocalAgentLanguageModel } from "../src/ai-sdk/local-agent-language-model";
import { createLocalAgentProvider, localAgent } from "../src/ai-sdk/provider";
import { convertPromptToContentBlocks } from "../src/ai-sdk/convert-prompt";
import { connectMockAgent, type MockAgentHandlers } from "../src/testing/mock-agent";

const collectStream = async (
  stream: ReadableStream<LanguageModelV3StreamPart>,
): Promise<LanguageModelV3StreamPart[]> => {
  const parts: LanguageModelV3StreamPart[] = [];
  const reader = stream.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return parts;
};

const buildModelWithMock = async (
  handlers: MockAgentHandlers,
  modelOptions: { isSessionBound?: boolean; releaseSpy?: () => void } = {},
) => {
  const session = await connectMockAgent(handlers);
  const sessionId = await session.agent.createSession();
  const model = new LocalAgentLanguageModel({
    modelId: "mock",
    acquire: async () => ({
      agent: session.agent,
      sessionId,
      isSessionBound: modelOptions.isSessionBound ?? false,
      release: async () => modelOptions.releaseSpy?.(),
    }),
  });
  return { model, session };
};

const stringPrompt = (text: string): LanguageModelV3CallOptions => ({
  prompt: [{ role: "user", content: [{ type: "text", text }] }],
});

describe("convertPromptToContentBlocks", () => {
  it("flattens system messages into a single systemPrompt and emits user text blocks", () => {
    const result = convertPromptToContentBlocks([
      { role: "system", content: "Be terse." },
      { role: "system", content: "Reply only with code." },
      { role: "user", content: [{ type: "text", text: "hello" }] },
    ]);
    expect(result.systemPrompt).toBe("Be terse.\n\nReply only with code.");
    expect(result.blocks).toEqual([{ type: "text", text: "hello" }]);
    expect(result.warnings).toHaveLength(0);
  });

  it("warns on unsupported file mediaTypes and tool result messages", () => {
    const result = convertPromptToContentBlocks([
      {
        role: "user",
        content: [
          {
            type: "file",
            data: new Uint8Array([1, 2, 3]),
            mediaType: "application/x-binary-blob",
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "t1",
            toolName: "search",
            output: { type: "text", value: "ok" },
          },
        ],
      },
    ]);
    expect(result.blocks).toHaveLength(0);
    expect(result.warnings.map((warning) => warning.feature)).toEqual([
      "file-part",
      "tool-result-message",
    ]);
  });

  it("maps image and audio file parts to ACP content blocks", () => {
    const imageBytes = new Uint8Array([0xff, 0xd8, 0xff]);
    const result = convertPromptToContentBlocks([
      {
        role: "user",
        content: [
          { type: "file", data: imageBytes, mediaType: "image/jpeg" },
          { type: "file", data: "base64audio==", mediaType: "audio/mp3" },
        ],
      },
    ]);
    expect(result.blocks).toEqual([
      { type: "image", data: Buffer.from(imageBytes).toString("base64"), mimeType: "image/jpeg" },
      { type: "audio", data: "base64audio==", mimeType: "audio/mp3" },
    ]);
    expect(result.warnings).toHaveLength(0);
  });
});

describe("createLocalAgentProvider", () => {
  it("exposes ProviderV3 shape with specificationVersion 'v3'", () => {
    expect(localAgent.specificationVersion).toBe("v3");
    const model = localAgent("claude");
    expect(model.specificationVersion).toBe("v3");
    expect(model.modelId).toBe("claude");
    expect(model.provider).toBe("use-local-agent");
  });

  it("throws NoSuchModelError for unsupported model types", () => {
    expect(() => localAgent.embeddingModel("any")).toThrow(NoSuchModelError);
    expect(() => localAgent.imageModel("any")).toThrow(NoSuchModelError);
  });

  it("languageModel and call form return equivalent models", () => {
    const fromCall = localAgent("codex");
    const fromMethod = localAgent.languageModel("codex");
    expect(fromCall.modelId).toBe(fromMethod.modelId);
  });

  it("fromAdapter wires a custom adapter through to the model id", () => {
    const provider = createLocalAgentProvider();
    const adapter = {
      id: "custom",
      displayName: "Custom",
      resolve: async () => ({ bin: "/bin/true", args: [], env: {} }),
    } as const;
    const model = provider.fromAdapter(adapter);
    expect(model.modelId).toBe("custom");
  });
});

describe("LocalAgentLanguageModel.doGenerate", () => {
  it("returns reasoning, text, and tool-call content from a single turn", async () => {
    const { model, session } = await buildModelWithMock({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_thought_chunk",
            content: { type: "text", text: "let me think..." },
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Hello " },
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "world" },
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId: "t1",
            title: "list",
            kind: "execute",
            status: "pending",
            rawInput: { dir: "/tmp" },
          },
        });
        return { stopReason: "end_turn" };
      },
    });

    try {
      const result = await model.doGenerate(stringPrompt("Hi"));
      expect(result.content).toEqual([
        { type: "reasoning", text: "let me think..." },
        { type: "text", text: "Hello world" },
        {
          type: "tool-call",
          toolCallId: "t1",
          toolName: "list",
          input: JSON.stringify({ dir: "/tmp" }),
          providerExecuted: true,
        },
      ]);
      expect(result.finishReason).toEqual({ unified: "stop", raw: "end_turn" });
      expect(result.warnings).toHaveLength(0);
    } finally {
      await session.close();
    }
  });

  it("surfaces a warning when AI SDK call options are unsupported by ACP", async () => {
    const { model, session } = await buildModelWithMock({
      newSession: () => ({ sessionId: "s1" }),
      prompt: () => ({ stopReason: "end_turn" }),
    });
    try {
      const result = await model.doGenerate({
        prompt: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
        temperature: 0.7,
        maxOutputTokens: 100,
        tools: [
          {
            type: "function",
            name: "noop",
            description: "noop",
            inputSchema: { type: "object" },
          },
        ],
      });
      const features = result.warnings.map((warning) =>
        warning.type === "unsupported" ? warning.feature : undefined,
      );
      expect(features).toContain("temperature");
      expect(features).toContain("maxOutputTokens");
      expect(features).toContain("tools");
    } finally {
      await session.close();
    }
  });
});

describe("LocalAgentLanguageModel.doStream", () => {
  it("emits text-start/-delta/-end and a finish stream part", async () => {
    const { model, session } = await buildModelWithMock({
      newSession: () => ({ sessionId: "s1" }),
      prompt: async (request, conn) => {
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "Hello " },
          },
        });
        await conn.sessionUpdate({
          sessionId: request.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "world" },
          },
        });
        return { stopReason: "end_turn" };
      },
    });

    try {
      const { stream } = await model.doStream(stringPrompt("Hi"));
      const parts = await collectStream(stream);
      const types = parts.map((part) => part.type);
      expect(types[0]).toBe("stream-start");
      expect(types).toContain("text-start");
      expect(types).toContain("text-delta");
      expect(types).toContain("text-end");
      expect(types[types.length - 1]).toBe("finish");
      const deltas = parts.filter((part) => part.type === "text-delta");
      expect(deltas.map((part) => (part as { delta: string }).delta).join("")).toBe(
        "Hello world",
      );
      const finish = parts.find((part) => part.type === "finish");
      expect(finish).toBeDefined();
      if (finish && finish.type === "finish") {
        expect(finish.finishReason.unified).toBe("stop");
      }
    } finally {
      await session.close();
    }
  });
});

describe("session-bound model (isSessionBound)", () => {
  it("only forwards the trailing user message and skips prior history", async () => {
    const promptCalls: string[][] = [];
    const { model, session } = await buildModelWithMock(
      {
        newSession: () => ({ sessionId: "s-bound" }),
        prompt: async (request) => {
          promptCalls.push(
            request.prompt.flatMap((part) =>
              part.type === "text" ? [part.text] : [],
            ),
          );
          return { stopReason: "end_turn" };
        },
      },
      { isSessionBound: true },
    );

    try {
      const result = await model.doGenerate({
        prompt: [
          { role: "system", content: "Be terse." },
          { role: "user", content: [{ type: "text", text: "first" }] },
          {
            role: "assistant",
            content: [{ type: "text", text: "first reply" }],
          },
          { role: "user", content: [{ type: "text", text: "follow up" }] },
        ],
      });
      expect(promptCalls).toHaveLength(1);
      expect(promptCalls[0]).toEqual(["follow up"]);
      const compatibility = result.warnings.find(
        (warning) => warning.type === "compatibility",
      );
      expect(compatibility?.feature).toBe("session-history-replay");
    } finally {
      await session.close();
    }
  });

  it("forwards a slash command via providerOptions.useLocalAgent.command", async () => {
    const seenPrompts: string[][] = [];
    const { model, session } = await buildModelWithMock(
      {
        newSession: () => ({ sessionId: "s-cmd" }),
        prompt: async (request) => {
          seenPrompts.push(
            request.prompt.flatMap((part) =>
              part.type === "text" ? [part.text] : [],
            ),
          );
          return { stopReason: "end_turn" };
        },
      },
      { isSessionBound: true },
    );

    try {
      await model.doGenerate({
        prompt: [
          {
            role: "user",
            content: [{ type: "text", text: "agent client protocol" }],
          },
        ],
        providerOptions: {
          useLocalAgent: { command: { name: "web", input: "agent client protocol" } },
        },
      });
      expect(seenPrompts).toHaveLength(1);
      expect(seenPrompts[0][0]).toMatch(/^\/web agent client protocol/);
    } finally {
      await session.close();
    }
  });

  it("supports the bare-string command form", async () => {
    const seen: string[] = [];
    const { model, session } = await buildModelWithMock(
      {
        newSession: () => ({ sessionId: "s-cmd2" }),
        prompt: async (request) => {
          for (const part of request.prompt)
            if (part.type === "text") seen.push(part.text);
          return { stopReason: "end_turn" };
        },
      },
      { isSessionBound: true },
    );
    try {
      await model.doGenerate({
        prompt: [{ role: "user", content: [{ type: "text", text: "go" }] }],
        providerOptions: { useLocalAgent: { command: "compact" } },
      });
      expect(seen.some((line) => line.startsWith("/compact"))).toBe(true);
    } finally {
      await session.close();
    }
  });

  it("emits a system-message-on-bound-session warning when system messages appear on a bound model", async () => {
    const { model, session } = await buildModelWithMock(
      {
        newSession: () => ({ sessionId: "s-sysbound" }),
        prompt: () => ({ stopReason: "end_turn" }),
      },
      { isSessionBound: true },
    );
    try {
      const result = await model.doGenerate({
        prompt: [
          {
            role: "user",
            content: [{ type: "text", text: "first" }],
          },
          {
            role: "assistant",
            content: [{ type: "text", text: "ok" }],
          },
          { role: "system", content: "Now be more verbose." },
          { role: "user", content: [{ type: "text", text: "follow up" }] },
        ],
      });
      const features = result.warnings
        .filter((warning) => warning.type === "unsupported")
        .map((warning) => warning.feature);
      expect(features).toContain("system-message-on-bound-session");
    } finally {
      await session.close();
    }
  });

  it("emits no-trailing-user-message warning when bound prompt has no trailing user message", async () => {
    const promptCalls: number[] = [];
    const { model, session } = await buildModelWithMock(
      {
        newSession: () => ({ sessionId: "s-nouser" }),
        prompt: (request) => {
          promptCalls.push(request.prompt.length);
          return { stopReason: "end_turn" };
        },
      },
      { isSessionBound: true },
    );
    try {
      const result = await model.doGenerate({
        prompt: [
          { role: "user", content: [{ type: "text", text: "first" }] },
          { role: "assistant", content: [{ type: "text", text: "ok" }] },
        ],
      });
      const features = result.warnings
        .filter((warning) => warning.type === "unsupported")
        .map((warning) => warning.feature);
      expect(features).toContain("no-trailing-user-message");
      expect(promptCalls).toEqual([0]);
    } finally {
      await session.close();
    }
  });
});

describe("LocalAgentLanguageModel.doStream cancellation", () => {
  it("calls release exactly once when the prompt is aborted mid-stream", async () => {
    let releaseCount = 0;
    const { model, session } = await buildModelWithMock(
      {
        newSession: () => ({ sessionId: "s-abort" }),
        prompt: async (request, conn) => {
          await conn.sessionUpdate({
            sessionId: request.sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: "first chunk" },
            },
          });
          await new Promise((resolveSleep) => setTimeout(resolveSleep, 200));
          return { stopReason: "end_turn" };
        },
        cancel: () => {},
      },
      { releaseSpy: () => releaseCount += 1 },
    );

    try {
      const controller = new AbortController();
      const { stream } = await model.doStream({
        prompt: [{ role: "user", content: [{ type: "text", text: "go" }] }],
        abortSignal: controller.signal,
      });
      const reader = stream.getReader();
      const parts: LanguageModelV3StreamPart[] = [];
      let abortFired = false;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        if (!abortFired && value.type === "text-delta") {
          abortFired = true;
          controller.abort();
        }
      }
      reader.releaseLock();
      expect(releaseCount).toBe(1);
      const finishOrError = parts[parts.length - 1];
      expect(["finish", "error"]).toContain(finishOrError.type);
    } finally {
      await session.close();
    }
  });
});
