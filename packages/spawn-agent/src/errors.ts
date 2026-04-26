import {
  ACP_AUTH_REQUIRED_ERROR_CODE,
  ACP_METHOD_NOT_FOUND_ERROR_CODE,
  STDERR_TAIL_PREVIEW_BYTES,
} from "./constants";
import { getJsonRpcErrorCode } from "./utils/json-rpc-error";

export type SpawnAgentErrorTag =
  | "NotInstalled"
  | "Unauthenticated"
  | "UsageLimit"
  | "Spawn"
  | "Init"
  | "InitTimeout"
  | "ProtocolVersion"
  | "SessionCreate"
  | "SessionLoad"
  | "Stream"
  | "Inactivity"
  | "AdapterNotFound"
  | "Cancelled"
  | "CapabilityNotSupported"
  | "ConnectionClosed"
  | "InvalidContent"
  | "StdinClosed";

export class SpawnAgentError extends Error {
  readonly _tag: SpawnAgentErrorTag;
  readonly provider?: string;
  readonly cause?: unknown;

  constructor(
    tag: SpawnAgentErrorTag,
    message: string,
    options?: { provider?: string; cause?: unknown },
  ) {
    super(message);
    this.name = "SpawnAgentError";
    this._tag = tag;
    this.provider = options?.provider;
    this.cause = options?.cause;
  }
}

export class AgentNotInstalledError extends SpawnAgentError {
  readonly install?: string;
  constructor(provider: string, message: string, install?: string) {
    super("NotInstalled", message, { provider });
    this.name = "AgentNotInstalledError";
    this.install = install;
  }
}

export class AgentUnauthenticatedError extends SpawnAgentError {
  readonly loginCommand?: string;
  constructor(provider: string, message: string, loginCommand?: string) {
    super("Unauthenticated", message, { provider });
    this.name = "AgentUnauthenticatedError";
    this.loginCommand = loginCommand;
  }
}

export class AgentUsageLimitError extends SpawnAgentError {
  constructor(provider: string, message?: string) {
    super("UsageLimit", message ?? `Usage limits exceeded for ${provider}.`, { provider });
    this.name = "AgentUsageLimitError";
  }
}

export class AgentSpawnError extends SpawnAgentError {
  constructor(provider: string, cause: unknown) {
    super("Spawn", `Failed to spawn ${provider}: ${stringifyCause(cause)}`, { provider, cause });
    this.name = "AgentSpawnError";
  }
}

export class AgentInitError extends SpawnAgentError {
  constructor(provider: string, cause: unknown) {
    super("Init", `ACP initialize failed for ${provider}: ${stringifyCause(cause)}`, {
      provider,
      cause,
    });
    this.name = "AgentInitError";
  }
}

export class AgentSessionCreateError extends SpawnAgentError {
  constructor(provider: string, cause: unknown) {
    super("SessionCreate", `Failed to create session: ${stringifyCause(cause)}`, {
      provider,
      cause,
    });
    this.name = "AgentSessionCreateError";
  }
}

export class AgentSessionLoadError extends SpawnAgentError {
  constructor(provider: string, cause: unknown) {
    super("SessionLoad", `Failed to load session: ${stringifyCause(cause)}`, { provider, cause });
    this.name = "AgentSessionLoadError";
  }
}

export class AgentStreamError extends SpawnAgentError {
  constructor(provider: string, cause: unknown) {
    super("Stream", `Stream failed: ${stringifyCause(cause)}`, { provider, cause });
    this.name = "AgentStreamError";
  }
}

export class AgentInactivityError extends SpawnAgentError {
  readonly sessionId: string;
  readonly elapsedMs: number;
  constructor(provider: string, sessionId: string, elapsedMs: number) {
    super(
      "Inactivity",
      `${provider} produced no meaningful output for ${Math.round(elapsedMs / 1000)}s`,
      { provider },
    );
    this.name = "AgentInactivityError";
    this.sessionId = sessionId;
    this.elapsedMs = elapsedMs;
  }
}

