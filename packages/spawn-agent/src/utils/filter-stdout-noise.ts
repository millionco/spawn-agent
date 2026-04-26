export const filterStdoutNoise = (
  source: ReadableStream<Uint8Array>,
  onNoise: (line: string) => void,
): ReadableStream<Uint8Array> => {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let pending = "";

  return new ReadableStream<Uint8Array>({
    start: async (controller) => {
      const reader = source.getReader();
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            if (pending.length > 0) {
              const trimmed = pending.trim();
              if (trimmed.startsWith("{")) {
                controller.enqueue(encoder.encode(pending));
              } else if (trimmed.length > 0) {
                onNoise(trimmed);
              }
            }
            controller.close();
            return;
          }
          pending += decoder.decode(value, { stream: true });
          let newlineIndex = pending.indexOf("\n");
          while (newlineIndex !== -1) {
            const line = pending.slice(0, newlineIndex);
            pending = pending.slice(newlineIndex + 1);
            const trimmed = line.trim();
            if (trimmed.length === 0 || trimmed.startsWith("{")) {
              controller.enqueue(encoder.encode(`${line}\n`));
            } else {
              onNoise(trimmed);
            }
            newlineIndex = pending.indexOf("\n");
          }
        }
      } catch (error) {
        controller.error(error);
      }
    },
  });
};
