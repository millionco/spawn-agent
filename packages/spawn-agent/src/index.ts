export {
  SpawnAgent,
  type SpawnAgentClientInfo,
  type SpawnAgentConnectOptions,
  type FileSystemHandlers,
  type TerminalHandlers,
} from "./spawn-agent";

export { connect, type ConnectOptions, type ConnectResult } from "./connect";

export {
  createSpawnAgent,
  createSpawnAgentSession,
  spawnAgent,
  SpawnAgentLanguageModel,
  type SpawnAgentLanguageModelConfig,
  type SpawnAgentProvider,
  type SpawnAgentProviderSettings,
  type SpawnAgentSession,
  type SpawnAgentSessionOptions,
} from "./ai-sdk";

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
  ProtocolVersionMismatchError,
  SpawnAgentError,
  isAuthRequiredJsonRpcError,
  isMethodNotFoundJsonRpcError,
  type SpawnAgentErrorTag,
} from "./errors";

export * as adapters from "./adapters";
