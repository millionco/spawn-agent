import { spawn } from "node:child_process";
import {
  AgentSideConnection as AgentSideConnectionCtor,
  ClientSideConnection as ClientSideConnectionCtor,
  ndJsonStream,
} from "@agentclientprotocol/sdk";
import { describe, expect, it } from "vite-plus/test";
import { RUN_COMMAND_BUFFER_LIMIT_BYTES, STDERR_LINE_BUFFER_LIMIT_BYTES } from "../src/constants";
import type { ConnectResult } from "../src/connect";
import {
  AgentConnectionClosedError,
  AgentInitTimeoutError,
  AgentUnauthenticatedError,
  AgentUsageLimitError,
  InvalidPromptContentError,
} from "../src/errors";
import { LocalAgent } from "../src/local-agent";
import { connectMockAgent } from "../src/testing/mock-agent";
import type { AgentEvent, SessionId } from "../src/types";
import { appendCapped } from "../src/utils/cap-buffer";
import { filterStdoutNoise } from "../src/utils/filter-stdout-noise";
import { isProcessAlive } from "../src/utils/process-alive";
import { runCommand } from "../src/utils/run-command";
import type { Clock } from "../src/utils/clock";

const makeFakeClock = (): {
  clock: Clock;
  advance: (ms: number) => void;
  pendingHandleCount: () => number;
} => {
  let current = 0;
  const handles = new Set<{ deadline: number; callback: () => void }>();
  const clock: Clock = {
    now: () => current,
    setTimeout: (callback, ms) => {
      const handle = { deadline: current + ms, callback };
      handles.add(handle);
      return {
        clear: () => handles.delete(handle),
      };
    },
  };
  const advance = (ms: number): void => {
    current += ms;
    for (const handle of [...handles]) {
      if (current >= handle.deadline) {
        handles.delete(handle);
        handle.callback();
      }
    }
  };
  return { clock, advance, pendingHandleCount: () => handles.size };
};

interface ManualConnectResult extends ConnectResult {
  resolveExit: (exit: { exitCode: number | null; signal: NodeJS.Signals | null }) => void;
}

const buildManualConnect = (options: {
  initializeBehavior: "hang" | "ok";
  adapterId?: string;
  stderrTail?: string;
}): {
  connectionResult: ManualConnectResult;
  agentSide: ReturnType<typeof connectMockAgentSide>;
} => {
  const adapterId = options.adapterId ?? "manual";
  const clientToAgent = new TransformStream<Uint8Array, Uint8Array>();
  const agentToClient = new TransformStream<Uint8Array, Uint8Array>();

  const agentSide = connectMockAgentSide(
    {
      initialize: (_request) => {
        if (options.initializeBehavior === "hang") {
          return new Promise(() => {}) as never;
        }
        return {
          protocolVersion: 1,
          agentCapabilities: {},
        };
      },
    },
    agentToClient.writable,
    clientToAgent.readable,
  );

  const connection = new ClientSideConnectionCtor(
    () => ({
      sessionUpdate: async () => {},
      requestPermission: async () => ({ outcome: { outcome: "cancelled" } }),
    }),
    ndJsonStream(clientToAgent.writable, agentToClient.readable),
  );

  let resolveExit: (exit: {
    exitCode: number | null;
    signal: NodeJS.Signals | null;
  }) => void = () => {};
  const closed = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>(
    (resolveClosed) => {
      resolveExit = resolveClosed;
    },
  );

  const connectionResult: ManualConnectResult = {
    connection,
    child: undefined as unknown as ConnectResult["child"],
    adapterId,
    adapterDisplayName: adapterId,
    closed,
    stderrTail: () => options.stderrTail ?? "",
    dispose: async () => {
      resolveExit({ exitCode: 0, signal: null });
    },
    resolveExit,
  };

  return { connectionResult, agentSide };
};

