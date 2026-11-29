export class StockfishService {
  constructor({ onStatus, onResult, onError }) {
    this.worker = null
    this.onStatus = onStatus
    this.onResult = onResult
    this.onError = onError
    this.requestId = 0
    this.activeRequest = null
    this.latestInfo = null
    this.candidates = new Map()
  }

  async start() {
    if (this.worker) return
    this.onStatus('loading')
    this.worker = new Worker('/stockfish/stockfish-19-lite-single.js')
    this.worker.onmessage = (event) => this.handleLine(String(event.data))
    this.worker.onerror = (event) => {
      this.onStatus('error')
      this.onError(event.message || 'The Stockfish worker could not load.')
    }
    this.worker.postMessage('uci')
  }

  stop() {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
  }

  analyze(fen, depth = 12, kind = 'attack') {
    if (!this.worker) return null
    this.requestId += 1
    const id = this.requestId
    this.activeRequest = { id, fen, kind }
    this.latestInfo = null
    this.candidates = new Map()
    this.worker.postMessage('setoption name MultiPV value 3')
    this.worker.postMessage('stop')
    this.worker.postMessage(`position fen ${fen}`)
    this.worker.postMessage(`go depth ${depth}`)
    this.onStatus('analyzing')
    return id
  }

  cancel() {
    this.requestId += 1
    this.activeRequest = null
    this.latestInfo = null
    if (this.worker) this.worker.postMessage('stop')
  }

  matchesActiveFen(fen) {
    return this.activeRequest?.fen === fen
  }

  handleLine(line) {
    if (line === 'uciok') {
      this.worker.postMessage('isready')
      return
    }
    if (line === 'readyok') {
      this.onStatus('ready')
      return
    }

    if (line.startsWith('info ')) {
      const parsed = this.parseInfo(line)
      if (parsed && this.activeRequest) {
        this.latestInfo = parsed
        this.candidates.set(parsed.multipv, parsed)
        this.onResult({ ...parsed, id: this.activeRequest.id, kind: this.activeRequest.kind, status: 'progress', fen: this.activeRequest.fen })
      }
    }

    if (line.startsWith('bestmove ')) {
      if (!this.activeRequest) return
      const bestMove = line.split(/\s+/)[1]
      if (bestMove && bestMove !== '(none)' && this.latestInfo) {
        const primaryCandidate = this.candidates.get(1) || this.latestInfo
        const candidateMove = primaryCandidate.pv?.[0] || bestMove
        const candidates = [...this.candidates.entries()].sort((a, b) => a[0] - b[0]).map(([multipv, candidate]) => ({ multipv, ...candidate }))
        this.onResult({
          ...primaryCandidate,
          bestMove: candidateMove,
          id: this.activeRequest.id,
          kind: this.activeRequest.kind,
          status: 'complete',
          fen: this.activeRequest.fen,
          candidates,
        })
      }
      this.onStatus('ready')
      this.activeRequest = null
    }
  }

  parseInfo(line) {
    const depthMatch = line.match(/\bdepth (\d+)/)
    const pvMatch = line.match(/\bpv (.+)$/)
    const multipvMatch = line.match(/\bmultipv (\d+)/)
    const scoreMatch = line.match(/\b(score (?:cp|mate) (-?\d+))/)
    const mateMatch = line.match(/\bmate (-?\d+)/)
    const cpMatch = line.match(/\bcp (-?\d+)/)

    let evaluation = null
    let mate = null
    if (mateMatch) mate = Number(mateMatch[1])
    if (cpMatch) evaluation = Number(cpMatch[1]) / 100
    if (mate !== null) evaluation = mate > 0 ? `M${mate}` : `-M${Math.abs(mate)}`

    return {
      multipv: multipvMatch ? Number(multipvMatch[1]) : 1,
      depth: depthMatch ? Number(depthMatch[1]) : 0,
      evaluation,
      mate,
      pv: pvMatch ? pvMatch[1].trim().split(/\s+/) : [],
      scoreText: scoreMatch ? scoreMatch[1] : '',
    }
  }
}
