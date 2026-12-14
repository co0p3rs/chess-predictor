import type { MouseEvent } from "react";
import { MOVE_SYMBOLS, type MoveClass, type ReviewedMove, type ReviewReport } from "../analysis/review";
import type { Color } from "../types/chess";

export const REVIEW_SPEEDS = [
  { value: 0.2, label: "Quick" },
  { value: 0.5, label: "Standard" },
  { value: 1.5, label: "Deep" },
] as const;

interface GameReviewPanelProps {
  report: ReviewReport | null;
  running: boolean;
  progress: { done: number; total: number } | null;
  error: string | null;
  totalPlies: number;
  speed: number;
  /** Time per position of the saved review, if any. */
  reviewedSpeed: number | null;
  pending: number;
  viewPly: number;
  onSpeedChange: (speed: number) => void;
  onStart: () => void;
  onCancel: () => void;
  onSelectPly: (ply: number) => void;
}

const COUNTED: { key: MoveClass; label: string }[] = [
  { key: "best", label: "Best" },
  { key: "inaccuracy", label: "Inaccuracies" },
  { key: "mistake", label: "Mistakes" },
  { key: "blunder", label: "Blunders" },
];

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))} s`;
  return `${Math.round(seconds / 60)} min`;
}

function notation(move: ReviewedMove): string {
  return `${move.moveNumber}${move.color === "white" ? "." : "..."} ${move.san}`;
}

function EvalGraph({ report, viewPly, onSelectPly }: { report: ReviewReport; viewPly: number; onSelectPly: (ply: number) => void }) {
  const series = report.winSeries;
  const last = Math.max(1, series.length - 1);
  const x = (index: number) => (index / last) * 100;
  const points = series.map((win, index) => `${x(index)},${100 - win}`).join(" ");
  const flagged = report.moves.filter((move) => move.classification === "mistake" || move.classification === "blunder");

  const select = (event: MouseEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    onSelectPly(Math.round(ratio * last));
  };

  return (
    <div className="eval-graph" onClick={select} role="img" aria-label="Evaluation over the game; click to jump to a position">
      <svg viewBox="0 0 100 100" preserveAspectRatio="none">
        <polygon className="eval-graph-area" points={`0,100 ${points} ${x(series.length - 1)},100`} />
        <line className="eval-graph-mid" x1="0" y1="50" x2="100" y2="50" />
        <polyline className="eval-graph-line" points={points} />
      </svg>
      {flagged.map((move) => (
        <span key={move.ply} className={`eval-graph-marker ${move.classification}`} style={{ left: `${x(move.ply)}%`, top: `${100 - series[move.ply]!}%` }} title={notation(move)} />
      ))}
      {viewPly <= last && <span className="eval-graph-cursor" style={{ left: `${x(viewPly)}%` }} />}
    </div>
  );
}

function SideSummary({ color, report }: { color: Color; report: ReviewReport }) {
  const accuracy = report.accuracy[color];
  return (
    <div className="review-side">
      <div className="review-side-name">
        <span className={`side-dot ${color}`} />
        {color === "white" ? "White" : "Black"}
      </div>
      <div className="review-accuracy">{accuracy === null ? "–" : `${accuracy.toFixed(1)}%`}</div>
      <div className="muted small">accuracy</div>
      <ul className="review-counts">
        {COUNTED.map(({ key, label }) => (
          <li key={key} className={key}>
            <span>
              {label} {MOVE_SYMBOLS[key] && <span className="move-symbol">{MOVE_SYMBOLS[key]}</span>}
            </span>
            <strong>{report.counts[color][key]}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function GameReviewPanel(props: GameReviewPanelProps) {
  const { report, running, progress, error, totalPlies, speed, reviewedSpeed, pending, viewPly } = props;
  const keyMoments = report?.moves.filter((move) => move.classification === "mistake" || move.classification === "blunder") ?? [];
  const outdated = report !== null && report.reviewedPlies < totalPlies;
  const startLabel = !report ? "Review game" : outdated ? `Update review (${totalPlies - report.reviewedPlies} new moves)` : `Review again (${REVIEW_SPEEDS.find((s) => s.value === speed)?.label.toLowerCase()})`;
  const canStart = totalPlies > 0 && pending > 0;

  return (
    <section className="card review-card">
      <header className="card-header">
        <h2>Game review</h2>
        <div className="settings-row">
          <label>
            Depth
            <select value={speed} onChange={(e) => props.onSpeedChange(Number(e.target.value))} disabled={running}>
              {REVIEW_SPEEDS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label} · {option.value} s/move
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {error && <div className="notice notice-error">{error}</div>}

      {running && progress ? (
        <div className="review-progress">
          <div className="progress-track">
            <div className="progress-fill" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
          </div>
          <div className="review-progress-row">
            <span className="muted small">
              Analysing position {Math.min(progress.done + 1, progress.total)} of {progress.total} · about {formatDuration((progress.total - progress.done) * speed)} left
            </span>
            <button className="button small" onClick={props.onCancel}>
              Stop
            </button>
          </div>
        </div>
      ) : (
        (!report || canStart) && (
          <div className="review-start">
            {!report && (
              <p className="muted small">
                {totalPlies === 0
                  ? "Play some moves first. Stockfish will then check every move and mark inaccuracies, mistakes and blunders, with an accuracy score for each side."
                  : "Stockfish checks every move and marks inaccuracies, mistakes and blunders, with an accuracy score for each side."}
              </p>
            )}
            {totalPlies > 0 && (
              <div className="review-start-row">
                <button className="button primary small" onClick={props.onStart} disabled={!canStart}>
                  {startLabel}
                </button>
                <span className="muted small">about {formatDuration(pending * speed)}</span>
              </div>
            )}
          </div>
        )
      )}

      {report && (
        <>
          <EvalGraph report={report} viewPly={viewPly} onSelectPly={props.onSelectPly} />
          <div className="review-summary">
            <SideSummary color="white" report={report} />
            <SideSummary color="black" report={report} />
          </div>
          <h3 className="section-title">Key moments</h3>
          {keyMoments.length === 0 ? (
            <p className="muted small">No mistakes or blunders in the reviewed moves.</p>
          ) : (
            <ul className="review-moments">
              {keyMoments.map((move) => (
                <li key={move.ply}>
                  <button className={`review-moment ${move.classification}`} onClick={() => props.onSelectPly(move.ply - 1)} title="Show the position before this move">
                    <span className="review-moment-move">
                      {notation(move)}
                      <span className="move-symbol">{MOVE_SYMBOLS[move.classification]}</span>
                    </span>
                    <span className="muted small">
                      {move.bestSan ? `Best was ${move.bestSan}` : ""} · −{(move.winBefore - move.winAfter).toFixed(0)}% win chance
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {reviewedSpeed !== null && (
            <p className="muted small review-footnote">
              {REVIEW_SPEEDS.find((s) => s.value === reviewedSpeed)?.label ?? `${reviewedSpeed} s`} review · {report.reviewedPlies} of {totalPlies} moves. Accuracy and move labels use the
              formulas published by Lichess.
            </p>
          )}
        </>
      )}
    </section>
  );
}
