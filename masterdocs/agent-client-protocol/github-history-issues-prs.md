# GitHub history, issues, and PRs

This page captures the upstream repository state reviewed for these masterdocs.
It is a snapshot, not a replacement for GitHub.

## Snapshot

| Item                    | Value                                                          |
| ----------------------- | -------------------------------------------------------------- |
| Upstream repo           | <https://github.com/agentclientprotocol/agent-client-protocol> |
| Reviewed head           | `1e2b971` (`docs: update registry agents (#1081)`)             |
| Latest release tag seen | `v0.12.2` at `da66be3`                                         |
| Schema crate version    | `0.12.2`                                                       |
| Stable protocol version | `1`                                                            |

## Recent history pattern

Recent upstream history is dominated by registry documentation updates from
`app/acp-release-bot`. This is expected because the ACP site maintains a registry
of agents, clients, and community libraries. Protocol-relevant commits are mixed
with those registry updates.

## Important recent merged PRs

| PR                                                                              | Title                                             | Implementation implication                                                                                                   |
| ------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [#1062](https://github.com/agentclientprotocol/agent-client-protocol/pull/1062) | Stabilize `session/close`                         | `session/close` is now stable in the schema. Agents that advertise close must cancel active session work and free resources. |
| [#1051](https://github.com/agentclientprotocol/agent-client-protocol/pull/1051) | Stabilize `session/resume`                        | `session/resume` is stable and distinct from `session/load`; it resumes without replaying history.                           |
| [#1064](https://github.com/agentclientprotocol/agent-client-protocol/pull/1064) | Streamable HTTP/WebSocket transport RFD revisions | Transport expansion is still RFD-level; stdio remains the common production pattern.                                         |
| [#1021](https://github.com/agentclientprotocol/agent-client-protocol/pull/1021) | Optional current provider                         | For unstable provider config, missing or `null` `current` means a provider is disabled.                                      |
| [#1009](https://github.com/agentclientprotocol/agent-client-protocol/pull/1009) | Remove unused RPC message schema types            | Rust-only cleanup with schema unchanged; reinforces using generated schema for wire compatibility.                           |
| [#1006](https://github.com/agentclientprotocol/agent-client-protocol/pull/1006) | Better tolerate malformed optional fields         | Explains widespread `DefaultOnError` use and forward-compatible decoding.                                                    |
| [#954](https://github.com/agentclientprotocol/agent-client-protocol/pull/954)   | v2 prompting RFD                                  | Prompting semantics may evolve; keep prompt abstractions forward-compatible.                                                 |
| [#721](https://github.com/agentclientprotocol/agent-client-protocol/pull/721)   | Draft Streamable HTTP/WebSocket Transport         | Future transport work; do not hard-code stdio as the protocol itself.                                                        |

## Open PRs to watch

| PR                                                                              | Title                                          | Why it matters                                                                      |
| ------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| [#1063](https://github.com/agentclientprotocol/agent-client-protocol/pull/1063) | RFD: Sandbox Capability and Policy             | May standardize how agents declare sandbox constraints and clients expose policies. |
| [#986](https://github.com/agentclientprotocol/agent-client-protocol/pull/986)   | RFD: `session/status` — session liveness check | May add an explicit liveness query instead of clients inferring session health.     |

## Issues to watch

| Issue                                                                             | State  | Title                                                       | Implementation implication                                                                                        |
| --------------------------------------------------------------------------------- | ------ | ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| [#589](https://github.com/agentclientprotocol/agent-client-protocol/issues/589)   | Open   | Auth Methods (Tracking)                                     | Auth method UX and wire shapes are still evolving for env-var and terminal auth.                                  |
| [#554](https://github.com/agentclientprotocol/agent-client-protocol/issues/554)   | Open   | Add turn-complete signal for `session_update` notifications | Current clients should rely on `session/prompt` response for turn completion, not on a final update notification. |
| [#984](https://github.com/agentclientprotocol/agent-client-protocol/issues/984)   | Closed | `session/resume` tracking                                   | Stabilized by PR #1051.                                                                                           |
| [#1065](https://github.com/agentclientprotocol/agent-client-protocol/issues/1065) | Closed | `session/close` tracking                                    | Stabilized by PR #1062.                                                                                           |
| [#575](https://github.com/agentclientprotocol/agent-client-protocol/issues/575)   | Closed | `session_info_update` tracking                              | Implementations should consume session title/time updates gracefully.                                             |
| [#574](https://github.com/agentclientprotocol/agent-client-protocol/issues/574)   | Closed | `session/list` tracking                                     | Session list is documented and capability-gated.                                                                  |
| [#572](https://github.com/agentclientprotocol/agent-client-protocol/issues/572)   | Closed | Session Config Options tracking                             | Select config options are stable; boolean config remains unstable.                                                |
| [#890](https://github.com/agentclientprotocol/agent-client-protocol/issues/890)   | Closed | Clarify usage and cost expectations                         | Usage/cost is still unstable in schema; treat absent data as normal.                                              |
| [#752](https://github.com/agentclientprotocol/agent-client-protocol/issues/752)   | Closed | Add session/conversation naming to `SessionUpdate`          | Realized through session info update semantics.                                                                   |
| [#354](https://github.com/agentclientprotocol/agent-client-protocol/issues/354)   | Closed | Error code names in schema                                  | Explains current schema transform for error-code descriptions.                                                    |
| [#171](https://github.com/agentclientprotocol/agent-client-protocol/issues/171)   | Closed | Cancel prompt JSON-RPC error                                | Reinforces the need for semantic `StopReason::Cancelled` handling.                                                |
| [#138](https://github.com/agentclientprotocol/agent-client-protocol/issues/138)   | Closed | Request IDs string or int                                   | Current `RequestId` accepts string, integer number, and null.                                                     |
| [#77](https://github.com/agentclientprotocol/agent-client-protocol/issues/77)     | Closed | Slash commands                                              | Available command updates and slash-command docs cover this area.                                                 |

## Stabilization timeline highlights

| Feature                | History signal                        | Current state                                            |
| ---------------------- | ------------------------------------- | -------------------------------------------------------- |
| Session config options | Tracking issue #572 and protocol docs | Select options are stable. Boolean options are unstable. |
| Session info update    | Tracking issue #575                   | Stable update variant for title and updated time.        |
| Session list           | Tracking issue #574                   | Stable, capability-gated, cursor-paginated.              |
| Session resume         | Issue #984, PR #1051                  | Stable, capability-gated.                                |
| Session close          | Issue #1065, PR #1062                 | Stable, capability-gated.                                |
| Auth methods           | Issue #589, RFD `auth-methods.mdx`    | Stable agent auth; env-var/terminal auth are unstable.   |

## How to use history while implementing

1. Treat merged stabilizing PRs as strong signals for what clients should support
   next.
2. Treat RFD PRs and open tracking issues as design direction, not as stable wire
   requirements.
3. Keep unknown enum values, extra fields, and missing optional data from failing
   normal operation.
4. Keep `raw` or extension paths for future updates that this repo has not mapped
   yet.

## References

- Upstream commits: <https://github.com/agentclientprotocol/agent-client-protocol/commits/main>
- Upstream issues: <https://github.com/agentclientprotocol/agent-client-protocol/issues>
- Upstream PRs: <https://github.com/agentclientprotocol/agent-client-protocol/pulls>
- RFD directory: <https://github.com/agentclientprotocol/agent-client-protocol/tree/main/docs/rfds>
