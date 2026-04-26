import type {
  JSONObject,
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3FinishReason,
  LanguageModelV3GenerateResult,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
  LanguageModelV3Usage,
} from "@ai-sdk/provider";
import { generateId } from "@ai-sdk/provider-utils";
import { LocalAgent } from "../local-agent";
import type { StopReason, UsageReport } from "../types";
import { convertPromptToContentBlocks } from "./convert-prompt";

const PROVIDER_NAME = "use-local-agent";

export interface LocalAgentLanguageModelConfig {
  readonly modelId: string;
  /**
   * Async factory that produces a fresh `LocalAgent` for a single turn. The
   * model owns the agent's lifecycle and will `close()` it after the turn
   * completes (success, error, or abort). The factory receives the resolved
   * system prompt extracted from the AI SDK prompt messages so callers can
   * forward it as a `LocalAgentConnectOptions.systemPrompt`.
   */
  readonly connect: (input: { systemPrompt: string | undefined }) => Promise<LocalAgent>;
  /**
   * Override the provider name reported on the model (default `use-local-agent`).
   */
  readonly provider?: string;
}

export class LocalAgentLanguageModel implements LanguageModelV3 {
  readonly specificationVersion = "v3" as const;
  readonly provider: string;
  readonly modelId: string;
  readonly supportedUrls: Record<string, RegExp[]> = {};

  readonly #connect: LocalAgentLanguageModelConfig["connect"];

  constructor(config: LocalAgentLanguageModelConfig) {
    this.modelId = config.modelId;
    this.provider = config.provider ?? PROVIDER_NAME;
    this.#connect = config.connect;
  }

  async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
    const { systemPrompt, blocks, warnings } = convertPromptToContentBlocks(options.prompt);
    const allWarnings = [...warnings, ...callOptionWarnings(options)];
    const agent = await this.#connect({ systemPrompt });
    try {
      const sessionId = await agent.createSession();
      const stream = agent.prompt(sessionId, {
        prompt: blocks,
        ...(options.abortSignal ? { signal: options.abortSignal } : {}),
      });
      const toolCalls: LanguageModelV3Content[] = [];
      for await (const event of stream) {
        if (event.type === "tool-call") {
          toolCalls.push({
            type: "tool-call",
            toolCallId: event.toolCallId,
            toolName: event.tool,
            input: stringifyInput(event.input),
            providerExecuted: true,
          });
        }
      }
      const result = await stream.completion;
      const content: LanguageModelV3Content[] = [];
      if (result.thinking.length > 0) {
        content.push({ type: "reasoning", text: result.thinking });
      }
      if (result.text.length > 0) {
        content.push({ type: "text", text: result.text });
      }
      content.push(...toolCalls);
      return {
        content,
        finishReason: mapStopReason(result.stopReason),
        usage: mapUsage(result.usage),
        warnings: allWarnings,
        response: { id: result.sessionId },
      };
    } finally {
      await agent.close();
    }
  }

  async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    const { systemPrompt, blocks, warnings } = convertPromptToContentBlocks(options.prompt);
    const allWarnings = [...warnings, ...callOptionWarnings(options)];
    const promptBlocks = blocks;
    const abortSignal = options.abortSignal;
    const connectAgent = this.#connect;
    const includeRaw = options.includeRawChunks;

    const stream = new ReadableStream<LanguageModelV3StreamPart>({
      async start(controller) {
        controller.enqueue({ type: "stream-start", warnings: allWarnings });
        let agent: LocalAgent | undefined;
        let textBlockId: string | undefined;
        let reasoningBlockId: string | undefined;
        try {
          agent = await connectAgent({ systemPrompt });
          const sessionId = await agent.createSession();
          controller.enqueue({ type: "response-metadata", id: sessionId });
          const turn = agent.prompt(sessionId, {
            prompt: promptBlocks,
            ...(abortSignal ? { signal: abortSignal } : {}),
          });
          for await (const event of turn) {
            switch (event.type) {
              case "text-delta": {
                if (!textBlockId) {
                  textBlockId = event.messageId ?? generateId();
                  controller.enqueue({ type: "text-start", id: textBlockId });
                }
                controller.enqueue({
                  type: "text-delta",
                  id: textBlockId,
                  delta: event.text,
                });
                break;
              }
              case "thinking-delta": {
                if (!reasoningBlockId) {
                  reasoningBlockId = event.messageId ?? generateId();
                  controller.enqueue({ type: "reasoning-start", id: reasoningBlockId });
                }
                controller.enqueue({
                  type: "reasoning-delta",
                  id: reasoningBlockId,
                  delta: event.text,
                });
                break;
              }
              case "tool-call": {
                controller.enqueue({
                  type: "tool-call",
                  toolCallId: event.toolCallId,
                  toolName: event.tool,
                  input: stringifyInput(event.input),
                  providerExecuted: true,
                });
                break;
              }
              case "tool-call-update": {
                if (event.status === "completed" && event.output !== undefined) {
                  controller.enqueue({
                    type: "tool-result",
                    toolCallId: event.toolCallId,
                    toolName: event.title ?? "",
                    result: toJsonValue(event.output),
                  });
                } else if (event.status === "failed") {
                  controller.enqueue({
                    type: "tool-result",
                    toolCallId: event.toolCallId,
                    toolName: event.title ?? "",
                    result: toJsonValue(event.output ?? "tool failed"),
                    isError: true,
                  });
                }
                break;
              }
              default: {
                if (includeRaw) {
                  controller.enqueue({ type: "raw", rawValue: event });
                }
              }
            }
          }
          if (textBlockId) controller.enqueue({ type: "text-end", id: textBlockId });
          if (reasoningBlockId)
            controller.enqueue({ type: "reasoning-end", id: reasoningBlockId });
          const result = await turn.completion;
          controller.enqueue({
            type: "finish",
            finishReason: mapStopReason(result.stopReason),
            usage: mapUsage(result.usage),
          });
          controller.close();
        } catch (cause) {
          controller.enqueue({ type: "error", error: cause });
          controller.close();
        } finally {
          if (agent) await agent.close();
        }
      },
    });

    return { stream };
  }

}