const connectMockAgentSide = (
  handlers: {
    initialize?: (request: unknown) => Promise<unknown> | unknown;
  },
  writable: WritableStream<Uint8Array>,
  readable: ReadableStream<Uint8Array>,
): unknown => {
  return new AgentSideConnectionCtor(
    () => ({
      initialize: async (request: unknown) => {
        if (handlers.initialize) return handlers.initialize(request);
        return { protocolVersion: 1 };
      },
      authenticate: async () => ({}),
      newSession: async () => ({ sessionId: "manual-session" }),
      loadSession: async () => ({}),
      unstable_resumeSession: async () => ({}),
      unstable_closeSession: async () => ({}),
      listSessions: async () => ({ sessions: [] }),
      setSessionMode: async () => ({}),
      unstable_setSessionModel: async () => ({}),
      setSessionConfigOption: async () => ({ configOptions: [] }),
      prompt: async () => ({ stopReason: "end_turn" as const }),
      cancel: async () => {},
      extMethod: async () => ({}),
      extNotification: async () => {},
    }),
    ndJsonStream(writable, readable),
  );
};

describe("reliability: helpers", () => {
  it("appendCapped truncates from the front, preserving the tail", () => {
    expect(appendCapped("hello", " world", 100)).toBe("hello world");
    expect(appendCapped("a".repeat(80), "b".repeat(50), 100)).toHaveLength(100);
    expect(appendCapped("a".repeat(80), "b".repeat(50), 100).endsWith("b".repeat(50))).toBe(true);
    expect(appendCapped("anything", "x", 0)).toBe("anythingx");
  });

  it("filterStdoutNoise lets JSON lines pass and routes non-JSON to onNoise", async () => {
    const noise: string[] = [];
    const passed: string[] = [];
    const encoder = new TextEncoder();
    const decoder = new TextDecoder();
    const source = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(encoder.encode("\u2713 Connected\n"));
        controller.enqueue(encoder.encode('{"jsonrpc":"2.0","id":1}\n'));
        controller.enqueue(encoder.encode("starting up...\n"));
        controller.enqueue(encoder.encode('{"jsonrpc":"2.0","id":2}\n'));
        controller.close();
      },
    });

    const filtered = filterStdoutNoise(source, (line) => noise.push(line));
    const reader = filtered.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      passed.push(decoder.decode(value));
    }

    expect(noise).toEqual(["\u2713 Connected", "starting up..."]);
    expect(passed.join("")).toBe('{"jsonrpc":"2.0","id":1}\n{"jsonrpc":"2.0","id":2}\n');
  });
});

describe("reliability: process-alive helper", () => {
  it("isProcessAlive returns false after a child has exited", async () => {
    const child = spawn(process.execPath, ["-e", "process.exit(0)"], { stdio: "ignore" });
    await new Promise((resolveExit) => child.once("close", resolveExit));
    expect(isProcessAlive(child)).toBe(false);
  });

  it("isProcessAlive returns true while the child is running", async () => {
    const child = spawn(process.execPath, ["-e", "setTimeout(()=>{}, 5000)"], { stdio: "ignore" });
    try {
      expect(isProcessAlive(child)).toBe(true);
    } finally {
      child.kill("SIGKILL");
      await new Promise((resolveExit) => child.once("close", resolveExit));
    }
  });
});

describe("reliability: runCommand caps", () => {
  it("caps oversized stderr at the configured limit and exits cleanly", async () => {
    const result = await runCommand(
      process.execPath,
      ["-e", "process.stderr.write('x'.repeat(2_000_000)); process.exit(0)"],
      { timeoutMs: 10_000 },
    );
    expect(result.exitCode).toBe(0);
    expect(result.stderr.length).toBeLessThanOrEqual(RUN_COMMAND_BUFFER_LIMIT_BYTES);
    expect(result.stderr.length).toBeGreaterThan(0);
  });
});

