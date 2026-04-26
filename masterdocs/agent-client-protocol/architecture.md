# ACP architecture

## Core model

ACP standardizes a bidirectional relationship between:

- **Client**: an editor, IDE, app, or library that owns the user interface, workspace, files, terminal UI, permission prompts, and process lifecycle.
- **Agent**: an AI coding system that receives user turns, talks to models/tools, reports progress, and optionally asks the client for environment access.

The upstream Rust SDK describes this as a symmetric design:

- Agent builders implement the agent-side trait and get a connection object that can call client-side methods.
- Client builders implement the client-side trait and get a connection object that can call agent-side methods.

This symmetry matters because ACP is not a simple "client sends prompt, server returns text" API. During one prompt turn, the agent may stream updates, ask permission, request file reads, create terminals, and then finally answer the original `session/prompt` request.

References:

- Upstream Rust crate overview: [`src/lib.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/lib.rs)
- Agent-side schema: [`src/agent.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/agent.rs)
- Client-side schema: [`src/client.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/client.rs)
- Protocol overview: [`docs/protocol/overview.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/overview.mdx)

## Transport model

ACP is JSON-RPC 2.0 over any bidirectional stream. The common production shape is:

1. The client launches an agent subprocess.
2. The subprocess speaks JSON-RPC over stdin/stdout.
3. Stderr remains implementation-specific diagnostic output.
4. Either side may send requests or notifications, depending on the method.

The Rust schema crate is intentionally transport-agnostic. Transport-specific behavior, such as subprocess launch, stdio framing, logging, and process failure handling, belongs to client/agent implementations.

There is active design work for additional transports:

- Streamable HTTP and WebSocket transport RFD: [`docs/rfds/streamable-http-websocket-transport.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/streamable-http-websocket-transport.mdx)
- Recent transport RFD revision PR: [#1064](https://github.com/agentclientprotocol/agent-client-protocol/pull/1064)

## Responsibilities by side

### Client responsibilities

The client is responsible for:

- Launching or connecting to the agent.
- Sending `initialize` with protocol version and client capabilities.
- Handling authentication flow if the agent advertises auth methods or returns `auth_required`.
- Creating/loading/resuming sessions.
- Sending prompt turns.
- Rendering `session/update` notifications.
- Deciding whether to expose filesystem and terminal capabilities.
- Mediating permission requests and user approval.
- Cancelling prompt turns when requested by the user.

The client may deliberately not expose filesystem or terminal access. ACP makes these capabilities explicit so an agent can adapt instead of assuming access.

### Agent responsibilities

The agent is responsible for:

- Responding to `initialize` with protocol version, capabilities, implementation info, and auth methods.
- Creating and tracking sessions.
- Processing prompt turns.
- Streaming updates during prompt execution.
- Respecting cancellation and session close semantics.
- Requesting permission before sensitive actions when its own policy requires it.
- Using client filesystem, terminal, and elicitation features only when advertised.
- Handling unknown or future protocol values gracefully.

## Session-centric design

Most ACP operations are scoped by `sessionId`. A session represents an independent conversation context with its own state, history, workspace, MCP servers, active mode/configuration, and in-flight work.

Important session concepts:

- `session/new` creates a fresh conversation.
- `session/load` restores a previous conversation and replays history through updates.
- `session/resume` reconnects to a previous conversation without replaying history.
- `session/list` enumerates saved/known sessions.
- `session/close` cancels active work and releases session resources.

References:

- Session setup docs: [`docs/protocol/session-setup.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/session-setup.mdx)
- Session list docs: [`docs/protocol/session-list.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/session-list.mdx)
- Session modes docs: [`docs/protocol/session-modes.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/session-modes.mdx)

## How this maps to `use-local-agent`

This repository is a TypeScript client-side wrapper around local ACP agents.

Concept mapping:

| ACP concept             | `use-local-agent` concept                                 | Source                                                                                                                                                    |
| ----------------------- | --------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Agent subprocess        | Adapter resolution and connection                         | [`packages/use-local-agent/src/adapter.ts`](../../packages/use-local-agent/src/adapter.ts), [`connect.ts`](../../packages/use-local-agent/src/connect.ts) |
| Client-side ACP wrapper | `LocalAgent`                                              | [`local-agent.ts`](../../packages/use-local-agent/src/local-agent.ts)                                                                                     |
| Session ID              | Branded `SessionId` string                                | [`types.ts`](../../packages/use-local-agent/src/types.ts)                                                                                                 |
| Prompt turn stream      | `AgentStream` and `AgentEvent`                            | [`types.ts`](../../packages/use-local-agent/src/types.ts)                                                                                                 |
| Permission handling     | `PermissionPolicy`, `PendingPermission`                   | [`permission.ts`](../../packages/use-local-agent/src/permission.ts), [`types.ts`](../../packages/use-local-agent/src/types.ts)                            |
| Agent launch variants   | Built-in adapters for Claude, Codex, Cursor, Gemini, etc. | [`packages/use-local-agent/src/adapters`](../../packages/use-local-agent/src/adapters)                                                                    |

`LocalAgent.connect` is the high-level entry point. It resolves an adapter, launches/connects to an ACP-compatible command, initializes the protocol, records capabilities, and installs dispatcher handlers for updates and permission requests.

`LocalAgent` is the long-lived connection shape for multiple sessions and turns. For one-shot prompt execution, use the AI SDK provider (`streamText({ model: localAgent('claude'), prompt: '...' })`).

References:

- Package README: [`packages/use-local-agent/README.md`](../../packages/use-local-agent/README.md)
- Public exports: [`packages/use-local-agent/src/index.ts`](../../packages/use-local-agent/src/index.ts)
- Core client implementation: [`packages/use-local-agent/src/local-agent.ts`](../../packages/use-local-agent/src/local-agent.ts)

## Design implications for implementers

1. **Do not assume synchronous request/response only.** Prompt turns are long-lived requests with side-channel notifications and nested agent-to-client requests.
2. **Capabilities are part of correctness.** Filesystem, terminal, prompt content, MCP transports, session lifecycle methods, and unstable features are all negotiated.
3. **Transport and protocol are separate.** A subprocess crash is not a JSON-RPC error. A JSON-RPC error is not necessarily a process failure.
4. **Sessions are durable protocol objects.** Treat `sessionId` as the primary routing key for updates, permissions, filesystem access, terminal access, and cancellation.
5. **The schema is intentionally forward-compatible.** Unknown values, extension methods, `_meta`, and tolerant deserialization are core to ecosystem evolution.
