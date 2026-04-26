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

export interface LocalAgentSessionOptions extends LocalAgentProviderSettings {
  /**
   * Per-session input forwarded to `agent.createSession()`. Use this for
   * `additionalDirectories`, custom `mcpServers` per session, etc.
   */
  readonly session?: CreateSessionInput;
}

export interface LocalAgentSession extends AsyncDisposable {
  /**
   * The underlying `LocalAgent`. Useful for slash commands, permissions,
   * `loadSession`, terminal handlers, and other ACP-specific surfaces.
   */
  readonly agent: LocalAgent;
  /**
   * The pre-created session id this model is bound to.
   */
  readonly sessionId: SessionId;
  /**
   * AI SDK `LanguageModelV3` bound to this session. Pass to `streamText` /
   * `generateText` as many times as you need; each call sends one
   * `session/prompt` turn over the same subprocess + session.
   */
  readonly model: LanguageModelV3;
  /**
   * Dispose the underlying `LocalAgent`. Idempotent.
   */
  close(): Promise<void>;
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
      acquire: async ({ systemPrompt }): Promise<AcquiredSession> => {
        const agent = await LocalAgent.connect(
          modelId as SupportedAgentId,
          mergeConnectOptions(defaults, settings, systemPrompt),
        );
        const sessionId = await agent.createSession();
        return {
          agent,
          sessionId,
          historyAlreadyApplied: false,
          release: () => agent.close(),
        };
      },
    });

  const buildFromAdapter = (
    adapter: AgentAdapter,
    settings?: LocalAgentProviderSettings,
  ): LanguageModelV3 =>
    new LocalAgentLanguageModel({
      modelId: adapter.id,
      acquire: async ({ systemPrompt }): Promise<AcquiredSession> => {
        const agent = await LocalAgent.connect(
          adapter,
          mergeConnectOptions(defaults, settings, systemPrompt),
        );
        const sessionId = await agent.createSession();
        return {
          agent,
          sessionId,
          historyAlreadyApplied: false,
          release: () => agent.close(),
        };
      },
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

/**
 * Open a long-lived `LocalAgent` and bind a `LanguageModelV3` to a single
 * pre-created session. Successive `streamText` / `generateText` calls reuse
 * the same subprocess and session, so the agent's conversation memory is
 * preserved across turns.
 *
 * @example
 * ```ts
 * import { streamText } from "ai";
 * import { createLocalAgentSession } from "use-local-agent";
 *
 * await using session = await createLocalAgentSession("codex", {
 *   permission: "auto-allow",
 * });
 *
 * await streamText({ model: session.model, prompt: "list TODOs" });
 * await streamText({ model: session.model, prompt: "now fix the highest one" });
 * ```
 *
 * Slash commands are sent via `providerOptions`:
 *
 * ```ts
 * await streamText({
 *   model: session.model,
 *   prompt: "agent client protocol",
 *   providerOptions: { useLocalAgent: { command: "web" } },
 * });
 * ```
 */
export const createLocalAgentSession = async (
  modelOrAdapter: SupportedAgentId | string | AgentAdapter,
  options: LocalAgentSessionOptions = {},
): Promise<LocalAgentSession> => {
  const { session: sessionInput, ...connectOptions } = options;
  const target = (
    typeof modelOrAdapter === "string" ? modelOrAdapter : modelOrAdapter
  ) as SupportedAgentId | AgentAdapter;
  const agent = await LocalAgent.connect(target, {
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

  const modelId =
    typeof modelOrAdapter === "string" ? modelOrAdapter : modelOrAdapter.id;
  const model = new LocalAgentLanguageModel({
    modelId,
    acquire: async (): Promise<AcquiredSession> => ({
      agent,
      sessionId,
      historyAlreadyApplied: true,
      release: async () => {},
    }),
  });

  const session: LocalAgentSession = {
    agent,
    sessionId,
    model,
    close,
    [Symbol.asyncDispose]: () => close(),
  };
  return session;
};
