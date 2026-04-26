import { WTerm } from "@wterm/dom";
import "@wterm/dom/css";

const terminalElement = document.getElementById("terminal");
const formElement = document.getElementById("prompt-form");
const inputElement = document.getElementById("prompt-input");
const cancelButton = document.getElementById("cancel");
const statusElement = document.getElementById("status");

if (
  !(terminalElement instanceof HTMLElement) ||
  !(formElement instanceof HTMLFormElement) ||
  !(inputElement instanceof HTMLInputElement) ||
  !(cancelButton instanceof HTMLButtonElement) ||
  !(statusElement instanceof HTMLElement)
) {
  throw new Error("playground DOM not initialized");
}

const term = new WTerm(terminalElement, {
  cols: 100,
  rows: 24,
  cursorBlink: true,
});
await term.init();

const setStatus = (
  label: string,
  state: "disconnected" | "ready" | "streaming" | "error",
): void => {
  statusElement.textContent = label;
  statusElement.dataset.state = state;
};

setStatus("connecting…", "disconnected");

const wsUrl = `${window.location.protocol === "https:" ? "wss" : "ws"}://${window.location.host}/agent`;
const socket = new WebSocket(wsUrl);

let streaming = false;
const setStreaming = (value: boolean): void => {
  streaming = value;
  inputElement.disabled = value;
  setStatus(value ? "streaming…" : "ready", value ? "streaming" : "ready");
};

socket.addEventListener("open", () => {
  setStatus("handshaking…", "disconnected");
});

socket.addEventListener("close", () => {
  setStatus("disconnected", "disconnected");
});

socket.addEventListener("error", () => {
  setStatus("connection error", "error");
});

interface ServerMessage {
  type: string;
  formatted?: string;
  message?: string;
  line?: string;
  event?: { type: string };
  sessionId?: string;
  protocolVersion?: number;
  displayName?: string;
}

socket.addEventListener("message", (rawEvent) => {
  const text = typeof rawEvent.data === "string" ? rawEvent.data : rawEvent.data.toString();
  let payload: ServerMessage;
  try {
    payload = JSON.parse(text) as ServerMessage;
  } catch {
    return;
  }

  switch (payload.type) {
    case "agent-info": {
      term.write(
        `\u001b[2m\u2192 connected to ${payload.displayName} (ACP v${payload.protocolVersion})\u001b[0m\r\n`,
      );
      return;
    }
    case "session": {
      term.write(`\u001b[2m\u2192 session ${payload.sessionId}\u001b[0m\r\n\r\n`);
      return;
    }
    case "ready": {
      setStreaming(false);
      return;
    }
    case "event": {
      if (payload.formatted) term.write(payload.formatted);
      if (payload.event?.type === "finish") {
        setStreaming(false);
        inputElement.focus();
      }
      return;
    }
    case "stderr": {
      if (payload.line) term.write(`\u001b[31m[stderr] ${payload.line}\u001b[0m\r\n`);
      return;
    }
    case "error": {
      term.write(`\r\n\u001b[31merror: ${payload.message ?? "unknown"}\u001b[0m\r\n`);
      setStatus("error", "error");
      setStreaming(false);
      return;
    }
    case "closed": {
      setStatus("closed", "disconnected");
      return;
    }
  }
});

formElement.addEventListener("submit", (event) => {
  event.preventDefault();
  const text = inputElement.value;
  if (!text || streaming) return;
  term.write(`\r\n\u001b[1m$ ${text}\u001b[0m\r\n`);
  socket.send(JSON.stringify({ type: "prompt", text }));
  setStreaming(true);
  inputElement.value = "";
});

cancelButton.addEventListener("click", () => {
  if (!streaming) return;
  socket.send(JSON.stringify({ type: "cancel" }));
});

inputElement.focus();
