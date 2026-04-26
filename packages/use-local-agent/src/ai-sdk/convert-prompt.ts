import type {
  LanguageModelV3FilePart,
  LanguageModelV3Prompt,
  SharedV3Warning,
} from "@ai-sdk/provider";
import type { ContentBlock } from "../types";

export interface PromptConversionResult {
  readonly systemPrompt: string | undefined;
  readonly blocks: ContentBlock[];
  readonly warnings: SharedV3Warning[];
}

export const convertPromptToContentBlocks = (
  prompt: LanguageModelV3Prompt,
): PromptConversionResult => {
  const systemParts: string[] = [];
  const blocks: ContentBlock[] = [];
  const warnings: SharedV3Warning[] = [];

  for (const message of prompt) {
    switch (message.role) {
      case "system": {
        systemParts.push(message.content);
        break;
      }
      case "user": {
        for (const part of message.content) {
          if (part.type === "text") {
            blocks.push({ type: "text", text: part.text });
          } else if (part.type === "file") {
            const fileBlock = mapFilePart(part);
            if (fileBlock) {
              blocks.push(fileBlock);
            } else {
              warnings.push({
                type: "unsupported",
                feature: "file-part",
                details: `Unsupported file mediaType "${part.mediaType}" for ACP`,
              });
            }
          }
        }
        break;
      }
      case "assistant": {
        const text = message.content
          .filter((part) => part.type === "text")
          .map((part) => (part as { text: string }).text)
          .join("");
        if (text.length > 0) {
          blocks.push({ type: "text", text: `Assistant: ${text}` });
        }
        const toolCallNames = message.content
          .filter((part) => part.type === "tool-call")
          .map((part) => (part as { toolName: string }).toolName);
        if (toolCallNames.length > 0) {
          warnings.push({
            type: "unsupported",
            feature: "assistant-tool-call-replay",
            details: `Cannot replay prior assistant tool calls (${toolCallNames.join(", ")}) into an ACP session; use loadSession or resumeSession to continue an existing conversation`,
          });
        }
        break;
      }
      case "tool": {
        warnings.push({
          type: "unsupported",
          feature: "tool-result-message",
          details:
            "ACP runs tools internally via MCP servers; tool result messages cannot be replayed inline",
        });
        break;
      }
    }
  }

  return {
    systemPrompt: systemParts.length > 0 ? systemParts.join("\n\n") : undefined,
    blocks,
    warnings,
  };
};

const mapFilePart = (part: LanguageModelV3FilePart): ContentBlock | undefined => {
  const { data, mediaType, filename } = part;
  if (mediaType.startsWith("image/")) {
    return {
      type: "image",
      data: dataAsBase64(data),
      mimeType: mediaType,
      ...(data instanceof URL ? { uri: data.toString() } : {}),
    };
  }
  if (mediaType.startsWith("audio/")) {
    return {
      type: "audio",
      data: dataAsBase64(data),
      mimeType: mediaType,
    };
  }
  if (data instanceof URL) {
    return {
      type: "resource_link",
      uri: data.toString(),
      mimeType: mediaType,
      name: filename ?? data.toString(),
    };
  }
  return undefined;
};

const dataAsBase64 = (data: LanguageModelV3FilePart["data"]): string => {
  if (typeof data === "string") return data;
  if (data instanceof URL) return data.toString();
  if (data instanceof Uint8Array) return Buffer.from(data).toString("base64");
  throw new Error("Unsupported file data format for ACP content block");
};
