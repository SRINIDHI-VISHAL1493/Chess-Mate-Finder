import { pieceSymbol } from '../lib/pieceSymbols.js'

const whiteRanks = [8, 7, 6, 5, 4, 3, 2, 1]
const blackRanks = [1, 2, 3, 4, 5, 6, 7, 8]
const whiteFiles = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
const blackFiles = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']

export default function ChessBoard({ board, selectedSquare, lastModifiedSquare, legalSquares = [], attackSquares = [], defenceSquares = [], recommendedMove = null, orientation = 'w', kingInCheck, onSquareClick }) {
  const ranks = orientation === 'b' ? blackRanks : whiteRanks
  const files = orientation === 'b' ? blackFiles : whiteFiles

  return (
    <div className="board-shell">
      <div className="chessboard" aria-label="Chess position editor">
        {ranks.map((rank, rankIndex) => files.map((file, fileIndex) => {
          const square = `${file}${rank}`
          const piece = board[square]
          const isLight = (rankIndex + fileIndex) % 2 === 0
          const isSelected = selectedSquare === square
          const isModified = lastModifiedSquare === square
          const inCheck = kingInCheck === square
          const isLegal = legalSquares.includes(square)
          const isAttackSquare = attackSquares.includes(square)
          const isDefenceSquare = defenceSquares.includes(square)
          const isRecommendedFrom = recommendedMove?.from === square
          const isRecommendedTo = recommendedMove?.to === square

          return (
            <button
              type="button"
              key={square}
              className={`square ${isLight ? 'light' : 'dark'} ${isSelected ? 'selected' : ''} ${isModified ? 'modified' : ''} ${inCheck ? 'check' : ''} ${isLegal ? 'legal' : ''} ${isAttackSquare ? 'attack-square' : ''} ${isDefenceSquare ? 'defence-square' : ''} ${isRecommendedFrom ? 'recommended-from' : ''} ${isRecommendedTo ? 'recommended-to' : ''}`}
              onClick={() => onSquareClick(square)}
              aria-label={`${square}${piece ? `, ${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}` : ''}`}
            >
              {fileIndex === 0 && <span className="rank-label">{rank}</span>}
              {rankIndex === 7 && <span className="file-label">{file}</span>}
              {isLegal && <span className="legal-dot" aria-hidden="true" />}
              {piece && <span className={`piece ${piece.color === 'w' ? 'white-piece' : 'black-piece'}`}>{pieceSymbol(piece)}</span>}
              {isRecommendedFrom && <span className="move-arrow from" aria-hidden="true">●</span>}
              {isRecommendedTo && <span className="move-arrow to" aria-hidden="true">➜</span>}
            </button>
          )
        }))}
      </div>
    </div>
  )
}
