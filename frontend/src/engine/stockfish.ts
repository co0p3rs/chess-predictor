import { createWorkerTransport, UciEngine } from "./engine";

/** Single-threaded "lite" build: about 2 MB and needs no cross-origin isolation, so any static host works. */
export const ENGINE_FILE = "engine/stockfish-19-lite-single.js";
export const ENGINE_SOURCE_URL = "https://github.com/nmrugg/stockfish.js";

let instance: UciEngine | null | undefined;

export function getEngine(): UciEngine | null {
  if (instance !== undefined) return instance;
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") {
    instance = null;
    return instance;
  }
  const url = new URL(`${import.meta.env.BASE_URL}${ENGINE_FILE}`, window.location.href).href;
  instance = new UciEngine(() => createWorkerTransport(url));
  return instance;
}
