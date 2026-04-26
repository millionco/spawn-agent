import type { Server as HttpServer } from "node:http";
import type { ViteDevServer } from "vite";
import { defineConfig } from "vite";

const wsBridgePlugin = () => ({
  name: "use-local-agent-ws-bridge",
  async configureServer(server: ViteDevServer) {
    if (!server.httpServer) return;
    const { attachWebSocketBridge } = await import("./src/server");
    attachWebSocketBridge(server.httpServer as unknown as HttpServer);
  },
  async configurePreviewServer(server: { httpServer: HttpServer }) {
    const { attachWebSocketBridge } = await import("./src/server");
    attachWebSocketBridge(server.httpServer);
  },
});

export default defineConfig({
  server: {
    port: 5173,
    strictPort: true,
  },
  preview: {
    port: 5174,
    strictPort: true,
  },
  plugins: [wsBridgePlugin()],
});
