import { describe, expect, it } from "vite-plus/test";
import { InvalidPromptContentError } from "../src/errors";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { SessionId } from "../src/types";

describe("prompt content capability gating", () => {
  it("rejects image content when promptCapabilities.image is missing", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { embeddedContext: true } },
      }),
    });
    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, {
      prompt: [
        { type: "text", text: "look at this" },
        { type: "image", mimeType: "image/png", data: "AAAA" },
      ],
    });
    await expect(stream.completion).rejects.toBeInstanceOf(InvalidPromptContentError);
    await session.close();
  });

  it("rejects audio content when promptCapabilities.audio is missing", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: {} },
      }),
    });
    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, {
      prompt: [{ type: "audio", mimeType: "audio/wav", data: "AAAA" }],
    });
    await expect(stream.completion).rejects.toBeInstanceOf(InvalidPromptContentError);
    await session.close();
  });

  it("rejects resource content when promptCapabilities.embeddedContext is missing", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { image: true } },
      }),
    });
    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, {
      prompt: [
        {
          type: "resource",
          resource: { uri: "file:///main.py", mimeType: "text/x-python", text: "print(1)" },
        },
      ],
    });
    await expect(stream.completion).rejects.toBeInstanceOf(InvalidPromptContentError);
    await session.close();
  });

  it("accepts all content types when fully advertised", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: {
          promptCapabilities: { image: true, audio: true, embeddedContext: true },
        },
      }),
      prompt: () => ({ stopReason: "end_turn" }),
    });
    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const result = await session.agent.prompt(sessionId, {
      prompt: [
        { type: "text", text: "hi" },
        { type: "image", mimeType: "image/png", data: "AAAA" },
      ],
    }).completion;
    expect(result.stopReason).toBe("end_turn");
    await session.close();
  });
});
