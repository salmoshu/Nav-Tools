export interface InssegTarget {
  classId: number
  trackId: number
  left: number
  top: number
  right: number
  bottom: number
  distance: number
  azimuth: number
}

export interface InssegFrame {
  timestamp: string
  index: number
  pictureIndex: number
  targets: InssegTarget[]
}

export type InssegParseResult =
  { type: 'frame'; frame: InssegFrame } | { type: 'error'; message: string }

/** 单个目标（人员）的参考距离与合格区间 */
export interface CameraCalibrationTargetConfig {
  /** 参考距离（m，布置距离，不做斜距换算） */
  distance: number
  /** 允许偏差下限（m，测量值 - 参考距离） */
  biasMinM: number
  /** 允许偏差上限（m） */
  biasMaxM: number
  /** 人员方位角下限（°，包含边界） */
  azimuthMinDeg: number
  /** 人员方位角上限（°，包含边界） */
  azimuthMaxDeg: number
}

export interface CameraCalibrationConfig {
  height: number
  fov: number
  initialOffset: number
  minOffset: number
  maxOffset: number
  /** 目标配置（1~2 个）；双目标按各自角度范围对应到数组序号 */
  targets: CameraCalibrationTargetConfig[]
  personClassId: number
  sampleCount: number
  windowMs: number
  maxSpreadM: number
  settleMs: number
  staleMs: number
  maxWrites: number
  maxDurationMs: number
}

export type CameraCalibrationPhase =
  | 'idle'
  | 'observing'
  | 'sampling'
  | 'verifying'
  | 'writing'
  | 'settling'
  | 'paused'
  | 'succeeded'
  | 'stopped'
  | 'failed'

export interface CameraCalibrationMeasurement {
  offset: number
  /** 各目标的距离中位数（序号与 config.targets 对应） */
  distances: number[]
  /** 各目标的偏差（cm，测量 - 参考） */
  errorsCm: number[]
  accepted: boolean
  /** 该窗口是否为复验窗（false = 初验采样窗） */
  verification: boolean
}

export interface CameraCalibrationProgress {
  phase: CameraCalibrationPhase
  reason: string
  offset: number | null
  writeCount: number
  sampleCount: number
  reportedCount: number | null
  distances: number[] | null
  spreads: number[] | null
  history: CameraCalibrationMeasurement[]
}

export interface CameraCalibrationSshInfo {
  host: string
  port: number
  username: string
  state: 'connecting' | 'streaming' | 'stopped' | 'error'
  detail: string
}

export interface CameraCalibrationRecovery {
  /** 设备侧无 strace 残留进程 */
  straceCleared: boolean
  /** appMain 的 TracerPid 已归零 */
  tracerPidZero: boolean
  /** 参数保持/恢复已处理（不代表已回读核对） */
  paramsVerified: boolean
  /** 是否执行了回写原参数（标定成功时为 false，参数保持标定结果） */
  restored: boolean
  /** 期望参数（标定前记录） */
  expected: string
  /** 设备回读的原始应答 */
  readback: string
  detail: string
  /** true = strace/TracerPid 核查待「停止观测」时执行（观测仍在运行） */
  pendingChecks: boolean
  /** 最后一个观测方退出时全量上报已恢复 0；undefined = 尚未执行观测清理（或固件不支持） */
  calibSwitchRestored?: boolean
}

export interface CameraCalibrationSnapshot extends CameraCalibrationProgress {
  observing: boolean
  busy: boolean
  sourceHost: string | null
  config: CameraCalibrationConfig | null
  lastFrame: InssegFrame | null
  /** Per-track sums since the last preview update. Calibration still sees every sample. */
  measurementTotals?: Record<number, { distance: number; azimuth: number; count: number }>
  validFrames: number
  invalidFrames: number
  rawLines: string[]
  originalParams: string | null
  lastSentParams: string | null
  ssh: CameraCalibrationSshInfo | null
  recovery: CameraCalibrationRecovery | null
}

export type CameraCalibrationStartResult =
  | CameraCalibrationSnapshot
  | { issue: 'target-count'; inRange: number; expected: number }

export function isCalibrationRunning(phase: CameraCalibrationPhase): boolean {
  return ['sampling', 'verifying', 'writing', 'settling', 'paused'].includes(phase)
}

/** 规格默认值：参数模板 0.55,62.292,-22；默认双目标（1.2 m + 2.0 m），
 *  两个人员的允许偏差均为 -0.02~+0.02 m。
 *  目标 1 默认右侧 0°~90°，目标 2 默认左侧 -90°~0°，按角度范围匹配。 */
export const DEFAULT_CALIBRATION_CONFIG: Readonly<CameraCalibrationConfig> = Object.freeze({
  height: 0.55,
  fov: 62.292,
  initialOffset: -22,
  minOffset: -30,
  maxOffset: -10,
  targets: [
    {
      distance: 1.2,
      biasMinM: -0.02,
      biasMaxM: 0.02,
      azimuthMinDeg: 0,
      azimuthMaxDeg: 90,
    },
    {
      distance: 2,
      biasMinM: -0.02,
      biasMaxM: 0.02,
      azimuthMinDeg: -90,
      azimuthMaxDeg: 0,
    },
  ],
  personClassId: 0,
  sampleCount: 12,
  windowMs: 2000,
  maxSpreadM: 0.05,
  settleMs: 2000,
  staleMs: 3000,
  maxWrites: 12,
  maxDurationMs: 90000,
})

export function createCalibrationProgress(): CameraCalibrationProgress {
  return {
    phase: 'idle',
    reason: '',
    offset: null,
    writeCount: 0,
    sampleCount: 0,
    reportedCount: null,
    distances: null,
    spreads: null,
    history: [],
  }
}

export function createCalibrationSnapshot(): CameraCalibrationSnapshot {
  return {
    ...createCalibrationProgress(),
    observing: false,
    busy: false,
    sourceHost: null,
    config: null,
    lastFrame: null,
    validFrames: 0,
    invalidFrames: 0,
    rawLines: [],
    originalParams: null,
    lastSentParams: null,
    ssh: null,
    recovery: null,
  }
}
