import { fileURLToPath, URL } from "node:url"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "vite"
import { localWorkspacePlugin } from "./local-workspace-server"
import { neonPlugin } from "./neon-server"

export default defineConfig({
  plugins: [react(), tailwindcss(), localWorkspacePlugin(), neonPlugin()],
  server: { host: "127.0.0.1" },
  preview: { host: "127.0.0.1" },
  cacheDir: process.env.OB_DEMO_ONLY === "1" ? "node_modules/.vite-demo-tests" : undefined,
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          charts: ["recharts"],
        },
      },
    },
  },
})
