import type { Color, Evaluation } from "../types/chess";

const GLYPHS: Record<string, string> = { p: "♟", n: "♞", b: "♝", r: "♜", q: "♛", k: "♚" };
const VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function pieceGlyph(symbol: string): string {
  return GLYPHS[symbol.toLowerCase()] ?? "?";
}

export function pieceValue(symbol: string): number {
  return VALUES[symbol.toLowerCase()] ?? 0;
}

/** Map of occupied squares to FEN piece symbols. */
export function parsePlacement(fen: string): Map<string, string> {
  const squares = new Map<string, string>();
  const rows = (fen.split(" ")[0] ?? "").split("/");
  rows.forEach((row, rowIndex) => {
    let file = 0;
    for (const char of row) {
      const skip = Number.parseInt(char, 10);
      if (Number.isNaN(skip)) {
        squares.set(`${"abcdefgh"[file]}${8 - rowIndex}`, char);
        file += 1;
      } else {
        file += skip;
      }
    }
  });
  return squares;
}

export function findKing(fen: string, color: Color): string | null {
  const target = color === "white" ? "K" : "k";
  for (const [square, piece] of parsePlacement(fen)) {
    if (piece === target) return square;
  }
  return null;
}

export function sideToMove(fen: string): Color {
  return fen.split(" ")[1] === "b" ? "black" : "white";
}

/** Expected score for White (0-100) from a centipawn value, using the logistic model popularised by Lichess. */
export function whiteWinPercent(evaluation: Evaluation): number {
  if (evaluation.mate !== null) return evaluation.mate > 0 ? 100 : evaluation.mate < 0 ? 0 : 50;
  const cp = Math.max(-1500, Math.min(1500, evaluation.cp ?? 0));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

/** SAN moves with move numbers, e.g. "12... Nf6 13. Bg5 h6". */
export function formatLine(fen: string, sans: string[]): string {
  const fields = fen.split(" ");
  let number = Number.parseInt(fields[5] ?? "1", 10) || 1;
  let whiteToMove = fields[1] !== "b";
  return sans
    .map((san, index) => {
      let text: string;
      if (whiteToMove) {
        text = `${number}. ${san}`;
      } else {
        text = index === 0 ? `${number}... ${san}` : san;
        number += 1;
      }
      whiteToMove = !whiteToMove;
      return text;
    })
    .join(" ");
}

export function formatCount(value: number | null): string {
  if (value === null) return "–";
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(0)}k`;
  return String(value);
}

/** Short headline for the evaluation box, e.g. "White is better". */
export function evaluationHeadline(evaluation: Evaluation): string {
  if (evaluation.mate !== null) {
    if (evaluation.mate === 0) return "Checkmate";
    return `${evaluation.mate > 0 ? "White" : "Black"} mates in ${Math.abs(evaluation.mate)}`;
  }
  const cp = evaluation.cp ?? 0;
  const side = cp > 0 ? "White" : "Black";
  const size = Math.abs(cp);
  if (size <= 30) return "Equal";
  if (size <= 80) return `Slight edge for ${side}`;
  if (size <= 200) return `${side} is better`;
  if (size <= 500) return `${side} has a large advantage`;
  return `${side} is winning`;
}
