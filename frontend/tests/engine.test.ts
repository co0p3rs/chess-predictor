import { describe, expect, it } from "vitest";
import { SearchCancelledError, UciEngine } from "../src/engine/engine";
import { buildEngineAnalysis, parseInfo, toWhiteEvaluation } from "../src/engine/uci";
import { START_FEN } from "../src/chess/rules";
import { FakeTransport } from "./helpers";

function setup(configure: (transport: FakeTransport) => void = () => undefined) {
  const transports: FakeTransport[] = [];
  const engine = new UciEngine(
    () => {
      const transport = new FakeTransport();
      configure(transport);
      transports.push(transport);
      return transport;
    },
    { initTimeoutMs: 200, searchSlackMs: 200 },
  );
  return { engine, transports, current: () => transports[transports.length - 1]! };
}

const search = (moves: string[] = [], extra: Partial<Parameters<UciEngine["analyse"]>[0]> = {}) => ({
  initialFen: START_FEN,
  moves,
  timeLimit: 0.1,
  depth: null,
  multipv: 1,
  ...extra,
});

describe("UCI info parsing", () => {
  it("parses a full info line", () => {
    const info = parseInfo("info depth 18 seldepth 25 multipv 2 score cp -34 nodes 123456 nps 654321 hashfull 10 time 188 pv e7e5 g1f3 b8c6");
    expect(info).toEqual({
      multipv: 2,
      depth: 18,
      seldepth: 25,
      nodes: 123456,
      nps: 654321,
      time: 188,
      score: { kind: "cp", value: -34 },
      pv: ["e7e5", "g1f3", "b8c6"],
    });
  });

  it("keeps bound scores and ignores strings and lines without a PV", () => {
    expect(parseInfo("info depth 10 score cp 20 lowerbound nodes 5 pv e2e4")).toMatchObject({ score: { kind: "cp", value: 20 }, nodes: 5, pv: ["e2e4"] });
    expect(parseInfo("info string NNUE evaluation enabled")).toBeNull();
    expect(parseInfo("info depth 3 currmove e2e4 currmovenumber 1")).toBeNull();
  });

  it("converts side-to-move scores to White's perspective", () => {
    expect(toWhiteEvaluation({ kind: "cp", value: 135 }, true)).toEqual({ cp: 135, mate: null, text: "+1.35" });
    expect(toWhiteEvaluation({ kind: "cp", value: 40 }, false)).toEqual({ cp: -40, mate: null, text: "-0.40" });
    expect(toWhiteEvaluation({ kind: "mate", value: 3 }, false)).toEqual({ cp: null, mate: -3, text: "#-3" });
  });

  it("builds candidates with SAN lines and skips illegal PVs", () => {
    const lines = [
      parseInfo("info depth 12 multipv 1 score cp 30 nodes 1 nps 1 time 50 pv e2e4 e7e5 g1f3")!,
      parseInfo("info depth 12 multipv 2 score cp 20 pv a1a5")!,
      parseInfo("info depth 12 multipv 3 score cp 10 pv d2d4 d7d5")!,
    ];
    const analysis = buildEngineAnalysis(START_FEN, lines, "Fake", 120);
    expect(analysis?.candidates.map((c) => c.san)).toEqual(["e4", "d4"]);
    expect(analysis?.candidates[0]?.pv_san).toEqual(["e4", "e5", "Nf3"]);
    expect(analysis?.candidates.map((c) => c.rank)).toEqual([1, 2]);
    expect(analysis?.engine_time).toBe(0.05);
    expect(buildEngineAnalysis(START_FEN, [], "Fake", 0)).toBeNull();
  });
});

