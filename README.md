# use-local-agent

[![version](https://img.shields.io/npm/v/use-local-agent?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/use-local-agent)
[![downloads](https://img.shields.io/npm/dt/use-local-agent.svg?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/use-local-agent)

An API for accessing any locally-installed coding agent

How? Spawn Claude Code, Codex, Cursor, GitHub Copilot, Gemini, OpenCode, Factory Droid, or Pi as a subprocess and stream prompts, tool calls, and permissions over the [Agent Client Protocol](https://agentclientprotocol.com).

You bring the prompt — your user's existing CLI does the work. No API keys, no hosted billing, no rate limits beyond what their agent already enforces.

## Install

```bash
npm install use-local-agent ai
```

Optional peer deps for agents that ship as ACP shims rather than native ACP CLIs:

```bash
npm install @agentclientprotocol/claude-agent-acp   # Claude Code
npm install @zed-industries/codex-acp                # Codex
```

## Usage

`use-local-agent` is a [Vercel AI SDK](https://ai-sdk.dev) provider. Drop it into `streamText` / `generateText` like any other model:

```ts
import { streamText } from "ai";
import { localAgent } from "use-local-agent";

const { textStream } = streamText({
  model: localAgent("claude"),
  prompt: "Refactor src/auth.ts to use the new session API",
});

for await (const chunk of textStream) {
  process.stdout.write(chunk);
}
```

Or non-streaming:

```ts
import { generateText } from "ai";
import { localAgent } from "use-local-agent";

const { text, finishReason } = await generateText({
  model: localAgent("codex"),
  prompt: "Summarize README.md in three bullets",
});
```

The provider implements `LanguageModelV3` so every AI SDK feature works — message arrays, abort signals, raw chunks, multi-modal user input (image/audio file parts), reasoning content, and tool-call streaming. Settings can be passed per-call:

```ts
streamText({
  model: localAgent("claude", {
    cwd: "/Users/me/project",
    permission: "auto-allow",
    inactivityTimeoutMs: 5 * 60 * 1000,
    onTrace: (direction, payload) => console.log(direction, payload),
  }),
  prompt: "...",
});
```

Or build a pre-configured provider:

```ts
import { createLocalAgentProvider } from "use-local-agent";

const codingAgent = createLocalAgentProvider({
  cwd: process.cwd(),
  permission: "auto-allow",
});

streamText({ model: codingAgent("claude"), prompt: "..." });
streamText({ model: codingAgent("codex"), prompt: "..." });
```

## Supported agents

| ID         | Display name        | Notes                                              |
| ---------- | ------------------- | -------------------------------------------------- |
| `claude`   | Claude Code         | requires `@agentclientprotocol/claude-agent-acp`   |
| `codex`    | Codex               | requires `@zed-industries/codex-acp`               |
| `cursor`   | Cursor Agent        | native ACP                                         |
| `copilot`  | GitHub Copilot CLI  | native ACP                                         |
| `gemini`   | Gemini CLI          | native ACP                                         |
| `opencode` | OpenCode            | native ACP                                         |
| `droid`    | Factory Droid       | native ACP                                         |
| `pi`       | Pi                  | native ACP                                         |

Detect what's installed on the user's machine:

```ts
import { detectAvailableAgents, toAgentDisplayName } from "use-local-agent";

console.log(detectAvailableAgents().map(toAgentDisplayName));
// ["Claude Code", "Codex", "Cursor Agent", ...]
```

## Custom adapter

Wire up any ACP-speaking subprocess that isn't built in:

```ts
import { localAgent } from "use-local-agent";
import type { AgentAdapter } from "use-local-agent";

const myAgent: AgentAdapter = {
  id: "my-agent",
  displayName: "My Agent",
  resolve: async () => ({
    bin: "/usr/local/bin/myagent",
    args: ["--acp"],
    env: {},
  }),
};

streamText({ model: localAgent.fromAdapter(myAgent), prompt: "..." });
```

## Advanced: stateful sessions, permissions, slash commands

When you need ACP semantics that don't map onto a single `streamText` call — multi-turn sessions on a single subprocess, human-in-the-loop permission gating, slash commands, session resume — drop down to the `LocalAgent` API:

```ts
import { LocalAgent } from "use-local-agent";

await using agent = await LocalAgent.connect("codex", {
  cwd: process.cwd(),
  permission: "stream",
});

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

// slash commands, follow-up turns on the same subprocess
await agent.prompt(sessionId, {
  command: { name: "web", input: "agent client protocol" },
});

// resume / list past sessions
for await (const info of agent.streamAllSessions({ cwd: process.cwd() })) {
  console.log(info.sessionId, info.title);
}
```

`LocalAgent` implements `Symbol.asyncDispose`, so `await using` cleanly tears down the subprocess on scope exit.

## Reliability

- **Spawn race detection** — fails fast as `AgentSpawnError` when the binary can't launch.
- **Initialize fast-fail** — child exits before responding raise `AgentConnectionClosedError` (with stderr tail) within tens of ms.
- **Real SIGKILL escalation** — uses `exitCode`/`signalCode` instead of the misleading `child.killed` flag, so a stubborn child is actually killed within `disposeGraceMs`.
- **Stderr fatal gating** — auth/usage stderr patterns only escalate after `initialize` succeeds; fatal stderr captured _during_ init surfaces as the right typed error.
- **Bounded buffers** — pre-prompt notifications, stderr line buffer, and `runCommand` stdout/stderr are all capped (configurable via `pendingUpdateBufferLimit`).
- **EPIPE-safe writes** — writes against a dead subprocess fail with a typed `AgentStdinClosedError` instead of crashing the host.
- **Stdout-noise tolerance** — non-JSON banner lines are routed to `onStderr` instead of crashing init.
- **AbortSignal short-circuit** — `prompt()` with an already-aborted signal synthesizes a `cancelled` finish without sending anything.
- **`onTrace` / `envFilter` / `traceContext` / `onAuthRequired`** hooks for observability and auth retry.

## API

See [`src/index.ts`](https://github.com/millionco/use-local-agent/blob/main/packages/use-local-agent/src/index.ts) for the full public surface — `LocalAgent`, `AgentEvent`, `AgentAdapter`, all error types, and every option on `LocalAgentConnectOptions`.

## Resources & Contributing Back

Looking to contribute back? Check out the [Contributing Guide](https://github.com/millionco/use-local-agent/blob/main/CONTRIBUTING.md).

Find a bug? Head over to our [issue tracker](https://github.com/millionco/use-local-agent/issues) and we'll do our best to help. We love pull requests, too!

[**→ Start contributing on GitHub**](https://github.com/millionco/use-local-agent/blob/main/CONTRIBUTING.md)

### License

use-local-agent is MIT-licensed open-source software.
