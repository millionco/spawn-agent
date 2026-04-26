import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { AgentUnauthenticatedError } from "../errors";
import { resolvePackageBin } from "../utils/resolve-package";

const PROVIDER = "gemini";
const SHIM_PACKAGE = "@google/gemini-cli";

const homedir = (): string | undefined => process.env.HOME ?? process.env.USERPROFILE;

const isAuthenticated = async (): Promise<boolean> => {
  const home = homedir();
  if (!home) return false;
  const accountsPath = path.join(home, ".gemini", "google_accounts.json");
  try {
    const content = await fs.readFile(accountsPath, "utf-8");
    const parsed: unknown = JSON.parse(content);
    if (typeof parsed === "object" && parsed !== null && "active" in parsed) {
      const active = (parsed as { active: unknown }).active;
      return typeof active === "string" && active.length > 0;
    }
    return false;
  } catch {
    return false;
  }
};

export const gemini = (options: AdapterFactoryOptions = {}): AgentAdapter => ({
  id: PROVIDER,
  displayName: "Gemini CLI",
  checkInstalled: async () => {
    try {
      resolvePackageBin(SHIM_PACKAGE);
      return true;
    } catch {
      return false;
    }
  },
  checkAuthenticated: isAuthenticated,
  resolve: async () => {
    if (!(await isAuthenticated())) {
      throw new AgentUnauthenticatedError(
        PROVIDER,
        "Gemini CLI is not authenticated. Run `gemini auth login` and try again.",
        "gemini auth login",
      );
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
