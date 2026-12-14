import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";

const require = createRequire(import.meta.url);
const stockfishDir = dirname(require.resolve("stockfish/package.json"));
const ENGINE_FILES: Record<string, { source: string; type: string }> = {
  "engine/COPYING.txt": { source: join(stockfishDir, "Copying.txt"), type: "text/plain" },
};
for (const flavour of ["stockfish-19-lite", "stockfish-19-lite-single"]) {
  ENGINE_FILES[`engine/${flavour}.js`] = { source: join(stockfishDir, `bin/${flavour}.js`), type: "text/javascript" };
  ENGINE_FILES[`engine/${flavour}.wasm`] = { source: join(stockfishDir, `bin/${flavour}.wasm`), type: "application/wasm" };
}

/** Cross-origin isolation enables SharedArrayBuffer and so the multi-threaded engine; production sets these in public/_headers. */
const ISOLATION_HEADERS = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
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
        // A worker script must carry COEP itself, or the isolated page refuses to start it.
        for (const [name, value] of Object.entries(ISOLATION_HEADERS)) res.setHeader(name, value);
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
    headers: ISOLATION_HEADERS,
  },
  preview: {
    host: "localhost",
    port: 4173,
    headers: ISOLATION_HEADERS,
  },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
  },
});
