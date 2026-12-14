import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildReport, runReview, validPositions, type StoredReview } from "../analysis/review";
import { createEngine } from "../engine/stockfish";
import type { GameState } from "../types/chess";
import { errorMessage } from "./useGame";

const SAVE_EVERY = 10;

/**
 * Reviews the whole game with a dedicated engine worker, so live analysis keeps running meanwhile.
 * Progress is saved with the game as it goes; a later run only analyses positions not yet covered.
 */
export function useGameReview(gameId: string | null, line: GameState, saved: StoredReview | undefined, save: (id: string, review: StoredReview) => Promise<void>) {
  const [live, setLive] = useState<StoredReview | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);

  const review = live ?? saved;
  const report = useMemo(() => buildReport(line, review), [line, review]);

  useEffect(() => {
    setLive(null);
    setError(null);
    return () => controller.current?.abort();
  }, [gameId]);

  const start = useCallback(
    (timeLimit: number) => {
      if (!gameId || controller.current) return;
      const engine = createEngine();
      if (!engine) {
        setError("This browser cannot run the Stockfish engine.");
        return;
      }
      const abort = new AbortController();
      controller.current = abort;
      setError(null);
      let lastSaved = 0;
      void runReview(line, review, {
        engine,
        timeLimit,
        signal: abort.signal,
        onProgress: (partial, done, total) => {
          const snapshot = { ...partial, positions: [...partial.positions] };
          setLive(snapshot);
          setProgress({ done, total });
          if (done - lastSaved >= SAVE_EVERY) {
            lastSaved = done;
            void save(gameId, snapshot);
          }
        },
      })
        .then((final) => {
          if (final.positions.length > 0) return save(gameId, final);
        })
        .catch((err: unknown) => setError(errorMessage(err)))
        .finally(() => {
          engine.terminate();
          controller.current = null;
          setProgress(null);
        });
      setProgress({ done: 0, total: line.ply + 1 });
    },
    [gameId, line, review, save],
  );

  const cancel = useCallback(() => controller.current?.abort(), []);

  /** Positions a run with this time per position would still have to analyse. */
  const pending = useCallback(
    (timeLimit: number) => line.ply + 1 - (review?.time_limit === timeLimit ? validPositions(review, line) : 0),
    [line, review],
  );

  return { report, running: progress !== null, progress, error, start, cancel, pending, timeLimit: review?.time_limit ?? null };
}
