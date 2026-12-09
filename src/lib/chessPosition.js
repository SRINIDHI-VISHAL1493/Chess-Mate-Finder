import { Chess, validateFen } from 'chess.js'

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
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
    const whiteKings = pieces.filter((p) => p.type === 'k' && p.color === 'w').length
    const blackKings = pieces.filter((p) => p.type === 'k' && p.color === 'b').length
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
  // Auto-complete FENs that are missing the halfmove/fullmove count fields.
  // Many FEN sources omit them. We append defaults so chess.js can parse it.
  const trimmed = fen.trim()
  const parts = trimmed.split(/\s+/)
  let normalised = trimmed
  if (parts.length === 4) normalised = `${trimmed} 0 1`
  else if (parts.length === 5) normalised = `${trimmed} 1`
  else if (parts.length < 4) {
    // Only piece placement given — add all missing fields
    if (parts.length === 1) normalised = `${trimmed} w - - 0 1`
    else if (parts.length === 2) normalised = `${trimmed} - - 0 1`
    else if (parts.length === 3) normalised = `${trimmed} - 0 1`
  }

  const result = validateFen(normalised)
  if (!result.ok) throw new Error(result.error)

  const chess = new Chess(normalised)
  const fields = normalised.split(/\s+/)
  return {
    board: boardFromChess(chess),
    turn: fields[1] === 'b' ? 'b' : 'w',
    castling: fields[2] || '-',
    enPassant: fields[3] || '-',
  }
}

/**
 * Exhaustive forced-mate search (minimax without pruning up to maxPlies).
 * Returns { mateIn, pv } when the attacking side can force checkmate regardless
 * of the defender's replies, or null when no forced mate exists within maxPlies.
 *
 * attackingColor: 'w' | 'b' — the side trying to deliver checkmate.
 * maxPlies: search depth (7 = ~mate-in-4 for attacker).
 */
export function findForcedMate(fen, attackingColor, maxPlies = 7) {
  // Validate the position first; return null for illegal FENs.
  try { new Chess(fen) } catch { return null }

  /**
   * Returns { forced: boolean, pv: string[] }
   * forced = true  → the attacking side can guarantee checkmate from this node.
   * forced = false → the defending side can survive or we ran out of depth.
   */
  function search(chess, pliesLeft, pv) {
    // Terminal: checkmate means the side that just moved won.
    if (chess.isCheckmate()) {
      // chess.turn() is the side that cannot move, i.e. the loser.
      // If the loser is the defender (not the attacker), attacker won → forced = true.
      return { forced: chess.turn() !== attackingColor, pv }
    }
    // Stalemate or other draw: attacker failed.
    if (chess.isDraw() || chess.isStalemate()) return { forced: false, pv }
    if (pliesLeft <= 0) return { forced: false, pv }

    const moves = chess.moves({ verbose: true })
    if (!moves.length) return { forced: false, pv }

    if (chess.turn() === attackingColor) {
      // Attacker's turn: needs at least ONE move that forces mate.
      for (const move of moves) {
        const next = new Chess(chess.fen())
        const played = next.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' })
        if (!played) continue
        const result = search(next, pliesLeft - 1, [...pv, played.san])
        if (result.forced) return { forced: true, pv: result.pv }
      }
      return { forced: false, pv }
    } else {
      // Defender's turn: ALL replies must still lead to mate for it to be "forced".
      let forcedPv = pv
      for (const move of moves) {
        const next = new Chess(chess.fen())
        const played = next.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' })
        if (!played) continue
        const result = search(next, pliesLeft - 1, [...pv, played.san])
        if (!result.forced) return { forced: false, pv: [...pv, played.san] }
        forcedPv = result.pv // keep any forced line for the PV display
      }
      return { forced: true, pv: forcedPv }
    }
  }

  const root = new Chess(fen)
  const result = search(root, maxPlies, [])
  if (!result.forced) return null

  // mateIn = number of attacker moves, i.e. ceil(pvLength / 2) when attacker moves first.
  const attackerFirst = root.turn() === attackingColor
  const mateIn = attackerFirst
    ? Math.ceil(result.pv.length / 2)
    : Math.floor(result.pv.length / 2)

  return { mateIn: mateIn || 1, pv: result.pv }
}

/**
 * Finds conditional mating opportunities: lines where the attacker can deliver
 * checkmate after certain opponent replies, but NOT all replies.
 *
 * Each result: {
 *   firstMove        — the attacker's first move (SAN)
 *   exampleReply     — the opponent reply that loses (SAN)
 *   matePv           — the proven mating PV after that reply (SAN array)
 *   mateIn           — total moves to mate including firstMove
 *   opponentRepliesThatLose   — all losing replies found (SAN[])
 *   opponentRepliesThatAvoid  — replies that escape (SAN[])
 * }
 */
