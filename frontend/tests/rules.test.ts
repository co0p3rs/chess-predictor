import { describe, expect, it } from "vitest";
import {
  applyMove,
  ChessRuleError,
  exportPgn,
  gameState,
  importFen,
  importPgn,
  replayLine,
  START_FEN,
  undoMove,
} from "../src/chess/rules";
import { parseBoard, squareIndex } from "../src/chess/board";

const FOOLS_MATE = ["f2f3", "e7e5", "g2g4", "d8h4"];
const STALEMATE_FEN = "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1";
const PROMOTION_FEN = "8/P7/8/8/8/8/8/k6K w - - 0 1";
const TWO_KNIGHTS_FEN = "4k3/8/8/8/8/8/8/N1N1K3 w - - 0 1";

const line = (moves: string[] = [], fen = START_FEN) => ({ initial_fen: fen, moves });

function ruleError(action: () => unknown): ChessRuleError {
  try {
    action();
  } catch (error) {
    if (error instanceof ChessRuleError) return error;
    throw error;
  }
  throw new Error("Expected a ChessRuleError");
}

const pieceAt = (fen: string, square: string) => parseBoard(fen)[squareIndex(square)];

describe("moves", () => {
  it("accepts SAN and UCI", () => {
    let state = applyMove(line(), "e4");
    state = applyMove(state, "e7e5");
    state = applyMove(state, "Nf3");
    expect(state.moves).toEqual(["e2e4", "e7e5", "g1f3"]);
    expect(state.turn).toBe("black");
  });

  it.each(["e2e5", "Ke2", "Nf6", "e1g1"])("rejects illegal move %s", (move) => {
    expect(ruleError(() => applyMove(line(), move)).code).toBe("illegal_move");
  });

  it.each(["zz", "e9", "Xe4", "0000", "--"])("rejects unparseable move %s", (move) => {
    expect(["invalid_move", "illegal_move"]).toContain(ruleError(() => applyMove(line(), move)).code);
  });

  it("rejects ambiguous SAN but accepts disambiguated SAN", () => {
    expect(ruleError(() => applyMove(line([], TWO_KNIGHTS_FEN), "Nb3")).code).toBe("ambiguous_move");
    expect(applyMove(line([], TWO_KNIGHTS_FEN), "Nab3").moves).toEqual(["a1b3"]);
  });

  it("rejects moves after the game is over", () => {
    const error = ruleError(() => applyMove(line(FOOLS_MATE), "a2a3"));
    expect(error.code).toBe("illegal_move");
    expect(error.message).toMatch(/over/);
  });

  it("reports the failing ply when replaying", () => {
    const error = ruleError(() => replayLine(START_FEN, ["e2e4", "e7e5", "e4e5"]));
    expect(error.code).toBe("illegal_move");
    expect(error.details.ply).toBe(3);
  });

  it("requires UCI in stored move lists", () => {
    expect(ruleError(() => replayLine(START_FEN, ["e4"])).code).toBe("invalid_move");
  });
});

describe("undo and state", () => {
  it("undoes the last move", () => {
    expect(undoMove(line())).toBeNull();
    const state = undoMove(line(["e2e4", "e7e5"]));
    expect(state?.moves).toEqual(["e2e4"]);
    expect(state?.turn).toBe("black");
  });

  it("restores castling rights on undo", () => {
    const moves = ["e2e4", "e7e5", "g1f3", "b8c6", "f1c4", "g8f6"];
    const before = gameState(line(moves)).fen;
    const castled = applyMove(line(moves), "O-O");
    expect(undoMove(castled)?.fen).toBe(before);
  });

  it("returns detached snapshots", () => {
    const first = applyMove(line(), "e4");
    const second = applyMove(first, "e5");
    expect(first.moves).toEqual(["e2e4"]);
    expect(first.ply).toBe(1);
    expect(second.ply).toBe(2);
  });

  it("builds history, captures and material", () => {
    const state = gameState(line(["e2e4", "d7d5", "e4d5"]));
    expect(state.history.map((m) => m.san)).toEqual(["e4", "d5", "exd5"]);
    expect(state.history[2]?.is_capture).toBe(true);
    expect(state.history[1]?.color).toBe("black");
    expect(state.last_move).toBe("e4d5");
    expect(state.captured.by_white).toEqual(["p"]);
    expect(state.captured.by_black).toEqual([]);
    expect(state.material.balance).toBe(1);
    expect(state.legal_moves).toContain("d8d5");
  });
});

