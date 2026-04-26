# ACP wire protocol

Snapshot: upstream `agentclientprotocol/agent-client-protocol` at commit `1e2b971`, schema crate `0.12.2`.

## JSON-RPC 2.0 envelope

ACP messages are JSON-RPC 2.0 messages. Every wire message includes:

```json
{
  "jsonrpc": "2.0"
}
```

Then one of:

| Shape            | Required fields                   | Response expected |
| ---------------- | --------------------------------- | ----------------- |
| Request          | `id`, `method`, optional `params` | Yes               |
| Response success | `id`, `result`                    | No                |
| Response error   | `id`, `error`                     | No                |
| Notification     | `method`, optional `params`       | No                |

The upstream schema exposes this as `Request<Params>`, `Response<Result>`, `Notification<Params>`, and `JsonRpcMessage<M>`.

References:

- `src/rpc.rs`
- JSON-RPC spec: <https://www.jsonrpc.org/specification>
- ACP transport docs: <https://agentclientprotocol.com/protocol/transports>

## Request IDs

`RequestId` accepts:

- `null`
- integer numbers (`i64`)
- strings

ACP follows JSON-RPC's warnings:

- `null` is allowed by the type but discouraged because JSON-RPC uses null for responses with unknown IDs and JSON-RPC 1.0 used null for notifications.
- Numbers should not have fractional parts.
- The receiver must echo the same `id` in the response.

Source reference: `src/rpc.rs`.

## Method routing

The schema keeps method names separate from payloads. Request and notification payload enums are untagged, and routing is done by the JSON-RPC `method` string.

Important implication: some payload shapes are ambiguous if deserialized standalone. For example, default empty responses in untagged response enums can deserialize to the first empty variant. A real ACP implementation should dispatch responses by the originating request method, not by trying to infer the method from the response body alone.

Source references:

- `src/agent.rs`: `ClientRequest`, `AgentResponse`, `ClientNotification`
- `src/client.rs`: `AgentRequest`, `ClientResponse`, `AgentNotification`
- `src/elicitation.rs` tests explicitly document a `ClientResponse` ambiguity.

## Protocol version negotiation

`initialize` carries a numeric `protocolVersion`.

Current stable version:

```text
ProtocolVersion::LATEST = ProtocolVersion::V1 = 1
```

Breaking changes bump this version. Non-breaking changes are added through capabilities.

SDK-specific parsing details:

- Numeric values up to `u16::MAX` deserialize as that version.
- String versions deserialize to `V0` for backward compatibility with older pre-release versions.
- Too-large numbers fail deserialization.
- `V0` is a fallback/pre-release value and should generally be treated as unsupported for production integrations.

References:

- `src/version.rs`
- `src/agent.rs`: `InitializeRequest`, `InitializeResponse`
- Docs: <https://agentclientprotocol.com/protocol/initialization>

## Stable method names

### Client to agent

| Method                      | Kind         | Purpose                                                              |
| --------------------------- | ------------ | -------------------------------------------------------------------- |
| `initialize`                | Request      | Negotiate version/capabilities/auth methods                          |
| `authenticate`              | Request      | Authenticate with a selected advertised auth method                  |
| `session/new`               | Request      | Create a session                                                     |
| `session/load`              | Request      | Load session and replay history; gated by `loadSession`              |
| `session/list`              | Request      | List known sessions; gated by `sessionCapabilities.list`             |
| `session/resume`            | Request      | Resume without replay; gated by `sessionCapabilities.resume`         |
| `session/close`             | Request      | Cancel work and free resources; gated by `sessionCapabilities.close` |
| `session/set_mode`          | Request      | Switch a session mode                                                |
| `session/set_config_option` | Request      | Set a session configuration value                                    |
| `session/prompt`            | Request      | Run one user turn                                                    |
| `session/cancel`            | Notification | Cancel current prompt turn                                           |

Source: `AGENT_METHOD_NAMES` in `src/agent.rs`.

### Agent to client

| Method                       | Kind         | Purpose                                                |
| ---------------------------- | ------------ | ------------------------------------------------------ |
| `session/update`             | Notification | Stream prompt-turn updates                             |
| `session/request_permission` | Request      | Ask user/client for tool permission                    |
| `fs/read_text_file`          | Request      | Read a text file; client capability gated              |
| `fs/write_text_file`         | Request      | Write a text file; client capability gated             |
| `terminal/create`            | Request      | Create/run terminal command; terminal capability gated |
| `terminal/output`            | Request      | Get terminal output/status                             |
| `terminal/release`           | Request      | Release terminal resources                             |
| `terminal/wait_for_exit`     | Request      | Wait for terminal exit                                 |
| `terminal/kill`              | Request      | Kill command without releasing terminal ID             |

Source: `CLIENT_METHOD_NAMES` in `src/client.rs`.

## Extension methods

ACP reserves extension method and notification names that start with `_`.

Examples:

```text
_vendor/custom_feature
_my_client/telemetry_hint
```

Rules and caveats:

- Extension names must start with `_`.
- Extension payloads are raw JSON.
- Extension method support must be negotiated out of band or treated as optional.
- Non-underscore names are reserved for ACP itself.
- Custom semantic categories also use the same convention: names beginning with `_` are free for custom use; names without `_` are reserved.

Source reference: `src/ext.rs`.

Docs: <https://agentclientprotocol.com/protocol/extensibility>

## `_meta`

Most ACP objects include optional `_meta`.

Rules:

- ACP reserves `_meta` for arbitrary metadata.
- Implementations may attach values.
- Implementations must not make assumptions about values at these keys.
- `_meta` is not a substitute for capability negotiation or required protocol fields.

Source reference: `src/ext.rs` defines `Meta = serde_json::Map<String, serde_json::Value>`.

RFD: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/meta-propagation.mdx>

## Protocol-level `$` notifications

`$/cancel_request` is currently unstable behind `unstable_cancel_request`.

Unlike `session/cancel`, it cancels a specific JSON-RPC request by request ID. The source says messages starting with `$/` are protocol-implementation-dependent and may be ignored if an implementation cannot react to them.

If implemented, the receiver should:

1. Cancel the corresponding request activity and nested activities.
2. Send any pending notifications if appropriate.
3. Respond to the original request with either a valid partial/cancellation result or error `-32800` (`Request cancelled`).

Source reference: `src/protocol_level.rs`.

RFD: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/request-cancellation.mdx>

## Transport

The protocol is transport-agnostic. The common deployment model is:

1. Client starts an agent subprocess.
2. Client and agent exchange newline-delimited or framed JSON-RPC over stdio.
3. The client owns UI, environment, permission, filesystem, and terminal capabilities.

The upstream repository also contains draft work for streamable HTTP and WebSocket transports.

References:

- `src/lib.rs`
- Docs: <https://agentclientprotocol.com/protocol/transports>
- RFD: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/streamable-http-websocket-transport.mdx>
