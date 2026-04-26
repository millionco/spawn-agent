# Integration notes for `use-local-agent`

This repository is a TypeScript wrapper around locally installed ACP agents. ACP is
the protocol boundary; `use-local-agent` supplies process launching, JSON-RPC
connection management, session convenience methods, streaming event conversion, and
permission policy handling.

References:

- `packages/use-local-agent/README.md`
- `packages/use-local-agent/src/local-agent.ts`
- `packages/use-local-agent/src/connect.ts`
- `packages/use-local-agent/src/types.ts`
- `packages/use-local-agent/src/stream.ts`
- `packages/use-local-agent/src/permission.ts`
- `packages/use-local-agent/src/adapters/`
- Upstream TypeScript SDK docs: <https://agentclientprotocol.com/libraries/typescript>
- Upstream schema source: <https://github.com/agentclientprotocol/agent-client-protocol>

## ACP package boundary

`packages/use-local-agent/src/types.ts` imports wire types from
`@agentclientprotocol/sdk` and re-exports or wraps them in the public API:

- `StopReason`
- `ToolKind`
- `ToolCallStatus`
- `PlanEntry`
- `ContentBlock`
- `ToolCallLocation`
- `ToolCallContent`
- `SessionUpdate`
- `SessionNotification`
- `RequestPermissionRequest`
- `RequestPermissionResponse`
- `PermissionOption`
- `McpServer`
- `SessionConfigOption`
- `AgentCapabilities`
- `ClientCapabilities`
- `PromptCapabilities`
- `McpCapabilities`
- `SessionCapabilities`
- `Implementation`
- `AuthMethod`
- `AvailableCommand`
- `SessionMode`
- `SessionModeState`

The wrapper's custom public types are mostly ergonomic views:

- `AgentEvent` converts ACP `session/update` notifications and permission requests
  into a user-facing event stream.
- `AgentStream` combines async iteration with a final completion promise.
- `TurnResult` summarizes text, thinking, stop reason, usage, and session id.
- `PromptInput`, `CreateSessionInput`, and `LoadSessionInput` adapt the raw ACP
  request shapes.

## Adapter launch model

ACP assumes a bidirectional transport. `use-local-agent` primarily targets local
subprocess transports:

- Built-in adapters live under `packages/use-local-agent/src/adapters/`.
- Each adapter resolves launch metadata: binary, args, and environment.
- Some tools speak ACP natively; others use ACP shim packages.
- `LocalAgent.connect(adapterOrId, options)` starts the process through `connect`.

Relevant adapter references:

- `adapters/claude.ts`
- `adapters/codex.ts`
- `adapters/cursor.ts`
- `adapters/copilot.ts`
- `adapters/gemini.ts`
- `adapters/opencode.ts`
- `adapters/droid.ts`
- `adapters/pi.ts`

## Connection initialization

`LocalAgent.connect` maps to ACP initialization:

1. Resolve the adapter and launch the process.
2. Build client capabilities from options.
3. Send `initialize` with:
   - ACP protocol version (`ACP_PROTOCOL_VERSION`)
   - `clientCapabilities`
   - `clientInfo`
4. Store:
   - negotiated protocol version
   - `agentCapabilities`
   - `agentInfo`
   - `authMethods`
   - `clientCapabilities`
5. Install handlers for agent-to-client methods.

Important ACP implications:

- If the agent returns an unsupported protocol version, callers should receive a
  protocol mismatch error.
- `authMethods` being present does not mean the wrapper is authenticated; session
  creation can still fail with `auth_required`.
- Missing optional capability fields are equivalent to unsupported/default false.

## Client capabilities exposed by this wrapper

`LocalAgentConnectOptions` includes:

- `fileSystem?: FileSystemHandlers`
- `permission?: PermissionPolicy`
- `mcpServers?: readonly McpServer[]`
- `clientInfo?: LocalAgentClientInfo`
- timeouts and environment options

The wrapper can expose filesystem handlers when supplied:

- `readTextFile(params)`
- `writeTextFile(params)`

ACP requires agents to call filesystem methods only if the corresponding client
capability is advertised. If handlers are not supplied, the wrapper should not
advertise support or should reject unsupported requests consistently.

