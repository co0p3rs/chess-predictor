/**
 * Rule-based tactical inspection of a single position.
 *
 * Facts derived directly from the rules (legal captures, checks, mate in one, absolute pins) are reported as
 * "certain". Material judgements rely on static exchange evaluation (SEE), which ignores pins against
 * non-king pieces, discovered attacks, zwischenzugs and promotions, so they are reported as "heuristic".
 */
import { Chess } from "chess.js";
import type {
  CaptureOption,
  CheckOption,
  Fork,
  PieceStatus,
  Pin,
  TacticalFinding,
  TacticalReport,
} from "../types/chess";
import {
  attackers,
  attacksFrom,
  kingSquare,
  opposite,
  parseBoard,
  pieceSymbol,
  pinOf,
  squareIndex,
  squareName,
  type Board,
  type PieceType,
  type Side,
} from "./board";
import { colorName, material, PIECE_NAMES, PIECE_VALUES, sideLabel } from "./rules";

const KING_EXCHANGE_VALUE = 1000;
const MAX_FORK_OPPORTUNITIES = 5;

const value = (type: PieceType) => (type === "k" ? KING_EXCHANGE_VALUE : PIECE_VALUES[type]);
const names = (squares: number[]) => squares.map(squareName);
const pawns = (amount: number) => `${amount} pawn${amount !== 1 ? "s" : ""}`;

function leastValuableAttacker(board: Board, side: Side, target: number): number | null {
  let best: number | null = null;
  let bestValue = KING_EXCHANGE_VALUE + 1;
  for (const square of attackers(board, side, target)) {
    const pin = pinOf(board, square);
    if (pin && !pin.ray.has(target)) continue;
    const piece = board[square];
    if (!piece) continue;
    const pieceValue = value(piece.type);
    if (pieceValue < bestValue) {
      best = square;
      bestValue = pieceValue;
    }
  }
  return best;
}

/**
 * Material balance for `attacker` after the best capture sequence on `target`.
 *
 * The first capture is forced; afterwards each side may stop when continuing would lose material.
 * Pieces are removed from the board as they capture, so x-ray attackers behind them join in.
 * Returns 0 when the square holds no enemy piece or nothing can capture it.
 */
export function staticExchange(board: Board, target: number, attacker: Side): number {
  const victim = board[target];
  if (!victim || victim.color === attacker) return 0;
  const replay = [...board];
  let from = leastValuableAttacker(replay, attacker, target);
  if (from === null) return 0;

  const gain = [value(victim.type)];
  let side = attacker;
  while (from !== null) {
    const piece = replay[from];
    if (!piece) break;
    // The classic alpha-beta style cut-off is omitted: it preserves the sign of the result but not its
    // magnitude, which is reported to the user.
    gain.push(value(piece.type) - (gain[gain.length - 1] ?? 0));
    replay[from] = null;
    replay[target] = piece;
    side = opposite(side);
    from = leastValuableAttacker(replay, side, target);
  }
  for (let depth = gain.length - 2; depth > 0; depth -= 1) {
    gain[depth - 1] = -Math.max(-(gain[depth - 1] ?? 0), gain[depth] ?? 0);
  }
  return gain[0] ?? 0;
}

/** Enemy pieces attacked from `square` that are worth more than the attacker, undefended, or the king. */
function forkTargets(board: Board, square: number): number[] {
  const piece = board[square];
  if (!piece) return [];
  const attackerValue = value(piece.type);
  return attacksFrom(board, square).filter((target) => {
    const victim = board[target];
    if (!victim || victim.color === piece.color) return false;
    return victim.type === "k" || value(victim.type) > attackerValue || attackers(board, victim.color, target).length === 0;
  });
}

function pieceStatus(board: Board, square: number, exchange: number | null): PieceStatus {
  const piece = board[square]!;
  return {
    square: squareName(square),
    piece: pieceSymbol(piece),
    color: colorName(piece.color),
    attackers: names(attackers(board, opposite(piece.color), square)),
    defenders: names(attackers(board, piece.color, square)),
    exchange_value: exchange,
  };
}

function findPins(board: Board): Pin[] {
  const pins: Pin[] = [];
  for (const side of ["w", "b"] as const) {
    const king = kingSquare(board, side);
    if (king === null) continue;
    board.forEach((piece, square) => {
      if (!piece || piece.color !== side || piece.type === "k") return;
      const pin = pinOf(board, square);
      const pinner = pin ? board[pin.pinner] : null;
      if (!pin || !pinner) return;
      pins.push({
        pinned_square: squareName(square),
        pinned_piece: pieceSymbol(piece),
        pinner_square: squareName(pin.pinner),
        pinner_piece: pieceSymbol(pinner),
        king_square: squareName(king),
        color: colorName(side),
      });
    });
  }
  return pins;
}

function materialSummary(board: Board): TacticalReport["material"] {
  const summary = material(board);
  const description =
    summary.balance === 0
      ? "Material is level."
      : `${summary.balance > 0 ? "White" : "Black"} is up ${pawns(Math.abs(summary.balance))} of material.`;
  return { ...summary, description };
}