export function findConditionalMate(fen, attackingColor, maxPlies = 5) {
  let root
  try { root = new Chess(fen) } catch { return [] }

  const results = []

  for (const move of root.moves({ verbose: true }).slice(0, 12)) {
    const afterAttack = new Chess(fen)
    const played = afterAttack.move({ from: move.from, to: move.to, promotion: move.promotion || 'q' })
    if (!played) continue

    const replies = afterAttack.moves({ verbose: true }).slice(0, 6)
    let bestMateIn = null
    let avoids = false
    const mateMoves = []
    const avoidMoves = []
    let exampleReply = null
    let matePv = []

    for (const reply of replies) {
      const afterReply = new Chess(afterAttack.fen())
      const replyPlayed = afterReply.move({ from: reply.from, to: reply.to, promotion: reply.promotion || 'q' })
      if (!replyPlayed) continue
      const proof = findForcedMate(afterReply.fen(), attackingColor, maxPlies - 1)
      if (proof) {
        const total = proof.mateIn + 1 // include the first attacking move
        if (bestMateIn === null || total < bestMateIn) {
          bestMateIn = total
          exampleReply = replyPlayed.san
          matePv = proof.pv
        }
        mateMoves.push(replyPlayed.san)
      } else {
        avoids = true
        avoidMoves.push(replyPlayed.san)
      }
    }

    if (bestMateIn !== null && avoids) {
      results.push({
        firstMove: played.san,
        exampleReply,
        matePv,                                       // SAN moves after exampleReply
        mateIn: bestMateIn,
        opponentRepliesThatLose: mateMoves.slice(0, 4),
        opponentRepliesThatAvoid: avoidMoves.slice(0, 4),
      })
      if (results.length >= 3) break
    }
  }

  return results
}

/**
 * Identify simple tactical motifs from the analysis.
 * Returns a string label or null.
 * We only label tactics we can verify from the position directly.
 */
