# use-local-agent

Talk to any locally-installed coding agent — Claude Code, Codex, Cursor, GitHub Copilot, Gemini, OpenCode, Factory Droid, Pi — over the [Agent Client Protocol](https://agentclientprotocol.com).

```bash
npm install use-local-agent
```

Optional peer deps for the agents that ship as ACP shims rather than as native ACP CLIs:

```bash
npm install @agentclientprotocol/claude-agent-acp   # for Claude
npm install @zed-industries/codex-acp                # for Codex
```

## Quick start

### One-shot streaming

```ts
import { streamAgent } from "use-local-agent";

const run = streamAgent({
  agent: "claude",
  prompt: "Refactor src/auth.ts to use the new session API",
  cwd: process.cwd(),
});

for await (const event of run) {
  if (event.type === "text-delta") process.stdout.write(event.text);
  if (event.type === "tool-call") console.log(`\n[tool] ${event.tool}`);
}

const { text, stopReason, sessionId } = await run;
```

### Long-lived connection (resume sessions, multiple turns)

```ts
import { LocalAgent } from "use-local-agent";

await using agent = await LocalAgent.connect("codex", {
  cwd: process.cwd(),
  permission: "auto-allow",
  inactivityTimeoutMs: 3 * 60 * 1000,
});

const sessionId = await agent.createSession();

const stream = agent.prompt(sessionId, { prompt: "list TODO comments grouped by file" });
for await (const event of stream) {
  // ...
}
const result = await stream.completion;

const followUp = agent.prompt(sessionId, { prompt: "now fix the highest-priority one" });
await followUp.completion;
```

### Detect installed agents

```ts
import { detectAvailableAgents, toAgentDisplayName } from "use-local-agent";

const agents = detectAvailableAgents();
console.log(agents.map(toAgentDisplayName)); // ["Claude Code", "Codex", ...]
```

### Custom adapter

```ts
import { LocalAgent, type AgentAdapter } from "use-local-agent";

const myAgent: AgentAdapter = {
  id: "my-agent",
  displayName: "My Agent",
  resolve: async () => ({
    bin: "/usr/local/bin/myagent",
    args: ["--acp"],
    env: {},
  }),
};

const agent = await LocalAgent.connect(myAgent);
```

### Human-in-the-loop permissions

```ts
const agent = await LocalAgent.connect("claude", { permission: "stream" });
const sessionId = await agent.createSession();
const stream = agent.prompt(sessionId, { prompt: "delete all .log files" });

for await (const event of stream) {
  if (event.type === "permission-request") {
    const ok = await askUser(event.request.tool, event.request.options);
    event.request.respond(
      ok ? event.request.options[0].optionId : event.request.options.at(-1)!.optionId,
    );
  }
}
```

## Concepts

- **Adapter**: per-provider launch metadata (`bin`, `args`, `env`) plus install/auth checks. Built-in adapters live in `use-local-agent/adapters`.
- **`LocalAgent`**: a single ACP subprocess. Multiple sessions, multiple turns. Implements `Symbol.asyncDispose`.
- **`Session`**: a conversation context with its own history. Resume via `agent.loadSession({ sessionId, cwd })`.
- **`AgentEvent`**: the public event union. `text-delta`, `thinking-delta`, `tool-call`, `tool-call-update`, `plan`, `permission-request`, `config-options`, `usage`, `finish`, plus `raw` for forward-compat with new ACP updates.

## API

See [`src/index.ts`](./src/index.ts) for the full public surface.

## License

MIT
