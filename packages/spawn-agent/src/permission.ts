import type { RequestPermissionRequest, RequestPermissionResponse } from "@agentclientprotocol/sdk";

export type PermissionPolicy =
  | "auto-allow"
  | "auto-allow-once"
  | "auto-reject"
  | "stream"
  | ((request: RequestPermissionRequest) => Promise<RequestPermissionResponse>);

const findFirstOptionByKind = (
  options: RequestPermissionRequest["options"],
  kinds: ReadonlyArray<string>,
): string | undefined => {
  for (const kind of kinds) {
    const found = options.find((option) => option.kind === kind);
    if (found) return found.optionId;
  }
  return undefined;
};

export const autoAllow = async (
  request: RequestPermissionRequest,
): Promise<RequestPermissionResponse> => {
  const optionId =
    findFirstOptionByKind(request.options, ["allow_always", "allow_once"]) ??
    request.options[0]?.optionId;
  if (!optionId) {
    return { outcome: { outcome: "cancelled" } };
  }
  return { outcome: { outcome: "selected", optionId } };
};

export const autoAllowOnce = async (
  request: RequestPermissionRequest,
): Promise<RequestPermissionResponse> => {
  const optionId =
    findFirstOptionByKind(request.options, ["allow_once", "allow_always"]) ??
    request.options[0]?.optionId;
  if (!optionId) {
    return { outcome: { outcome: "cancelled" } };
  }
  return { outcome: { outcome: "selected", optionId } };
};

export const autoReject = async (
  request: RequestPermissionRequest,
): Promise<RequestPermissionResponse> => {
  const optionId =
    findFirstOptionByKind(request.options, ["reject_once", "reject_always"]) ??
    request.options[0]?.optionId;
  if (!optionId) {
    return { outcome: { outcome: "cancelled" } };
  }
  return { outcome: { outcome: "selected", optionId } };
};
