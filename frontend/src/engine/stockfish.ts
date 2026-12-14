import { createWorkerTransport, UciEngine } from "./engine";

/**
 * Lite builds of Stockfish (about 2 MB each). The multi-threaded one needs SharedArrayBuffer, which browsers
 * only expose on cross-origin isolated pages (COOP/COEP headers); everywhere else the single-threaded one runs.
 */
export const ENGINE_FILES = {
  threaded: "engine/stockfish-19-lite.js",
  single: "engine/stockfish-19-lite-single.js",
} as const;
export const ENGINE_SOURCE_URL = "https://github.com/nmrugg/stockfish.js";

/** Threads for each engine instance. Live analysis and game review may run at once, so each gets half the cores. */
const MAX_THREADS = 4;

export function threadsAvailable(): number {
  if (typeof SharedArrayBuffer === "undefined" || globalThis.crossOriginIsolated !== true) return 1;
  const cores = navigator.hardwareConcurrency || 2;
  return Math.max(1, Math.min(MAX_THREADS, Math.floor(cores / 2)));
}

let instance: UciEngine | null | undefined;

/** A new engine in its own worker, or null when the browser can't run it. */
export function createEngine(): UciEngine | null {
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") return null;
  const threads = threadsAvailable();
  const file = threads > 1 ? ENGINE_FILES.threaded : ENGINE_FILES.single;
  const url = new URL(`${import.meta.env.BASE_URL}${file}`, window.location.href).href;
  // More threads fill the transposition table proportionally faster.
  return new UciEngine(() => createWorkerTransport(url), { threads, hashMb: threads > 1 ? 64 : 32 });
}

/** The engine shared by live analysis. */
export function getEngine(): UciEngine | null {
  if (instance === undefined) instance = createEngine();
  return instance;
}
