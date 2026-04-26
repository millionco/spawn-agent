export {
  LocalAgent,
  type LocalAgentClientInfo,
  type LocalAgentConnectOptions,
  type FileSystemHandlers,
  type TerminalHandlers,
} from "./local-agent";

export { connect, type ConnectOptions, type ConnectResult } from "./connect";

export {
  createLocalAgentProvider,
  localAgent,
  LocalAgentLanguageModel,
  type LocalAgentLanguageModelConfig,
  type LocalAgentProvider,
  type LocalAgentProviderSettings,
} from "./ai-sdk";

/**
 * Re-exports from the [Vercel AI SDK](https://ai-sdk.dev) so callers don't
 * have to install `ai` separately.
 *
 * If you already depend on `ai` directly, importing from `"ai"` works
 * identically — these are just pass-throughs.
 *
 * @example
 * ```ts
 * import { streamText, localAgent } from "use-local-agent";
 *
 * const { textStream } = streamText({
 *   model: localAgent("claude"),
 *   prompt: "Refactor src/auth.ts",
 * });
 * ```
 */
export { streamText, generateText, generateObject, streamObject } from "ai";

export type { AgentAdapter, AdapterFactoryOptions, ResolvedAdapter } from "./adapter";

export { autoAllow, autoAllowOnce, autoReject, type PermissionPolicy } from "./permission";

export { detectAvailableAgents, toAgentDisplayName } from "./detect";

export { ACP_PROTOCOL_VERSION, SUPPORTED_AGENT_IDS, type SupportedAgentId } from "./constants";

export type { Clock } from "./utils/clock";

export type {
  AgentCapabilities,
  AgentEvent,
  AgentStream,
  AuthMethod,
  AvailableCommand,
  ClientCapabilities,
  ConfigOption,
  ContentBlock,
  CreateSessionInput,
  Implementation,
  LoadSessionInput,
  McpCapabilities,
  McpServer,
  ModelPreference,
  PendingPermission,
  PermissionOption,
  PlanEntry,
  PromptCapabilities,
  PromptInput,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionCapabilities,
  SessionId,
  SessionMode,
  SessionModeState,
  SessionNotification,
  SessionUpdate,
  SlashCommandInput,
  StopReason,
  ToolCallContent,
  ToolCallLocation,
  ToolCallStatus,
  ToolKind,
  TurnResult,
  UsageReport,
} from "./types";

export {
  AdapterNotFoundError,
  AgentCancelledError,
  AgentConnectionClosedError,
  AgentInactivityError,
  AgentInitError,
  AgentInitTimeoutError,
  AgentNotInstalledError,
  AgentSessionCreateError,
  AgentSessionLoadError,
  AgentSpawnError,
  AgentStdinClosedError,
  AgentStreamError,
  AgentUnauthenticatedError,
  AgentUsageLimitError,
  CapabilityNotSupportedError,
  InvalidPromptContentError,
  LocalAgentError,
  ProtocolVersionMismatchError,
  isAuthRequiredJsonRpcError,
  isMethodNotFoundJsonRpcError,
  type LocalAgentErrorTag,
} from "./errors";

export * as adapters from "./adapters";
