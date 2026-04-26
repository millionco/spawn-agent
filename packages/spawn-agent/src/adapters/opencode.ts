import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { DEFAULT_AUTH_CHECK_TIMEOUT_MS } from "../constants";
import { AgentInitError, AgentNotInstalledError, AgentUnauthenticatedError } from "../errors";
import { isCommandTimeout } from "../utils/is-command-timeout";
import { isSpawnNotFound } from "../utils/is-spawn-not-found";
import { runCommand } from "../utils/run-command";

const PROVIDER = "opencode";
const BIN_DEFAULT = "opencode";

export const opencode = (options: AdapterFactoryOptions = {}): AgentAdapter => {
  const bin = options.binPath ?? BIN_DEFAULT;
  return {
    id: PROVIDER,
    displayName: "OpenCode",
    checkInstalled: async () => {
      try {
        const result = await runCommand(bin, ["--version"], {
          timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
        });
        return result.exitCode === 0;
      } catch {
        return false;
      }
    },
    checkAuthenticated: async () => {
      try {
        const result = await runCommand(bin, ["auth", "list"], {
          timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
        });
        return result.exitCode === 0 && result.stdout.trim().length > 0;
      } catch {
        return false;
      }
    },
    resolve: async () => {
      try {
        await runCommand(bin, ["--version"], { timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS });
      } catch (cause) {
        if (isSpawnNotFound(cause)) {
          throw new AgentNotInstalledError(
            PROVIDER,
            "OpenCode is not installed. Install it with `npm install -g opencode-ai`.",
            "npm install -g opencode-ai",
          );
        }
        if (isCommandTimeout(cause)) {
          throw new AgentInitError(
            PROVIDER,
            new Error(
              "OpenCode timed out during version check. Ensure `opencode --version` runs quickly.",
            ),
          );
        }
        throw new AgentInitError(PROVIDER, cause);
      }
      try {
        const list = await runCommand(bin, ["auth", "list"], {
          timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
        });
        if (list.exitCode !== 0 || list.stdout.trim().length === 0) {
          throw new AgentUnauthenticatedError(
            PROVIDER,
            "OpenCode is not authenticated. Run `opencode auth login` and try again.",
            "opencode auth login",
          );
        }
      } catch (cause) {
        if (cause instanceof AgentUnauthenticatedError) throw cause;
        throw new AgentUnauthenticatedError(
          PROVIDER,
          "OpenCode authentication check failed.",
          "opencode auth login",
        );
      }
      return { bin, args: ["acp"], env: options.env ?? {} };
    },
  };
};
