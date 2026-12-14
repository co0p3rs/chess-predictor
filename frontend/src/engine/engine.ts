import { parseInfo, type InfoLine } from "./uci";

/** Line-oriented UCI channel: a Web Worker in the browser, or the Node build of the engine in tests. */
export interface EngineTransport {
  send(command: string): void;
  onLine(listener: (line: string) => void): void;
  onFailure(listener: (message: string) => void): void;
  terminate(): void;
}

export type EngineState = "idle" | "loading" | "ready" | "error";

export interface EngineSnapshot {
  state: EngineState;
  name: string | null;
  error: string | null;
  threads: number;
}

export interface SearchRequest {
  /** Root position and moves are sent separately so the engine sees the game history (repetitions). */
  initialFen: string;
  moves: readonly string[];
  timeLimit: number;
  depth: number | null;
  multipv: number;
  signal?: AbortSignal;
  onInfo?: (lines: InfoLine[]) => void;
}

export interface SearchResult {
  lines: InfoLine[];
  /** True when the search was stopped early (aborted or superseded) rather than reaching its limit. */
  stopped: boolean;
}

export class SearchCancelledError extends Error {
  constructor() {
    super("Search cancelled");
    this.name = "SearchCancelledError";
  }
}

export interface EngineOptions {
  hashMb?: number;
  /** Search threads; only multi-threaded builds honour values above 1. */
  threads?: number;
  initTimeoutMs?: number;
  /** Extra time allowed beyond the requested search time before the engine is considered hung. */
  searchSlackMs?: number;
}

interface ActiveSearch {
  lines: Map<number, InfoLine>;
  stopped: boolean;
  onInfo?: (lines: InfoLine[]) => void;
  resolve: () => void;
  reject: (error: Error) => void;
}

/**
 * A single UCI engine process with latest-wins scheduling.
 *
 * Only one search runs at a time. Starting a new search stops the current one immediately and drops any
 * request that was waiting, so rapid navigation never queues stale work.
 */
export class UciEngine {
  private transport: EngineTransport | null = null;
  private snapshot: EngineSnapshot;
  private readonly listeners = new Set<(snapshot: EngineSnapshot) => void>();
  private readyPromise: Promise<void> | null = null;
  private pendingReply: { token: string; resolve: () => void; reject: (error: Error) => void } | null = null;
  private active: ActiveSearch | null = null;
  private queue: Promise<void> = Promise.resolve();
  private generation = 0;
  private readonly options: Required<EngineOptions>;

  constructor(
    private readonly createTransport: () => EngineTransport,
    options: EngineOptions = {},
  ) {
    this.options = { hashMb: 32, threads: 1, initTimeoutMs: 30_000, searchSlackMs: 5_000, ...options };
    this.snapshot = { state: "idle", name: null, error: null, threads: this.options.threads };
  }

  get status(): EngineSnapshot {
    return this.snapshot;
  }

  subscribe(listener: (snapshot: EngineSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private setStatus(next: Partial<EngineSnapshot>) {
    this.snapshot = { ...this.snapshot, ...next };
    this.listeners.forEach((listener) => listener(this.snapshot));
  }

  /** Load the engine (once) and wait until it accepts commands. */
  ready(): Promise<void> {
    if (!this.readyPromise) {
      this.readyPromise = this.start().catch((error: unknown) => {
        this.readyPromise = null;
        this.shutdownTransport();
        const message = error instanceof Error ? error.message : String(error);
        this.setStatus({ state: "error", error: message });
        throw error;
      });
    }
    return this.readyPromise;
  }

  private async start(): Promise<void> {
    this.setStatus({ state: "loading", error: null });
    const transport = this.createTransport();
    this.transport = transport;
    transport.onLine((line) => this.handleLine(line));
    transport.onFailure((message) => this.handleFailure(message));

    await this.request("uci", "uciok", this.options.initTimeoutMs);
    if (this.options.threads > 1) transport.send(`setoption name Threads value ${this.options.threads}`);
    transport.send(`setoption name Hash value ${this.options.hashMb}`);
    await this.request("isready", "readyok", this.options.initTimeoutMs);
    this.setStatus({ state: "ready" });
  }

  private request(command: string, token: string, timeoutMs: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingReply = null;
        reject(new Error(`The engine did not answer "${command}" in time`));
      }, timeoutMs);
      this.pendingReply = {
        token,
        resolve: () => {
          clearTimeout(timer);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      this.transport?.send(command);
    });
  }

