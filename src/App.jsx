import { useEffect, useMemo, useRef, useState } from 'react'
import { Chess } from 'chess.js'
import ChessBoard from './components/ChessBoard.jsx'
import PiecePalette from './components/PiecePalette.jsx'
import {
  boardToFen,
  createStartingBoard,
  fenToEditorState,
  getKingSquare,
  validatePosition,
} from './lib/chessPosition.js'
import { StockfishService } from './lib/stockfishService.js'
import { pieceSymbol } from './lib/pieceSymbols.js'

function snapshotOf(board, turn, castling, enPassant, capturedByWhite = [], capturedByBlack = []) {
  return {
    board: { ...board },
    turn,
    castling,
    enPassant,
    capturedByWhite: [...capturedByWhite],
    capturedByBlack: [...capturedByBlack],
  }
}

function App() {
  const starting = useMemo(() => createStartingBoard(), [])
  const [board, setBoard] = useState(starting.board)
  const [turn, setTurn] = useState(starting.turn)
  const [castling, setCastling] = useState(starting.castling)
  const [enPassant, setEnPassant] = useState(starting.enPassant)
  const [selectedPiece, setSelectedPiece] = useState({ color: 'w', type: 'q' })
  const [selectedSquare, setSelectedSquare] = useState(null)
  const [movingFrom, setMovingFrom] = useState(null)
  const [lastModifiedSquare, setLastModifiedSquare] = useState(null)
  const [history, setHistory] = useState([])
  const [future, setFuture] = useState([])
  const [fenInput, setFenInput] = useState('')
  const [fenMessage, setFenMessage] = useState('')
  const [moveError, setMoveError] = useState('')
  const [legalSquares, setLegalSquares] = useState([])
  const [editorMode, setEditorMode] = useState('move')
  const [placementArmed, setPlacementArmed] = useState(false)
  const [engineStatus, setEngineStatus] = useState('loading')
  const [engineDepth, setEngineDepth] = useState(0)
  const [analysisStrength, setAnalysisStrength] = useState('standard')
  const stockfish = useRef(null)
  const engineRef = useRef(null)

  const [attackAnalysis, setAttackAnalysis] = useState(null)
  const [defenceAnalysis, setDefenceAnalysis] = useState(null)
  const [attackSquares, setAttackSquares] = useState([])
  const [defenceSquares, setDefenceSquares] = useState([])

  const [recommendedMove, setRecommendedMove] = useState(null)

  const fen = boardToFen(board, turn, castling, enPassant)
  const position = validatePosition(fen)
  const checkedKing = position.check
    ? getKingSquare(board, turn)
    : null

  const [capturedByWhite, setCapturedByWhite] = useState([])
  const [capturedByBlack, setCapturedByBlack] = useState([])

  useEffect(() => {
    engineRef.current = new StockfishService({
      onStatus: setEngineStatus,
      onResult: (result) => {
        if (result.fen !== fenRef.current) return
        setEngineDepth(result.depth)
        if (result.kind === 'defence') {
          setDefenceAnalysis(result)
          setDefenceSquares(pvSquares(result.fen, result.pv))
        } else {
          setAttackAnalysis(result)
          setAttackSquares(pvSquares(result.fen, result.pv))
          if (result.bestMove && result.bestMove !== '(none)') {
            setRecommendedMove({ from: result.bestMove.slice(0, 2), to: result.bestMove.slice(2, 4) })
          }
        }
      },
      onError: (message) => {
        setMoveError(typeof message === 'string' ? message : 'The chess engine could not continue.')
        setEngineStatus('error')
      },
    })
    engineRef.current.start()
    return () => engineRef.current?.stop()
  }, [])

  const fenRef = useRef(fen)
  fenRef.current = fen

  useEffect(() => {
    if (!position.valid) {
      engineRef.current?.cancel()
      setAttackAnalysis(null)
      setDefenceAnalysis(null)
      setEngineDepth(0)
      setRecommendedMove(null)
      return
    }

    const strengthDepth = analysisStrength === 'quick' ? 8 : analysisStrength === 'deep' ? 18 : 12
    setAttackAnalysis(null)
    setDefenceAnalysis(null)
    setAttackSquares([])
    setDefenceSquares([])
    setRecommendedMove(null)
    const timer = window.setTimeout(() => {
      engineRef.current?.analyze(fen, strengthDepth, 'attack')
      const oppositeTurn = turn === 'w' ? 'b' : 'w'
      const fields = fen.split(' ')
      fields[1] = oppositeTurn
      const threatFen = fields.join(' ')
      window.setTimeout(() => engineRef.current?.analyze(threatFen, strengthDepth, 'defence'), 700)
    }, 450)

    return () => {
      window.clearTimeout(timer)
      engineRef.current?.cancel()
    }
  }, [fen, position.valid, turn, analysisStrength])

  function commit(nextBoard, nextTurn = turn, nextCastling = castling, nextEnPassant = enPassant) {
    setHistory((items) => [...items, snapshotOf(board, turn, castling, enPassant, capturedByWhite, capturedByBlack)].slice(-100))
    setFuture([])
    setBoard(nextBoard)
    setTurn(nextTurn)
    setCastling(nextCastling)
    setEnPassant(nextEnPassant)
  }

  function handleSquareClick(square) {
    setSelectedSquare(square)
    setMoveError('')

    if (editorMode === 'erase') {
      if (board[square]) {
        commit({ ...board, [square]: null })
        setLastModifiedSquare(square)
      }
      return
    }

    if (editorMode === 'place') {
      if (!selectedPiece || !placementArmed) {
        setMoveError('Select a piece from a palette first.')
        return
      }
      commit({ ...board, [square]: { ...selectedPiece } })
      setLastModifiedSquare(square)
      return
    }

    if (movingFrom) {
      if (movingFrom === square) {
        setMovingFrom(null)
        setLegalSquares([])
        setLastModifiedSquare(null)
        return
      }

      const clickedPiece = board[square]
      if (clickedPiece?.color === turn) {
        try {
          const chess = new Chess(fen)
          const destinations = chess.moves({ square, verbose: true }).map((move) => move.to)
          setMovingFrom(square)
          setLegalSquares(destinations)
          setLastModifiedSquare(square)
        } catch {
          setMoveError('This position is invalid for legal-move analysis.')
        }
        return
      }

      try {
        const chess = new Chess(fen)
        const customTargets = getCustomCastlingMoves(chess, board, movingFrom, castling)
        if (customTargets.includes(square)) {
          const king = board[movingFrom]
          const rank = king.color === 'w' ? '1' : '8'
          const queenside = square === `b${rank}`
          const rookFrom = queenside ? `a${rank}` : `h${rank}`
          const rookTo = queenside ? `c${rank}` : `f${rank}`
          const nextBoard = {
            ...board,
            [movingFrom]: null,
            [square]: king,
            [rookFrom]: null,
            [rookTo]: { color: king.color, type: 'r' },
          }
          const nextCastling = king.color === 'w'
            ? castling.replace(/K|Q/g, '')
            : castling.replace(/k|q/g, '')
          commit(nextBoard, king.color === 'w' ? 'b' : 'w', nextCastling || '-', enPassant)
          setMovingFrom(null)
          setLegalSquares([])
          setLastModifiedSquare(square)
          return
        }

        const move = chess.move({ from: movingFrom, to: square, promotion: 'q' })
        if (!move) {
          setMoveError(`${movingFrom} cannot move to ${square}.`)
          setMovingFrom(null)
          setLegalSquares([])
          return
        }
        const nextState = {
          board: boardFromMove(chess),
          turn: chess.turn(),
          castling: chess.fen().split(' ')[2],
          enPassant: chess.fen().split(' ')[3],
        }
        commit(nextState.board, nextState.turn, nextState.castling, nextState.enPassant)
        setLastModifiedSquare(square)
        if (move.captured) {
          const capturedPiece = { color: move.color === 'w' ? 'b' : 'w', type: move.captured }
          if (move.color === 'w') setCapturedByWhite((items) => [...items, capturedPiece])
          else setCapturedByBlack((items) => [...items, capturedPiece])
        }
      } catch {
        setMoveError('This move is not legal in the current position.')
      }
      setMovingFrom(null)
      setLegalSquares([])
      return
    }

    if (board[square]) {
      const chess = new Chess(fen)
      const piece = board[square]
      if (piece.color !== chess.turn()) {
        setMoveError(`It is ${chess.turn() === 'w' ? 'White' : 'Black'}'s turn to move.`)
        return
      }
      const destinations = getMoveDestinations(chess, board, square)
      setMovingFrom(square)
      setLegalSquares(destinations)
      setLastModifiedSquare(square)
      return
    }

    setMoveError('Select a piece first.')
  }

  function boardFromMove(chess) {
    const nextBoard = { ...board }
    Object.keys(nextBoard).forEach((square) => {
      if (!chess.get(square)) nextBoard[square] = null
    })
    chess.board().forEach((row, rowIndex) => {
      const rank = 8 - rowIndex
      row.forEach((piece, columnIndex) => {
        if (piece) nextBoard[`${String.fromCharCode(97 + columnIndex)}${rank}`] = piece
      })
    })
    return nextBoard
  }

  function undo() {
    if (!history.length) return
    const previous = history[history.length - 1]
    setFuture((items) => [snapshotOf(board, turn, castling, enPassant, capturedByWhite, capturedByBlack), ...items])
    setHistory((items) => items.slice(0, -1))
    setBoard(previous.board)
    setTurn(previous.turn)
    setCastling(previous.castling)
    setEnPassant(previous.enPassant)
    setMovingFrom(null)
    setLegalSquares([])
    setPlacementArmed(false)
    setMoveError('')
    setCapturedByWhite(previous.capturedByWhite || [])
    setCapturedByBlack(previous.capturedByBlack || [])
  }

  function redo() {
    if (!future.length) return
    const next = future[0]
    setHistory((items) => [...items, snapshotOf(board, turn, castling, enPassant, capturedByWhite, capturedByBlack)])
    setFuture((items) => items.slice(1))
    setBoard(next.board)
    setTurn(next.turn)
    setCastling(next.castling)
    setEnPassant(next.enPassant)
    setMovingFrom(null)
    setLegalSquares([])
    setPlacementArmed(false)
    setMoveError('')
    setCapturedByWhite(next.capturedByWhite || [])
    setCapturedByBlack(next.capturedByBlack || [])
  }

  function reset() {
    const next = createStartingBoard()
    commit(next.board, next.turn, next.castling, next.enPassant)
    setSelectedSquare(null)
    setMovingFrom(null)
    setLegalSquares([])
    setPlacementArmed(false)
    setCapturedByWhite([])
    setCapturedByBlack([])
    setMoveError('')
  }

  function clear() {
    commit({}, 'w', '-', '-')
    setSelectedSquare(null)
    setMovingFrom(null)
    setLegalSquares([])
    setPlacementArmed(false)
    setCapturedByWhite([])
    setCapturedByBlack([])
    setMoveError('')
  }

  function loadFen() {
    try {
      const next = fenToEditorState(fenInput)
      commit(next.board, next.turn, next.castling, next.enPassant)
      setFenMessage('Position loaded.')
      setMovingFrom(null)
      setLegalSquares([])
      setPlacementArmed(false)
      setMoveError('')
      setAttackAnalysis(null)
      setDefenceAnalysis(null)
      setAttackSquares([])
      setDefenceSquares([])
      setRecommendedMove(null)
    } catch (error) {
      setFenMessage(error.message)
    }
  }

  async function copyFen() {
    try {
      await navigator.clipboard.writeText(fen)
      setFenMessage('FEN copied to clipboard.')
    } catch {
      setFenMessage('Clipboard access was unavailable.')
    }
  }

  function selectPalettePiece(piece) {
    setSelectedPiece(piece)
    setEditorMode('place')
    setPlacementArmed(true)
    setMovingFrom(null)
    setLegalSquares([])
    setMoveError('')
  }

  function selectEraseMode() {
    setSelectedPiece(null)
    setEditorMode('erase')
    setPlacementArmed(false)
    setMovingFrom(null)
    setLegalSquares([])
    setMoveError('')
  }

  function getMoveDestinations(chess, board, square) {
    try {
      const moves = chess.moves({ square, verbose: true })
      if (moves.length) return moves.map((move) => move.to)
    } catch {
      // Fall through to editor geometry validation below.
    }

    const piece = board[square]
    if (!piece) return []

    const file = square.charCodeAt(0) - 97
    const rank = Number(square[1])
    const directions = {
      n: [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]],
      k: [[1, 1], [1, 0], [1, -1], [0, 1], [0, -1], [-1, 1], [-1, 0], [-1, -1]],
    }
    const destinations = [...new Set([
        ...getMoveDestinations(chess, board, square),
        ...getCustomCastlingMoves(chess, board, square, castling),
      ])]

    function addSliding(dx, dy, repeat) {
      let x = file
      let y = rank
      for (let step = 0; step < repeat; step += 1) {
        x += dx
        y += dy
        if (x < 0 || x > 7 || y < 1 || y > 8) break
        const target = `${String.fromCharCode(97 + x)}${y}`
        const occupant = board[target]
        if (!occupant) destinations.push(target)
        else {
          if (occupant.color !== piece.color) destinations.push(target)
          break
        }
      }
    }

    if (piece.type === 'n') {
      directions.n.forEach(([dx, dy]) => {
        const x = file + dx
        const y = rank + dy
        if (x >= 0 && x <= 7 && y >= 1 && y <= 8) {
          const target = `${String.fromCharCode(97 + x)}${y}`
          if (board[target]?.color !== piece.color) destinations.push(target)
        }
      })
    } else if (piece.type === 'k') {
      directions.k.forEach(([dx, dy]) => {
        const x = file + dx
        const y = rank + dy
        if (x >= 0 && x <= 7 && y >= 1 && y <= 8) {
          const target = `${String.fromCharCode(97 + x)}${y}`
          if (board[target]?.color !== piece.color) destinations.push(target)
        }
      })
    } else if (piece.type === 'b' || piece.type === 'r' || piece.type === 'q') {
      const dirs = []
      if (piece.type !== 'b') dirs.push([1, 0], [-1, 0], [0, 1], [0, -1])
      if (piece.type !== 'r') dirs.push([1, 1], [1, -1], [-1, 1], [-1, -1])
      dirs.forEach(([dx, dy]) => addSliding(dx, dy, 7))
    } else if (piece.type === 'p') {
      const step = piece.color === 'w' ? 1 : -1
      const start = piece.color === 'w' ? 2 : 7
      const forward = `${String.fromCharCode(97 + file)}${rank + step}`
      if (rank + step >= 1 && rank + step <= 8 && !board[forward]) {
        destinations.push(forward)
        const double = `${String.fromCharCode(97 + file)}${rank + 2 * step}`
        if (rank === start && !board[double]) destinations.push(double)
      }
      ;[-1, 1].forEach((dx) => {
        const x = file + dx
        const y = rank + step
        if (x >= 0 && x <= 7 && y >= 1 && y <= 8) {
          const target = `${String.fromCharCode(97 + x)}${y}`
          if (board[target]?.color && board[target].color !== piece.color) destinations.push(target)
        }
      })
    }

    return [...new Set(destinations)]
  }

  function formatPv(fen, pv) {
    if (!pv?.length) return ''
    try {
      const chess = new Chess(fen)
      const moves = pv.slice(0, 12).map((uciMove) => {
        const from = uciMove.slice(0, 2)
        const to = uciMove.slice(2, 4)
        const promotion = uciMove[4]
        const move = chess.move({ from, to, promotion })
        return move ? move.san : uciMove
      })
      return moves.join(' · ')
    } catch {
      return pv.join(' ')
    }
  }

  function formatEvaluation(analysis) {
    if (!analysis) return '—'
    if (analysis.mate !== null && Number.isFinite(analysis.mate)) {
      return analysis.mate > 0 ? `M${analysis.mate}` : `-M${Math.abs(analysis.mate)}`
    }
    if (typeof analysis.evaluation === 'number' && Number.isFinite(analysis.evaluation)) {
      return `${analysis.evaluation >= 0 ? '+' : ''}${analysis.evaluation.toFixed(2)}`
    }
    return '—'
  }

  function getMateLabel(analysis) {
    if (!analysis || analysis.mate === null || !Number.isFinite(analysis.mate)) return 'Not found'
    if (analysis.mate > 0) return `Mate in ${analysis.mate}`
    return `Opponent mates in ${Math.abs(analysis.mate)}`
  }

  function pvSquares(fen, pv) {
    if (!pv?.length) return []
    try {
      const chess = new Chess(fen)
      const squares = []
      for (const uciMove of pv.slice(0, 8)) {
        const from = uciMove.slice(0, 2)
        const to = uciMove.slice(2, 4)
        squares.push(from, to)
        const move = chess.move({ from, to, promotion: uciMove[4] })
        if (!move) break
      }
      return [...new Set(squares)]
    } catch {
      return []
    }
  }

  function friendlyMove(fen, uciMove) {
    if (!uciMove) return 'Calculating'
    try {
      const chess = new Chess(fen)
      const from = uciMove.slice(0, 2)
      const to = uciMove.slice(2, 4)
      const piece = chess.get(from)
      const move = chess.move({ from, to, promotion: uciMove[4] })
      if (!move) return uciMove
      const names = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' }
      const name = piece ? names[piece.type] : 'Piece'
      return `${name} moves to ${to}${move.san.includes('#') ? ' — checkmate' : move.san.includes('+') ? ' — check' : ''}`
    } catch {
      return uciMove
    }
  }

  const [endgamePopup, setEndgamePopup] = useState(null)

  useEffect(() => {
    if (!position.valid) {
      setEndgamePopup(null)
      return
    }
    if (position.checkmate) {
      const loser = turn === 'w' ? 'White' : 'Black'
      const winner = turn === 'w' ? 'Black' : 'White'
      setEndgamePopup({ type: 'checkmate', title: 'Checkmate', message: `${winner} wins — ${loser} is checkmated.` })
    } else if (position.stalemate) {
      setEndgamePopup({ type: 'stalemate', title: 'Stalemate', message: 'The match is drawn — the player to move has no legal move and is not in check.' })
    } else if (position.draw) {
      setEndgamePopup({ type: 'draw', title: 'Draw', message: 'The position is drawn by chess draw rules.' })
    } else {
      setEndgamePopup(null)
    }
  }, [fen, position.valid, position.checkmate, position.stalemate, position.draw, turn])

  const [boardOrientation, setBoardOrientation] = useState('w')

  return (
    <div className="app">
      <div className="editor">
        <div className="board">
          <ChessBoard
            board={board}
            onSquareClick={handleSquareClick}
            selectedSquare={selectedSquare}
            legalSquares={legalSquares}
            movingFrom={movingFrom}
            checkedKing={checkedKing}
            attackSquares={attackSquares}
            defenceSquares={defenceSquares}
            recommendedMove={recommendedMove}
            orientation={boardOrientation}
          />
        </div>
        <div className="controls">
          <div className="row position-controls">
            <button
              type="button"
              className="side-toggle"
              onClick={() => {
                commit(board, turn === 'w' ? 'b' : 'w', castling, enPassant)
                setMovingFrom(null)
                setLegalSquares([])
                setMoveError('')
              }}
            >
              <span className={turn === 'w' ? 'turn-dot white' : 'turn-dot'} />
              {turn === 'w' ? 'White to move' : 'Black to move'}
            </button>
            <div className="editor-mode-controls">
              <button type="button" className={editorMode === 'place' ? 'active' : ''} onClick={() => { setEditorMode('place'); setPlacementArmed(Boolean(selectedPiece)); setMovingFrom(null); setLegalSquares([]) }}>Place</button>
              <button type="button" className={editorMode === 'move' ? 'active' : ''} onClick={() => { setEditorMode('move'); setPlacementArmed(false); setMovingFrom(null); setLegalSquares([]) }}>Move</button>
              <button type="button" className={editorMode === 'erase' ? 'active' : ''} onClick={selectEraseMode}>Erase</button>
            </div>
          </div>
          <div className="row">
            <button onClick={undo} disabled={!history.length}>Undo</button>
            <button onClick={redo} disabled={!future.length}>Redo</button>
            <button onClick={reset}>Reset</button>
            <button onClick={clear}>Clear</button>
          </div>
          <div className="row">
            <select
              value={analysisStrength}
              onChange={(e) => setAnalysisStrength(e.target.value)}
              disabled={engineStatus !== 'ready'}
            >
              <option value="quick">Quick (8-ply)</option>
              <option value="standard">Standard (12-ply)</option>
              <option value="deep">Deep (18-ply)</option>
            </select>
          </div>
          <div className="row fen-controls">
            <input
              type="text"
              value={fenInput}
              onChange={(event) => setFenInput(event.target.value)}
              placeholder="Paste FEN"
              aria-label="FEN input"
            />
            <button onClick={loadFen}>Load FEN</button>
            <button onClick={copyFen}>Copy FEN</button>
          </div>
          <div className="row">
            <div><span>Engine</span><strong>{engineStatus === 'ready' ? 'Ready' : engineStatus === 'analyzing' ? 'Analyzing' : engineStatus === 'loading' ? 'Loading' : 'Error'}</strong></div>
            <div><span>Depth</span><strong>{engineDepth || '—'}</strong></div>
          </div>
          {moveError && <div className="error">{moveError}</div>}
          {fenMessage && <div className="message">{fenMessage}</div>}
        </div>
      </div>
      {editorMode === 'place' && (
        <div className="palette">
          <PiecePalette color="w" selectedPiece={selectedPiece} onSelect={selectPalettePiece} onRemove={selectEraseMode} />
          <PiecePalette color="b" selectedPiece={selectedPiece} onSelect={selectPalettePiece} onRemove={selectEraseMode} />
        </div>
      )}
      <section className="analysis-panel attack-panel">
        <div className="panel-heading"><span>Attack</span><span className="panel-badge">{attackAnalysis?.status === 'complete' ? 'Complete' : engineStatus === 'analyzing' ? 'Analyzing' : 'Waiting'}</span></div>
        {attackAnalysis ? (
          <div className="live-result">
            <div className="best-move-card">
              <span className="result-label">BEST MOVE</span>
              <strong>{attackAnalysis.bestMove ? friendlyMove(fen, attackAnalysis.bestMove) : 'Calculating'}</strong>
              <p>Recommended move: {formatPv(fen, [attackAnalysis.bestMove])}</p>
              <p>Recommended attacking continuation</p>
            </div>
            <div className="analysis-metrics">
              <div><span>Evaluation</span><strong>{formatEvaluation(attackAnalysis)}</strong></div>
              <div><span>Search depth</span><strong>{attackAnalysis.depth}</strong></div>
              <div><span>Forced mate</span><strong>{getMateLabel(attackAnalysis)}</strong></div>
            </div>
            <div className="pv-card"><span>PRINCIPAL VARIATION</span><p>{formatPv(fen, attackAnalysis.pv)}</p></div>
            {attackAnalysis.mate !== null && attackAnalysis.mate > 0 && (
              <div className="mate-callout">
                <span>FORCED CHECKMATE</span>
                <strong>You can checkmate the opponent king in {attackAnalysis.mate} {attackAnalysis.mate === 1 ? 'move' : 'moves'}.</strong>
              </div>
            )}
          </div>
        ) : (
          <div className="empty-result"><div className="empty-icon">{position.checkmate ? '♛' : '='}</div><h3>{position.checkmate ? 'Match finished' : position.stalemate ? 'Stalemate' : position.draw ? 'Draw' : 'Offensive analysis'}</h3><p>{position.checkmate ? 'The position is checkmate.' : position.stalemate ? 'No legal moves and no check.' : position.draw ? 'The position is drawn.' : position.valid ? 'Waiting for Stockfish...' : 'Load a valid position first.'}</p></div>
        )}
      </section>
      <section className="analysis-panel defence-panel">
        <div className="panel-heading"><span>Defence</span><span className="panel-badge">{position.check ? 'Danger' : 'Monitoring'}</span></div>
        <div className="defence-live">
          <div className={`defence-status ${position.check ? 'king-in-check' : ''}`}>
            <span className="result-label">KING SAFETY</span>
            <strong>{position.check ? `${position.inCheckBy} king is in check` : defenceAnalysis?.mate > 0 ? 'Opponent has a mating threat' : 'No immediate threat detected'}</strong>
          </div>
          <p>{position.checkmate ? 'The position is checkmate.' : defenceAnalysis?.mate > 0 ? `${getMateLabel(defenceAnalysis)} is predicted for the opponent.` : 'No forced mate against this king was found within the configured search.'}</p>
          {defenceAnalysis?.pv?.length > 0 && <div className="pv-card"><span>THREAT CONTINUATION</span><p>{formatPv(defenceAnalysis.fen, defenceAnalysis.pv)}</p></div>}
          {position.valid && <div className="defending-side">Side defending: <strong>{turn === 'w' ? 'White' : 'Black'}</strong></div>}
        </div>
      </section>
      {endgamePopup && (
        <div className="endgame-overlay" role="dialog" aria-modal="true" aria-label="Match result">
          <div className={`endgame-modal ${endgamePopup.type}`}>
            <span className="endgame-icon">{endgamePopup.type === 'checkmate' ? '♛' : '＝'}</span>
            <span className="endgame-kicker">MATCH RESULT</span>
            <h2>{endgamePopup.title}</h2>
            <p>{endgamePopup.message}</p>
            <button type="button" onClick={() => setEndgamePopup(null)}>Continue</button>
          </div>
        </div>
      )}
      <div className="captured-panel">
        <div>
          <span>Captured by White</span>
          <strong>{capturedByWhite.length ? capturedByWhite.map((piece) => pieceSymbol(piece)).join(' ') : 'None'}</strong>
        </div>
        <div>
          <span>Captured by Black</span>
          <strong>{capturedByBlack.length ? capturedByBlack.map((piece) => pieceSymbol(piece)).join(' ') : 'None'}</strong>
        </div>
      </div>
      <div className="bottom-side-switch">
        <span>Pieces at bottom</span>
        <div className="bottom-side-options">
          <button
            type="button"
            className={boardOrientation === 'w' ? 'active' : ''}
            onClick={() => setBoardOrientation('w')}
          ><span className="turn-dot white" />White</button>
          <button
            type="button"
            className={boardOrientation === 'b' ? 'active' : ''}
            onClick={() => setBoardOrientation('b')}
          ><span className="turn-dot" />Black</button>
        </div>
      </div>
    </div>
  )
}

