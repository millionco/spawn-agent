import { NoSuchModelError } from "@ai-sdk/provider";
import type {
  EmbeddingModelV3,
  ImageModelV3,
  LanguageModelV3,
  ProviderV3,
} from "@ai-sdk/provider";
import type { AgentAdapter } from "../adapter";
import type { SupportedAgentId } from "../constants";
import { LocalAgent, type LocalAgentConnectOptions } from "../local-agent";
import { LocalAgentLanguageModel } from "./local-agent-language-model";

export type LocalAgentProviderSettings = LocalAgentConnectOptions;

export interface LocalAgentProvider extends ProviderV3 {
  (modelId: SupportedAgentId | string, settings?: LocalAgentProviderSettings): LanguageModelV3;
  languageModel(
    modelId: SupportedAgentId | string,
    settings?: LocalAgentProviderSettings,
  ): LanguageModelV3;
  /**
   * Create a model from a custom adapter (any ACP-speaking subprocess).
   */
  fromAdapter(adapter: AgentAdapter, settings?: LocalAgentProviderSettings): LanguageModelV3;
}

const mergeSystemPrompt = (
  base: string | undefined,
  added: string | undefined,
): string | undefined => {
  if (added === undefined) return base;
  if (!base) return added;
  return `${base}\n\n${added}`;
};

const mergeConnectOptions = (
  base: LocalAgentConnectOptions,
  override: LocalAgentConnectOptions | undefined,
  systemPrompt: string | undefined,
): LocalAgentConnectOptions => {
  const merged: LocalAgentConnectOptions = { ...base, ...(override ?? {}) };
  const mergedSystem = mergeSystemPrompt(merged.systemPrompt, systemPrompt);
  return {
    ...merged,
    ...(mergedSystem !== undefined ? { systemPrompt: mergedSystem } : {}),
    permission: merged.permission ?? "auto-allow",
  };
};

export const createLocalAgentProvider = (
  defaults: LocalAgentProviderSettings = {},
): LocalAgentProvider => {
  const buildLanguageModel = (
    modelId: SupportedAgentId | string,
    settings?: LocalAgentProviderSettings,
  ): LanguageModelV3 =>
    new LocalAgentLanguageModel({
      modelId,
      connect: ({ systemPrompt }) =>
        LocalAgent.connect(
          modelId as SupportedAgentId,
          mergeConnectOptions(defaults, settings, systemPrompt),
        ),
    });

  const buildFromAdapter = (
    adapter: AgentAdapter,
    settings?: LocalAgentProviderSettings,
  ): LanguageModelV3 =>
    new LocalAgentLanguageModel({
      modelId: adapter.id,
      connect: ({ systemPrompt }) =>
        LocalAgent.connect(adapter, mergeConnectOptions(defaults, settings, systemPrompt)),
    });

  const provider = ((
    modelId: SupportedAgentId | string,
    settings?: LocalAgentProviderSettings,
  ) => buildLanguageModel(modelId, settings)) as LocalAgentProvider;

  Object.defineProperties(provider, {
    specificationVersion: { value: "v3", enumerable: true },
    languageModel: { value: buildLanguageModel, enumerable: true },
    fromAdapter: { value: buildFromAdapter, enumerable: true },
    embeddingModel: {
      value: (modelId: string): EmbeddingModelV3 => {
        throw new NoSuchModelError({ modelId, modelType: "embeddingModel" });
      },
      enumerable: true,
    },
    imageModel: {
      value: (modelId: string): ImageModelV3 => {
        throw new NoSuchModelError({ modelId, modelType: "imageModel" });
      },
      enumerable: true,
    },
  });

  return provider;
};

/**
 * Default `use-local-agent` provider for the [Vercel AI SDK](https://ai-sdk.dev).
 *
 * @example
 * ```ts
 * import { streamText } from "ai";
 * import { localAgent } from "use-local-agent";
 *
 * const { textStream } = streamText({
 *   model: localAgent("claude"),
 *   prompt: "Refactor src/auth.ts",
 * });
 * ```
 */
export const localAgent: LocalAgentProvider = createLocalAgentProvider();
