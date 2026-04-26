import type {
  AuthMethod,
  ContentBlock,
  Implementation,
  InitializeResponse,
  McpServer,
  RequestPermissionRequest,
  RequestPermissionResponse,
  SessionConfigOption,
  SessionModeState,
  SessionNotification,
  SessionUpdate,
} from "@agentclientprotocol/sdk";
import type * as schema from "@agentclientprotocol/sdk";
import type { AgentAdapter } from "./adapter";
import { builtInAdapter } from "./adapters";
import {
  ACP_PROTOCOL_VERSION,
  AUTH_FAILURE_PATTERNS,
  DEFAULT_INACTIVITY_TIMEOUT_MS,
  DEFAULT_INITIALIZE_TIMEOUT_MS,
  PACKAGE_NAME,
  PACKAGE_TITLE,
  PACKAGE_VERSION,
  PENDING_UPDATE_BUFFER_LIMIT_PER_SESSION,
  USAGE_LIMIT_PATTERNS,
  type SupportedAgentId,
} from "./constants";
import { connect, type ConnectResult } from "./connect";
import {
  AgentCancelledError,
  AgentConnectionClosedError,
  AgentInactivityError,
  AgentInitError,
  AgentInitTimeoutError,
  AgentSessionCreateError,
  AgentSessionLoadError,
  AgentStreamError,
  AgentUnauthenticatedError,
  AgentUsageLimitError,
  CapabilityNotSupportedError,
  InvalidPromptContentError,
  LocalAgentError,
  ProtocolVersionMismatchError,
  isAuthRequiredJsonRpcError,
  isMethodNotFoundJsonRpcError,
} from "./errors";
import { autoAllow, autoAllowOnce, autoReject, type PermissionPolicy } from "./permission";
import type {
  AgentEvent,
  AgentStream,
  CreateSessionInput,
  LoadSessionInput,
  PendingPermission,
  PromptInput,
  SessionId,
  TurnResult,
  UsageReport,
} from "./types";
import { AsyncQueue } from "./utils/async-queue";
import { realClock, type Clock } from "./utils/clock";
import { extractErrorDetails } from "./utils/extract-error-details";
import { hasStringMessage } from "./utils/has-string-message";
import { swallowRejection } from "./utils/swallow-rejection";

export interface ClientDispatcher {
  onSessionUpdate: (notification: SessionNotification) => void;
  onPermissionRequest: (request: RequestPermissionRequest) => Promise<RequestPermissionResponse>;
  onReadTextFile?: (params: schema.ReadTextFileRequest) => Promise<schema.ReadTextFileResponse>;
  onWriteTextFile?: (params: schema.WriteTextFileRequest) => Promise<schema.WriteTextFileResponse>;
}

export interface LocalAgentClientInfo {
  readonly name: string;
  readonly title?: string;
  readonly version: string;
}

export interface FileSystemHandlers {
  readTextFile?(params: schema.ReadTextFileRequest): Promise<schema.ReadTextFileResponse>;
  writeTextFile?(params: schema.WriteTextFileRequest): Promise<schema.WriteTextFileResponse>;
}

export interface LocalAgentConnectOptions {
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string>>;
  readonly mcpServers?: readonly McpServer[];
  readonly permission?: PermissionPolicy;
  readonly inactivityTimeoutMs?: number;
  readonly initializeTimeoutMs?: number;
  readonly systemPrompt?: string;
  readonly clientInfo?: LocalAgentClientInfo;
  readonly fileSystem?: FileSystemHandlers;
  readonly clock?: Clock;
  readonly onStderr?: (line: string) => void;
  readonly stderrTailLimit?: number;
  readonly pendingUpdateBufferLimit?: number;
}

interface SessionState {
  readonly id: SessionId;
  readonly cwd: string;
  readonly mcpServers: readonly McpServer[];
  readonly meta?: Record<string, unknown>;
  readonly systemPrompt?: string;
  pendingConfigOptions?: readonly SessionConfigOption[];
  modeState?: SessionModeState;
  activeStream: ActiveStreamState | undefined;
  pendingPermissions: Set<PendingPermissionInternal>;
  inFlightToolCalls: Map<string, { tool: string }>;
  droppedPendingUpdateCount: number;
}

interface PendingPermissionInternal {
  readonly request: RequestPermissionRequest;
  readonly resolve: (response: RequestPermissionResponse) => void;
}

interface ActiveStreamState {
  readonly events: AsyncQueue<AgentEvent>;
  textBuffer: string;
  thinkingBuffer: string;
  lastUsage?: UsageReport;
  lastActivityAt: number;
  inactivityTimer?: { clear(): void };
  cancelled: boolean;
  forceFail?: (error: Error) => void;
}

const isMeaningfulActivity = (update: SessionUpdate): boolean =>
  update.sessionUpdate === "agent_message_chunk" ||
  update.sessionUpdate === "agent_thought_chunk" ||
  update.sessionUpdate === "tool_call" ||
  update.sessionUpdate === "tool_call_update" ||
  update.sessionUpdate === "plan";

