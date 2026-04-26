import { CommandError } from "./run-command";

export const isCommandTimeout = (cause: unknown): boolean =>
  cause instanceof CommandError && /timed out/i.test(cause.message);