  private handleLine(line: string) {
    if (line.startsWith("id name ")) {
      this.setStatus({ name: line.slice("id name ".length).trim() });
      return;
    }
    if (this.pendingReply && line.trim() === this.pendingReply.token) {
      const { resolve } = this.pendingReply;
      this.pendingReply = null;
      resolve();
      return;
    }
    const search = this.active;
    if (!search) return;
    if (line.startsWith("info ")) {
      const info = parseInfo(line);
      if (info) {
        // Until a MultiPV block is fully printed, slots not yet reprinted hold the previous depth's
        // lines, whose root moves may have moved to another slot.
        for (const [slot, other] of search.lines) {
          if (slot !== info.multipv && other.pv[0] === info.pv[0]) search.lines.delete(slot);
        }
        search.lines.set(info.multipv, info);
        search.onInfo?.([...search.lines.values()]);
      }
    } else if (line.startsWith("bestmove")) {
      search.resolve();
    }
  }

  private handleFailure(message: string) {
    const search = this.active;
    const pending = this.pendingReply;
    this.readyPromise = null;
    this.shutdownTransport();
    pending?.reject(new Error(message));
    this.setStatus({ state: "error", error: message });
    search?.reject(new Error(message));
  }

  private shutdownTransport() {
    this.transport?.terminate();
    this.transport = null;
    this.pendingReply = null;
  }

  /** Run a search. Rejects with `SearchCancelledError` if a newer search replaces it before it starts. */
  analyse(request: SearchRequest): Promise<SearchResult> {
    const generation = ++this.generation;
    if (this.active) {
      this.active.stopped = true;
      this.transport?.send("stop");
    }
    const run = this.queue.then(() => this.runSearch(request, generation));
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async runSearch(request: SearchRequest, generation: number): Promise<SearchResult> {
    const cancelled = () => generation !== this.generation || request.signal?.aborted === true;
    if (cancelled()) throw new SearchCancelledError();
    // After a crash the transport has been discarded, so this transparently starts a fresh engine.
    await this.ready();
    if (cancelled()) throw new SearchCancelledError();

    const transport = this.transport;
    if (!transport) throw new Error("The engine is not running");
    transport.send(`setoption name MultiPV value ${request.multipv}`);
    await this.request("isready", "readyok", this.options.initTimeoutMs);
    if (cancelled()) throw new SearchCancelledError();

    const search: ActiveSearch = {
      lines: new Map(),
      stopped: false,
      onInfo: request.onInfo,
      resolve: () => undefined,
      reject: () => undefined,
    };
    const done = new Promise<void>((resolve, reject) => {
      search.resolve = resolve;
      search.reject = reject;
    });
    const onAbort = () => {
      search.stopped = true;
      transport.send("stop");
    };
    request.signal?.addEventListener("abort", onAbort, { once: true });
    const movetime = Math.max(50, Math.round(request.timeLimit * 1000));
    const watchdog = setTimeout(() => {
      this.handleFailure("The engine stopped responding");
    }, movetime + this.options.searchSlackMs);

    this.active = search;
    const position = request.moves.length > 0 ? `${request.initialFen} moves ${request.moves.join(" ")}` : request.initialFen;
    transport.send(`position fen ${position}`);
    transport.send(`go movetime ${movetime}${request.depth ? ` depth ${request.depth}` : ""}`);
    try {
      await done;
    } finally {
      clearTimeout(watchdog);
      request.signal?.removeEventListener("abort", onAbort);
      this.active = null;
    }
    return { lines: [...search.lines.values()], stopped: search.stopped };
  }

  terminate() {
    this.generation += 1;
    this.active?.reject(new SearchCancelledError());
    this.active = null;
    this.readyPromise = null;
    this.shutdownTransport();
    this.setStatus({ state: "idle" });
  }
}

export function createWorkerTransport(url: string): EngineTransport {
  const worker = new Worker(url);
  return {
    send: (command) => worker.postMessage(command),
    onLine: (listener) => {
      worker.addEventListener("message", (event: MessageEvent) => {
        if (typeof event.data === "string") event.data.split("\n").forEach((line) => line && listener(line));
      });
    },
    onFailure: (listener) => {
      worker.addEventListener("error", (event) => {
        event.preventDefault();
        listener(event.message || "The engine failed to load");
      });
    },
    terminate: () => worker.terminate(),
  };
}
