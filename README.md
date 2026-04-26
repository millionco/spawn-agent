# use-local-agent

[![version](https://img.shields.io/npm/v/use-local-agent?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/use-local-agent)
[![downloads](https://img.shields.io/npm/dt/use-local-agent.svg?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/use-local-agent)

An API for accessing any locally-installed coding agent

How? `use-local-agent` is a [Vercel AI SDK](https://ai-sdk.dev) provider that spawns Claude Code, Codex, Cursor, GitHub Copilot, Gemini, OpenCode, Factory Droid, or Pi as a subprocess and streams prompts, tool calls, and permissions over the [Agent Client Protocol](https://agentclientprotocol.com).

You bring the prompt — your user's existing CLI does the work. No API keys, no hosted billing, no rate limits beyond what their agent already enforces.

## Install

```bash
npm install use-local-agent
```

`use-local-agent` re-exports `streamText`, `generateText`, `streamObject`, and `generateObject` from the [Vercel AI SDK](https://ai-sdk.dev), so you don't need to install `ai` separately. (If you already depend on `ai` directly, that works too — they're the same functions.)

The user also needs the actual agent CLI installed locally — e.g. `npm install -g @anthropic-ai/claude-code` for Claude, or `brew install codex` for Codex. Native ACP CLIs (Cursor, Copilot, Gemini, OpenCode, Droid, Pi) work out of the box; Claude Code and Codex need a small ACP shim:

```bash
npm install @agentclientprotocol/claude-agent-acp   # Claude Code
npm install @zed-industries/codex-acp                # Codex
```

## Usage

```ts
import { streamText, localAgent } from "use-local-agent";

const { textStream } = streamText({
  model: localAgent("claude"),
  prompt: "Refactor src/auth.ts to use the new session API",
});

for await (const chunk of textStream) {
  process.stdout.write(chunk);
}
```

Or non-streaming, with options passed inline at the call site:

```ts
import { generateText, localAgent } from "use-local-agent";

const { text, finishReason } = await generateText({
  model: localAgent("codex", {
    cwd: "/Users/me/project",
    permission: "auto-allow",
    inactivityTimeoutMs: 5 * 60 * 1000,
    onTrace: (direction, payload) => console.log(direction, payload),
  }),
  prompt: "Summarize README.md in three bullets",
});
```

The provider implements `LanguageModelV3` so every AI SDK feature works — message arrays, abort signals, `includeRawChunks`, multi-modal user input (image / audio file parts), reasoning content, and tool-call streaming.

If you'd rather not get `ai` from us — e.g. you already have a pinned version — import it yourself; nothing about the model changes:

```ts
import { streamText } from "ai";
import { localAgent } from "use-local-agent";
```

## Configuration

Pass settings as the second argument, or build a pre-configured provider for repeated use:

```ts
import { streamText, createLocalAgentProvider } from "use-local-agent";

const provider = createLocalAgentProvider({
  cwd: process.cwd(),
  permission: "auto-allow",
  inactivityTimeoutMs: 5 * 60 * 1000,
});

streamText({ model: provider("claude"), prompt: "..." });
streamText({ model: provider("codex"), prompt: "..." });
```

| Setting | Effect |
| --- | --- |
| `cwd` | Working directory the agent will operate in. |
| `permission` | `"auto-allow"` (default) / `"auto-allow-once"` / `"auto-reject"` / `"stream"`. Stream mode surfaces permission prompts via `LocalAgent` (see Advanced). |
| `mcpServers` | Array of MCP server configs the agent should connect to for extra tools. |
| `additionalDirectories` | Extra absolute paths the agent is allowed to read/write. |
| `systemPrompt` | Prepended to user prompts (or merged with system messages from the AI SDK prompt array). |
| `inactivityTimeoutMs` | Kill the turn if the agent goes silent (default 3 min). |
| `onTrace` / `onStderr` | Observe the JSON-RPC wire and stderr without parsing logs. |
| `envFilter` | Scrub the env before passing it to the child process. |
| `traceContext` | Forward W3C `traceparent` / `tracestate` / `baggage` into request `_meta`. |
| `onAuthRequired` | Hook called on `auth_required`; return a method id to retry after `authenticate`. |

## MCP servers

Give the agent extra tools by wiring up MCP servers — the agent calls them internally and the results flow back through `streamText` as `tool-call` parts:

```ts
import { streamText, localAgent } from "use-local-agent";

streamText({
  model: localAgent("claude", {
    mcpServers: [
      {
        type: "stdio",
        name: "filesystem",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
      },
    ],
  }),
  prompt: "List files in /tmp and tell me which are stale",
});
```

## Multi-modal input

Image and audio parts in the AI SDK prompt are forwarded to ACP as `image` / `audio` content blocks (when the agent advertises the matching `promptCapabilities`):

```ts
import { streamText, localAgent } from "use-local-agent";

streamText({
  model: localAgent("claude"),
  messages: [
    {
      role: "user",
      content: [
        { type: "text", text: "What's in this screenshot?" },
        { type: "file", data: pngBytes, mediaType: "image/png" },
      ],
    },
  ],
});
```

## Detect installed agents

```ts
import { detectAvailableAgents, toAgentDisplayName } from "use-local-agent";

console.log(detectAvailableAgents().map(toAgentDisplayName));
// ["Claude Code", "Codex", "Cursor Agent", ...]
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

## Custom adapter

Wire up any ACP-speaking subprocess that isn't built in:

```ts
import { streamText, localAgent } from "use-local-agent";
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

When you need ACP semantics that don't fit a single `streamText` call — multi-turn sessions on one subprocess, human-in-the-loop permission gating, slash commands, session resume, terminal handlers — drop down to the `LocalAgent` API:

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

`use-local-agent` is built for unattended production use — long-lived servers spawning hundreds of agent turns. The wrapper hardens every subprocess interaction:

- Spawn race detection, initialize fast-fail (no waiting full timeout when a child crashes early), real SIGKILL escalation on dispose.
- Bounded buffers everywhere (pre-prompt notifications, stderr line buffer, `runCommand` stdout/stderr) so a misbehaving agent can't OOM the host.
- EPIPE-safe stdin writes (`AgentStdinClosedError`) and stdout-noise tolerance (banner lines routed to `onStderr` instead of crashing init).
- Inactivity watchdog that pauses while a permission prompt is open.
- Typed errors with `_tag` discriminators: `AgentSpawnError`, `AgentInitTimeoutError`, `AgentConnectionClosedError`, `AgentUnauthenticatedError`, `AgentUsageLimitError`, `AgentCancelledError`, `AgentInactivityError`, `AgentStdinClosedError`, `InvalidPromptContentError`, `CapabilityNotSupportedError`, `ProtocolVersionMismatchError`.

## API

See [`src/index.ts`](https://github.com/millionco/use-local-agent/blob/main/packages/use-local-agent/src/index.ts) for the full public surface.

## Resources & Contributing Back

Looking to contribute back? Check out the [Contributing Guide](https://github.com/millionco/use-local-agent/blob/main/CONTRIBUTING.md).

Find a bug? Head over to our [issue tracker](https://github.com/millionco/use-local-agent/issues) and we'll do our best to help. We love pull requests, too!

[**→ Start contributing on GitHub**](https://github.com/millionco/use-local-agent/blob/main/CONTRIBUTING.md)

### License

use-local-agent is MIT-licensed open-source software.
