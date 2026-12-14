# Architecture

Chess Predictor is a static single-page application. Everything runs in the visitor's browser: chess rules, the tactical scan, Stockfish (WebAssembly, in a Web Worker), and game storage (IndexedDB). The host only serves files, so the site can be published on any static host for free and scales without a backend.

```text
┌──────────────────────────────── Browser tab ─────────────────────────────────┐
│  AnalysisPage                                                                │
│   ├─ useGame ─────────── game line + viewed ply (synchronous, chess/rules)   │
│   ├─ usePersistentGame ─ restore, autosave, game library ──┐                 │
│   ├─ useAnalysis ─────── debounced, abortable, keyed ──┐   │                 │
│   ├─ useEngineStatus                                   │   │                 │
│   └─ ChessBoard · EvaluationBar · AnalysisPanel · TacticsPanel · MoveHistory │
│                                                        ▼   ▼                 │
│  chess/       rules.ts (chess.js) · board.ts · tactics.ts                    │
│  analysis/    analyse.ts ── tactics, cache lookup, engine, explanation       │
│  engine/      engine.ts (UciEngine) · uci.ts · stockfish.ts                  │
│  storage/     gameStore.ts ── IndexedDB / in-memory fallback, backups        │
└──────────────────┬─────────────────────────────────────┬─────────────────────┘
                   │ postMessage (UCI text)              │ IndexedDB API
           ┌───────▼─────────────────────┐       ┌───────▼───────────────────┐
           │ Web Worker                  │       │ "chess-predictor" DB      │
           │ Stockfish 19 Lite (WASM)    │       │ store "games"             │
           └─────────────────────────────┘       └───────────────────────────┘
```

## Modules and responsibilities

| Module | Responsibility | Does not |
| --- | --- | --- |
| `chess/rules.ts` | FEN validation, replaying a line, move parsing (UCI and SAN), status and draw rules, snapshots, FEN/PGN import and export | touch the engine or storage |
| `chess/board.ts` | Mailbox board with attack geometry: attackers under modified occupancy, attacks from a square, absolute pins | know game rules |
| `chess/tactics.ts` | Static tactical inspection of one position | call the engine |
| `engine/uci.ts` | Parse UCI `info` lines; convert lines to candidates with SAN principal variations | own the worker |
| `engine/engine.ts` | `UciEngine`: engine lifecycle, latest-wins scheduling, watchdog, crash recovery | interpret results |
| `engine/stockfish.ts` | Create the shared engine from the bundled worker script, or report that the browser can't run it | |
| `analysis/analyse.ts` | Combine rules, tactics, cache and engine into one response, with progressive updates | hold UI state |
| `analysis/review.ts` | Whole-game review: run the engine over every position, label moves, compute accuracy | hold UI state |
| `analysis/explain.ts` | Turn engine and tactical data into sentences | compute chess facts |
| `storage/gameStore.ts` | Persist game records; validate and merge backups | hold UI state |
| `hooks/` | Connect the modules to React state | contain chess logic |

## Game model

A game line is a value: `initial_fen` plus the list of UCI moves. `replayLine` validates the FEN, replays every move (failures report the offending ply) and returns a `Replay` with the chess.js instance and the position keys needed for repetition detection. `snapshot` turns it into an immutable `GameState`: FEN, SAN history with per-ply FENs, legal moves, status flags, captured pieces, material and PGN.

chess.js provides move generation; `rules.ts` adds what the app needs on top:

- **FEN validation:** beyond chess.js, it rejects wrong king counts, too many pieces or pawns, pawns on the back rank, the side not to move being in check, castling rights without the matching king and rook, and impossible en passant squares.
- **Draw rules:** fivefold repetition and the 75-move rule end the game automatically; threefold repetition and the fifty-move rule are reported as claimable only.
- **Move parsing:** UCI with an optional promotion hint, or SAN with `0-0` normalised and ambiguity detected. Null moves (`--`), which chess.js accepts, are rejected from user input and from PGN.
- **Limits:** a line is capped at 2,000 plies.

`useGame` keeps the line and the viewed ply. Moving from an earlier position replaces the rest of the line.

## Persistence

Each game is one record in the IndexedDB object store `games` (key path `id`, index on `updated_at`):

