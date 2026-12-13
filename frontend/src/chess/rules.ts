import { Chess, DEFAULT_POSITION, validateFen, type Move } from "chess.js";
import type { Color, GameState, GameStatus, ImportResult, Material, MoveRecord, PositionRequest } from "../types/chess";
import { attackers, kingSquare, opposite, parseBoard, squareIndex, type Board, type PieceType, type Side } from "./board";

export const START_FEN = DEFAULT_POSITION;
export const MAX_PLIES = 2000;

export type RuleErrorCode = "invalid_fen" | "invalid_pgn" | "invalid_move" | "illegal_move" | "ambiguous_move";

export class ChessRuleError extends Error {
  readonly code: RuleErrorCode;
  readonly details: Record<string, unknown>;

  constructor(code: RuleErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = "ChessRuleError";
    this.code = code;
    this.details = details;
  }
}

export const PIECE_VALUES: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
export const PIECE_NAMES: Record<PieceType, string> = {
  p: "pawn",
  n: "knight",
  b: "bishop",
  r: "rook",
  q: "queen",
  k: "king",
};
const STARTING_COUNTS: [PieceType, number][] = [["p", 8], ["n", 2], ["b", 2], ["r", 2], ["q", 1]];

const UCI_PATTERN = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const SAN_PATTERN = /^(?:O-O(?:-O)?|[NBRQK]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBNqrbn])?)[+#]?[!?]*$/;
const NULL_MOVE_TOKENS = new Set(["--", "0000", "Z0", "z0", "@@@@", "null"]);

export const colorName = (side: Side): Color => (side === "w" ? "white" : "black");
export const sideLabel = (side: Side): string => (side === "w" ? "White" : "Black");

/** Placement, side to move, castling rights and (legal) en-passant square: what defines a repetition. */
export function positionKey(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

export function materialCount(board: Board, side: Side): number {
  return board.reduce((sum, piece) => (piece && piece.color === side ? sum + PIECE_VALUES[piece.type] : sum), 0);
}

export function material(board: Board): Material {
  const white = materialCount(board, "w");
  const black = materialCount(board, "b");
  return { white, black, balance: white - black };
}

/**
 * Pieces of `side` missing relative to the standard starting set. Promotions can leave a side with more
 * pieces than it started with; those counts are clamped, so this is approximate for arbitrary FENs.
 */
export function capturedSymbols(board: Board, side: Side): string[] {
  const symbols: string[] = [];
  for (const [type, start] of STARTING_COUNTS) {
    const present = board.filter((piece) => piece?.type === type && piece.color === side).length;
    const symbol = side === "w" ? type.toUpperCase() : type;
    for (let i = present; i < start; i += 1) symbols.push(symbol);
  }
  return symbols;
}

function normalizeFen(fen: string): string {
  const fields = fen.trim().split(/\s+/);
  if (fields.length === 4) fields.push("0", "1");
  else if (fields.length === 5) fields.push("1");
  return fields.join(" ");
}

function positionProblems(fen: string): string[] {
  const [, turnField, castling = "-", ep = "-"] = fen.split(" ");
  const board = parseBoard(fen);
  const problems: string[] = [];
  const count = (side: Side, type?: PieceType) =>
    board.filter((piece) => piece && piece.color === side && (!type || piece.type === type)).length;

  for (const side of ["w", "b"] as const) {
    const label = colorName(side);
    const kings = count(side, "k");
    if (kings === 0) problems.push(`no ${label} king`);
    if (kings > 1) problems.push(`too many ${label} kings`);
    if (count(side) > 16) problems.push(`too many ${label} pieces`);
    if (count(side, "p") > 8) problems.push(`too many ${label} pawns`);
  }
  if (board.some((piece, index) => piece?.type === "p" && (index < 8 || index >= 56))) {
    problems.push("pawns on backrank");
  }

  const turn = turnField as Side;
  const waiting = kingSquare(board, opposite(turn));
  if (waiting !== null && count(opposite(turn), "k") === 1 && attackers(board, turn, waiting).length > 0) {
    problems.push("opposite check");
  }

  const castlingNeeds: Record<string, [string, string, Side]> = {
    K: ["e1", "h1", "w"],
    Q: ["e1", "a1", "w"],
    k: ["e8", "h8", "b"],
    q: ["e8", "a8", "b"],
  };
  for (const flag of castling === "-" ? [] : castling) {
    const need = castlingNeeds[flag];
    if (!need) continue;
    const [king, rook, side] = need;
    const kingPiece = board[squareIndex(king)];
    const rookPiece = board[squareIndex(rook)];
    if (kingPiece?.type !== "k" || kingPiece.color !== side || rookPiece?.type !== "r" || rookPiece.color !== side) {
      problems.push("bad castling rights");
      break;
    }
  }

  if (ep !== "-") {
    const target = squareIndex(ep);
    const forward = turn === "w" ? 8 : -8;
    const pushedPawn = board[target - forward];
    const validRank = Math.floor(target / 8) === (turn === "w" ? 5 : 2);
    if (!validRank || board[target] || board[target + forward] || pushedPawn?.type !== "p" || pushedPawn.color === turn) {
      problems.push("invalid ep square");
    }
  }
  return problems;
}

/** Parse a FEN and reject positions that cannot arise under standard rules. */
export function parseFen(fen: string): Chess {
  const normalized = normalizeFen(fen);
  const validation = validateFen(normalized);
  if (!validation.ok) throw new ChessRuleError("invalid_fen", `Invalid FEN: ${validation.error ?? "malformed"}`);
  const problems = positionProblems(normalized);
  if (problems.length > 0) {
    throw new ChessRuleError("invalid_fen", `FEN describes an illegal position: ${problems.join(", ")}`, { problems });
  }
  return new Chess(normalized);
}

/** A replayed game line. The chess.js instance is internal to the rules and tactics modules. */
export interface Replay {
  chess: Chess;
  initialFen: string;
  history: MoveRecord[];
  /** Repetition keys for every position in the line, starting with the initial one. */
  keys: string[];
  counts: Map<string, number>;
}

function computeStatus(replay: Replay): GameStatus {
  const { chess } = replay;
  const fen = chess.fen();
  const halfmove = Number(fen.split(" ")[4] ?? 0);
  const repetitions = replay.counts.get(positionKey(fen)) ?? 1;
  const checkmate = chess.isCheckmate();
  const stalemate = chess.isStalemate();
  const insufficient = chess.isInsufficientMaterial();
  const seventyFive = halfmove >= 150 && !checkmate && !stalemate;
  const fivefold = repetitions >= 5;

  let termination: string | null = null;
  let winner: Color | null = null;
  if (checkmate) {
    termination = "checkmate";
    winner = chess.turn() === "w" ? "black" : "white";
  } else if (insufficient) termination = "insufficient_material";
  else if (stalemate) termination = "stalemate";
  else if (seventyFive) termination = "seventyfive_moves";
  else if (fivefold) termination = "fivefold_repetition";

  const over = termination !== null;
  return {
    is_check: chess.inCheck(),
    is_checkmate: checkmate,
    is_stalemate: stalemate,
    is_insufficient_material: insufficient,
    is_seventyfive_moves: seventyFive,
    is_fivefold_repetition: fivefold,
    can_claim_threefold_repetition: !over && repetitions >= 3,
    can_claim_fifty_moves: !over && halfmove >= 100,
    is_game_over: over,
    result: winner === "white" ? "1-0" : winner === "black" ? "0-1" : over ? "1/2-1/2" : "*",
    termination,
    winner,
  };
}

function stripAnnotations(san: string): string {
  return san.replace(/[+#!?]+$/, "");
}

function findMove(chess: Chess, text: string): Move {
  if (NULL_MOVE_TOKENS.has(text)) throw new ChessRuleError("invalid_move", "Null moves are not allowed");
  const legal = chess.moves({ verbose: true });

  if (UCI_PATTERN.test(text)) {
    const found = legal.find((move) => move.lan === text);
    if (found) return found;
    if (text.length === 4 && legal.some((move) => move.lan === `${text}q`)) {
      throw new ChessRuleError("illegal_move", `Move ${text} requires a promotion piece (e.g. ${text}q)`);
    }
    throw new ChessRuleError("illegal_move", `Illegal move: ${text}`);
  }

  const san = text.replace(/0/g, "O");
  if (!SAN_PATTERN.test(san)) throw new ChessRuleError("invalid_move", `Cannot parse move: ${text}`);
  const wanted = stripAnnotations(san);
  const exact = legal.find((move) => stripAnnotations(move.san) === wanted);
  if (exact) return exact;

  const parts = /^([NBRQK])([a-h])?([1-8])?x?([a-h][1-8])/.exec(wanted);
  if (parts) {
    const [, letter = "", file, rank, target] = parts;
    const matching = legal.filter(
      (move) =>
        move.piece === letter.toLowerCase() &&
        move.to === target &&
        (!file || move.from[0] === file) &&
        (!rank || move.from[1] === rank),
    );
    if (matching.length > 1) {
      throw new ChessRuleError("ambiguous_move", `Ambiguous move: ${text}; specify the origin file or rank`);
    }
    if (matching.length === 1 && matching[0]) return matching[0];
  }
  try {
    const parsed = new Chess(chess.fen()).move(wanted, { strict: false });
    const found = legal.find((move) => move.lan === parsed.lan);
    if (found) return found;
  } catch {
    // Fall through to the generic error below.
  }
  throw new ChessRuleError("illegal_move", `Illegal move: ${text}`);
}

function play(replay: Replay, text: string): void {
  if (computeStatus(replay).is_game_over) {
    throw new ChessRuleError("illegal_move", "The game is over; no further moves can be played");
  }
  if (replay.history.length >= MAX_PLIES) {
    throw new ChessRuleError("illegal_move", `Games are limited to ${MAX_PLIES} plies`);
  }
  const move = findMove(replay.chess, text.trim());
  replay.chess.move({ from: move.from, to: move.to, promotion: move.promotion });
  const fen = replay.chess.fen();
  const key = positionKey(fen);
  replay.keys.push(key);
  replay.counts.set(key, (replay.counts.get(key) ?? 0) + 1);
  replay.history.push({
    ply: replay.history.length + 1,
    uci: move.lan,
    san: move.san,
    color: colorName(move.color),
    fen,
    is_capture: move.isCapture() || move.isEnPassant(),
    is_check: replay.chess.inCheck(),
  });
}

export function replayLine(initialFen: string, moves: readonly string[]): Replay {
  const chess = parseFen(initialFen);
  const initial = chess.fen();
  const replay: Replay = {
    chess,
    initialFen: initial,
    history: [],
    keys: [positionKey(initial)],
    counts: new Map([[positionKey(initial), 1]]),
  };
  moves.forEach((move, index) => {
    const details = { ply: index + 1, move };
    if (!UCI_PATTERN.test(move)) {
      throw new ChessRuleError("invalid_move", `Move ${index + 1} ('${move}') is not valid UCI notation`, details);
    }
    try {
      play(replay, move);
    } catch (error) {
      if (error instanceof ChessRuleError && error.code === "illegal_move") {
        throw new ChessRuleError("illegal_move", `Move ${index + 1} ('${move}') is illegal in the resulting position`, details);
      }
      throw error;
    }
  });
  return replay;
}

export function statusOf(replay: Replay): GameStatus {
  return computeStatus(replay);
}

function pgnDate(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}`;
}

export interface PgnMeta {
  white?: string;
  black?: string;
  event?: string | null;
}

function toPgn(replay: Replay, status: GameStatus, meta: PgnMeta = {}): string {
  const game = new Chess();
  game.setHeader("Event", meta.event || "Analysis");
  game.setHeader("Site", "Chess Predictor");
  game.setHeader("Date", pgnDate());
  game.setHeader("Round", "-");
  game.setHeader("White", meta.white || "White");
  game.setHeader("Black", meta.black || "Black");
  game.setHeader("Result", status.result);
  game.load(replay.initialFen, { preserveHeaders: true });
  for (const record of replay.history) {
    game.move({ from: record.uci.slice(0, 2), to: record.uci.slice(2, 4), promotion: record.uci[4] });
  }
  return game.pgn();
}

export function snapshot(replay: Replay, meta?: PgnMeta): GameState {
  const { chess } = replay;
  const status = computeStatus(replay);
  const fen = chess.fen();
  const board = parseBoard(fen);
  const last = replay.history[replay.history.length - 1];
  return {
    initial_fen: replay.initialFen,
    fen,
    turn: colorName(chess.turn()),
    ply: replay.history.length,
    fullmove_number: Number(fen.split(" ")[5] ?? 1),
    moves: replay.history.map((record) => record.uci),
    history: [...replay.history],
    legal_moves: status.is_game_over ? [] : chess.moves({ verbose: true }).map((move) => move.lan),
    last_move: last?.uci ?? null,
    status,
    captured: { by_white: capturedSymbols(board, "b"), by_black: capturedSymbols(board, "w") },
    material: material(board),
    pgn: toPgn(replay, status, meta),
  };
}

export function gameState(position: PositionRequest, meta?: PgnMeta): GameState {
  return snapshot(replayLine(position.initial_fen, position.moves), meta);
}

/** Play a move given in UCI or SAN notation at the end of the line. */
export function applyMove(position: PositionRequest, move: string): GameState {
  const replay = replayLine(position.initial_fen, position.moves);
  play(replay, move);
  return snapshot(replay);
}

export function undoMove(position: PositionRequest): GameState | null {
  if (position.moves.length === 0) return null;
  return gameState({ initial_fen: position.initial_fen, moves: position.moves.slice(0, -1) });
}

export function exportPgn(position: PositionRequest, meta: PgnMeta): string {
  const replay = replayLine(position.initial_fen, position.moves);
  return toPgn(replay, computeStatus(replay), meta);
}

export function importFen(fen: string): ImportResult {
  return { state: gameState({ initial_fen: fen, moves: [] }), headers: {} };
}

export function importPgn(pgn: string): ImportResult {
  if (!pgn.trim()) throw new ChessRuleError("invalid_pgn", "No game found in PGN");
  const parser = new Chess();
  try {
    parser.loadPgn(pgn, { strict: false });
  } catch (error) {
    throw new ChessRuleError("invalid_pgn", `Could not parse PGN: ${error instanceof Error ? error.message : String(error)}`);
  }
  const headers = parser.getHeaders();
  const variant = (headers.Variant ?? "Standard").toLowerCase();
  if (!["standard", "chess", "from position"].includes(variant)) {
    throw new ChessRuleError("invalid_pgn", `Unsupported variant: ${headers.Variant}`);
  }
  const moves = parser.history({ verbose: true });
  if (moves.some((move) => move.san === "--")) throw new ChessRuleError("invalid_pgn", "PGN contains null moves");

  const initial = headers.FEN ?? START_FEN;
  try {
    return {
      state: snapshot(replayLine(initial, moves.map((move) => move.lan)), { white: headers.White, black: headers.Black, event: headers.Event }),
      headers,
    };
  } catch (error) {
    if (error instanceof ChessRuleError) throw new ChessRuleError("invalid_pgn", `Invalid PGN: ${error.message}`);
    throw error;
  }
}
