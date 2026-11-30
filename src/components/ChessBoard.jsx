import { pieceSymbol } from '../lib/pieceSymbols.js'

const WHITE_RANKS = [8, 7, 6, 5, 4, 3, 2, 1]
const BLACK_RANKS = [1, 2, 3, 4, 5, 6, 7, 8]
const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']

export default function ChessBoard({
  board,
  selectedSquare,
  movingFrom,
  legalSquares = [],
  attackSquares = [],
  defenceSquares = [],
  recommendedMove = null,
  orientation = 'w',
  checkedKing = null,
  whatiIfHighlights = [],
  onSquareClick,
}) {
  const ranks = orientation === 'b' ? BLACK_RANKS : WHITE_RANKS
  const files = FILES  // a→h always left to right, regardless of orientation

  return (
    <div className="board-shell">
      <div className="chessboard" role="grid" aria-label="Chess position editor">
        {ranks.map((rank, rankIndex) =>
          files.map((file, fileIndex) => {
            const square = `${file}${rank}`
            const piece = board[square]
            const isLight = (rankIndex + fileIndex) % 2 === 0

            const classes = [
              'square',
              isLight ? 'light' : 'dark',
              selectedSquare === square ? 'selected' : '',
              movingFrom === square ? 'selected' : '',
              checkedKing === square ? 'check' : '',
              legalSquares.includes(square) ? 'legal' : '',
              attackSquares.includes(square) ? 'attack-square' : '',
              defenceSquares.includes(square) ? 'defence-square' : '',
              recommendedMove?.from === square ? 'recommended-from' : '',
              recommendedMove?.to === square ? 'recommended-to' : '',
              whatiIfHighlights.includes(square) ? 'whatif-square' : '',
            ].filter(Boolean).join(' ')

            const showRankLabel = fileIndex === 0
            const showFileLabel = rankIndex === 7

            return (
              <button
                type="button"
                key={square}
                className={classes}
                onClick={() => onSquareClick(square)}
                aria-label={`${square}${piece ? `, ${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}` : ''}`}
              >
                {showRankLabel && <span className="rank-label" aria-hidden="true">{rank}</span>}
                {showFileLabel && <span className="file-label" aria-hidden="true">{file}</span>}
                {legalSquares.includes(square) && (
                  <span className="legal-dot" aria-hidden="true" />
                )}
                {piece && (
                  <span className={`piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`}>
                    {pieceSymbol(piece)}
                  </span>
                )}
                {recommendedMove?.from === square && (
                  <span className="move-arrow from" aria-hidden="true">●</span>
                )}
                {recommendedMove?.to === square && (
                  <span className="move-arrow to" aria-hidden="true">➜</span>
                )}
              </button>
            )
          })
        )}
      </div>
    </div>
  )
}
