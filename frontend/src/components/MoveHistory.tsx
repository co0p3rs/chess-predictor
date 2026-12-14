import { useEffect, useRef } from "react";
import { MOVE_SYMBOLS, type MoveClass } from "../analysis/review";
import type { GameState } from "../types/chess";

interface MoveHistoryProps {
  game: GameState;
  viewPly: number;
  onSelect: (ply: number) => void;
  /** Game review verdicts by ply. */
  marks?: Map<number, MoveClass>;
}

interface Row {
  number: number;
  white: { ply: number; san: string } | null;
  black: { ply: number; san: string } | null;
}

function buildRows(game: GameState): Row[] {
  const rows: Row[] = [];
  for (const move of game.history) {
    // The FEN after a black move already carries the next move number.
    const fullmove = Number.parseInt(move.fen.split(" ")[5] ?? "1", 10);
    const number = move.color === "white" ? fullmove : fullmove - 1;
    const last = rows[rows.length - 1];
    if (move.color === "black" && last && last.number === number && !last.black) {
      last.black = move;
    } else if (move.color === "white") {
      rows.push({ number, white: move, black: null });
    } else {
      rows.push({ number, white: null, black: move });
    }
  }
  return rows;
}

export function MoveHistory({ game, viewPly, onSelect, marks }: MoveHistoryProps) {
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const rows = buildRows(game);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [viewPly]);

  const cell = (entry: Row["white"]) => {
    if (!entry) return <span className="move-cell empty">…</span>;
    const active = entry.ply === viewPly;
    const mark = marks?.get(entry.ply);
    const symbol = mark ? MOVE_SYMBOLS[mark] : undefined;
    return (
      <button
        ref={active ? activeRef : undefined}
        className={`move-cell ${active ? "active" : ""} ${entry.ply > viewPly ? "future" : ""} ${symbol ? mark : ""}`}
        onClick={() => onSelect(entry.ply)}
      >
        {entry.san}
        {symbol && <span className="move-symbol">{symbol}</span>}
      </button>
    );
  };

  return (
    <section className="card history-card">
      <header className="card-header">
        <h2>Moves</h2>
        <span className="muted small">
          {viewPly < game.ply ? `Viewing ply ${viewPly} of ${game.ply}` : `${game.ply} ply`}
        </span>
      </header>
      {rows.length === 0 ? (
        <p className="muted small">No moves yet. Drag a piece to start.</p>
      ) : (
        <div className="move-grid" role="list">
          {rows.map((row) => (
            <div className="move-row" role="listitem" key={row.number}>
              <span className="move-number">{row.number}.</span>
              {cell(row.white)}
              {cell(row.black)}
            </div>
          ))}
        </div>
      )}
      {game.status.is_game_over && <div className="result-line">{game.status.result}</div>}
    </section>
  );
}
