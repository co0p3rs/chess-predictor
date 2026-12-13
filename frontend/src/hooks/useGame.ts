import { useCallback, useMemo, useState } from "react";
import { applyMove, ChessRuleError, gameState, importFen, importPgn, START_FEN, undoMove } from "../chess/rules";
import type { GameState, PositionRequest } from "../types/chess";

export function errorMessage(error: unknown): string {
  if (error instanceof ChessRuleError) return error.message;
  if (error instanceof Error) return error.message;
  return "Unexpected error";
}

const initialState = () => gameState({ initial_fen: START_FEN, moves: [] });

/**
 * Holds the current game line and the ply being viewed. Every mutation replays the line through the
 * rules module and replaces the state with a fresh immutable snapshot.
 */
export function useGame() {
  const [game, setGame] = useState<GameState>(initialState);
  const [viewPly, setViewPly] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const apply = useCallback((next: GameState) => {
    setGame(next);
    setViewPly(next.ply);
    setError(null);
  }, []);

  const attempt = useCallback(
    (action: () => GameState | null): GameState | null => {
      try {
        const next = action();
        if (next) apply(next);
        return next;
      } catch (err) {
        setError(errorMessage(err));
        return null;
      }
    },
    [apply],
  );

  const viewFen = viewPly === 0 ? game.initial_fen : (game.history[viewPly - 1]?.fen ?? game.fen);

  const viewPosition: PositionRequest = useMemo(
    () => ({ initial_fen: game.initial_fen, moves: game.moves.slice(0, viewPly) }),
    [game, viewPly],
  );

  // Earlier positions need their own snapshot for legal moves and status.
  const viewState = useMemo(() => (viewPly === game.ply ? game : gameState(viewPosition)), [game, viewPly, viewPosition]);

  /** Playing from an earlier position starts a new line from there. */
  const makeMove = useCallback((move: string) => attempt(() => applyMove(viewPosition, move)), [attempt, viewPosition]);

  const undo = useCallback(() => attempt(() => undoMove(game)), [attempt, game]);

  const reset = useCallback(() => apply(initialState()), [apply]);

  const load = useCallback((state: GameState) => apply(state), [apply]);

  /** Throws on invalid input so the caller can show the validation message next to the form. */
  const importGame = useCallback(
    (source: { fen: string } | { pgn: string }) => {
      const result = "fen" in source ? importFen(source.fen) : importPgn(source.pgn);
      apply(result.state);
      return result.headers;
    },
    [apply],
  );

  const goTo = useCallback((ply: number) => setViewPly(Math.max(0, Math.min(game.ply, ply))), [game.ply]);

  return {
    game,
    viewPly,
    viewFen,
    viewState,
    viewPosition,
    error,
    clearError: () => setError(null),
    makeMove,
    undo,
    reset,
    importGame,
    load,
    goTo,
  };
}

export type GameController = ReturnType<typeof useGame>;