describe("UciEngine", () => {
  it("initialises once and reports its name", async () => {
    const { engine, transports } = setup();
    const result = await engine.analyse(search());
    expect(result.lines[0]?.pv[0]).toBe("e2e4");
    expect(engine.status).toMatchObject({ state: "ready", name: "FakeFish 1" });
    await engine.analyse(search());
    expect(transports).toHaveLength(1);
  });

  it("configures threads only for multi-threaded engines", async () => {
    const single = setup();
    await single.engine.analyse(search());
    expect(single.current().commands.some((c) => c.includes("name Threads"))).toBe(false);

    const transport = new FakeTransport();
    const threaded = new UciEngine(() => transport, { threads: 4 });
    await threaded.analyse(search());
    expect(transport.commands).toContain("setoption name Threads value 4");
    expect(threaded.status.threads).toBe(4);
  });

  it("sends the root position with the move history", async () => {
    const { engine, current } = setup();
    await engine.analyse(search(["e2e4", "e7e5"], { depth: 12, multipv: 3, timeLimit: 0.5 }));
    expect(current().commands).toContain(`position fen ${START_FEN} moves e2e4 e7e5`);
    expect(current().commands).toContain("setoption name MultiPV value 3");
    expect(current().commands).toContain("go movetime 500 depth 12");
  });

  it("keeps one line per root move when lines change slots between depths", async () => {
    const { engine } = setup((t) => {
      t.infoLines = [
        "info depth 17 multipv 1 score cp 40 pv d2d4 d7d5",
        "info depth 17 multipv 2 score cp 35 pv b1c3 d7d5",
        "info depth 17 multipv 3 score cp 30 pv g1f3 d7d5",
        "info depth 18 multipv 1 score cp 41 pv d2d4 d7d5",
        "info depth 18 multipv 2 score cp 34 pv g1f3 d7d5",
        "info depth 18 multipv 3 score cp 28 upperbound pv b1c3 d7d5",
      ];
    });
    const result = await engine.analyse(search([], { multipv: 3 }));
    const roots = [...result.lines].sort((a, b) => a.multipv - b.multipv).map((line) => line.pv[0]);
    expect(roots).toEqual(["d2d4", "g1f3", "b1c3"]);
  });

  it("stops the running search and drops superseded queued searches", async () => {
    const { engine, current } = setup((t) => (t.delayMs = 200));
    const first = engine.analyse(search(["e2e4"], { timeLimit: 5 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = engine.analyse(search(["d2d4"]));
    const third = engine.analyse(search(["c2c4"]));

    const [a, b, c] = await Promise.allSettled([first, second, third]);
    expect(a.status === "fulfilled" && a.value.stopped).toBe(true);
    expect(b.status === "rejected" && b.reason instanceof SearchCancelledError).toBe(true);
    expect(c.status).toBe("fulfilled");
    expect(current().searches).toHaveLength(2);
    expect(current().commands).toContain("stop");
  });

  it("stops a search when its signal aborts", async () => {
    const { engine, current } = setup((t) => (t.delayMs = 1000));
    const controller = new AbortController();
    const pending = engine.analyse(search([], { timeLimit: 5, signal: controller.signal }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    controller.abort();
    const result = await pending;
    expect(result.stopped).toBe(true);
    expect(current().commands).toContain("stop");
  });

  it("restarts after the worker crashes", async () => {
    const { engine, transports } = setup((t) => (t.delayMs = 500));
    const pending = engine.analyse(search([], { timeLimit: 2 }));
    await new Promise((resolve) => setTimeout(resolve, 20));
    transports[0]!.crash();
    await expect(pending).rejects.toThrow("worker crashed");
    expect(engine.status.state).toBe("error");
    expect(transports[0]!.terminated).toBe(true);

    const recovered = await engine.analyse(search([], { timeLimit: 1 }));
    expect(recovered.lines).toHaveLength(1);
    expect(engine.status.state).toBe("ready");
    expect(transports).toHaveLength(2);
  });

  it("reports an engine that never answers", async () => {
    const { engine } = setup((t) => (t.silent = true));
    await expect(engine.analyse(search())).rejects.toThrow(/did not answer/);
    expect(engine.status.state).toBe("error");
  });
});