```text
StoredGame {
  id            random UUID
  title, white, black, event
  initial_fen, moves            the line: the source of truth
  result, move_count            denormalised for the list
  created_at, updated_at        ISO-8601; renaming keeps updated_at, so the list order follows play
  review?                       saved game review (see "Game review")
}
```

- **Autosave:** `usePersistentGame` writes the active game whenever its line or details change. A new game is stored only after its first move, so blank drafts don't fill the list.
- **Restore:** the id of the active game is kept in `localStorage`; on load the app reopens that game, replaying and validating its line. A record that no longer replays is skipped with a message instead of breaking the page.
- **Multiple tabs:** a `BroadcastChannel` tells other tabs to reload the list after a change.
- **Durability:** the app calls `navigator.storage.persist()`, but the browser may still evict data under storage pressure, so a JSON backup is offered.
- **Backups:** format `chess-predictor-backup`, version 1. On import every game is validated by replaying it; invalid entries are skipped and counted. A game that already exists is replaced only if the backup copy is newer.
- **Fallback:** if IndexedDB can't be opened (some private modes), an in-memory store keeps the tab working and the UI warns that games won't be kept.

There is deliberately no server-side storage: without accounts, any server copy would need an anonymous identifier and would add hosting cost, privacy obligations and a failure mode, while giving little over a local backup file.

## Stockfish in the browser

The npm package `stockfish` (stockfish.js) provides Stockfish compiled to WebAssembly. The app ships two **lite** builds, each about 1.7 MB against roughly 100 MB for the full-network build:

- **multi-threaded** (`stockfish-19-lite.js`): Stockfish's threads run as WebAssembly pthreads in nested workers sharing memory through `SharedArrayBuffer`. Browsers only provide that on cross-origin isolated pages, which needs `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` on the page and on the worker scripts;
- **single-threaded** (`stockfish-19-lite-single.js`): needs no special headers.

`threadsAvailable()` picks the build at startup. When `crossOriginIsolated` is true it uses half the logical cores, at most 4, and sets `Threads` and a 64 MB hash; otherwise it uses one thread and 32 MB. Half the cores leaves room for the page, the second worker used by game review, and the rest of the system. On an 8-core laptop the threaded build searched about 2.9M nodes/s against 0.66M nodes/s single-threaded, reaching depth 19–21 in one second instead of 17–18.

The isolation headers come from `frontend/public/_headers` on Cloudflare Pages (and Netlify), and from the Vite dev and preview servers locally. GitHub Pages can't set headers, so it gets the single-threaded build. The app loads nothing from other origins, so `require-corp` blocks nothing.

A small Vite plugin serves the engine files from `node_modules` during development, with the isolation headers, and copies them, with the license, to `dist/engine/` in the build. The worker URL is derived from `import.meta.env.BASE_URL`, and the build uses relative paths (`base: "./"`), so the site works from any sub-path.

`UciEngine` talks to the worker through a minimal `EngineTransport` interface (`send`, `onLine`, `onFailure`, `terminate`). The browser uses a Web Worker; tests use a scripted fake or the same WASM engine through its Node.js entry point.

- **Startup** is lazy and shared: `uci`, then `setoption name Threads` (multi-threaded build only) and `setoption name Hash`, then `isready`, each with a timeout. The engine starts loading when the page opens, so the first analysis rarely waits.
- **Analysis** sends `setoption name MultiPV`, `isready`, `position fen <root> moves <...>` and `go movetime <ms> [depth <d>]`. The full move list is sent so Stockfish can see repetitions.
- **Latest-wins scheduling:** starting a search sends `stop` to the running one, which then returns its best result so far marked as stopped. Searches still waiting in the queue are rejected with `SearchCancelledError`. Aborting a request's `AbortSignal` also sends `stop`.
- **MultiPV lines** are kept per slot. Lines with bound scores are accepted, because when time runs out mid-iteration the final block marks the line being searched as a bound. A line that repeats another slot's root move replaces it, so stale lines from the previous depth can never show the same move twice.
- **Watchdog:** if no `bestmove` arrives within the search time plus 5 s, the worker is terminated and the search fails. The next search starts a fresh worker. A worker `error` event is handled the same way.

## Analysis lifecycle

