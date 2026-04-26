# use-local-agent

[![version](https://img.shields.io/npm/v/use-local-agent?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/use-local-agent)
[![downloads](https://img.shields.io/npm/dt/use-local-agent.svg?style=flat&colorA=000000&colorB=000000)](https://npmjs.com/package/use-local-agent)

An API for accessing any locally-installed coding agent

A [Vercel AI SDK](https://ai-sdk.dev) provider that runs Claude Code, Codex, Cursor, GitHub Copilot, Gemini, OpenCode, Factory Droid, or Pi as a subprocess and streams over the [Agent Client Protocol](https://agentclientprotocol.com). No API keys, no hosted billing.

## Install

```bash
npm install use-local-agent ai
```

The user also needs the agent CLI installed locally (e.g. `npm install -g @anthropic-ai/claude-code`). Claude Code and Codex additionally need a small ACP shim:

```bash
npm install @agentclientprotocol/claude-agent-acp   # Claude Code
npm install @zed-industries/codex-acp                # Codex
```

## Usage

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

Pass settings inline at the call site, or build a pre-configured provider with `createLocalAgentProvider`:

```ts
import { generateText } from "ai";
import { localAgent } from "use-local-agent";

const { text } = await generateText({
  model: localAgent("codex", {
    cwd: "/Users/me/project",
    permission: "auto-allow",
    mcpServers: [
      {
        type: "stdio",
        name: "filesystem",
        command: "npx",
        args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"],
      },
    ],
  }),
  prompt: "Summarize README.md in three bullets",
});
```

| Setting | Effect |
| --- | --- |
| `cwd` | Working directory the agent operates in. |
| `permission` | `"auto-allow"` (default) / `"auto-allow-once"` / `"auto-reject"` / `"stream"`. |
| `mcpServers` | MCP server configs the agent connects to for extra tools. |
| `additionalDirectories` | Extra absolute paths the agent can read/write. |
| `systemPrompt` | Prepended to user prompts. |
| `inactivityTimeoutMs` | Kill the turn if the agent goes silent (default 3 min). |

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

For a custom ACP-speaking subprocess, use `localAgent.fromAdapter(...)`.

## Stateful sessions

`streamText` is one-shot. For multi-turn sessions, human-in-the-loop permission prompts, slash commands, or session resume, drop down to `LocalAgent`:

```ts
import { LocalAgent } from "use-local-agent";

await using agent = await LocalAgent.connect("codex", { permission: "stream" });
const sessionId = await agent.createSession();

await agent.prompt(sessionId, { prompt: "list TODOs" });
await agent.prompt(sessionId, { command: { name: "web", input: "..." } });
```

See [`src/index.ts`](https://github.com/millionco/use-local-agent/blob/main/packages/use-local-agent/src/index.ts) for the full API.

## Contributing

[Contributing Guide](https://github.com/millionco/use-local-agent/blob/main/CONTRIBUTING.md) · [Issues](https://github.com/millionco/use-local-agent/issues)

### License

MIT
