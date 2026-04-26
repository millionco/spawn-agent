# ACP sessions and lifecycle

This page describes the operational path from process launch to session cleanup.

## Lifecycle overview

```text
Client launches or connects to agent transport
  -> initialize
  -> authenticate if needed
  -> session/new, session/load, or session/resume
  -> one or more session/prompt turns
  -> optional session/cancel during a turn
  -> optional session/close when done
```

Baseline agent support is:

- `session/new`
- `session/prompt`
- `session/cancel`
- `session/update`

Other session lifecycle methods are capability-gated.

References:

- `agent-client-protocol/src/agent.rs`
- `agent-client-protocol/src/client.rs`
- Upstream docs:
  - `docs/protocol/session-setup.mdx`
  - `docs/protocol/session-list.mdx`
  - `docs/protocol/prompt-turn.mdx`
  - `docs/protocol/session-modes.mdx`
  - `docs/protocol/session-config-options.mdx`

## Initialize first

`initialize` establishes the negotiated protocol version and feature surface.

Important lifecycle implications:

- If the agent returns a protocol version the client does not support, the client should disconnect.
- The agent advertises whether `session/load`, `session/list`, `session/resume`, and `session/close` are available.
- The agent advertises prompt and MCP capabilities that constrain later session requests.
- The agent can return auth methods. Session creation may fail with `auth_required` until the client authenticates.

## Authentication

Authentication is not a separate transport layer in the schema. It is an ACP method:

1. Agent advertises `authMethods` in `InitializeResponse`.
2. Client calls `authenticate` with a `methodId`.
3. Agent returns an empty successful response, or an error.
4. Client retries session setup.

Stable behavior:

- `AuthMethod::Agent` means the agent handles authentication itself.
- `session/new` can return `auth_required` (`-32000`) if auth is needed.

Unstable behavior:

- `unstable_auth_methods` adds env-var and terminal auth.
- `unstable_logout` adds `logout`, which affects future sessions but does not define guaranteed behavior for already-running sessions.

## Session setup methods

### `session/new`

Creates a new independent conversation context.

Request highlights:

- `cwd`: working directory. The protocol docs and comments state it must be absolute.
- `mcpServers`: MCP server configs to connect to for the session.
- `additionalDirectories`: unstable extra workspace roots, each absolute.

Response highlights:

- `sessionId`: identifier for future calls.
- Optional initial mode state.
- Optional initial config options.
- Optional unstable model state.

### `session/load`

Loads an existing session and replays its history to the client.

Important distinction:

- `session/load` restores a session and streams the full existing conversation history back through `session/update`.
- It is only available if top-level `agentCapabilities.loadSession` is true.

### `session/resume`

Resumes an existing session without replaying message history.

Important distinction:

- `session/resume` is for reconnecting or continuing when the client does not need prior messages.
- It is available only if `agentCapabilities.sessionCapabilities.resume` is present.
- It was recently stabilized upstream.

### `session/list`

Lists known sessions with optional filtering and pagination.

Request highlights:

- Optional `cwd` filter.
- Optional cursor.
- Unstable additional-directory filter.

Response highlights:

- `sessions`: session metadata list.
- `nextCursor`: pass to the next request to fetch more results.

`SessionInfo` contains:

- `sessionId`
- `cwd`
- optional `title`
- optional `updatedAt`
- optional unstable `additionalDirectories`

### `session/fork` (unstable)

Creates a new session based on an existing one.

Intended use:

- Create derived contexts such as summaries or experiments without mutating the original session history.

Only use when the unstable session fork capability is enabled.

### `session/close`

Closes an active session.

Required behavior when supported:

- Agent must cancel ongoing work related to the session as if `session/cancel` was called.
- Agent must free resources associated with the session.

It is available only if `agentCapabilities.sessionCapabilities.close` is present.

## Prompt turns

`session/prompt` starts a turn. It is not just a single model call; it is the umbrella request for the whole agent loop:

1. Client sends user content blocks.
2. Agent streams output through `session/update`.
3. Agent reports tool calls and tool-call updates.
4. Agent can request permissions from the client.
5. Agent may use client-provided filesystem or terminal methods.
6. Agent returns `PromptResponse`.

`PromptResponse.stopReason` can be:

| Stop reason         | Meaning                                                                                         |
| ------------------- | ----------------------------------------------------------------------------------------------- |
| `end_turn`          | The turn ended successfully.                                                                    |
| `max_tokens`        | The agent hit the maximum token budget.                                                         |
| `max_turn_requests` | The agent hit the maximum number of allowed requests in the turn.                               |
| `refusal`           | The agent refused. UI should account for the rejected user prompt not being included next time. |
| `cancelled`         | The client cancelled via `session/cancel`.                                                      |

