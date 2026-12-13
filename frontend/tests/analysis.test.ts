import { describe, expect, it } from "vitest";
import { analysePosition, clampSettings } from "../src/analysis/analyse";
import { LRUCache } from "../src/analysis/cache";
import { UciEngine } from "../src/engine/engine";
import { START_FEN } from "../src/chess/rules";
import type { AnalysisResponse, AnalysisSettings, EngineAnalysis } from "../src/types/chess";
import { FakeTransport } from "./helpers";

const SETTINGS: AnalysisSettings = { time_limit: 0.1, depth: null, multipv: 3 };

function setup(infoLines?: string[], delayMs = 0) {
  const transports: FakeTransport[] = [];
  const engine = new UciEngine(() => {
    const transport = new FakeTransport();
    if (infoLines) transport.infoLines = infoLines;
    transport.delayMs = delayMs;
    transports.push(transport);
    return transport;
  });
  const cache = new LRUCache<string, EngineAnalysis>(16);
  const searches = () => transports.flatMap((t) => t.searches);
  const run = (moves: string[] = [], fen = START_FEN, options: { onProgress?: (r: AnalysisResponse) => void } = {}) =>
    analysePosition({ initial_fen: fen, moves }, SETTINGS, { engine, cache, ...options });
  return { engine, cache, run, searches };
}

describe("analysePosition", () => {
  it("returns candidates and serves repeats from the cache", async () => {
    const { run, searches } = setup();
    const first = await run();
    expect(first.engine?.candidates[0]?.san).toBe("e4");
    expect(first.cached).toBe(false);
    expect(first.complete).toBe(true);
    const second = await run([]);
    expect(second.cached).toBe(true);
    expect(searches()).toHaveLength(1);
  });

  it("does not serve a repeated position from the cache", async () => {
    const { run, searches } = setup(["info depth 5 multipv 1 score cp 10 pv b1c3"]);
    await run(["g1f3", "g8f6"]);
    const repeated = await run(["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6"]);
    expect(repeated.cached).toBe(false);
    expect(searches()).toHaveLength(2);
  });

  it("clamps settings to the supported limits", () => {
    expect(clampSettings({ time_limit: 999, depth: 999, multipv: 99 })).toEqual({ time_limit: 20, depth: 40, multipv: 5 });
  });

  it("skips the engine on checkmate", async () => {
    const { run, searches } = setup();
    const result = await run(["f2f3", "e7e5", "g2g4", "d8h4"]);
    expect(result.terminal).toEqual({ termination: "checkmate", result: "0-1", winner: "black" });
    expect(result.engine).toBeNull();
    expect(result.engine_error).toBeNull();
    expect(searches()).toEqual([]);
    expect(result.explanation[0]).toMatch(/^Checkmate/);
  });

  it("skips the engine on stalemate", async () => {
    const { run, searches } = setup();
    const result = await run([], "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1");
    expect(result.terminal?.termination).toBe("stalemate");
    expect(searches()).toEqual([]);
  });

  it("degrades to tactics when no engine is available", async () => {
    const result = await analysePosition({ initial_fen: START_FEN, moves: [] }, SETTINGS, { engine: null });
    expect(result.engine).toBeNull();
    expect(result.engine_error).toMatch(/cannot run/);
    expect(result.tactics.material.balance).toBe(0);
    expect(result.explanation[0]).toMatch(/unavailable/);
  });

  it("reports empty engine output", async () => {
    const { run } = setup(["info depth 1 multipv 1 score cp 0 pv a1a8"]);
    const result = await run();
    expect(result.engine).toBeNull();
    expect(result.engine_error).toMatch(/no usable result/);
  });

  it("emits tactics first, then progressive engine results", async () => {
    const { run } = setup(undefined, 50);
    const updates: AnalysisResponse[] = [];
    const final = await run([], START_FEN, { onProgress: (partial) => updates.push(partial) });
    expect(updates[0]?.engine).toBeNull();
    expect(updates[0]?.complete).toBe(false);
    expect(updates[0]?.explanation.some((line) => line.includes("unavailable"))).toBe(false);
    expect(final.complete).toBe(true);
  });

  it("marks a tactical opportunity the engine agrees with", async () => {
    const { run } = setup(["info depth 10 multipv 1 score cp 500 pv d1d5"]);
    const result = await run([], "4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1");
    expect(result.tactics.findings.find((f) => f.kind === "hanging_piece")?.engine_verdict).toBe("confirmed");
    expect(result.explanation.some((line) => line.includes("captures the knight on d5"))).toBe(true);
  });

  it("suppresses secondary warnings during a forced mate", async () => {
    const { run } = setup(["info depth 5 multipv 1 score mate 1 pv d4f3"]);
    const result = await run([], "r1b1kbnr/pppp1Npp/8/8/3nq3/8/PPPPBP1P/RNBQKR2 b Qkq - 1 7");
    expect(result.explanation[0]).toBe("Black can force checkmate in 1 move.");
    expect(result.explanation.some((line) => line.startsWith("Watch out"))).toBe(false);
    expect(result.explanation.some((line) => line.includes("simple exchange count"))).toBe(false);
  });

  it("rejects illegal move lists", async () => {
    const { run } = setup();
    await expect(run(["e2e5"])).rejects.toThrow(/illegal/);
  });
});