export function identifyTactic(fen, uciMove) {
  if (!uciMove || uciMove === '(none)') return null
  try {
    const before = new Chess(fen)
    const from = uciMove.slice(0, 2)
    const to = uciMove.slice(2, 4)
    const movingPiece = before.get(from)
    if (!movingPiece) return null

    const after = new Chess(fen)
    const played = after.move({ from, to, promotion: uciMove[4] || 'q' })
    if (!played) return null

    const opponentColor = movingPiece.color === 'w' ? 'b' : 'w'

    // ── Checkmate ─────────────────────────────────────────────────────────
    if (after.isCheckmate()) return 'Checkmate'

    // ── Double check: king is in check and has no legal capture/block escape
    // A double check forces the king to move. We approximate by checking if
    // the move gives check AND the previous position also had a piece
    // threatening the king from a different direction.
    if (after.inCheck()) {
      // Check if two pieces are now giving check simultaneously.
      // We detect this by: after the move, temporarily remove the moved piece
      // and see if the king is still in check from a different attacker.
      try {
        const testAfter = new Chess(after.fen())
        const movedPieceOnTo = testAfter.get(to)
        if (movedPieceOnTo) {
          // Temporarily remove the moved piece — if still in check, it's a double check
          const tempFen = after.fen().replace(/\S+/, () => {
            // We can't easily edit FEN this way; use board manipulation instead
            return after.fen().split(' ')[0]
          })
          // Simpler: count attacker pieces via move generation
          // If the king has ZERO legal moves and is in check → severe check
          const kingMoves = after.moves({ square: after.board().flat().find(p => p?.type === 'k' && p?.color === opponentColor)?.square || '', verbose: true })
          // Use the san — double check always has '+' and the king cannot capture both attackers
          if (played.san.includes('+')) {
            // Check discovered attack: was the original square on a line with the king?
            const kingSquares = after.board().flat().filter(Boolean)
            // Find opponent king square
            let kingFile = -1, kingRank = -1
            after.board().forEach((row, ri) => {
              row.forEach((p, fi) => {
                if (p?.type === 'k' && p?.color === opponentColor) {
                  kingFile = fi; kingRank = 8 - ri
                }
              })
            })
            if (kingFile >= 0) {
              const fromFile = from.charCodeAt(0) - 97
              const fromRank = Number(from[1])
              const toFile = to.charCodeAt(0) - 97
              const toRank = Number(to[1])
              // If the piece moved away from a line that reveals a check on the king
              const wasOnSameFile = fromFile === kingFile
              const wasOnSameRank = fromRank === kingRank
              const wasOnSameDiag = Math.abs(fromFile - kingFile) === Math.abs(fromRank - kingRank)
              const isOnSameFile = toFile === kingFile
              const isOnSameRank = toRank === kingRank
              const isOnSameDiag = Math.abs(toFile - kingFile) === Math.abs(toRank - kingRank)
              // Discovered check: moved OFF the line, revealing an attacker behind
              if ((wasOnSameFile && !isOnSameFile) || (wasOnSameRank && !isOnSameRank) || (wasOnSameDiag && !isOnSameDiag)) {
                // Also the moved piece itself gives check
                if (isOnSameFile || isOnSameRank || isOnSameDiag) return 'Double Check'
                return 'Discovered Check'
              }
            }
          }
        }
      } catch { /* fall through */ }
      return 'Check'
    }

    // ── Fork: moved piece attacks two or more valuable opponent pieces ────
    const afterMoves = after.moves({ verbose: true })
    const attackedByMoved = afterMoves.filter(m =>
      m.from === to && after.get(m.to)?.color === opponentColor
    )
    const valuableTargets = attackedByMoved.filter(m => {
      const target = after.get(m.to)
      return target && ['q', 'r', 'k'].includes(target.type)
    })
    if (valuableTargets.length >= 2) return 'Fork'

    // ── Back-rank weakness: rook or queen moves to the opponent's back rank ─
    // and the opponent's back rank pawns don't cover the king's escape
    if (['r', 'q'].includes(movingPiece.type)) {
      const backRank = opponentColor === 'w' ? 1 : 8
      if (Number(to[1]) === backRank) {
        // Check if opponent king is on back rank and has no escape
        let kingOnBackRank = false
        after.board().forEach((row, ri) => {
          const rank = 8 - ri
          if (rank === backRank) {
            row.forEach(p => {
              if (p?.type === 'k' && p?.color === opponentColor) kingOnBackRank = true
            })
          }
        })
        if (kingOnBackRank) {
          const kingMoves = after.moves({ verbose: true }).filter(m => {
            const p = after.get(m.from)
            return p?.type === 'k' && p?.color === opponentColor
          })
          if (kingMoves.length <= 1) return 'Back-rank threat'
        }
      }
    }

    // ── Skewer / Pin: slider on a line with enemy king, piece between them ─
    if (['b', 'r', 'q'].includes(movingPiece.type)) {
      const enemyColor = opponentColor
      let kingFile = -1, kingRank = -1
      after.board().forEach((row, ri) => {
        row.forEach((p, fi) => {
          if (p?.type === 'k' && p?.color === enemyColor) {
            kingFile = fi; kingRank = 8 - ri
          }
        })
      })
      if (kingFile >= 0) {
        const df = kingFile - (to.charCodeAt(0) - 97)
        const dr = kingRank - Number(to[1])
        const steps = Math.max(Math.abs(df), Math.abs(dr))
        if (steps > 1 && (df === 0 || dr === 0 || Math.abs(df) === Math.abs(dr))) {
          const stepF = df === 0 ? 0 : df / Math.abs(df)
          const stepR = dr === 0 ? 0 : dr / Math.abs(dr)
          const between = []
          for (let i = 1; i < steps; i++) {
            const sq = `${String.fromCharCode(to.charCodeAt(0) + i * stepF)}${Number(to[1]) + i * stepR}`
            const p = after.get(sq)
            if (p) between.push({ sq, piece: p })
          }
          if (between.length === 1 && between[0].piece.color === enemyColor) return 'Pin / Skewer'
        }
      }
    }

    return null
  } catch {
    return null
  }
}

export function getKingSquare(board, color) {
  return Object.keys(board).find((sq) => board[sq]?.type === 'k' && board[sq]?.color === color) || null
}

/**
 * Classify a PGN move annotation from stored engine results.
 *
 * beforeEval: evaluation (number) BEFORE the move was played (from the side to move's perspective)
 * afterEval:  evaluation (number) AFTER the move (negated — now from other side's perspective)
 * beforeMate: mate score before (positive = side to move can mate)
 * afterMate:  mate score after (from the other side's perspective — positive means they can mate now)
 *
 * Returns: { label, badge, color }
 */
