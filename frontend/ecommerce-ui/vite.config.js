import { defineConfig } from "vite";

export default defineConfig({
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    watch: {
      // Docker Desktop on macOS can need polling for reliable bind-mount events.
      usePolling: true,
      interval: 300,
    },
    proxy: {
      "/api": {
        target: "http://api-gateway:3000",
        changeOrigin: true,
      },
      "/socket.io": {
        target: "http://realtime-service:3000",
        changeOrigin: true,
        ws: true,
      },
    },
  },
});
