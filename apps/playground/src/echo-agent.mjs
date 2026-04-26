#!/usr/bin/env node
// Real ACP agent fixture used by the playground and e2e tests.
// Speaks ACP over stdio. Behavior depends on the prompt body:
//   "ping"           -> streams "pong"
//   "/tool"          -> emits a tool_call + tool_call_update completed
//   "/cancel"        -> waits for session/cancel, then resolves with stopReason: cancelled
//   "/usage"         -> emits a usage_update notification
//   "/auth"          -> rejects with JSON-RPC -32000 (auth_required)
//   anything else    -> echoes the input back as text
import { Readable } from "node:stream";
import { AgentSideConnection, RequestError, ndJsonStream } from "@agentclientprotocol/sdk";

const stdoutWebStream = new WritableStream({
  write: (chunk) =>
    new Promise((resolve, reject) => {
      process.stdout.write(chunk, (error) => (error ? reject(error) : resolve()));
    }),
});
const stdinWebStream = Readable.toWeb(process.stdin);

const stream = ndJsonStream(stdoutWebStream, stdinWebStream);

let sessionCounter = 0;
let nextToolCallId = 1;
const cancelHandlers = new Map();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const agent = {
  initialize: async () => ({
    protocolVersion: 1,
    agentCapabilities: {
      loadSession: true,
      promptCapabilities: { embeddedContext: true },
      mcpCapabilities: {},
      sessionCapabilities: { close: {}, resume: {}, list: {} },
    },
    agentInfo: { name: "echo-agent", title: "Echo Agent", version: "0.0.0" },
    authMethods: [{ id: "test-method", name: "Test method" }],
  }),

  authenticate: async () => ({}),

  newSession: async () => {
    const sessionId = `echo-session-${++sessionCounter}`;
    return {
      sessionId,
      configOptions: [
        {
          id: "model",
          name: "Model",
          type: "select",
          currentValue: "fast",
          options: [
            { value: "fast", name: "Fast" },
            { value: "slow", name: "Slow" },
          ],
        },
      ],
    };
  },

  loadSession: async () => ({}),
  unstable_resumeSession: async () => ({}),
  unstable_closeSession: async () => ({}),
  listSessions: async () => ({ sessions: [] }),
  setSessionMode: async () => ({}),
  setSessionConfigOption: async (params) => ({
    configOptions: [
      {
        id: params.configId,
        name: "Model",
        type: "select",
        currentValue: typeof params.value === "boolean" ? "fast" : params.value,
        options: [
          { value: "fast", name: "Fast" },
          { value: "slow", name: "Slow" },
        ],
      },
    ],
  }),

  prompt: async (params) => {
    const text = params.prompt
      .filter((block) => block.type === "text")
      .map((block) => block.text)
      .join("\n")
      .trim();

    const cancelled = { value: false };
    cancelHandlers.set(params.sessionId, () => {
      cancelled.value = true;
    });

    try {
      if (text === "/auth") {
        throw RequestError.authRequired();
      }

      if (text === "/die") {
        await connection.sessionUpdate({
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "about to die..." },
          },
        });
        setTimeout(() => process.exit(7), 30);
        await sleep(500);
        return { stopReason: "end_turn" };
      }

      if (text === "/tool") {
        const toolCallId = `tc-${nextToolCallId++}`;
        await connection.sessionUpdate({
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call",
            toolCallId,
            title: "List files",
            kind: "execute",
            status: "in_progress",
          },
        });
        await sleep(20);
        if (cancelled.value) return { stopReason: "cancelled" };
        await connection.sessionUpdate({
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "tool_call_update",
            toolCallId,
            status: "completed",
            content: [{ type: "content", content: { type: "text", text: "ok" } }],
          },
        });
        return { stopReason: "end_turn" };
      }

      if (text === "/usage") {
        await connection.sessionUpdate({
          sessionId: params.sessionId,
          update: { sessionUpdate: "usage_update", size: 200000, used: 1234 },
        });
        return { stopReason: "end_turn" };
      }

      if (text === "/cancel") {
        for (let i = 0; i < 200; i += 1) {
          if (cancelled.value) return { stopReason: "cancelled" };
          await sleep(20);
        }
        return { stopReason: "end_turn" };
      }

      const reply = text === "ping" ? "pong" : text === "" ? "(empty)" : text;
      for (const character of reply) {
        if (cancelled.value) return { stopReason: "cancelled" };
        await connection.sessionUpdate({
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: character },
          },
        });
        await sleep(8);
      }
      await connection.sessionUpdate({
        sessionId: params.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: "\n" },
        },
      });
      return { stopReason: "end_turn" };
    } finally {
      cancelHandlers.delete(params.sessionId);
    }
  },

  cancel: async (params) => {
    const handler = cancelHandlers.get(params.sessionId);
    if (handler) handler();
  },
};

const connection = new AgentSideConnection(() => agent, stream);

await connection.closed;
