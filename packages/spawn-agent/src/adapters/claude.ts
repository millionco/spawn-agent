import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { DEFAULT_AUTH_CHECK_TIMEOUT_MS } from "../constants";
import { AgentNotInstalledError, AgentUnauthenticatedError } from "../errors";
import { resolvePackageEntry } from "../utils/resolve-package";
import { runCommand } from "../utils/run-command";

const PROVIDER = "claude";
const SHIM_PACKAGE = "@agentclientprotocol/claude-agent-acp";
const SHIM_ENTRY = "dist/index.js";

export const claude = (options: AdapterFactoryOptions = {}): AgentAdapter => ({
  id: PROVIDER,
  displayName: "Claude Code",
  checkInstalled: async () => {
    try {
      const result = await runCommand("claude", ["--version"], {
        timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
      });
      return result.exitCode === 0;
    } catch {
      return false;
    }
  },
  checkAuthenticated: async () => {
    if (
      typeof process.env.ANTHROPIC_API_KEY === "string" &&
      process.env.ANTHROPIC_API_KEY.trim().length > 0
    ) {
      return true;
    }
    try {
      const result = await runCommand("claude", ["auth", "status"], {
        timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
      });
      if (result.exitCode !== 0) return false;
      const parsed: unknown = JSON.parse(result.stdout || "{}");
      if (typeof parsed === "object" && parsed !== null && "loggedIn" in parsed) {
        return Boolean((parsed as { loggedIn: unknown }).loggedIn);
      }
      return false;
    } catch {
      return false;
    }
  },
  resolve: async () => {
    if (options.binPath) {
      return { bin: options.binPath, args: [], env: options.env ?? {} };
    }
    try {
      await runCommand("claude", ["--version"], { timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS });
    } catch {
      throw new AgentNotInstalledError(
        PROVIDER,
        "Claude Code is not installed. Install it from https://code.claude.com/docs/en/overview#native-install-recommended.",
        "https://code.claude.com/docs/en/overview#native-install-recommended",
      );
    }

    const hasEnvKey =
      typeof process.env.ANTHROPIC_API_KEY === "string" &&
      process.env.ANTHROPIC_API_KEY.trim().length > 0;

    if (!hasEnvKey) {
      let authStatus: { loggedIn?: boolean } = {};
      try {
        const result = await runCommand("claude", ["auth", "status"], {
          timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
        });
        authStatus = JSON.parse(result.stdout || "{}") as { loggedIn?: boolean };
      } catch {
        authStatus = {};
      }
      if (!authStatus.loggedIn) {
        throw new AgentUnauthenticatedError(
          PROVIDER,
          "Claude Code is not authenticated. Set ANTHROPIC_API_KEY or run `claude login` and try again.",
          "claude login",
        );
      }
    }

    const shimPath = resolvePackageEntry(SHIM_PACKAGE, SHIM_ENTRY);
    return {
      bin: process.execPath,
      args: [shimPath],
      env: options.env ?? {},
    };
  },
});