describe("terminal positions", () => {
  it("detects checkmate", () => {
    const { status, legal_moves } = gameState(line(FOOLS_MATE));
    expect(status.is_checkmate).toBe(true);
    expect(status.is_game_over).toBe(true);
    expect(status.result).toBe("0-1");
    expect(status.winner).toBe("black");
    expect(legal_moves).toEqual([]);
  });

  it("detects stalemate", () => {
    const { status } = gameState(line([], STALEMATE_FEN));
    expect(status.is_stalemate).toBe(true);
    expect(status.is_check).toBe(false);
    expect(status.result).toBe("1/2-1/2");
    expect(status.termination).toBe("stalemate");
  });

  it("detects insufficient material", () => {
    const { status } = gameState(line([], "8/8/8/8/8/k7/8/K7 w - - 0 1"));
    expect(status.is_insufficient_material).toBe(true);
    expect(status.is_game_over).toBe(true);
  });

  it("treats threefold repetition as claimable, fivefold as automatic", () => {
    const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    const threefold = gameState(line([...cycle, ...cycle])).status;
    expect(threefold.can_claim_threefold_repetition).toBe(true);
    expect(threefold.is_game_over).toBe(false);

    const fivefold = gameState(line([...cycle, ...cycle, ...cycle, ...cycle])).status;
    expect(fivefold.is_fivefold_repetition).toBe(true);
    expect(fivefold.termination).toBe("fivefold_repetition");
    expect(ruleError(() => applyMove(line([...cycle, ...cycle, ...cycle, ...cycle]), "e2e4")).message).toMatch(/over/);
  });

  it("applies the fifty- and seventy-five-move rules", () => {
    expect(gameState(line([], "4k3/8/8/8/8/8/8/R3K3 w - - 100 80")).status.can_claim_fifty_moves).toBe(true);
    const seventyFive = gameState(line([], "4k3/8/8/8/8/8/8/R3K3 w - - 150 100")).status;
    expect(seventyFive.is_seventyfive_moves).toBe(true);
    expect(seventyFive.is_game_over).toBe(true);
  });

  it("detects check", () => {
    const state = gameState(line(["e2e4", "f7f6", "d1h5"]));
    expect(state.status.is_check).toBe(true);
    expect(state.history[2]?.san).toBe("Qh5+");
  });
});

describe("special moves", () => {
  it("promotes", () => {
    const state = applyMove(line([], PROMOTION_FEN), "a7a8q");
    expect(pieceAt(state.fen, "a8")).toEqual({ type: "q", color: "w" });
  });

  it("underpromotes in SAN", () => {
    expect(applyMove(line([], PROMOTION_FEN), "a8=N").history[0]?.san).toBe("a8=N");
  });

  it("requires a promotion piece in UCI", () => {
    expect(ruleError(() => applyMove(line([], PROMOTION_FEN), "a7a8")).message).toMatch(/promotion/);
  });

  it("castles on both sides", () => {
    const fen = "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1";
    const state = applyMove(applyMove(line([], fen), "e1g1"), "O-O-O");
    expect(pieceAt(state.fen, "g1")).toEqual({ type: "k", color: "w" });
    expect(pieceAt(state.fen, "f1")).toEqual({ type: "r", color: "w" });
    expect(pieceAt(state.fen, "c8")).toEqual({ type: "k", color: "b" });
    expect(state.history.map((m) => m.san)).toEqual(["O-O", "O-O-O"]);
  });

  it("forbids castling through check", () => {
    expect(ruleError(() => applyMove(line([], "4k3/8/8/8/8/8/5r2/4K2R w K - 0 1"), "O-O")).code).toBe("illegal_move");
  });

  it("captures en passant", () => {
    const state = applyMove(line(["e2e4", "a7a6", "e4e5", "d7d5"]), "exd6");
    expect(pieceAt(state.fen, "d5")).toBeNull();
    expect(pieceAt(state.fen, "d6")).toEqual({ type: "p", color: "w" });
    expect(state.history[state.history.length - 1]?.is_capture).toBe(true);
  });
});

describe("FEN and PGN", () => {
  it("round-trips a FEN", () => {
    const fen = "r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3";
    expect(importFen(fen).state.fen).toBe(fen);
  });

  it.each([
    "not a fen",
    "8/8/8/8/8/8/8/8 w - - 0 1",
    "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1",
    "4k3/8/8/8/8/8/8/4K2R b K - 0 1 extra",
    "4k3/8/8/8/8/8/8/4R1K1 w - - 0 1",
    "4k3/8/8/8/8/8/8/4K3 w K - 0 1",
    "P3k3/8/8/8/8/8/8/4K3 w - - 0 1",
  ])("rejects invalid FEN %s", (fen) => {
    expect(ruleError(() => importFen(fen)).code).toBe("invalid_fen");
  });

  it("accepts a FEN without move counters", () => {
    expect(importFen("4k3/8/8/8/8/8/8/R3K3 w - -").state.fen).toBe("4k3/8/8/8/8/8/8/R3K3 w - - 0 1");
  });

  it("round-trips a PGN with player names", () => {
    const moves = ["e2e4", "c7c5", "g1f3", "d7d6"];
    const pgn = exportPgn(line(moves), { white: "Alice", black: "Bob" });
    expect(pgn).toContain('[White "Alice"]');
    expect(pgn).toContain("1. e4 c5 2. Nf3 d6");
    const restored = importPgn(pgn);
    expect(restored.state.moves).toEqual(moves);
    expect(restored.headers.Black).toBe("Bob");
  });

  it("round-trips a PGN with a custom start position", () => {
    const state = applyMove(line([], PROMOTION_FEN), "a8=Q");
    const restored = importPgn(state.pgn);
    expect(restored.state.initial_fen).toBe(PROMOTION_FEN);
    expect(restored.state.moves).toEqual(["a7a8q"]);
  });

  it("ignores comments and variations", () => {
    const pgn = '[Event "Test"]\n\n1. e4 {best by test} e5 (1... c5 2. Nf3) 2. Nf3 Nc6 *';
    const { state, headers } = importPgn(pgn);
    expect(state.moves).toEqual(["e2e4", "e7e5", "g1f3", "b8c6"]);
    expect(headers.Event).toBe("Test");
  });

  it.each(["", "1. e4 e5 2. Ke3 Ke6 3. Qh8 *", "1. e4 -- 2. d4 *"])("rejects invalid PGN %j", (pgn) => {
    expect(ruleError(() => importPgn(pgn)).code).toBe("invalid_pgn");
  });
});
