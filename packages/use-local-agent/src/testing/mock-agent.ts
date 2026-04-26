import type {
  Agent,
  AgentSideConnection,
  AuthenticateRequest,
  AuthenticateResponse,
  CancelNotification,
  CloseSessionRequest,
  CloseSessionResponse,
  ExtRequest,
  ExtResponse,
  ForkSessionRequest,
  ForkSessionResponse,
  InitializeRequest,
  InitializeResponse,
  ListSessionsRequest,
  ListSessionsResponse,
  LoadSessionRequest,
  LoadSessionResponse,
  NewSessionRequest,
  NewSessionResponse,
  PromptRequest,
  PromptResponse,
  ResumeSessionRequest,
  ResumeSessionResponse,
  SetSessionConfigOptionRequest,
  SetSessionConfigOptionResponse,
  SetSessionModeRequest,
  SetSessionModeResponse,
  SetSessionModelRequest,
  SetSessionModelResponse,
} from "@agentclientprotocol/sdk";
import {
  AgentSideConnection as AgentSideConnectionCtor,
  ClientSideConnection as ClientSideConnectionCtor,
  ndJsonStream,
} from "@agentclientprotocol/sdk";
import { LocalAgent, type LocalAgentConnectOptions } from "../local-agent";
import type { ConnectResult } from "../connect";

export interface MockAgentHandlers {
  initialize?: (request: InitializeRequest) => InitializeResponse | Promise<InitializeResponse>;
  authenticate?: (
    request: AuthenticateRequest,
  ) => AuthenticateResponse | Promise<AuthenticateResponse>;
  newSession?: (request: NewSessionRequest) => NewSessionResponse | Promise<NewSessionResponse>;
  loadSession?: (
    request: LoadSessionRequest,
    conn: AgentSideConnection,
  ) => LoadSessionResponse | Promise<LoadSessionResponse>;
  resumeSession?: (
    request: ResumeSessionRequest,
  ) => ResumeSessionResponse | Promise<ResumeSessionResponse>;
  closeSession?: (
    request: CloseSessionRequest,
  ) => CloseSessionResponse | Promise<CloseSessionResponse>;
  unstable_forkSession?: (
    request: ForkSessionRequest,
  ) => ForkSessionResponse | Promise<ForkSessionResponse>;
  listSessions?: (
    request: ListSessionsRequest,
  ) => ListSessionsResponse | Promise<ListSessionsResponse>;
  setSessionMode?: (
    request: SetSessionModeRequest,
  ) => SetSessionModeResponse | Promise<SetSessionModeResponse>;
  unstable_setSessionModel?: (
    request: SetSessionModelRequest,
  ) => SetSessionModelResponse | Promise<SetSessionModelResponse>;
  setSessionConfigOption?: (
    request: SetSessionConfigOptionRequest,
  ) => SetSessionConfigOptionResponse | Promise<SetSessionConfigOptionResponse>;
  prompt?: (
    request: PromptRequest,
    conn: AgentSideConnection,
  ) => PromptResponse | Promise<PromptResponse>;
  cancel?: (request: CancelNotification) => void | Promise<void>;
  extMethod?: (request: ExtRequest) => ExtResponse | Promise<ExtResponse>;
}

export interface ConnectMockAgentOptions extends LocalAgentConnectOptions {
  readonly adapterId?: string;
  readonly displayName?: string;
}

export interface MockAgentSession {
  readonly agent: LocalAgent;
  readonly mockConnection: AgentSideConnection;
  close(): Promise<void>;
}

const DEFAULT_INITIALIZE: InitializeResponse = {
  protocolVersion: 1,
  agentCapabilities: {
    loadSession: true,
    promptCapabilities: { image: true, audio: true, embeddedContext: true },
    mcpCapabilities: { http: true, sse: true },
  },
  agentInfo: { name: "mock-agent", title: "Mock Agent", version: "0.0.0" },
  authMethods: [],
};

const DEFAULT_NEW_SESSION = (): NewSessionResponse => ({
  sessionId: `mock-session-${Math.random().toString(36).slice(2, 8)}`,
});

class MockAcpAgent implements Agent {
  constructor(
    private readonly handlers: MockAgentHandlers,
    private readonly conn: () => AgentSideConnection,
  ) {}

  async initialize(request: InitializeRequest): Promise<InitializeResponse> {
    if (this.handlers.initialize) return this.handlers.initialize(request);
    return DEFAULT_INITIALIZE;
  }

  async authenticate(request: AuthenticateRequest): Promise<AuthenticateResponse> {
    if (this.handlers.authenticate) return this.handlers.authenticate(request);
    return {};
  }

  async newSession(request: NewSessionRequest): Promise<NewSessionResponse> {
    if (this.handlers.newSession) return this.handlers.newSession(request);
    return DEFAULT_NEW_SESSION();
  }

  async loadSession(request: LoadSessionRequest): Promise<LoadSessionResponse> {
    if (this.handlers.loadSession) return this.handlers.loadSession(request, this.conn());
    return {};
  }

  async resumeSession(request: ResumeSessionRequest): Promise<ResumeSessionResponse> {
    if (this.handlers.resumeSession) {
      return this.handlers.resumeSession(request);
    }
    return {};
  }

  async closeSession(request: CloseSessionRequest): Promise<CloseSessionResponse> {
    if (this.handlers.closeSession) {
      return this.handlers.closeSession(request);
    }
    return {};
  }

  async unstable_forkSession(request: ForkSessionRequest): Promise<ForkSessionResponse> {
    if (this.handlers.unstable_forkSession) {
      return this.handlers.unstable_forkSession(request);
    }
    throw new Error("not supported");
  }

  async listSessions(request: ListSessionsRequest): Promise<ListSessionsResponse> {
    if (this.handlers.listSessions) return this.handlers.listSessions(request);
    return { sessions: [] };
  }