Unstable additions:

- `userMessageId` with `unstable_message_id`.
- `usage` with `unstable_session_usage`.

## `session/update` state surface

Agents stream session state to clients with `session/update`.

Important update classes:

- User/agent/thought content chunks.
- Tool call creation and updates.
- Plans.
- Available commands.
- Current mode updates.
- Configuration option updates.
- Session info updates.
- Usage updates (unstable).

The update stream is append/replace depending on variant:

- Content chunks are streamed.
- Tool call updates patch known tool-call fields.
- Tool-call `content` and `locations` collections replace previous collections.
- Plan updates replace the entire plan.
- Config option updates replace the full option list.
- Session info updates are partial and use absent/null/value semantics.

## Cancellation during prompt turns

`session/cancel` is a notification, not a request.

Agent obligations:

- Stop language model requests as soon as possible.
- Abort tool call invocations in progress.
- Send pending final updates if needed.
- Resolve the original `session/prompt` with `stopReason: "cancelled"`.

Client obligations:

- Continue accepting final `session/update` notifications after sending cancellation.
- Respond to pending `session/request_permission` requests with `outcome: "cancelled"`.

The separate `$/cancel_request` mechanism is unstable and protocol-level. Do not confuse it with stable prompt-turn cancellation.

## Modes

Session modes let agents expose operating modes such as "ask", "architect", or "code".

State shape:

- `currentModeId`
- `availableModes`

Clients can call `session/set_mode` with one of the advertised mode IDs. Agents can also change mode autonomously and send `current_mode_update`.

Limitations:

- Mode semantics are agent-defined.
- Clients should treat modes as UX and behavior hints, not as a security boundary.

## Config options

Session config options expose per-session controls such as model selection or thought level.

Stable shape:

- `select` options with current value and allowed values.
- Optional categories:
  - `mode`
  - `model`
  - `thought_level`
  - custom/unknown strings

Unstable shape:

- Boolean options with `unstable_boolean_config`.

Setting behavior:

- Client calls `session/set_config_option`.
- Agent returns the full updated config option list.
- Agent can also stream full option-list replacements through `config_option_update`.

## Session info updates

`SessionInfoUpdate` lets an agent update:

- `title`
- `updatedAt`

It uses `MaybeUndefined` semantics:

- Absent field: no change.
- `null`: clear the field.
- Value: set the field.

This matters for clients that cache session metadata.

## MCP servers and workspace scope

`session/new`, `session/load`, `session/resume`, and unstable `session/fork` can carry MCP server configurations.

MCP limitations:

- Stdio MCP is baseline.
- HTTP and SSE require `mcpCapabilities.http` or `mcpCapabilities.sse`.
- Server environment variables and headers may contain secrets. Clients and docs should avoid logging them.

Workspace scope:

- `cwd` is the primary session root and must be absolute.
- `additionalDirectories` is unstable and must be treated as a complete extra-root set when present.

## Lifecycle quick reference

| Need                         | Method                      | Capability gate                      |
| ---------------------------- | --------------------------- | ------------------------------------ |
| Start a new session          | `session/new`               | Baseline                             |
| Continue with history replay | `session/load`              | `loadSession`                        |
| Continue without replay      | `session/resume`            | `sessionCapabilities.resume`         |
| Enumerate sessions           | `session/list`              | `sessionCapabilities.list`           |
| Close and free resources     | `session/close`             | `sessionCapabilities.close`          |
| Cancel active prompt turn    | `session/cancel`            | Baseline                             |
| Switch mode                  | `session/set_mode`          | Modes advertised in session response |
| Set config option            | `session/set_config_option` | Config options advertised            |

## References

- Source:
  - `agent-client-protocol/src/agent.rs`
  - `agent-client-protocol/src/client.rs`
  - `agent-client-protocol/src/serde_util.rs`
- Protocol docs:
  - <https://agentclientprotocol.com/protocol/session-setup>
  - <https://agentclientprotocol.com/protocol/session-list>
  - <https://agentclientprotocol.com/protocol/prompt-turn>
  - <https://agentclientprotocol.com/protocol/session-modes>
  - <https://agentclientprotocol.com/protocol/session-config-options>
- RFDs:
  - `docs/rfds/session-list.mdx`
  - `docs/rfds/session-info-update.mdx`
  - `docs/rfds/session-config-options.mdx`
  - `docs/rfds/session-resume.mdx`
  - `docs/rfds/session-close.mdx`
  - `docs/rfds/session-fork.mdx`
