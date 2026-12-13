import { describe, expect, it } from "vitest";
import { analysisCacheKey, LRUCache } from "../src/analysis/cache";
import { replayLine, START_FEN } from "../src/chess/rules";
import type { AnalysisSettings } from "../src/types/chess";

const SETTINGS: AnalysisSettings = { time_limit: 1, depth: null, multipv: 3 };
const key = (moves: string[], fen = START_FEN, settings = SETTINGS) => analysisCacheKey(replayLine(fen, moves), settings);
const placement = (moves: string[]) => replayLine(START_FEN, moves).chess.fen().split(" ")[0];

describe("LRUCache", () => {
  it("gets, sets and counts hits", () => {
    const cache = new LRUCache<string, number>(2);
    expect(cache.get("a")).toBeUndefined();
    cache.set("a", 1);
    expect(cache.get("a")).toBe(1);
    expect([cache.hits, cache.misses, cache.size]).toEqual([1, 1, 1]);
  });

  it("evicts the least recently used entry", () => {
    const cache = new LRUCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.get("a");
    cache.set("c", 3);
    expect(cache.has("a")).toBe(true);
    expect(cache.has("b")).toBe(false);
    expect(cache.size).toBe(2);
  });

  it("refreshes an entry on overwrite", () => {
    const cache = new LRUCache<string, number>(2);
    cache.set("a", 1);
    cache.set("b", 2);
    cache.set("a", 10);
    cache.set("c", 3);
    expect(cache.get("a")).toBe(10);
    expect(cache.has("b")).toBe(false);
  });

  it("rejects an invalid size", () => {
    expect(() => new LRUCache(0)).toThrow();
  });
});

describe("analysis cache key", () => {
  it("matches for the same position and history", () => {
    expect(key(["e2e4", "e7e5", "g1f3"])).toBe(key(["e2e4", "e7e5", "g1f3"]));
  });

  it("matches transpositions after an irreversible move", () => {
    // Different move orders, but the last move was a pawn move, so no earlier position can repeat.
    expect(key(["g1f3", "g8f6", "b1c3", "b8c6", "e2e4"])).toBe(key(["b1c3", "b8c6", "g1f3", "g8f6", "e2e4"]));
  });

  it("differs when the position has been repeated", () => {
    const fresh = ["g1f3", "g8f6"];
    const repeated = ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6"];
    expect(placement(fresh)).toBe(placement(repeated));
    expect(key(fresh)).not.toBe(key(repeated));
  });

  it("distinguishes two from three occurrences", () => {
    const cycle = ["g1f3", "g8f6", "f3g1", "f6g8"];
    expect(key(cycle)).not.toBe(key([...cycle, ...cycle]));
  });

  it("includes the halfmove clock", () => {
    expect(key([], "4k3/8/8/8/8/8/8/R3K3 w - - 0 40")).not.toBe(key([], "4k3/8/8/8/8/8/8/R3K3 w - - 98 40"));
  });

  it("ignores the fullmove number", () => {
    expect(key([], "4k3/8/8/8/8/8/8/R3K3 w - - 0 10")).toBe(key([], "4k3/8/8/8/8/8/8/R3K3 w - - 0 60"));
  });

  it("includes castling rights", () => {
    expect(key([], "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1")).not.toBe(key([], "r3k2r/8/8/8/8/8/8/R3K2R w Qkq - 0 1"));
  });

  it("includes analysis settings", () => {
    expect(key([])).not.toBe(key([], START_FEN, { ...SETTINGS, depth: 20 }));
  });
});
