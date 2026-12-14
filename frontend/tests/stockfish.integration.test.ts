/** Runs the real Stockfish WebAssembly build (the same files the browser loads) through Node.js. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { analysePosition } from "../src/analysis/analyse";
import { LRUCache } from "../src/analysis/cache";
import { buildReport, runReview } from "../src/analysis/review";
import { UciEngine } from "../src/engine/engine";
import { gameState, START_FEN } from "../src/chess/rules";
import type { EngineAnalysis } from "../src/types/chess";
import { createNodeStockfishTransport } from "./helpers";

const BACK_RANK = "6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1";

describe("Stockfish (WebAssembly)", () => {
  let engine: UciEngine;

  beforeAll(async () => {
    engine = new UciEngine(createNodeStockfishTransport, { hashMb: 16 });
    await engine.ready();
  });

  afterAll(() => engine.terminate());

  it("starts and reports its name", () => {
    expect(engine.status.state).toBe("ready");
    expect(engine.status.name).toMatch(/Stockfish/);
  });

  it("returns several principal variations", async () => {
    const { lines } = await engine.analyse({ initialFen: START_FEN, moves: [], timeLimit: 0.3, depth: null, multipv: 3 });
    expect(lines).toHaveLength(3);
    expect(lines.every((line) => line.pv.length > 0)).toBe(true);
  });

  it("finds a mate in one", async () => {
    const { lines } = await engine.analyse({ initialFen: BACK_RANK, moves: [], timeLimit: 0.5, depth: null, multipv: 1 });
    expect(lines[0]?.pv[0]).toBe("e1e8");
    expect(lines[0]?.score).toEqual({ kind: "mate", value: 1 });
  });

  it("respects a depth limit", async () => {
    const { lines } = await engine.analyse({ initialFen: START_FEN, moves: [], timeLimit: 5, depth: 6, multipv: 1 });
    expect(lines[0]?.depth).toBeLessThanOrEqual(6);
  });

  it("stops a long search when superseded", async () => {
    const started = Date.now();
    const long = engine.analyse({ initialFen: START_FEN, moves: [], timeLimit: 15, depth: null, multipv: 1 });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const quick = engine.analyse({ initialFen: BACK_RANK, moves: [], timeLimit: 0.3, depth: null, multipv: 1 });
    const [first, second] = await Promise.all([long, quick]);
    expect(first.stopped).toBe(true);
    expect(second.lines[0]?.pv[0]).toBe("e1e8");
    expect(Date.now() - started).toBeLessThan(5000);
  });

  it("analyses a full position end to end", async () => {
    // Scholar's mate pattern: White to play Qxf7#.
    const moves = ["e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6"];
    const result = await analysePosition(
      { initial_fen: START_FEN, moves },
      { time_limit: 0.5, depth: null, multipv: 3 },
      { engine, cache: new LRUCache<string, EngineAnalysis>(4) },
    );
    expect(result.engine?.candidates[0]?.san).toBe("Qxf7#");
    expect(result.engine?.evaluation.mate).toBe(1);
    expect(result.tactics.mate_in_one).toEqual(["Qxf7#"]);
    expect(result.tactics.findings.find((f) => f.kind === "mate_in_one")?.engine_verdict).toBe("confirmed");
    expect(result.explanation.some((line) => line.toLowerCase().includes("checkmate"))).toBe(true);
  });

  it("reviews a game and flags the blunder that allows mate", async () => {
    const line = gameState({ initial_fen: START_FEN, moves: ["e2e4", "e7e5", "d1h5", "b8c6", "f1c4", "g8f6", "h5f7"] });
    const review = await runReview(line, undefined, { engine, timeLimit: 0.3 });
    expect(review.positions).toHaveLength(8);
    expect(review.positions[7]?.result).toBe("1-0");
    expect(review.positions[6]?.mate).toBe(1);

    const report = buildReport(line, review)!;
    const nf6 = report.moves[5]!;
    expect(nf6).toMatchObject({ san: "Nf6", classification: "blunder" });
    expect(report.moves[6]).toMatchObject({ san: "Qxf7#", classification: "best" });
    expect(report.counts.black.blunder).toBe(1);
    expect(report.accuracy.white!).toBeGreaterThan(report.accuracy.black!);
  });
});
