import { Chess } from "chess.js";
import { SearchCancelledError, type UciEngine } from "../engine/engine";
import { buildEngineAnalysis } from "../engine/uci";
import type { Color, GameState } from "../types/chess";

/** Engine verdict on one position of the game, from White's perspective. */
export interface ReviewPosition {
  cp: number | null;
  mate: number | null;
  /** Engine's best move from this position (UCI), null when there is none. */
  best: string | null;
  depth: number | null;
  /** Set for final positions that end the game (checkmate or an automatic draw). */
  result?: "1-0" | "0-1" | "1/2-1/2";
}

/** Saved with the game. `positions[i]` describes the position after the first `i` moves of `moves`. */
export interface StoredReview {
  version: 1;
  time_limit: number;
  moves: string[];
  positions: ReviewPosition[];
}

export type MoveClass = "best" | "good" | "inaccuracy" | "mistake" | "blunder";

export interface ReviewedMove {
  ply: number;
  /** Full-move number as written in notation ("14." / "14..."). */
  moveNumber: number;
  san: string;
  uci: string;
  color: Color;
  classification: MoveClass;
  /** 0-100, Lichess move accuracy from the drop in the mover's win percentage. */
  accuracy: number;
  /** Mover's win percentage before and after the move. */
  winBefore: number;
  winAfter: number;
  best: string | null;
  bestSan: string | null;
}

export interface ReviewReport {
  moves: ReviewedMove[];
  /** Number of moves covered by the review; the game may have more. */
  reviewedPlies: number;
  totalPlies: number;
  /** White's win percentage for each reviewed position, starting with the initial one. */
  winSeries: number[];
  accuracy: Record<Color, number | null>;
  counts: Record<Color, Record<MoveClass, number>>;
}

/** Lichess caps evaluations at ±10 pawns and treats forced mates as that cap. */
const CP_CEILING = 1000;

/** Drops in the mover's win percentage at which a move becomes an inaccuracy, mistake or blunder. */
export const CLASS_THRESHOLDS = { inaccuracy: 5, mistake: 10, blunder: 15 } as const;

export const MOVE_SYMBOLS: Partial<Record<MoveClass, string>> = { inaccuracy: "?!", mistake: "?", blunder: "??" };