Terminal methods are not represented in `LocalAgentConnectOptions` in the same way.
If terminal support is added later, it should be all-or-nothing for the ACP
`terminal/*` method family unless the protocol changes.

## Session creation and loading

Public methods map to ACP session methods:

- `createSession(input?)` → `session/new`
- `loadSession(input)` → `session/load`
- Prompting a session → `session/prompt`
- Stream cancellation → `session/cancel`

Session state in `local-agent.ts` tracks:

- session id
- cwd
- MCP servers
- metadata
- system prompt
- pending config options
- mode state
- active stream
- pending permissions
- in-flight tool calls

ACP implications:

- `cwd` should be absolute for protocol correctness.
- MCP servers are passed per session. Stdio MCP is baseline; HTTP/SSE MCP require
  agent capabilities.
- `session/load` may replay old history via `session/update` notifications.
- If `session/resume`, `session/list`, or `session/close` are exposed in the future,
  they must be gated by `agentCapabilities.sessionCapabilities`.

## Prompt streaming and event mapping

ACP `session/prompt` returns only when the prompt turn completes. While it runs, the
agent streams `session/update` notifications. `use-local-agent` converts those into
`AgentEvent` values.

Current mapping in `AgentEvent`:

| ACP update                         | Public event                                |
| ---------------------------------- | ------------------------------------------- |
| `agent_message_chunk`              | `text-delta`                                |
| `agent_thought_chunk`              | `thinking-delta`                            |
| `tool_call`                        | `tool-call`                                 |
| `tool_call_update`                 | `tool-call-update` or `tool-call-cancelled` |
| `plan`                             | `plan`                                      |
| `config_option_update`             | `config-options`                            |
| `available_commands_update`        | `available-commands`                        |
| `current_mode_update`              | `mode-changed`                              |
| `session_info_update`              | `session-info`                              |
| `usage_update`                     | `usage`                                     |
| unknown/forward-compatible updates | `raw`                                       |
| prompt completion                  | `finish`                                    |

This mapping is intentionally forward-compatible: new ACP update variants can pass
through as `raw` until the wrapper adds first-class events.

## Activity and inactivity

`local-agent.ts` defines meaningful activity as:

- agent message chunks
- thought chunks
- tool call creation
- tool call updates
- plan updates

This aligns with user-visible progress. If future ACP updates add significant
progress signals, they should be considered for inactivity timeout reset.

Open upstream issue #554 asks for a turn-complete signal for `session/update`
notifications. If adopted, this wrapper may be able to refine stream finalization
behavior.

## Permissions

ACP permission requests are agent-to-client JSON-RPC requests:

- method: `session/request_permission`
- request includes session id, tool call update, and options
- response includes either `selected` or `cancelled`

`use-local-agent` supports permission policies:

- auto allow
- auto allow once
- auto reject
- stream to user code

For streamed permissions, `AgentEvent` emits `permission-request` with a
`PendingPermission` object. User code must call:

- `respond(optionId)`
- or `cancel()`

ACP cancellation requirement:

- If a prompt turn is cancelled while permission requests are pending, the client
  must answer those requests with `cancelled`.
- Leaving permission JSON-RPC calls unresolved can deadlock the prompt turn.

## Tool calls

The wrapper tracks in-flight tool calls so it can emit useful public events. ACP
details that matter:

- A full `ToolCall` has required id and title.
- Updates are partial.
- Collection fields replace previous collections.
- Defaults may be omitted on the wire.
- Failed or cancelled-like states may be expressed through tool call updates before
  prompt completion.

If the wrapper reconstructs tool call state, it should apply updates using the same
replacement semantics as upstream `ToolCall::update`.

## System prompts

`PromptInput` and session inputs include `systemPrompt`. ACP v1 prompt payloads do
not define a stable top-level `systemPrompt` field. In this wrapper, system prompt
support is adapter or metadata behavior, not a portable ACP guarantee.

Implementation guidance:

- Treat system prompts as wrapper-level policy unless ACP stabilizes explicit
  support.
