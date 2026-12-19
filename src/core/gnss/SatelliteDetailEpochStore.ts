import { NumericEpochStore } from './NumericEpochStore'

export interface SatelliteSignalSample {
  id: string
  label: string
  band?: string
  code?: string
  frequencyHz?: number
  /** C/N₀ in dB-Hz. Zero represents an untracked signal. */
  snr: number
}

export interface SatelliteDetailSample {
  prn: string | number
  elevation: number
  azimuth: number
  snr: number
  constellation: string
  timestamp: string
  usedInFix?: boolean
  positionKnown?: boolean
  signals?: readonly SatelliteSignalSample[]
}

interface DetailChunk {
  prnIds: Uint16Array
  constellationIds: Uint16Array
  elevations: Float32Array
  azimuths: Float32Array
  snrs: Float32Array
  flags: Uint8Array
  signalOffsets: Uint32Array
  signalCounts: Uint8Array
}

interface SignalChunk {
  descriptionIds: Uint16Array
  snrs: Float32Array
}

const DETAIL_CHUNK_SIZE = 4096

/**
 * Compact timeline for per-satellite details.
 *
 * Epochs only store a numeric snapshot id in a chunked typed-array store.
 * Satellite arrays are added to the snapshot pool only when their observable
 * content changes, so a 10 Hz file does not duplicate an object graph 432,000
 * times when GSV data changes at a much lower rate.
 */
export class SatelliteDetailEpochStore {
  private readonly epochs = new NumericEpochStore(['SNAPSHOT_ID'])
  private readonly snapshotOffsets: number[] = []
  private readonly snapshotLengths: number[] = []
  private readonly snapshotTimestamps: string[] = []
  private readonly detailChunks: DetailChunk[] = []
  private readonly signalChunks: SignalChunk[] = []
  private readonly descriptionIds = new Map<string, number>()
  private readonly signalDescriptions: Omit<SatelliteSignalSample, 'snr'>[] = []
  private readonly stringIds = new Map<string, number>()
  private readonly strings: string[] = []
  private detailCount = 0
  private signalCount = 0
  private lastSignature = ''
  private lastSnapshotId = -1

  public get length(): number {
    return this.epochs.length
  }

  public get duration(): number {
    return this.epochs.duration
  }

  public get snapshotCount(): number {
    return this.snapshotOffsets.length
  }

  public append(time: string, details?: readonly SatelliteDetailSample[]): void {
    if (!time) return

    if (details) {
      // GSV fragments arrive in receiver order and the staging Map preserves it.
      // Avoid sorting every one-second snapshot: over 12 hours that would add
      // millions of locale-aware comparisons without changing the chart.
      const normalized = details
      let signature = ''
      for (const detail of normalized) {
        signature += `${detail.constellation}:${detail.prn}:${Number(detail.elevation) || 0}:${Number(detail.azimuth) || 0}:${Number(detail.snr) || 0}:${Boolean(detail.usedInFix)}:${detail.positionKnown !== false}|`
        for (const signal of detail.signals ?? []) {
          signature += `${signal.id}:${signal.frequencyHz ?? 0}:${signal.snr};`
        }
      }

      if (this.lastSnapshotId < 0 || signature !== this.lastSignature) {
        this.lastSignature = signature
        this.lastSnapshotId = this.snapshotOffsets.length
        this.snapshotOffsets.push(this.detailCount)
        this.snapshotLengths.push(normalized.length)
        this.snapshotTimestamps.push(String(normalized[0]?.timestamp ?? ''))
        for (const detail of normalized) this.appendDetail(detail)
      }
    }

    this.epochs.append(time, { SNAPSHOT_ID: this.lastSnapshotId }, { replaceLast: true })
  }

  public clear(): void {
    this.epochs.clear()
    this.snapshotOffsets.length = 0
    this.snapshotLengths.length = 0
    this.snapshotTimestamps.length = 0
    this.detailChunks.length = 0
    this.signalChunks.length = 0
    this.descriptionIds.clear()
    this.signalDescriptions.length = 0
    this.stringIds.clear()
    this.strings.length = 0
    this.detailCount = 0
    this.signalCount = 0
    this.lastSignature = ''
    this.lastSnapshotId = -1
  }

  public getElapsedTime(index: number): number {
    return this.epochs.getElapsedTime(index)
  }

  public getTimestamp(index: number): number {
    return this.epochs.getTimestamp(index)
  }

  public findNearestElapsedTime(elapsedMilliseconds: number): number {
    return this.epochs.findNearestElapsedTime(elapsedMilliseconds)
  }

