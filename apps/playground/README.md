# `@use-local-agent/playground`

Local web playground for the `use-local-agent` library.

```bash
pnpm install
pnpm --filter @use-local-agent/playground dev   # vite dev server
pnpm --filter @use-local-agent/playground test  # playwright (node + browser)
```

## What it does

`apps/playground/src/server.ts` exposes a WebSocket bridge at `/agent` that
connects to a deterministic local agent fixture (`src/echo-agent.mjs`).

`echo-agent.mjs` is a tiny ACP agent built on top of
`@agentclientprotocol/sdk`. It exists for two reasons:

1. To provide a real subprocess for the Playwright e2e tests in
   `tests/spawn.node.spec.ts` to drive — exercising the entire
   stdio / NDJSON pipeline.
2. To let the browser playground talk to a real ACP agent without requiring
   a heavy LLM-backed CLI.

## Echo agent commands

The bundled agent recognizes the following inputs:

| Prompt        | Behavior                                                               |
| ------------- | ---------------------------------------------------------------------- |
| `ping`        | streams `pong`                                                         |
| `/tool`       | emits a `tool_call` then a `tool_call_update` (status `completed`)     |
| `/cancel`     | waits for `session/cancel` and resolves with `stopReason: "cancelled"` |
| `/usage`      | emits a `usage_update` notification                                    |
| `/auth`       | rejects with JSON-RPC `-32000` (auth_required)                         |
| `/die`        | emits one chunk and then exits the process to simulate a crash         |
| anything else | echoes the prompt back as text deltas                                  |

## Wiring optional capabilities

The wrapper only advertises optional capabilities when the host provides
handlers for them. Two examples:

### Filesystem

```ts
const agent = await LocalAgent.connect("claude", {
  fileSystem: {
    readTextFile: async ({ path, line, limit }) => {
      const content = await readFile(path, "utf-8");
      return { content };
    },
    writeTextFile: async ({ path, content }) => {
      await writeFile(path, content);
      return {};
    },
  },
});
```

### Terminal (`terminal/*`)

Pass `terminal: TerminalHandlers` to `LocalAgent.connect` to advertise
`clientCapabilities.terminal = true` and forward the agent's
`terminal/{create,output,wait_for_exit,kill,release}` calls. Always pair
`createTerminal` with a deterministic `releaseTerminal` to free resources.

```ts
const agent = await LocalAgent.connect("codex", {
  terminal: {
    createTerminal: async (params) => myShell.create(params),
    terminalOutput: async (params) => myShell.output(params),
    releaseTerminal: async (params) => myShell.release(params),
    waitForTerminalExit: async (params) => myShell.wait(params),
    killTerminal: async (params) => myShell.kill(params),
  },
});
```

### Additional workspace directories

When the agent advertises
`sessionCapabilities.additionalDirectories`, expand the session's
filesystem scope (e.g., monorepo siblings) without changing `cwd`:

```ts
await agent.createSession({
  cwd: "/repo/apps/web",
  additionalDirectories: ["/repo/packages/shared"],
});
```

Paths must be absolute; relative paths throw `AgentStreamError`.

## Tests

- `tests/spawn.node.spec.ts` — real-subprocess e2e against `echo-agent.mjs`
  (covers initialize, streaming, tool calls, usage, auth_required,
  cancellation, mid-stream crashes).
- `tests/playground.browser.spec.ts` — full browser flow over WebSocket.

Run:

```bash
pnpm --filter @use-local-agent/playground exec playwright test --project=node
pnpm --filter @use-local-agent/playground exec playwright test --project=chromium
```
