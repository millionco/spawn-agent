export const isSpawnNotFound = (cause: unknown): boolean =>
  cause instanceof Error && /ENOENT|not found/i.test(cause.message);
