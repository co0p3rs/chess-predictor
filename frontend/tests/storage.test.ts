import { IDBFactory } from "fake-indexeddb";
import { describe, expect, it } from "vitest";
import { gameState, START_FEN } from "../src/chess/rules";
import {
  createBackup,
  MemoryStore,
  mergeGames,
  openGameStore,
  parseBackup,
  recordFromLine,
  renameRecord,
} from "../src/storage/gameStore";
import type { GameMeta, StoredGame } from "../src/types/chess";

const META: GameMeta = { title: "Club game", white: "Alice", black: "Bob", event: "" };
const lineOf = (moves: string[]) => gameState({ initial_fen: START_FEN, moves });

describe("game records", () => {
  it("creates and updates records from the game line", () => {
    const created = recordFromLine(lineOf(["e2e4"]), META, undefined, new Date("2026-01-01T10:00:00Z"));
    expect(created).toMatchObject({ title: "Club game", white: "Alice", move_count: 1, result: "*", event: null });
    const updated = recordFromLine(lineOf(["e2e4", "e7e5"]), META, created, new Date("2026-01-02T10:00:00Z"));
    expect(updated.id).toBe(created.id);
    expect(updated.created_at).toBe(created.created_at);
    expect(updated.updated_at).toBe("2026-01-02T10:00:00.000Z");
    expect(updated.moves).toEqual(["e2e4", "e7e5"]);
  });

  it("gives untitled games a default title", () => {
    expect(recordFromLine(lineOf([]), { ...META, title: " " }).title).toMatch(/^Game · /);
  });

  it("renames a record and ignores blank or unchanged titles", () => {
    const game = recordFromLine(lineOf(["e2e4"]), META, undefined, new Date("2026-01-01T10:00:00Z"));
    const renamed = renameRecord(game, "  Sicilian practice  ");
    expect(renamed).toEqual({ ...game, title: "Sicilian practice" });
    expect(renameRecord(game, "   ")).toBeNull();
    expect(renameRecord(game, "Club game")).toBeNull();
    expect(renameRecord(game, "x".repeat(500))?.title).toHaveLength(120);
  });
});

describe("IndexedDB store", () => {
  it("persists games across connections, newest first", async () => {
    const factory = new IDBFactory();
    const store = await openGameStore(factory);
    expect(store.kind).toBe("indexeddb");
    const older = recordFromLine(lineOf(["e2e4"]), META, undefined, new Date("2026-01-01T00:00:00Z"));
    const newer = recordFromLine(lineOf(["d2d4"]), { ...META, title: "Second" }, undefined, new Date("2026-02-01T00:00:00Z"));
    await store.put(older);
    await store.put(newer);

    const reopened = await openGameStore(factory);
    expect((await reopened.list()).map((g) => g.title)).toEqual(["Second", "Club game"]);
    expect((await reopened.get(older.id))?.moves).toEqual(["e2e4"]);

    await reopened.delete(older.id);
    expect(await reopened.get(older.id)).toBeUndefined();
    expect(await reopened.list()).toHaveLength(1);
  });

  it("falls back to memory when IndexedDB is unavailable", async () => {
    const store = await openGameStore(undefined);
    expect(store.kind).toBe("memory");
  });
});

describe("backups", () => {
  it("round-trips games", () => {
    const game = recordFromLine(lineOf(["e2e4", "e7e5"]), META);
    const { games, skipped } = parseBackup(createBackup([game]));
    expect(skipped).toBe(0);
    expect(games).toEqual([game]);
  });

  it("rejects files that are not backups", () => {
    expect(() => parseBackup("not json")).toThrow(/not valid JSON/);
    expect(() => parseBackup(JSON.stringify({ games: [] }))).toThrow(/not a Chess Predictor backup/);
  });

  it("skips malformed games and games with illegal moves", () => {
    const valid = recordFromLine(lineOf(["e2e4"]), META);
    const illegal: StoredGame = { ...valid, id: "illegal", moves: ["e2e5"] };
    const text = JSON.stringify({ format: "chess-predictor-backup", version: 1, games: [valid, illegal, { id: 5 }] });
    const { games, skipped } = parseBackup(text);
    expect(games.map((g) => g.id)).toEqual([valid.id]);
    expect(skipped).toBe(2);
  });

  it("merges without overwriting newer local copies", async () => {
    const store = new MemoryStore();
    const local = recordFromLine(lineOf(["e2e4", "e7e5"]), META, undefined, new Date("2026-03-01T00:00:00Z"));
    await store.put(local);
    const staleCopy = { ...local, moves: ["e2e4"], move_count: 1, updated_at: "2026-02-01T00:00:00.000Z" };
    const other = recordFromLine(lineOf(["d2d4"]), META);

    expect(await mergeGames(store, [staleCopy, other])).toBe(1);
    expect((await store.get(local.id))?.moves).toEqual(["e2e4", "e7e5"]);
    expect(await store.get(other.id)).toBeDefined();
  });
});
