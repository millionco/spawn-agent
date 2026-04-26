# Content, tooling, plans, and permissions

This page explains the objects that make ACP useful during a prompt turn: content blocks, tool calls, plans,
locations, diffs, terminal embeddings, and permission requests.

References:

- Upstream source: [`src/content.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/content.rs)
- Upstream source: [`src/tool_call.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/tool_call.rs)
- Upstream source: [`src/plan.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/plan.rs)
- Upstream source: [`src/client.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/client.rs)
- Protocol docs: [`docs/protocol/content.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/content.mdx)
- Protocol docs: [`docs/protocol/tool-calls.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/tool-calls.mdx)
- Protocol docs: [`docs/protocol/agent-plan.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/agent-plan.mdx)

## Content blocks

`ContentBlock` is a tagged union with `type` as the discriminator.

| Variant        | Wire `type`     | Prompt support                                | Notes                                                                        |
| -------------- | --------------- | --------------------------------------------- | ---------------------------------------------------------------------------- |
| `Text`         | `text`          | Baseline: required                            | Text may be plain text or Markdown. Clients should render Markdown.          |
| `Image`        | `image`         | Requires `promptCapabilities.image`           | Carries base64 `data`, `mimeType`, optional `uri`, annotations, and `_meta`. |
| `Audio`        | `audio`         | Requires `promptCapabilities.audio`           | Carries base64 `data`, `mimeType`, annotations, and `_meta`.                 |
| `ResourceLink` | `resource_link` | Baseline: required                            | References a resource by URI plus display metadata.                          |
| `Resource`     | `resource`      | Requires `promptCapabilities.embeddedContext` | Embeds full resource contents directly. Preferred when available.            |

Embedded resources avoid extra round trips and allow the client to pass context from sources the agent may not be
able to access directly. For example, a client can embed a selected unsaved buffer even if the agent can only read
files from disk.

## Resource contents

Embedded resources can carry:

- `TextResourceContents`: `uri`, `text`, optional `mimeType`, `_meta`.
- `BlobResourceContents`: `uri`, base64 `blob`, optional `mimeType`, `_meta`.

Resource links can carry:

- `uri`
- `name`
- optional `title`, `description`, `mimeType`, `size`, `annotations`, `_meta`

Annotations can include intended `audience`, `lastModified`, and `priority`. These are optional hints; they are not
correctness requirements.

## Tool calls

Agents report tools through `session/update`:

- `tool_call` creates or reports a full tool call.
- `tool_call_update` partially updates an existing tool call.

### `ToolCall`

Key fields:

| Field        | Required | Notes                                                    |
| ------------ | -------- | -------------------------------------------------------- |
| `toolCallId` | Yes      | Unique inside the session.                               |
| `title`      | Yes      | Human-readable action title.                             |
| `kind`       | No       | Defaults to `other`; omitted on the wire when default.   |
| `status`     | No       | Defaults to `pending`; omitted on the wire when default. |
| `content`    | No       | Tool-produced display content. Defaults to empty list.   |
| `locations`  | No       | Files/lines touched or relevant. Defaults to empty list. |
| `rawInput`   | No       | Raw model/tool input for diagnostics.                    |
| `rawOutput`  | No       | Raw tool output for diagnostics.                         |
| `_meta`      | No       | Reserved metadata.                                       |

### Tool kind

Known `ToolKind` values:

- `read`
- `edit`
- `delete`
- `move`
- `search`
- `execute`
- `think`
- `fetch`
- `switch_mode`
- `other`

`other` is the default and is also the fallback for unknown values in the Rust schema.

### Tool status

Known `ToolCallStatus` values:

- `pending`: input is still streaming or approval is pending.
- `in_progress`: the tool is running.
- `completed`: the tool completed successfully.
- `failed`: the tool failed.

### Update semantics

`ToolCallUpdate` has `toolCallId` plus flattened optional fields:

- `kind`
- `status`
- `title`
- `content`
- `locations`
- `rawInput`
- `rawOutput`

Important limitations:

- Updates are partial: omitted fields remain unchanged.
- Collection fields are replacements, not append operations.
- The Rust SDK can try to construct a full `ToolCall` from a `ToolCallUpdate`, but that conversion requires `title`;
  missing title becomes an `invalid_params` error.
- `rawInput` and `rawOutput` updates set the corresponding optional field to `Some(value)`; there is no `MaybeUndefined`
  clear operation for these fields in the stable tool update type.

## Tool call content

`ToolCallContent` is also tagged by `type`.

| Variant    | Purpose                                | Important constraints                                                                 |
| ---------- | -------------------------------------- | ------------------------------------------------------------------------------------- |
| `Content`  | Wraps a normal `ContentBlock`          | Useful for textual output, images, embedded resources, etc.                           |
| `Diff`     | Shows file changes                     | `path` and `newText` are required; `oldText` is optional and `None` means a new file. |
| `Terminal` | Embeds a client-created terminal by id | The terminal must be added to the tool call before `terminal/release`.                |

## Tool locations

`ToolCallLocation` contains:

- `path`
- optional `line`
- `_meta`

Locations enable follow-along UI, file focusing, and timeline display. They are advisory: they help users understand
where the agent is operating, but the protocol does not require clients to open those paths.

## Diffs

`Diff` contains:

- `path`
- optional `oldText`
- required `newText`

The diff object is a display/reporting artifact. It does not itself perform the write. The actual write may happen
inside the agent or through `fs/write_text_file`, depending on the agent/client design.

## Plans

Agents can send a `plan` session update. A `Plan` contains a full list of `entries`.

Important semantics:

- Every plan update replaces the full plan in the client.
- Entries do not have stable IDs in the current stable schema.
- Clients should not append incoming entries to an old plan; they should replace.

`PlanEntry` fields:

- `content`
- `priority`: `high`, `medium`, `low`
- `status`: `pending`, `in_progress`, `completed`
- `_meta`

## Permission requests

Permission requests are agent-to-client JSON-RPC requests:

Method: `session/request_permission`

Request:

- `sessionId`
- `toolCall`: a `ToolCallUpdate` describing the action needing approval
- `options`: list of `PermissionOption`
- `_meta`

Permission option:

- `optionId`
- `name`
- `kind`
- `_meta`

Kinds:

- `allow_once`
- `allow_always`
- `reject_once`
- `reject_always`

Response:

- `outcome`
  - `cancelled`
  - `selected` with `optionId`

## Cancellation and permissions

When a client sends `session/cancel` during a prompt turn, it must resolve all pending permission requests for that
turn with `RequestPermissionOutcome::Cancelled`.

This is not optional. Without this response, the agent may remain blocked waiting for a permission decision while the
client believes the turn has been cancelled.

## Mapping to `use-local-agent`

`use-local-agent` maps ACP session updates into public `AgentEvent` variants in
[`packages/use-local-agent/src/types.ts`](../../packages/use-local-agent/src/types.ts):

- `agent_message_chunk` → `text-delta`
- `agent_thought_chunk` → `thinking-delta`
- `tool_call` → `tool-call`
- `tool_call_update` → `tool-call-update`
- failed/cancelled tool bookkeeping → `tool-call-cancelled` when applicable
- `plan` → `plan`
- `available_commands_update` → `available-commands`
- `current_mode_update` → `mode-changed`
- `session_info_update` → `session-info`
- `config_option_update` → `config-options`
- `usage_update` → `usage`
- unknown/forward-compatible updates → `raw`

Permission events appear as `permission-request` and expose a `PendingPermission` object with:

- `respond(optionId)`
- `cancel()`
- original raw request
- permission options

See:

- [`packages/use-local-agent/src/local-agent.ts`](../../packages/use-local-agent/src/local-agent.ts)
- [`packages/use-local-agent/src/permission.ts`](../../packages/use-local-agent/src/permission.ts)
- [`packages/use-local-agent/src/types.ts`](../../packages/use-local-agent/src/types.ts)

## Implementation checklist

For agents:

- Use stable `toolCallId` values within a session.
- Send an initial `ToolCall` or a `ToolCallUpdate` with `title` before relying on clients to render a call.
- Treat `content` and `locations` update arrays as complete replacements.
- Mark final status as `completed` or `failed`.
- Request permission before sensitive operations when your policy requires it.
- Return `cancelled` prompt stop reason if the turn is cancelled.

For clients:

- Maintain per-session tool call state.
- Replace collection fields on updates.
- Render unknown tool kinds gracefully.
- Resolve pending permission requests on cancellation.
- Avoid assuming `_meta` keys have stable semantics unless you own the extension.
