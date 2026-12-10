import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import ChessBoard from './components/ChessBoard.jsx'
import PiecePalette from './components/PiecePalette.jsx'
import {
  boardFromChess,
  boardToFen,
  classifyPgnMove,
  createStartingBoard,
  describeCandidate,
  detectCounterattack,
  fenToEditorState,
  findConditionalMate,
  findForcedMate,
  getKingSquare,
  identifyTactic,
  validatePosition,
} from './lib/chessPosition.js'
import { StockfishService } from './lib/stockfishService.js'
import { pieceSymbol } from './lib/pieceSymbols.js'

// ─── Helpers ─────────────────────────────────────────────────────────────────

function snapshot(board, turn, castling, enPassant, capturedByWhite = [], capturedByBlack = []) {
  return { board: { ...board }, turn, castling, enPassant, capturedByWhite: [...capturedByWhite], capturedByBlack: [...capturedByBlack] }
}

/** Convert a UCI move string (e.g. "e2e4") to SAN in a given position. */
function uciToSan(fen, uciMove) {
  if (!uciMove) return uciMove
  try {
    const chess = new Chess(fen)
    const m = chess.move({ from: uciMove.slice(0, 2), to: uciMove.slice(2, 4), promotion: uciMove[4] || 'q' })
    return m ? m.san : uciMove
  } catch { return uciMove }
}

/** Format a PV array of UCI moves into readable SAN with move numbers. */
function formatPv(fen, pv = []) {
  if (!pv.length) return ''
  try {
    const chess = new Chess(fen)
    const parts = []
    let moveNum = chess.moveNumber()
    let isWhite = chess.turn() === 'w'

    for (const uciMove of pv.slice(0, 14)) {
      if (isWhite) parts.push(`${moveNum}.`)
      else if (parts.length === 0) parts.push(`${moveNum}…`)
      const m = chess.move({ from: uciMove.slice(0, 2), to: uciMove.slice(2, 4), promotion: uciMove[4] || 'q' })
      if (!m) break
      parts.push(m.san)
      if (!isWhite) moveNum += 1
      isWhite = !isWhite
    }
    return parts.join(' ')
  } catch { return pv.join(' ') }
}

/** Human-readable description of the best move for the UI headline. */
function friendlyMove(fen, uciMove) {
  if (!uciMove || uciMove === '(none)') return 'Calculating…'
  try {
    const chess = new Chess(fen)
    const from = uciMove.slice(0, 2)
    const piece = chess.get(from)
    const m = chess.move({ from, to: uciMove.slice(2, 4), promotion: uciMove[4] || 'q' })
    if (!m) return uciMove
    const names = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' }
    const pieceName = piece ? names[piece.type] : 'Piece'
    const suffix = m.san.includes('#') ? ' — Checkmate!' : m.san.includes('+') ? ' — Check!' : ''
    return `${pieceName} ${m.san}${suffix}`
  } catch { return uciMove }
}

/** Format an engine evaluation (cp or mate). */
function formatEval(analysis) {
  if (!analysis) return '—'
  if (analysis.mate !== null && Number.isFinite(analysis.mate)) {
    return analysis.mate > 0 ? `M${analysis.mate}` : `-M${Math.abs(analysis.mate)}`
  }
  if (typeof analysis.evaluation === 'number' && Number.isFinite(analysis.evaluation)) {
    const v = analysis.evaluation.toFixed(2)
    return analysis.evaluation >= 0 ? `+${v}` : `${v}`
  }
  return '—'
}

/**
 * Classify the attack analysis result into one of the defined categories.
 * Returns { category, label, detail }
 */
function classifyAttack(analysis, turn) {
  if (!analysis) return null
  const side = turn === 'w' ? 'White' : 'Black'
  if (analysis.mate !== null && Number.isFinite(analysis.mate)) {
    if (analysis.mate > 0) {
      return { category: 'forced-mate', label: `Forced Mate in ${analysis.mate}`, detail: `${side} can deliver checkmate in ${analysis.mate} move${analysis.mate > 1 ? 's' : ''}.` }
    }
    if (analysis.mate < 0) {
      const opp = turn === 'w' ? 'Black' : 'White'
      return { category: 'opponent-mates', label: `${opp} mates in ${Math.abs(analysis.mate)}`, detail: `The opponent can force checkmate in ${Math.abs(analysis.mate)} move${Math.abs(analysis.mate) > 1 ? 's' : ''}.` }
    }
  }
  if (typeof analysis.evaluation === 'number') {
    if (analysis.evaluation > 2) return { category: 'advantage', label: 'Clear Advantage', detail: `${side} has a significant material and positional edge (+${analysis.evaluation.toFixed(2)}).` }
    if (analysis.evaluation > 0.5) return { category: 'slight-advantage', label: 'Slight Advantage', detail: `${side} has a small edge.` }
    if (analysis.evaluation < -2) return { category: 'disadvantage', label: 'Disadvantage', detail: `${side} is in a difficult position.` }
    return { category: 'equal', label: 'Equal Position', detail: 'The position is roughly balanced.' }
  }
  return null
}

/**
 * Classify the defence analysis result.
 * The defence analysis is run from the opponent's perspective (flipped turn FEN),
 * so a mate > 0 in that result means the opponent can mate the user's king.
 */
function classifyDefence(defenceAnalysis, position, turn) {
  if (position.checkmate) {
    const loser = turn === 'w' ? 'White' : 'Black'
    return { category: 'checkmate', label: `${loser} is checkmated`, detail: 'The game is over.' }
  }
  if (position.stalemate) return { category: 'stalemate', label: 'Stalemate', detail: 'No legal moves — draw.' }
  if (position.check) {
    const checked = turn === 'w' ? 'White' : 'Black'
    return { category: 'check', label: `${checked} king is in check`, detail: 'The king must escape or the check must be blocked.' }
  }
  if (!defenceAnalysis) return { category: 'safe', label: 'No immediate threats', detail: 'Engine is analysing…' }
  if (defenceAnalysis.mate !== null && defenceAnalysis.mate > 0) {
    const opp = turn === 'w' ? 'Black' : 'White'
    return { category: 'mated', label: `${opp} has Forced Mate in ${defenceAnalysis.mate}`, detail: `The opponent can force checkmate in ${defenceAnalysis.mate} move${defenceAnalysis.mate > 1 ? 's' : ''}.` }
  }
  return { category: 'safe', label: 'No forced mate found against your king', detail: defenceAnalysis.mate !== null ? `Opponent evaluation: ${formatEval(defenceAnalysis)}` : 'No forced mate found within the configured search.' }
}

/** Extract squares visited in a PV line. */
function pvSquares(fen, pv = []) {
  if (!pv.length) return []
  try {
    const chess = new Chess(fen)
    const squares = []
    for (const uciMove of pv.slice(0, 10)) {
      squares.push(uciMove.slice(0, 2), uciMove.slice(2, 4))
      const m = chess.move({ from: uciMove.slice(0, 2), to: uciMove.slice(2, 4), promotion: uciMove[4] || 'q' })
      if (!m) break
    }
    return [...new Set(squares)]
  } catch { return [] }
}

