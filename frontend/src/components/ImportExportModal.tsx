import { useMemo, useState } from "react";
import { exportPgn } from "../chess/rules";
import type { GameState } from "../types/chess";
import { errorMessage } from "../hooks/useGame";
import { Modal } from "./Modal";

interface ImportExportModalProps {
  game: GameState;
  players: { white: string; black: string; event: string };
  onImport: (source: { fen: string } | { pgn: string }) => void;
  onClose: () => void;
}

function looksLikeFen(text: string): boolean {
  const fields = text.trim().split(/\s+/);
  return fields.length >= 4 && fields.length <= 6 && (fields[0]?.split("/").length ?? 0) === 8;
}

export function ImportExportModal({ game, players, onImport, onClose }: ImportExportModalProps) {
  const [tab, setTab] = useState<"import" | "export">("import");
  const [text, setText] = useState("");
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const pgn = useMemo(() => exportPgn(game, players), [game, players]);

  const submit = () => {
    const value = text.trim();
    if (!value) return;
    setImporting(true);
    setError(null);
    try {
      onImport(looksLikeFen(value) ? { fen: value } : { pgn: value });
      onClose();
    } catch (err) {
      setError(errorMessage(err));
      setImporting(false);
    }
  };

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      window.setTimeout(() => setCopied(null), 1500);
    } catch {
      setError("Clipboard access was denied; select the text and copy it manually.");
    }
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([pgn], { type: "application/x-chess-pgn" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "game.pgn";
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <Modal title="Import / export" onClose={onClose}>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "import"} className={tab === "import" ? "active" : ""} onClick={() => setTab("import")}>
          Import
        </button>
        <button role="tab" aria-selected={tab === "export"} className={tab === "export" ? "active" : ""} onClick={() => setTab("export")}>
          Export
        </button>
      </div>

      {error && <div className="notice notice-error">{error}</div>}

      {tab === "import" ? (
        <div className="form-stack">
          <label className="field">
            <span>Paste a FEN or PGN — the format is detected automatically.</span>
            <textarea
              rows={8}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1\n\nor\n\n[Event "..."]\n1. e4 e5 2. Nf3 Nc6 *'}
              spellCheck={false}
              autoFocus
            />
          </label>
          <div className="modal-actions">
            <button className="button" onClick={onClose}>
              Cancel
            </button>
            <button className="button primary" onClick={submit} disabled={importing || !text.trim()}>
              {importing ? "Importing…" : "Import"}
            </button>
          </div>
        </div>
      ) : (
        <div className="form-stack">
          <label className="field">
            <span>FEN (current position of the line)</span>
            <div className="copy-row">
              <input readOnly value={game.fen} onFocus={(e) => e.currentTarget.select()} />
              <button className="button" onClick={() => copy("fen", game.fen)}>
                {copied === "fen" ? "Copied" : "Copy"}
              </button>
            </div>
          </label>
          <label className="field">
            <span>PGN</span>
            <textarea rows={8} readOnly value={pgn} spellCheck={false} />
          </label>
          <div className="modal-actions">
            <button className="button" onClick={download}>
              Download .pgn
            </button>
            <button className="button primary" onClick={() => copy("pgn", pgn)}>
              {copied === "pgn" ? "Copied" : "Copy PGN"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}
