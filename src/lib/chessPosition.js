import { Chess, validateFen } from 'chess.js'

export const START_FEN = 'rnbkqbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBKQBNR w - - 0 1'
export const EMPTY_BOARD = Object.fromEntries(
  ['8', '7', '6', '5', '4', '3', '2', '1'].flatMap((rank) =>
    ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((file) => [`${file}${rank}`, null]),
  ),
)

export function createStartingBoard() {
  const chess = new Chess(START_FEN)
  return { board: boardFromChess(chess), turn: 'w', castling: 'KQkq', enPassant: '-' }
}

export function boardFromChess(chess) {
  const board = { ...EMPTY_BOARD }
  chess.board().forEach((row, rowIndex) => {
    const rank = 8 - rowIndex
    row.forEach((piece, columnIndex) => {
      if (piece) board[`${String.fromCharCode(97 + columnIndex)}${rank}`] = piece
    })
  })
  return board
}

export function boardToFen(board, turn = 'w', castling = '-', enPassant = '-') {
  const ranks = []
  for (let rank = 8; rank >= 1; rank -= 1) {
    let rankText = ''
    let empty = 0
    for (let file = 0; file < 8; file += 1) {
      const piece = board[`${String.fromCharCode(97 + file)}${rank}`]
      if (piece) {
        if (empty) {
          rankText += empty
          empty = 0
        }
        rankText += piece.color === 'w' ? piece.type.toUpperCase() : piece.type
      } else {
        empty += 1
      }
    }
    if (empty) rankText += empty
    ranks.push(rankText)
  }
  return `${ranks.join('/')} ${turn} ${castling || '-'} ${enPassant || '-'} 0 1`
}

export function validatePosition(fen) {
  const fenResult = validateFen(fen)
  if (!fenResult.ok) return { valid: false, errors: [fenResult.error], chess: null }

  try {
    const chess = new Chess(fen)
    const errors = []
    const pieces = chess.board().flat().filter(Boolean)
    const whiteKings = pieces.filter((piece) => piece.type === 'k' && piece.color === 'w').length
    const blackKings = pieces.filter((piece) => piece.type === 'k' && piece.color === 'b').length
    if (whiteKings !== 1) errors.push('Exactly one White king is required.')
    if (blackKings !== 1) errors.push('Exactly one Black king is required.')

    return {
      valid: errors.length === 0,
      errors,
      chess,
      check: chess.inCheck(),
      checkmate: chess.isCheckmate(),
      stalemate: chess.isStalemate(),
      draw: chess.isDraw(),
      insufficientMaterial: chess.isInsufficientMaterial(),
      inCheckBy: chess.turn() === 'w' ? 'White' : 'Black',
    }
  } catch (error) {
    return { valid: false, errors: [error.message], chess: null }
  }
}

export function fenToEditorState(fen) {
  const result = validateFen(fen)
  if (!result.ok) throw new Error(result.error)

  const chess = new Chess(fen)
  const fields = fen.trim().split(/\s+/)
  return {
    board: boardFromChess(chess),
    turn: fields[1] === 'b' ? 'b' : 'w',
    castling: fields[2] || '-',
    enPassant: fields[3] || '-',
  }
}

export function findForcedMate(fen, attackingColor, maxPlies = 7) {
  const root = new Chess(fen)

  function search(chess, pliesLeft, pv) {
    if (chess.isCheckmate()) return chess.turn() !== attackingColor ? { forced: true, pv } : { forced: false, pv }
    if (pliesLeft <= 0 || chess.isDraw()) return { forced: false, pv }

    const moves = chess.moves({ verbose: true })
    if (!moves.length) return { forced: false, pv }

    if (chess.turn() === attackingColor) {
      for (const move of moves) {
        const next = new Chess(chess.fen())
        next.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' })
        const result = search(next, pliesLeft - 1, [...pv, move.san])
        if (result.forced) return { forced: true, pv: result.pv }
      }
      return { forced: false, pv }
    }

    for (const move of moves) {
      const next = new Chess(chess.fen())
      next.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' })
      const result = search(next, pliesLeft - 1, [...pv, move.san])
      if (!result.forced) return { forced: false, pv: [...pv, move.san] }
    }
    return { forced: true, pv }
  }

  const result = search(root, maxPlies, [])
  if (!result.forced) return null
  return { mateIn: Math.ceil(result.pv.length / 2), pv: result.pv }
}

export function findConditionalMate(fen, attackingColor, maxPlies = 5) {
  const root = new Chess(fen)
  const results = []

  for (const move of root.moves({ verbose: true }).slice(0, 12)) {
    const afterAttack = new Chess(fen)
    const played = afterAttack.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' })
    if (!played) continue

    const replies = afterAttack.moves({ verbose: true }).slice(0, 8)
    let mateIn = null
    let avoids = false

    for (const reply of replies) {
      const afterReply = new Chess(afterAttack.fen())
      afterReply.move({ from: reply.from, to: reply.to, promotion: reply.promotion || 'q' })
      const proof = findForcedMate(afterReply.fen(), attackingColor, maxPlies)
      if (!proof) avoids = true
      else mateIn = proof.mateIn
    }

    if (mateIn && avoids) results.push({ firstMove: played.san, opponentResponse: replies.map((reply) => reply.san), mateIn, avoids })
  }

  return results.slice(0, 3)
}

export function getKingSquare(board, color) {
  return Object.keys(board).find((square) => board[square]?.type === 'k' && board[square]?.color === color) || null
}
