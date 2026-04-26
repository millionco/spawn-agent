# Unstable features, drafts, and RFDs

ACP evolves by stabilizing small capability-gated additions rather than changing the core protocol version for every new feature. This page separates stable v1 behavior from upstream unstable/draft work.

## Feature-gated unstable inventory

The Rust schema crate groups unstable features behind an `unstable` feature that enables all of these flags. References: upstream [`Cargo.toml`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/Cargo.toml), [`src/agent.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/agent.rs), [`src/client.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/client.rs), [`src/protocol_level.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/protocol_level.rs), [`src/elicitation.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/elicitation.rs), [`src/nes.rs`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/src/nes.rs).

| Feature flag | Surface area | Implementer note |
| --- | --- | --- |
| `unstable_auth_methods` | `env_var` and `terminal` auth methods; client auth capability | Stable auth is still agent-handled auth. Env-var and terminal flows require explicit client support. |
| `unstable_cancel_request` | Protocol-level `$/cancel_request`; error `-32800` | Different from stable session turn cancellation. Peers may ignore `$` notifications if not implementable. |
| `unstable_elicitation` | `elicitation/create`, `elicitation/complete`, URL elicitation error | Client capability-gated. Form schemas intentionally restrict content shapes. |
| `unstable_llm_providers` | `providers/list`, `providers/set`, `providers/disable` | Provider `current` missing or null means disabled. Required providers should not be disabled. |
| `unstable_logout` | `logout`, agent auth capabilities | Successful logout affects future sessions; already running sessions have no guaranteed behavior. |
| `unstable_nes` | Next Edit Suggestions and document notifications | Separate from chat sessions and uses position encoding negotiation. |
| `unstable_session_additional_directories` | `additionalDirectories` fields/filter | Paths must be absolute and are complete authoritative lists where present. |
| `unstable_session_fork` | `session/fork` | Creates an independent session from existing context. |
| `unstable_session_model` | selectable model state and `session/set_model` | Current model can also be represented via session config patterns in stable integrations. |
| `unstable_session_usage` | prompt usage and usage update cost/context | Issue [#890](https://github.com/agentclientprotocol/agent-client-protocol/issues/890) discussed expectations for usage/cost reporting. |
| `unstable_message_id` | prompt/message chunk IDs | IDs are expected to be UUID format. |
| `unstable_boolean_config` | boolean session config option/value | Backward-compatible no-`type` value-id behavior remains for string select values. |

## RFD map by topic

| Topic | Upstream RFD | Status/implication |
| --- | --- | --- |
| RFD process | [`docs/rfds/introduce-rfd-process.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/introduce-rfd-process.mdx) | ACP changes are expected to go through a public proposal process. |
| Auth methods | [`docs/rfds/auth-methods.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/auth-methods.mdx) | Tracks env-var/terminal auth expansion; issue [#589](https://github.com/agentclientprotocol/agent-client-protocol/issues/589) remains open. |
| Session list | [`docs/rfds/session-list.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-list.mdx) | Stabilized; current docs include `session/list`. |
| Session info update | [`docs/rfds/session-info-update.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-info-update.mdx) | Stabilized partial title/timestamp updates via `MaybeUndefined` semantics. |
| Session config options | [`docs/rfds/session-config-options.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-config-options.mdx) | Stable select options; boolean is separate unstable RFD. |
| Boolean config | [`docs/rfds/boolean-config-option.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/boolean-config-option.mdx) | Unstable boolean option payload. |
| Session resume | [`docs/rfds/session-resume.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-resume.mdx) | Stabilized by PR [#1051](https://github.com/agentclientprotocol/agent-client-protocol/pull/1051). |
| Session close | [`docs/rfds/session-close.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-close.mdx) | Stabilized by PR [#1062](https://github.com/agentclientprotocol/agent-client-protocol/pull/1062). |
| Session fork | [`docs/rfds/session-fork.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-fork.mdx) | Still unstable in schema. |
| Session delete | [`docs/rfds/session-delete.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-delete.mdx) | Proposal context for lifecycle management; not stable in current method list. |
| Additional directories | [`docs/rfds/additional-directories.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/additional-directories.mdx) | Unstable workspace-root expansion. |
| Request cancellation | [`docs/rfds/request-cancellation.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/request-cancellation.mdx) | Protocol-level cancellation, separate from `session/cancel`. |
| Elicitation | [`docs/rfds/elicitation.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/elicitation.mdx) | Structured/user-input bridge remains unstable. |
| Next Edit Suggestions | [`docs/rfds/next-edit-suggestions.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/next-edit-suggestions.mdx) | Unstable NES API and document sync model. |
| Message IDs | [`docs/rfds/message-id.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/message-id.mdx) | Unstable UUID-style message identity. |
| Session usage | [`docs/rfds/session-usage.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/session-usage.mdx) | Unstable token/cost telemetry. |
| MCP over ACP | [`docs/rfds/mcp-over-acp.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/mcp-over-acp.mdx) | Context for how clients pass MCP server definitions to agents. |
| Streamable HTTP/WebSocket transport | [`docs/rfds/streamable-http-websocket-transport.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/streamable-http-websocket-transport.mdx) | Draft transport direction; current protocol remains transport-agnostic and stdio-common. |
| v2 prompt | [`docs/rfds/v2-prompt.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/v2-prompt.mdx) | Future prompt semantics; not current v1 method shape. |
| Meta propagation | [`docs/rfds/meta-propagation.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/meta-propagation.mdx) | Reinforces `_meta` as an extensibility carrier. |
| Proxy chains | [`docs/rfds/proxy-chains.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/proxy-chains.mdx) | Relevant to intermediaries that forward ACP. |
| Custom LLM endpoint | [`docs/rfds/custom-llm-endpoint.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/custom-llm-endpoint.mdx) | Related to provider configuration. |
| Agent registry | [`docs/rfds/acp-agent-registry.mdx`](https://github.com/agentclientprotocol/agent-client-protocol/blob/main/docs/rfds/acp-agent-registry.mdx) | Registry docs are updated frequently by release automation. |

## Current open upstream items to watch

Snapshot from the research pass:

- Issue [#589 Auth Methods (Tracking)](https://github.com/agentclientprotocol/agent-client-protocol/issues/589): auth method design is still active.
- Issue [#554 Add turn-complete signal for session_update notifications](https://github.com/agentclientprotocol/agent-client-protocol/issues/554): could affect streaming event APIs that currently infer completion from the `session/prompt` response.
- PR [#1063 RFD: Sandbox Capability and Policy](https://github.com/agentclientprotocol/agent-client-protocol/pull/1063): may introduce explicit sandbox capability/policy negotiation.
- PR [#986 RFD: session/status — session liveness check](https://github.com/agentclientprotocol/agent-client-protocol/pull/986): may add a liveness method separate from prompt turns.

## Guidance for implementers

- Treat unstable JSON fields/methods as optional even if the TypeScript SDK exposes them in a given version.
- Gate outgoing use by negotiated capabilities, not package version alone.
- Preserve unknown fields and values when possible; never crash a UI because an enum learned a new variant.
- Avoid presenting RFD text as normative stable behavior until it lands in the generated schema and protocol docs.
- Record the upstream version/commit you validated against when building compatibility-sensitive features.

