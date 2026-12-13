import { Chess } from "chess.js";
import type { CandidateMove, EngineAnalysis, Evaluation } from "../types/chess";

export interface InfoLine {
  multipv: number;
  depth: number | null;
  seldepth: number | null;
  nodes: number | null;
  nps: number | null;
  time: number | null;
  /** Score from the side to move's perspective, as UCI reports it. */
  score: { kind: "cp" | "mate"; value: number };
  pv: string[];
}

const NUMERIC_FIELDS = new Set(["depth", "seldepth", "multipv", "nodes", "nps", "time", "hashfull", "tbhits", "currmovenumber"]);

/**
 * Parse a UCI `info` line; lines without a principal variation are ignored. Bound scores are kept:
 * when time runs out mid-iteration, the final MultiPV block marks the line being searched as a bound,
 * and dropping it would leave that slot stale.
 */
export function parseInfo(line: string): InfoLine | null {
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== "info" || tokens[1] === "string") return null;

  const numbers: Record<string, number> = {};
  let score: InfoLine["score"] | null = null;
  let pv: string[] = [];
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i] ?? "";
    if (token === "score") {
      const kind = tokens[i + 1];
      const amount = Number(tokens[i + 2]);
      if ((kind === "cp" || kind === "mate") && Number.isFinite(amount)) score = { kind, value: amount };
      i += 2;
    } else if (token === "pv") {
      pv = tokens.slice(i + 1);
      break;
    } else if (NUMERIC_FIELDS.has(token)) {
      numbers[token] = Number(tokens[i + 1]);
      i += 1;
    }
  }
  if (!score || pv.length === 0) return null;
  return {
    multipv: numbers.multipv ?? 1,
    depth: numbers.depth ?? null,
    seldepth: numbers.seldepth ?? null,
    nodes: numbers.nodes ?? null,
    nps: numbers.nps ?? null,
    time: numbers.time ?? null,
    score,
    pv,
  };
}

export function formatEvaluation(cp: number | null, mate: number | null): string {
  if (mate !== null) return mate >= 0 ? `#${mate}` : `#-${Math.abs(mate)}`;
  const value = (cp ?? 0) / 100;
  return `${value < 0 ? "-" : "+"}${Math.abs(value).toFixed(2)}`;
}

/** Convert a side-to-move score into an evaluation from White's perspective. */
export function toWhiteEvaluation(score: InfoLine["score"], whiteToMove: boolean): Evaluation {
  const signed = whiteToMove ? score.value : -score.value;
  return score.kind === "mate"
    ? { cp: null, mate: signed, text: formatEvaluation(null, signed) }
    : { cp: signed, mate: null, text: formatEvaluation(signed, null) };
}

function pvToSan(fen: string, pv: string[]): string[] {
  const replay = new Chess(fen);
  const sans: string[] = [];
  for (const uci of pv) {
    try {
      sans.push(replay.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san);
    } catch {
      break;
    }
  }
  return sans;
}

/** Build candidates from the latest info line per MultiPV slot, skipping lines with an unusable PV. */
export function buildEngineAnalysis(fen: string, lines: InfoLine[], engineName: string, elapsed: number): EngineAnalysis | null {
  const whiteToMove = fen.split(" ")[1] === "w";
  const ordered = [...lines].sort((a, b) => a.multipv - b.multipv);
  const candidates: CandidateMove[] = [];
  for (const line of ordered) {
    const pvSan = pvToSan(fen, line.pv);
    if (pvSan.length === 0) continue;
    candidates.push({
      rank: candidates.length + 1,
      uci: line.pv[0] ?? "",
      san: pvSan[0] ?? "",
      evaluation: toWhiteEvaluation(line.score, whiteToMove),
      pv_uci: line.pv.slice(0, pvSan.length),
      pv_san: pvSan,
      depth: line.depth,
    });
  }
  const main = ordered[0];
  const best = candidates[0];
  if (!main || !best) return null;
  return {
    engine_name: engineName,
    candidates,
    evaluation: best.evaluation,
    depth: main.depth,
    seldepth: main.seldepth,
    nodes: main.nodes,
    nps: main.nps,
    engine_time: main.time !== null ? main.time / 1000 : null,
    elapsed: Math.round(elapsed) / 1000,
  };
}