function mateThreats(fen: string): string[] {
  const passed = new Chess(fen);
  try {
    passed.move("--");
  } catch {
    return [];
  }
  return passed
    .moves({ verbose: true })
    .filter((move) => move.san.endsWith("#"))
    .map((move) => move.san);
}

export function analyseTactics(fen: string): TacticalReport {
  const chess = new Chess(fen);
  const board = parseBoard(fen);
  const stm = chess.turn();

  const attacked: PieceStatus[] = [];
  const undefended: PieceStatus[] = [];
  const hanging: PieceStatus[] = [];
  board.forEach((piece, square) => {
    if (!piece || piece.type === "k") return;
    const enemy = opposite(piece.color);
    const isAttacked = attackers(board, enemy, square).length > 0;
    const isDefended = attackers(board, piece.color, square).length > 0;
    const exchange = isAttacked ? staticExchange(board, square, enemy) : null;
    const status = pieceStatus(board, square, exchange);
    if (isAttacked) {
      attacked.push(status);
      if (exchange !== null && exchange > 0) hanging.push(status);
    }
    if (!isDefended) undefended.push(status);
  });

  const captures: CaptureOption[] = [];
  const checks: CheckOption[] = [];
  const mateInOne: { san: string; uci: string }[] = [];
  const forkOptions: { weight: number; fork: Fork; uci: string }[] = [];
  for (const move of chess.moves({ verbose: true })) {
    const after = parseBoard(move.after);
    const to = squareIndex(move.to);
    const isMate = move.san.endsWith("#");
    if (move.san.endsWith("+") || isMate) {
      checks.push({ uci: move.lan, san: move.san, is_mate: isMate });
      if (isMate) mateInOne.push({ san: move.san, uci: move.lan });
    }

    const recapture = Math.max(0, staticExchange(after, to, opposite(stm)));
    if (move.captured) {
      let gained = PIECE_VALUES[move.captured];
      if (move.promotion) gained += PIECE_VALUES[move.promotion] - PIECE_VALUES.p;
      const net = gained - recapture;
      captures.push({
        uci: move.lan,
        san: move.san,
        captured: stm === "w" ? move.captured : move.captured.toUpperCase(),
        exchange_value: net,
        verdict: net > 0 ? "winning" : net === 0 ? "equal" : "losing",
      });
    }

    const targets = forkTargets(after, to);
    const mover = after[to];
    if (targets.length >= 2 && recapture <= 0 && !isMate && mover) {
      forkOptions.push({
        weight: targets.reduce((sum, target) => sum + value(after[target]?.type ?? "p"), 0),
        fork: {
          square: move.to,
          piece: pieceSymbol(mover),
          color: colorName(stm),
          targets: names(targets),
          move_san: move.san,
        },
        uci: move.lan,
      });
    }
  }
  captures.sort((a, b) => b.exchange_value - a.exchange_value);
  forkOptions.sort((a, b) => b.weight - a.weight);
  const topForkOptions = forkOptions.slice(0, MAX_FORK_OPPORTUNITIES);

  const threats = chess.inCheck() ? [] : mateThreats(fen);

  const forks: Fork[] = [];
  board.forEach((piece, square) => {
    if (!piece) return;
    const targets = forkTargets(board, square);
    if (targets.length >= 2) {
      forks.push({ square: squareName(square), piece: pieceSymbol(piece), color: colorName(piece.color), targets: names(targets), move_san: null });
    }
  });

  const pins = findPins(board);
  const findings = buildFindings({
    chess,
    board,
    stm,
    hanging,
    attacked,
    captures,
    mateInOne,
    mateThreats: threats,
    forks,
    forkOptions: topForkOptions,
    pins,
  });

  return {
    side_to_move: colorName(stm),
    material: materialSummary(board),
    attacked,
    undefended,
    hanging,
    captures,
    checks,
    mate_in_one: mateInOne.map((mate) => mate.san),
    mate_threats: threats,
    forks,
    fork_opportunities: topForkOptions.map((option) => option.fork),
    pins,
    findings,
  };
}

function join(items: string[]): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** 'Nf3' for pieces, 'e4' for pawns. */
function shortLabel(symbol: string, square: string): string {
  const letter = symbol.toUpperCase();
  return `${letter === "P" ? "" : letter}${square}`;
}

/** E.g. 'the black knight on f6'. */
export function describePiece(symbol: string, square: string): string {
  const color = symbol === symbol.toUpperCase() ? "white" : "black";
  return `the ${color} ${PIECE_NAMES[symbol.toLowerCase() as PieceType]} on ${square}`;
}

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function finding(partial: Omit<TacticalFinding, "move" | "engine_verdict"> & { move?: string | null }): TacticalFinding {
  return { move: null, engine_verdict: null, ...partial };
}

interface FindingInput {
  chess: Chess;
  board: Board;
  stm: Side;
  hanging: PieceStatus[];
  attacked: PieceStatus[];
  captures: CaptureOption[];
  mateInOne: { san: string; uci: string }[];
  mateThreats: string[];
  forks: Fork[];
  forkOptions: { fork: Fork; uci: string }[];
  pins: Pin[];
}

