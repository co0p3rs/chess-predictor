import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";

const require = createRequire(import.meta.url);
const stockfishDir = dirname(require.resolve("stockfish/package.json"));
const ENGINE_FILES: Record<string, { source: string; type: string }> = {
  "engine/stockfish-19-lite-single.js": { source: join(stockfishDir, "bin/stockfish-19-lite-single.js"), type: "text/javascript" },
  "engine/stockfish-19-lite-single.wasm": { source: join(stockfishDir, "bin/stockfish-19-lite-single.wasm"), type: "application/wasm" },
  "engine/COPYING.txt": { source: join(stockfishDir, "Copying.txt"), type: "text/plain" },
};

/** Serves the Stockfish worker in development and emits it (with its GPL license) into the build. */
function stockfishEngine(): Plugin {
  return {
    name: "stockfish-engine",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const path = (req.url ?? "").split("?")[0]?.replace(/^\//, "") ?? "";
        const file = ENGINE_FILES[path];
        if (!file) return next();
        res.setHeader("Content-Type", file.type);
        res.end(readFileSync(file.source));
      });
    },
    generateBundle() {
      for (const [fileName, file] of Object.entries(ENGINE_FILES)) {
        this.emitFile({ type: "asset", fileName, source: readFileSync(file.source) });
      }
    },
  };
}

export default defineConfig({
  // Relative asset paths let the same build run from a domain root or a sub-path (e.g. GitHub Pages).
  base: "./",
  plugins: [react(), stockfishEngine()],
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
  },
  preview: {
    host: "localhost",
    port: 4173,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
  },
});