describe("reliability: prompt validation does not leak inactivity timer", () => {
  it("clears scheduled inactivity handle when validation fails", async () => {
    const fake = makeFakeClock();
    const session = await connectMockAgent(
      {
        initialize: () => ({
          protocolVersion: 1,
          agentCapabilities: { promptCapabilities: {} },
        }),
        newSession: () => ({ sessionId: "s1" }),
      },
      { inactivityTimeoutMs: 1000, clock: fake.clock },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const stream = session.agent.prompt(sessionId, {
      prompt: [{ type: "image", mimeType: "image/png", data: "AAAA" }],
    });
    await expect(stream.completion).rejects.toBeInstanceOf(InvalidPromptContentError);
    expect(fake.pendingHandleCount()).toBe(0);
    await session.close();
  });
});

describe("reliability: pending-update buffer cap", () => {
  it("caps buffered notifications and emits a dropped-count warning on first prompt", async () => {
    const session = await connectMockAgent(
      {
        newSession: () => ({ sessionId: "s1" }),
        prompt: () => ({ stopReason: "end_turn" }),
      },
      { pendingUpdateBufferLimit: 5 },
    );

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    for (let chunkIndex = 0; chunkIndex < 12; chunkIndex += 1) {
      await session.mockConnection.sessionUpdate({
        sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: `${chunkIndex}-` },
        },
      });
    }
    await new Promise((resolveSleep) => setTimeout(resolveSleep, 20));

    const stream = session.agent.prompt(sessionId, { prompt: "x" });
    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);

    const dropWarning = events.find(
      (event) =>
        event.type === "raw" &&
        (event.update as unknown as { sessionUpdate: string }).sessionUpdate ===
          "session_info_update",
    );
    expect(dropWarning).toBeDefined();
    if (dropWarning?.type === "raw") {
      const meta = (dropWarning.update as unknown as { _meta?: { droppedNotifications?: number } })
        ._meta;
      expect(meta?.droppedNotifications).toBe(7);
    }

    const textDeltas = events.filter((event) => event.type === "text-delta");
    expect(textDeltas).toHaveLength(5);
    await session.close();
  });
});