- Avoid assuming every agent consumes system prompt metadata the same way.
- Watch the v2 prompting RFD for future protocol shape changes.

## Model preference

`PromptInput.modelPreference` contains:

- `configId`
- `value`

This maps naturally to ACP `session/set_config_option`, not the unstable
`session/set_model` method. The distinction matters:

- Stable session config options are generic selectors.
- Unstable session model is a dedicated model-selection feature.
- Agents can expose model selectors as config options with category `model`.

## Error mapping

`local-agent.ts` imports error helpers:

- `isAuthRequiredJsonRpcError`
- `isMethodNotFoundJsonRpcError`
- usage/auth failure pattern matching
- specialized public error classes

ACP error implications:

- `auth_required` (`-32000`) should become `AgentUnauthenticatedError`.
- method-not-found should be treated as unsupported capability when appropriate.
- `resource_not_found` may contain `data.uri`.
- request cancellation can be either prompt-level `stopReason: "cancelled"` or
  unstable request-level `-32800`.

## Future ACP support checklist

When adding support for more ACP features, use this checklist:

1. Confirm whether the feature is stable or behind an upstream `unstable_*` gate.
2. Find the capability that authorizes use of the method or payload.
3. Add types from `@agentclientprotocol/sdk`; do not hand-roll schema shapes.
4. Decide whether the feature belongs in the public event union or should pass as
   `raw` first.
5. Preserve unknown values for forward compatibility.
6. If adding a client-handled method, make sure the advertised capability matches the
   actual handler implementation.
7. For request/response methods, dispatch responses by originating method, not by
   standalone untagged JSON shape.
8. If cancellation is possible, resolve all pending JSON-RPC calls.
9. Document adapter-specific behavior separately from protocol behavior.

## Feature-specific notes

### Session list/resume/close

Upstream now stabilizes `session/resume` and `session/close`, and `session/list` is
stable. If this wrapper exposes them:

- Gate by `agentCapabilities.sessionCapabilities`.
- `session/resume` should not expect replayed history.
- `session/close` must behave like cancellation plus resource cleanup on the agent side.
- `session/list` should support cursor pagination.

### Elicitation

Elicitation is unstable and client-handled. If added:

- Advertise `clientCapabilities.elicitation` only for supported modes.
- Form content must stay primitive or string-array.
- URL elicitation can surface `url_elicitation_required`.
- Scope can be session/tool-call or JSON-RPC request id.

### Terminal

If terminal support is added:

- `clientCapabilities.terminal` means all `terminal/*` methods are available.
- Store terminal ids until release.
- Preserve output truncation at character boundaries.
- `terminal/release` invalidates the id; `terminal/kill` does not.

### Filesystem

Filesystem support should remain explicit:

- Do not expose read/write capabilities unless handlers are present.
- Treat ACP paths as absolute.
- Decide and document sandbox policy at the wrapper level; ACP describes capability
  shape but not a universal filesystem sandbox.

### NES

NES is unstable and separate from chat sessions:

- It has separate lifecycle methods.
- It requires position encoding negotiation.
- It depends on editor document events and context packets.
- It likely belongs in a separate wrapper surface rather than `AgentStream`.

## Source reference map

Local source:

- Public exports: `packages/use-local-agent/src/index.ts`
- Public wire and wrapper types: `packages/use-local-agent/src/types.ts`
- Main implementation: `packages/use-local-agent/src/local-agent.ts`
- Process/RPC connection: `packages/use-local-agent/src/connect.ts`
- One-shot streaming helper: `packages/use-local-agent/src/stream.ts`
- Permission policies: `packages/use-local-agent/src/permission.ts`
- Built-in adapters: `packages/use-local-agent/src/adapters/`
- Tests: `packages/use-local-agent/tests/`

Upstream source:

- Agent side: `src/agent.rs`
- Client side: `src/client.rs`
- Wire protocol: `src/rpc.rs`
- Content/tooling: `src/content.rs`, `src/tool_call.rs`, `src/plan.rs`
- Errors/resilience: `src/error.rs`, `src/serde_util.rs`
- Extensions/version: `src/ext.rs`, `src/version.rs`
