# Chess Mate Finder

An interactive chess position editor and AI-powered analysis tool built with React and Stockfish WASM. Set up any position, then let the engine find forced checkmates, predict conditional mating lines, monitor defensive threats, and suggest the best moves — all in real time, entirely in the browser.

---

## Live Demo

> Run locally with `npm run dev` — see [Getting Started](#getting-started) below.

---

## Features

### Board Editor
- **Place, move and erase pieces** freely — build any position, not just reachable game states
- **Custom starting position** — king on d-file, queen on e-file (a→h always left to right)
- **Side-to-move toggle** — switch between White and Black to move
- **Undo / Redo** — full 100-step history stack
- **Reset** — returns to the custom starting position
- **Clear** — empties the board
- **Board orientation flip** — White or Black at the bottom while files stay a→h left to right
- **Castling** — both kingside and queenside supported, including custom king position on d-file

### Position & FEN
- **FEN display** — current board always shown as a FEN string
- **FEN import** — paste any FEN (4-field or 6-field format accepted), press Enter or click Load
- **FEN export** — copy to clipboard with one click
- **Position validation** — missing kings, invalid configurations, and illegal positions are flagged clearly

### PGN Import
- Paste any PGN game and navigate move by move
- Each position is automatically analysed by Stockfish
- Navigate with ⏮ ◀ position N/N ▶ ⏭ controls

### Attack Analysis
- **Best move** — Stockfish's recommended move with piece name and SAN notation
- **Forced Mate in N** — displayed when the engine establishes a forced checkmate at any depth
- **Local mate proof** — an exhaustive minimax search verifies the forced mate independently of the engine
- **Principal variation** — the full predicted line with move numbers
- **No forced mate message** — explicitly states when analysis is complete and no mate was found
- **Conditional mating opportunities** — lines where the opponent can be mated if they play a specific mistake, clearly distinguished from forced mates
- **Top 3 candidate moves** — with evaluation, mate tags, defend tags, and honest rule-based descriptions
- **Tactical labels** — Fork, Pin/Skewer, Check, Checkmate detected on the best move

### Defence Analysis
- **King safety status** — check, mating threat, checkmate, or safe
- **Opponent's mating line** — the predicted sequence if the opponent has a forced mate
- **Opponent's top attacking lines** — all 3 MultiPV lines from the opponent's perspective
- **Best defensive move** — the user's strongest reply according to engine analysis
- **Counterattack detection** — flags when the best move attacks rather than defends, with the specific reason
- **Can the position be saved?** — explicit verdict based on engine search
- **Candidate replies** — your top 3 options with eval, defend tags, and move descriptions

### Engine
- **Stockfish 19 WASM** — runs in a Web Worker, never blocks the UI
- **MultiPV 3** — three candidate lines analysed simultaneously
- **Quick / Standard / Deep** — 8, 12 or 18-ply search depth
- **Stale-result guards** — FEN reference checks ensure results from previous positions are never displayed
- **450ms debounce** — rapid edits are batched before the engine is queried
- **Sequential job queue** — attack and defence analyses run one after the other, never concurrently

---

## Technology Stack

| Layer | Technology |
|---|---|
| UI framework | React 19 with JavaScript |
| Chess rules & legal moves | chess.js |
| Chess engine | Stockfish 19 WASM |
| Engine communication | UCI protocol over Web Worker |
| Styling | Tailwind CSS v4 + custom CSS |
| Build tool | Vite 8 |

---

## Getting Started

### Prerequisites
- Node.js 18 or later
- npm

### Install and run

```bash
git clone https://github.com/SRINIDHI-VISHAL1493/Chess-Mate-Finder.git
cd Chess-Mate-Finder
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

### Production build

```bash
npm run build
npm run preview
```

The `dist/` folder contains the complete static site — deploy it to any static host (Vercel, Netlify, GitHub Pages).

---

## Project Structure

```
Chess-Mate-Finder/
├── public/
│   └── stockfish/              # Stockfish 19 WASM engine files
│       ├── stockfish-19-lite-single.js
│       └── stockfish-19-lite-single.wasm
├── src/
│   ├── components/
│   │   ├── ChessBoard.jsx      # 8×8 interactive board with highlights
│   │   └── PiecePalette.jsx    # Piece selector for White and Black
│   ├── lib/
│   │   ├── chessPosition.js    # FEN, board state, forced/conditional mate search,
│   │   │                       # tactical detection, candidate descriptions
│   │   ├── stockfishService.js # UCI Web Worker wrapper with job queue
│   │   └── pieceSymbols.js     # Unicode chess piece symbols
│   ├── App.jsx                 # Main application — all state and analysis logic
│   ├── App.css                 # (empty — all styles in index.css)
│   └── index.css               # Full design system and component styles
└── index.html
```

---

## How the Analysis Works

### Forced mate
Stockfish is queried with `go depth N`. When it returns a mate score (`score mate M`), a separate exhaustive minimax search in `findForcedMate` independently verifies the result — checking every possible defender reply up to 7 plies. Only when both the engine and the local proof agree is the result labelled **Forced Mate in N**.

### Conditional / predicted mate
`findConditionalMate` explores each attacker first-move and checks a sample of opponent replies. When some replies lead to a proven forced mate and others avoid it, the line is classified as a **conditional mating opportunity** — clearly distinguished from a forced mate with a disclaimer.

### Defence analysis
A second Stockfish search runs on the same position with the turn flipped. If the engine returns a positive mate score from the opponent's perspective, the Defence panel displays the mating line, the opponent's top candidate attacks, the user's best defensive move, and whether the position can be saved.

### Counterattack detection
When the opponent has a mating threat, `detectCounterattack` checks whether the best available move attacks back — delivers checkmate, creates a faster forced mate, gives check, captures a key attacking piece, or directly threatens the opponent's king. If so, a **Counterattack Recommended** callout is shown instead of a pure defensive suggestion.

---

## Analysis Result Categories

| Category | Meaning |
|---|---|
| **Forced Mate in N** | Engine + local proof confirm checkmate regardless of opponent's best play |
| **Conditional Mate** | Mate possible after a specific opponent mistake, but opponent can avoid it |
| **Mating Threat** | Position contains a developing mating attack |
| **Check** | King is currently under attack |
| **Checkmate** | King in check with no legal escape |
| **No forced mate found** | Engine completed search and found no forced mate within the configured depth |

---

## Known Limitations

- **Conditional mate search depth** is capped at 3 plies to stay within browser performance limits (~4s worst case). Deeper conditional lines are not explored.
- **chess.js queenside castling** with the king on the d-file is handled by a custom implementation since chess.js only generates castling moves for the standard e-file king position.
- **Tactical explanations** are rule-based (fork, pin, check, castling, promotion, development). Engine strategic intent (sacrifices, prophylaxis) is not labelled to avoid fabricated descriptions.

---

## License

MIT
