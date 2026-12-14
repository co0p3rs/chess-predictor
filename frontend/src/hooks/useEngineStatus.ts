import { useEffect, useSyncExternalStore } from "react";
import type { EngineSnapshot } from "../engine/engine";
import { getEngine } from "../engine/stockfish";

const UNSUPPORTED: EngineSnapshot = {
  state: "error",
  name: null,
  error: "This browser cannot run Stockfish (WebAssembly or Web Workers are unavailable).",
  threads: 1,
};
const noop = () => () => undefined;

/** Engine loading state; starts loading the engine as soon as the page mounts. */
export function useEngineStatus(): EngineSnapshot {
  const engine = getEngine();
  const snapshot = useSyncExternalStore(
    engine ? (listener) => engine.subscribe(listener) : noop,
    () => engine?.status ?? UNSUPPORTED,
  );

  useEffect(() => {
    engine?.ready().catch(() => undefined);
  }, [engine]);

  return snapshot;
}
