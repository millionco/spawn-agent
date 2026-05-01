import { NoSuchModelError } from "@ai-sdk/provider";
import type { EmbeddingModelV3, ImageModelV3, LanguageModelV3, ProviderV3 } from "@ai-sdk/provider";
import type { AgentAdapter } from "../adapter";
import type { SupportedAgentId } from "../constants";
import { SpawnAgent, type SpawnAgentConnectOptions } from "../spawn-agent";
import type { CreateSessionInput, LoadSessionInput, SessionId } from "../types";
import { type AcquiredSession, SpawnAgentLanguageModel } from "./spawn-agent-language-model";

export type SpawnAgentProviderSettings = SpawnAgentConnectOptions;

export interface SpawnAgentProvider extends ProviderV3 {
  (modelId: SupportedAgentId, settings?: SpawnAgentProviderSettings): LanguageModelV3;
  languageModel(modelId: SupportedAgentId, settings?: SpawnAgentProviderSettings): LanguageModelV3;
  fromAdapter(adapter: AgentAdapter, settings?: SpawnAgentProviderSettings): LanguageModelV3;
}

export interface SpawnAgentSessionOptions extends SpawnAgentConnectOptions {
  readonly session?: CreateSessionInput | LoadSessionInput;
}

export interface SpawnAgentSession extends AsyncDisposable {
  readonly agent: SpawnAgent;
  readonly sessionId: SessionId;
  readonly model: LanguageModelV3;
  close(): Promise<void>;
}

const mergeConnectOptions = (
  base: SpawnAgentConnectOptions,
  override: SpawnAgentConnectOptions | undefined,
  systemPrompt: string | undefined,
): SpawnAgentConnectOptions => {
  const merged: SpawnAgentConnectOptions = { ...base, ...(override ?? {}) };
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
    defaults: SpawnAgentConnectOptions,
    settings: SpawnAgentConnectOptions | undefined,
  ) =>
  async ({ systemPrompt }: { systemPrompt: string | undefined }): Promise<AcquiredSession> => {
    const agent = await SpawnAgent.connect(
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

export const createSpawnAgent = (defaults: SpawnAgentProviderSettings = {}): SpawnAgentProvider => {
  const buildLanguageModel = (
    modelId: SupportedAgentId,
    settings?: SpawnAgentProviderSettings,
  ): LanguageModelV3 =>
    new SpawnAgentLanguageModel({
      modelId,
      acquire: buildOneShotAcquire(modelId, defaults, settings),
    });

  const buildFromAdapter = (
    adapter: AgentAdapter,
    settings?: SpawnAgentProviderSettings,
  ): LanguageModelV3 =>
    new SpawnAgentLanguageModel({
      modelId: adapter.id,
      acquire: buildOneShotAcquire(adapter, defaults, settings),
    });

  const provider = ((modelId: SupportedAgentId, settings?: SpawnAgentProviderSettings) =>
    buildLanguageModel(modelId, settings)) as SpawnAgentProvider;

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
 * Default `spawn-agent` provider for the [Vercel AI SDK](https://ai-sdk.dev).
 *
 * @example
 * ```ts
 * import { streamText } from "ai";
 * import { spawnAgent } from "spawn-agent";
 *
 * const { textStream } = streamText({
 *   model: spawnAgent("claude"),
 *   prompt: "Refactor src/auth.ts",
 * });
 * ```
 */
export const spawnAgent: SpawnAgentProvider = createSpawnAgent();

/**
 * Open a long-lived `SpawnAgent` and bind a `LanguageModelV3` to a single
 * pre-created session. Successive `streamText` / `generateText` calls reuse
 * the same subprocess and session.
 *
 * @example
 * ```ts
 * import { streamText } from "ai";
 * import { createSpawnAgentSession } from "spawn-agent";
 *
 * await using session = await createSpawnAgentSession("codex");
 * await streamText({ model: session.model, prompt: "list TODOs" });
 * await streamText({ model: session.model, prompt: "now fix the highest one" });
 * ```
 */
export const createSpawnAgentSession = async (
  modelOrAdapter: SupportedAgentId | AgentAdapter,
  options: SpawnAgentSessionOptions = {},
): Promise<SpawnAgentSession> => {
  const { session: sessionInput, ...connectOptions } = options;
  const agent = await SpawnAgent.connect(modelOrAdapter, {
    permission: "auto-allow",
    ...connectOptions,
  });
  let sessionId: SessionId;
  try {
    if (sessionInput && "sessionId" in sessionInput) {
      sessionId = await agent.resumeSession(sessionInput);
    } else {
      sessionId = await agent.createSession(sessionInput);
    }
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
  const model = new SpawnAgentLanguageModel({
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