  async setSessionMode(request: SetSessionModeRequest): Promise<SetSessionModeResponse> {
    if (this.handlers.setSessionMode) return this.handlers.setSessionMode(request);
    return {};
  }

  async unstable_setSessionModel(
    request: SetSessionModelRequest,
  ): Promise<SetSessionModelResponse> {
    if (this.handlers.unstable_setSessionModel) {
      return this.handlers.unstable_setSessionModel(request);
    }
    return {};
  }

  async setSessionConfigOption(
    request: SetSessionConfigOptionRequest,
  ): Promise<SetSessionConfigOptionResponse> {
    if (this.handlers.setSessionConfigOption) {
      return this.handlers.setSessionConfigOption(request);
    }
    return { configOptions: [] };
  }

  async prompt(request: PromptRequest): Promise<PromptResponse> {
    if (this.handlers.prompt) return this.handlers.prompt(request, this.conn());
    return { stopReason: "end_turn" };
  }

  async cancel(request: CancelNotification): Promise<void> {
    await this.handlers.cancel?.(request);
  }

  async extMethod(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (this.handlers.extMethod) {
      const result = await this.handlers.extMethod({ method, params } as ExtRequest);
      return (result as Record<string, unknown>) ?? {};
    }
    return {};
  }

  async extNotification(): Promise<void> {}
}

export const connectMockAgent = async (
  handlers: MockAgentHandlers,
  options: ConnectMockAgentOptions = {},
): Promise<MockAgentSession> => {
  const adapterId = options.adapterId ?? "mock";
  const adapterDisplayName = options.displayName ?? "Mock Agent";

  const clientToAgent = new TransformStream<Uint8Array, Uint8Array>();
  const agentToClient = new TransformStream<Uint8Array, Uint8Array>();

  let mockConnection: AgentSideConnection;
  const acpAgent = new MockAcpAgent(handlers, () => mockConnection);

  mockConnection = new AgentSideConnectionCtor(
    () => acpAgent,
    ndJsonStream(agentToClient.writable, clientToAgent.readable),
  );

  const { dispatcher, clientCapabilities, clientInfo, fatalErrorListeners, getFirstFatalError } =
    LocalAgent.buildDispatcher(options);

  const connection = new ClientSideConnectionCtor(
    () => ({
      sessionUpdate: async (notification) => dispatcher.onSessionUpdate(notification),
      requestPermission: async (request) => dispatcher.onPermissionRequest(request),
      ...(dispatcher.onReadTextFile ? { readTextFile: dispatcher.onReadTextFile } : {}),
      ...(dispatcher.onWriteTextFile ? { writeTextFile: dispatcher.onWriteTextFile } : {}),
      ...(dispatcher.onCreateTerminal ? { createTerminal: dispatcher.onCreateTerminal } : {}),
      ...(dispatcher.onTerminalOutput ? { terminalOutput: dispatcher.onTerminalOutput } : {}),
      ...(dispatcher.onReleaseTerminal ? { releaseTerminal: dispatcher.onReleaseTerminal } : {}),
      ...(dispatcher.onWaitForTerminalExit
        ? { waitForTerminalExit: dispatcher.onWaitForTerminalExit }
        : {}),
      ...(dispatcher.onKillTerminal ? { killTerminal: dispatcher.onKillTerminal } : {}),
    }),
    ndJsonStream(clientToAgent.writable, agentToClient.readable),
  );

  let resolveExit: (value: { exitCode: number | null; signal: NodeJS.Signals | null }) => void;
  const closed = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>(
    (resolveClose) => {
      resolveExit = resolveClose;
    },
  );

  const connectionResult: ConnectResult = {
    connection,
    child: undefined as unknown as ConnectResult["child"],
    adapterId,
    adapterDisplayName,
    closed,
    stderrTail: () => "",
    dispose: async () => {
      resolveExit({ exitCode: 0, signal: null });
    },
  };

  const localAgent = await LocalAgent.fromConnectResult(connectionResult, {
    options,
    dispatcher,
    clientCapabilities,
    clientInfo,
    fatalErrorListeners,
    getFirstFatalError,
  });

  return {
    agent: localAgent,
    mockConnection,
    close: async () => {
      await localAgent.close();
    },
  };
};

/**
 * Returns an `AgentAdapter` whose `resolve()` always points at a binary that
 * does not exist, so spawning it raises ENOENT. Useful for asserting that
 * `LocalAgent.connect` surfaces `AgentSpawnError` cleanly without leaking
 * unhandled rejections.
 */
export const withSpawnFailure = (
  id: string = "missing",
): {
  readonly id: string;
  readonly displayName: string;
  resolve(): Promise<{
    readonly bin: string;
    readonly args: readonly string[];
    readonly env: Readonly<Record<string, string>>;
  }>;
} => ({
  id,
  displayName: `Missing Adapter (${id})`,
  resolve: async () => ({
    bin: "/this/path/does/not/exist/intentionally-missing-binary-zzz",
    args: [],
    env: {},
  }),
});

/**
 * Drives a mock agent prompt handler that emits a session/update notification
 * and returns a response in the same microtask, exercising the SDK's
 * notification/response ordering guarantee (PR #130). Returns the prompt
 * handler that callers can pass to `connectMockAgent`.
 */
export const withSdkOutOfOrderRace = (chunks: readonly string[]): MockAgentHandlers["prompt"] => {
  return async (request: PromptRequest, conn: AgentSideConnection): Promise<PromptResponse> => {
    for (const chunk of chunks) {
      await conn.sessionUpdate({
        sessionId: request.sessionId,
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: chunk },
        },
      });
    }
    return { stopReason: "end_turn" };
  };
};