const matchesAny = (line: string, patterns: ReadonlyArray<string>): boolean => {
  const lower = line.toLowerCase();
  return patterns.some((pattern) => lower.includes(pattern));
};

const toContentBlocks = (prompt: PromptInput["prompt"]): ContentBlock[] => {
  if (typeof prompt === "string") return [{ type: "text", text: prompt }];
  return [...prompt];
};

const PERMISSION_MODE_PATTERN = /invalid permissions\.defaultmode/i;

export class LocalAgent {
  readonly id: string;
  readonly displayName: string;
  readonly protocolVersion: number;
  readonly agentCapabilities: schema.AgentCapabilities;
  readonly agentInfo?: Implementation;
  readonly authMethods: readonly AuthMethod[];
  readonly clientCapabilities: schema.ClientCapabilities;
  readonly clientInfo: LocalAgentClientInfo;

  #connection: ConnectResult;
  #permissionResolver: (request: RequestPermissionRequest) => Promise<RequestPermissionResponse>;
  #permissionStream: boolean;
  #defaultCwd: string;
  #defaultMcpServers: readonly McpServer[];
  #defaultSystemPrompt?: string;
  #inactivityTimeoutMs: number;
  #pendingUpdateBufferLimit: number;
  #clock: Clock;
  #sessions = new Map<SessionId, SessionState>();
  #pendingUpdates = new Map<string, SessionNotification[]>();
  #fatalError?: AgentUnauthenticatedError | AgentUsageLimitError;
  #closed = false;
  #closeReason?: AgentConnectionClosedError | AgentUnauthenticatedError | AgentUsageLimitError;

  private constructor(
    connectionResult: ConnectResult,
    options: LocalAgentConnectOptions,
    dispatcher: ClientDispatcher,
    initResponse: InitializeResponse,
    clientCapabilities: schema.ClientCapabilities,
    clientInfo: LocalAgentClientInfo,
  ) {
    this.#connection = connectionResult;
    this.id = connectionResult.adapterId;
    this.displayName = connectionResult.adapterDisplayName;
    this.protocolVersion = initResponse.protocolVersion;
    this.agentCapabilities = initResponse.agentCapabilities ?? {};
    this.agentInfo = initResponse.agentInfo ?? undefined;
    this.authMethods = initResponse.authMethods ?? [];
    this.clientCapabilities = clientCapabilities;
    this.clientInfo = clientInfo;
    this.#defaultCwd = options.cwd ?? process.cwd();
    this.#defaultMcpServers = options.mcpServers ?? [];
    this.#defaultSystemPrompt = options.systemPrompt;
    this.#inactivityTimeoutMs = options.inactivityTimeoutMs ?? DEFAULT_INACTIVITY_TIMEOUT_MS;
    this.#pendingUpdateBufferLimit =
      options.pendingUpdateBufferLimit ?? PENDING_UPDATE_BUFFER_LIMIT_PER_SESSION;
    this.#clock = options.clock ?? realClock;
    const policy: PermissionPolicy = options.permission ?? "auto-allow";
    this.#permissionStream = policy === "stream";
    this.#permissionResolver = LocalAgent.#buildPermissionResolver(policy);
    dispatcher.onSessionUpdate = (notification) => this.#dispatchSessionUpdate(notification);
    dispatcher.onPermissionRequest = (request) => this.#handlePermissionRequest(request);
  }

  static async connect(
    adapterOrId: AgentAdapter | SupportedAgentId,
    options: LocalAgentConnectOptions = {},
  ): Promise<LocalAgent> {
    const adapter =
      typeof adapterOrId === "string"
        ? builtInAdapter(adapterOrId, { env: options.env })
        : adapterOrId;

    const {
      dispatcher,
      clientCapabilities,
      clientInfo,
      onFatalError,
      fatalErrorListeners,
      getFirstFatalError,
    } = LocalAgent.#buildDispatcher(options);

    const connectionResult = await connect(adapter, {
      stderrTailLimit: options.stderrTailLimit,
      extraEnv: options.env,
      onStderr: (line) => {
        options.onStderr?.(line);
        if (matchesAny(line, AUTH_FAILURE_PATTERNS)) {
          onFatalError(
            new AgentUnauthenticatedError(
              adapter.id,
              `${adapter.displayName} reported authentication failure: ${line}`,
            ),
          );
        } else if (matchesAny(line, USAGE_LIMIT_PATTERNS)) {
          onFatalError(new AgentUsageLimitError(adapter.id, line));
        }
      },
      client: {
        sessionUpdate: async (notification) => dispatcher.onSessionUpdate(notification),
        requestPermission: async (request) => dispatcher.onPermissionRequest(request),
        ...(dispatcher.onReadTextFile ? { readTextFile: dispatcher.onReadTextFile } : {}),
        ...(dispatcher.onWriteTextFile ? { writeTextFile: dispatcher.onWriteTextFile } : {}),
      },
    });

    return LocalAgent.fromConnectResult(connectionResult, {
      options,
      dispatcher,
      clientCapabilities,
      clientInfo,
      fatalErrorListeners,
      getFirstFatalError,
    });
  }