  public getSnapshot(index: number): SatelliteDetailSample[] {
    const snapshotId = this.epochs.getValue('SNAPSHOT_ID', index)
    if (snapshotId === null || snapshotId < 0) return []
    const id = Math.trunc(snapshotId)
    const offset = this.snapshotOffsets[id]
    const length = this.snapshotLengths[id]
    if (offset === undefined || length === undefined) return []
    const timestamp = this.snapshotTimestamps[id]
    const snapshot: SatelliteDetailSample[] = []
    for (let index = offset; index < offset + length; index += 1) {
      const chunk = this.detailChunks[Math.floor(index / DETAIL_CHUNK_SIZE)]
      const local = index % DETAIL_CHUNK_SIZE
      const signals = this.readSignals(chunk.signalOffsets[local], chunk.signalCounts[local])
      snapshot.push({
        prn: this.strings[chunk.prnIds[local]] ?? '',
        constellation: this.strings[chunk.constellationIds[local]] ?? 'OTHER',
        elevation: chunk.elevations[local],
        azimuth: chunk.azimuths[local],
        snr: chunk.snrs[local],
        timestamp,
        ...(chunk.flags[local] & 1 ? { usedInFix: true } : {}),
        ...(chunk.flags[local] & 2 ? { positionKnown: false } : {}),
        ...(signals.length ? { signals } : {}),
      })
    }
    return snapshot
  }

  private appendDetail(detail: SatelliteDetailSample): void {
    const chunkIndex = Math.floor(this.detailCount / DETAIL_CHUNK_SIZE)
    if (!this.detailChunks[chunkIndex]) {
      this.detailChunks.push({
        prnIds: new Uint16Array(DETAIL_CHUNK_SIZE),
        constellationIds: new Uint16Array(DETAIL_CHUNK_SIZE),
        elevations: new Float32Array(DETAIL_CHUNK_SIZE),
        azimuths: new Float32Array(DETAIL_CHUNK_SIZE),
        snrs: new Float32Array(DETAIL_CHUNK_SIZE),
        flags: new Uint8Array(DETAIL_CHUNK_SIZE),
        signalOffsets: new Uint32Array(DETAIL_CHUNK_SIZE),
        signalCounts: new Uint8Array(DETAIL_CHUNK_SIZE),
      })
    }
    const chunk = this.detailChunks[chunkIndex]
    const local = this.detailCount % DETAIL_CHUNK_SIZE
    chunk.prnIds[local] = this.intern(String(detail.prn))
    chunk.constellationIds[local] = this.intern(String(detail.constellation))
    chunk.elevations[local] = Number(detail.elevation) || 0
    chunk.azimuths[local] = Number(detail.azimuth) || 0
    chunk.snrs[local] = Number(detail.snr) || 0
    chunk.flags[local] = (detail.usedInFix ? 1 : 0) | (detail.positionKnown === false ? 2 : 0)
    chunk.signalOffsets[local] = this.signalCount
    chunk.signalCounts[local] = detail.signals?.length ?? 0
    for (const signal of detail.signals ?? []) this.appendSignal(signal)
    this.detailCount += 1
  }

  private appendSignal(signal: SatelliteSignalSample): void {
    const key = `${signal.id}|${signal.label}|${signal.band ?? ''}|${signal.code ?? ''}|${signal.frequencyHz ?? 0}`
    let descriptionId = this.descriptionIds.get(key)
    if (descriptionId === undefined) {
      descriptionId = this.signalDescriptions.length
      if (descriptionId > 0xffff)
        throw new RangeError('satellite signal description table exhausted')
      const { snr, ...description } = signal
      this.signalDescriptions.push(description)
      this.descriptionIds.set(key, descriptionId)
    }
    const chunkIndex = Math.floor(this.signalCount / DETAIL_CHUNK_SIZE)
    const local = this.signalCount % DETAIL_CHUNK_SIZE
    const chunk = (this.signalChunks[chunkIndex] ??= {
      descriptionIds: new Uint16Array(DETAIL_CHUNK_SIZE),
      snrs: new Float32Array(DETAIL_CHUNK_SIZE),
    })
    chunk.descriptionIds[local] = descriptionId
    chunk.snrs[local] = signal.snr
    this.signalCount++
  }

  private readSignals(offset: number, count: number): SatelliteSignalSample[] {
    const signals: SatelliteSignalSample[] = []
    for (let index = offset; index < offset + count; index++) {
      const chunk = this.signalChunks[Math.floor(index / DETAIL_CHUNK_SIZE)]
      const local = index % DETAIL_CHUNK_SIZE
      signals.push({
        ...this.signalDescriptions[chunk.descriptionIds[local]],
        snr: chunk.snrs[local],
      })
    }
    return signals
  }

  private intern(value: string): number {
    const existing = this.stringIds.get(value)
    if (existing !== undefined) return existing
    const id = this.strings.length
    if (id > 0xffff) throw new RangeError('satellite detail string table exhausted')
    this.strings.push(value)
    this.stringIds.set(value, id)
    return id
  }
}
