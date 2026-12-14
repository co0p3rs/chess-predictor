import { useCallback, useEffect, useMemo, useState } from "react";
import type { Arrow } from "react-chessboard";
import { AnalysisPanel } from "../components/AnalysisPanel";
import { CapturedPieces } from "../components/CapturedPieces";
import { ChessBoard } from "../components/ChessBoard";
import { EvaluationBar } from "../components/EvaluationBar";
import { GameControls } from "../components/GameControls";
import { GameDetailsModal } from "../components/GameDetailsModal";
import { GameLibraryPanel } from "../components/GameLibraryPanel";
import { GameReviewPanel } from "../components/GameReviewPanel";
import { CloseIcon } from "../components/Icons";
import { ImportExportModal } from "../components/ImportExportModal";
import { MoveHistory } from "../components/MoveHistory";
import { TacticsPanel } from "../components/TacticsPanel";
import { ENGINE_SOURCE_URL } from "../engine/stockfish";
import { useAnalysis } from "../hooks/useAnalysis";
import { useEngineStatus } from "../hooks/useEngineStatus";
import { useGame } from "../hooks/useGame";
import { useGameReview } from "../hooks/useGameReview";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { usePersistentGame } from "../hooks/usePersistentGame";
import { defaultTitle } from "../storage/gameStore";
import type { AnalysisSettings, Color, GameStatus, TacticalFinding } from "../types/chess";
import { findKing, sideToMove } from "../utils/chess";

const DEFAULT_SETTINGS: AnalysisSettings = { time_limit: 1, depth: null, multipv: 3 };

const ARROW_BEST = "rgba(34, 197, 94, 0.85)";
const ARROW_HOVER = "rgba(56, 189, 248, 0.9)";
const TONE_HIGHLIGHT: Record<TacticalFinding["tone"], string> = {
  opportunity: "rgba(34, 197, 94, 0.95)",
  threat: "rgba(239, 68, 68, 0.95)",
  info: "rgba(148, 163, 184, 0.9)",
};

function statusText(status: GameStatus, turn: Color): string {
  const side = turn === "white" ? "White" : "Black";
  if (status.is_checkmate) return `Checkmate · ${status.winner === "white" ? "White" : "Black"} wins`;
  if (status.is_stalemate) return "Stalemate · Draw";
  if (status.is_insufficient_material) return "Draw · Insufficient material";
  if (status.is_seventyfive_moves) return "Draw · 75-move rule";
  if (status.is_fivefold_repetition) return "Draw · Fivefold repetition";
  if (status.is_check) return `${side} to move · Check`;
  return `${side} to move`;
}