export default App

function getCustomCastlingMoves(chess, board, square, castlingRights) {
    const king = board[square]
    if (!king || king.type !== 'k') return []

    const rank = king.color === 'w' ? '1' : '8'
    if (square !== `d${rank}`) return []

    const enemy = king.color === 'w' ? 'b' : 'w'
    const targets = []

    const queensideRight = king.color === 'w' ? castlingRights.includes('Q') : castlingRights.includes('q')
    if (queensideRight) {
      const rook = board[`a${rank}`]
      if (rook?.type === 'r' && rook.color === king.color && !board[`b${rank}`] && !board[`c${rank}`]) {
        if ([`d${rank}`, `c${rank}`, `b${rank}`].every((s) => !chess.isAttacked(s, enemy))) targets.push(`b${rank}`)
      }
    }

    const kingsideRight = king.color === 'w' ? castlingRights.includes('K') : castlingRights.includes('k')
    if (kingsideRight) {
      const rook = board[`h${rank}`]
      if (rook?.type === 'r' && rook.color === king.color && !board[`e${rank}`] && !board[`f${rank}`] && !board[`g${rank}`]) {
        if ([`d${rank}`, `e${rank}`, `f${rank}`, `g${rank}`].every((s) => !chess.isAttacked(s, enemy))) targets.push(`g${rank}`)
      }
    }

    return targets
  }
