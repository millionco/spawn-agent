---
"spawn-agent": major
---

Rename package `use-local-agent` to `spawn-agent` and align the AI SDK provider surface with the Vercel AI SDK convention (factory `createSpawnAgent` drops the `Provider` suffix).

### Migration

| Before (`use-local-agent`)                                 | After (`spawn-agent`)                                      |
| ---------------------------------------------------------- | ---------------------------------------------------------- |
| `localAgent`                                               | `spawnAgent`                                               |
| `createLocalAgentProvider`                                 | `createSpawnAgent`                                         |
| `createLocalAgentSession`                                  | `createSpawnAgentSession`                                  |
| `LocalAgent` (class)                                       | `SpawnAgent`                                               |
| `LocalAgentProvider`, `LocalAgentProviderSettings`         | `SpawnAgentProvider`, `SpawnAgentProviderSettings`         |
| `LocalAgentLanguageModel`, `LocalAgentLanguageModelConfig` | `SpawnAgentLanguageModel`, `SpawnAgentLanguageModelConfig` |
| `LocalAgentSession`, `LocalAgentSessionOptions`            | `SpawnAgentSession`, `SpawnAgentSessionOptions`            |
| `LocalAgentConnectOptions`, `LocalAgentClientInfo`         | `SpawnAgentConnectOptions`, `SpawnAgentClientInfo`         |
| `LocalAgentError`, `LocalAgentErrorTag`                    | `SpawnAgentError`, `SpawnAgentErrorTag`                    |
| `providerOptions: { useLocalAgent: { command } }`          | `providerOptions: { spawnAgent: { command } }`             |

`model.provider` is now `"spawn-agent"`.
