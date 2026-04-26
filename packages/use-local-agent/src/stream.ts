import type { AgentAdapter } from "./adapter";
import type { SupportedAgentId } from "./constants";
import { LocalAgent, type LocalAgentConnectOptions } from "./local-agent";
import type { AgentEvent, AgentStream, ModelPreference, PromptInput, TurnResult } from "./types";

export interface StreamAgentOptions extends LocalAgentConnectOptions {
  readonly agent: AgentAdapter | SupportedAgentId;
  readonly prompt: PromptInput["prompt"];
  readonly meta?: Record<string, unknown>;
  readonly modelPreference?: ModelPreference;
  readonly signal?: AbortSignal;
}

export interface OneShotAgentStream extends AsyncIterable<AgentEvent>, PromiseLike<TurnResult> {
  readonly completion: Promise<TurnResult>;
  cancel(): Promise<void>;
}

export const streamAgent = (options: StreamAgentOptions): OneShotAgentStream => {
  const completion = (async (): Promise<{
    inner: AgentStream;
    agent: LocalAgent;
  }> => {
    const agent = await LocalAgent.connect(options.agent, {
      cwd: options.cwd,
      env: options.env,
      mcpServers: options.mcpServers,
      permission: options.permission,
      inactivityTimeoutMs: options.inactivityTimeoutMs,
      systemPrompt: options.systemPrompt,
      onStderr: options.onStderr,
    });
    const sessionId = await agent.createSession({ cwd: options.cwd });
    const inner = agent.prompt(sessionId, {
      prompt: options.prompt,
      meta: options.meta,
      modelPreference: options.modelPreference,
      signal: options.signal,
    });
    return { inner, agent };
  })();

  const completionPromise: Promise<TurnResult> = completion.then(
    async ({ inner, agent }) => {
      try {
        return await inner.completion;
      } finally {
        await agent.close();
      }
    },
    async (error) => {
      throw error;
    },
  );

  const oneShot: OneShotAgentStream = {
    completion: completionPromise,
    cancel: async () => {
      const { inner } = await completion.catch(() => ({
        inner: undefined as AgentStream | undefined,
      }));
      if (inner) await inner.cancel();
    },
    then: (onFulfilled, onRejected) => completionPromise.then(onFulfilled, onRejected),
    [Symbol.asyncIterator]: () => {
      let innerIterator: AsyncIterator<AgentEvent> | undefined;
      const ensureInner = async (): Promise<AsyncIterator<AgentEvent>> => {
        if (!innerIterator) {
          const { inner } = await completion;
          innerIterator = inner[Symbol.asyncIterator]();
        }
        return innerIterator;
      };
      return {
        next: async () => (await ensureInner()).next(),
        return: async (value?: unknown) => {
          if (innerIterator?.return) return innerIterator.return(value);
          return { value: undefined, done: true };
        },
      };
    },
  };
  return oneShot;
};

export interface GenerateAgentResult {
  readonly text: string;
  readonly thinking: string;
  readonly stopReason: string;
  readonly sessionId: string;
}

export const generateAgent = async (options: StreamAgentOptions): Promise<GenerateAgentResult> => {
  const stream = streamAgent(options);
  for await (const _ of stream) {
    void _;
  }
  const result = await stream.completion;
  return {
    text: result.text,
    thinking: result.thinking,
    stopReason: result.stopReason,
    sessionId: result.sessionId,
  };
};
