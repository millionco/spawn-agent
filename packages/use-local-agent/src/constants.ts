export const ACP_PROTOCOL_VERSION = 1;
export const ACP_AUTH_REQUIRED_ERROR_CODE = -32000;
export const ACP_METHOD_NOT_FOUND_ERROR_CODE = -32601;

export const DEFAULT_INACTIVITY_TIMEOUT_MS = 3 * 60 * 1000;
export const DEFAULT_AUTH_CHECK_TIMEOUT_MS = 10_000;
export const DEFAULT_INITIALIZE_TIMEOUT_MS = 30_000;
export const DEFAULT_DISPOSE_GRACE_MS = 2_000;

export const DEFAULT_STDERR_TAIL_LIMIT_BYTES = 8 * 1024;
export const STDERR_TAIL_PREVIEW_BYTES = 500;

export const MAX_BUFFERED_UPDATES_PER_SESSION = 1024;

export const PACKAGE_NAME = "use-local-agent";
export const PACKAGE_VERSION = "0.0.0";
export const PACKAGE_TITLE = "Use Local Agent";

export const SUPPORTED_AGENT_IDS = [
  "claude",
  "codex",
  "copilot",
  "gemini",
  "cursor",
  "opencode",
  "droid",
  "pi",
] as const;

export type SupportedAgentId = (typeof SUPPORTED_AGENT_IDS)[number];

export const AUTH_FAILURE_PATTERNS = [
  "invalid api key",
  "authentication failed",
  "authentication error",
  "unauthorized",
  "invalid_api_key",
] as const;

export const USAGE_LIMIT_PATTERNS = ["out of usage", "limits exceeded", "usage exceeded"] as const;
