# Capabilities, Auth, And Resources

ACP treats almost every optional behavior as a negotiated capability. Implementations should never infer support from method existence alone unless the protocol marks the behavior as baseline.

References:

- [`src/agent.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/agent.rs)
- [`src/client.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/client.rs)
- [`src/error.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/error.rs)
- [Initialization docs](https://agentclientprotocol.com/protocol/initialization)
- [Session setup docs](https://agentclientprotocol.com/protocol/session-setup)
- [Auth methods RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/auth-methods.mdx)
- [MCP over ACP RFD](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/mcp-over-acp.mdx)

## Capability Negotiation

`initialize` is the single point where each side announces what it can do:

- The client sends `clientCapabilities`.
- The agent replies with `agentCapabilities`.
- The agent also returns `authMethods`.

The client should adapt its UI and request behavior to the returned capabilities.

## Agent Capabilities

| Capability        | Wire Field            | Meaning                                                                                    |
| ----------------- | --------------------- | ------------------------------------------------------------------------------------------ |
| Load session      | `loadSession`         | Agent supports `session/load`. This remains top-level and is expected to be unified later. |
| Prompt content    | `promptCapabilities`  | Enables optional prompt content beyond baseline text/resource links.                       |
| MCP transports    | `mcpCapabilities`     | Enables HTTP and SSE MCP transports. Stdio MCP is baseline.                                |
| Sessions          | `sessionCapabilities` | Optional session list/resume/close and unstable additional directories/fork.               |
| Auth/logout       | `auth`                | Unstable logout capability.                                                                |
| Providers         | `providers`           | Unstable LLM provider configuration methods.                                               |
| NES               | `nes`                 | Unstable next-edit suggestions.                                                            |
| Position encoding | `positionEncoding`    | Unstable NES position encoding chosen from the client list.                                |

## Client Capabilities

| Capability         | Wire Field                            | Meaning                                                                |
| ------------------ | ------------------------------------- | ---------------------------------------------------------------------- |
| File read          | `fs.readTextFile`                     | Agent may call `fs/read_text_file`.                                    |
| File write         | `fs.writeTextFile`                    | Agent may call `fs/write_text_file`.                                   |
| Terminal           | `terminal`                            | Agent may call all `terminal/*` methods. There is no per-method split. |
| Auth               | `auth.terminal`                       | Unstable: client can support terminal auth methods.                    |
| Elicitation        | `elicitation.form`, `elicitation.url` | Unstable: client can collect structured or URL-based user input.       |
| NES                | `nes`                                 | Unstable: client supports NES client-side features.                    |
| Position encodings | `positionEncodings`                   | Unstable: encodings in preference order.                               |

## Prompt Capabilities

Baseline:

- `ContentBlock::Text`.
- `ContentBlock::ResourceLink`.

Optional:

- `image`: client may include `ContentBlock::Image`.
- `audio`: client may include `ContentBlock::Audio`.
- `embeddedContext`: client may include `ContentBlock::Resource`.

Clients must not send image/audio/embedded context unless the agent advertises support. Embedded context is often preferable when supported because it avoids extra file/resource round trips and covers sources the agent may not be able to access directly.

## MCP Capabilities

`McpServer` has three transport variants:

- `stdio`: baseline; all agents must support it.
- `http`: only if `mcpCapabilities.http` is `true`.
- `sse`: only if `mcpCapabilities.sse` is `true`.

MCP configuration is passed in session lifecycle requests such as `session/new`, `session/load`, `session/resume`, and unstable `session/fork`.

## Session Capabilities

| Capability              | Method/Field Enabled           | Notes                                                             |
| ----------------------- | ------------------------------ | ----------------------------------------------------------------- |
| `list`                  | `session/list`                 | Pagination via `cursor`; optional `cwd` filter.                   |
| `resume`                | `session/resume`               | Resumes without replaying previous messages.                      |
| `close`                 | `session/close`                | Must cancel active session work and release resources.            |
| `additionalDirectories` | `additionalDirectories` fields | Unstable; every path must be absolute.                            |
| `fork`                  | `session/fork`                 | Unstable; creates a new independent session from an existing one. |

## Authentication

### Stable Agent-Handled Auth

Stable ACP has `AuthMethod::Agent`:

- The wire shape omits `type` by default for backwards compatibility.
- Explicit `"type": "agent"` is also accepted.
- The agent handles whatever UI/browser/CLI flow is needed.
- The client calls `authenticate` with the selected `methodId`.

### Auth Required Error

Any method that requires authentication can fail with:

```json
{
  "code": -32000,
  "message": "Authentication required"
}
```

The common case is `session/new` returning `auth_required` before an auth flow has completed.

### Unstable Env-Var Auth

`unstable_auth_methods` adds `AuthMethod::EnvVar`:

- The user provides one or more variables.
- The client passes values to the agent process environment.
- Each variable has:
  - `name`
  - optional `label`
  - `secret`, default `true`
  - `optional`, default `false`
- `link` can point users to a credential page.

Security implication: clients must treat secret variables as credentials and avoid logging them.

### Unstable Terminal Auth

`AuthMethod::Terminal` lets the client run the agent binary in an interactive terminal for user authentication:

- Requires client support for terminal auth capability.
- Supports extra `args`.
- Supports extra `env`.

This is different from general `terminal/*` tool execution. It is an auth method shape advertised by the agent.

### Unstable Logout

If supported, `logout` ends the current authenticated state:

- Future new sessions should require authentication again.
- Behavior of already-running sessions is not guaranteed by the type docs.

## File-System Resource Access

ACP file access is a client capability, not an agent right:

- `fs/read_text_file` is only available if `fs.readTextFile` is true.
- `fs/write_text_file` is only available if `fs.writeTextFile` is true.
- Paths are absolute.
- The client defines the actual security boundary and may reject requests.

This matters for "source" access: an agent may know a file path from prompt text, but it cannot ask the client to read/write unless the capability exists and the client permits the path.

## Terminal Resource Access

The `terminal` client capability is all-or-nothing:

- If `terminal` is false or omitted, agents must not use `terminal/create`, `terminal/output`, `terminal/release`, `terminal/wait_for_exit`, or `terminal/kill`.
- The client owns the process execution environment.
- The agent is responsible for releasing terminals when done.
- Output truncation must preserve valid character boundaries.

Security implication: terminal support is powerful. Clients should combine it with permission policies, sandboxing, cwd constraints, and visible UI.

## Provider Resource Access

Unstable provider methods let clients configure LLM routing:

- `providers/list` returns providers with supported protocols and current non-secret routing config.
- `providers/set` replaces configuration for one provider and may include headers.
- `providers/disable` disables a provider unless it is `required`.
- `current: null` or omitted means disabled.

Provider headers can include credentials. Treat as sensitive.

## Absolute Path Rules

The schema docs repeatedly mark these paths as absolute:

- Session `cwd`.
- Additional directories.
- File-system read/write paths.
- Terminal `cwd`.

ACP itself defines the shape; the client and agent must enforce filesystem and sandbox semantics.

## Source And Context Limitations

An ACP prompt can contain context in multiple ways:

- Text describing a file or code.
- `ResourceLink` pointing at a URI.
- Embedded resource content.
- File paths in tool call locations.
- Agent-initiated file-system reads.

These are not equivalent:

- A `ResourceLink` says a resource exists, but the agent may need its own URI reader to fetch it.
- Embedded resources carry content directly and work even when the agent cannot access the underlying source.
- File-system methods depend on client capabilities and policy.
- MCP servers add tools/context but only through session configuration and supported transports.

## Implementation Checklist

- Gate every optional method by capabilities.
- Treat missing capabilities as false/unsupported.
- Treat `_meta` as opaque.
- Treat credentials and provider headers as secrets.
- Validate or reject absolute-path assumptions at the boundary.
- Avoid assuming unstable features exist in stable deployments.
- Prefer embedded context when the agent cannot independently reach the source.
