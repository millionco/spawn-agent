export interface Clock {
  now(): number;
  setTimeout(callback: () => void, ms: number): { clear(): void };
}

export const realClock: Clock = {
  now: () => Date.now(),
  setTimeout: (callback, ms) => {
    const handle = setTimeout(callback, ms);
    return {
      clear: () => clearTimeout(handle),
    };
  },
};
