import type * as schema from "@agentclientprotocol/sdk";

export type SessionId = string & { readonly __brand: "SessionId" };

export type StopReason = schema.StopReason;
export type ToolKind = schema.ToolKind;
export type ToolCallStatus = schema.ToolCallStatus;
export type PlanEntry = schema.PlanEntry;
export type ContentBlock = schema.ContentBlock;
export type ToolCallLocation = schema.ToolCallLocation;
export type ToolCallContent = schema.ToolCallContent;
export type SessionUpdate = schema.SessionUpdate;
export type SessionNotification = schema.SessionNotification;
export type RequestPermissionRequest = schema.RequestPermissionRequest;
export type RequestPermissionResponse = schema.RequestPermissionResponse;
export type PermissionOption = schema.PermissionOption;
export type McpServer = schema.McpServer;
export type ConfigOption = schema.SessionConfigOption;
export type AgentCapabilities = schema.AgentCapabilities;
export type ClientCapabilities = schema.ClientCapabilities;
export type PromptCapabilities = schema.PromptCapabilities;
export type McpCapabilities = schema.McpCapabilities;
export type SessionCapabilities = schema.SessionCapabilities;
export type Implementation = schema.Implementation;
export type AuthMethod = schema.AuthMethod;
export type AvailableCommand = schema.AvailableCommand;
export type SessionMode = schema.SessionMode;
export type SessionModeState = schema.SessionModeState;

export interface UsageReport {
  readonly size: number;
  readonly used: number;
  readonly cost?: schema.Cost | null;
}

export interface PendingPermission {
  readonly toolCallId: string;
  readonly tool?: string;
  readonly options: readonly PermissionOption[];
  readonly raw: RequestPermissionRequest;
  respond(optionId: string): void;
  cancel(): void;
}

export type AgentEvent =
  | { type: "text-delta"; text: string; messageId?: string }
  | { type: "thinking-delta"; text: string; messageId?: string }
  | {
      type: "tool-call";
      toolCallId: string;
      tool: string;
      kind?: ToolKind;
      status?: ToolCallStatus;
      input?: unknown;
      locations?: readonly ToolCallLocation[];
    }
  | {
      type: "tool-call-update";
      toolCallId: string;
      title?: string;
      status?: ToolCallStatus;
      input?: unknown;
      output?: unknown;
      locations?: readonly ToolCallLocation[];
    }
  | { type: "tool-call-cancelled"; toolCallId: string; tool?: string }
  | { type: "plan"; entries: readonly PlanEntry[] }
  | { type: "permission-request"; request: PendingPermission }
  | { type: "config-options"; options: readonly ConfigOption[] }
  | { type: "available-commands"; commands: readonly AvailableCommand[] }
  | { type: "mode-changed"; modeId: string }
  | {
      type: "session-info";
      title?: string | null;
      updatedAt?: string | null;
    }
  | { type: "usage"; usage: UsageReport }
  | { type: "finish"; stopReason: StopReason; usage?: UsageReport }
  | { type: "raw"; update: SessionUpdate };

export interface TurnResult {
  readonly text: string;
  readonly thinking: string;
  readonly stopReason: StopReason;
  readonly usage?: UsageReport;
  readonly sessionId: SessionId;
}

export interface AgentStream extends AsyncIterable<AgentEvent>, PromiseLike<TurnResult> {
  readonly sessionId: SessionId;
  readonly completion: Promise<TurnResult>;
  cancel(): Promise<void>;
}

export interface ModelPreference {
  readonly configId: string;
  readonly value: string;
}

export interface SlashCommandInput {
  readonly name: string;
  readonly input?: string;
}

export interface PromptInput {
  readonly prompt?: string | readonly ContentBlock[];
  readonly command?: SlashCommandInput;
  readonly meta?: Record<string, unknown>;
  readonly modelPreference?: ModelPreference;
  readonly systemPrompt?: string;
  readonly signal?: AbortSignal;
}

export interface CreateSessionInput {
  readonly cwd?: string;
  readonly mcpServers?: readonly McpServer[];
  readonly additionalDirectories?: readonly string[];
  readonly meta?: Record<string, unknown>;
  readonly systemPrompt?: string;
  readonly signal?: AbortSignal;
}

export interface LoadSessionInput extends CreateSessionInput {
  readonly sessionId: SessionId;
}
