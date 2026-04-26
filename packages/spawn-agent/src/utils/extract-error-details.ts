export const extractErrorDetails = (error: unknown): string => {
  if (typeof error !== "object" || error === null) return "";
  const data = (error as { data?: unknown }).data;
  if (typeof data !== "object" || data === null) return "";
  const details = (data as { details?: unknown }).details;
  return typeof details === "string" ? details : "";
};