1. `useAnalysis` derives a key from the initial FEN, the moves up to the viewed ply and the settings. After a 120 ms debounce it calls `analysePosition` with a fresh `AbortController`.
2. `analysePosition` replays the line and runs the tactical scan synchronously (a few milliseconds).
3. Terminal positions (checkmate, stalemate, automatic draws) return immediately without the engine.
4. On a cache hit, the cached engine result is returned at once.
5. Otherwise a tactics-only response is published, then partial engine results at most every 200 ms while Stockfish searches, then the final result. Results from stopped searches are not cached.
6. Opportunity findings are marked `confirmed` or `not_preferred` depending on whether the engine's top move realises them, and the explanation is regenerated for each update.
7. Stale updates are rejected three ways: the previous search is aborted (stopping the engine at once), every update is checked against a monotonically increasing request id, and results are stored with their position key and shown only while that key matches the viewed position.

Analysis settings are clamped to at most 20 s, depth 40 and 5 lines.

## Game review

`analysis/review.ts` reviews the whole game; `useGameReview` runs it and `GameReviewPanel` shows it.

1. **Engine.** Each run creates a second `UciEngine` in its own worker, so live analysis of the viewed position keeps working, and terminates it when done.
2. **Positions.** Every position of the line is searched in order with a fixed time (0.2, 0.5 or 1.5 s) and MultiPV 1. The stored result is the evaluation from White's perspective, the best move and the depth. A final position that ends the game (checkmate, automatic draw) is scored from the result without the engine.
3. **Win percentage.** Evaluations become White's win percentage with the same logistic curve as the evaluation bar. As in Lichess, evaluations are capped at ±10 pawns and a forced mate counts as the cap, so "mate in 3" and "mate in 5" aren't treated as a large difference.
4. **Move verdicts.** For each move the drop in the mover's win percentage gives:
   - the move accuracy, with the Lichess formula `103.1668·e^(−0.04354·drop) − 3.1669 + 1`, clamped to 0–100;
   - the label: *best* when the move matches the engine's choice, otherwise *inaccuracy*, *mistake* or *blunder* for drops of at least 5, 10 or 15 points (Lichess's 0.1 / 0.2 / 0.3 in winning-chance units), else *good*.
5. **Game accuracy** per side, as in Lichess: the average of a volatility-weighted mean and the harmonic mean of that side's move accuracies. The weights are the standard deviation of the win percentage in a sliding window (size `clamp(positions / 10, 2, 8)`, weights clamped to 0.5–12), so moves in sharp phases count more and a single blunder isn't averaged away.

The review is stored with the game (`StoredGame.review`: time per position, the analysed move list and the per-position results). On display, and when a run starts, only the leading positions whose moves still match the game are used. After new moves, or after a move replaced the end of the game, a run analyses just the remaining positions. Partial results are saved every 10 positions and when stopped, so a closed tab loses at most a few positions. Backups carry reviews; a malformed review in a backup file is dropped while the game itself is kept.

## Data structures and algorithms

- **Board:** a 64-square mailbox (`a1 = 0`) parsed from FEN; attacks are generated by stepping along file/rank offsets for sliders, knights, pawns and the king. Attacker queries accept modified occupancy, which static exchange evaluation needs.
- **Static exchange evaluation (SEE):** the swap-list algorithm. The least valuable attacker captures in turn and is removed from a scratch occupancy, so x-ray attackers behind it are revealed naturally. Absolutely pinned attackers that would leave the pin line are skipped. The result is minimaxed backwards with a "stop capturing" option at each step. The usual early cut-off is omitted: it preserves the sign of the result but not its magnitude, and the magnitude is shown to users. The king has value 1000, so it never captures into a defended square.
- **Hanging piece:** a piece is hanging when SEE for the attacker is greater than zero. "Attacked" (any attacker) is reported separately from "hanging" (losing material by exchange).
- **Capture rating:** the value captured (plus any promotion gain) minus the opponent's best non-negative SEE recapture on the target square.
- **Forks:** a piece is forking when it attacks at least two enemy pieces that are the king, worth more than it, or undefended. Fork opportunities are legal moves after which the moved piece forks and cannot be won back by exchange. Mating moves are excluded because they are reported as mates.
- **Mate threats:** a null move is played for the side to move, then each opponent check is tested for checkmate.
- **Win-probability bar:** the logistic mapping `50 + 50·(2/(1+e^(−0.00368·cp)) − 1)`, with centipawns clamped to ±1500.
- **LRU cache:** a `Map`, whose insertion order makes it an O(1) LRU: a hit is deleted and re-inserted, and overflow evicts the first key.

