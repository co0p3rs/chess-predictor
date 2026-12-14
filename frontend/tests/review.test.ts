import { Chess } from "chess.js";
import { describe, expect, it } from "vitest";
import {
  buildReport,
  classifyMove,
  gameAccuracy,
  isStoredReview,
  moveAccuracy,
  runReview,
  validPositions,
  whiteWinChance,
  type ReviewPosition,
  type StoredReview,
} from "../src/analysis/review";
import { UciEngine } from "../src/engine/engine";
import { gameState, START_FEN } from "../src/chess/rules";
import { createBackup, parseBackup, recordFromLine } from "../src/storage/gameStore";
import { FakeTransport } from "./helpers";

const lineOf = (moves: string[]) => gameState({ initial_fen: START_FEN, moves });
const at = (cp: number, best: string | null = null): ReviewPosition => ({ cp, mate: null, best, depth: 12 });

describe("review formulas", () => {
  it("maps evaluations to White's win chance with the Lichess ceiling", () => {
    expect(whiteWinChance(at(0))).toBe(50);
    expect(whiteWinChance(at(300))).toBeCloseTo(75.11, 1);
    expect(whiteWinChance({ cp: null, mate: 3, result: undefined })).toBeCloseTo(whiteWinChance(at(1000)), 6);
    expect(whiteWinChance({ cp: null, mate: -1, result: undefined })).toBeCloseTo(100 - whiteWinChance(at(1000)), 6);
    expect(whiteWinChance(at(5000))).toBe(whiteWinChance(at(1000)));
    expect(whiteWinChance({ cp: null, mate: null, result: "0-1" })).toBe(0);
    expect(whiteWinChance({ cp: null, mate: null, result: "1/2-1/2" })).toBe(50);
  });

  it("computes move accuracy from the drop in win percentage", () => {
    expect(moveAccuracy(60, 60)).toBe(100);
    expect(moveAccuracy(60, 70)).toBe(100);
    expect(moveAccuracy(60, 50)).toBeCloseTo(64.58, 1);
    expect(moveAccuracy(100, 0)).toBe(0);
  });

  it("classifies moves by win-percentage loss", () => {
    expect(classifyMove(50, 20, true)).toBe("best");
    expect(classifyMove(50, 47, false)).toBe("good");
    expect(classifyMove(50, 45, false)).toBe("inaccuracy");
    expect(classifyMove(50, 40, false)).toBe("mistake");
    expect(classifyMove(50, 35, false)).toBe("blunder");
  });

  it("gives perfect play 100% game accuracy and penalises a blunder", () => {
    const steady = gameAccuracy([52, 52, 52, 52, 52], ["white", "black", "white", "black"]);
    expect(steady.white).toBeCloseTo(100, 6);
    expect(steady.black).toBeCloseTo(100, 6);
    const blunder = gameAccuracy([52, 52, 90, 90, 90], ["white", "black", "white", "black"]);
    expect(blunder.white).toBeCloseTo(100, 6);
    expect(blunder.black!).toBeLessThan(60);
    expect(gameAccuracy([50], [])).toEqual({ white: null, black: null });
  });
});