export function classifyPgnMove(beforeEval, afterEval, beforeMate, afterMate) {
  // Missed forced mate: had a forced mate before, don't have one after
  if (beforeMate !== null && beforeMate > 0 && (afterMate === null || afterMate <= 0)) {
    return { label: 'Missed forced mate', badge: '⚡', color: '#f0b060' }
  }

  // Allowed opponent forced mate: opponent now has a forced mate they didn't before
  if (afterMate !== null && afterMate > 0 && (beforeMate === null || beforeMate <= 0)) {
    return { label: 'Allowed forced mate', badge: '💀', color: '#d95d64' }
  }

  // Both evals are numbers — compare the swing
  if (typeof beforeEval === 'number' && typeof afterEval === 'number') {
    // Both values are from the moving side's perspective.
    // A positive swing means the position got worse for the moving side.
    const swing = beforeEval - afterEval
    if (swing >= 3.0) return { label: 'Blunder', badge: '❌', color: '#d95d64' }
    if (swing >= 1.5) return { label: 'Mistake', badge: '?', color: '#e09c50' }
    if (swing >= 0.5) return { label: 'Inaccuracy', badge: '?!', color: '#f0d060' }
    if (swing <= -1.0) return { label: 'Good move', badge: '!', color: '#67d9a2' }
  }

  return null
}

/**
 * Generate an honest one-sentence description of a candidate move.
 * Only uses facts that can be derived directly from the position and chess rules.
 * Never fabricates intent or strategy.
 *
 * Returns a string, or null when nothing specific can be said.
 */
export function describeCandidate(fen, uciMove) {
  if (!uciMove || uciMove === '(none)') return null
  try {
    const before = new Chess(fen)
    const from = uciMove.slice(0, 2)
    const to = uciMove.slice(2, 4)
    const promotion = uciMove[4]
    const movingPiece = before.get(from)
    if (!movingPiece) return null

    const after = new Chess(fen)
    const played = after.move({ from, to, promotion: promotion || 'q' })
    if (!played) return null

    const pieceNames = { p: 'Pawn', n: 'Knight', b: 'Bishop', r: 'Rook', q: 'Queen', k: 'King' }
    const pieceName = pieceNames[movingPiece.type] || 'Piece'
    const opponentColor = movingPiece.color === 'w' ? 'b' : 'w'

    // ── Terminal ──────────────────────────────────────────────────────────
    if (after.isCheckmate()) return 'Delivers checkmate.'
    if (after.isStalemate()) return 'Leads to stalemate — draw.'
    if (after.isDraw()) return 'Results in a draw.'

    // ── Check ─────────────────────────────────────────────────────────────
    const givesCheck = after.inCheck()

    // ── Promotion ─────────────────────────────────────────────────────────
    if (played.promotion) {
      const promName = pieceNames[played.promotion] || 'piece'
      return givesCheck
        ? `Pawn promotes to ${promName} with check.`
        : `Pawn promotes to ${promName}.`
    }

    // ── Capture ───────────────────────────────────────────────────────────
    const capturedType = played.captured
    if (capturedType) {
      const capturedName = pieceNames[capturedType] || 'piece'
      if (givesCheck) return `${pieceName} captures the ${capturedName} and gives check.`

      // Capture of queen / rook = material gain worth naming
      if (capturedType === 'q') return `${pieceName} captures the opponent's Queen.`
      if (capturedType === 'r') return `${pieceName} captures a Rook.`

      // Check for fork after capture
      const afterMoves = after.moves({ verbose: true })
      const attacked = afterMoves.filter(m =>
        m.from === to && after.get(m.to)?.color === opponentColor
      )
      const valuableTargets = attacked.filter(m => ['q', 'r', 'k'].includes(after.get(m.to)?.type))
      if (valuableTargets.length >= 2) return `${pieceName} captures and forks ${valuableTargets.length} pieces.`

      return `${pieceName} captures the ${capturedName}.`
    }

    // ── Castling ──────────────────────────────────────────────────────────
    if (played.flags?.includes('k') || played.flags?.includes('q')) {
      return 'Castles, connecting the rooks and improving king safety.'
    }

    // ── Gives check without capture ───────────────────────────────────────
    if (givesCheck) {
      // Detect double check: if king has no legal moves AND is in check from 2+ pieces
      // chess.js doesn't expose attacker count, but we can approximate:
      // play a null-move equivalent — if every king move fails, it's a severe check
      return `${pieceName} moves to ${to} giving check.`
    }

    // ── Fork without capture ──────────────────────────────────────────────
    const afterMoves = after.moves({ verbose: true })
    const attacked = afterMoves.filter(m =>
      m.from === to && after.get(m.to)?.color === opponentColor
    )
    const valuableTargets = attacked.filter(m => ['q', 'r', 'k'].includes(after.get(m.to)?.type))
    if (valuableTargets.length >= 2) {
      const targetNames = valuableTargets
        .map(m => pieceNames[after.get(m.to)?.type])
        .filter(Boolean)
        .join(' and ')
      return `${pieceName} forks the ${targetNames}.`
    }

    // ── Resolves own check ────────────────────────────────────────────────
    const wasInCheck = before.inCheck()
    if (wasInCheck) {
      if (movingPiece.type === 'k') return 'King moves out of check.'
      if (played.captured) return `${pieceName} captures the checking piece.`
      return `${pieceName} blocks the check.`
    }

    // ── Pawn to 7th / passed pawn advance ────────────────────────────────
    if (movingPiece.type === 'p') {
      const toRank = Number(to[1])
      if ((movingPiece.color === 'w' && toRank === 7) || (movingPiece.color === 'b' && toRank === 2)) {
        return 'Advances the pawn to the 7th rank, threatening promotion.'
      }
    }

    // ── Develop piece to active square ────────────────────────────────────
    if (['n', 'b'].includes(movingPiece.type)) {
      const toFile = to.charCodeAt(0) - 97
      const toRank = Number(to[1])
      const isCentral = toFile >= 2 && toFile <= 5 && toRank >= 3 && toRank <= 6
      if (isCentral) return `${pieceName} develops to a central square.`
    }

    return null
  } catch {
    return null
  }
}

