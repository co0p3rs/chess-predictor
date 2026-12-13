/**
 * Minimal mailbox board with attack and pin geometry. chess.js covers legal move generation; tactical
 * analysis additionally needs attackers under modified occupancy (for static exchange evaluation),
 * which chess.js does not expose.
 */

export type PieceType = "p" | "n" | "b" | "r" | "q" | "k";
export type Side = "w" | "b";

export interface BoardPiece {
  type: PieceType;
  color: Side;
}

export type Board = (BoardPiece | null)[];

const FILES = "abcdefgh";

const KNIGHT_STEPS: [number, number][] = [
  [1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2],
];
const KING_STEPS: [number, number][] = [
  [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1],
];
const ORTHOGONAL: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAGONAL: [number, number][] = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

export const opposite = (side: Side): Side => (side === "w" ? "b" : "w");

export function squareIndex(name: string): number {
  return FILES.indexOf(name[0] ?? "") + (Number(name[1]) - 1) * 8;
}

export function squareName(index: number): string {
  return `${FILES[index % 8]}${Math.floor(index / 8) + 1}`;
}

function step(square: number, df: number, dr: number): number {
  const file = (square % 8) + df;
  const rank = Math.floor(square / 8) + dr;
  return file < 0 || file > 7 || rank < 0 || rank > 7 ? -1 : rank * 8 + file;
}

export function parseBoard(fen: string): Board {
  const board: Board = new Array<BoardPiece | null>(64).fill(null);
  const rows = (fen.split(" ")[0] ?? "").split("/");
  rows.forEach((row, rowIndex) => {
    const rank = 7 - rowIndex;
    let file = 0;
    for (const char of row) {
      if (/\d/.test(char)) {
        file += Number(char);
      } else {
        board[rank * 8 + file] = {
          type: char.toLowerCase() as PieceType,
          color: char === char.toUpperCase() ? "w" : "b",
        };
        file += 1;
      }
    }
  });
  return board;
}

export function pieceSymbol(piece: BoardPiece): string {
  return piece.color === "w" ? piece.type.toUpperCase() : piece.type;
}

function slidesAlong(type: PieceType, diagonal: boolean): boolean {
  return type === "q" || (diagonal ? type === "b" : type === "r");
}

/** Squares holding pieces of `side` that attack `target` given the current occupancy. */
export function attackers(board: Board, side: Side, target: number): number[] {
  const found: number[] = [];
  const isAt = (square: number, types: PieceType[]) => {
    const piece = square >= 0 ? board[square] : null;
    return piece != null && piece.color === side && types.includes(piece.type);
  };

  const pawnRank = side === "w" ? -1 : 1;
  for (const df of [-1, 1]) {
    const square = step(target, df, pawnRank);
    if (isAt(square, ["p"])) found.push(square);
  }
  for (const [df, dr] of KNIGHT_STEPS) {
    const square = step(target, df, dr);
    if (isAt(square, ["n"])) found.push(square);
  }
  for (const [df, dr] of KING_STEPS) {
    const square = step(target, df, dr);
    if (isAt(square, ["k"])) found.push(square);
  }
  for (const [rays, diagonal] of [[ORTHOGONAL, false], [DIAGONAL, true]] as const) {
    for (const [df, dr] of rays) {
      let square = step(target, df, dr);
      while (square >= 0) {
        const piece = board[square];
        if (piece) {
          if (piece.color === side && slidesAlong(piece.type, diagonal)) found.push(square);
          break;
        }
        square = step(square, df, dr);
      }
    }
  }
  return found.sort((a, b) => a - b);
}

/** Squares attacked by the piece on `from` (including squares occupied by either side). */
export function attacksFrom(board: Board, from: number): number[] {
  const piece = board[from];
  if (!piece) return [];
  const squares: number[] = [];
  const add = (square: number) => square >= 0 && squares.push(square);

  switch (piece.type) {
    case "p":
      add(step(from, -1, piece.color === "w" ? 1 : -1));
      add(step(from, 1, piece.color === "w" ? 1 : -1));
      break;
    case "n":
      KNIGHT_STEPS.forEach(([df, dr]) => add(step(from, df, dr)));
      break;
    case "k":
      KING_STEPS.forEach(([df, dr]) => add(step(from, df, dr)));
      break;
    default: {
      const rays = piece.type === "b" ? DIAGONAL : piece.type === "r" ? ORTHOGONAL : [...ORTHOGONAL, ...DIAGONAL];
      for (const [df, dr] of rays) {
        let square = step(from, df, dr);
        while (square >= 0) {
          squares.push(square);
          if (board[square]) break;
          square = step(square, df, dr);
        }
      }
    }
  }
  return squares.sort((a, b) => a - b);
}

export function kingSquare(board: Board, side: Side): number | null {
  const index = board.findIndex((piece) => piece?.type === "k" && piece.color === side);
  return index >= 0 ? index : null;
}

export interface PinInfo {
  pinner: number;
  /** Squares between the king (exclusive) and the pinner (inclusive) along which the pinned piece may move. */
  ray: Set<number>;
}

/** Absolute pin of the piece on `square` against its own king, if any. */
export function pinOf(board: Board, square: number): PinInfo | null {
  const piece = board[square];
  if (!piece || piece.type === "k") return null;
  const king = kingSquare(board, piece.color);
  if (king === null) return null;

  const df = Math.sign((square % 8) - (king % 8));
  const dr = Math.sign(Math.floor(square / 8) - Math.floor(king / 8));
  const fileGap = Math.abs((square % 8) - (king % 8));
  const rankGap = Math.abs(Math.floor(square / 8) - Math.floor(king / 8));
  const aligned = fileGap === 0 || rankGap === 0 || fileGap === rankGap;
  if (!aligned) return null;

  const diagonal = df !== 0 && dr !== 0;
  const ray = new Set<number>();
  let current = step(king, df, dr);
  let passedPiece = false;
  while (current >= 0) {
    ray.add(current);
    const occupant = board[current];
    if (occupant) {
      if (!passedPiece) {
        if (current !== square) return null;
        passedPiece = true;
      } else {
        return occupant.color !== piece.color && slidesAlong(occupant.type, diagonal) ? { pinner: current, ray } : null;
      }
    }
    current = step(current, df, dr);
  }
  return null;
}
