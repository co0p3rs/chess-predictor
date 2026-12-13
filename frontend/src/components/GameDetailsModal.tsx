import { useState } from "react";
import type { GameMeta } from "../types/chess";
import { Modal } from "./Modal";

interface GameDetailsModalProps {
  initial: GameMeta;
  onSave: (meta: GameMeta) => Promise<void>;
  onClose: () => void;
}

export function GameDetailsModal({ initial, onSave, onClose }: GameDetailsModalProps) {
  const [meta, setMeta] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!meta.title.trim()) {
      setError("A title is required.");
      return;
    }
    setSaving(true);
    try {
      await onSave(meta);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save.");
      setSaving(false);
    }
  };

  const field = (key: keyof GameMeta, label: string, placeholder = "") => (
    <label className="field">
      <span>{label}</span>
      <input
        value={meta[key]}
        placeholder={placeholder}
        maxLength={key === "event" ? 200 : 120}
        onChange={(e) => setMeta({ ...meta, [key]: e.target.value })}
      />
    </label>
  );

  return (
    <Modal title="Game details" onClose={onClose}>
      <form
        className="form-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && <div className="notice notice-error">{error}</div>}
        {field("title", "Title", "e.g. Club game vs. Alex")}
        <div className="field-row">
          {field("white", "White")}
          {field("black", "Black")}
        </div>
        {field("event", "Event (optional)")}
        <div className="modal-actions">
          <button type="button" className="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button primary" disabled={saving}>
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
