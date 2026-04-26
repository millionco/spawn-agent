# Agent-side methods

This page describes requests and notifications the **agent** receives. In upstream source, these are modeled by `ClientRequest`, `AgentResponse`, and `ClientNotification` in `src/agent.rs`.

Method constants are grouped in `AGENT_METHOD_NAMES`.

References:

- Source: [`src/agent.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/agent.rs)
- Docs: [Initialization](https://agentclientprotocol.com/protocol/initialization), [Session setup](https://agentclientprotocol.com/protocol/session-setup), [Prompt turn](https://agentclientprotocol.com/protocol/prompt-turn), [Session modes](https://agentclientprotocol.com/protocol/session-modes), [Session config options](https://agentclientprotocol.com/protocol/session-config-options)
- Schema: [`schema/schema.json`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/schema.json)

## Stable baseline methods

### `initialize`

Purpose: establish the connection, negotiate protocol version, exchange capabilities, exchange implementation info, and advertise authentication methods.

Request highlights:

- `protocolVersion`: latest version supported by the client.
- `clientCapabilities`: what the client can handle, such as filesystem and terminal operations.
- `clientInfo`: optional today; upstream notes it may become required later.
- `_meta`: reserved extension metadata.

Response highlights:

- `protocolVersion`: the client's version if supported, otherwise the latest version supported by the agent. The client should disconnect if it cannot support this returned version.
- `agentCapabilities`: optional method and prompt/MCP/session capabilities.
- `authMethods`: methods the client may use with `authenticate`.
- `agentInfo`: optional today; upstream notes it may become required later.

Limitations:

- Initialization does not itself authenticate.
- A successful initialize response does not imply all methods are available; optional methods must still be capability-gated.

## `authenticate`

Purpose: let the client choose one auth method from the `authMethods` advertised by `initialize`.

Request:

- `methodId`: must identify a method from `InitializeResponse.authMethods`.

Response:

- Empty object plus optional `_meta`.

Failure modes:

- If auth fails, the method should return an error.
- If a client skips required authentication, `session/new` may return `auth_required` (`-32000`).

Auth method shapes:

- Stable: `agent`, represented by `AuthMethodAgent`.
- Backward compatibility: no `type` field is interpreted as `agent`.
- Unstable: `env_var` and `terminal`, behind `unstable_auth_methods`.

## `session/new`

Purpose: create a new independent conversation session.

Request:

- `cwd`: working directory for the session. The docs specify an absolute path.
- `mcpServers`: MCP servers to connect to for this session.
- Unstable `additionalDirectories`: extra absolute workspace roots.

Response:

- `sessionId`: required unique identifier.
- Optional initial `modes`: current mode and available modes.
- Optional initial `configOptions`.
- Unstable initial `models`.

Agent obligations:

- Create a session context.
- Connect to requested MCP servers it supports.
- Return a session id for all future calls.

Failure modes:

- `auth_required` when authentication is required before creating sessions.
- Method/invalid params errors for unsupported or malformed setup.

## `session/load`

Purpose: load an existing session and stream prior conversation history back to the client.

Availability:

- Only when the top-level agent capability `loadSession` is true.

Request:

- `sessionId`: session to load.
- `cwd`: working directory.
- `mcpServers`: MCP servers for the loaded session.
- Unstable `additionalDirectories`.

Response:

- Optional initial modes/config options/models.

Agent obligations:

- Restore the session context.
- Connect requested MCP servers.
- Stream the entire conversation history back through `session/update` notifications.

Difference from `session/resume`:

- `load` replays history; `resume` does not.

## `session/list`

Purpose: list sessions known to the agent.

Availability:

- Only when `agentCapabilities.sessionCapabilities.list` is present.

Request:

- Optional `cwd` filter.
- Optional cursor for pagination.
- Unstable `additionalDirectories` filter.

Response:

- `sessions`: array of `SessionInfo`.
- Optional `nextCursor`.

Session info includes:

- `sessionId`
- `cwd`
- Optional `title`
- Optional `updatedAt`
- Unstable `additionalDirectories`

Limitations:

- Cursor values are opaque.
- The additional-directory filter applies only when the field is present and non-empty.

## `session/resume`

Purpose: resume an existing session without replaying previous messages.

Availability:

- Only when `agentCapabilities.sessionCapabilities.resume` is present.

Request:

- `sessionId`
- `cwd`
- `mcpServers`
- Unstable `additionalDirectories`

Response:

- Optional initial modes/config options/models.

Difference from `session/load`:

- `resume` continues a known session but does not stream full history back to the client.

## `session/close`

Purpose: close an active session and free associated resources.

Availability:

- Only when `agentCapabilities.sessionCapabilities.close` is present.

Request:

- `sessionId`

Response:

- Empty object plus optional `_meta`.

Agent obligations:

- Cancel ongoing work for that session as if `session/cancel` were received.
- Free resources associated with the session.

Limitations:

- This is a session lifecycle method, not just a UI hide action.
- If unsupported, clients must not rely on it for cleanup.

## `session/set_mode`

Purpose: change the active session mode.

Request:

- `sessionId`
- `modeId`: must be one of the modes previously advertised in `SessionModeState`.

Response:

- Empty object plus optional `_meta`.

Notes:

- Modes are agent-defined, for example ask/code/architect modes.
- The method may be called while idle or while generating.
- Agents may also change mode autonomously and notify the client with `current_mode_update`.

## `session/set_config_option`

Purpose: set one session configuration option.

Request:

- `sessionId`
- `configId`
- `value`

Stable value shape:

- `value` is a `SessionConfigValueId`, used by select/dropdown options.

Unstable boolean value shape:

- With `unstable_boolean_config`, the request flattens a discriminator:
  - Boolean: `{ "type": "boolean", "value": true }`
  - Value id fallback: `{ "value": "model-1" }`
- Missing `type` is backwards-compatible and means value-id.

Response:

- The full current `configOptions` list.

Important behavior:

- The response is a replacement snapshot of all configuration options, not a patch.

## `session/prompt`

Purpose: send a user turn to the agent and wait for the final stop reason while streaming output via `session/update`.

Request:

- `sessionId`
- `prompt`: array of content blocks.
- Unstable `messageId`.
- `_meta`

Prompt content baseline:

- Agents must support text blocks.
- Agents must support resource links.

Capability-gated prompt content:

- Images require `promptCapabilities.image`.
- Audio requires `promptCapabilities.audio`.
- Embedded resources require `promptCapabilities.embeddedContext`.

Response:

- `stopReason`: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal`, or `cancelled`.
- Unstable `userMessageId`.
- Unstable `usage`.

Agent obligations during prompt:

- Stream user/agent/thought chunks, tool calls, plans, config updates, and other progress through client-side `session/update` notifications.
- Request permission from the client when needed.
- Return only once the prompt turn reaches a stop reason.

Cancellation:

- If the client sends `session/cancel`, the agent should stop LLM calls and tool calls as soon as possible, send any pending updates, and return `stopReason: "cancelled"`.

## `session/cancel`

Purpose: notification from client to agent to cancel an ongoing prompt turn for a session.

Shape:

- `sessionId`

Notification semantics:

- It has no JSON-RPC response because notifications do not receive responses.
- The confirmation path is the original `session/prompt` response with `stopReason: "cancelled"`.

Agent guidance:

- Stop all language model requests as soon as possible.
- Abort in-progress tool calls.
- Flush any final updates.
- Convert lower-level cancellation exceptions into the semantic cancelled stop reason.

## Unstable provider methods

Feature gate: `unstable_llm_providers`.

### `providers/list`

Lists configurable LLM providers.

Response contains `ProviderInfo`:

- `id`
- `supported` protocols: `anthropic`, `openai`, `azure`, `vertex`, `bedrock`, or custom string.
- `required`: if true, clients should not call `providers/disable`.
- `current`: current non-secret config, or null/missing for disabled.

### `providers/set`

Replaces the full configuration for a provider id.

Request:

- `id`
- `apiType`
- `baseUrl`
- `headers`: may include authorization or routing headers.

Security note:

- Headers can be secret-bearing. Implementations must treat them as sensitive even though the schema does not tag individual values as secret.

### `providers/disable`

Disables a provider id.

Limitation:

- Clients must avoid disabling providers whose `ProviderInfo.required` is true.

## Unstable auth/logout method

Feature gate: `unstable_logout`.

### `logout`

Terminates the current authenticated state.

Important caveat:

- After logout, new sessions require authentication.
- There is no guarantee about already running sessions.

## Unstable session methods

### `session/fork`

Feature gate: `unstable_session_fork`.

Creates a new session based on the context of an existing session. Intended for workflows such as generating summaries or alternate branches without modifying the original.

### `session/set_model`

Feature gate: `unstable_session_model`.

Changes the active selectable model for a session. Models are represented by `ModelId` and `ModelInfo`.

## Unstable NES methods

Feature gate: `unstable_nes`.

Methods:

- `nes/start`
- `nes/suggest`
- `nes/close`

Notifications:

- `nes/accept`
- `nes/reject`
- `document/didOpen`
- `document/didChange`
- `document/didClose`
- `document/didSave`
- `document/didFocus`

These are documented in more detail in [unstable drafts and RFDs](unstable-drafts-and-rfds.md).

## Agent-side method checklist

When implementing an ACP agent:

1. Implement baseline `initialize`, `session/new`, `session/prompt`, and `session/cancel`.
2. Return clear capabilities and only expect clients to use optional methods when advertised.
3. Treat authentication as a state machine: initialize can advertise methods; session creation can still fail with `auth_required`.
4. Validate session ids and working directories.
5. Respect prompt content capability boundaries.
6. For cancellation, respond through the original prompt request, not through the cancel notification.
7. Keep unstable features guarded and documented.