export function whiteWinChance(position: Pick<ReviewPosition, "cp" | "mate" | "result">): number {
  if (position.result) return position.result === "1-0" ? 100 : position.result === "0-1" ? 0 : 50;
  const cp = position.mate !== null ? Math.sign(position.mate) * CP_CEILING : Math.max(-CP_CEILING, Math.min(CP_CEILING, position.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** Lichess move accuracy, including its +1 allowance for imperfect analysis. */
export function moveAccuracy(winBefore: number, winAfter: number): number {
  if (winAfter >= winBefore) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * (winBefore - winAfter)) - 3.166924740191411 + 1;
  return Math.max(0, Math.min(100, raw));
}

export function classifyMove(winBefore: number, winAfter: number, playedBest: boolean): MoveClass {
  if (playedBest) return "best";
  const loss = winBefore - winAfter;
  if (loss >= CLASS_THRESHOLDS.blunder) return "blunder";
  if (loss >= CLASS_THRESHOLDS.mistake) return "mistake";
  if (loss >= CLASS_THRESHOLDS.inaccuracy) return "inaccuracy";
  return "good";
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

function stdDev(values: number[]): number {
  const average = mean(values);
  return Math.sqrt(mean(values.map((value) => (value - average) ** 2)));
}

/**
 * Lichess game accuracy: the average of a volatility-weighted mean and the harmonic mean of the move
 * accuracies. Moves made in sharp phases (large win-percentage swings nearby) weigh more.
 */
export function gameAccuracy(winSeries: number[], colors: Color[]): Record<Color, number | null> {
  const result: Record<Color, number | null> = { white: null, black: null };
  const moveCount = winSeries.length - 1;
  if (moveCount < 1) return result;

  const windowSize = Math.max(2, Math.min(8, Math.floor(winSeries.length / 10)));
  const head = winSeries.slice(0, windowSize);
  const windows: number[][] = Array.from({ length: Math.max(0, windowSize - 2) }, () => head);
  for (let start = 0; start + windowSize <= winSeries.length; start += 1) windows.push(winSeries.slice(start, start + windowSize));
  const weights = windows.map((window) => Math.max(0.5, Math.min(12, stdDev(window))));

  for (const color of ["white", "black"] as const) {
    const entries: { accuracy: number; weight: number }[] = [];
    for (let i = 0; i < moveCount; i += 1) {
      if (colors[i] !== color) continue;
      const before = winSeries[i]!;
      const after = winSeries[i + 1]!;
      const accuracy = color === "white" ? moveAccuracy(before, after) : moveAccuracy(100 - before, 100 - after);
      entries.push({ accuracy, weight: weights[i] ?? 0.5 });
    }
    if (entries.length === 0) continue;
    const totalWeight = entries.reduce((sum, entry) => sum + entry.weight, 0);
    const weighted = entries.reduce((sum, entry) => sum + entry.accuracy * entry.weight, 0) / totalWeight;
    const harmonic = entries.length / entries.reduce((sum, entry) => sum + 1 / entry.accuracy, 0);
    result[color] = (weighted + harmonic) / 2;
  }
  return result;
}

/** Number of leading positions of a saved review that still match the game line. */
export function validPositions(review: StoredReview | undefined, line: Pick<GameState, "moves">): number {
  if (!review) return 0;
  let shared = 0;
  while (shared < review.moves.length && shared < line.moves.length && review.moves[shared] === line.moves[shared]) shared += 1;
  return Math.min(review.positions.length, shared + 1);
}

function sanFrom(fen: string, uci: string | null): string | null {
  if (!uci) return null;
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san;
  } catch {
    return null;
  }
}

const emptyCounts = (): Record<MoveClass, number> => ({ best: 0, good: 0, inaccuracy: 0, mistake: 0, blunder: 0 });

/** Classify every move covered by the saved review. Returns null when there is nothing to report yet. */
export function buildReport(line: GameState, review: StoredReview | undefined): ReviewReport | null {
  const count = validPositions(review, line);
  if (!review || count < 2) return null;
  const positions = review.positions.slice(0, count);
  const winSeries = positions.map(whiteWinChance);
  const moves: ReviewedMove[] = [];
  const counts = { white: emptyCounts(), black: emptyCounts() };

  for (let i = 0; i + 1 < positions.length; i += 1) {
    const record = line.history[i]!;
    const fenBefore = i === 0 ? line.initial_fen : line.history[i - 1]!.fen;
    const white = record.color === "white";
    const winBefore = white ? winSeries[i]! : 100 - winSeries[i]!;
    const winAfter = white ? winSeries[i + 1]! : 100 - winSeries[i + 1]!;
    const best = positions[i]!.best;
    const classification = classifyMove(winBefore, winAfter, best === record.uci);
    counts[record.color][classification] += 1;
    moves.push({
      ply: record.ply,
      moveNumber: Number.parseInt(fenBefore.split(" ")[5] ?? "1", 10) || 1,
      san: record.san,
      uci: record.uci,
      color: record.color,
      classification,
      accuracy: moveAccuracy(winBefore, winAfter),
      winBefore,
      winAfter,
      best,
      bestSan: sanFrom(fenBefore, best),
    });
  }

  return {
    moves,
    reviewedPlies: moves.length,
    totalPlies: line.ply,
    winSeries,
    accuracy: gameAccuracy(winSeries, moves.map((move) => move.color)),
    counts,
  };
}

export interface RunReviewOptions {
  engine: UciEngine;
  timeLimit: number;
  signal?: AbortSignal;
  /** Called after each analysed position with the review so far. */
  onProgress?: (review: StoredReview, done: number, total: number) => void;
}

/**
 * Analyse every position of the line that the saved review doesn't already cover (with the same time
 * per position). When aborted, resolves with the positions finished so far instead of rejecting.
 */
export async function runReview(line: GameState, existing: StoredReview | undefined, options: RunReviewOptions): Promise<StoredReview> {
  const { engine, timeLimit, signal, onProgress } = options;
  const reusable = existing && existing.time_limit === timeLimit ? validPositions(existing, line) : 0;
  const review: StoredReview = {
    version: 1,
    time_limit: timeLimit,
    moves: [...line.moves],
    positions: existing ? existing.positions.slice(0, reusable) : [],
  };
  const total = line.ply + 1;

  for (let i = review.positions.length; i < total; i += 1) {
    if (signal?.aborted) break;
    const fen = i === 0 ? line.initial_fen : line.history[i - 1]!.fen;
    if (i === line.ply && line.status.is_game_over) {
      const result = line.status.result as NonNullable<ReviewPosition["result"]>;
      review.positions.push({ cp: null, mate: null, best: null, depth: null, result });
    } else {
      try {
        const search = await engine.analyse({
          initialFen: line.initial_fen,
          moves: line.moves.slice(0, i),
          timeLimit,
          depth: null,
          multipv: 1,
          signal,
        });
        if (signal?.aborted) break;
        const analysis = buildEngineAnalysis(fen, search.lines, "Stockfish", 0);
        if (!analysis) throw new Error(`The engine returned no evaluation for position ${i}.`);
        review.positions.push({
          cp: analysis.evaluation.cp,
          mate: analysis.evaluation.mate,
          best: analysis.candidates[0]?.uci ?? null,
          depth: analysis.depth,
        });
      } catch (error) {
        if (error instanceof SearchCancelledError || signal?.aborted) break;
        throw error;
      }
    }
    onProgress?.(review, review.positions.length, total);
  }
  return review;
}

/** Basic shape check for reviews read from storage or a backup file. */
export function isStoredReview(value: unknown): value is StoredReview {
  const review = value as StoredReview | null;
  const isNumberOrNull = (x: unknown) => x === null || (typeof x === "number" && Number.isFinite(x));
  return (
    !!review &&
    review.version === 1 &&
    typeof review.time_limit === "number" &&
    Array.isArray(review.moves) &&
    review.moves.every((move) => typeof move === "string") &&
    Array.isArray(review.positions) &&
    review.positions.length <= review.moves.length + 1 &&
    review.positions.every(
      (p) =>
        !!p &&
        isNumberOrNull(p.cp) &&
        isNumberOrNull(p.mate) &&
        isNumberOrNull(p.depth) &&
        (p.best === null || typeof p.best === "string") &&
        (p.result === undefined || ["1-0", "0-1", "1/2-1/2"].includes(p.result)),
    )
  );
}
