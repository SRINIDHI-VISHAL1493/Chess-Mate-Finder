import { pieceSymbol } from '../lib/pieceSymbols.js'

const TYPES = [
  ['q', 'Queen'],
  ['r', 'Rook'],
  ['b', 'Bishop'],
  ['n', 'Knight'],
  ['k', 'King'],
  ['p', 'Pawn'],
]

export default function PiecePalette({ color, selectedPiece, onSelect, onRemove }) {
  const label = color === 'w' ? 'White pieces' : 'Black pieces'

  return (
    <div className="palette-section">
      <div className="palette-heading">
        <span>{label}</span>
        <button type="button" className="eraser" onClick={onRemove} title="Remove pieces mode">♲ Erase</button>
      </div>
      <div className="piece-palette">
        {TYPES.map(([type, name]) => {
          const piece = { color, type }
          const active = selectedPiece?.color === color && selectedPiece?.type === type
          return (
            <button
              type="button"
              key={type}
              className={`palette-piece ${active ? 'active' : ''}`}
              onClick={() => onSelect(piece)}
              title={`Place ${name}`}
              aria-label={`Select ${color === 'w' ? 'White' : 'Black'} ${name}`}
            >
              {pieceSymbol(piece)}
            </button>
          )
        })}
      </div>
    </div>
  )
}
