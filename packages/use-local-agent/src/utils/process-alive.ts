import type { ChildProcess } from "node:child_process";

export const isProcessAlive = (child: ChildProcess): boolean =>
  child.exitCode === null && child.signalCode === null;