  static buildDispatcher(options: LocalAgentConnectOptions): {
    dispatcher: ClientDispatcher;
    clientCapabilities: schema.ClientCapabilities;
    clientInfo: LocalAgentClientInfo;
    onFatalError: (error: AgentUnauthenticatedError | AgentUsageLimitError) => void;
    fatalErrorListeners: Set<(error: AgentUnauthenticatedError | AgentUsageLimitError) => void>;
    getFirstFatalError: () => AgentUnauthenticatedError | AgentUsageLimitError | undefined;
  } {
    return LocalAgent.#buildDispatcher(options);
  }

  static async fromConnectResult(
    connectionResult: ConnectResult,
    init: {
      readonly options: LocalAgentConnectOptions;
      readonly dispatcher: ClientDispatcher;
      readonly clientCapabilities: schema.ClientCapabilities;
      readonly clientInfo: LocalAgentClientInfo;
      readonly fatalErrorListeners: Set<
        (error: AgentUnauthenticatedError | AgentUsageLimitError) => void
      >;
      readonly getFirstFatalError?: () =>
        | AgentUnauthenticatedError
        | AgentUsageLimitError
        | undefined;
    },
  ): Promise<LocalAgent> {
    const adapterId = connectionResult.adapterId;
    const initializeTimeoutMs = init.options.initializeTimeoutMs ?? DEFAULT_INITIALIZE_TIMEOUT_MS;

    let initResponse: InitializeResponse;
    try {
      initResponse = await raceInitialize(connectionResult, {
        protocolVersion: ACP_PROTOCOL_VERSION,
        clientCapabilities: init.clientCapabilities,
        clientInfo: init.clientInfo,
        timeoutMs: initializeTimeoutMs,
      });
    } catch (cause) {
      await connectionResult.dispose();
      const fatal = init.getFirstFatalError?.();
      if (fatal) throw fatal;
      if (cause instanceof AgentInitTimeoutError) throw cause;
      if (cause instanceof LocalAgentError) throw cause;
      throw new AgentInitError(adapterId, cause);
    }

    const fatalDuringInit = init.getFirstFatalError?.();
    if (fatalDuringInit) {
      await connectionResult.dispose();
      throw fatalDuringInit;
    }

    if (
      typeof initResponse.protocolVersion === "number" &&
      initResponse.protocolVersion > ACP_PROTOCOL_VERSION
    ) {
      await connectionResult.dispose();
      throw new ProtocolVersionMismatchError(
        adapterId,
        ACP_PROTOCOL_VERSION,
        initResponse.protocolVersion,
      );
    }

    const localAgent = new LocalAgent(
      connectionResult,
      init.options,
      init.dispatcher,
      initResponse,
      init.clientCapabilities,
      init.clientInfo,
    );

    init.fatalErrorListeners.add((error) => localAgent.#onFatalError(error));

    void connectionResult.closed.then((exit) => {
      localAgent.#onSubprocessExit(exit.exitCode, exit.signal);
    });

    return localAgent;
  }

  static #buildDispatcher(options: LocalAgentConnectOptions): {
    dispatcher: ClientDispatcher;
    clientCapabilities: schema.ClientCapabilities;
    clientInfo: LocalAgentClientInfo;
    onFatalError: (error: AgentUnauthenticatedError | AgentUsageLimitError) => void;
    fatalErrorListeners: Set<(error: AgentUnauthenticatedError | AgentUsageLimitError) => void>;
    getFirstFatalError: () => AgentUnauthenticatedError | AgentUsageLimitError | undefined;
  } {
    const fs = options.fileSystem;
    const clientCapabilities: schema.ClientCapabilities = {
      ...(fs?.readTextFile || fs?.writeTextFile
        ? {
            fs: {
              ...(fs?.readTextFile ? { readTextFile: true } : {}),
              ...(fs?.writeTextFile ? { writeTextFile: true } : {}),
            },
          }
        : {}),
    };
    const clientInfo: LocalAgentClientInfo = options.clientInfo ?? {
      name: PACKAGE_NAME,
      title: PACKAGE_TITLE,
      version: PACKAGE_VERSION,
    };

    const dispatcher: ClientDispatcher = {
      onSessionUpdate: () => {},
      onPermissionRequest: async () => ({ outcome: { outcome: "cancelled" } }),
      onReadTextFile: fs?.readTextFile?.bind(fs),
      onWriteTextFile: fs?.writeTextFile?.bind(fs),
    };

    const fatalErrorListeners = new Set<
      (error: AgentUnauthenticatedError | AgentUsageLimitError) => void
    >();
    let firstFatalError: AgentUnauthenticatedError | AgentUsageLimitError | undefined;
    const onFatalError = (error: AgentUnauthenticatedError | AgentUsageLimitError): void => {
      if (!firstFatalError) firstFatalError = error;
      for (const listener of fatalErrorListeners) listener(error);
    };
    const getFirstFatalError = (): AgentUnauthenticatedError | AgentUsageLimitError | undefined =>
      firstFatalError;

    return {
      dispatcher,
      clientCapabilities,
      clientInfo,
      onFatalError,
      fatalErrorListeners,
      getFirstFatalError,
    };
  }