describe("review report", () => {
  const line = lineOf(["e2e4", "e7e5", "g1f3", "f7f6", "f3e5"]);
  const review: StoredReview = {
    version: 1,
    time_limit: 0.5,
    moves: line.moves,
    positions: [at(30, "e2e4"), at(30, "e7e5"), at(35, "g1f3"), at(40, "b8c6"), at(250, "f3e5"), at(240, "d8e7")],
  };

  it("classifies each move and summarises both sides", () => {
    const report = buildReport(line, review)!;
    expect(report.moves.map((move) => move.classification)).toEqual(["best", "best", "best", "blunder", "best"]);
    const blunder = report.moves[3]!;
    expect(blunder).toMatchObject({ ply: 4, moveNumber: 2, san: "f6", color: "black", best: "b8c6", bestSan: "Nc6" });
    expect(blunder.winBefore - blunder.winAfter).toBeGreaterThan(15);
    expect(report.counts.black).toMatchObject({ best: 1, blunder: 1 });
    expect(report.counts.white.best).toBe(3);
    expect(report.accuracy.white!).toBeGreaterThan(report.accuracy.black!);
    expect(report.reviewedPlies).toBe(5);
    expect(report.winSeries).toHaveLength(6);
  });

  it("keeps only the part of a review that still matches the game", () => {
    expect(validPositions(review, line)).toBe(6);
    expect(validPositions(review, lineOf(["e2e4", "e7e5", "g1f3", "b8c6"]))).toBe(4);
    expect(validPositions(review, lineOf(["d2d4"]))).toBe(1);
    expect(validPositions(undefined, line)).toBe(0);
    const extended = lineOf([...line.moves, "f6e5"]);
    const report = buildReport(extended, review)!;
    expect(report.reviewedPlies).toBe(5);
    expect(report.totalPlies).toBe(6);
    expect(buildReport(lineOf(["d2d4"]), review)).toBeNull();
  });

  it("validates stored reviews and keeps them in records and backups", () => {
    expect(isStoredReview(review)).toBe(true);
    expect(isStoredReview({ ...review, positions: [{ cp: "x" }] })).toBe(false);
    expect(isStoredReview({ ...review, version: 2 })).toBe(false);

    const meta = { title: "Test", white: "A", black: "B", event: "" };
    const record = { ...recordFromLine(line, meta), review };
    expect(recordFromLine(lineOf([...line.moves, "f6e5"]), meta, record).review).toBe(review);
    expect(parseBackup(createBackup([record])).games[0]?.review).toEqual(review);
    const tampered = JSON.parse(createBackup([record]));
    tampered.games[0].review.positions = "nope";
    expect(parseBackup(JSON.stringify(tampered)).games[0]?.review).toBeUndefined();
  });
});

/** Answers each search with the first legal move of the requested position and a fixed score. */
class LegalMoveTransport extends FakeTransport {
  positions: string[] = [];

  override send(command: string): void {
    if (command.startsWith("position fen ")) {
      const [fen, moves] = command.slice("position fen ".length).split(" moves ");
      const chess = new Chess(fen);
      for (const move of moves?.split(" ") ?? []) chess.move({ from: move.slice(0, 2), to: move.slice(2, 4), promotion: move[4] });
      const legal = chess.moves({ verbose: true })[0]!;
      this.infoLines = [`info depth 8 multipv 1 score cp 20 nodes 10 nps 100 time 5 pv ${legal.lan}`];
      this.positions.push(command);
    }
    super.send(command);
  }
}

describe("running a review", () => {
  const setup = () => {
    const transports: LegalMoveTransport[] = [];
    const engine = new UciEngine(
      () => {
        const transport = new LegalMoveTransport();
        transports.push(transport);
        return transport;
      },
      { initTimeoutMs: 500, searchSlackMs: 500 },
    );
    return { engine, searches: () => transports.flatMap((t) => t.positions).length };
  };

  it("analyses every position and handles a finished game without the engine", async () => {
    const { engine, searches } = setup();
    const foolsMate = lineOf(["f2f3", "e7e5", "g2g4", "d8h4"]);
    const progress: number[] = [];
    const review = await runReview(foolsMate, undefined, { engine, timeLimit: 0.1, onProgress: (_, done) => progress.push(done) });
    expect(review.positions).toHaveLength(5);
    expect(review.positions[4]).toEqual({ cp: null, mate: null, best: null, depth: null, result: "0-1" });
    expect(review.positions[0]).toMatchObject({ cp: 20, depth: 8 });
    expect(searches()).toBe(4);
    expect(progress).toEqual([1, 2, 3, 4, 5]);
    const report = buildReport(foolsMate, review)!;
    expect(report.moves[3]!.winAfter).toBe(100);
  });

  it("only analyses new positions when the game continues", async () => {
    const { engine, searches } = setup();
    const first = await runReview(lineOf(["e2e4", "e7e5"]), undefined, { engine, timeLimit: 0.1 });
    expect(searches()).toBe(3);
    const second = await runReview(lineOf(["e2e4", "e7e5", "g1f3"]), first, { engine, timeLimit: 0.1 });
    expect(searches()).toBe(4);
    expect(second.positions).toHaveLength(4);
    await runReview(lineOf(["e2e4", "e7e5", "g1f3"]), second, { engine, timeLimit: 0.2 });
    expect(searches()).toBe(8);
  });

  it("returns the finished part when stopped", async () => {
    const { engine } = setup();
    const abort = new AbortController();
    const review = await runReview(lineOf(["e2e4", "e7e5", "g1f3", "b8c6"]), undefined, {
      engine,
      timeLimit: 0.1,
      signal: abort.signal,
      onProgress: (_, done) => done === 2 && abort.abort(),
    });
    expect(review.positions).toHaveLength(2);
    expect(review.moves).toHaveLength(4);
  });
});
