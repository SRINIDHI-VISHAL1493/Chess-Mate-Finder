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

export function getKingSquare(board, color) {
  return Object.keys(board).find((square) => board[square]?.type === 'k' && board[square]?.color === color) || null
}
