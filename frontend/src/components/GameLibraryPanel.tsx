import { useRef, useState } from "react";
import { MAX_TITLE_LENGTH } from "../storage/gameStore";
import type { StoredGame } from "../types/chess";
import { DownloadIcon, EditIcon, PlusIcon, TrashIcon, UploadIcon } from "./Icons";

interface GameLibraryPanelProps {
  games: StoredGame[];
  ready: boolean;
  persistent: boolean;
  activeId: string | null;
  onNew: () => void;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
  onRename: (id: string, title: string) => void;
  onExportBackup: () => Promise<string | null>;
  onImportBackup: (text: string) => Promise<{ imported: number; skipped: number; unchanged: number }>;
}

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

export function GameLibraryPanel(props: GameLibraryPanelProps) {
  const { games, ready, persistent, activeId, onNew, onOpen, onDelete, onRename, onExportBackup, onImportBackup } = props;
  const [confirming, setConfirming] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; draft: string } | null>(null);

  // Enter/Escape unmount the input, which then fires blur with the same draft; only the first finish counts.
  const editClosed = useRef(true);

  const startEditing = (game: StoredGame) => {
    editClosed.current = false;
    setConfirming(null);
    setEditing({ id: game.id, draft: game.title });
  };

  const finishEditing = (save: boolean) => {
    if (editClosed.current) return;
    editClosed.current = true;
    if (editing && save) onRename(editing.id, editing.draft);
    setEditing(null);
  };
  const [notice, setNotice] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const exportBackup = async () => {
    const json = await onExportBackup();
    if (!json) return;
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `chess-predictor-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const importBackup = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { imported, skipped, unchanged } = await onImportBackup(await file.text());
      const parts = [`${imported} game${imported === 1 ? "" : "s"} imported`];
      if (unchanged) parts.push(`${unchanged} already up to date`);
      if (skipped) parts.push(`${skipped} invalid skipped`);
      setNotice({ tone: "info", text: `${parts.join(", ")}.` });
    } catch (err) {
      setNotice({ tone: "error", text: err instanceof Error ? err.message : "Import failed." });
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  };

  return (
    <section className="card saved-card">
      <header className="card-header">
        <h2>My games</h2>
        <div className="header-actions">
          <button className="icon-button small" onClick={() => void exportBackup()} disabled={!ready || games.length === 0} title="Download a backup of all games" aria-label="Download backup">
            <DownloadIcon />
          </button>
          <button className="icon-button small" onClick={() => fileInput.current?.click()} disabled={!ready} title="Restore games from a backup file" aria-label="Import backup">
            <UploadIcon />
          </button>
          <button className="button small primary" onClick={onNew}>
            <PlusIcon /> New game
          </button>
        </div>
      </header>
      <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => void importBackup(e.target.files?.[0])} />

      {!persistent && ready && (
        <div className="notice notice-warning">This browser blocks local storage, so games are kept only until the page is closed.</div>
      )}
      {notice && <div className={`notice ${notice.tone === "error" ? "notice-error" : "notice-info"}`}>{notice.text}</div>}

      {games.length === 0 ? (
        <p className="muted small">{ready ? "Your games are saved here automatically after the first move." : "Loading…"}</p>
      ) : (
        <ul className="saved-list">
          {games.map((game) => (
            <li key={game.id} className={game.id === activeId ? "active" : ""}>
              {editing?.id === game.id ? (
                <input
                  className="saved-rename"
                  value={editing.draft}
                  maxLength={MAX_TITLE_LENGTH}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setEditing({ id: game.id, draft: e.target.value })}
                  onBlur={() => finishEditing(true)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") finishEditing(true);
                    else if (e.key === "Escape") finishEditing(false);
                  }}
                  aria-label="Game title"
                />
              ) : (
                <button className="saved-main" onClick={() => onOpen(game.id)} aria-current={game.id === activeId ? "true" : undefined}>
                  <span className="saved-title">{game.title}</span>
                  <span className="saved-meta">
                    {game.white} – {game.black} · {game.result} · {game.move_count} ply
                  </span>
                  <span className="saved-date">{dateFormat.format(new Date(game.updated_at))}</span>
                </button>
              )}
              {editing?.id === game.id ? null : confirming === game.id ? (
                <div className="confirm">
                  <button className="button danger small" onClick={() => { onDelete(game.id); setConfirming(null); }}>
                    Delete
                  </button>
                  <button className="button small" onClick={() => setConfirming(null)}>
                    Keep
                  </button>
                </div>
              ) : (
                <div className="saved-actions">
                  <button className="icon-button small" onClick={() => startEditing(game)} title="Rename" aria-label={`Rename ${game.title}`}>
                    <EditIcon />
                  </button>
                  <button className="icon-button small" onClick={() => setConfirming(game.id)} title="Delete" aria-label={`Delete ${game.title}`}>
                    <TrashIcon />
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="muted small storage-note">Games are stored only in this browser on this device. Download a backup to move them elsewhere.</p>
    </section>
  );
}
