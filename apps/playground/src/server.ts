import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import type { IncomingMessage, Server as HttpServer } from "node:http";
import { WebSocketServer, type WebSocket } from "ws";
import { LocalAgent, type AgentAdapter, type AgentEvent, type SessionId } from "use-local-agent";

const here = dirname(fileURLToPath(import.meta.url));
const echoAgentPath = resolve(here, "./echo-agent.mjs");

const echoAdapter: AgentAdapter = {
  id: "echo",
  displayName: "Echo Agent",
  resolve: async () => ({
    bin: process.execPath,
    args: [echoAgentPath],
    env: {},
  }),
};

interface IncomingMessageJson {
  readonly type: "prompt" | "cancel";
  readonly text?: string;
}

interface OutgoingMessageJson {
  readonly type: "ready" | "event" | "error" | "session" | "agent-info" | "stderr" | "closed";
  readonly [key: string]: unknown;
}

const formatEvent = (event: AgentEvent): string => {
  switch (event.type) {
    case "text-delta":
      return event.text;
    case "thinking-delta":
      return `\u001b[2m${event.text}\u001b[0m`;
    case "tool-call":
      return `\r\n\u001b[36m\u2192 ${event.tool}\u001b[0m\r\n`;
    case "tool-call-update":
      if (event.status === "completed") return `\u001b[32m\u2713 done\u001b[0m\r\n`;
      if (event.status === "failed") return `\u001b[31m\u2717 failed\u001b[0m\r\n`;
      return "";
    case "tool-call-cancelled":
      return `\u001b[33m\u2717 cancelled\u001b[0m\r\n`;
    case "plan":
      return `\r\n\u001b[35mplan: ${event.entries.length} steps\u001b[0m\r\n`;
    case "config-options":
      return `\r\n\u001b[2mconfig: ${event.options.map((option) => option.id).join(", ")}\u001b[0m\r\n`;
    case "available-commands":
      return `\r\n\u001b[2mcommands: ${event.commands.map((command) => command.name).join(", ")}\u001b[0m\r\n`;
    case "mode-changed":
      return `\r\n\u001b[2mmode: ${event.modeId}\u001b[0m\r\n`;
    case "session-info":
      return event.title ? `\r\n\u001b[2mtitle: ${event.title}\u001b[0m\r\n` : "";
    case "usage":
      return `\r\n\u001b[2musage: ${event.usage.used}/${event.usage.size}\u001b[0m\r\n`;
    case "permission-request":
      return `\r\n\u001b[33m? ${event.request.tool ?? "permission"}\u001b[0m\r\n`;
    case "finish":
      return `\r\n\u001b[2m[${event.stopReason}]\u001b[0m\r\n`;
    case "raw":
      return "";
  }
};

const send = (socket: WebSocket, payload: OutgoingMessageJson): void => {
  if (socket.readyState !== socket.OPEN) return;
  socket.send(JSON.stringify(payload));
};

const handleConnection = async (socket: WebSocket): Promise<void> => {
  let agent: LocalAgent | undefined;
  let sessionId: SessionId | undefined;
  let activeStreamCancel: (() => Promise<void>) | undefined;

  const fail = (error: unknown, kind: OutgoingMessageJson["type"] = "error"): void => {
    const message = error instanceof Error ? error.message : String(error);
    send(socket, { type: kind, message });
  };

  try {
    agent = await LocalAgent.connect(echoAdapter, {
      cwd: process.cwd(),
      permission: "auto-allow",
      inactivityTimeoutMs: 0,
      onStderr: (line) => send(socket, { type: "stderr", line }),
    });
    send(socket, {
      type: "agent-info",
      adapterId: agent.id,
      displayName: agent.displayName,
      protocolVersion: agent.protocolVersion,
      agentInfo: agent.agentInfo,
      authMethods: agent.authMethods,
    });
    sessionId = await agent.createSession({ cwd: process.cwd() });
    send(socket, { type: "session", sessionId });
    send(socket, { type: "ready" });
  } catch (error) {
    fail(error);
    socket.close();
    return;
  }

  socket.on("message", async (rawMessage) => {
    if (!agent || !sessionId) return;
    let parsed: IncomingMessageJson;
    try {
      parsed = JSON.parse(rawMessage.toString()) as IncomingMessageJson;
    } catch (error) {
      fail(error);
      return;
    }

    if (parsed.type === "cancel") {
      await activeStreamCancel?.();
      return;
    }

    if (parsed.type !== "prompt" || typeof parsed.text !== "string") return;

    try {
      const stream = agent.prompt(sessionId, { prompt: parsed.text });
      activeStreamCancel = () => stream.cancel();
      try {
        for await (const event of stream) {
          send(socket, { type: "event", event, formatted: formatEvent(event) });
        }
      } finally {
        activeStreamCancel = undefined;
      }
    } catch (error) {
      fail(error, "error");
    }
  });

  socket.on("close", async () => {
    activeStreamCancel = undefined;
    await agent?.close().catch(() => {});
  });
};

export const attachWebSocketBridge = (httpServer: HttpServer): WebSocketServer => {
  const webSocketServer = new WebSocketServer({ noServer: true });
  httpServer.on("upgrade", (request: IncomingMessage, socket, head) => {
    if (request.url !== "/agent") {
      socket.destroy();
      return;
    }
    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      void handleConnection(webSocket);
    });
  });
  return webSocketServer;
};

export const ECHO_AGENT_ADAPTER = echoAdapter;