  async authenticate(methodId: string): Promise<void> {
    this.#assertOpen();
    if (!this.authMethods.some((method) => method.id === methodId)) {
      throw new CapabilityNotSupportedError(this.id, `authMethods.${methodId}`);
    }
    try {
      await this.#connection.connection.authenticate({ methodId });
    } catch (cause) {
      throw new AgentUnauthenticatedError(
        this.id,
        hasStringMessage(cause) ? cause.message : `Authentication failed for method ${methodId}`,
      );
    }
  }

  async createSession(input: CreateSessionInput = {}): Promise<SessionId> {
    this.#assertOpen();
    const cwd = input.cwd ?? this.#defaultCwd;
    const mcpServers = this.#validateMcpServers(input.mcpServers ?? this.#defaultMcpServers);
    const systemPrompt = input.systemPrompt ?? this.#defaultSystemPrompt;
    const meta = this.#buildSessionMeta(input.meta, systemPrompt);
    try {
      const response = await this.#connection.connection.newSession({
        cwd,
        mcpServers: [...mcpServers],
        ...(meta ? { _meta: meta } : {}),
      });
      const sessionId = response.sessionId as SessionId;
      const state: SessionState = {
        id: sessionId,
        cwd,
        mcpServers,
        meta,
        systemPrompt,
        pendingConfigOptions:
          response.configOptions && response.configOptions.length > 0
            ? response.configOptions
            : undefined,
        modeState: response.modes ?? undefined,
        activeStream: undefined,
        pendingPermissions: new Set(),
        inFlightToolCalls: new Map(),
        droppedPendingUpdateCount: 0,
      };
      this.#sessions.set(sessionId, state);
      return sessionId;
    } catch (cause) {
      throw this.#mapSessionError(cause, "create");
    }
  }

  async loadSession(input: LoadSessionInput): Promise<SessionId> {
    this.#assertOpen();
    if (!this.agentCapabilities.loadSession) {
      throw new CapabilityNotSupportedError(this.id, "loadSession");
    }
    const cwd = input.cwd ?? this.#defaultCwd;
    const mcpServers = this.#validateMcpServers(input.mcpServers ?? this.#defaultMcpServers);
    const systemPrompt = input.systemPrompt ?? this.#defaultSystemPrompt;
    try {
      await this.#connection.connection.loadSession({
        sessionId: input.sessionId,
        cwd,
        mcpServers: [...mcpServers],
      });
      const state: SessionState = {
        id: input.sessionId,
        cwd,
        mcpServers,
        meta: input.meta,
        systemPrompt,
        activeStream: undefined,
        pendingPermissions: new Set(),
        inFlightToolCalls: new Map(),
        droppedPendingUpdateCount: 0,
      };
      this.#sessions.set(input.sessionId, state);
      return input.sessionId;
    } catch (cause) {
      throw this.#mapSessionError(cause, "load");
    }
  }

  async listSessions(): Promise<schema.ListSessionsResponse> {
    this.#assertOpen();
    if (!this.agentCapabilities.sessionCapabilities?.list) {
      throw new CapabilityNotSupportedError(this.id, "sessionCapabilities.list");
    }
    return this.#connection.connection.listSessions({});
  }

  async resumeSession(input: LoadSessionInput): Promise<SessionId> {
    this.#assertOpen();
    if (!this.agentCapabilities.sessionCapabilities?.resume) {
      throw new CapabilityNotSupportedError(this.id, "sessionCapabilities.resume");
    }
    const cwd = input.cwd ?? this.#defaultCwd;
    const mcpServers = this.#validateMcpServers(input.mcpServers ?? this.#defaultMcpServers);
    try {
      await this.#connection.connection.unstable_resumeSession({
        sessionId: input.sessionId,
        cwd,
        mcpServers: [...mcpServers],
      });
      const state: SessionState = {
        id: input.sessionId,
        cwd,
        mcpServers,
        meta: input.meta,
        systemPrompt: input.systemPrompt ?? this.#defaultSystemPrompt,
        activeStream: undefined,
        pendingPermissions: new Set(),
        inFlightToolCalls: new Map(),
        droppedPendingUpdateCount: 0,
      };
      this.#sessions.set(input.sessionId, state);
      return input.sessionId;
    } catch (cause) {
      throw this.#mapSessionError(cause, "load");
    }
  }

  async closeSession(sessionId: SessionId): Promise<void> {
    this.#assertOpen();
    if (!this.agentCapabilities.sessionCapabilities?.close) {
      throw new CapabilityNotSupportedError(this.id, "sessionCapabilities.close");
    }
    const state = this.#sessions.get(sessionId);
    if (state) this.#cleanupSession(state, undefined);
    try {
      await this.#connection.connection.unstable_closeSession({ sessionId });
    } finally {
      this.#sessions.delete(sessionId);
      this.#pendingUpdates.delete(sessionId);
    }
  }

  async setMode(sessionId: SessionId, modeId: string): Promise<void> {
    this.#assertOpen();
    const state = this.#sessions.get(sessionId);
    if (state?.modeState) {
      const known = state.modeState.availableModes.some((mode) => mode.id === modeId);
      if (!known) {
        throw new CapabilityNotSupportedError(this.id, `mode.${modeId}`);
      }
    }
    try {
      await this.#connection.connection.setSessionMode({ sessionId, modeId });
    } catch (cause) {
      if (isMethodNotFoundJsonRpcError(cause)) {
        throw new CapabilityNotSupportedError(this.id, "setSessionMode");
      }
      throw cause;
    }
  }

  async fetchConfigOptions(cwd?: string): Promise<readonly SessionConfigOption[]> {
    this.#assertOpen();
    const sessionId = await this.createSession({ cwd });
    const state = this.#sessions.get(sessionId);
    const options = state?.pendingConfigOptions ?? [];
    if (this.agentCapabilities.sessionCapabilities?.close) {
      await swallowRejection(this.closeSession(sessionId));
    } else {
      this.#sessions.delete(sessionId);
      this.#pendingUpdates.delete(sessionId);
    }
    return options;
  }

  prompt(sessionId: SessionId, input: PromptInput): AgentStream {
    this.#assertOpen();
    const state = this.#sessions.get(sessionId);
    if (!state) {
      throw new AgentStreamError(this.id, `Unknown session ${sessionId}`);
    }
    if (state.activeStream) {
      throw new AgentStreamError(this.id, `Session ${sessionId} already has an active prompt`);
    }

    const events = new AsyncQueue<AgentEvent>();
    const activeStream: ActiveStreamState = {
      events,
      textBuffer: "",
      thinkingBuffer: "",
      lastActivityAt: this.#clock.now(),
      cancelled: false,
    };
    state.activeStream = activeStream;
    this.#scheduleInactivityCheck(state, activeStream);

    const systemPrompt = input.systemPrompt ?? state.systemPrompt;
    let promptBlocks: ContentBlock[];
    try {
      promptBlocks = this.#buildPromptBlocks(input.prompt, systemPrompt);
      this.#validatePromptCapabilities(promptBlocks);
    } catch (validationError) {
      activeStream.inactivityTimer?.clear();
      events.fail(validationError);
      state.activeStream = undefined;
      const failed = Promise.reject<TurnResult>(validationError);
      failed.catch(() => {});
      return makeAgentStream(sessionId, events, failed, async () => {});
    }

    if (input.signal?.aborted) {
      activeStream.cancelled = true;
      activeStream.inactivityTimer?.clear();
      events.push({ type: "finish", stopReason: "cancelled" });
      events.end();
      state.activeStream = undefined;
      return makeAgentStream(
        sessionId,
        events,
        Promise.resolve({
          text: "",
          thinking: "",
          stopReason: "cancelled",
          sessionId,
        }),
        async () => {},
      );
    }

    if (state.droppedPendingUpdateCount > 0) {
      const droppedCount = state.droppedPendingUpdateCount;
      state.droppedPendingUpdateCount = 0;
      activeStream.events.push({
        type: "raw",
        update: {
          sessionUpdate: "session_info_update",
          _meta: { droppedNotifications: droppedCount },
        } as unknown as SessionUpdate,
      });
    }

    const buffered = this.#pendingUpdates.get(sessionId);
    if (buffered) {
      this.#pendingUpdates.delete(sessionId);
      for (const notification of buffered) {
        this.#dispatchSessionUpdate(notification);
      }
    }
    if (state.pendingConfigOptions && state.pendingConfigOptions.length > 0) {
      activeStream.events.push({
        type: "config-options",
        options: state.pendingConfigOptions,
      });
      state.pendingConfigOptions = undefined;
    }

    let abortListener: (() => void) | undefined;

    const completion = (async (): Promise<TurnResult> => {
      try {
        if (input.modelPreference) {
          await swallowRejection(
            this.setConfigOption(
              sessionId,
              input.modelPreference.configId,
              input.modelPreference.value,
            ),
          );
        }
        const promptPromise = this.#connection.connection.prompt({
          sessionId,
          prompt: promptBlocks,
          ...(input.meta ? { _meta: input.meta } : {}),
        });
        const forcePromise = new Promise<never>((_, rejectForce) => {
          activeStream.forceFail = rejectForce;
        });
        const response = await Promise.race([promptPromise, forcePromise]);
        events.push({
          type: "finish",
          stopReason: response.stopReason,
          usage: activeStream.lastUsage,
        });
        events.end();
        return {
          text: activeStream.textBuffer,
          thinking: activeStream.thinkingBuffer,
          stopReason: response.stopReason,
          usage: activeStream.lastUsage,
          sessionId,
        };
      } catch (cause) {
        const error = activeStream.cancelled
          ? new AgentCancelledError(this.id)
          : cause instanceof LocalAgentError
            ? cause
            : isAuthRequiredJsonRpcError(cause)
              ? new AgentUnauthenticatedError(
                  this.id,
                  hasStringMessage(cause) ? cause.message : "Authentication required",
                )
              : new AgentStreamError(this.id, cause);
        events.fail(error);
        throw error;
      } finally {
        activeStream.inactivityTimer?.clear();
        state.activeStream = undefined;
        state.inFlightToolCalls.clear();
        if (input.signal && abortListener) {
          input.signal.removeEventListener("abort", abortListener);
        }
      }
    })();

    if (input.signal) {
      if (input.signal.aborted) {
        void this.#cancelActiveStream(state);
      } else {
        abortListener = () => {
          void this.#cancelActiveStream(state);
        };
        input.signal.addEventListener("abort", abortListener, { once: true });
      }
    }

    return makeAgentStream(sessionId, events, completion, () => this.#cancelActiveStream(state));
  }

  async setConfigOption(
    sessionId: SessionId,
    configId: string,
    value: string | boolean,
  ): Promise<void> {
    this.#assertOpen();
    try {
      await this.#connection.connection.setSessionConfigOption({
        sessionId,
        configId,
        ...(typeof value === "boolean" ? { type: "boolean", value } : { value }),
      });
    } catch (cause) {
      throw new AgentStreamError(this.id, cause);
    }
  }

  async cancel(sessionId: SessionId): Promise<void> {
    const state = this.#sessions.get(sessionId);
    if (!state || !state.activeStream) return;
    await this.#cancelActiveStream(state);
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    for (const state of this.#sessions.values()) {
      this.#cleanupSession(state, this.#closeReason);
    }
    this.#sessions.clear();
    this.#pendingUpdates.clear();
    await this.#connection.dispose();
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }

  #assertOpen(): void {
    if (this.#closed) {
      throw new AgentStreamError(this.id, "LocalAgent is closed");
    }
    if (this.#fatalError) {
      throw this.#fatalError;
    }
  }

  #onFatalError(error: AgentUnauthenticatedError | AgentUsageLimitError): void {
    if (this.#fatalError) return;
    this.#fatalError = error;
    this.#closeReason = error;
    for (const state of this.#sessions.values()) {
      this.#cleanupSession(state, error);
    }
  }

  #onSubprocessExit(exitCode: number | null, signal: NodeJS.Signals | null): void {
    if (this.#closed) return;
    const error =
      this.#fatalError ??
      new AgentConnectionClosedError(this.id, exitCode, signal, this.#connection.stderrTail());
    this.#closeReason = error;
    for (const state of this.#sessions.values()) {
      this.#cleanupSession(state, error);
    }
    this.#closed = true;
  }

  #cleanupSession(state: SessionState, error: Error | undefined): void {
    state.activeStream?.inactivityTimer?.clear();
    if (error) {
      state.activeStream?.forceFail?.(error);
      state.activeStream?.events.fail(error);
    } else {
      state.activeStream?.events.end();
    }
    state.activeStream = undefined;
    const pendingSnapshot = [...state.pendingPermissions];
    state.pendingPermissions.clear();
    for (const pending of pendingSnapshot) {
      pending.resolve({ outcome: { outcome: "cancelled" } });
    }
    state.inFlightToolCalls.clear();
  }

  static #buildPermissionResolver(
    policy: PermissionPolicy,
  ): (request: RequestPermissionRequest) => Promise<RequestPermissionResponse> {
    if (typeof policy === "function") return policy;
    switch (policy) {
      case "auto-allow":
        return autoAllow;
      case "auto-allow-once":
        return autoAllowOnce;
      case "auto-reject":
        return autoReject;
      case "stream":
        return autoAllow;
    }
  }

  async #handlePermissionRequest(
    request: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    if (!this.#permissionStream) return this.#permissionResolver(request);
    const state = this.#sessions.get(request.sessionId as SessionId);
    if (!state || !state.activeStream) return this.#permissionResolver(request);

    return new Promise<RequestPermissionResponse>((resolveRequest) => {
      const internal: PendingPermissionInternal = { request, resolve: resolveRequest };
      state.pendingPermissions.add(internal);
      const settle = (response: RequestPermissionResponse): void => {
        if (!state.pendingPermissions.has(internal)) return;
        state.pendingPermissions.delete(internal);
        resolveRequest(response);
      };
      const respond = (optionId: string): void =>
        settle({ outcome: { outcome: "selected", optionId } });
      const cancel = (): void => settle({ outcome: { outcome: "cancelled" } });
      const pending: PendingPermission = {
        toolCallId: request.toolCall.toolCallId,
        tool: request.toolCall.title ?? undefined,
        options: request.options,
        raw: request,
        respond,
        cancel,
      };
      state.activeStream?.events.push({ type: "permission-request", request: pending });
    });
  }

  #dispatchSessionUpdate(notification: SessionNotification): void {
    const sessionId = notification.sessionId as SessionId;
    const state = this.#sessions.get(sessionId);
    if (!state || !state.activeStream) {
      this.#bufferSessionUpdate(notification, state);
      return;
    }
    this.#emitFromUpdate(state, state.activeStream, notification.update);
  }

  #bufferSessionUpdate(notification: SessionNotification, state: SessionState | undefined): void {
    const buffered = this.#pendingUpdates.get(notification.sessionId) ?? [];
    buffered.push(notification);
    if (this.#pendingUpdateBufferLimit > 0) {
      const overflow = buffered.length - this.#pendingUpdateBufferLimit;
      if (overflow > 0) {
        buffered.splice(0, overflow);
        if (state) state.droppedPendingUpdateCount += overflow;
      }
    }
    this.#pendingUpdates.set(notification.sessionId, buffered);
  }

  #emitFromUpdate(state: SessionState, active: ActiveStreamState, update: SessionUpdate): void {
    if (isMeaningfulActivity(update)) {
      active.lastActivityAt = this.#clock.now();
    }
    switch (update.sessionUpdate) {
      case "agent_message_chunk": {
        if (update.content.type === "text") {
          active.textBuffer += update.content.text;
          active.events.push({
            type: "text-delta",
            text: update.content.text,
            messageId: update.messageId ?? undefined,
          });
        } else {
          active.events.push({ type: "raw", update });
        }
        return;
      }
      case "agent_thought_chunk": {
        if (update.content.type === "text") {
          active.thinkingBuffer += update.content.text;
          active.events.push({
            type: "thinking-delta",
            text: update.content.text,
            messageId: update.messageId ?? undefined,
          });
        } else {
          active.events.push({ type: "raw", update });
        }
        return;
      }
      case "tool_call": {
        state.inFlightToolCalls.set(update.toolCallId, { tool: update.title });
        active.events.push({
          type: "tool-call",
          toolCallId: update.toolCallId,
          tool: update.title,
          kind: update.kind,
          status: update.status,
          input: update.rawInput,
          locations: update.locations,
        });
        return;
      }
      case "tool_call_update": {
        if (update.status === "completed" || update.status === "failed") {
          state.inFlightToolCalls.delete(update.toolCallId);
        }
        active.events.push({
          type: "tool-call-update",
          toolCallId: update.toolCallId,
          title: update.title ?? undefined,
          status: update.status ?? undefined,
          input: update.rawInput,
          output: update.rawOutput,
          locations: update.locations ?? undefined,
        });
        return;
      }
      case "plan": {
        active.events.push({ type: "plan", entries: update.entries });
        return;
      }
      case "config_option_update": {
        active.events.push({ type: "config-options", options: update.configOptions });
        return;
      }
      case "available_commands_update": {
        active.events.push({ type: "available-commands", commands: update.availableCommands });
        return;
      }
      case "current_mode_update": {
        active.events.push({ type: "mode-changed", modeId: update.currentModeId });
        return;
      }
      case "session_info_update": {
        active.events.push({
          type: "session-info",
          title: update.title ?? undefined,
          updatedAt: update.updatedAt ?? undefined,
        });
        return;
      }
      case "usage_update": {
        const usage: UsageReport = {
          size: update.size,
          used: update.used,
          cost: update.cost ?? undefined,
        };
        active.lastUsage = usage;
        active.events.push({ type: "usage", usage });
        return;
      }
      default: {
        active.events.push({ type: "raw", update });
      }
    }
  }

  #scheduleInactivityCheck(state: SessionState, active: ActiveStreamState): void {
    if (this.#inactivityTimeoutMs <= 0) return;
    const tick = (): void => {
      if (active !== state.activeStream) return;
      const elapsed = this.#clock.now() - active.lastActivityAt;
      if (elapsed >= this.#inactivityTimeoutMs) {
        this.#cleanupSession(state, new AgentInactivityError(this.id, state.id, elapsed));
        return;
      }
      active.inactivityTimer = this.#clock.setTimeout(tick, this.#inactivityTimeoutMs - elapsed);
    };
    active.inactivityTimer = this.#clock.setTimeout(tick, this.#inactivityTimeoutMs);
  }

  async #cancelActiveStream(state: SessionState): Promise<void> {
    if (!state.activeStream || state.activeStream.cancelled) return;
    state.activeStream.cancelled = true;
    const pendingSnapshot = [...state.pendingPermissions];
    state.pendingPermissions.clear();
    for (const pending of pendingSnapshot) {
      pending.resolve({ outcome: { outcome: "cancelled" } });
    }
    for (const [toolCallId, info] of state.inFlightToolCalls) {
      state.activeStream.events.push({
        type: "tool-call-cancelled",
        toolCallId,
        tool: info.tool,
      });
    }
    state.inFlightToolCalls.clear();
    await swallowRejection(this.#connection.connection.cancel({ sessionId: state.id }));
  }

  #mapSessionError(cause: unknown, kind: "create" | "load"): Error {
    const message = hasStringMessage(cause) ? cause.message : String(cause);
    const details = extractErrorDetails(cause);
    const search = `${message} ${details}`.toLowerCase();

    if (isAuthRequiredJsonRpcError(cause)) {
      return new AgentUnauthenticatedError(this.id, message);
    }
    if (PERMISSION_MODE_PATTERN.test(search)) {
      return new AgentSessionCreateError(
        this.id,
        new Error(
          `Your Claude settings use an unsupported permissions.defaultMode value. Change "defaultMode" to "default" in ~/.claude/settings.json and try again.`,
        ),
      );
    }
    if (matchesAny(search, AUTH_FAILURE_PATTERNS) || search.includes("authentication")) {
      return new AgentUnauthenticatedError(this.id, message);
    }
    if (matchesAny(search, USAGE_LIMIT_PATTERNS)) {
      return new AgentUsageLimitError(this.id, message);
    }
    const causeWithDetails = details ? new Error(`${message} \u2014 ${details}`) : cause;
    return kind === "create"
      ? new AgentSessionCreateError(this.id, causeWithDetails)
      : new AgentSessionLoadError(this.id, causeWithDetails);
  }

  #buildPromptBlocks(
    prompt: PromptInput["prompt"],
    systemPrompt: string | undefined,
  ): ContentBlock[] {
    const blocks = toContentBlocks(prompt);
    if (!systemPrompt || this.id === "claude") return blocks;
    if (blocks.length > 0 && blocks[0].type === "text") {
      const first = blocks[0];
      return [{ type: "text", text: `${systemPrompt}\n\n${first.text}` }, ...blocks.slice(1)];
    }
    return [{ type: "text", text: systemPrompt }, ...blocks];
  }

  #validatePromptCapabilities(blocks: ReadonlyArray<ContentBlock>): void {
    const promptCaps = this.agentCapabilities.promptCapabilities ?? {};
    for (const block of blocks) {
      if (block.type === "image" && !promptCaps.image) {
        throw new InvalidPromptContentError(this.id, "image", "promptCapabilities.image");
      }
      if (block.type === "audio" && !promptCaps.audio) {
        throw new InvalidPromptContentError(this.id, "audio", "promptCapabilities.audio");
      }
      if (block.type === "resource" && !promptCaps.embeddedContext) {
        throw new InvalidPromptContentError(
          this.id,
          "resource",
          "promptCapabilities.embeddedContext",
        );
      }
    }
  }

  #validateMcpServers(servers: readonly McpServer[]): readonly McpServer[] {
    const mcpCaps = this.agentCapabilities.mcpCapabilities ?? {};
    for (const server of servers) {
      const type = (server as { type?: string }).type;
      if (type === "http" && !mcpCaps.http) {
        throw new CapabilityNotSupportedError(this.id, "mcpCapabilities.http");
      }
      if (type === "sse" && !mcpCaps.sse) {
        throw new CapabilityNotSupportedError(this.id, "mcpCapabilities.sse");
      }
    }
    return servers;
  }

  #buildSessionMeta(
    meta: Record<string, unknown> | undefined,
    systemPrompt: string | undefined,
  ): Record<string, unknown> | undefined {
    if (!systemPrompt && !meta) return undefined;
    if (!systemPrompt) return meta;
    if (this.id === "claude") {
      return { ...(meta ?? {}), systemPrompt };
    }
    return meta;
  }
}

