import { useMemo, useState, type CSSProperties } from "react";
import { Chessboard, type Arrow } from "react-chessboard";
import type { Color } from "../types/chess";
import { parsePlacement, pieceGlyph, sideToMove } from "../utils/chess";

interface ChessBoardProps {
  fen: string;
  orientation: Color;
  legalMoves: string[] | null;
  lastMove: string | null;
  checkSquare: string | null;
  arrows: Arrow[];
  highlights: Record<string, string>;
  onMove: (uci: string) => void;
}

const LAST_MOVE = "rgba(250, 204, 21, 0.38)";
const SELECTED = "rgba(56, 189, 248, 0.5)";

export function ChessBoard({ fen, orientation, legalMoves, lastMove, checkSquare, arrows, highlights, onMove }: ChessBoardProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const [promotion, setPromotion] = useState<{ from: string; to: string } | null>(null);
  const [trackedFen, setTrackedFen] = useState(fen);

  // Selection and pending promotion belong to a specific position; drop them when it changes.
  if (trackedFen !== fen) {
    setTrackedFen(fen);
    setSelected(null);
    setPromotion(null);
  }

  const placement = useMemo(() => parsePlacement(fen), [fen]);
  const moves = legalMoves ?? [];

  const destinations = useMemo(
    () => (selected ? moves.filter((m) => m.startsWith(selected)).map((m) => m.slice(2, 4)) : []),
    [moves, selected],
  );

  const attemptMove = (from: string, to: string): boolean => {
    const candidates = moves.filter((m) => m.slice(0, 4) === from + to);
    setSelected(null);
    if (candidates.length === 0) return false;
    if (candidates.some((m) => m.length === 5)) {
      setPromotion({ from, to });
      return false;
    }
    onMove(candidates[0]!);
    return true;
  };

  const canMoveFrom = (square: string) => moves.some((m) => m.startsWith(square));

  const squareStyles = useMemo(() => {
    const styles: Record<string, CSSProperties> = {};
    const add = (square: string, style: CSSProperties) => {
      styles[square] = { ...styles[square], ...style };
    };
    if (lastMove) {
      add(lastMove.slice(0, 2), { backgroundColor: LAST_MOVE });
      add(lastMove.slice(2, 4), { backgroundColor: LAST_MOVE });
    }
    for (const [square, color] of Object.entries(highlights)) {
      add(square, { boxShadow: `inset 0 0 0 4px ${color}` });
    }
    if (checkSquare) {
      add(checkSquare, {
        background: "radial-gradient(circle, rgba(239,68,68,0.95) 0%, rgba(239,68,68,0.55) 40%, transparent 72%)",
      });
    }
    if (selected) add(selected, { backgroundColor: SELECTED });
    for (const square of destinations) {
      add(square, {
        backgroundImage: placement.has(square)
          ? "radial-gradient(circle, transparent 58%, rgba(15, 23, 42, 0.45) 60%)"
          : "radial-gradient(circle, rgba(15, 23, 42, 0.4) 20%, transparent 22%)",
      });
    }
    return styles;
  }, [lastMove, highlights, checkSquare, selected, destinations, placement]);

  const promotionColor = sideToMove(fen);

  return (
    <div className="board-wrapper">
      <Chessboard
        options={{
          id: "analysis-board",
          position: fen,
          boardOrientation: orientation,
          arrows,
          squareStyles,
          allowDrawingArrows: true,
          animationDurationInMs: 180,
          darkSquareStyle: { backgroundColor: "#7a94a8" },
          lightSquareStyle: { backgroundColor: "#dfe6ec" },
          boardStyle: { borderRadius: "6px", overflow: "hidden", boxShadow: "0 20px 50px rgba(0,0,0,0.45)" },
          dropSquareStyle: { boxShadow: "inset 0 0 0 3px rgba(56, 189, 248, 0.85)" },
          canDragPiece: ({ square }) => square !== null && canMoveFrom(square),
          onPieceDrag: ({ square }) => setSelected(square),
          onPieceDragCancel: () => setSelected(null),
          onPieceDrop: ({ sourceSquare, targetSquare }) => (targetSquare ? attemptMove(sourceSquare, targetSquare) : false),
          onSquareClick: ({ square }) => {
            if (selected && destinations.includes(square)) {
              attemptMove(selected, square);
            } else if (square !== selected && canMoveFrom(square)) {
              setSelected(square);
            } else {
              setSelected(null);
            }
          },
        }}
      />
      {promotion && (
        <div className="promotion-overlay" role="dialog" aria-label="Choose promotion piece">
          <div className="promotion-dialog">
            <span>Promote to</span>
            <div className="promotion-options">
              {(["q", "r", "b", "n"] as const).map((piece) => (
                <button
                  key={piece}
                  className={`promotion-piece ${promotionColor}`}
                  onClick={() => {
                    onMove(`${promotion.from}${promotion.to}${piece}`);
                    setPromotion(null);
                  }}
                >
                  {pieceGlyph(piece)}
                </button>
              ))}
            </div>
            <button className="link-button" onClick={() => setPromotion(null)}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
