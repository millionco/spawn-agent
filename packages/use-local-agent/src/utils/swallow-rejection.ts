export const swallowRejection = <T>(promise: Promise<T>): Promise<T | undefined> =>
  promise.catch(() => undefined);
