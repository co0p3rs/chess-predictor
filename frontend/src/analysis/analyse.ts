import type {
  AnalysisResponse,
  AnalysisSettings,
  EngineAnalysis,
  PositionRequest,
  TacticalReport,
  TerminalInfo,
} from "../types/chess";
import { colorName, replayLine, statusOf } from "../chess/rules";
import { analyseTactics } from "../chess/tactics";
import { SearchCancelledError, type UciEngine } from "../engine/engine";
import { buildEngineAnalysis } from "../engine/uci";
import { analysisCacheKey, LRUCache } from "./cache";
import { buildExplanation } from "./explain";

export const ANALYSIS_LIMITS = { maxTime: 20, maxDepth: 40, maxMultipv: 5 } as const;
const PROGRESS_INTERVAL_MS = 200;

const defaultCache = new LRUCache<string, EngineAnalysis>(256);

export function clampSettings(settings: AnalysisSettings): AnalysisSettings {
  return {
    time_limit: Math.min(Math.max(settings.time_limit, 0.1), ANALYSIS_LIMITS.maxTime),
    depth: settings.depth ? Math.min(Math.max(1, settings.depth), ANALYSIS_LIMITS.maxDepth) : null,
    multipv: Math.min(Math.max(1, settings.multipv), ANALYSIS_LIMITS.maxMultipv),
  };
}

/** Mark opportunity findings that the engine's top move does or does not realize. */
export function annotateWithEngine(tactics: TacticalReport, engine: EngineAnalysis): TacticalReport {
  const best = engine.candidates[0]?.uci;
  return {
    ...tactics,
    findings: tactics.findings.map((finding) =>
      finding.tone === "opportunity" && finding.move !== null
        ? { ...finding, engine_verdict: finding.move === best ? "confirmed" : "not_preferred" }
        : finding,
    ),
  };
}

export interface AnalyseOptions {
  engine: UciEngine | null;
  signal?: AbortSignal;
  /** Called with tactics-only and partial engine results while the search runs. */
  onProgress?: (partial: AnalysisResponse) => void;
  cache?: LRUCache<string, EngineAnalysis>;
}

/**
 * Analyse one position: rule-based tactics immediately, then Stockfish with progressive updates.
 * Rejects with `SearchCancelledError` when aborted or superseded; callers should ignore that error.
 */
export async function analysePosition(
  position: PositionRequest,
  requested: AnalysisSettings,
  { engine, signal, onProgress, cache = defaultCache }: AnalyseOptions,
): Promise<AnalysisResponse> {
  const settings = clampSettings(requested);
  const replay = replayLine(position.initial_fen, position.moves);
  const fen = replay.chess.fen();
  const status = statusOf(replay);
  const tactics = analyseTactics(fen);
  const terminal: TerminalInfo | null = status.termination
    ? { termination: status.termination, result: status.result, winner: status.winner }
    : null;

  const respond = (result: EngineAnalysis | null, extra: { complete: boolean; cached?: boolean; error?: string | null }): AnalysisResponse => {
    const annotated = result ? annotateWithEngine(tactics, result) : tactics;
    return {
      fen,
      ply: replay.history.length,
      moves: [...position.moves],
      side_to_move: colorName(replay.chess.turn()),
      settings,
      engine: result,
      engine_error: extra.error ?? null,
      complete: extra.complete,
      cached: extra.cached ?? false,
      terminal,
      tactics: annotated,
      explanation: buildExplanation({ fen, engine: result, enginePending: !extra.complete, tactics: annotated, terminal, status }),
    };
  };

  if (terminal) return respond(null, { complete: true });

  const key = analysisCacheKey(replay, settings);
  const hit = cache.get(key);
  if (hit) return respond(hit, { complete: true, cached: true });
  if (!engine) return respond(null, { complete: true, error: "This browser cannot run the Stockfish engine (WebAssembly or Web Workers are unavailable)." });

  onProgress?.(respond(null, { complete: false }));
  const started = performance.now();
  let lastProgress = 0;
  const engineName = () => engine.status.name ?? "Stockfish";
  try {
    const result = await engine.analyse({
      initialFen: replay.initialFen,
      moves: position.moves,
      timeLimit: settings.time_limit,
      depth: settings.depth,
      multipv: settings.multipv,
      signal,
      onInfo: (lines) => {
        const now = performance.now();
        if (!onProgress || now - lastProgress < PROGRESS_INTERVAL_MS) return;
        lastProgress = now;
        const partial = buildEngineAnalysis(fen, lines, engineName(), now - started);
        if (partial) onProgress(respond(partial, { complete: false }));
      },
    });
    if (signal?.aborted) throw new SearchCancelledError();
    const analysis = buildEngineAnalysis(fen, result.lines, engineName(), performance.now() - started);
    if (!analysis) return respond(null, { complete: true, error: "The engine returned no usable result for this position." });
    if (!result.stopped) cache.set(key, analysis);
    return respond(analysis, { complete: true });
  } catch (error) {
    if (error instanceof SearchCancelledError || signal?.aborted) throw new SearchCancelledError();
    return respond(null, { complete: true, error: error instanceof Error ? error.message : "Engine analysis failed." });
  }
}