function buildFindings(input: FindingInput): TacticalFinding[] {
  const { chess, board, stm } = input;
  const us = sideLabel(stm);
  const them = sideLabel(opposite(stm));
  const stmColor = colorName(stm);
  const findings: TacticalFinding[] = [];

  for (const { san, uci } of input.mateInOne) {
    findings.push(
      finding({
        kind: "mate_in_one",
        tone: "opportunity",
        certainty: "certain",
        squares: [uci.slice(2, 4)],
        message: `${us} can deliver checkmate immediately with ${san}.`,
        move: uci,
      }),
    );
  }

  if (chess.inCheck()) {
    const king = kingSquare(board, stm);
    const checkers = king === null ? [] : names(attackers(board, opposite(stm), king));
    findings.push(
      finding({
        kind: "in_check",
        tone: "threat",
        certainty: "certain",
        squares: king === null ? checkers : [squareName(king), ...checkers],
        message: `${us} is in check and must respond to it.`,
      }),
    );
  }

  if (input.mateThreats.length > 0) {
    findings.push(
      finding({
        kind: "mate_threat",
        tone: "threat",
        certainty: "certain",
        squares: [],
        message: `${them} threatens checkmate in one (${input.mateThreats.slice(0, 3).join(", ")}) if ${us} does not prevent it.`,
      }),
    );
  }

  const hangingEnemy = new Set<string>();
  for (const status of input.hanging) {
    const amount = status.exchange_value ?? 0;
    const phrase = capitalize(describePiece(status.piece, status.square));
    const from = join(status.attackers);
    if (status.color !== stmColor) {
      hangingEnemy.add(status.square);
      const best = input.captures.find((capture) => capture.uci.slice(2, 4) === status.square);
      findings.push(
        finding({
          kind: "hanging_piece",
          tone: "opportunity",
          certainty: "heuristic",
          squares: [status.square, ...status.attackers],
          message: `${phrase} is attacked from ${from} and not adequately defended. A simple exchange count suggests ${us} can win about ${pawns(amount)}.`,
          move: best?.uci ?? null,
        }),
      );
    } else {
      findings.push(
        finding({
          kind: "hanging_piece",
          tone: "threat",
          certainty: "heuristic",
          squares: [status.square, ...status.attackers],
          message: `${phrase} is attacked from ${from} and insufficiently defended. If ${us} ignores it, ${them} could win about ${pawns(amount)}.`,
        }),
      );
    }
  }

  for (const { fork, uci } of input.forkOptions) {
    findings.push(
      finding({
        kind: "fork_opportunity",
        tone: "opportunity",
        certainty: "heuristic",
        squares: [fork.square, ...fork.targets],
        message: `${fork.move_san} puts the ${PIECE_NAMES[fork.piece.toLowerCase() as PieceType]} on ${fork.square} where it attacks ${join(fork.targets)} at once (possible fork).`,
        move: uci,
      }),
    );
  }

  for (const fork of input.forks) {
    const mine = fork.color === stmColor;
    findings.push(
      finding({
        kind: "fork",
        tone: mine ? "opportunity" : "threat",
        certainty: "heuristic",
        squares: [fork.square, ...fork.targets],
        message:
          `${capitalize(describePiece(fork.piece, fork.square))} attacks ${join(fork.targets)} simultaneously.` +
          (mine ? "" : ` ${us} may not be able to save both.`),
      }),
    );
  }

  for (const pin of input.pins) {
    const mine = pin.color === stmColor;
    findings.push(
      finding({
        kind: "pin",
        tone: mine ? "threat" : "opportunity",
        certainty: "certain",
        squares: [pin.pinned_square, pin.pinner_square, pin.king_square],
        message: `${capitalize(describePiece(pin.pinned_piece, pin.pinned_square))} is pinned to its king by ${describePiece(pin.pinner_piece, pin.pinner_square)} and may only move along the pin line.`,
      }),
    );
  }

  for (const capture of input.captures) {
    if (capture.verdict !== "winning" || hangingEnemy.has(capture.uci.slice(2, 4))) continue;
    findings.push(
      finding({
        kind: "winning_capture",
        tone: "opportunity",
        certainty: "heuristic",
        squares: [capture.uci.slice(0, 2), capture.uci.slice(2, 4)],
        message: `${capture.san} appears to win material (exchange estimate +${capture.exchange_value}).`,
        move: capture.uci,
      }),
    );
  }

  const defended = input.attacked.filter((status) => (status.exchange_value ?? 0) <= 0);
  if (defended.length > 0) {
    findings.push(
      finding({
        kind: "attacked_defended",
        tone: "info",
        certainty: "heuristic",
        squares: defended.map((status) => status.square),
        message: `Attacked but adequately defended: ${defended
          .slice(0, 6)
          .map((status) => shortLabel(status.piece, status.square))
          .join(", ")}. Capturing these does not win material by a simple exchange count.`,
      }),
    );
  }
  return findings;
}