## Caching strategy

Only the engine part of a response is cached; tactics and explanations are cheap and recomputed. The cache key is:

```text
( FEN without the fullmove counter,       # placement, side to move, castling, e.p. square, halfmove clock
  sorted keys of earlier positions inside the reversible window,
  time_limit, depth, multipv )
```

Stockfish evaluates draws by repetition and by the fifty-move rule from the move history it receives, so the same placement can be `+2.0` the first time and `0.00` after a repetition. The halfmove clock plus the set of positions since the last capture or pawn move is exactly the history that can affect the result:

- **Excluded:** positions before an irreversible move can never recur, so they stay out of the key and transpositions still hit the cache.
- **Sorted:** repetition depends on which positions occurred, not their order.
- **Settings included:** a 0.3 s result is never served for a 5 s request.

The cache holds 256 entries in memory and is cleared when the page is reloaded.

## Deployment

`npm run build` type-checks the app and the tests and produces `frontend/dist/`: `index.html`, hashed JS and CSS bundles, `engine/` with both Stockfish builds and the license, and `_headers` with the cross-origin isolation headers. Cloudflare Pages builds from the repository (root `frontend`, output `dist`) and applies `_headers`, so visitors get the multi-threaded engine. The GitHub Actions workflow runs the test suite, builds, and publishes the same `dist/` to GitHub Pages, which ignores `_headers` and serves the single-threaded engine.

## Engineering trade-offs

- **Static site vs. server engine:** analysis is free to host and scales with visitors, and games never leave the device. The cost is a 1.2 MB download on first visit (then cached by the browser) and analysis strength limited by the visitor's CPU and the lite network.
- **Two engine builds:** the multi-threaded build is about 4× faster but needs cross-origin isolation; the single-threaded one works on any host. Shipping both costs 1.7 MB of hosting space, not download, because each visitor loads only one. With several threads Stockfish's search is no longer deterministic, so repeating a review can give slightly different numbers.
- **Cross-origin isolation:** `require-corp` would block images, fonts or scripts from other sites that don't opt in. The app has none; adding any later needs CORP or CORS headers on them.
- **chess.js plus custom geometry:** chess.js covers rules and SAN well but doesn't expose attack queries under modified occupancy, so SEE, pins and forks use a small mailbox board of their own.
- **Value-based game lines:** every operation replays the line, which takes well under a millisecond for realistic games and keeps saved games verifiable on load.
- **Heuristic tactics:** SEE and the fork rules are fast and explainable but static. They are labelled "heuristic" and cross-checked against Stockfish instead of being presented as conclusions.
- **Local storage only:** no accounts, no server, no privacy obligations; the cost is that games don't sync between devices without a backup file.

## Known limitations

- Games are per browser and device; clearing site data deletes them unless a backup was downloaded.
- The lite network is weaker than full Stockfish, and analysis speed depends on the device. On phones, long analysis times use noticeable battery.
- Game review uses short fixed searches with the lite network, so labels and accuracy can differ from sites that analyse deeper on servers. Each position is searched independently, so search noise can occasionally label a reasonable move an inaccuracy; "Deep" reduces this.
- Tactical detection is static: no discovered attacks, deflection, overloading, zwischenzug, relative pins (to the queen), or promotion tactics. SEE ignores en passant on the target square.
- "Captured pieces" for imported positions is derived from the standard starting material, so it is approximate after promotions or for composed positions.
- Engine analysis covers the main line only; PGN variations and comments are discarded on import.
- Only standard chess is supported; Chess960 and other variants are rejected.
- The frontend has no automated UI tests; modules are covered by Vitest, and the UI is verified by strict type checking, the production build and manual testing.

## Possible improvements

- Add a service worker so the app and engine work offline after the first visit.
- Optional sync between devices (for example through a user-chosen cloud file or an account system) on top of the existing backup format.
- Store PGN variations as a move tree instead of a single line.
- Component tests (Testing Library) and Playwright end-to-end tests against the fake engine.