/**
 * Determine whether the best move is a counterattack rather than a pure defence.
 *
 * Logic:
 *  - The opponent has a forced mate threat (defenceMate > 0).
 *  - We look at the best move's evaluation after it is played.
 *  - If the best move gives check, captures a valuable piece, or creates its own
 *    mating threat (attackMate > 0 on the resulting position), it qualifies
 *    as a counterattack even if it doesn't directly stop the opponent's threat.
 *
 * Returns: { isCounterattack: boolean, reason: string }
 */
export function detectCounterattack(fen, bestUciMove, attackBestMate, defenceMate) {
  // No opponent threat → concept does not apply
  if (!defenceMate || defenceMate <= 0) return { isCounterattack: false, reason: null }
  if (!bestUciMove || bestUciMove === '(none)') return { isCounterattack: false, reason: null }

  try {
    const before = new Chess(fen)
    const from = bestUciMove.slice(0, 2)
    const to = bestUciMove.slice(2, 4)
    const movingPiece = before.get(from)
    if (!movingPiece) return { isCounterattack: false, reason: null }

    const after = new Chess(fen)
    const played = after.move({ from, to, promotion: bestUciMove[4] || 'q' })
    if (!played) return { isCounterattack: false, reason: null }

    const opponentColor = movingPiece.color === 'w' ? 'b' : 'w'

    // Case 1: our best move itself delivers checkmate
    if (after.isCheckmate()) {
      return { isCounterattack: true, reason: 'This move delivers checkmate — the best possible counterattack.' }
    }

    // Case 2: engine found a forced mate for us after this move
    if (attackBestMate !== null && attackBestMate > 0 && attackBestMate <= defenceMate) {
      return {
        isCounterattack: true,
        reason: `Counterattack — creates Forced Mate in ${attackBestMate}, faster than the opponent's threat (Mate in ${defenceMate}).`,
      }
    }

    // Case 3: our move gives check
    if (after.inCheck()) {
      return {
        isCounterattack: true,
        reason: 'Counterattack — gives check, forcing the opponent to respond before executing their threat.',
      }
    }

    // Case 4: captures the piece that is leading the opponent's attack
    // Heuristic: if the captured piece is a queen or rook it likely disrupts the mating line
    if (played.captured && ['q', 'r'].includes(played.captured)) {
      const capturedName = played.captured === 'q' ? 'Queen' : 'Rook'
      return {
        isCounterattack: true,
        reason: `Counterattack — captures the opponent's ${capturedName}, likely disrupting their mating attack.`,
      }
    }

    // Case 5: our move attacks the opponent's king directly (fork or threat)
    const afterMoves = after.moves({ verbose: true })
    const attacksOpponentKing = afterMoves.some(m =>
      m.from === to && after.get(m.to)?.type === 'k' && after.get(m.to)?.color === opponentColor
    )
    if (attacksOpponentKing) {
      return {
        isCounterattack: true,
        reason: 'Counterattack — directly threatens the opponent\'s king.',
      }
    }

    return { isCounterattack: false, reason: null }
  } catch {
    return { isCounterattack: false, reason: null }
  }
}
