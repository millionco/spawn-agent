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
import type { CreateSessionInput, SessionId } from "../types";
import {
  type AcquiredSession,
  LocalAgentLanguageModel,
} from "./local-agent-language-model";

export type LocalAgentProviderSettings = LocalAgentConnectOptions;

export interface LocalAgentProvider extends ProviderV3 {
  (modelId: SupportedAgentId, settings?: LocalAgentProviderSettings): LanguageModelV3;
  languageModel(
    modelId: SupportedAgentId,
    settings?: LocalAgentProviderSettings,
  ): LanguageModelV3;
  fromAdapter(adapter: AgentAdapter, settings?: LocalAgentProviderSettings): LanguageModelV3;
}

export interface LocalAgentSessionOptions extends LocalAgentConnectOptions {
  readonly session?: CreateSessionInput;
}

export interface LocalAgentSession extends AsyncDisposable {
  readonly agent: LocalAgent;
  readonly sessionId: SessionId;
  readonly model: LanguageModelV3;
  close(): Promise<void>;
}

const mergeConnectOptions = (
  base: LocalAgentConnectOptions,
  override: LocalAgentConnectOptions | undefined,
  systemPrompt: string | undefined,
): LocalAgentConnectOptions => {
  const merged: LocalAgentConnectOptions = { ...base, ...(override ?? {}) };
  const baseSystem = merged.systemPrompt;
  const mergedSystem =
    systemPrompt === undefined
      ? baseSystem
      : baseSystem
        ? `${baseSystem}\n\n${systemPrompt}`
        : systemPrompt;
  return {
    ...merged,
    ...(mergedSystem !== undefined ? { systemPrompt: mergedSystem } : {}),
    permission: merged.permission ?? "auto-allow",
  };
};

const buildOneShotAcquire =
  (
    target: SupportedAgentId | AgentAdapter,
    defaults: LocalAgentConnectOptions,
    settings: LocalAgentConnectOptions | undefined,
  ) =>
  async ({ systemPrompt }: { systemPrompt: string | undefined }): Promise<AcquiredSession> => {
    const agent = await LocalAgent.connect(
      target,
      mergeConnectOptions(defaults, settings, systemPrompt),
    );
    const sessionId = await agent.createSession();
    return {
      agent,
      sessionId,
      isSessionBound: false,
      release: () => agent.close(),
    };
  };

export const createLocalAgentProvider = (
  defaults: LocalAgentProviderSettings = {},
): LocalAgentProvider => {
  const buildLanguageModel = (
    modelId: SupportedAgentId,
    settings?: LocalAgentProviderSettings,
  ): LanguageModelV3 =>
    new LocalAgentLanguageModel({
      modelId,
      acquire: buildOneShotAcquire(modelId, defaults, settings),
    });

  const buildFromAdapter = (
    adapter: AgentAdapter,
    settings?: LocalAgentProviderSettings,
  ): LanguageModelV3 =>
    new LocalAgentLanguageModel({
      modelId: adapter.id,
      acquire: buildOneShotAcquire(adapter, defaults, settings),
    });

  const provider = ((modelId: SupportedAgentId, settings?: LocalAgentProviderSettings) =>
    buildLanguageModel(modelId, settings)) as LocalAgentProvider;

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

/**
 * Open a long-lived `LocalAgent` and bind a `LanguageModelV3` to a single
 * pre-created session. Successive `streamText` / `generateText` calls reuse
 * the same subprocess and session.
 *
 * @example
 * ```ts
 * import { streamText } from "ai";
 * import { createLocalAgentSession } from "use-local-agent";
 *
 * await using session = await createLocalAgentSession("codex");
 * await streamText({ model: session.model, prompt: "list TODOs" });
 * await streamText({ model: session.model, prompt: "now fix the highest one" });
 * ```
 */
export const createLocalAgentSession = async (
  modelOrAdapter: SupportedAgentId | AgentAdapter,
  options: LocalAgentSessionOptions = {},
): Promise<LocalAgentSession> => {
  const { session: sessionInput, ...connectOptions } = options;
  const agent = await LocalAgent.connect(modelOrAdapter, {
    permission: "auto-allow",
    ...connectOptions,
  });
  let sessionId: SessionId;
  try {
    sessionId = await agent.createSession(sessionInput);
  } catch (cause) {
    await agent.close();
    throw cause;
  }

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await agent.close();
  };

  const modelId = typeof modelOrAdapter === "string" ? modelOrAdapter : modelOrAdapter.id;
  const model = new LocalAgentLanguageModel({
    modelId,
    acquire: async (): Promise<AcquiredSession> => ({
      agent,
      sessionId,
      isSessionBound: true,
      release: async () => {},
    }),
  });

  return {
    agent,
    sessionId,
    model,
    close,
    [Symbol.asyncDispose]: () => close(),
  };
};
