import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { DEFAULT_AUTH_CHECK_TIMEOUT_MS } from "../constants";
import { AgentInitError, AgentNotInstalledError, AgentUnauthenticatedError } from "../errors";
import { isCommandTimeout } from "../utils/is-command-timeout";
import { isSpawnNotFound } from "../utils/is-spawn-not-found";
import { runCommand } from "../utils/run-command";

const PROVIDER = "cursor";
const BIN_DEFAULT = "agent";

export const cursor = (options: AdapterFactoryOptions = {}): AgentAdapter => {
  const bin = options.binPath ?? BIN_DEFAULT;
  return {
    id: PROVIDER,
    displayName: "Cursor Agent",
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
        const result = await runCommand(bin, ["auth", "whoami"], {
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
            "Cursor agent CLI is not installed. Install from https://cursor.com/docs/cli/acp.",
            "https://cursor.com/docs/cli/acp",
          );
        }
        if (isCommandTimeout(cause)) {
          throw new AgentInitError(
            PROVIDER,
            new Error(
              "Cursor agent timed out during version check. Ensure `agent --version` runs quickly.",
            ),
          );
        }
        throw new AgentInitError(PROVIDER, cause);
      }
      try {
        const whoami = await runCommand(bin, ["auth", "whoami"], {
          timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
        });
        if (whoami.exitCode !== 0 || whoami.stdout.trim().length === 0) {
          throw new AgentUnauthenticatedError(
            PROVIDER,
            "Cursor agent is not authenticated. Run `agent login` and try again.",
            "agent login",
          );
        }
      } catch (cause) {
        if (cause instanceof AgentUnauthenticatedError) throw cause;
        throw new AgentUnauthenticatedError(
          PROVIDER,
          "Cursor agent authentication check failed.",
          "agent login",
        );
      }
      return { bin, args: ["acp"], env: options.env ?? {} };
    },
  };
};
