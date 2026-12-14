import type { StoredReview } from "../analysis/review";

export type Color = "white" | "black";

export interface PositionRequest {
  initial_fen: string;
  moves: string[];
}

export interface MoveRecord {
  ply: number;
  uci: string;
  san: string;
  color: Color;
  fen: string;
  is_capture: boolean;
  is_check: boolean;
}

export interface GameStatus {
  is_check: boolean;
  is_checkmate: boolean;
  is_stalemate: boolean;
  is_insufficient_material: boolean;
  is_seventyfive_moves: boolean;
  is_fivefold_repetition: boolean;
  can_claim_threefold_repetition: boolean;
  can_claim_fifty_moves: boolean;
  is_game_over: boolean;
  result: string;
  termination: string | null;
  winner: Color | null;
}

export interface Material {
  white: number;
  black: number;
  balance: number;
}

export interface GameState {
  initial_fen: string;
  fen: string;
  turn: Color;
  ply: number;
  fullmove_number: number;
  moves: string[];
  history: MoveRecord[];
  legal_moves: string[];
  last_move: string | null;
  status: GameStatus;
  captured: { by_white: string[]; by_black: string[] };
  material: Material;
  pgn: string;
}

export interface ImportResult {
  state: GameState;
  headers: Record<string, string>;
}

export interface AnalysisSettings {
  time_limit: number;
  depth: number | null;
  multipv: number;
}

export interface Evaluation {
  cp: number | null;
  mate: number | null;
  text: string;
}

export interface CandidateMove {
  rank: number;
  uci: string;
  san: string;
  evaluation: Evaluation;
  pv_uci: string[];
  pv_san: string[];
  depth: number | null;
}

export interface EngineAnalysis {
  engine_name: string;
  candidates: CandidateMove[];
  evaluation: Evaluation;
  depth: number | null;
  seldepth: number | null;
  nodes: number | null;
  nps: number | null;
  engine_time: number | null;
  elapsed: number;
}

export type Tone = "opportunity" | "threat" | "info";

export interface TacticalFinding {
  kind: string;
  tone: Tone;
  certainty: "certain" | "heuristic";
  squares: string[];
  message: string;
  move: string | null;
  engine_verdict: "confirmed" | "not_preferred" | null;
}

export interface PieceStatus {
  square: string;
  piece: string;
  color: Color;
  attackers: string[];
  defenders: string[];
  exchange_value: number | null;
}

export interface CaptureOption {
  uci: string;
  san: string;
  captured: string;
  exchange_value: number;
  verdict: "winning" | "equal" | "losing";
}

export interface CheckOption {
  uci: string;
  san: string;
  is_mate: boolean;
}

export interface Fork {
  square: string;
  piece: string;
  color: Color;
  targets: string[];
  move_san: string | null;
}

export interface Pin {
  pinned_square: string;
  pinned_piece: string;
  pinner_square: string;
  pinner_piece: string;
  king_square: string;
  color: Color;
}

export interface TacticalReport {
  side_to_move: Color;
  material: Material & { description: string };
  attacked: PieceStatus[];
  undefended: PieceStatus[];
  hanging: PieceStatus[];
  captures: CaptureOption[];
  checks: CheckOption[];
  mate_in_one: string[];
  mate_threats: string[];
  forks: Fork[];
  fork_opportunities: Fork[];
  pins: Pin[];
  findings: TacticalFinding[];
}

export interface TerminalInfo {
  termination: string;
  result: string;
  winner: Color | null;
}

export interface AnalysisResponse {
  fen: string;
  ply: number;
  moves: string[];
  side_to_move: Color;
  settings: AnalysisSettings;
  engine: EngineAnalysis | null;
  engine_error: string | null;
  /** False while the engine is still loading or searching; partial results are shown progressively. */
  complete: boolean;
  cached: boolean;
  terminal: TerminalInfo | null;
  tactics: TacticalReport;
  explanation: string[];
}

export interface StoredGame {
  id: string;
  title: string;
  white: string;
  black: string;
  event: string | null;
  initial_fen: string;
  moves: string[];
  result: string;
  move_count: number;
  created_at: string;
  updated_at: string;
  review?: StoredReview;
}

export interface GameMeta {
  title: string;
  white: string;
  black: string;
  event: string;
}
