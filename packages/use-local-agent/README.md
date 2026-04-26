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
- **`Session`**: a conversation context with its own history. Resume via `agent.loadSession({ sessionId, cwd })`, `agent.loadSessionStreaming(...)` (replay-aware), `agent.resumeSession(...)`, or `agent.closeSession(...)` when the agent advertises the matching capability.
- **`AgentEvent`**: the public event union. `text-delta`, `thinking-delta`, `tool-call`, `tool-call-update`, `plan`, `permission-request`, `config-options`, `available-commands`, `mode-changed`, `session-info`, `usage`, `finish`, `raw`.

## Reliability features

`use-local-agent` targets the latest ACP TypeScript SDK (`@agentclientprotocol/sdk@^0.20.0`) so it inherits these upstream reliability fixes: clean transport-failure handling (#103), ndjson decoder flush (#119), no spurious unhandled rejection (#122), notification/response ordering (#130), private-keyword cross-copy compatibility (#127), stable `closeSession`/`resumeSession` (#132).

On top of those, the wrapper itself adds:

- **Spawn race detection** — fails fast as `AgentSpawnError` when the child binary cannot be launched, before initialize times out.
- **Initialize fast-fail** — `initialize` races against subprocess close, so a child that exits before responding raises `AgentConnectionClosedError` (with stderr tail) within tens of ms instead of waiting `initializeTimeoutMs`.
- **Real SIGKILL escalation** — `dispose()` and `runCommand` track liveness via `exitCode` / `signalCode` (not the misleading `child.killed` flag), so a stubborn child is actually killed within `disposeGraceMs`.
- **Stderr fatal gating** — auth/usage stderr patterns are only escalated _after_ `initialize` succeeds, eliminating boot-banner false positives. Fatal stderr captured _during_ init is buffered and surfaces as the right typed error (e.g. `AgentUnauthenticatedError`).
- **Inactivity watchdog** — pauses while a permission request is pending in stream mode so users can take their time. The validation-failure path no longer leaks the timer.
- **Bounded buffers** — pre-prompt `session/update` notifications are capped (default 1000, configurable via `pendingUpdateBufferLimit`); when the cap is hit the oldest are dropped and a single `raw` event surfaces the dropped count via `_meta.droppedNotifications` on the next prompt drain. Internal stderr line buffer caps at 64 KiB; `runCommand` stdout/stderr cap at 1 MiB.
- **EPIPE-safe writes** — child stream `error` listeners are always installed; writes against a dead subprocess fail with a typed `AgentStdinClosedError` instead of escalating to `uncaughtException`.
- **Stdout-noise tolerance** — non-JSON banner lines on stdout are routed to `onStderr` with a `[stdout-noise]` prefix and dropped from the JSON-RPC stream instead of crashing init.
- **AbortSignal short-circuit** — a `prompt()` invoked with an already-aborted signal synthesizes a `cancelled` finish without sending `session/prompt`.
- **`onTrace` hook** — observe inbound/outbound JSON-RPC and stderr without parsing logs.
- **`disposeGraceMs`** — configurable SIGTERM→SIGKILL grace.
- **`envFilter` hook** — scrub environment before passing to the child.
- **`stderrFatalPatterns`** — override the auth/usage match lists.

## Slash commands

```ts
const stream = agent.prompt(sessionId, {
  command: { name: "web", input: "agent client protocol" },
});
// → forwards `/web agent client protocol` as a text content block
agent.commandsFor(sessionId); // currently advertised commands
```

## Working directories

Pass `additionalDirectories: ["/workspace/sub-pkg"]` to `createSession` /
`loadSession` / `resumeSession` to expand the session's filesystem scope when
the agent advertises `sessionCapabilities.additionalDirectories`.

## Listing sessions

```ts
for await (const info of agent.streamAllSessions({ cwd: process.cwd() })) {
  console.log(info.sessionId, info.title);
}
```

## Trace context

Pass `traceContext: () => ({ traceparent, tracestate, baggage })` to
`LocalAgent.connect`. Only the W3C-reserved keys are forwarded into request
`_meta` for compatibility with OpenTelemetry and MCP tooling.

## Auth retry

```ts
const agent = await LocalAgent.connect("claude", {
  onAuthRequired: async (methods) => {
    const choice = await pickAuthMethod(methods);
    return choice?.id;
  },
});
```

When `session/new` returns `auth_required` (-32000), the hook is invoked.
Returning a method id triggers `authenticate` then a single retry of
`session/new`. Returning `undefined` preserves the original
`AgentUnauthenticatedError`.

## API

See [`src/index.ts`](./src/index.ts) for the full public surface.

## License

MIT
