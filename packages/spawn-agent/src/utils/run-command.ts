import { spawn, type SpawnOptions } from "node:child_process";
import { DEFAULT_DISPOSE_GRACE_MS, RUN_COMMAND_BUFFER_LIMIT_BYTES } from "../constants";
import { appendCapped } from "./cap-buffer";
import { isProcessAlive } from "./process-alive";

export interface RunCommandResult {
  readonly stdout: string;
  readonly stderr: string;
  readonly exitCode: number | null;
  readonly signal: NodeJS.Signals | null;
}

export interface RunCommandOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly stdin?: string;
  readonly bufferLimitBytes?: number;
}

export class CommandError extends Error {
  readonly result?: RunCommandResult;
  constructor(message: string, result?: RunCommandResult) {
    super(message);
    this.name = "CommandError";
    this.result = result;
  }
}

const noop = (): void => {};

export const runCommand = (
  bin: string,
  args: readonly string[],
  options: RunCommandOptions = {},
): Promise<RunCommandResult> =>
  new Promise((resolve, reject) => {
    const spawnOptions: SpawnOptions = {
      env: options.env,
      cwd: options.cwd,
      stdio: ["pipe", "pipe", "pipe"],
    };
    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(bin, [...args], spawnOptions);
    } catch (cause) {
      reject(new CommandError(`Failed to spawn ${bin}: ${String(cause)}`));
      return;
    }

    const bufferLimit = options.bufferLimitBytes ?? RUN_COMMAND_BUFFER_LIMIT_BYTES;
    let stdoutBuffer = "";
    let stderrBuffer = "";
    let timer: NodeJS.Timeout | undefined;
    let killTimer: NodeJS.Timeout | undefined;

    child.stdin?.on("error", noop);
    child.stdout?.on("error", noop);
    child.stderr?.on("error", noop);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuffer = appendCapped(stdoutBuffer, chunk.toString("utf8"), bufferLimit);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBuffer = appendCapped(stderrBuffer, chunk.toString("utf8"), bufferLimit);
    });
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      reject(new CommandError(`Spawn error for ${bin}: ${error.message}`));
    });
    child.on("close", (exitCode, signal) => {
      if (timer) clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        stdout: stdoutBuffer,
        stderr: stderrBuffer,
        exitCode,
        signal,
      });
    });

    if (options.stdin !== undefined && child.stdin) {
      child.stdin.end(options.stdin);
    }

    if (options.timeoutMs && options.timeoutMs > 0) {
      timer = setTimeout(() => {
        if (isProcessAlive(child)) {
          child.kill("SIGTERM");
          killTimer = setTimeout(() => {
            if (isProcessAlive(child)) child.kill("SIGKILL");
          }, DEFAULT_DISPOSE_GRACE_MS);
          killTimer.unref?.();
        }
        reject(
          new CommandError(`Command ${bin} timed out after ${options.timeoutMs}ms`, {
            stdout: stdoutBuffer,
            stderr: stderrBuffer,
            exitCode: null,
            signal: null,
          }),
        );
      }, options.timeoutMs);
    }
  });
