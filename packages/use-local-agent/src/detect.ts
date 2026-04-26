import type { SupportedAgentId } from "./constants";
import { isCommandAvailable } from "./utils/is-command-available";

interface AgentMeta {
  readonly binaries: readonly string[];
  readonly displayName: string;
}

const SUPPORTED_AGENTS: Record<SupportedAgentId, AgentMeta> = {
  claude: { binaries: ["claude"], displayName: "Claude Code" },
  codex: { binaries: ["codex"], displayName: "Codex" },
  copilot: { binaries: ["copilot", "gh"], displayName: "GitHub Copilot" },
  gemini: { binaries: ["gemini"], displayName: "Gemini CLI" },
  cursor: { binaries: ["cursor", "agent"], displayName: "Cursor Agent" },
  opencode: { binaries: ["opencode"], displayName: "OpenCode" },
  droid: { binaries: ["droid"], displayName: "Factory Droid" },
  pi: { binaries: ["pi", "omegon"], displayName: "Pi" },
};

export const detectAvailableAgents = (): SupportedAgentId[] =>
  (Object.keys(SUPPORTED_AGENTS) as SupportedAgentId[]).filter((agent) =>
    SUPPORTED_AGENTS[agent].binaries.some(isCommandAvailable),
  );

export const toAgentDisplayName = (agent: SupportedAgentId): string =>
  SUPPORTED_AGENTS[agent].displayName;
