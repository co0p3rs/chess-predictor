import type { Color } from "../types/chess";
import { pieceGlyph, pieceValue } from "../utils/chess";

interface CapturedPiecesProps {
  side: Color;
  captured: string[];
  advantage: number;
}

export function CapturedPieces({ side, captured, advantage }: CapturedPiecesProps) {
  const sorted = [...captured].sort((a, b) => pieceValue(a) - pieceValue(b));
  const victimColor = side === "white" ? "black" : "white";
  return (
    <div className="captured" aria-label={`Pieces captured by ${side}`}>
      <span className={`captured-side-dot ${side}`} />
      <span className="captured-label">{side === "white" ? "White" : "Black"}</span>
      <span className={`captured-pieces ${victimColor}`}>
        {sorted.map((symbol, index) => (
          <span key={`${symbol}-${index}`}>{pieceGlyph(symbol)}</span>
        ))}
      </span>
      {advantage > 0 && <span className="captured-advantage">+{advantage}</span>}
    </div>
  );
}
