import { describe, expect, it } from "vitest";
import { parseBoard, squareIndex } from "../src/chess/board";
import { START_FEN } from "../src/chess/rules";
import { analyseTactics, staticExchange } from "../src/chess/tactics";

const see = (fen: string, square: string, side: "w" | "b") => staticExchange(parseBoard(fen), squareIndex(square), side);
const kinds = (fen: string) => new Set(analyseTactics(fen).findings.map((f) => f.kind));

describe("static exchange evaluation", () => {
  it("wins an undefended piece", () => {
    expect(see("4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1", "d5", "w")).toBe(3);
  });

  it("loses material capturing a defended piece with a more valuable one", () => {
    expect(see("4k3/8/4p3/3n4/8/8/8/3RK3 w - - 0 1", "d5", "w")).toBe(-2);
  });

  it("lets x-ray attackers join the exchange", () => {
    // Knight d5 is defended by the d8 rook; the doubled white rooks win it (Rxd5 Rxd5 Rxd5).
    expect(see("3rk3/8/8/3n4/8/8/3R4/3RK3 w - - 0 1", "d5", "w")).toBe(3);
  });

  it("reports the magnitude of a losing sequence", () => {
    // Rxd5 exd5 Rxd5 leaves White a rook down for two pawns.
    expect(see("4k3/8/4p3/3p4/8/8/3R4/3RK3 w - - 0 1", "d5", "w")).toBe(-3);
  });

  it("ignores pinned attackers", () => {
    // The e4 bishop attacks d5 but is pinned to its king along the e-file.
    const fen = "k7/4r3/8/3n4/4B3/8/8/4K3 w - - 0 1";
    expect(see(fen, "d5", "w")).toBe(0);
    const report = analyseTactics(fen);
    expect(report.attacked.some((p) => p.square === "d5")).toBe(true);
    expect(report.hanging.some((p) => p.square === "d5")).toBe(false);
  });
});

describe("piece safety", () => {
  it("does not call an attacked but defended piece hanging", () => {
    const report = analyseTactics("r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3");
    const e5 = report.attacked.find((p) => p.square === "e5");
    expect(e5?.exchange_value).toBeLessThanOrEqual(0);
    expect(report.hanging.some((p) => p.square === "e5")).toBe(false);
  });

  it("reports a hanging enemy piece as an opportunity", () => {
    const report = analyseTactics("4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1");
    expect(report.hanging.map((p) => p.square)).toEqual(["d5"]);
    const finding = report.findings.find((f) => f.kind === "hanging_piece");
    expect(finding).toMatchObject({ tone: "opportunity", certainty: "heuristic", move: "d1d5" });
    expect(report.captures.find((c) => c.uci === "d1d5")).toMatchObject({ verdict: "winning", exchange_value: 3, captured: "n" });
  });

  it("reports an own hanging piece as a threat", () => {
    const finding = analyseTactics("4k3/8/8/3n4/8/8/8/3RK3 b - - 0 1").findings.find((f) => f.kind === "hanging_piece");
    expect(finding?.tone).toBe("threat");
  });

  it("classifies losing captures", () => {
    const capture = analyseTactics("4k3/8/4p3/3n4/8/8/8/3QK3 w - - 0 1").captures.find((c) => c.uci === "d1d5");
    expect(capture).toMatchObject({ verdict: "losing", exchange_value: -6 });
  });

  it("lists undefended pieces in the starting position", () => {
    const report = analyseTactics(START_FEN);
    expect(new Set(report.undefended.map((p) => p.square))).toEqual(new Set(["a1", "h1", "a8", "h8"]));
    expect(report.attacked).toEqual([]);
    expect(report.hanging).toEqual([]);
  });
});

describe("checks and mates", () => {
  it("detects mate in one", () => {
    const report = analyseTactics("6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1");
    expect(report.mate_in_one).toEqual(["Re8#"]);
    expect(report.checks.some((c) => c.san === "Re8#" && c.is_mate)).toBe(true);
    expect(report.findings.find((f) => f.kind === "mate_in_one")?.certainty).toBe("certain");
  });

  it("detects a mate threat against the side to move", () => {
    const report = analyseTactics("6k1/5ppp/8/8/8/8/8/4R1K1 b - - 0 1");
    expect(report.mate_threats).toEqual(["Re8#"]);
    expect(report.findings.some((f) => f.kind === "mate_threat" && f.tone === "threat")).toBe(true);
  });

  it("reports being in check", () => {
    expect(kinds("rnbqkbnr/ppppp1pp/5p2/7Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2").has("in_check")).toBe(true);
  });
});

describe("forks and pins", () => {
  it("finds an existing knight fork", () => {
    const report = analyseTactics("r3k3/2N5/8/8/8/8/8/4K3 b - - 0 1");
    expect(new Set(report.forks.find((f) => f.square === "c7")?.targets)).toEqual(new Set(["a8", "e8"]));
    expect(report.findings.some((f) => f.kind === "fork" && f.tone === "threat")).toBe(true);
  });

  it("finds a fork opportunity", () => {
    const report = analyseTactics("r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1");
    expect(report.fork_opportunities.some((f) => f.move_san === "Nc7+")).toBe(true);
    expect(report.findings.find((f) => f.kind === "fork_opportunity")?.move).toBe("b5c7");
  });

  it("does not report a mating move as a fork", () => {
    // Blackburne Shilling trap: Nf3# attacks e1 and h2 but should only be reported as mate.
    const report = analyseTactics("r1b1kbnr/pppp1Npp/8/8/3nq3/8/PPPPBP1P/RNBQKR2 b Qkq - 1 7");
    expect(report.mate_in_one).toContain("Nf3#");
    expect(report.fork_opportunities.some((f) => f.move_san === "Nf3#")).toBe(false);
  });

  it("ignores forks on squares where the piece would be captured", () => {
    expect(analyseTactics("r2qk3/8/8/1N6/8/8/8/4K3 w - - 0 1").fork_opportunities.some((f) => f.move_san === "Nc7+")).toBe(false);
  });

  it("detects absolute pins", () => {
    const report = analyseTactics("4k3/4r3/8/8/8/8/4N3/4K3 w - - 0 1");
    expect(report.pins).toHaveLength(1);
    expect(report.pins[0]).toMatchObject({ pinned_square: "e2", pinner_square: "e7", king_square: "e1" });
    expect(report.findings.find((f) => f.kind === "pin")).toMatchObject({ tone: "threat", certainty: "certain" });
  });
});

describe("material", () => {
  it("summarises the balance", () => {
    const { material } = analyseTactics("4k3/8/8/8/8/8/8/R3K3 w - - 0 1");
    expect(material.balance).toBe(5);
    expect(material.description).toContain("White is up 5 pawns");
  });

  it("reports level material", () => {
    expect(analyseTactics(START_FEN).material.description).toBe("Material is level.");
  });
});
