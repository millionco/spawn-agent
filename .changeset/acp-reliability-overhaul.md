---
"use-local-agent": minor
---

ACP reliability + spec coverage overhaul, plus reliability hardening for the subprocess plumbing.

## Spec coverage & SDK upgrade

- Bumps `@agentclientprotocol/sdk` peer dep to `^0.20.0`, picking up the upstream reliability rework: clean transport-failure handling (#103), final ndjson message flush (#119), no spurious unhandled rejection on transport errors (#122), notification/response ordering (#130), private-keyword cross-copy compatibility (#127), stable `closeSession`/`resumeSession` (#132).
- `loadSessionStreaming({ sessionId, cwd, ... })` exposes the replay updates emitted during `session/load` as an async iterable; existing `loadSession` preserved.
- Slash command helper: `prompt(sessionId, { command: { name, input? } })` formats `/<name> <input>` text content and validates against `available_commands_update`. New helpers: `commandsFor`, `modeStateFor`, `configOptionsFor`.
- New session-input field `additionalDirectories` (gated on `sessionCapabilities.additionalDirectories`) with absolute-path validation.
- `listSessions({ cwd?, cursor? })` now supports cursor pagination; new `streamAllSessions` auto-paginates.
- `_meta` trace context propagation via opt-in `traceContext: () => Record<string,string>` (filters to W3C-reserved `traceparent` / `tracestate` / `baggage`).
- Optional `terminal` capability: pass `terminal: TerminalHandlers` to advertise and forward all five `terminal/*` methods.
- Auth retry hook: `onAuthRequired(methods)` is invoked on `auth_required` (-32000) and re-runs `session/new` after a successful `authenticate`.
- Trace and dispose tuning: `onTrace`, `disposeGraceMs`, `envFilter` connect options.
- Adapter env fallbacks: `ANTHROPIC_API_KEY` (claude), `GITHUB_TOKEN` (copilot), `GEMINI_API_KEY` / `GOOGLE_API_KEY` (gemini).

## Reliability fixes

- **SIGKILL escalation now actually fires.** Both `connect.dispose()` and `runCommand` previously gated their SIGKILL fallback on `child.killed`, which Node sets as soon as the signal is *sent*, not when the child dies. If an agent ignored SIGTERM the host would hang forever on `agent.close()`. Replaced with a real "is the child still alive?" check via `child.exitCode === null && child.signalCode === null`.
- **Init no longer waits the full timeout when the subprocess crashes.** `LocalAgent.connect` / `fromConnectResult` now race the ACP `initialize` request against the subprocess close event, so a child that exits 5ms after spawn surfaces an `AgentConnectionClosedError` immediately (with the captured stderr tail) instead of timing out.
- **Spawn race**: fast-fails as `AgentSpawnError` when the subprocess cannot spawn, before the initialize timeout fires.
- **Fatal stderr signals captured during `initialize` now surface as the right error.** Previously, "Authentication failed" / "limits exceeded" lines printed during boot fired into an empty listener set; the auth/usage-limit error was silently lost. The dispatcher now buffers the first fatal error and `fromConnectResult` checks the buffer before/after init. Stderr fatal-pattern detection is also gated on a successful initialize, eliminating boot-banner false positives. `stderrFatalPatterns` lets callers override the auth/usage match lists.
- **`AbortSignal` already-aborted at `prompt()` is honored without sending `session/prompt`.** Synthesizes a `finish` event with `stopReason: "cancelled"`.
- **Inactivity-watchdog timer no longer leaks** when prompt-content validation throws. The watchdog also pauses while a permission request is pending in stream mode and treats permission events as activity.
- **`pendingConfigOptions` are no longer consumed by failed prompts.** Validation now runs before the config-options event is enqueued.
- **Pending permissions can no longer double-resolve.** Cleanup paths now snapshot-and-clear the pending set before resolving.

## Hardening

- **Bounded buffers everywhere.** Per-session `session/update` notifications buffered before the first prompt are capped (default 1000, configurable via `pendingUpdateBufferLimit`); when the cap is hit the oldest are dropped and a single `raw` event surfaces the dropped count via `_meta.droppedNotifications` on the next prompt drain. The internal stderr line buffer is capped at 64 KiB; `runCommand` stdout/stderr buffers are capped at 1 MiB.
- **Defensive stdout-noise filter.** Lines that don't start with `{` are now routed to `onStderr` with a `[stdout-noise]` prefix and dropped from the JSON-RPC stream; valid JSON lines pass through unchanged.
- **EPIPE / closed-stdin errors no longer escalate to `uncaughtException`.** `child.stdin`, `child.stdout`, `child.stderr` carry no-op error listeners. Writes against a dead subprocess fast-fail with a typed `AgentStdinClosedError`.
- **`runCommand` SIGTERM→SIGKILL escalation on timeout.**
- **Error wrapping preserves `cause.message`** when distinct from the wrapper's message.

## New API surface

New error types: `AgentStdinClosedError` (`_tag: "StdinClosed"`).
New options: `pendingUpdateBufferLimit`, `disposeGraceMs`, `onTrace`, `envFilter`, `stderrFatalPatterns`, `traceContext`, `onAuthRequired`, `terminal`.

No breaking changes to the public API.
