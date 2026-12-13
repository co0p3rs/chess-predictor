import { useCallback, useEffect, useRef, useState } from "react";
import { analysePosition } from "../analysis/analyse";
import { SearchCancelledError } from "../engine/engine";
import { getEngine } from "../engine/stockfish";
import type { AnalysisResponse, AnalysisSettings, PositionRequest } from "../types/chess";
import { errorMessage } from "./useGame";

const DEBOUNCE_MS = 120;

/**
 * Analyses the viewed position whenever it or the settings change, streaming partial engine results.
 *
 * Stale results are rejected three ways: the previous search is aborted (which stops the engine
 * immediately), each update is checked against a monotonically increasing request id, and results are
 * keyed by position so a late update can never be displayed for a different position.
 */
export function useAnalysis(position: PositionRequest, settings: AnalysisSettings) {
  const [result, setResult] = useState<{ key: string; data: AnalysisResponse } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const latest = useRef(0);

  const key = JSON.stringify([position.initial_fen, position.moves, settings]);

  useEffect(() => {
    const id = ++latest.current;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    const timer = window.setTimeout(() => {
      analysePosition(position, settings, {
        engine: getEngine(),
        signal: controller.signal,
        onProgress: (partial) => {
          if (id === latest.current) setResult({ key, data: partial });
        },
      })
        .then((data) => {
          if (id !== latest.current) return;
          setResult({ key, data });
          setLoading(false);
        })
        .catch((err: unknown) => {
          if (id !== latest.current || err instanceof SearchCancelledError) return;
          setError(errorMessage(err));
          setLoading(false);
        });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
    // `key` captures position and settings by value, so the objects themselves are not dependencies.
  }, [key, nonce]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  return {
    analysis: result && result.key === key ? result.data : null,
    previous: result?.data ?? null,
    loading,
    error,
    refresh,
  };
}