describe("reliability: AbortSignal short-circuit", () => {
  it("does not call the agent when prompt() is invoked with an already-aborted signal", async () => {
    let promptInvocations = 0;
    const session = await connectMockAgent({
      newSession: () => ({ sessionId: "s1" }),
      prompt: () => {
        promptInvocations += 1;
        return { stopReason: "end_turn" };
      },
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const controller = new AbortController();
    controller.abort();

    const stream = session.agent.prompt(sessionId, {
      prompt: "hi",
      signal: controller.signal,
    });
    const events: AgentEvent[] = [];
    for await (const event of stream) events.push(event);
    const result = await stream.completion;

    expect(promptInvocations).toBe(0);
    expect(result.stopReason).toBe("cancelled");
    expect(result.text).toBe("");
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("finish");
    if (events[0]?.type === "finish") expect(events[0].stopReason).toBe("cancelled");
    await session.close();
  });
});

describe("reliability: config-options preserved across failed validation", () => {
  it("config-options remain pending if first prompt fails validation, surface on second prompt", async () => {
    const session = await connectMockAgent({
      initialize: () => ({
        protocolVersion: 1,
        agentCapabilities: { promptCapabilities: { embeddedContext: true } },
      }),
      newSession: () => ({
        sessionId: "s1",
        configOptions: [
          {
            id: "model",
            name: "Model",
            type: "select",
            currentValue: "fast",
            options: [{ value: "fast", name: "Fast" }],
          },
        ],
      }),
      prompt: () => ({ stopReason: "end_turn" }),
    });

    const sessionId = (await session.agent.createSession({ cwd: "/tmp" })) as SessionId;
    const failed = session.agent.prompt(sessionId, {
      prompt: [{ type: "image", mimeType: "image/png", data: "AAAA" }],
    });
    await expect(failed.completion).rejects.toBeInstanceOf(InvalidPromptContentError);

    const second = session.agent.prompt(sessionId, { prompt: "hi" });
    const events: AgentEvent[] = [];
    for await (const event of second) events.push(event);
    expect(events[0]?.type).toBe("config-options");
    if (events[0]?.type === "config-options") {
      expect(events[0].options).toHaveLength(1);
      expect(events[0].options[0]?.id).toBe("model");
    }
    await session.close();
  });
});

describe("reliability: init races against subprocess exit", () => {
  it("rejects fast with AgentConnectionClosedError when the subprocess exits before responding", async () => {
    const { connectionResult } = buildManualConnect({
      initializeBehavior: "hang",
      stderrTail: "boom",
    });
    const { dispatcher, clientCapabilities, clientInfo, fatalErrorListeners, getFirstFatalError } =
      LocalAgent.buildDispatcher({});

    setTimeout(() => connectionResult.resolveExit({ exitCode: 7, signal: null }), 25);

    const start = Date.now();
    await expect(
      LocalAgent.fromConnectResult(connectionResult, {
        options: { initializeTimeoutMs: 30_000 },
        dispatcher,
        clientCapabilities,
        clientInfo,
        fatalErrorListeners,
        getFirstFatalError,
      }),
    ).rejects.toBeInstanceOf(AgentConnectionClosedError);
    expect(Date.now() - start).toBeLessThan(5_000);
  });

  it("preserves AgentInitTimeoutError when no subprocess exit happens", async () => {
    const { connectionResult } = buildManualConnect({ initializeBehavior: "hang" });
    const { dispatcher, clientCapabilities, clientInfo, fatalErrorListeners, getFirstFatalError } =
      LocalAgent.buildDispatcher({});

    await expect(
      LocalAgent.fromConnectResult(connectionResult, {
        options: { initializeTimeoutMs: 50 },
        dispatcher,
        clientCapabilities,
        clientInfo,
        fatalErrorListeners,
        getFirstFatalError,
      }),
    ).rejects.toBeInstanceOf(AgentInitTimeoutError);
  });
});

describe("reliability: fatal stderr during init", () => {
  it("surfaces fatal auth error captured before initialize resolves", async () => {
    const { connectionResult } = buildManualConnect({ initializeBehavior: "ok" });
    const {
      dispatcher,
      clientCapabilities,
      clientInfo,
      fatalErrorListeners,
      onFatalError,
      getFirstFatalError,
    } = LocalAgent.buildDispatcher({});

    onFatalError(new AgentUnauthenticatedError("manual", "boot-time auth failure"));

    await expect(
      LocalAgent.fromConnectResult(connectionResult, {
        options: { initializeTimeoutMs: 1_000 },
        dispatcher,
        clientCapabilities,
        clientInfo,
        fatalErrorListeners,
        getFirstFatalError,
      }),
    ).rejects.toBeInstanceOf(AgentUnauthenticatedError);
  });

  it("surfaces usage-limit error captured before initialize resolves", async () => {
    const { connectionResult } = buildManualConnect({ initializeBehavior: "ok" });
    const {
      dispatcher,
      clientCapabilities,
      clientInfo,
      fatalErrorListeners,
      onFatalError,
      getFirstFatalError,
    } = LocalAgent.buildDispatcher({});

    onFatalError(new AgentUsageLimitError("manual", "limits exceeded for plan"));

    await expect(
      LocalAgent.fromConnectResult(connectionResult, {
        options: { initializeTimeoutMs: 1_000 },
        dispatcher,
        clientCapabilities,
        clientInfo,
        fatalErrorListeners,
        getFirstFatalError,
      }),
    ).rejects.toBeInstanceOf(AgentUsageLimitError);
  });
});

describe("reliability: stderr line buffer cap (constant exported)", () => {
  it("STDERR_LINE_BUFFER_LIMIT_BYTES is sane", () => {
    expect(STDERR_LINE_BUFFER_LIMIT_BYTES).toBeGreaterThanOrEqual(8 * 1024);
  });
});
