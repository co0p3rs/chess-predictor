import { isStoredReview } from "../analysis/review";
import { gameState } from "../chess/rules";
import type { GameMeta, GameState, StoredGame } from "../types/chess";

const DB_NAME = "chess-predictor";
const DB_VERSION = 1;
const STORE = "games";
export const BACKUP_FORMAT = "chess-predictor-backup";

export interface GameStore {
  /** "memory" means IndexedDB is unavailable (e.g. blocked by privacy settings) and nothing survives a reload. */
  readonly kind: "indexeddb" | "memory";
  list(): Promise<StoredGame[]>;
  get(id: string): Promise<StoredGame | undefined>;
  put(game: StoredGame): Promise<void>;
  delete(id: string): Promise<void>;
}

const byUpdatedDesc = (a: StoredGame, b: StoredGame) => b.updated_at.localeCompare(a.updated_at);

function promisify<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

class IndexedDbStore implements GameStore {
  readonly kind = "indexeddb";

  constructor(private readonly db: IDBDatabase) {}

  private async run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const transaction = this.db.transaction(STORE, mode);
    const result = await promisify(action(transaction.objectStore(STORE)));
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB transaction failed"));
      transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    });
    return result;
  }

  async list() {
    const games = await this.run("readonly", (store) => store.getAll() as IDBRequest<StoredGame[]>);
    return games.sort(byUpdatedDesc);
  }

  get(id: string) {
    return this.run("readonly", (store) => store.get(id) as IDBRequest<StoredGame | undefined>);
  }

  async put(game: StoredGame) {
    await this.run("readwrite", (store) => store.put(game));
  }

  async delete(id: string) {
    await this.run("readwrite", (store) => store.delete(id));
  }
}

export class MemoryStore implements GameStore {
  readonly kind = "memory";
  private readonly games = new Map<string, StoredGame>();

  async list() {
    return [...this.games.values()].sort(byUpdatedDesc);
  }

  async get(id: string) {
    return this.games.get(id);
  }

  async put(game: StoredGame) {
    this.games.set(game.id, { ...game, moves: [...game.moves] });
  }

  async delete(id: string) {
    this.games.delete(id);
  }
}

export async function openGameStore(factory: IDBFactory | undefined = globalThis.indexedDB): Promise<GameStore> {
  if (!factory) return new MemoryStore();
  try {
    const request = factory.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: "id" }).createIndex("updated_at", "updated_at");
      }
    };
    return new IndexedDbStore(await promisify(request));
  } catch {
    return new MemoryStore();
  }
}

export function newGameId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function defaultTitle(date = new Date()): string {
  return `Game · ${date.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`;
}

/** Create or update a stored record from the current game line and its metadata. */
export function recordFromLine(line: GameState, meta: GameMeta, existing?: StoredGame, now = new Date()): StoredGame {
  const timestamp = now.toISOString();
  return {
    id: existing?.id ?? newGameId(),
    title: meta.title.trim() || existing?.title || defaultTitle(now),
    white: meta.white.trim() || "White",
    black: meta.black.trim() || "Black",
    event: meta.event.trim() || null,
    initial_fen: line.initial_fen,
    moves: [...line.moves],
    result: line.status.result,
    move_count: line.ply,
    created_at: existing?.created_at ?? timestamp,
    updated_at: timestamp,
    // Kept even when moves change: the part that still matches the line is reused.
    ...(existing?.review ? { review: existing.review } : {}),
  };
}

export const MAX_TITLE_LENGTH = 120;

/**
 * The record with a new title, or null when the title is blank or unchanged. `updated_at` is kept so a
 * rename doesn't reorder the list, which is sorted by the last move.
 */
export function renameRecord(game: StoredGame, title: string): StoredGame | null {
  const next = title.trim().slice(0, MAX_TITLE_LENGTH);
  if (!next || next === game.title) return null;
  return { ...game, title: next };
}

export function metaOf(game: StoredGame): GameMeta {
  return { title: game.title, white: game.white, black: game.black, event: game.event ?? "" };
}

export function createBackup(games: StoredGame[], now = new Date()): string {
  return JSON.stringify({ format: BACKUP_FORMAT, version: 1, exported_at: now.toISOString(), games }, null, 2);
}

const isString = (value: unknown): value is string => typeof value === "string";

/** Parse a backup file; games that are malformed or contain illegal moves are skipped, not trusted. */
export function parseBackup(text: string): { games: StoredGame[]; skipped: number } {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("The file is not valid JSON.");
  }
  const payload = data as { format?: unknown; games?: unknown };
  if (payload?.format !== BACKUP_FORMAT || !Array.isArray(payload.games)) {
    throw new Error("The file is not a Chess Predictor backup.");
  }

  const games: StoredGame[] = [];
  let skipped = 0;
  for (const raw of payload.games as Record<string, unknown>[]) {
    const valid =
      raw &&
      isString(raw.id) &&
      isString(raw.title) &&
      isString(raw.initial_fen) &&
      Array.isArray(raw.moves) &&
      raw.moves.every(isString) &&
      isString(raw.created_at) &&
      isString(raw.updated_at);
    if (!valid) {
      skipped += 1;
      continue;
    }
    try {
      const state = gameState({ initial_fen: raw.initial_fen as string, moves: raw.moves as string[] });
      games.push({
        id: raw.id as string,
        title: (raw.title as string).slice(0, 120) || defaultTitle(),
        white: isString(raw.white) ? raw.white.slice(0, 120) : "White",
        black: isString(raw.black) ? raw.black.slice(0, 120) : "Black",
        event: isString(raw.event) ? raw.event.slice(0, 200) : null,
        initial_fen: state.initial_fen,
        moves: state.moves,
        result: state.status.result,
        move_count: state.ply,
        created_at: raw.created_at as string,
        updated_at: raw.updated_at as string,
        ...(isStoredReview(raw.review) ? { review: raw.review } : {}),
      });
    } catch {
      skipped += 1;
    }
  }
  return { games, skipped };
}

/** Merge backup games into the store; an existing game is only replaced by a more recently updated copy. */
export async function mergeGames(store: GameStore, games: StoredGame[]): Promise<number> {
  let imported = 0;
  for (const game of games) {
    const existing = await store.get(game.id);
    if (existing && existing.updated_at >= game.updated_at) continue;
    await store.put(game);
    imported += 1;
  }
  return imported;
}
