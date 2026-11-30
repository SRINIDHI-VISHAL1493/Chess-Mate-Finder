/**
 * StockfishService — wraps the Stockfish WASM Web Worker with:
 *  - Sequential job queue (attack then defence, never concurrent)
 *  - Per-job request IDs to discard stale responses
 *  - MultiPV (up to 3 candidate moves)
 *  - Correct mate-score interpretation for both sides
 */
export class StockfishService {
  constructor({ onStatus, onResult, onError }) {
    this.worker = null
    this.onStatus = onStatus
    this.onResult = onResult
    this.onError = onError

    // Each job: { id, fen, depth, kind, resolve }
    this._queue = []
    this._activeJob = null
    this._requestCounter = 0
    this._latestInfo = null
    this._candidates = new Map()
  }

  async start() {
    if (this.worker) return
    this.onStatus('loading')
    this.worker = new Worker('/stockfish/stockfish-19-lite-single.js')
    this.worker.onmessage = (e) => this._handleLine(String(e.data))
    this.worker.onerror = (e) => {
      this.onStatus('error')
      this.onError(e.message || 'The Stockfish worker could not load.')
    }
    this.worker.postMessage('uci')
  }

  stop() {
    if (this.worker) {
      this.worker.terminate()
      this.worker = null
    }
    this._queue = []
    this._activeJob = null
  }

  /**
   * Queue an analysis job.  Returns a numeric request ID.
   * If a job for the same (fen, kind) is already queued, the old one is replaced.
   */
  analyze(fen, depth = 12, kind = 'attack') {
    if (!this.worker) return null
    this._requestCounter += 1
    const id = this._requestCounter

    // Replace any queued job of the same kind (but keep the active job running
    // until it finishes — we'll discard its result via ID mismatch).
    this._queue = this._queue.filter((j) => j.kind !== kind)
    this._queue.push({ id, fen, depth, kind })

    // If nothing is running, kick off immediately.
    if (!this._activeJob) this._runNext()

    return id
  }

  /** Cancel all pending work and stop the engine search. */
  cancel() {
    this._requestCounter += 1 // invalidate any active job
    this._queue = []
    this._activeJob = null
    this._latestInfo = null
    this._candidates = new Map()
    if (this.worker) this.worker.postMessage('stop')
  }

  // ─── private ──────────────────────────────────────────────────────────────

  _runNext() {
    if (!this._queue.length || this._activeJob) return
    const job = this._queue.shift()
    this._activeJob = job
    this._latestInfo = null
    this._candidates = new Map()

    this.worker.postMessage('stop')
    this.worker.postMessage('setoption name MultiPV value 3')
    this.worker.postMessage(`position fen ${job.fen}`)
    this.worker.postMessage(`go depth ${job.depth}`)
    this.onStatus('analyzing')
  }

  _handleLine(line) {
    if (line === 'uciok') {
      this.worker.postMessage('isready')
      return
    }
    if (line === 'readyok') {
      this.onStatus('ready')
      this._runNext() // start queued job now that engine is ready
      return
    }

    if (line.startsWith('info ') && this._activeJob) {
      const parsed = this._parseInfo(line)
      if (parsed) {
        this._latestInfo = parsed
        this._candidates.set(parsed.multipv, parsed)
        this.onResult({
          ...parsed,
          id: this._activeJob.id,
          kind: this._activeJob.kind,
          fen: this._activeJob.fen,
          status: 'progress',
        })
      }
      return
    }

    if (line.startsWith('bestmove ')) {
      if (!this._activeJob) return

      const finishedJob = this._activeJob
      this._activeJob = null

      const bestMoveToken = line.split(/\s+/)[1]
      if (bestMoveToken && bestMoveToken !== '(none)' && this._latestInfo) {
        const primary = this._candidates.get(1) || this._latestInfo
        const candidateList = [...this._candidates.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([multipv, c]) => ({ multipv, ...c }))

        this.onResult({
          ...primary,
          bestMove: primary.pv?.[0] || bestMoveToken,
          id: finishedJob.id,
          kind: finishedJob.kind,
          fen: finishedJob.fen,
          status: 'complete',
          candidates: candidateList,
        })
      }

      this.onStatus('ready')
      // Run the next job in queue (e.g. the defence job).
      this._runNext()
    }
  }

  _parseInfo(line) {
    // Only parse lines that have a PV (the final info line per multipv at each depth).
    if (!line.includes(' pv ')) return null

    const depthMatch = line.match(/\bdepth (\d+)/)
    const multipvMatch = line.match(/\bmultipv (\d+)/)
    const mateMatch = line.match(/\bscore mate (-?\d+)/)
    const cpMatch = line.match(/\bscore cp (-?\d+)/)
    const pvMatch = line.match(/\bpv (.+)$/)

    const depth = depthMatch ? Number(depthMatch[1]) : 0
    const multipv = multipvMatch ? Number(multipvMatch[1]) : 1

    let mate = null
    let evaluation = null

    if (mateMatch) {
      mate = Number(mateMatch[1])
      // Positive: current side mates in N; Negative: current side is mated in N.
      evaluation = mate > 0 ? `M${mate}` : `-M${Math.abs(mate)}`
    } else if (cpMatch) {
      const cp = Number(cpMatch[1])
      evaluation = cp / 100
    }

    const pv = pvMatch ? pvMatch[1].trim().split(/\s+/) : []

    return { multipv, depth, evaluation, mate, pv }
  }
}
