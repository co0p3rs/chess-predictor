import { ANALYSIS_LIMITS } from "../analysis/analyse";
import type { EngineSnapshot } from "../engine/engine";
import type { AnalysisResponse, AnalysisSettings } from "../types/chess";
import { evaluationHeadline, formatCount, formatLine } from "../utils/chess";

interface AnalysisPanelProps {
  analysis: AnalysisResponse | null;
  loading: boolean;
  error: string | null;
  settings: AnalysisSettings;
  engineStatus: EngineSnapshot;
  onSettingsChange: (settings: AnalysisSettings) => void;
  onHoverMove: (uci: string | null) => void;
  onPlayMove: (uci: string) => void;
  onRetry: () => void;
}

const TIME_OPTIONS = [0.3, 0.5, 1, 2, 3, 5, 10, 20];
const DEPTH_OPTIONS = [8, 12, 16, 20, 24, 28, 32];

export function AnalysisPanel(props: AnalysisPanelProps) {
  const { analysis, loading, error, settings, engineStatus, onSettingsChange, onHoverMove, onPlayMove, onRetry } = props;
  const engine = analysis?.engine ?? null;
  const best = engine?.candidates[0] ?? null;
  const maxLines = ANALYSIS_LIMITS.maxMultipv;
  const maxTime = ANALYSIS_LIMITS.maxTime;
  const searching = analysis !== null && !analysis.complete;

  return (
    <section className="card analysis-card" aria-busy={loading}>
      <header className="card-header">
        <h2>Engine analysis</h2>
        <div className="settings-row">
          <label>
            Time
            <select
              value={settings.time_limit}
              onChange={(e) => onSettingsChange({ ...settings, time_limit: Number(e.target.value) })}
            >
              {TIME_OPTIONS.filter((t) => t <= maxTime).map((t) => (
                <option key={t} value={t}>
                  {t}s
                </option>
              ))}
            </select>
          </label>
          <label>
            Depth
            <select
              value={settings.depth ?? ""}
              onChange={(e) => onSettingsChange({ ...settings, depth: e.target.value ? Number(e.target.value) : null })}
            >
              <option value="">Auto</option>
              {DEPTH_OPTIONS.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>
          <label>
            Lines
            <select
              value={settings.multipv}
              onChange={(e) => onSettingsChange({ ...settings, multipv: Number(e.target.value) })}
            >
              {Array.from({ length: maxLines }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>

      {loading && <div className="progress-line" />}

      {error && (
        <div className="notice notice-error">
          <span>{error}</span>
          <button className="link-button" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}

      {!analysis && !error && <AnalysisSkeleton />}

      {searching && !engine && (
        <>
          <div className="notice notice-info">
            {engineStatus.state === "loading" || engineStatus.state === "idle"
              ? "Loading Stockfish in your browser…"
              : "Stockfish is analysing…"}
          </div>
          <AnalysisSkeleton />
        </>
      )}

      {analysis?.terminal && (
        <div className="eval-summary">
          <div className="eval-score neutral">{analysis.terminal.result}</div>
          <div>
            <div className="eval-headline">Game over</div>
            <div className="muted">{analysis.terminal.termination.replaceAll("_", " ")}</div>
          </div>
        </div>
      )}

      {analysis && analysis.complete && !analysis.terminal && !engine && (
        <div className="notice notice-warning">
          {analysis.engine_error ?? "No engine result."} Tactical notes below are still available.
        </div>
      )}

      {engine && best && (
        <>
          <div className="eval-summary">
            <div className={`eval-score ${evalTone(engine.evaluation.cp, engine.evaluation.mate)}`}>
              {engine.evaluation.text}
            </div>
            <div className="eval-text">
              <div className="eval-headline">{evaluationHeadline(engine.evaluation)}</div>
              <div className="best-move">
                Best move <strong>{best.san}</strong>
                {engine.evaluation.mate !== null && engine.evaluation.mate !== 0 && (
                  <span className="badge badge-danger">Forced mate in {Math.abs(engine.evaluation.mate)}</span>
                )}
              </div>
            </div>
          </div>

          <ol className="candidate-list">
            {engine.candidates.map((candidate) => (
              <li key={candidate.uci}>
                <button
                  className={`candidate ${candidate.rank === 1 ? "best" : ""}`}
                  onMouseEnter={() => onHoverMove(candidate.uci)}
                  onMouseLeave={() => onHoverMove(null)}
                  onFocus={() => onHoverMove(candidate.uci)}
                  onBlur={() => onHoverMove(null)}
                  onClick={() => onPlayMove(candidate.uci)}
                  title="Play this move"
                >
                  <span className={`candidate-eval ${evalTone(candidate.evaluation.cp, candidate.evaluation.mate)}`}>
                    {candidate.evaluation.text}
                  </span>
                  <span className="candidate-line">
                    <strong>{candidate.san}</strong>
                    <span className="pv">{formatLine(analysis!.fen, candidate.pv_san.slice(0, 10))}</span>
                  </span>
                </button>
              </li>
            ))}
          </ol>

          <dl className="engine-stats">
            <div>
              <dt>Depth</dt>
              <dd>
                {engine.depth ?? "–"}
                {engine.seldepth ? `/${engine.seldepth}` : ""}
              </dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd>{(engine.engine_time ?? engine.elapsed).toFixed(2)}s</dd>
            </div>
            <div>
              <dt>Nodes</dt>
              <dd>{formatCount(engine.nodes)}</dd>
            </div>
            <div>
              <dt>Speed</dt>
              <dd>{engine.nps ? `${formatCount(engine.nps)}/s` : "–"}</dd>
            </div>
            <div>
              <dt>Source</dt>
              <dd>{analysis!.cached ? "Cache" : searching ? "Searching…" : engine.engine_name}</dd>
            </div>
          </dl>
        </>
      )}
    </section>
  );
}

function evalTone(cp: number | null, mate: number | null): string {
  const value = mate !== null ? (mate > 0 ? 1 : -1) * 10_000 : (cp ?? 0);
  if (value > 30) return "white-better";
  if (value < -30) return "black-better";
  return "neutral";
}

function AnalysisSkeleton() {
  return (
    <div className="skeleton-stack" aria-hidden="true">
      <div className="skeleton skeleton-lg" />
      <div className="skeleton" />
      <div className="skeleton" />
      <div className="skeleton" />
    </div>
  );
}
