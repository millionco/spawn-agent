import { spawn, type SpawnOptions } from "node:child_process";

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
}

export class CommandError extends Error {
  readonly result?: RunCommandResult;
  constructor(message: string, result?: RunCommandResult) {
    super(message);
    this.name = "CommandError";
    this.result = result;
  }
}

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

    let stdoutBuffer = "";
    let stderrBuffer = "";
    let timer: NodeJS.Timeout | undefined;

    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBuffer += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      if (timer) clearTimeout(timer);
      reject(new CommandError(`Spawn error for ${bin}: ${error.message}`));
    });
    child.on("close", (exitCode, signal) => {
      if (timer) clearTimeout(timer);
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
        child.kill("SIGTERM");
        const escalateAfterMs = Math.min(2000, Math.max(50, Math.floor(options.timeoutMs! / 2)));
        const killTimer = setTimeout(() => {
          if (!child.killed) child.kill("SIGKILL");
        }, escalateAfterMs);
        killTimer.unref?.();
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
