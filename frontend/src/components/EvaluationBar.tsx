import type { AnalysisResponse, Color } from "../types/chess";
import { whiteWinPercent } from "../utils/chess";

interface EvaluationBarProps {
  analysis: AnalysisResponse | null;
  orientation: Color;
  loading: boolean;
}

export function EvaluationBar({ analysis, orientation, loading }: EvaluationBarProps) {
  let whitePercent = 50;
  let label = "";
  if (analysis?.terminal) {
    const winner = analysis.terminal.winner;
    whitePercent = winner === "white" ? 100 : winner === "black" ? 0 : 50;
    label = analysis.terminal.result;
  } else if (analysis?.engine) {
    const { cp, mate } = analysis.engine.evaluation;
    whitePercent = whiteWinPercent(analysis.engine.evaluation);
    // The bar is narrow, so show one decimal; the panel shows the precise value.
    label = mate !== null ? `M${Math.abs(mate)}` : Math.abs(cp ?? 0) >= 1000 ? `${Math.round(Math.abs(cp ?? 0) / 100)}` : (Math.abs(cp ?? 0) / 100).toFixed(1);
  }

  const whiteLeads = whitePercent >= 50;
  const flipped = orientation === "black";

  return (
    <div
      className={`eval-bar ${flipped ? "flipped" : ""} ${loading ? "loading" : ""}`}
      role="meter"
      aria-label="Evaluation"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(whitePercent)}
      aria-valuetext={label || "No evaluation"}
    >
      <div className="eval-bar-white" style={{ height: `${whitePercent}%` }} />
      {label && (
        <span className={`eval-bar-label ${whiteLeads ? "on-white" : "on-black"} ${whiteLeads !== flipped ? "bottom" : "top"}`}>
          {label}
        </span>
      )}
    </div>
  );
}