function isTypingTarget(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function AnalysisPage() {
  const game = useGame();
  const library = usePersistentGame(game);
  const engine = useEngineStatus();
  const [orientation, setOrientation] = useLocalStorage<Color>("orientation", "white");
  const [settings, setSettings] = useLocalStorage<AnalysisSettings>("analysis-settings", DEFAULT_SETTINGS);
  const { analysis, previous, loading, error: analysisError, refresh } = useAnalysis(game.viewPosition, settings);
  const [reviewSpeed, setReviewSpeed] = useLocalStorage<number>("review-speed", 0.5);
  const review = useGameReview(library.activeId, game.game, library.review, library.saveReview);
  const reviewMarks = useMemo(() => new Map(review.report?.moves.map((move) => [move.ply, move.classification])), [review.report]);

  const [hoverMove, setHoverMove] = useState<string | null>(null);
  const [hoverFinding, setHoverFinding] = useState<TacticalFinding | null>(null);
  const [modal, setModal] = useState<"io" | "details" | null>(null);

  const line = game.game;
  const viewPly = game.viewPly;
  const turn = sideToMove(game.viewFen);
  const lastRecord = viewPly > 0 ? line.history[viewPly - 1] : undefined;
  const viewStatus = game.viewState.status;
  const { meta } = library;
  const players = useMemo(() => ({ white: meta.white, black: meta.black, event: meta.event }), [meta.white, meta.black, meta.event]);

  useEffect(() => {
    setHoverMove(null);
    setHoverFinding(null);
  }, [game.viewFen]);

  const arrows = useMemo<Arrow[]>(() => {
    const engineLines = analysis?.engine?.candidates ?? [];
    const toArrow = (uci: string, color: string): Arrow => ({ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color });
    if (hoverMove) return [toArrow(hoverMove, ARROW_HOVER)];
    if (hoverFinding?.move) return [toArrow(hoverFinding.move, TONE_HIGHLIGHT[hoverFinding.tone])];
    return engineLines[0] ? [toArrow(engineLines[0].uci, ARROW_BEST)] : [];
  }, [analysis, hoverMove, hoverFinding]);

  const highlights = useMemo(() => {
    if (!hoverFinding) return {};
    return Object.fromEntries(hoverFinding.squares.map((square) => [square, TONE_HIGHLIGHT[hoverFinding.tone]]));
  }, [hoverFinding]);

  const navigate = game.goTo;
  const flip = useCallback(() => setOrientation(orientation === "white" ? "black" : "white"), [orientation, setOrientation]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (modal || isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      const handlers: Record<string, () => void> = {
        ArrowLeft: () => navigate(viewPly - 1),
        ArrowRight: () => navigate(viewPly + 1),
        Home: () => navigate(0),
        End: () => navigate(line.ply),
        f: flip,
      };
      const handler = handlers[event.key];
      if (handler) {
        event.preventDefault();
        handler();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, navigate, viewPly, line.ply, flip]);

  const captured = game.viewState.captured;
  const balance = game.viewState.material.balance;
  const topSide: Color = orientation === "white" ? "black" : "white";
  const bottomSide: Color = orientation;
  const capturedRow = (side: Color) => (
    <CapturedPieces
      side={side}
      captured={side === "white" ? captured.by_white : captured.by_black}
      advantage={side === "white" ? balance : -balance}
    />
  );

  const engineLabel =
    engine.state === "ready"
      ? (engine.name ?? "Stockfish")
      : engine.state === "error"
        ? "Engine unavailable"
        : "Loading engine…";
  const engineState = engine.state === "ready" ? "online" : engine.state === "error" ? "offline" : "degraded";
  const errorBanner = game.error ?? library.error;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark">♞</span>
          <div>
            <h1>Chess Predictor</h1>
            <span className="brand-sub">Analysis &amp; training in your browser</span>
          </div>
        </div>
        <div className={`engine-pill ${engineState}`} title={engine.error ?? "Runs locally in this browser"}>
          <span className="dot" />
          {engineLabel}
          {engine.state === "ready" && <span className="pill-meta">in browser{engine.threads > 1 ? ` · ${engine.threads} threads` : ""}</span>}
        </div>
      </header>

      {errorBanner && (
        <div className="banner banner-error" role="alert">
          <span>{errorBanner}</span>
          <button
            className="icon-button small"
            onClick={() => {
              game.clearError();
              library.clearError();
            }}
            aria-label="Dismiss"
          >
            <CloseIcon />
          </button>
        </div>
      )}

      <main className="layout">
        <section className="board-column">
          <div className="status-row">
            <div className={`turn-indicator ${turn}`}>
              <span className="turn-dot" />
              <span>{statusText(viewStatus, turn)}</span>
            </div>
            {viewStatus.can_claim_threefold_repetition && <span className="badge badge-warning">Threefold repetition claimable</span>}
            {viewStatus.can_claim_fifty_moves && <span className="badge badge-warning">50-move draw claimable</span>}
            {viewPly < line.ply && (
              <div className="review-banner">
                Reviewing move {viewPly} of {line.ply}. A move here replaces the rest of this game.
                <button className="link-button" onClick={() => navigate(line.ply)}>
                  Back to latest
                </button>
              </div>
            )}
          </div>

          {capturedRow(topSide)}
          <div className="board-area">
            <EvaluationBar analysis={analysis ?? (loading ? previous : null)} orientation={orientation} loading={loading} />
            <ChessBoard
              fen={game.viewFen}
              orientation={orientation}
              legalMoves={library.ready ? game.viewState.legal_moves : null}
              lastMove={lastRecord?.uci ?? null}
              checkSquare={viewStatus.is_check ? findKing(game.viewFen, turn) : null}
              arrows={arrows}
              highlights={highlights}
              onMove={(uci) => game.makeMove(uci)}
            />
          </div>
          {capturedRow(bottomSide)}

          <GameControls
            viewPly={viewPly}
            totalPly={line.ply}
            onNavigate={navigate}
            onUndo={() => game.undo()}
            onFlip={flip}
            onReset={() => library.startNew()}
            onImportExport={() => setModal("io")}
            onEditDetails={() => setModal("details")}
          />

          <GameLibraryPanel
            games={library.games}
            ready={library.ready}
            persistent={library.persistent}
            activeId={library.activeId}
            onNew={() => library.startNew()}
            onOpen={(id) => void library.open(id)}
            onDelete={(id) => void library.remove(id)}
            onRename={(id, title) => void library.rename(id, title)}
            onExportBackup={library.exportBackup}
            onImportBackup={library.importBackup}
          />
        </section>

        <aside className="side-column">
          <AnalysisPanel
            analysis={analysis}
            loading={loading}
            error={analysisError}
            settings={settings}
            engineStatus={engine}
            onSettingsChange={setSettings}
            onHoverMove={setHoverMove}
            onPlayMove={(uci) => game.makeMove(uci)}
            onRetry={refresh}
          />
          <GameReviewPanel
            report={review.report}
            running={review.running}
            progress={review.progress}
            error={review.error}
            totalPlies={line.ply}
            speed={reviewSpeed}
            reviewedSpeed={review.timeLimit}
            pending={review.pending(reviewSpeed)}
            viewPly={viewPly}
            onSpeedChange={setReviewSpeed}
            onStart={() => review.start(reviewSpeed)}
            onCancel={review.cancel}
            onSelectPly={navigate}
          />
          <MoveHistory game={line} viewPly={viewPly} onSelect={navigate} marks={reviewMarks} />
          <TacticsPanel analysis={analysis} onHoverFinding={setHoverFinding} />
        </aside>
      </main>

      <footer className="footer muted small">
        Analysis by{" "}
        <a href={ENGINE_SOURCE_URL} target="_blank" rel="noreferrer">
          Stockfish
        </a>{" "}
        (GPL-3.0), running entirely in your browser. No account, no tracking; games stay on this device.
      </footer>

      {modal === "io" && (
        <ImportExportModal game={line} players={players} onImport={library.importGame} onClose={() => setModal(null)} />
      )}
      {modal === "details" && (
        <GameDetailsModal
          initial={meta.title ? meta : { ...meta, title: defaultTitle() }}
          onSave={library.updateMeta}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
