export const appendCapped = (current: string, chunk: string, limit: number): string => {
  if (limit <= 0) return current + chunk;
  const combined = current + chunk;
  if (combined.length <= limit) return combined;
  return combined.slice(combined.length - limit);
};
