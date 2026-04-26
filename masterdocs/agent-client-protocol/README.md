# Agent Client Protocol masterdocs

This directory is a durable reference for understanding Agent Client Protocol (ACP), the upstream schema SDK, and how those concepts map to this repository's `use-local-agent` package.

ACP standardizes communication between coding-agent clients, usually editors or host applications, and local or remote coding agents that modify source code. The upstream protocol is JSON-RPC 2.0 based, transport-agnostic, and most commonly run over stdio with the agent as a subprocess.

## Snapshot studied

- Upstream repository: <https://github.com/agentclientprotocol/agent-client-protocol>
- Snapshot head studied: `1e2b971` (`docs: update registry agents (#1081)`)
- Latest studied release tag: `v0.12.2`
- Rust schema crate: `agent-client-protocol-schema` `0.12.2`
- Stable protocol version: `1`
- Generated stable schema: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/schema.json>
- Generated unstable schema: <https://github.com/agentclientprotocol/agent-client-protocol/blob/main/schema/schema.unstable.json>

## Recommended reading order

1. [Architecture](./architecture.md)
2. [Wire protocol](./wire-protocol.md)
3. [Agent-side methods](./agent-side-methods.md)
4. [Client-side methods](./client-side-methods.md)
5. [Sessions lifecycle](./sessions-lifecycle.md)
6. [Content, tooling, and permissions](./content-tooling-permissions.md)
7. [Capabilities, auth, and resources](./capabilities-auth-and-resources.md)
8. [Errors and resilience](./errors-and-resilience.md)
9. [Unstable drafts and RFDs](./unstable-drafts-and-rfds.md)
10. [SDK schema reference](./sdk-schema-reference.md)
11. [GitHub history, issues, and PRs](./github-history-issues-prs.md)
12. [Integration notes for use-local-agent](./integration-notes-for-use-local-agent.md)

## Primary upstream references

- Protocol docs: <https://agentclientprotocol.com>
- Upstream protocol source:
  - `src/lib.rs`
  - `src/rpc.rs`
  - `src/agent.rs`
  - `src/client.rs`
  - `src/content.rs`
  - `src/tool_call.rs`
  - `src/plan.rs`
  - `src/error.rs`
  - `src/ext.rs`
  - `src/serde_util.rs`
  - `src/version.rs`
  - `src/protocol_level.rs`
  - `src/elicitation.rs`
  - `src/nes.rs`
- Upstream protocol docs:
  - `docs/protocol/overview.mdx`
  - `docs/protocol/initialization.mdx`
  - `docs/protocol/session-setup.mdx`
  - `docs/protocol/prompt-turn.mdx`
  - `docs/protocol/content.mdx`
  - `docs/protocol/tool-calls.mdx`
  - `docs/protocol/file-system.mdx`
  - `docs/protocol/terminals.mdx`
  - `docs/protocol/extensibility.mdx`
  - `docs/protocol/error.mdx`
  - `docs/protocol/schema.mdx`
- Request for discussion documents: <https://github.com/agentclientprotocol/agent-client-protocol/tree/main/docs/rfds>

## Official SDK references

- TypeScript: <https://www.npmjs.com/package/@agentclientprotocol/sdk>
- Rust: <https://crates.io/crates/agent-client-protocol>
- Python: <https://github.com/agentclientprotocol/python-sdk>
- Java: <https://github.com/agentclientprotocol/java-sdk>
- Kotlin: <https://github.com/agentclientprotocol/kotlin-sdk>

## How to use this reference

Use these documents as an implementer guide, not as a replacement for the canonical upstream schema. When the upstream schema and these notes disagree, treat upstream `schema/schema.json`, `schema/meta.json`, and the Rust schema source as authoritative.
