# ACP SDK and schema reference

This page maps the upstream Agent Client Protocol repository to the artifacts an SDK or client wrapper should treat as canonical.

Snapshot studied:

- Repository: <https://github.com/agentclientprotocol/agent-client-protocol>
- Local clone commit: `1e2b971` (`docs: update registry agents (#1081)`)
- Rust crate: `agent-client-protocol-schema` `0.12.2`
- npm schema package: `@agentclientprotocol/schema`
- Stable protocol version: `1`

## Canonical artifacts

| Artifact                | Upstream path                    | Use                                                                   |
| ----------------------- | -------------------------------- | --------------------------------------------------------------------- |
| Stable JSON Schema      | `schema/schema.json`             | Wire shape validation and SDK generation.                             |
| Unstable JSON Schema    | `schema/schema.unstable.json`    | Feature-flagged draft shapes. Do not treat as stable.                 |
| Stable metadata         | `schema/meta.json`               | Latest protocol version and method name inventory.                    |
| Unstable metadata       | `schema/meta.unstable.json`      | Method inventory including feature-gated methods.                     |
| Rust source schema      | `src/*.rs`                       | Human-readable canonical definitions, defaults, docs, serde behavior. |
| Generated protocol docs | `docs/protocol/schema.mdx`       | Rendered schema reference for stable spec.                            |
| Generated draft docs    | `docs/protocol/draft/schema.mdx` | Rendered unstable schema reference.                                   |

## Source file map

| Path                    | What to inspect                                                                               |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `src/lib.rs`            | Crate exports, `SessionId`, transport-agnostic framing overview.                              |
| `src/rpc.rs`            | JSON-RPC message envelopes, request ids, notifications, responses.                            |
| `src/version.rs`        | `ProtocolVersion`, stable `LATEST`, string-version fallback.                                  |
| `src/agent.rs`          | Agent-side method types, capabilities, auth, sessions, prompt, MCP, providers, config, modes. |
| `src/client.rs`         | Client-side methods, session updates, permissions, filesystem, terminal, capabilities.        |
| `src/content.rs`        | Content blocks, resource links, embedded resources, annotations.                              |
| `src/tool_call.rs`      | Tool calls, updates, statuses, tool content, diffs, locations.                                |
| `src/plan.rs`           | Plan update shape and replacement semantics.                                                  |
| `src/error.rs`          | JSON-RPC and ACP-specific error codes.                                                        |
| `src/ext.rs`            | `_meta`, extension request/response/notification types.                                       |
| `src/serde_util.rs`     | `MaybeUndefined`, optional builder traits, resilient deserialization.                         |
| `src/protocol_level.rs` | Unstable `$/cancel_request`.                                                                  |
| `src/elicitation.rs`    | Unstable form/URL elicitation.                                                                |
| `src/nes.rs`            | Unstable Next Edit Suggestions.                                                               |
| `src/bin/generate.rs`   | Schema/meta/docs generation pipeline.                                                         |

## Schema generation

The upstream `package.json` exposes:

```bash
npm run generate:json-schema
npm run generate:json-schema:unstable
npm run generate
```

The Rust binary `src/bin/generate.rs`:

1. Builds a root schema with `schemars`.
2. Writes `schema/schema.json` or `schema/schema.unstable.json`.
3. Writes `schema/meta.json` or `schema/meta.unstable.json`.
4. Generates `docs/protocol/schema.mdx` or `docs/protocol/draft/schema.mdx`.

The docs generation path uses nightly Rust doc JSON to extract enum variant docs from source, so source docs and schema docs can drift if generation is not run.

## Official libraries

From the upstream README:

- Rust crate: <https://crates.io/crates/agent-client-protocol>
- TypeScript SDK: <https://www.npmjs.com/package/@agentclientprotocol/sdk>
- Python SDK: <https://github.com/agentclientprotocol/python-sdk>
- Java SDK: <https://github.com/agentclientprotocol/java-sdk>
- Kotlin SDK: <https://github.com/agentclientprotocol/kotlin-sdk>
- Community libraries: <https://agentclientprotocol.com/libraries/community>

This repo imports the TypeScript SDK as `@agentclientprotocol/sdk` in:

- `packages/use-local-agent/src/types.ts`
- `packages/use-local-agent/src/local-agent.ts`

## How to read the schema

### Method direction

Each method type in the Rust source has schema metadata:

- `x-side = "agent"` means the agent handles the method. The client sends it.
- `x-side = "client"` means the client handles the method. The agent sends it.
- `x-side = "protocol"` means protocol-level method shared by both sides.

### Tagged unions

Most wire discriminators are explicit:

- `ContentBlock`: `type`
- `SessionUpdate`: `sessionUpdate`
- `ToolCallContent`: `type`
- `ElicitationMode`: `mode`
- `ElicitationAction`: `action`
- `SessionConfigKind`: `type`

Some compatibility unions are untagged:

- `McpServer::Stdio` has no `type` field and is the baseline MCP transport.
- `AuthMethod::Agent` has no `type` field by default.
- Several ID newtypes are transparent strings.

### Defaults and omitted fields

Rust `serde` attributes are part of the wire contract:

- Default fields are often omitted from serialized JSON.
- Optional fields are usually omitted when `None`.
- Some defaults are meaningful: tool kind `other`, tool status `pending`, env-var secret `true`, env-var optional `false`.

### SDK generated types versus runtime routing

Some response enums are intentionally `untagged`. Standalone deserialization can be ambiguous when a default empty response appears before a more specific response. The runtime JSON-RPC implementation must route a response according to the originating request method, not by guessing from payload shape alone.

## Reference links

- Upstream repo: <https://github.com/agentclientprotocol/agent-client-protocol>
- Stable schema: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/schema.json>
- Unstable schema: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/schema.unstable.json>
- Stable metadata: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/meta.json>
- Protocol docs: <https://agentclientprotocol.com/protocol/overview>
- Rust docs page: <https://agentclientprotocol.com/libraries/rust>
- TypeScript docs page: <https://agentclientprotocol.com/libraries/typescript>
