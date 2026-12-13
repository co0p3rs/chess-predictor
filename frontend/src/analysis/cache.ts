import type { AnalysisSettings } from "../types/chess";
import type { Replay } from "../chess/rules";

/** Bounded least-recently-used cache; Map preserves insertion order, so the first key is the oldest. */
export class LRUCache<K, V> {
  private readonly entries = new Map<K, V>();
  hits = 0;
  misses = 0;

  constructor(readonly maxSize: number) {
    if (maxSize < 1) throw new Error("maxSize must be at least 1");
  }

  get(key: K): V | undefined {
    const value = this.entries.get(key);
    if (value === undefined) {
      this.misses += 1;
      return undefined;
    }
    this.hits += 1;
    this.entries.delete(key);
    this.entries.set(key, value);
    return value;
  }

  set(key: K, value: V): void {
    this.entries.delete(key);
    this.entries.set(key, value);
    while (this.entries.size > this.maxSize) {
      const oldest = this.entries.keys().next();
      if (oldest.done) break;
      this.entries.delete(oldest.value);
    }
  }

  has(key: K): boolean {
    return this.entries.has(key);
  }

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.hits = 0;
    this.misses = 0;
  }
}

/**
 * Cache key for engine results.
 *
 * Stockfish scores repetitions and the fifty-move rule from the history it is given, so the same placement
 * can evaluate differently depending on how it was reached. The key therefore includes the halfmove clock
 * and the set of earlier positions inside the reversible window (since the last capture or pawn move).
 * Positions before that window can never recur, so transpositions with different early histories still
 * share an entry. The fullmove number does not affect evaluation and is excluded.
 */
export function analysisCacheKey(replay: Replay, settings: AnalysisSettings): string {
  const fields = replay.chess.fen().split(" ");
  const halfmove = Number(fields[4] ?? 0);
  const ply = replay.keys.length - 1;
  const window = Math.min(halfmove, ply);
  const previous = replay.keys.slice(ply - window, ply).sort();
  return JSON.stringify([fields.slice(0, 5).join(" "), previous, settings.time_limit, settings.depth, settings.multipv]);
}
