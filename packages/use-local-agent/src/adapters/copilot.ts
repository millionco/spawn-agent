import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { DEFAULT_AUTH_CHECK_TIMEOUT_MS } from "../constants";
import { AgentUnauthenticatedError } from "../errors";
import { resolvePackageBin } from "../utils/resolve-package";
import { runCommand } from "../utils/run-command";

const PROVIDER = "copilot";
const SHIM_PACKAGE = "@github/copilot";

export const copilot = (options: AdapterFactoryOptions = {}): AgentAdapter => ({
  id: PROVIDER,
  displayName: "GitHub Copilot",
  checkInstalled: async () => {
    try {
      resolvePackageBin(SHIM_PACKAGE);
      return true;
    } catch {
      return false;
    }
  },
  checkAuthenticated: async () => {
    if (
      typeof process.env.GITHUB_TOKEN === "string" &&
      process.env.GITHUB_TOKEN.trim().length > 0
    ) {
      return true;
    }
    try {
      const result = await runCommand("gh", ["auth", "token"], {
        timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
      });
      return result.exitCode === 0 && result.stdout.trim().length > 0;
    } catch {
      return false;
    }
  },
  resolve: async () => {
    const hasEnvToken =
      typeof process.env.GITHUB_TOKEN === "string" && process.env.GITHUB_TOKEN.trim().length > 0;
    if (!hasEnvToken) {
      try {
        const result = await runCommand("gh", ["auth", "token"], {
          timeoutMs: DEFAULT_AUTH_CHECK_TIMEOUT_MS,
        });
        if (result.exitCode !== 0 || result.stdout.trim().length === 0) {
          throw new AgentUnauthenticatedError(
            PROVIDER,
            "GitHub CLI auth token is empty. Set GITHUB_TOKEN or run `gh auth login` and try again.",
            "gh auth login",
          );
        }
      } catch (cause) {
        if (cause instanceof AgentUnauthenticatedError) throw cause;
        throw new AgentUnauthenticatedError(
          PROVIDER,
          "Unable to verify GitHub Copilot auth. Set GITHUB_TOKEN or run `gh auth login`.",
          "gh auth login",
        );
      }
    }
    if (options.binPath) {
      return { bin: options.binPath, args: ["--acp"], env: options.env ?? {} };
    }
    const binPath = resolvePackageBin(SHIM_PACKAGE);
    return {
      bin: process.execPath,
      args: [binPath, "--acp"],
      env: options.env ?? {},
    };
  },
});
