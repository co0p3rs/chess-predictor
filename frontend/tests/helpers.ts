import { createRequire } from "node:module";
import type { EngineTransport } from "../src/engine/engine";

/**
 * Scripted UCI engine. `go` emits the configured info lines after `delayMs`, then `bestmove`;
 * `stop` ends the current search immediately, as a real engine does.
 */
export class FakeTransport implements EngineTransport {
  readonly commands: string[] = [];
  infoLines: string[] = ["info depth 10 seldepth 12 multipv 1 score cp 25 nodes 1000 nps 100000 time 10 pv e2e4 e7e5"];
  delayMs = 0;
  silent = false;
  private lineListener: (line: string) => void = () => undefined;
  private failureListener: (message: string) => void = () => undefined;
  private searchTimer: ReturnType<typeof setTimeout> | null = null;
  terminated = false;

  send(command: string): void {
    this.commands.push(command);
    if (this.silent) return;
    const emit = (line: string) => queueMicrotask(() => this.lineListener(line));
    if (command === "uci") {
      emit("id name FakeFish 1");
      emit("uciok");
    } else if (command === "isready") {
      emit("readyok");
    } else if (command.startsWith("go")) {
      this.searchTimer = setTimeout(() => this.finish(), this.delayMs);
    } else if (command === "stop" && this.searchTimer) {
      clearTimeout(this.searchTimer);
      this.finish();
    }
  }

  private finish() {
    this.searchTimer = null;
    for (const line of this.infoLines) this.lineListener(line);
    const best = /pv (\S+)/.exec(this.infoLines[0] ?? "")?.[1] ?? "(none)";
    this.lineListener(`bestmove ${best}`);
  }

  crash(message = "worker crashed") {
    if (this.searchTimer) clearTimeout(this.searchTimer);
    this.searchTimer = null;
    this.failureListener(message);
  }

  get searches(): string[] {
    return this.commands.filter((command) => command.startsWith("position"));
  }

  onLine(listener: (line: string) => void): void {
    this.lineListener = listener;
  }

  onFailure(listener: (message: string) => void): void {
    this.failureListener = listener;
  }

  terminate(): void {
    this.terminated = true;
    if (this.searchTimer) clearTimeout(this.searchTimer);
  }
}

interface NodeStockfish {
  processCommand(command: string): void;
  terminate(): void;
}

/** The same WebAssembly engine the browser loads, driven through its Node.js entry point. */
export function createNodeStockfishTransport(): EngineTransport {
  const require = createRequire(import.meta.url);
  const load = require("stockfish") as (flavor: string, onMessage: (line: string) => void) => NodeStockfish;
  let lineListener: (line: string) => void = () => undefined;
  const engine = load("lite-single", (output) => {
    String(output)
      .split("\n")
      .forEach((line) => line && lineListener(line));
  });
  return {
    send: (command) => engine.processCommand(command),
    onLine: (listener) => {
      lineListener = listener;
    },
    onFailure: () => undefined,
    terminate: () => engine.terminate(),
  };
}