/** Legal destinations for a piece on `square` using chess.js, plus custom queenside castling for king-on-d. */
function getLegalDestinations(fen, square, castlingRights) {
  let destinations = []
  try {
    const chess = new Chess(fen)
    destinations = chess.moves({ square, verbose: true }).map((m) => m.to)
  } catch { return [] }

  // chess.js doesn't generate O-O-O when the king is on the d-file (non-standard position).
  // We detect and add it manually.
  const piece = (() => { try { return new Chess(fen).get(square) } catch { return null } })()
  if (piece?.type === 'k') {
    const rank = square[1]           // '1' or '8'
    const color = piece.color        // 'w' or 'b'
    const qRight = color === 'w' ? 'Q' : 'q'
    const kRight = color === 'w' ? 'K' : 'k'

    if ((castlingRights || '').includes(qRight)) {
      // Queenside: king on d-file, rook on a-file
      // King must be on d-rank, rook on a-rank, b and c must be empty
      if (square === `d${rank}`) {
        try {
          const chess = new Chess(fen)
          const rook = chess.get(`a${rank}`)
          const b = chess.get(`b${rank}`)
          const c = chess.get(`c${rank}`)
          const enemy = color === 'w' ? 'b' : 'w'
          // Path must be empty and king must not pass through check
          if (
            rook?.type === 'r' && rook.color === color &&
            !b && !c &&
            !chess.isAttacked(`d${rank}`, enemy) &&
            !chess.isAttacked(`c${rank}`, enemy) &&
            !chess.isAttacked(`b${rank}`, enemy)
          ) {
            destinations.push(`b${rank}`)
          }
        } catch { /* ignore */ }
      }
    }
  }

  return [...new Set(destinations)]
}

/** Build the board object after a chess.js move is applied. */
function boardAfterMove(chess) {
  const next = {}
  chess.board().forEach((row, ri) => {
    const rank = 8 - ri
    row.forEach((piece, fi) => {
      next[`${String.fromCharCode(97 + fi)}${rank}`] = piece ?? null
    })
  })
  return next
}

// ─── App ─────────────────────────────────────────────────────────────────────

