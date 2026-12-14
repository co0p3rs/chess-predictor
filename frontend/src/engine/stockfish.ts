import { createWorkerTransport, UciEngine } from "./engine";

/** Single-threaded "lite" build: about 2 MB and needs no cross-origin isolation, so any static host works. */
export const ENGINE_FILE = "engine/stockfish-19-lite-single.js";
export const ENGINE_SOURCE_URL = "https://github.com/nmrugg/stockfish.js";

let instance: UciEngine | null | undefined;

/** A new engine in its own worker, or null when the browser can't run it. */
export function createEngine(): UciEngine | null {
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") return null;
  const url = new URL(`${import.meta.env.BASE_URL}${ENGINE_FILE}`, window.location.href).href;
  return new UciEngine(() => createWorkerTransport(url));
}

/** The engine shared by live analysis. */
export function getEngine(): UciEngine | null {
  if (instance === undefined) instance = createEngine();
  return instance;
}