const stringifyInput = (input: unknown): string => {
  if (input === undefined || input === null) return "{}";
  if (typeof input === "string") return input;
  try {
    return JSON.stringify(input);
  } catch {
    return "{}";
  }
};

const toJsonValue = (value: unknown): NonNullable<unknown> => {
  if (value === undefined || value === null) return "";
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean" ||
    Array.isArray(value) ||
    (typeof value === "object" && value !== null)
  ) {
    return value as NonNullable<unknown>;
  }
  return String(value);
};

const callOptionWarnings = (
  options: LanguageModelV3CallOptions,
): Array<{ type: "unsupported"; feature: string; details?: string }> => {
  const out: Array<{ type: "unsupported"; feature: string; details?: string }> = [];
  if (options.maxOutputTokens !== undefined)
    out.push({ type: "unsupported", feature: "maxOutputTokens" });
  if (options.temperature !== undefined)
    out.push({ type: "unsupported", feature: "temperature" });
  if (options.topP !== undefined) out.push({ type: "unsupported", feature: "topP" });
  if (options.topK !== undefined) out.push({ type: "unsupported", feature: "topK" });
  if (options.presencePenalty !== undefined)
    out.push({ type: "unsupported", feature: "presencePenalty" });
  if (options.frequencyPenalty !== undefined)
    out.push({ type: "unsupported", feature: "frequencyPenalty" });
  if (options.stopSequences !== undefined && options.stopSequences.length > 0)
    out.push({ type: "unsupported", feature: "stopSequences" });
  if (options.responseFormat?.type === "json")
    out.push({ type: "unsupported", feature: "responseFormat:json" });
  if (options.seed !== undefined) out.push({ type: "unsupported", feature: "seed" });
  if (options.tools && options.tools.length > 0)
    out.push({
      type: "unsupported",
      feature: "tools",
      details: "ACP agents run tools internally via MCP servers, not via AI SDK tool definitions",
    });
  return out;
};

const mapStopReason = (reason: StopReason | undefined): LanguageModelV3FinishReason => {
  let unified: LanguageModelV3FinishReason["unified"];
  switch (reason) {
    case "end_turn":
      unified = "stop";
      break;
    case "max_tokens":
      unified = "length";
      break;
    case "max_turn_requests":
      unified = "length";
      break;
    case "refusal":
      unified = "content-filter";
      break;
    case "cancelled":
      unified = "other";
      break;
    default:
      unified = "other";
  }
  return { unified, raw: reason };
};

const mapUsage = (usage: UsageReport | undefined): LanguageModelV3Usage => ({
  inputTokens: {
    total: usage?.used,
    noCache: undefined,
    cacheRead: undefined,
    cacheWrite: undefined,
  },
  outputTokens: {
    total: undefined,
    text: undefined,
    reasoning: undefined,
  },
  ...(usage ? { raw: jsonifyUsage(usage) } : {}),
});

const jsonifyUsage = (usage: UsageReport): JSONObject => {
  const out: JSONObject = { size: usage.size, used: usage.used };
  if (usage.cost) {
    try {
      out.cost = JSON.parse(JSON.stringify(usage.cost)) as JSONObject;
    } catch {
      // ignore
    }
  }
  return out;
};
