import { useCallback, useEffect, useRef, useState } from "react";
import { gameState, START_FEN } from "../chess/rules";
import {
  createBackup,
  mergeGames,
  metaOf,
  openGameStore,
  parseBackup,
  recordFromLine,
  renameRecord,
  type GameStore,
} from "../storage/gameStore";
import type { StoredReview } from "../analysis/review";
import type { GameMeta, GameState, StoredGame } from "../types/chess";
import { errorMessage, type GameController } from "./useGame";

const ACTIVE_KEY = "chess-predictor:active-game";
const CHANNEL = "chess-predictor-games";
export const DEFAULT_META: GameMeta = { title: "", white: "White", black: "Black", event: "" };

const lineKey = (line: Pick<GameState, "initial_fen" | "moves">) => JSON.stringify([line.initial_fen, line.moves]);

function readActiveId(): string | null {
  try {
    return window.localStorage.getItem(ACTIVE_KEY);
  } catch {
    return null;
  }
}

function writeActiveId(id: string | null) {
  try {
    if (id) window.localStorage.setItem(ACTIVE_KEY, id);
    else window.localStorage.removeItem(ACTIVE_KEY);
  } catch {
    // Without localStorage the last open game simply isn't reopened on the next visit.
  }
}

/**
 * Keeps the open game saved in this browser (IndexedDB) after every change and reopens it on the next
 * visit. A fresh game is only stored once it has a move or a custom starting position.
 */
export function usePersistentGame(game: GameController) {
  const [store, setStore] = useState<GameStore | null>(null);
  const [games, setGames] = useState<StoredGame[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [meta, setMeta] = useState<GameMeta>(DEFAULT_META);
  const [restored, setRestored] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef<StoredGame | null>(null);
  const savedKey = useRef<string | null>(null);
  const channel = useRef<BroadcastChannel | null>(null);

  const refresh = useCallback(async (target: GameStore) => {
    try {
      setGames(await target.list());
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  const activate = useCallback((record: StoredGame | null) => {
    active.current = record;
    setActiveId(record?.id ?? null);
    writeActiveId(record?.id ?? null);
  }, []);

  const { load, reset } = game;

  const open = useCallback(
    (record: StoredGame) => {
      const state = gameState({ initial_fen: record.initial_fen, moves: record.moves });
      savedKey.current = lineKey(state);
      activate(record);
      setMeta(metaOf(record));
      load(state);
    },
    [activate, load],
  );

  // Open the store, then reopen the game that was active on the previous visit.
  useEffect(() => {
    let cancelled = false;
    void navigator.storage?.persist?.().catch(() => false);
    void (async () => {
      const opened = await openGameStore();
      if (cancelled) return;
      setStore(opened);
      await refresh(opened);
      const id = readActiveId();
      try {
        const record = id ? await opened.get(id) : undefined;
        if (!cancelled && record) open(record);
        else if (id) writeActiveId(null);
      } catch (err) {
        if (!cancelled) setError(`Could not reopen the last game: ${errorMessage(err)}`);
      }
      if (!cancelled) setRestored(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [refresh, open]);

  // Other tabs announce changes so the game list stays current everywhere.
  useEffect(() => {
    if (!store || typeof BroadcastChannel === "undefined") return;
    const bc = new BroadcastChannel(CHANNEL);
    bc.onmessage = () => void refresh(store);
    channel.current = bc;
    return () => {
      bc.close();
      channel.current = null;
    };
  }, [store, refresh]);

  const write = useCallback(
    async (record: StoredGame) => {
      if (!store) return;
      try {
        await store.put(record);
        channel.current?.postMessage("changed");
        setError(null);
      } catch (err) {
        setError(`Could not save the game: ${errorMessage(err)}`);
      }
      await refresh(store);
    },
    [store, refresh],
  );

  const line = game.game;
  const currentKey = lineKey(line);

  // Autosave whenever the move list or starting position changes.
  useEffect(() => {
    if (!store || !restored || savedKey.current === currentKey) return;
    const isBlankDraft = active.current === null && line.ply === 0 && line.initial_fen === START_FEN;
    savedKey.current = currentKey;
    if (isBlankDraft) return;
    const record = recordFromLine(line, meta, active.current ?? undefined);
    activate(record);
    void write(record);
    // `currentKey` captures the line by value; metadata changes are saved by `updateMeta`.
  }, [currentKey, store, restored]);

  const startNew = useCallback(
    (nextMeta: GameMeta = DEFAULT_META) => {
      activate(null);
      setMeta(nextMeta);
      savedKey.current = lineKey({ initial_fen: START_FEN, moves: [] });
      reset();
    },
    [activate, reset],
  );

  const importGame = useCallback(
    (source: { fen: string } | { pgn: string }) => {
      const headers = game.importGame(source);
      const named = (value: string | undefined, fallback: string) => (value && value !== "?" ? value : fallback);
      const white = named(headers.White, "White");
      const black = named(headers.Black, "Black");
      activate(null);
      savedKey.current = null;
      setMeta({
        title: "pgn" in source ? `${white} vs ${black}` : "Imported position",
        white,
        black,
        event: named(headers.Event, ""),
      });
    },
    [game, activate],
  );

  const updateMeta = useCallback(
    async (next: GameMeta) => {
      setMeta(next);
      const record = recordFromLine(line, next, active.current ?? undefined);
      savedKey.current = currentKey;
      activate(record);
      await write(record);
    },
    [line, currentKey, activate, write],
  );

  const rename = useCallback(
    async (id: string, title: string) => {
      const isActive = id === active.current?.id;
      const record = isActive ? active.current : await store?.get(id);
      const renamed = record ? renameRecord(record, title) : null;
      if (!renamed) return;
      if (isActive) {
        activate(renamed);
        setMeta((current) => ({ ...current, title: renamed.title }));
      }
      await write(renamed);
    },
    [store, activate, write],
  );

  const saveReview = useCallback(
    async (id: string, review: StoredReview) => {
      const record = id === active.current?.id ? active.current : await store?.get(id);
      if (!record) return;
      const updated = { ...record, review };
      if (id === active.current?.id) activate(updated);
      await write(updated);
    },
    [store, activate, write],
  );

  const remove = useCallback(
    async (id: string) => {
      if (!store) return;
      try {
        await store.delete(id);
        channel.current?.postMessage("changed");
      } catch (err) {
        setError(errorMessage(err));
      }
      if (id === active.current?.id) startNew();
      await refresh(store);
    },
    [store, refresh, startNew],
  );

  const openById = useCallback(
    async (id: string) => {
      const record = await store?.get(id);
      if (record) open(record);
      else setError("That game no longer exists.");
    },
    [store, open],
  );

  const exportBackup = useCallback(async () => (store ? createBackup(await store.list()) : null), [store]);

  const importBackup = useCallback(
    async (text: string) => {
      if (!store) throw new Error("Storage is not ready yet.");
      const { games: parsed, skipped } = parseBackup(text);
      const imported = await mergeGames(store, parsed);
      channel.current?.postMessage("changed");
      await refresh(store);
      return { imported, skipped, unchanged: parsed.length - imported };
    },
    [store, refresh],
  );

  return {
    ready: store !== null && restored,
    persistent: store?.kind === "indexeddb",
    games,
    activeId,
    meta,
    error,
    clearError: () => setError(null),
    startNew,
    importGame,
    updateMeta,
    rename,
    saveReview,
    review: games.find((g) => g.id === activeId)?.review,
    remove,
    open: openById,
    exportBackup,
    importBackup,
  };
}
