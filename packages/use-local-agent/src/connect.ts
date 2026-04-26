import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { Readable } from "node:stream";
import type { AnyMessage, Client } from "@agentclientprotocol/sdk";
import { ClientSideConnection, ndJsonStream } from "@agentclientprotocol/sdk";
import type { AgentAdapter } from "./adapter";
import {
  DEFAULT_DISPOSE_GRACE_MS,
  DEFAULT_STDERR_TAIL_LIMIT_BYTES,
  STDERR_LINE_BUFFER_LIMIT_BYTES,
} from "./constants";
import { AgentSpawnError, AgentStdinClosedError } from "./errors";
import { appendCapped } from "./utils/cap-buffer";
import { filterStdoutNoise } from "./utils/filter-stdout-noise";
import { isProcessAlive } from "./utils/process-alive";

export type TraceDirection = "out" | "in" | "stderr";

export interface ConnectOptions {
  readonly client: Client;
  readonly onStderr?: (line: string) => void;
  readonly onExit?: (exitCode: number | null, signal: NodeJS.Signals | null) => void;
  readonly extraEnv?: NodeJS.ProcessEnv;
  readonly stderrTailLimit?: number;
  readonly disposeGraceMs?: number;
  readonly onTrace?: (direction: TraceDirection, payload: unknown) => void;
  readonly envFilter?: (env: NodeJS.ProcessEnv) => NodeJS.ProcessEnv;
}

export interface ConnectResult {
  readonly connection: ClientSideConnection;
  readonly child: ChildProcessWithoutNullStreams;
  readonly adapterId: string;
  readonly adapterDisplayName: string;
  readonly closed: Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>;
  stderrTail(): string;
  dispose(): Promise<void>;
}

const noop = (): void => {};

const STDOUT_NOISE_PREFIX = "[stdout-noise] ";

