export { claude } from "./claude";
export { codex } from "./codex";
export { copilot } from "./copilot";
export { cursor } from "./cursor";
export { droid } from "./droid";
export { gemini } from "./gemini";
export { opencode } from "./opencode";
export { pi } from "./pi";

import type { AdapterFactoryOptions, AgentAdapter } from "../adapter";
import type { SupportedAgentId } from "../constants";
import { claude } from "./claude";
import { codex } from "./codex";
import { copilot } from "./copilot";
import { cursor } from "./cursor";
import { droid } from "./droid";
import { gemini } from "./gemini";
import { opencode } from "./opencode";
import { pi } from "./pi";

export const builtInAdapter = (
  id: SupportedAgentId,
  options?: AdapterFactoryOptions,
): AgentAdapter => {
  switch (id) {
    case "claude":
      return claude(options);
    case "codex":
      return codex(options);
    case "copilot":
      return copilot(options);
    case "cursor":
      return cursor(options);
    case "droid":
      return droid(options);
    case "gemini":
      return gemini(options);
    case "opencode":
      return opencode(options);
    case "pi":
      return pi(options);
  }
};
