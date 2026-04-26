import type { NewSessionRequest, PromptRequest } from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { SessionId } from "../src/types";

describe("_meta trace context propagation", () => {
  it("injects traceparent / tracestate / baggage from traceContext into prompt _meta", async () => {
    let capturedNew: NewSessionRequest | undefined;
    let capturedPrompt: PromptRequest | undefined;
    const session = await connectMockAgent(
      {
        newSession: (request) => {
          capturedNew = request;
          return { sessionId: "s1" };
        },
        prompt: (request) => {
          capturedPrompt = request;
          return { stopReason: "end_turn" };
        },
      },
      {
        traceContext: () => ({
          traceparent: "00-aaaa-bbbb-01",
          tracestate: "vendor=key",
          baggage: "k=v",
          // Should be filtered (non-reserved key):
          custom: "ignored",
        }),
      },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    await session.agent.prompt(sessionId, { prompt: "hi" }).completion;

    const newMeta = capturedNew?._meta as Record<string, unknown> | undefined;
    expect(newMeta?.traceparent).toBe("00-aaaa-bbbb-01");
    expect(newMeta?.tracestate).toBe("vendor=key");
    expect(newMeta?.baggage).toBe("k=v");
    expect(newMeta?.custom).toBeUndefined();

    const promptMeta = capturedPrompt?._meta as Record<string, unknown> | undefined;
    expect(promptMeta?.traceparent).toBe("00-aaaa-bbbb-01");
    expect(promptMeta?.tracestate).toBe("vendor=key");
    expect(promptMeta?.baggage).toBe("k=v");
    await session.close();
  });
});