export const connect = async (
  adapter: AgentAdapter,
  options: ConnectOptions,
): Promise<ConnectResult> => {
  const resolved = await adapter.resolve();
  const mergedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    ...resolved.env,
    ...options.extraEnv,
  };
  const env = options.envFilter ? options.envFilter(mergedEnv) : mergedEnv;

  let child: ChildProcessWithoutNullStreams;
  try {
    child = spawn(resolved.bin, [...resolved.args], {
      env,
      stdio: ["pipe", "pipe", "pipe"],
    });
  } catch (cause) {
    throw new AgentSpawnError(adapter.id, cause);
  }

  await waitForSpawnOrError(child, adapter.id);

  child.stdin.on("error", noop);
  child.stdout.on("error", noop);
  child.stderr.on("error", noop);
  child.on("error", (error) => {
    options.onStderr?.(`[spawn-error] ${error.message}`);
  });

  const stderrLimit = options.stderrTailLimit ?? DEFAULT_STDERR_TAIL_LIMIT_BYTES;
  let stderrTail = "";
  const appendStderrTail = (chunk: string): void => {
    stderrTail = appendCapped(stderrTail, chunk, stderrLimit);
  };

  let stderrLineBuffer = "";
  child.stderr.on("data", (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    appendStderrTail(text);
    options.onTrace?.("stderr", text);
    if (!options.onStderr) return;
    stderrLineBuffer = appendCapped(stderrLineBuffer, text, STDERR_LINE_BUFFER_LIMIT_BYTES);
    let newlineIndex = stderrLineBuffer.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = stderrLineBuffer.slice(0, newlineIndex);
      stderrLineBuffer = stderrLineBuffer.slice(newlineIndex + 1);
      if (line.length > 0) options.onStderr(line);
      newlineIndex = stderrLineBuffer.indexOf("\n");
    }
  });
  child.stderr.on("end", () => {
    if (stderrLineBuffer.length > 0) options.onStderr?.(stderrLineBuffer);
    stderrLineBuffer = "";
  });

  const closed = new Promise<{ exitCode: number | null; signal: NodeJS.Signals | null }>(
    (resolveClosed) => {
      child.once("close", (exitCode, signal) => {
        options.onExit?.(exitCode, signal);
        resolveClosed({ exitCode, signal });
      });
    },
  );

  const rawStdoutWebStream = Readable.toWeb(child.stdout) as unknown as ReadableStream<Uint8Array>;

  const childStdoutWebStream = filterStdoutNoise(rawStdoutWebStream, (line) => {
    appendStderrTail(`${STDOUT_NOISE_PREFIX}${line}\n`);
    options.onStderr?.(`${STDOUT_NOISE_PREFIX}${line}`);
  });

  const childStdinWritable = new WritableStream<Uint8Array>({
    write: (chunk) =>
      new Promise<void>((resolveWrite, rejectWrite) => {
        if (!isProcessAlive(child)) {
          rejectWrite(new AgentStdinClosedError(adapter.id));
          return;
        }
        child.stdin.write(chunk, (error) => {
          if (!error) {
            resolveWrite();
            return;
          }
          if (!isProcessAlive(child)) {
            rejectWrite(new AgentStdinClosedError(adapter.id, error));
            return;
          }
          rejectWrite(error);
        });
      }),
    close: () =>
      new Promise<void>((resolveClose) => {
        if (!isProcessAlive(child)) {
          resolveClose();
          return;
        }
        child.stdin.end(() => resolveClose());
      }),
    abort: () =>
      new Promise<void>((resolveAbort) => {
        if (!child.stdin.destroyed) child.stdin.destroy();
        resolveAbort();
      }),
  });

  const baseStream = ndJsonStream(childStdinWritable, childStdoutWebStream);
  const stream = options.onTrace ? wrapStreamWithTrace(baseStream, options.onTrace) : baseStream;
  const connection = new ClientSideConnection(() => options.client, stream);

  const disposeGraceMs = options.disposeGraceMs ?? DEFAULT_DISPOSE_GRACE_MS;
  const dispose = async (): Promise<void> => {
    if (!isProcessAlive(child)) {
      await closed;
      return;
    }
    child.kill("SIGTERM");
    const killTimer = setTimeout(() => {
      if (isProcessAlive(child)) child.kill("SIGKILL");
    }, disposeGraceMs);
    try {
      await closed;
    } finally {
      clearTimeout(killTimer);
    }
  };

  return {
    connection,
    child,
    adapterId: adapter.id,
    adapterDisplayName: adapter.displayName,
    closed,
    stderrTail: () => stderrTail,
    dispose,
  };
};

const waitForSpawnOrError = (
  child: ChildProcessWithoutNullStreams,
  adapterId: string,
): Promise<void> =>
  new Promise<void>((resolveSpawn, rejectSpawn) => {
    const onSpawn = (): void => {
      child.removeListener("error", onError);
      resolveSpawn();
    };
    const onError = (error: Error): void => {
      child.removeListener("spawn", onSpawn);
      rejectSpawn(new AgentSpawnError(adapterId, error));
    };
    child.once("spawn", onSpawn);
    child.once("error", onError);
  });

const wrapStreamWithTrace = (
  base: { writable: WritableStream<AnyMessage>; readable: ReadableStream<AnyMessage> },
  onTrace: (direction: TraceDirection, payload: unknown) => void,
): { writable: WritableStream<AnyMessage>; readable: ReadableStream<AnyMessage> } => {
  const tracedReadable = base.readable.pipeThrough(
    new TransformStream<AnyMessage, AnyMessage>({
      transform(message, controller) {
        try {
          onTrace("in", message);
        } catch {}
        controller.enqueue(message);
      },
    }),
  );
  const tracedWritable = new WritableStream<AnyMessage>({
    async write(message) {
      try {
        onTrace("out", message);
      } catch {}
      const writer = base.writable.getWriter();
      try {
        await writer.write(message);
      } finally {
        writer.releaseLock();
      }
    },
    async close() {
      const writer = base.writable.getWriter();
      try {
        await writer.close();
      } finally {
        writer.releaseLock();
      }
    },
    async abort(reason) {
      const writer = base.writable.getWriter();
      try {
        await writer.abort(reason);
      } finally {
        writer.releaseLock();
      }
    },
  });
  return { writable: tracedWritable, readable: tracedReadable };
};