export class AdapterNotFoundError extends SpawnAgentError {
  readonly packageName: string;
  constructor(packageName: string, cause?: unknown) {
    super("AdapterNotFound", `Adapter package not resolvable: ${packageName}`, { cause });
    this.name = "AdapterNotFoundError";
    this.packageName = packageName;
  }
}

export class AgentCancelledError extends SpawnAgentError {
  constructor(provider: string) {
    super("Cancelled", `${provider} stream cancelled`, { provider });
    this.name = "AgentCancelledError";
  }
}

export class CapabilityNotSupportedError extends SpawnAgentError {
  readonly capability: string;
  constructor(provider: string, capability: string) {
    super(
      "CapabilityNotSupported",
      `${provider} does not advertise the "${capability}" capability`,
      { provider },
    );
    this.name = "CapabilityNotSupportedError";
    this.capability = capability;
  }
}

export class AgentConnectionClosedError extends SpawnAgentError {
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stderrTail: string;
  constructor(
    provider: string,
    exitCode: number | null,
    signal: NodeJS.Signals | null,
    stderrTail: string,
  ) {
    const detail =
      stderrTail.length > 0
        ? `${exitCode ?? signal ?? "unknown"}: ${stderrTail.slice(-STDERR_TAIL_PREVIEW_BYTES)}`
        : `exitCode=${exitCode} signal=${signal}`;
    super("ConnectionClosed", `${provider} subprocess exited unexpectedly (${detail})`, {
      provider,
    });
    this.name = "AgentConnectionClosedError";
    this.exitCode = exitCode;
    this.signal = signal;
    this.stderrTail = stderrTail;
  }
}

export class AgentInitTimeoutError extends SpawnAgentError {
  readonly timeoutMs: number;
  constructor(provider: string, timeoutMs: number) {
    super("InitTimeout", `${provider} did not respond to initialize within ${timeoutMs}ms`, {
      provider,
    });
    this.name = "AgentInitTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}

export class ProtocolVersionMismatchError extends SpawnAgentError {
  readonly clientVersion: number;
  readonly agentVersion: number;
  constructor(provider: string, clientVersion: number, agentVersion: number) {
    super(
      "ProtocolVersion",
      `${provider} requires protocol version ${agentVersion} but client supports up to ${clientVersion}`,
      { provider },
    );
    this.name = "ProtocolVersionMismatchError";
    this.clientVersion = clientVersion;
    this.agentVersion = agentVersion;
  }
}

export class AgentStdinClosedError extends SpawnAgentError {
  constructor(provider: string, cause?: unknown) {
    super("StdinClosed", `Cannot write to ${provider} stdin: subprocess has exited`, {
      provider,
      cause,
    });
    this.name = "AgentStdinClosedError";
  }
}

export class InvalidPromptContentError extends SpawnAgentError {
  readonly contentType: string;
  readonly capability: string;
  constructor(provider: string, contentType: string, capability: string) {
    super(
      "InvalidContent",
      `${provider} does not advertise the "${capability}" prompt capability needed for ${contentType} content`,
      { provider },
    );
    this.name = "InvalidPromptContentError";
    this.contentType = contentType;
    this.capability = capability;
  }
}

export const isAuthRequiredJsonRpcError = (cause: unknown): boolean =>
  getJsonRpcErrorCode(cause) === ACP_AUTH_REQUIRED_ERROR_CODE;

export const isMethodNotFoundJsonRpcError = (cause: unknown): boolean =>
  getJsonRpcErrorCode(cause) === ACP_METHOD_NOT_FOUND_ERROR_CODE;

const stringifyCause = (cause: unknown): string => {
  if (cause instanceof Error) {
    if (
      cause.cause instanceof Error &&
      cause.cause.message &&
      cause.cause.message !== cause.message
    ) {
      return `${cause.message} (caused by: ${cause.cause.message})`;
    }
    return cause.message;
  }
  if (typeof cause === "string") return cause;
  try {
    return JSON.stringify(cause);
  } catch {
    return String(cause);
  }
};
