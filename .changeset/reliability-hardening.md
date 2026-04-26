---
"use-local-agent": patch
---

Reliability hardening for `LocalAgent` and the underlying subprocess plumbing.

Bug fixes:

- **SIGKILL escalation now actually fires.** Both `connect.dispose()` and `runCommand` previously gated their SIGKILL fallback on `child.killed`, which Node sets as soon as the signal is *sent*, not when the child dies. If an agent ignored SIGTERM, the host would hang forever on `agent.close()`. Replaced with a real "is the child still alive?" check via `child.exitCode === null && child.signalCode === null`.
- **Init no longer waits the full timeout when the subprocess crashes.** `LocalAgent.connect`/`fromConnectResult` now race the ACP `initialize` request against the subprocess close event, so a child that exits 5ms after spawn surfaces an `AgentConnectionClosedError` immediately (with the captured stderr tail) instead of timing out.
- **Fatal stderr signals captured during `initialize` now surface as the right error.** Previously, "Authentication failed" / "limits exceeded" lines printed during boot fired into an empty listener set because the `LocalAgent` listener was registered after construction; the auth/usage-limit error was silently lost and a misleading `AgentInitError` (or even success) followed. The dispatcher now buffers the first fatal error and `fromConnectResult` checks the buffer before/after init.
- **`AbortSignal` already-aborted at `prompt()` is honored without sending `session/prompt`.** Previously we dispatched the prompt and immediately tried to `session/cancel` it. Now we synthesize a `finish` event with `stopReason: "cancelled"` and never call the agent.
- **Inactivity-watchdog timer no longer leaks** when prompt-content validation throws (image/audio/resource without the matching capability).
- **`pendingConfigOptions` are no longer consumed by failed prompts.** Validation now runs before the config-options event is enqueued, so a subsequent successful prompt still receives them.
- **Pending permissions can no longer double-resolve.** A concurrent `respond()` from a `stream`-mode caller and a session cleanup (cancel / disconnect / fatal) used to race; the cleanup paths now snapshot-and-clear the pending set before resolving.

Hardening:

- **Bounded buffers everywhere.** Per-session `session/update` notifications buffered before the first prompt are now capped (default 1000, configurable via `pendingUpdateBufferLimit`); when the cap is hit, the oldest are dropped and a single `raw` event surfaces the dropped count via `_meta.droppedNotifications` on the next prompt drain. The internal stderr line buffer is capped at 64 KiB; `runCommand` stdout/stderr buffers are capped at 1 MiB, both truncating from the front (preserving the most recent output).
- **Defensive stdout-noise filter.** ACP requires agents to write only ACP messages to stdout, but real CLIs occasionally print banners (`✔ Connected to ...`). Previously, the first non-JSON line crashed the connection with an opaque `AgentInitError`. Lines that don't start with `{` are now routed to `onStderr` with a `[stdout-noise]` prefix and dropped from the JSON-RPC stream; lines that do start with `{` pass through unchanged.
- **EPIPE / closed-stdin errors no longer escalate to `uncaughtException`.** `child.stdin`, `child.stdout`, and `child.stderr` all carry no-op error listeners. Writes against a dead subprocess fast-fail with a typed `AgentStdinClosedError` instead of either hanging or raising on the host process.

New error type: `AgentStdinClosedError` (`_tag: "StdinClosed"`).

New options: `LocalAgentConnectOptions.pendingUpdateBufferLimit`.

No public API changes other than the additions above. All 42 existing tests still pass; 14 new reliability tests cover the fixes.
