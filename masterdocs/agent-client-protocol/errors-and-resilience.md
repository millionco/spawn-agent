# Errors and resilience

ACP uses normal JSON-RPC errors plus a small set of ACP-specific codes. The
schema SDK also intentionally tolerates several categories of malformed or
future-shaped input so clients and agents can remain forward-compatible.

References:

- Source: [`src/error.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/error.rs)
- Source: [`src/serde_util.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/serde_util.rs)
- Source: [`src/client.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/client.rs)
- Source: [`src/agent.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/agent.rs)
- Protocol docs: [`docs/protocol/error.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/protocol/error.mdx)

## Error object

Every JSON-RPC error response contains:

```json
{
  "id": 1,
  "error": {
    "code": -32602,
    "message": "Invalid params",
    "data": "optional details"
  }
}
```

`data` can be a primitive or structured JSON value. Implementations should not
depend on another implementation's private `data` shape unless that shape is
defined by ACP.

## Error codes

| Code     | Name                     | Stability  | Meaning                                                               |
| -------- | ------------------------ | ---------- | --------------------------------------------------------------------- |
| `-32700` | Parse error              | JSON-RPC   | Invalid JSON was received.                                            |
| `-32600` | Invalid request          | JSON-RPC   | The JSON is not a valid request object.                               |
| `-32601` | Method not found         | JSON-RPC   | The method does not exist or is unavailable.                          |
| `-32602` | Invalid params           | JSON-RPC   | Parameters are invalid.                                               |
| `-32603` | Internal error           | JSON-RPC   | Implementation-defined internal error.                                |
| `-32800` | Request cancelled        | Unstable   | Generic request cancellation via `$/cancel_request`.                  |
| `-32000` | Authentication required  | ACP stable | Agent requires auth before operation, typically before `session/new`. |
| `-32002` | Resource not found       | ACP stable | A resource, such as a file, was not found.                            |
| `-32042` | URL elicitation required | Unstable   | Agent needs URL-based elicitation before it can continue.             |

Unknown numeric codes are preserved as `Other(i32)` by the Rust schema SDK.

## Authentication required

`auth_required` (`-32000`) is the key auth flow error. An agent can return it
from session creation when it needs the client to call `authenticate` with one
of the `authMethods` from `initialize`.

Implementation guidance:

- Treat this as recoverable if the agent advertised usable auth methods.
- Do not assume every agent supports non-agent auth methods.
- Surface agent-provided auth method names/descriptions to the user where
  possible.

## Resource not found

`resource_not_found` (`-32002`) may include:

```json
{
  "uri": "file:///path/to/file"
}
```

The helper in `src/error.rs` only includes this data when a URI is supplied.

## Request cancellation

There are two cancellation models:

1. Stable session-level `session/cancel`, which asks an agent to cancel an
   ongoing prompt turn and return `stopReason: "cancelled"`.
2. Unstable protocol-level `$/cancel_request`, which asks the receiver to cancel
   a specific JSON-RPC request by request id and respond with either a valid
   partial/cancel response or `-32800`.

Do not conflate them. `session/cancel` is session semantic behavior.
`$/cancel_request` is generic request cancellation and is explicitly ignorable
when an implementation cannot support it.

## Resilient deserialization

The Rust schema uses `serde_with` adapters heavily:

- `VecSkipError<_, SkipListener>` skips malformed entries inside otherwise valid
  arrays.
- `DefaultOnError` collapses malformed optional fields or malformed outer list
  shapes to default values.
- With the optional `tracing` feature, `SkipListener` emits warnings for skipped
  array entries; otherwise it is a no-op alias to `()`.

Implications:

- A malformed item in `availableModes`, `configOptions`, `content`, `locations`,
  or similar lists may be skipped rather than causing the whole message to fail.
- A malformed optional capability object may become `None`.
- This improves forward compatibility, but it means consumers should not assume a
  remote peer sent a complete list just because deserialization succeeded.

## `MaybeUndefined`

`MaybeUndefined<T>` models three states:

| State       | Wire meaning           | Update meaning                |
| ----------- | ---------------------- | ----------------------------- |
| `Undefined` | Key absent             | Do not change existing value. |
| `Null`      | Key present as `null`  | Clear existing value.         |
| `Value(T)`  | Key present with value | Replace existing value.       |

This is used for partial updates such as `SessionInfoUpdate.title` and
`SessionInfoUpdate.updatedAt`.

## Unknown values and custom names

Forward-compatible handling appears throughout ACP:

- Unknown error codes are preserved.
- Some enum-like fields have `Other(String)` variants, such as session config
  categories and LLM protocols.
- `ToolKind` has `Other` and treats unknown values via serde's `other` support.
- Custom extension names should start with `_`.
- Non-underscore names are reserved for the ACP specification.

## Untagged/default response ambiguity

Some response enums in the Rust schema are `#[serde(untagged)]`, and several
empty responses default to `{}`. For example, client responses can be ambiguous
if deserialized standalone because multiple methods may return an empty object.

Correct dispatch strategy:

- Track the originating request id and method.
- Deserialize the response result according to that method.
- Do not deserialize an arbitrary `{}` into a broad untagged response enum and
  assume the first matching variant is semantically correct.