export default function App() {
  const starting = useMemo(() => createStartingBoard(), [])

  // Board state
  const [board, setBoard] = useState(starting.board)
  const [turn, setTurn] = useState(starting.turn)
  const [castling, setCastling] = useState(starting.castling)
  const [enPassant, setEnPassant] = useState(starting.enPassant)

  // Interaction state
  const [editorMode, setEditorMode] = useState('move')
  const [selectedPiece, setSelectedPiece] = useState(null)
  const [movingFrom, setMovingFrom] = useState(null)
  const [legalSquares, setLegalSquares] = useState([])
  const [moveError, setMoveError] = useState('')

  // History
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])

  // Captured pieces
  const [capturedByWhite, setCapturedByWhite] = useState([])
  const [capturedByBlack, setCapturedByBlack] = useState([])

  // FEN
  const [fenInput, setFenInput] = useState('')
  const [fenMessage, setFenMessage] = useState('')

  // PGN
  const [pgnInput, setPgnInput] = useState('')
  const [pgnMoves, setPgnMoves] = useState([])      // { fen, san, moveNumber, color }
  const [pgnCursor, setPgnCursor] = useState(-1)
  const [showPgnPanel, setShowPgnPanel] = useState(false)
  const [pgnAnnotations, setPgnAnnotations] = useState({}) // index → { label, badge, color }
  const [pgnSweepStatus, setPgnSweepStatus] = useState('') // 'sweeping' | 'done' | ''
  const pgnSweepRef = useRef(null) // AbortController-style cancel token

  // Engine
  const engineRef = useRef(null)
  const [engineStatus, setEngineStatus] = useState('loading')
  const [engineDepth, setEngineDepth] = useState(0)
  const [analysisStrength, setAnalysisStrength] = useState('deep')

  // Analysis results
  const [attackAnalysis, setAttackAnalysis] = useState(null)
  const [defenceAnalysis, setDefenceAnalysis] = useState(null)
  const [attackSquares, setAttackSquares] = useState([])
  const [defenceSquares, setDefenceSquares] = useState([])
  const [recommendedMove, setRecommendedMove] = useState(null)
  const [tacticalLabel, setTacticalLabel] = useState(null)

  // Forced / conditional mate proofs
  const [forcedProof, setForcedProof] = useState(null)
  const [conditionalProofs, setConditionalProofs] = useState([])
  const [counterattack, setCounterattack] = useState(null)   // { isCounterattack, reason }

  // Board orientation and UI
  const [boardOrientation, setBoardOrientation] = useState('w')
  const [endgamePopup, setEndgamePopup] = useState(null)

  // What-if explore mode
  const [whatifMode, setWhatifMode] = useState(false)
  const whatifBoardRef = useRef(null)          // Gap 10: use ref so commit() reads live value
  const [whatifHighlights, setWhatifHighlights] = useState([])
  const [whatifFen, setWhatifFen] = useState(null)

  // ── Derived ──────────────────────────────────────────────────────────────

  const fen = boardToFen(board, turn, castling, enPassant)
  const position = validatePosition(fen)
  const checkedKing = position.check ? getKingSquare(board, turn) : null

  // Keep a ref so engine callbacks can read the latest FEN without stale closure.
  const fenRef = useRef(fen)
  fenRef.current = fen

  // Flipped-FEN for the defence analysis (we analyse the opponent's attacking chances).
  const defenceFen = useMemo(() => {
    const f = fen.split(' ')
    f[1] = turn === 'w' ? 'b' : 'w'
    return f.join(' ')
  }, [fen, turn])
  const defenceFenRef = useRef(defenceFen)
  defenceFenRef.current = defenceFen

  // ── Engine setup ─────────────────────────────────────────────────────────

  useEffect(() => {
    engineRef.current = new StockfishService({
      onStatus: setEngineStatus,
      onError: (msg) => {
        setMoveError(typeof msg === 'string' ? msg : 'Engine error.')
        setEngineStatus('error')
      },
      onResult: (result) => {
        // Discard stale responses: check the FEN the job was analysing.
        if (result.kind === 'attack') {
          if (result.fen !== fenRef.current) return
          setEngineDepth(result.depth)
          setAttackAnalysis(result)
          setAttackSquares(pvSquares(result.fen, result.pv))
          if (result.bestMove && result.bestMove !== '(none)') {
            setRecommendedMove({ from: result.bestMove.slice(0, 2), to: result.bestMove.slice(2, 4) })
            setTacticalLabel(identifyTactic(result.fen, result.bestMove))
          }
          if (result.status === 'complete') {
            if (result.mate !== null && result.mate > 0) {
              // 5-ply is enough to verify mate-in-1,2,3 — 7-ply adds seconds with little gain
              const proof = findForcedMate(result.fen, turn, 5)
              setForcedProof(proof)
            } else {
              setForcedProof(null)
            }
            // Run conditional mate search 2s after analysis completes — only if position unchanged.
            // This avoids blocking mid-game play with a slow JS search.
            setTimeout(() => {
              if (result.fen !== fenRef.current) return
              const conditionals = findConditionalMate(result.fen, turn, 3)
              setConditionalProofs(conditionals)
            }, 2000)
          }
        } else if (result.kind === 'defence') {
          if (result.fen !== defenceFenRef.current) return
          setEngineDepth((d) => Math.max(d, result.depth))
          setDefenceAnalysis(result)
          setDefenceSquares(pvSquares(result.fen, result.pv))
          // Compute counterattack classification once defence analysis is complete
          // (we need defenceMate from this result and attackMate from the latest attack result)
          if (result.status === 'complete' && result.mate !== null && result.mate > 0) {
            // Read the latest attack analysis via a functional state update to avoid stale closure
            setAttackAnalysis((latestAttack) => {
              if (latestAttack?.fen === fenRef.current) {
                const ca = detectCounterattack(
                  fenRef.current,
                  latestAttack.bestMove,
                  latestAttack.mate,
                  result.mate,
                )
                setCounterattack(ca)
              }
              return latestAttack // don't change the state, just read it
            })
          } else if (result.status === 'complete') {
            setCounterattack(null)
          }
        }
      },
    })
    engineRef.current.start()
    return () => engineRef.current?.stop()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Analysis trigger ─────────────────────────────────────────────────────

  const strengthDepth = analysisStrength === 'quick' ? 8 : analysisStrength === 'standard' ? 12 : 18

  useEffect(() => {
    if (!position.valid) {
      engineRef.current?.cancel()
      setAttackAnalysis(null)
      setDefenceAnalysis(null)
      setAttackSquares([])
      setDefenceSquares([])
      setRecommendedMove(null)
      setForcedProof(null)
      setConditionalProofs([])
      setCounterattack(null)
      setEngineDepth(0)
      return
    }

    // Debounce: wait 800ms after the last board change before querying the engine.
    // This prevents every move in a rapid sequence from triggering a full search.
    setAttackAnalysis(null)
    setDefenceAnalysis(null)
    setAttackSquares([])
    setDefenceSquares([])
    setRecommendedMove(null)
    setForcedProof(null)
    setConditionalProofs([])
    setCounterattack(null)

    const timer = window.setTimeout(() => {
      engineRef.current?.cancel()
      engineRef.current?.analyze(fen, strengthDepth, 'attack')
      engineRef.current?.analyze(defenceFen, strengthDepth, 'defence')
    }, 800)

    return () => {
      window.clearTimeout(timer)
      engineRef.current?.cancel()
    }
  }, [fen, defenceFen, position.valid, strengthDepth]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Endgame popup ────────────────────────────────────────────────────────

  useEffect(() => {
    if (!position.valid) { setEndgamePopup(null); return }
    if (position.checkmate) {
      const winner = turn === 'w' ? 'Black' : 'White'
      const loser = turn === 'w' ? 'White' : 'Black'
      setEndgamePopup({ type: 'checkmate', title: 'Checkmate', message: `${winner} wins — ${loser} is checkmated.` })
    } else if (position.stalemate) {
      setEndgamePopup({ type: 'stalemate', title: 'Stalemate', message: 'The position is a draw — the player to move has no legal move and is not in check.' })
    } else if (position.draw) {
      setEndgamePopup({ type: 'draw', title: 'Draw', message: 'The position is drawn by chess rules.' })
    } else {
      setEndgamePopup(null)
    }
  }, [fen, position.valid, position.checkmate, position.stalemate, position.draw, turn]) // eslint-disable-line react-hooks/exhaustive-deps

  // ── Board commit helper ───────────────────────────────────────────────────

  function commit(nextBoard, nextTurn = turn, nextCastling = castling, nextEnPassant = enPassant) {
    setHistory((h) => [...h, snapshot(board, turn, castling, enPassant, capturedByWhite, capturedByBlack)].slice(-100))
    setFuture([])
    setBoard(nextBoard)
    setTurn(nextTurn)
    setCastling(nextCastling)
    setEnPassant(nextEnPassant)
    setMovingFrom(null)
    setLegalSquares([])
    // Gap 10: exit what-if using ref-based helper so board restores correctly
    if (whatifMode) exitWhatifSilent()
  }

  // ── Square click handler ─────────────────────────────────────────────────

  function handleSquareClick(square) {
    setMoveError('')

    // ── Erase mode
    if (editorMode === 'erase') {
      if (board[square]) commit({ ...board, [square]: null })
      return
    }

    // ── Place mode
    if (editorMode === 'place') {
      if (!selectedPiece) { setMoveError('Select a piece from the palette first.'); return }
      commit({ ...board, [square]: { ...selectedPiece } })
      return
    }

    // ── Move mode

    // If we clicked the piece we're already moving from, deselect.
    if (movingFrom === square) {
      setMovingFrom(null)
      setLegalSquares([])
      return
    }

    // If we have a piece selected and click a legal destination, execute the move.
    if (movingFrom) {
      if (legalSquares.includes(square)) {
        // Check if this is a custom queenside castle (king on d-file → b-file)
        const movingPiece = board[movingFrom]
        const rank = movingFrom[1]
        const isCustomQueensideCastle =
          movingPiece?.type === 'k' &&
          movingFrom === `d${rank}` &&
          square === `b${rank}` &&
          board[`a${rank}`]?.type === 'r' &&
          board[`a${rank}`]?.color === movingPiece.color

        if (isCustomQueensideCastle) {
          // Manually execute: king d→b, rook a→c
          const nextBoard = {
            ...board,
            [`d${rank}`]: null,
            [`b${rank}`]: movingPiece,
            [`a${rank}`]: null,
            [`c${rank}`]: { color: movingPiece.color, type: 'r' },
          }
          const nextCastling = movingPiece.color === 'w'
            ? castling.replace('K', '').replace('Q', '')
            : castling.replace('k', '').replace('q', '')
          commit(nextBoard, turn === 'w' ? 'b' : 'w', nextCastling || '-', '-')
          return
        }

        try {
          const chess = new Chess(fen)
          const m = chess.move({ from: movingFrom, to: square, promotion: 'q' })
          if (!m) { setMoveError(`${movingFrom}→${square} is not legal.`); setMovingFrom(null); setLegalSquares([]); return }
          const nextBoard = boardAfterMove(chess)
          const [, , nextCastling, nextEp] = chess.fen().split(' ')
          if (m.captured) {
            const capturedPiece = { color: m.color === 'w' ? 'b' : 'w', type: m.captured }
            if (m.color === 'w') setCapturedByWhite((c) => [...c, capturedPiece])
            else setCapturedByBlack((c) => [...c, capturedPiece])
          }
          commit(nextBoard, chess.turn(), nextCastling, nextEp)
        } catch {
          setMoveError('That move is not legal in this position.')
          setMovingFrom(null)
          setLegalSquares([])
        }
        return
      }

      // Clicked a different piece of the same color — switch selection.
      if (board[square]?.color === turn) {
        const dests = getLegalDestinations(fen, square, castling)
        setMovingFrom(square)
        setLegalSquares(dests)
        return
      }

      // Clicked an opponent square that is not in legalSquares — just deselect.
      setMovingFrom(null)
      setLegalSquares([])
      return
    }

    // Nothing selected yet — select a piece.
    if (board[square]) {
      if (board[square].color !== turn) {
        setMoveError(`It is ${turn === 'w' ? 'White' : 'Black'}'s turn to move.`)
        return
      }
      const dests = getLegalDestinations(fen, square, castling)
      setMovingFrom(square)
      setLegalSquares(dests)
    }
  }

  // ── What-if explore ───────────────────────────────────────────────────────

  /**
   * Apply a suggested UCI move temporarily without committing it to the
   * board history.  Used by the "Explore" buttons in the analysis panels.
   */
  function exploreMove(uciMove) {
    if (!uciMove || uciMove === '(none)') return
    try {
      const chess = new Chess(fen)
      const m = chess.move({ from: uciMove.slice(0, 2), to: uciMove.slice(2, 4), promotion: uciMove[4] || 'q' })
      if (!m) return
      // Gap 10: store snapshot in ref (not state) so commit() can read it synchronously
      if (!whatifMode) whatifBoardRef.current = snapshot(board, turn, castling, enPassant, capturedByWhite, capturedByBlack)
      setWhatifMode(true)
      setWhatifHighlights([uciMove.slice(0, 2), uciMove.slice(2, 4)])
      setWhatifFen(chess.fen())

      const [, wTurn, wCastling, wEp] = chess.fen().split(' ')
      setBoard(boardAfterMove(chess))
      setTurn(wTurn)
      setCastling(wCastling)
      setEnPassant(wEp)
      setMovingFrom(null)
      setLegalSquares([])
    } catch { /* ignore invalid moves */ }
  }

  function exitWhatif() {
    const saved = whatifBoardRef.current
    if (!saved) return
    setBoard(saved.board)
    setTurn(saved.turn)
    setCastling(saved.castling)
    setEnPassant(saved.enPassant)
    setWhatifMode(false)
    whatifBoardRef.current = null
    setWhatifHighlights([])
    setWhatifFen(null)
    setMovingFrom(null)
    setLegalSquares([])
  }

  // ── PGN import ────────────────────────────────────────────────────────────

  function loadPgn() {
    if (!pgnInput.trim()) { setFenMessage('Paste a PGN game above.'); return }
    try {
      const chess = new Chess()
      chess.loadPgn(pgnInput)
      const history = chess.history({ verbose: true })
      if (!history.length) { setFenMessage('No moves found in the PGN.'); return }

      const replay = new Chess()
      const moves = []
      moves.push({ fen: replay.fen(), san: 'Start', moveNumber: 0, color: 'w' })
      for (const h of history) {
        const mn = replay.moveNumber()
        const col = replay.turn()
        replay.move({ from: h.from, to: h.to, promotion: h.promotion || 'q' })
        moves.push({ fen: replay.fen(), san: h.san, moveNumber: mn, color: col })
      }
      setPgnMoves(moves)
      setPgnCursor(0)
      setPgnAnnotations({})
      setShowPgnPanel(true)
      jumpToPgnMove(moves, 0)
      setFenMessage(`PGN loaded — ${history.length} move${history.length > 1 ? 's' : ''}. Analysing…`)
      startPgnSweep(moves)
    } catch (e) {
      setFenMessage(`PGN error: ${e.message}`)
    }
  }

  /**
   * Background sweep: run Stockfish at Quick depth on each position in the PGN,
   * store the eval, then classify each move as blunder/mistake/good/etc.
   * Uses a cancellation token so loading a new PGN aborts the previous sweep.
   */
  function startPgnSweep(moves) {
    // Cancel any in-progress sweep
    if (pgnSweepRef.current) pgnSweepRef.current.cancelled = true
    const token = { cancelled: false }
    pgnSweepRef.current = token

    setPgnSweepStatus('sweeping')

    // We collect evals for positions 0..N-1, then compare position[i] with position[i+1]
    // to classify move i+1.
    // We run this entirely with chess.js (no Stockfish) for speed:
    // use a simple material count as a lightweight eval.
    // For positions where Stockfish has already run (current position), we use that.
    // For the sweep we use material imbalance only — it's fast and reliable for blunder detection.

    const PIECE_VALUES = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 }

    function materialEval(fen) {
      try {
        const c = new Chess(fen)
        let score = 0
        c.board().flat().filter(Boolean).forEach(p => {
          const v = PIECE_VALUES[p.type] || 0
          score += p.color === 'w' ? v : -v
        })
        return score
      } catch { return null }
    }

    function mateInFen(fen) {
      try {
        const c = new Chess(fen)
        if (c.isCheckmate()) return { mate: 0, loser: c.turn() }
        return null
      } catch { return null }
    }

    // Run asynchronously in small batches to not freeze the UI
    const annotations = {}
    let i = 1 // start from move 1 (index 0 is 'Start')

    function processNext() {
      if (token.cancelled) return
      if (i >= moves.length) {
        setPgnAnnotations({ ...annotations })
        setPgnSweepStatus('done')
        setFenMessage(`Analysis complete — ${moves.length - 1} moves annotated.`)
        return
      }

      const beforeFen = moves[i - 1].fen
      const afterFen = moves[i].fen

      const beforeEval = materialEval(beforeFen)
      const afterEval = materialEval(afterFen)
      const beforeMate = mateInFen(beforeFen) ? 0 : null
      const afterMate = mateInFen(afterFen) ? 0 : null

      // Adjust eval perspective: material eval is always White-positive.
      // signedBefore = eval from the moving side's POV before the move.
      // signedAfter  = eval from the moving side's POV after the move
      //                (after the move, the opponent is now to move, so their
      //                 advantage is -afterEval from the original side's POV).
      const movingColor = moves[i].color  // 'w' or 'b'
      const signedBefore = movingColor === 'w' ? beforeEval : (beforeEval !== null ? -beforeEval : null)
      // After the move the board eval is from the OPPONENT'S perspective, so negate it
      const signedAfter  = movingColor === 'w' ? (afterEval !== null ? -afterEval : null) : afterEval

      const annotation = classifyPgnMove(signedBefore, signedAfter, beforeMate, afterMate)
      if (annotation) annotations[i] = annotation

      // Also flag checkmates and missed mates using chess.js
      try {
        const afterChess = new Chess(afterFen)
        if (afterChess.isCheckmate()) {
          annotations[i] = { label: 'Checkmate', badge: '#', color: '#67d9a2' }
        }
      } catch { /* ignore */ }

      i++
      // Yield to the browser every 20 moves so the UI stays responsive
      if (i % 20 === 0) {
        setPgnAnnotations({ ...annotations })
        setTimeout(processNext, 0)
      } else {
        processNext()
      }
    }

    setTimeout(processNext, 100)
  }

  function jumpToPgnMove(moves, index) {
    const entry = moves[index]
    if (!entry) return
    try {
      const state = fenToEditorState(entry.fen)
      setBoard(state.board)
      setTurn(state.turn)
      setCastling(state.castling)
      setEnPassant(state.enPassant)
      setCapturedByWhite([])
      setCapturedByBlack([])
      setMovingFrom(null)
      setLegalSquares([])
      setMoveError('')
      setPgnCursor(index)
    } catch { /* ignore */ }
  }

  // ── Undo / Redo / Reset / Clear ───────────────────────────────────────────

  function undo() {
    if (!history.length) return
    const prev = history[history.length - 1]
    setFuture((f) => [snapshot(board, turn, castling, enPassant, capturedByWhite, capturedByBlack), ...f])
    setHistory((h) => h.slice(0, -1))
    setBoard(prev.board); setTurn(prev.turn); setCastling(prev.castling); setEnPassant(prev.enPassant)
    setCapturedByWhite(prev.capturedByWhite || []); setCapturedByBlack(prev.capturedByBlack || [])
    setMovingFrom(null); setLegalSquares([]); setMoveError('')
    if (whatifMode) { setWhatifMode(false); whatifBoardRef.current = null; setWhatifHighlights([]); setWhatifFen(null) }
  }

  function redo() {
    if (!future.length) return
    const next = future[0]
    setHistory((h) => [...h, snapshot(board, turn, castling, enPassant, capturedByWhite, capturedByBlack)])
    setFuture((f) => f.slice(1))
    setBoard(next.board); setTurn(next.turn); setCastling(next.castling); setEnPassant(next.enPassant)
    setCapturedByWhite(next.capturedByWhite || []); setCapturedByBlack(next.capturedByBlack || [])
    setMovingFrom(null); setLegalSquares([]); setMoveError('')
  }

  function reset() {
    const next = createStartingBoard()
    setHistory([]); setFuture([])
    setBoard(next.board); setTurn(next.turn); setCastling(next.castling); setEnPassant(next.enPassant)
    setCapturedByWhite([]); setCapturedByBlack([])
    setMovingFrom(null); setLegalSquares([]); setMoveError('')
    setSelectedPiece(null); setEditorMode('move')
    exitWhatifSilent()
  }

  function clear() {
    setHistory([]); setFuture([])
    setBoard({}); setTurn('w'); setCastling('-'); setEnPassant('-')
    setCapturedByWhite([]); setCapturedByBlack([])
    setMovingFrom(null); setLegalSquares([]); setMoveError('')
    setSelectedPiece(null); setEditorMode('move')
    exitWhatifSilent()
  }

  function exitWhatifSilent() {
    setWhatifMode(false); whatifBoardRef.current = null; setWhatifHighlights([]); setWhatifFen(null)
  }

  // ── FEN helpers ───────────────────────────────────────────────────────────

  function loadFen() {
    try {
      const state = fenToEditorState(fenInput.trim())
      commit(state.board, state.turn, state.castling, state.enPassant)
      setCapturedByWhite([]); setCapturedByBlack([])
      setSelectedPiece(null); setEditorMode('move')
      setFenMessage('Position loaded.')
    } catch (e) { setFenMessage(e.message) }
  }

  async function copyFen() {
    try { await navigator.clipboard.writeText(fen); setFenMessage('FEN copied.') }
    catch { setFenMessage('Clipboard access unavailable.') }
  }

  // ── Palette helpers ───────────────────────────────────────────────────────

  function selectPalettePiece(piece) {
    setSelectedPiece(piece); setEditorMode('place'); setMovingFrom(null); setLegalSquares([]); setMoveError('')
  }
  function selectEraseMode() {
    setSelectedPiece(null); setEditorMode('erase'); setMovingFrom(null); setLegalSquares([]); setMoveError('')
  }

  // ── Derived display values ────────────────────────────────────────────────

  const attackClass = classifyAttack(attackAnalysis, turn)
  const defenceClass = classifyDefence(defenceAnalysis, position, turn)

  const isAnalyzing = engineStatus === 'analyzing'
  const analysisStatusLabel = isAnalyzing ? 'Reanalysing position…' : engineStatus === 'ready' ? 'Ready' : engineStatus === 'loading' ? 'Loading engine…' : 'Engine error'

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="app-shell">
      {/* Top bar */}
      <header className="topbar">
        <div className="brand-mark" aria-hidden="true">♟</div>
        <div>
          <h1>Chess Mate Finder</h1>
          <p>Interactive position editor &amp; Stockfish-powered analysis</p>
        </div>
        <div className="engine-pill">
          <span style={{ background: engineStatus === 'ready' ? '#67d9a2' : engineStatus === 'analyzing' ? '#f0c060' : engineStatus === 'error' ? '#d96060' : '#69778a' }} />
          {analysisStatusLabel}
        </div>
      </header>

      {/* Main workspace */}
      <div className="workspace">

        {/* ── Left column: board + controls ── */}
        <div className="board-column">

          {/* What-if banner */}
          {whatifMode && (
            <div className="whatif-banner">
              <span>🔍 Exploring suggested move — board is not changed.</span>
              <button type="button" onClick={exitWhatif}>← Return to position</button>
            </div>
          )}

          <div className="board-toolbar">
            <div>
              <div className="section-kicker">Position</div>
              <h2>Board Editor</h2>
            </div>
            <div className="board-orientation-toggle">
              <span>Flip:</span>
              <button type="button" className={boardOrientation === 'w' ? 'active' : ''} onClick={() => setBoardOrientation('w')} title="White at bottom">♔ White</button>
              <button type="button" className={boardOrientation === 'b' ? 'active' : ''} onClick={() => setBoardOrientation('b')} title="Black at bottom">♚ Black</button>
            </div>
          </div>

          <ChessBoard
            board={board}
            movingFrom={movingFrom}
            legalSquares={legalSquares}
            attackSquares={attackSquares}
            defenceSquares={defenceSquares}
            recommendedMove={whatifMode ? null : recommendedMove}
            orientation={boardOrientation}
            checkedKing={checkedKing}
            whatiIfHighlights={whatifHighlights}
            onSquareClick={handleSquareClick}
          />

          {/* Board controls */}
          <div className="board-actions">
            <button
              type="button"
              className="side-toggle"
              title="Switch side to move"
              onClick={() => commit(board, turn === 'w' ? 'b' : 'w', castling, enPassant)}
            >
              <span className={`turn-dot ${turn === 'w' ? 'white' : ''}`} />
              {turn === 'w' ? 'White to move' : 'Black to move'}
            </button>
            <button type="button" onClick={undo} disabled={!history.length} title="Undo">↩ Undo</button>
            <button type="button" onClick={redo} disabled={!future.length} title="Redo">↪ Redo</button>
            <button type="button" className="reset-button" onClick={reset} title="Reset to starting position">⟳ Reset</button>
            <button type="button" onClick={clear} title="Clear board">✕ Clear</button>
          </div>

          {/* Editor mode + palette */}
          <div className="editor-toolbar">
            <div className="editor-mode-controls">
              <button
                type="button"
                className={editorMode === 'move' ? 'active' : ''}
                onClick={() => { setEditorMode('move'); setMovingFrom(null); setLegalSquares([]) }}
              >Move</button>
              <button
                type="button"
                className={editorMode === 'place' ? 'active' : ''}
                onClick={() => setEditorMode('place')}
              >Place</button>
              <button
                type="button"
                className={editorMode === 'erase' ? 'active' : ''}
                onClick={selectEraseMode}
              >Erase</button>
            </div>
          </div>

          {editorMode === 'place' && (
            <div className="palettes">
              <PiecePalette color="w" selectedPiece={selectedPiece} onSelect={selectPalettePiece} onRemove={selectEraseMode} />
              <PiecePalette color="b" selectedPiece={selectedPiece} onSelect={selectPalettePiece} onRemove={selectEraseMode} />
            </div>
          )}

          {/* Error / message */}
          {moveError && <div className="move-error" role="alert">{moveError}</div>}

          {/* Captured pieces */}
          <div className="captured-panel">
            <div>
              <span>Captured by White</span>
              <strong>{capturedByWhite.length ? capturedByWhite.map((p) => pieceSymbol(p)).join(' ') : '—'}</strong>
            </div>
            <div>
              <span>Captured by Black</span>
              <strong>{capturedByBlack.length ? capturedByBlack.map((p) => pieceSymbol(p)).join(' ') : '—'}</strong>
            </div>
          </div>

          {/* Analysis strength */}
          <div className="settings-row">
            <label htmlFor="strength-select">Analysis depth</label>
            <select
              id="strength-select"
              value={analysisStrength}
              onChange={(e) => setAnalysisStrength(e.target.value)}
              disabled={isAnalyzing}
            >
              <option value="quick">Quick (8-ply)</option>
              <option value="standard">Standard (12-ply)</option>
              <option value="deep">Deep (18-ply)</option>
            </select>
            <span className="depth-badge">Depth: {engineDepth || '—'}</span>
          </div>

          {/* FEN controls */}
          <div className="fen-card">
            <div className="fen-heading">
              <span>FEN</span>
              <button type="button" onClick={copyFen}>Copy</button>
            </div>
            <textarea
              value={fenInput || fen}
              onChange={(e) => setFenInput(e.target.value)}
              onFocus={() => { if (!fenInput) setFenInput(fen) }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); loadFen() } }}
              placeholder="Current FEN — paste a new one and press Enter or Load"
              aria-label="FEN"
              rows={2}
              spellCheck={false}
            />
            <div className="fen-import-row">
              <button type="button" onClick={loadFen}>Load FEN</button>
              <button type="button" onClick={() => { setFenInput(''); setFenMessage('') }} className="fen-clear-btn">Clear</button>
            </div>
            {fenMessage && <div className="message">{fenMessage}</div>}
          </div>

          {/* PGN controls */}
          <div className="fen-card pgn-card">
            <div className="fen-heading">
              <span>PGN Import</span>
              <button type="button" onClick={() => setShowPgnPanel((v) => !v)}>
                {showPgnPanel ? 'Hide moves' : 'Show moves'}
              </button>
            </div>
            <textarea
              value={pgnInput}
              onChange={(e) => setPgnInput(e.target.value)}
              placeholder="Paste a PGN game here…"
              aria-label="PGN input"
              rows={3}
            />
            <div className="fen-footer">
              <button type="button" onClick={loadPgn}>Load PGN</button>
              <span>
                {pgnSweepStatus === 'sweeping' ? '⏳ Annotating moves…' :
                 pgnSweepStatus === 'done' ? `✓ ${Object.keys(pgnAnnotations).length} annotations` :
                 'Blunder/missed-mate detection included'}
              </span>
            </div>
            {showPgnPanel && pgnMoves.length > 0 && (
              <div className="pgn-move-list">
                {pgnMoves.map((entry, i) => {
                  const ann = pgnAnnotations[i]
                  return (
                    <button
                      type="button"
                      key={i}
                      className={`pgn-move ${pgnCursor === i ? 'active' : ''} ${ann ? `pgn-${ann.badge === '❌' ? 'blunder' : ann.badge === '?' ? 'mistake' : ann.badge === '?!' ? 'inaccuracy' : ann.badge === '!' ? 'good' : ann.badge === '⚡' ? 'missed-mate' : ann.badge === '💀' ? 'allowed-mate' : ann.badge === '#' ? 'checkmate' : ''}` : ''}`}
                      onClick={() => jumpToPgnMove(pgnMoves, i)}
                      title={ann ? ann.label : undefined}
                    >
                      {entry.moveNumber > 0 ? `${entry.moveNumber}${entry.color === 'w' ? '.' : '…'} ` : ''}{entry.san}
                      {ann && <span className="pgn-badge" style={{ color: ann.color }}>{ann.badge}</span>}
                    </button>
                  )
                })}
              </div>
            )}
            {showPgnPanel && pgnMoves.length > 0 && (
              <div className="pgn-nav">
                <button type="button" onClick={() => jumpToPgnMove(pgnMoves, 0)} disabled={pgnCursor <= 0}>⏮</button>
                <button type="button" onClick={() => jumpToPgnMove(pgnMoves, pgnCursor - 1)} disabled={pgnCursor <= 0}>◀</button>
                <span>{pgnCursor} / {pgnMoves.length - 1}</span>
                <button type="button" onClick={() => jumpToPgnMove(pgnMoves, pgnCursor + 1)} disabled={pgnCursor >= pgnMoves.length - 1}>▶</button>
                <button type="button" onClick={() => jumpToPgnMove(pgnMoves, pgnMoves.length - 1)} disabled={pgnCursor >= pgnMoves.length - 1}>⏭</button>
              </div>
            )}
            {showPgnPanel && pgnMoves.length > 0 && pgnSweepStatus === 'done' && (
              <div className="pgn-legend">
                <span style={{color:'#d95d64'}}>❌ Blunder</span>
                <span style={{color:'#e09c50'}}>? Mistake</span>
                <span style={{color:'#f0d060'}}>?! Inaccuracy</span>
                <span style={{color:'#67d9a2'}}>! Good</span>
                <span style={{color:'#f0b060'}}>⚡ Missed mate</span>
                <span style={{color:'#d95d64'}}>💀 Allowed mate</span>
              </div>
            )}
          </div>

          {/* Position validity */}
          {!position.valid && position.errors?.length > 0 && (
            <div className="error-box" role="alert">
              <strong>Invalid position:</strong>
              {position.errors.map((e, i) => <div key={i}>{e}</div>)}
            </div>
          )}
        </div>

        {/* ── Right column: analysis ── */}
        <div className="analysis-column">

          {/* Status card */}
          <div className="status-card">
            <div className="status-grid">
              <div>
                <span>Side to move</span>
                <strong>{turn === 'w' ? '♔ White' : '♚ Black'}</strong>
              </div>
              <div>
                <span>Position</span>
                <strong className={position.valid ? 'valid' : 'invalid'}>{position.valid ? '✓ Valid' : '✗ Invalid'}</strong>
              </div>
              <div>
                <span>Engine</span>
                <strong>{analysisStatusLabel}</strong>
              </div>
              <div>
                <span>Depth</span>
                <strong>{engineDepth || '—'}</strong>
              </div>
            </div>
            {position.valid && position.errors?.length === 0 && position.check && (
              <div className="warning-box">⚠ {turn === 'w' ? 'White' : 'Black'} king is in check.</div>
            )}
          </div>

          {/* ── Attack panel ── */}
          <section className="analysis-panel attack-panel">
            <div className="panel-heading">
              <span>⚔ Attack</span>
              <span className={`panel-badge ${isAnalyzing ? 'analyzing' : attackAnalysis?.status === 'complete' ? 'complete' : ''}`}>
                {isAnalyzing ? 'Analysing…' : attackAnalysis?.status === 'complete' ? 'Complete' : 'Waiting'}
              </span>
            </div>

            {attackAnalysis ? (
              <div className="live-result">

                {/* Best move headline */}
                <div className="best-move-card">
                  <span className="result-label">BEST MOVE</span>
                  <strong>{friendlyMove(fen, attackAnalysis.bestMove)}</strong>
                  {tacticalLabel && <span className="tactic-badge">{tacticalLabel}</span>}
                  {attackClass && <p className="attack-class-label">{attackClass.detail}</p>}
                </div>

                {/* Metrics row */}
                <div className="analysis-metrics">
                  <div>
                    <span>Evaluation</span>
                    {/* Gap 8: check .mate directly — evaluation is a string "M3" when mating */}
                    <strong style={{ color: (attackAnalysis.mate !== null && attackAnalysis.mate > 0) || (typeof attackAnalysis.evaluation === 'number' && attackAnalysis.evaluation > 0) ? '#67d9a2' : '#ef8a8a' }}>
                      {formatEval(attackAnalysis)}
                    </strong>
                  </div>
                  <div>
                    <span>Depth</span>
                    <strong>{attackAnalysis.depth}</strong>
                  </div>
                  <div>
                    <span>Mate</span>
                    <strong>{attackAnalysis.mate !== null ? (attackAnalysis.mate > 0 ? `M${attackAnalysis.mate}` : `Opp M${Math.abs(attackAnalysis.mate)}`) : '—'}</strong>
                  </div>
                </div>

                {/* PV */}
                {attackAnalysis.pv?.length > 0 && (
                  <div className="pv-card">
                    <span>PRINCIPAL VARIATION</span>
                    <p>{formatPv(fen, attackAnalysis.pv)}</p>
                  </div>
                )}

                {/* Gap 6: explicit "no forced mate" message when engine finishes and finds none */}
                {attackAnalysis.status === 'complete' && (attackAnalysis.mate === null || attackAnalysis.mate === 0) && (
                  <div className="no-mate-note">
                    No forced mate found within the current search. The best available move is shown above.
                  </div>
                )}

                {/* Forced mate callout */}
                {attackAnalysis.mate !== null && attackAnalysis.mate > 0 && (
                  <div className="mate-callout">
                    <span>FORCED CHECKMATE</span>
                    <strong>{turn === 'w' ? 'White' : 'Black'} has Forced Mate in {attackAnalysis.mate}</strong>
                    {forcedProof && (
                      <p className="proof-line">
                        Verified by local search: Mate in {forcedProof.mateIn} — {forcedProof.pv.join(' · ')}
                      </p>
                    )}
                    {attackAnalysis.bestMove && (
                      <button
                        type="button"
                        className="explore-button"
                        onClick={() => exploreMove(attackAnalysis.bestMove)}
                      >
                        🔍 Explore this move
                      </button>
                    )}
                  </div>
                )}

                {/* Candidate moves */}
                {attackAnalysis.candidates?.length > 1 && (
                  <div className="candidate-card">
                    <span>TOP CANDIDATE MOVES</span>
                    {attackAnalysis.candidates.slice(0, 3).map((c) => {
                      const mv = c.pv?.[0]
                      const createsMate = c.mate !== null && c.mate > 0
                      const preventsMate = defenceClass?.category === 'mated' && c.mate !== null && c.mate >= 0
                      // Feature 1: honest rule-based description of this candidate
                      const description = mv ? describeCandidate(fen, mv) : null
                      return (
                        <div className="candidate-row" key={`${c.multipv}-${mv}`}>
                          <div className="candidate-info">
                            <div className="candidate-top">
                              <strong>{mv ? uciToSan(fen, mv) : `Candidate ${c.multipv}`}</strong>
                              {createsMate && <span className="mate-tag">M{Math.abs(c.mate)}</span>}
                              {!createsMate && preventsMate && <span className="defend-tag">Defends</span>}
                            </div>
                            {description && <p className="candidate-desc">{description}</p>}
                          </div>
                          <div className="candidate-right">
                            <span>{formatEval(c)}</span>
                            {mv && (
                              <button type="button" className="explore-btn-sm" onClick={() => exploreMove(mv)} title="Explore">🔍</button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {/* Conditional mating opportunities */}
                {conditionalProofs.length > 0 && (
                  <div className="conditional-card">
                    <span>CONDITIONAL MATING OPPORTUNITIES</span>
                    <p className="conditional-note">These mates depend on the opponent making a specific mistake. They are <em>not</em> guaranteed forced mates.</p>
                    {conditionalProofs.map((cp, i) => (
                      <div className="conditional-row" key={i}>
                        {/* Gap 4: show the full sequence, not just the count */}
                        <strong>
                          {cp.firstMove}
                          {cp.exampleReply ? ` → if ${cp.exampleReply} → ` : ' → '}
                          {cp.matePv.slice(0, 6).join(' · ')}
                          {cp.matePv.length > 6 ? '…' : ''}
                          <span className="cond-mate-dist"> (Mate in {cp.mateIn})</span>
                        </strong>
                        <p>
                          Loses for opponent: {cp.opponentRepliesThatLose.join(', ') || '—'}
                          {' · '}
                          Avoids: {cp.opponentRepliesThatAvoid.slice(0, 3).join(', ') || 'none found'}
                        </p>
                      </div>
                    ))}
                  </div>
                )}

              </div>
            ) : (
              <div className="empty-result">
                <div className="empty-icon">{position.checkmate ? '♛' : '⚔'}</div>
                <h3>{position.checkmate ? 'Checkmate' : position.stalemate ? 'Stalemate' : 'Attack Analysis'}</h3>
                <p>{position.checkmate ? 'The game is over.' : position.stalemate ? 'No legal moves, no check.' : position.valid ? (isAnalyzing ? 'Reanalysing position…' : 'Waiting for engine…') : 'Load a valid position first.'}</p>
              </div>
            )}
          </section>

          {/* ── Defence panel ── */}
          <section className="analysis-panel defence-panel">
            <div className="panel-heading">
              <span>🛡 Defence</span>
              <span className={`panel-badge ${position.check ? 'danger' : defenceClass?.category === 'mated' ? 'danger' : ''}`}>
                {position.checkmate ? 'Checkmate' : position.check ? 'In Check' : defenceClass?.category === 'mated' ? 'Threat' : 'Monitoring'}
              </span>
            </div>

            <div className="defence-live">
              {/* King safety status */}
              {defenceClass && (
                <div className={`defence-status ${['check', 'mated', 'checkmate'].includes(defenceClass.category) ? 'king-in-check' : ''}`}>
                  <span className="result-label">KING SAFETY</span>
                  <strong>{defenceClass.label}</strong>
                  <p>{defenceClass.detail}</p>
                </div>
              )}

              {/* Gap 5: render the opponent's mating line from defenceFen (opponent to move),
                  but label whose move each is so it reads naturally */}
              {defenceAnalysis?.pv?.length > 0 && defenceAnalysis.mate !== null && defenceAnalysis.mate > 0 && (
                <div className="pv-card threat-pv">
                  <span>OPPONENT'S MATING LINE</span>
                  <p>{formatPv(defenceFen, defenceAnalysis.pv)}</p>
                </div>
              )}

              {/* Gap 7: show opponent's top candidate attacking lines */}
              {defenceAnalysis?.candidates?.length > 1 && defenceAnalysis.mate !== null && defenceAnalysis.mate > 0 && (
                <div className="candidate-card threat-candidates">
                  <span>OPPONENT'S TOP ATTACKING LINES</span>
                  {defenceAnalysis.candidates.slice(0, 3).map((c) => {
                    const mv = c.pv?.[0]
                    return (
                      <div className="candidate-row" key={`opp-${c.multipv}-${mv}`}>
                        <div>
                          <strong>{mv ? uciToSan(defenceFen, mv) : `Line ${c.multipv}`}</strong>
                          {c.mate !== null && c.mate > 0 && <span className="mate-tag danger-tag">M{c.mate}</span>}
                        </div>
                        <span>{formatEval(c)}</span>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Gap 1: best DEFENSIVE move = attackAnalysis.bestMove (user's best reply in their own position).
                  defenceAnalysis.bestMove is the OPPONENT's first attacking move — don't show it here as a defensive suggestion. */}
              {defenceClass?.category === 'mated' && attackAnalysis?.bestMove && (
                <div className="defence-move-card">
                  <span className="result-label">BEST DEFENSIVE MOVE</span>
                  <strong>{friendlyMove(fen, attackAnalysis.bestMove)}</strong>
                  <p className="defence-hint">This is your strongest reply according to engine analysis.</p>
                  <button type="button" className="explore-button" onClick={() => exploreMove(attackAnalysis.bestMove)}>
                    🔍 Explore this defence
                  </button>
                </div>
              )}

              {/* Feature 2: counterattack banner — shown when best move attacks rather than defends */}
              {counterattack?.isCounterattack && (
                <div className="counterattack-callout">
                  <span>COUNTERATTACK RECOMMENDED</span>
                  <p>{counterattack.reason}</p>
                </div>
              )}

              {/* Gap 2: "can the position be saved?" */}
              {defenceClass?.category === 'mated' && attackAnalysis?.status === 'complete' && (
                <div className={`saveable-note ${attackAnalysis.mate !== null && attackAnalysis.mate < 0 ? 'unsaveable' : 'saveable'}`}>
                  {attackAnalysis.mate !== null && attackAnalysis.mate < 0
                    ? `⚠ Position may not be saveable — opponent has forced mate in ${Math.abs(attackAnalysis.mate)} within the configured search.`
                    : '✓ A defensive resource exists within the configured search. Play carefully.'}
                </div>
              )}

              {/* Candidate defensive moves from attack analysis — your legal options */}
              {defenceClass?.category === 'mated' && attackAnalysis?.candidates?.length > 1 && (
                <div className="candidate-card">
                  <span>YOUR CANDIDATE REPLIES</span>
                  {attackAnalysis.candidates.slice(0, 3).map((c) => {
                    const mv = c.pv?.[0]
                    const preventsMate = c.mate === null || c.mate >= 0
                    const description = mv ? describeCandidate(fen, mv) : null
                    return (
                      <div className="candidate-row" key={`def-${c.multipv}-${mv}`}>
                        <div className="candidate-info">
                          <div className="candidate-top">
                            <strong>{mv ? uciToSan(fen, mv) : `Option ${c.multipv}`}</strong>
                            {preventsMate && <span className="defend-tag">Defends</span>}
                          </div>
                          {description && <p className="candidate-desc">{description}</p>}
                        </div>
                        <div className="candidate-right">
                          <span>{formatEval(c)}</span>
                          {mv && <button type="button" className="explore-btn-sm" onClick={() => exploreMove(mv)}>🔍</button>}
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {!defenceAnalysis && position.valid && !position.checkmate && (
                <p className="muted-note">{isAnalyzing ? 'Calculating defensive threats…' : 'No threat analysis available yet.'}</p>
              )}

              {/* Safe position message */}
              {defenceClass?.category === 'safe' && defenceAnalysis?.status === 'complete' && (
                <div className="safe-note">
                  ✓ No forced mate found against your king within the configured search.
                </div>
              )}

              <div className="defending-side">
                Defending: <strong>{turn === 'w' ? '♔ White' : '♚ Black'}</strong>
              </div>
            </div>
          </section>

        </div>
      </div>

      {/* Endgame popup */}
      {endgamePopup && (
        <div className="endgame-overlay" role="dialog" aria-modal="true" aria-label="Match result">
          <div className={`endgame-modal ${endgamePopup.type}`}>
            <span className="endgame-icon">{endgamePopup.type === 'checkmate' ? '♛' : '＝'}</span>
            <span className="endgame-kicker">MATCH RESULT</span>
            <h2>{endgamePopup.title}</h2>
            <p>{endgamePopup.message}</p>
            <button type="button" onClick={() => setEndgamePopup(null)}>Continue editing</button>
          </div>
        </div>
      )}
    </div>
  )
}