const makeAgentStream = (
  sessionId: SessionId,
  events: AsyncQueue<AgentEvent>,
  completion: Promise<TurnResult>,
  cancel: () => Promise<void>,
): AgentStream => ({
  sessionId,
  completion,
  cancel,
  [Symbol.asyncIterator]: () => events[Symbol.asyncIterator](),
  then: (onFulfilled, onRejected) => completion.then(onFulfilled, onRejected),
});

const raceTimeout = <T>(
  promise: Promise<T>,
  timeoutMs: number,
  buildTimeoutError: () => Error,
): Promise<T> => {
  if (timeoutMs <= 0) return promise;
  return new Promise<T>((resolveRace, rejectRace) => {
    const handle = setTimeout(() => rejectRace(buildTimeoutError()), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(handle);
        resolveRace(value);
      },
      (error) => {
        clearTimeout(handle);
        rejectRace(error);
      },
    );
  });
};

interface InitializeRaceOptions {
  readonly protocolVersion: number;
  readonly clientCapabilities: schema.ClientCapabilities;
  readonly clientInfo: LocalAgentClientInfo;
  readonly timeoutMs: number;
}

const raceInitialize = (
  connectionResult: ConnectResult,
  options: InitializeRaceOptions,
): Promise<InitializeResponse> => {
  const initPromise = connectionResult.connection.initialize({
    protocolVersion: options.protocolVersion,
    clientCapabilities: options.clientCapabilities,
    clientInfo: options.clientInfo,
  });
  const timed = raceTimeout(
    initPromise,
    options.timeoutMs,
    () => new AgentInitTimeoutError(connectionResult.adapterId, options.timeoutMs),
  );
  return new Promise<InitializeResponse>((resolveRace, rejectRace) => {
    let settled = false;
    const settle = (action: () => void): void => {
      if (settled) return;
      settled = true;
      action();
    };
    timed.then(
      (response) => settle(() => resolveRace(response)),
      (error) => settle(() => rejectRace(error)),
    );
    connectionResult.closed.then((exit) => {
      settle(() =>
        rejectRace(
          new AgentConnectionClosedError(
            connectionResult.adapterId,
            exit.exitCode,
            exit.signal,
            connectionResult.stderrTail(),
          ),
        ),
      );
    });
  });
};
