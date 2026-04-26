import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import { resolvePackageEntry } from "../utils/resolve-package";

const PROVIDER = "codex";
const SHIM_PACKAGE = "@zed-industries/codex-acp";
const SHIM_ENTRY = "bin/codex-acp.js";

export const codex = (options: AdapterFactoryOptions = {}): AgentAdapter => ({
  id: PROVIDER,
  displayName: "Codex",
  resolve: async () => {
    if (options.binPath) {
      return { bin: options.binPath, args: [], env: options.env ?? {} };
    }
    const shimPath = resolvePackageEntry(SHIM_PACKAGE, SHIM_ENTRY);
    return {
      bin: process.execPath,
      args: [shimPath],
      env: options.env ?? {},
    };
  },
});
