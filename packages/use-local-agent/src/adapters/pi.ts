import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { DEFAULT_AUTH_CHECK_TIMEOUT_MS } from "../constants";
import { AgentInitError, AgentNotInstalledError } from "../errors";
import { isCommandTimeout } from "../utils/is-command-timeout";
import { isSpawnNotFound } from "../utils/is-spawn-not-found";
import { runCommand } from "../utils/run-command";

const PROVIDER = "pi";
const BIN_DEFAULT = "pi";

export const pi = (options: AdapterFactoryOptions = {}): AgentAdapter => {
  const bin = options.binPath ?? BIN_DEFAULT;
  return {
    id: PROVIDER,
    displayName: "Pi",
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
    resolve: async () => {
      try {
        await runCommand(bin, ["--version"], { timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS });
      } catch (cause) {
        if (isSpawnNotFound(cause)) {
          throw new AgentNotInstalledError(
            PROVIDER,
            "Pi is not installed. Install it with `npm install -g @mariozechner/pi-coding-agent`.",
            "npm install -g @mariozechner/pi-coding-agent",
          );
        }
        if (isCommandTimeout(cause)) {
          throw new AgentInitError(
            PROVIDER,
            new Error("Pi timed out during version check. Ensure `pi --version` runs quickly."),
          );
        }
        throw new AgentInitError(PROVIDER, cause);
      }
      return { bin, args: ["acp"], env: options.env ?? {} };
    },
  };
};
