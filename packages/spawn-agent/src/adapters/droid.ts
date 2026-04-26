import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { DEFAULT_AUTH_CHECK_TIMEOUT_MS } from "../constants";
import { AgentInitError, AgentNotInstalledError, AgentUnauthenticatedError } from "../errors";
import { isCommandTimeout } from "../utils/is-command-timeout";
import { isSpawnNotFound } from "../utils/is-spawn-not-found";
import { runCommand } from "../utils/run-command";

const PROVIDER = "droid";
const BIN_DEFAULT = "droid";

export const droid = (options: AdapterFactoryOptions = {}): AgentAdapter => {
  const bin = options.binPath ?? BIN_DEFAULT;
  return {
    id: PROVIDER,
    displayName: "Factory Droid",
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
      const apiKey = process.env.FACTORY_API_KEY;
      return typeof apiKey === "string" && apiKey.trim().length > 0;
    },
    resolve: async () => {
      try {
        await runCommand(bin, ["--version"], { timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS });
      } catch (cause) {
        if (isSpawnNotFound(cause)) {
          throw new AgentNotInstalledError(
            PROVIDER,
            "Factory Droid is not installed. Install it with `npm install -g droid`.",
            "npm install -g droid",
          );
        }
        if (isCommandTimeout(cause)) {
          throw new AgentInitError(
            PROVIDER,
            new Error(
              "Factory Droid timed out during version check. Ensure `droid --version` runs quickly.",
            ),
          );
        }
        throw new AgentInitError(PROVIDER, cause);
      }
      const apiKey = process.env.FACTORY_API_KEY;
      if (!apiKey || apiKey.trim().length === 0) {
        throw new AgentUnauthenticatedError(
          PROVIDER,
          "FACTORY_API_KEY environment variable is not set. Get one at app.factory.ai/settings/api-keys.",
        );
      }
      return { bin, args: ["exec", "--output-format", "acp"], env: options.env ?? {} };
    },
  };
};
