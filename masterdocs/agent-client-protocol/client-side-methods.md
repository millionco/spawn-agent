# ACP client-side methods

This page documents the requests and notifications an ACP client must handle from an agent. In ACP vocabulary, the "client" is the editor, application, or wrapper that owns user interaction and local resources.

Primary references:

- Source: [`src/client.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/client.rs)
- Source: [`src/elicitation.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/elicitation.rs)
- Protocol docs: [prompt turn](https://agentclientprotocol.com/protocol/prompt-turn), [tool calls](https://agentclientprotocol.com/protocol/tool-calls), [file system](https://agentclientprotocol.com/protocol/file-system), [terminals](https://agentclientprotocol.com/protocol/terminals)

## Method inventory

| Method                       | Direction                    | Stable?  | Capability gate                              | Summary                                                  |
| ---------------------------- | ---------------------------- | -------- | -------------------------------------------- | -------------------------------------------------------- |
| `session/update`             | agent -> client notification | Stable   | Baseline                                     | Streams prompt progress and session state.               |
| `session/request_permission` | agent -> client request      | Stable   | Baseline permission interaction              | Requests user authorization for a tool call.             |
| `fs/read_text_file`          | agent -> client request      | Stable   | `clientCapabilities.fs.readTextFile`         | Reads text from an absolute path.                        |
| `fs/write_text_file`         | agent -> client request      | Stable   | `clientCapabilities.fs.writeTextFile`        | Writes text to an absolute path.                         |
| `terminal/create`            | agent -> client request      | Stable   | `clientCapabilities.terminal`                | Starts a command in a client-managed terminal.           |
| `terminal/output`            | agent -> client request      | Stable   | `clientCapabilities.terminal`                | Reads current terminal output and optional exit status.  |
| `terminal/wait_for_exit`     | agent -> client request      | Stable   | `clientCapabilities.terminal`                | Waits until the terminal command exits.                  |
| `terminal/kill`              | agent -> client request      | Stable   | `clientCapabilities.terminal`                | Terminates the command but keeps the terminal id usable. |
| `terminal/release`           | agent -> client request      | Stable   | `clientCapabilities.terminal`                | Frees terminal resources and invalidates the id.         |
| `elicitation/create`         | agent -> client request      | Unstable | `unstable_elicitation` + client capabilities | Requests structured user input.                          |
| `elicitation/complete`       | agent -> client notification | Unstable | `unstable_elicitation`                       | Signals URL elicitation completion.                      |

## `session/update`

`session/update` is the central streaming notification for prompt turns and session metadata.

Important variants:

| `sessionUpdate`             | Meaning                                  | Notes                                                                       |
| --------------------------- | ---------------------------------------- | --------------------------------------------------------------------------- |
| `user_message_chunk`        | User message history chunk.              | Common during `session/load` replay.                                        |
| `agent_message_chunk`       | Agent-visible response text.             | Clients usually append to the assistant response.                           |
| `agent_thought_chunk`       | Reasoning or thought text.               | Display may be collapsed, hidden, or separated depending on product policy. |
| `tool_call`                 | New tool call.                           | Full tool-call object with id/title/defaults.                               |
| `tool_call_update`          | Partial update to an existing tool call. | Collections replace previous values.                                        |
| `plan`                      | Full execution plan.                     | Replaces previous plan.                                                     |
| `available_commands_update` | Slash/command inventory changed.         | Command names and descriptions are agent-defined.                           |
| `current_mode_update`       | Current mode changed.                    | Mode ids come from session mode state.                                      |
| `config_option_update`      | Config options changed.                  | Full option set and current values.                                         |
| `session_info_update`       | Title/timestamp metadata changed.        | Uses tri-state fields; `null` clears, absence leaves unchanged.             |
| `usage_update`              | Context/cost update.                     | Unstable session usage feature.                                             |

Obligations and limitations:

- Notifications have no JSON-RPC response.
- Clients should keep accepting late tool updates after cancellation; the agent may flush final updates before resolving `session/prompt` with `cancelled`.
- Many lists are deserialization-tolerant in the Rust schema. A malformed update can drop a malformed list entry rather than failing the whole message; robust clients should still log/observe this.

## `session/request_permission`

Agents use `session/request_permission` when a tool call needs user approval before continuing.

Request fields:

- `sessionId`
- `toolCall`: a `ToolCallUpdate`, not always a complete `ToolCall`
- `options`: permission choices with `optionId`, `name`, and `kind`
- `_meta`

Permission option kinds:

- `allow_once`
- `allow_always`
- `reject_once`
- `reject_always`

Response outcomes:

- `selected`: includes the chosen `optionId`.
- `cancelled`: required when the client cancels the prompt turn before the user responds.

Critical cancellation requirement:

> When a client sends `session/cancel` for an ongoing prompt turn, it must resolve all pending `session/request_permission` requests with `outcome: "cancelled"`.

This prevents deadlocks where the agent waits forever for a permission answer on a cancelled turn.

`use-local-agent` mapping:

- `LocalAgent` exposes streamed permission requests as `AgentEvent` with `type: "permission-request"`.
- `PendingPermission.respond(optionId)` sends a selected outcome.
- `PendingPermission.cancel()` sends the cancelled outcome.
- Permission policies are implemented in `packages/use-local-agent/src/permission.ts`.

## Filesystem methods

Filesystem access is client-mediated. The agent does not automatically gain arbitrary local file access through ACP.

### `fs/read_text_file`

Capability gate:

- `clientCapabilities.fs.readTextFile` must be `true`.

Request:

- `sessionId`
- absolute `path`
- optional 1-based `line`
- optional `limit`
- `_meta`

Response:

- `content`
- `_meta`

Implementation limitations:

- The schema documents the path as absolute.
- The client decides what paths can be read. ACP only defines the method shape; it does not define sandbox policy.
- If a resource is missing, a client should use a JSON-RPC error such as `resource_not_found` (`-32002`) when appropriate.

### `fs/write_text_file`

Capability gate:

- `clientCapabilities.fs.writeTextFile` must be `true`.

Request:

- `sessionId`
- absolute `path`
- `content`
- `_meta`

Response:

- Empty object plus optional `_meta`.

Implementation limitations:

- ACP does not define patch semantics for this method; it writes text content.
- Clients can impose policy, confirmation, sandboxing, or workspace restrictions outside the wire schema.

## Terminal methods

Terminal support is all-or-nothing in the stable client capability:

```json
{
  "terminal": true
}
```

If `terminal` is `true`, the client is expected to support all `terminal/*` methods.

### `terminal/create`

Creates a terminal and starts a command.

Request fields:

- `sessionId`
- `command`
- `args`
- `env`
- optional absolute `cwd`
- optional `outputByteLimit`
- `_meta`

Response:

- `terminalId`

Important output limit rule:

- If `outputByteLimit` is exceeded, the client truncates from the beginning.
- Truncation must preserve valid character boundaries even if that means retaining slightly fewer bytes than the limit.

### `terminal/output`

Returns current terminal output without waiting for process completion.

Response:

- `output`
- `truncated`
- optional `exitStatus`

### `terminal/wait_for_exit`

Blocks until command exit and returns flattened `exitStatus`:

- `exitCode`
- `signal`

### `terminal/kill`

Terminates the command without releasing terminal resources. The `terminalId` remains usable for later `terminal/output`, `terminal/wait_for_exit`, or `terminal/release`.

### `terminal/release`

Frees terminal resources. If the command has not exited yet, release kills it. After release:

- the `terminalId` is no longer valid for `terminal/*` methods;
- existing tool-call content that embeds the terminal id can continue displaying its captured output.

Agent obligation:

- Agents are responsible for releasing terminals when they no longer need them.

## Elicitation methods (unstable)

Elicitation lets an agent request structured user input through the client.

References:

- Source: [`src/elicitation.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/elicitation.rs)
- RFD: [`docs/rfds/elicitation.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/elicitation.mdx)

Client capabilities:

- `elicitation.form`: client can render schema-backed forms.
- `elicitation.url`: client can direct the user to external URLs.

`elicitation/create` request:

- `mode: "form"` with `requestedSchema`
- or `mode: "url"` with `elicitationId` and `url`
- `message`
- flattened scope:
  - session scope: `sessionId`, optional `toolCallId`
  - request scope: `requestId`

Response actions:

- `accept`: optional primitive/string-array content object.
- `decline`
- `cancel`

Schema limitations from source tests:

- Elicitation schemas are object schemas with primitive fields or string arrays.
- Nested object content is rejected.
- Titled single-select uses `oneOf`; titled multi-select uses `anyOf` inside array item definition.

`elicitation/complete`:

- Notification for URL-based elicitation completion.
- Contains `elicitationId`.

## Extension requests and notifications

`AgentRequest` and `AgentNotification` include extension variants. Extension method names must start with `_`.

Client implementation rules:

- Route unknown underscore-prefixed methods to extension handlers if supported.
- Do not treat `_meta` as protocol-owned semantics.
- Avoid non-underscore custom method names; those are reserved for ACP.

## References

- [`src/client.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/client.rs)
- [`src/elicitation.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/elicitation.rs)
- [`src/tool_call.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/tool_call.rs)
- [Prompt turn](https://agentclientprotocol.com/protocol/prompt-turn)
- [File system](https://agentclientprotocol.com/protocol/file-system)
- [Terminals](https://agentclientprotocol.com/protocol/terminals)
- [Extensibility](https://agentclientprotocol.com/protocol/extensibility)
