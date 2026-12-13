import type { AnalysisResponse, TacticalFinding } from "../types/chess";
import { pieceGlyph } from "../utils/chess";

interface TacticsPanelProps {
  analysis: AnalysisResponse | null;
  onHoverFinding: (finding: TacticalFinding | null) => void;
}

const TONE_LABEL: Record<TacticalFinding["tone"], string> = {
  opportunity: "Opportunity",
  threat: "Threat",
  info: "Note",
};

export function TacticsPanel({ analysis, onHoverFinding }: TacticsPanelProps) {
  const tactics = analysis?.tactics;

  return (
    <section className="card">
      <header className="card-header">
        <h2>Insights</h2>
        {tactics && <span className="muted small">{tactics.side_to_move === "white" ? "White" : "Black"} to move</span>}
      </header>

      {!analysis && <p className="muted">Waiting for analysis…</p>}

      {analysis && (
        <div className="explanation">
          {analysis.explanation.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      )}

      {tactics && (
        <>
          <h3 className="section-title">Tactical scan</h3>
          {tactics.findings.length === 0 ? (
            <p className="muted small">No notable tactical motifs detected in this position.</p>
          ) : (
            <ul className="findings">
              {tactics.findings.map((finding, index) => (
                <li
                  key={`${finding.kind}-${index}`}
                  className={`finding tone-${finding.tone}`}
                  onMouseEnter={() => onHoverFinding(finding)}
                  onMouseLeave={() => onHoverFinding(null)}
                >
                  <span className="finding-indicator" aria-hidden="true" />
                  <div className="finding-body">
                    <div className="finding-tags">
                      <span className="finding-tone">{TONE_LABEL[finding.tone]}</span>
                      <span className="badge" title={finding.certainty === "certain" ? "Follows directly from the rules" : "Static estimate; may miss deeper tactics"}>
                        {finding.certainty === "certain" ? "Rule-based" : "Heuristic"}
                      </span>
                      {finding.engine_verdict === "confirmed" && <span className="badge badge-success">Engine agrees</span>}
                      {finding.engine_verdict === "not_preferred" && (
                        <span className="badge badge-warning">Engine prefers another move</span>
                      )}
                    </div>
                    <p>{finding.message}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}

          <details className="tactics-details">
            <summary>Position details</summary>
            <div className="details-grid">
              <DetailList
                title="Attacked pieces"
                items={tactics.attacked.map((p) => ({
                  key: p.square,
                  label: `${pieceGlyph(p.piece)} ${p.square}`,
                  note: (p.exchange_value ?? 0) > 0 ? `loses ~${p.exchange_value}` : "defended",
                  tone: (p.exchange_value ?? 0) > 0 ? "bad" : "ok",
                }))}
              />
              <DetailList
                title="Undefended"
                items={tactics.undefended.map((p) => ({
                  key: p.square,
                  label: `${pieceGlyph(p.piece)} ${p.square}`,
                  note: p.color,
                  tone: "neutral",
                }))}
              />
              <DetailList
                title="Captures"
                items={tactics.captures.map((c) => ({
                  key: c.uci,
                  label: c.san,
                  note: `${c.verdict} (${c.exchange_value > 0 ? "+" : ""}${c.exchange_value})`,
                  tone: c.verdict === "winning" ? "ok" : c.verdict === "losing" ? "bad" : "neutral",
                }))}
              />
              <DetailList
                title="Checks"
                items={tactics.checks.map((c) => ({
                  key: c.uci,
                  label: c.san,
                  note: c.is_mate ? "mate" : "",
                  tone: c.is_mate ? "ok" : "neutral",
                }))}
              />
            </div>
          </details>
        </>
      )}
    </section>
  );
}

interface DetailItem {
  key: string;
  label: string;
  note: string;
  tone: "ok" | "bad" | "neutral";
}

function DetailList({ title, items }: { title: string; items: DetailItem[] }) {
  return (
    <div>
      <h4>{title}</h4>
      {items.length === 0 ? (
        <p className="muted small">None</p>
      ) : (
        <ul className="detail-list">
          {items.map((item) => (
            <li key={item.key}>
              <span>{item.label}</span>
              {item.note && <span className={`detail-note ${item.tone}`}>{item.note}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
