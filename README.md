# Chess Predictor

A chess analysis and training app that runs entirely in the browser. Play out positions for both sides on an interactive board, and get Stockfish evaluations, the strongest candidate moves, and rule-based tactical explanations for every position.

There is no server: the rules, the tactical scan and Stockfish (compiled to WebAssembly) all run on the visitor's device, and games are stored in that browser. No accounts, no API keys, no tracking.

## Features

- Drag-and-drop or click-to-move board for both colours, with legal-move hints, last-move and check highlighting, promotion picker, and board flipping
- Full rules via chess.js plus extra validation: castling, en passant, promotion, check, checkmate, stalemate, insufficient material, 75-move and fivefold repetition, and claimable threefold / fifty-move draws
- Move history in SAN; step through earlier positions and branch a new line from any of them
- Undo, new game, FEN and PGN import/export
- Automatic Stockfish analysis after every move, updated progressively while the engine searches:
  - top N candidate moves (default 3)
  - centipawn or mate score from White's perspective
  - principal variations, depth, nodes and timing
  - evaluation bar and best-move arrow
- Configurable analysis time, depth and number of lines
- Tactical scan: attacked, undefended and hanging pieces, captures rated by static exchange, checks, mate-in-one and mate threats, forks and fork opportunities, absolute pins, and material balance. Each finding is labelled as rule-based or heuristic and cross-checked against the engine.
- Plain-English explanations generated from engine output and the tactical scan
- **My games:** every game is saved automatically after its first move, so you can keep several games going and come back to them days later. Games can be renamed, deleted, and exported to or restored from a JSON backup.
- Bounded LRU analysis cache that is aware of repetition and the fifty-move counter

## Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 20.19+ | developed on 26 (`brew install node`) |
| Browser | any current Chrome, Edge, Firefox or Safari | needs WebAssembly, Web Workers and IndexedDB |

Stockfish does not need to be installed: the npm package `stockfish` ships the WebAssembly build that the app serves.

## Running locally

```bash
./scripts/start.sh            # dev server on http://localhost:5173
./scripts/start.sh --preview  # production build on http://localhost:4173
```

The script installs dependencies on first run. Alternatively:

```bash
cd frontend
npm install
npm run dev
```

## Testing

```bash
cd frontend
npm test         # Vitest: rules, tactics, cache, engine client, analysis, storage, real Stockfish WASM
npm run build    # strict TypeScript check (app and tests) + production build
```

The Stockfish integration tests load the same WebAssembly engine the browser uses, through its Node.js entry point, so no system Stockfish is required.

## Deploying

`npm run build` produces a fully static site in `frontend/dist/` (about 2.3 MB, of which 1.8 MB is the engine). It uses relative paths, so it works from any host and any sub-path, and it needs no special headers.

### GitHub Pages

The workflow in `.github/workflows/deploy.yml` runs the tests, builds the site and publishes it on every push to `main`.

1. Push the repository to GitHub.
2. In the repository, open **Settings → Pages** and set **Source** to **GitHub Actions**.
3. Push to `main`, or run the workflow manually from the **Actions** tab.

The site is then available at `https://<user>.github.io/<repository>/`.

### Other static hosts

Any static host works (Cloudflare Pages, Netlify, an S3 bucket, nginx): build with `npm run build` in `frontend/` and publish `frontend/dist/`. The server must send `.wasm` files as `application/wasm`, which all common hosts do.

## Where games are stored

Games live in the browser's IndexedDB for the site's origin, on the visitor's device only:

- Each browser and device has its own list. Games don't sync between devices.
- Clearing site data, or using a private window, removes them. The app asks the browser for persistent storage, but browsers may still evict data under storage pressure.
- **Download backup** in *My games* saves every game to a JSON file. **Import backup** restores it in any browser; games that already exist are kept unless the backup copy is newer.

If IndexedDB is unavailable, games are kept in memory for the current tab and the panel shows a warning.

## Using the app

- **Moving:** drag a piece, or click a piece and then a highlighted square. Moves for both colours are allowed.
- **Reviewing:** click a move in the history, or use `←` `→` `Home` `End`. A move made while reviewing replaces the rest of the game from that position.
- **Flipping:** press `F` or use the flip button.
- **Candidate lines:** hover to preview the move as an arrow; click to play it.
- **Tactical findings:** hover to highlight the squares involved. Green marks opportunities and red marks threats, from the side to move's perspective. "Heuristic" findings are static estimates and may miss deeper tactics.
- **Games:** *New game* starts a fresh game; the current one is already saved. The pencil button edits the title and player names, which are also used in PGN export.

## Project structure

```text
frontend/
  src/
    chess/             rules (chess.js wrapper, FEN/PGN, status), attack geometry, tactical scan
    engine/            UCI parsing, engine client (Web Worker), Stockfish loader
    analysis/          analysis pipeline, explanations, LRU cache
    storage/           IndexedDB game store, backups
    hooks/             game state, persistence, analysis, engine status
    components/        board, evaluation bar, panels, dialogs
    pages/             analysis dashboard
    types/             shared types
  tests/               Vitest suite
  vite.config.ts       build config; copies the Stockfish files into the build
scripts/start.sh       local dev server / production preview
.github/workflows/     GitHub Pages deployment
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for design details.

## Third-party software

- [Stockfish](https://stockfishchess.org/) is licensed under GPL-3.0. The site serves the [stockfish.js](https://github.com/nmrugg/stockfish.js) WebAssembly build unmodified, as separate files under `engine/` together with its license (`engine/COPYING.txt`); the app footer links to its source.
- [chess.js](https://github.com/jhlywa/chess.js) is licensed under BSD-2-Clause.
- [react-chessboard](https://github.com/Clariity/react-chessboard), React and Vite are licensed under MIT.

This repository has no license file yet. Because the published site distributes Stockfish, choose a license for the project that is compatible with GPL-3.0 before deploying it.
