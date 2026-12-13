/** Deterministic natural-language summaries built from engine output and tactical findings. */
import { Chess } from "chess.js";
import type { CandidateMove, EngineAnalysis, Evaluation, GameStatus, TacticalReport, TerminalInfo } from "../types/chess";
import { PIECE_NAMES, sideLabel } from "../chess/rules";
import type { PieceType, Side } from "../chess/board";
import { formatLine } from "../utils/chess";

export const MATE_SCORE = 100_000;

/** Comparable score from the side to move's perspective; mates rank above any centipawn value. */
export function stmScore(evaluation: Evaluation, whiteToMove: boolean): number {
  let white: number;
  if (evaluation.mate !== null) {
    white = evaluation.mate > 0 ? MATE_SCORE - Math.abs(evaluation.mate) : -MATE_SCORE + Math.abs(evaluation.mate);
  } else {
    white = evaluation.cp ?? 0;
  }
  return whiteToMove ? white : -white;
}

export function describeEvaluation(evaluation: Evaluation): string {
  if (evaluation.mate !== null) {
    if (evaluation.mate === 0) return "The side to move is checkmated.";
    const winner = evaluation.mate > 0 ? "White" : "Black";
    const moves = Math.abs(evaluation.mate);
    return `${winner} can force checkmate in ${moves} move${moves !== 1 ? "s" : ""}.`;
  }
  const cp = evaluation.cp ?? 0;
  const leader = cp > 0 ? "White" : "Black";
  const magnitude = Math.abs(cp);
  if (magnitude <= 30) return `The position is roughly equal (${evaluation.text}).`;
  if (magnitude <= 80) return `${leader} has a slight edge (${evaluation.text}).`;
  if (magnitude <= 200) return `${leader} is better (${evaluation.text}).`;
  if (magnitude <= 500) return `${leader} has a large advantage (${evaluation.text}).`;
  return `${leader} is winning (${evaluation.text}).`;
}

function describeMove(fen: string, candidate: CandidateMove): string {
  const chess = new Chess(fen);
  const move = chess.moves({ verbose: true }).find((legal) => legal.lan === candidate.uci);
  const parts: string[] = [];
  if (move) {
    if (move.isKingsideCastle() || move.isQueensideCastle()) {
      parts.push(`castles ${move.isKingsideCastle() ? "kingside" : "queenside"}`);
    } else if (move.captured) {
      const square = move.isEnPassant() ? `${move.to[0]}${move.from[1]}` : move.to;
      parts.push(`captures the ${PIECE_NAMES[move.captured]} on ${square}`);
    }
    if (move.promotion) parts.push(`promotes to a ${PIECE_NAMES[move.promotion as PieceType]}`);
    if (move.san.endsWith("#")) parts.push("delivers checkmate");
    else if (move.san.endsWith("+")) parts.push("gives check");
  }
  const detail = parts.length > 0 ? `, which ${parts.join(" and ")}` : "";
  return `Stockfish's top choice is ${candidate.san}${detail} (${candidate.evaluation.text}).`;
}

function describeTerminal(terminal: TerminalInfo, turn: Side): string {
  switch (terminal.termination) {
    case "checkmate":
      return `Checkmate. ${sideLabel(turn === "w" ? "b" : "w")} wins.`;
    case "stalemate":
      return `Stalemate: ${sideLabel(turn)} has no legal moves and is not in check. The game is drawn.`;
    case "insufficient_material":
      return "Draw by insufficient material: neither side can deliver checkmate.";
    case "seventyfive_moves":
      return "Draw by the seventy-five-move rule.";
    case "fivefold_repetition":
      return "Draw by fivefold repetition.";
    default:
      return `The game is over (${terminal.result}).`;
  }
}

export interface ExplanationInput {
  fen: string;
  engine: EngineAnalysis | null;
  /** True while the engine is still loading or searching, so its absence is not reported as a failure. */
  enginePending: boolean;
  tactics: TacticalReport;
  terminal: TerminalInfo | null;
  status: GameStatus;
}

export function buildExplanation({ fen, engine, enginePending, tactics, terminal, status }: ExplanationInput): string[] {
  const turn = (fen.split(" ")[1] ?? "w") as Side;
  const whiteToMove = turn === "w";
  if (terminal) return [describeTerminal(terminal, turn)];

  const lines: string[] = [];
  let stmIsMating = false;
  const best = engine?.candidates[0];
  if (engine && best) {
    stmIsMating = stmScore(best.evaluation, whiteToMove) > MATE_SCORE / 2;
    lines.push(describeEvaluation(engine.evaluation));
    lines.push(describeMove(fen, best));
    if (best.pv_san.length > 1) lines.push(`Expected continuation: ${formatLine(fen, best.pv_san.slice(0, 8))}.`);

    const runnerUp = engine.candidates[1];
    if (runnerUp) {
      const gap = stmScore(best.evaluation, whiteToMove) - stmScore(runnerUp.evaluation, whiteToMove);
      if (gap >= 200) {
        lines.push(`It is clearly stronger than the alternatives; the next best option, ${runnerUp.san}, evaluates to ${runnerUp.evaluation.text}.`);
      } else if (gap <= 30) {
        lines.push(`Several moves are of similar strength: ${engine.candidates.map((c) => c.san).join(", ")}.`);
      }
    }

    const confirmed = tactics.findings.find((f) => f.engine_verdict === "confirmed");
    if (confirmed) lines.push(`This agrees with the tactical scan: ${confirmed.message}`);
    const rejected = tactics.findings.find((f) => f.kind === "hanging_piece" && f.engine_verdict === "not_preferred");
    if (rejected && !confirmed && !stmIsMating) {
      lines.push(
        "A simple exchange count suggests material can be won, but Stockfish prefers a different move. " +
          "The capture may run into a tactical refutation, or something stronger is available.",
      );
    }
  } else if (!enginePending) {
    lines.push("Engine analysis is unavailable, so the notes below rely on static rules only.");
  }

  const threat = tactics.findings.find((f) => f.tone === "threat" && f.kind !== "in_check");
  if (threat && !stmIsMating) lines.push(`Watch out: ${threat.message}`);

  lines.push(tactics.material.description);
  if (status.can_claim_threefold_repetition) lines.push("A draw by threefold repetition can be claimed in this position.");
  else if (status.can_claim_fifty_moves) lines.push("A draw under the fifty-move rule can be claimed in this position.");
  return lines;
}
