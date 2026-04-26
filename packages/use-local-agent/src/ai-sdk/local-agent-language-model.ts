import type {
  JSONObject,
  JSONValue,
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
import { AI_SDK_PROVIDER_NAME, AI_SDK_PROVIDER_OPTIONS_KEY } from "../constants";
import type { LocalAgent } from "../local-agent";
import type { SessionId, SlashCommandInput, StopReason, UsageReport } from "../types";
import { convertPromptToContentBlocks } from "./convert-prompt";

export interface AcquiredSession {
  readonly agent: LocalAgent;
  readonly sessionId: SessionId;
  readonly isSessionBound: boolean;
  release(): Promise<void>;
}

export interface LocalAgentLanguageModelConfig {
  readonly modelId: string;
  readonly acquire: (input: { systemPrompt: string | undefined }) => Promise<AcquiredSession>;
  readonly provider?: string;
}

interface LocalAgentProviderOptions {
  readonly command?: SlashCommandInput | string;
}

export class LocalAgentLanguageModel implements LanguageModelV3 {
  readonly specificationVersion = "v3" as const;
  readonly provider: string;
  readonly modelId: string;
  readonly supportedUrls: Record<string, RegExp[]> = {};

  readonly #acquire: LocalAgentLanguageModelConfig["acquire"];

  constructor(config: LocalAgentLanguageModelConfig) {
    this.modelId = config.modelId;
    this.provider = config.provider ?? AI_SDK_PROVIDER_NAME;
    this.#acquire = config.acquire;
  }

  async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
    const command = parseCommand(providerOptionsFor(options).command);
    const initialConversion = convertPromptToContentBlocks(options.prompt);
    const acquired = await this.#acquire({ systemPrompt: initialConversion.systemPrompt });
    const conversion = acquired.isSessionBound
      ? convertPromptToContentBlocks(options.prompt, {
          lastUserOnly: true,
          warnOnSystemMessage: true,
        })
      : initialConversion;
    const allWarnings = [...conversion.warnings, ...callOptionWarnings(options)];
    try {
      const stream = acquired.agent.prompt(acquired.sessionId, {
        prompt: conversion.blocks,
        ...(command ? { command } : {}),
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
      await acquired.release();
    }
  }

  async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    const command = parseCommand(providerOptionsFor(options).command);
    const initialConversion = convertPromptToContentBlocks(options.prompt);
    const optionWarnings = callOptionWarnings(options);
    const abortSignal = options.abortSignal;
    const acquire = this.#acquire;
    const includeRaw = options.includeRawChunks;

    const stream = new ReadableStream<LanguageModelV3StreamPart>({
      async start(controller) {
        let acquired: AcquiredSession | undefined;
        let textBlockId: string | undefined;
        let reasoningBlockId: string | undefined;
        try {
          acquired = await acquire({ systemPrompt: initialConversion.systemPrompt });
          const conversion = acquired.isSessionBound
            ? convertPromptToContentBlocks(options.prompt, {
                lastUserOnly: true,
                warnOnSystemMessage: true,
              })
            : initialConversion;
          controller.enqueue({
            type: "stream-start",
            warnings: [...conversion.warnings, ...optionWarnings],
          });
          controller.enqueue({ type: "response-metadata", id: acquired.sessionId });
          const turn = acquired.agent.prompt(acquired.sessionId, {
            prompt: conversion.blocks,
            ...(command ? { command } : {}),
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
                    result: toJsonResult(event.output),
                  });
                } else if (event.status === "failed") {
                  controller.enqueue({
                    type: "tool-result",
                    toolCallId: event.toolCallId,
                    toolName: event.title ?? "",
                    result: toJsonResult(event.output ?? "tool failed"),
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
          if (acquired) await acquired.release();
        }
      },
    });

    return { stream };
  }
}

const providerOptionsFor = (options: LanguageModelV3CallOptions): LocalAgentProviderOptions =>
  (options.providerOptions?.[AI_SDK_PROVIDER_OPTIONS_KEY] ?? {}) as LocalAgentProviderOptions;

const parseCommand = (
  raw: SlashCommandInput | string | undefined,
): SlashCommandInput | undefined => {
  if (raw === undefined) return undefined;
  if (typeof raw === "string") return { name: raw };
  return raw;
};

const stringifyInput = (input: unknown): string => {
  if (input === undefined || input === null) return "{}";
  if (typeof input === "string") return input;
  try {
    return JSON.stringify(input);
  } catch {
    return "{}";
  }
};

const toJsonResult = (value: unknown): NonNullable<JSONValue> => {
  try {
    const roundTripped = JSON.parse(JSON.stringify(value)) as JSONValue | null;
    if (roundTripped === null) return String(value);
    return roundTripped;
  } catch {
    return String(value);
  }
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
      out.cost = null;
    }
  }
  return out;
};
