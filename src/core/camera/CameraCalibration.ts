import {
  createCalibrationProgress,
  isCalibrationRunning,
  type CameraCalibrationConfig,
  type CameraCalibrationPhase,
  type CameraCalibrationProgress,
  type CameraCalibrationTargetConfig,
  type InssegFrame,
} from './CameraCalibrationTypes'

const EPSILON = 1e-9
/**
 * 连续采样被打断（人数/身份/序号/波动/复验失败等）的容忍上限。
 * 双目标现场更容易出现目标 flicker 或测距波动：引擎会无限循环
 * 「采样 → 暂停 → 恢复 → 重新采样」，既不写入也不失败，全局只有
 * maxDurationMs（默认 90 秒）兜底，期间表现为「卡住不动」。
 * 连续达到该次数仍未取得参数写入或成功时直接失败并说明原因，
 * 把静默死循环变成可见的终止。参数写入（written）会清零计数。
 */
const MAX_CONSECUTIVE_INTERRUPTIONS = 10

export function validateCalibrationConfig(c: CameraCalibrationConfig): void {
  const numbers = [
    c.height,
    c.fov,
    c.initialOffset,
    c.minOffset,
    c.maxOffset,
    c.personClassId,
    c.sampleCount,
    c.windowMs,
    c.maxSpreadM,
    c.settleMs,
    c.staleMs,
    c.maxWrites,
    c.maxDurationMs,
  ]
  if (!numbers.every((value) => typeof value === 'number' && Number.isFinite(value))) {
    throw new Error('请填写所有数值，包括人工确认的 OFFSET 安全范围和目标类别编号')
  }
  if (!Array.isArray(c.targets) || c.targets.length < 1 || c.targets.length > 2) {
    throw new Error('目标数目必须为 1 或 2，请为每个目标填写参考距离与合格区间')
  }
  for (const target of c.targets) {
    const targetNumbers = [
      target.distance,
      target.biasMinM,
      target.biasMaxM,
      target.azimuthMinDeg,
      target.azimuthMaxDeg,
    ]
    if (!targetNumbers.every((value) => typeof value === 'number' && Number.isFinite(value))) {
      throw new Error('请为每个目标填写参考距离、偏差区间与角度范围')
    }
    if (
      !(target.distance > 0) ||
      !(target.biasMinM <= target.biasMaxM) ||
      target.distance + target.biasMinM <= 0
    ) {
      throw new Error('目标的参考距离或偏差区间无效')
    }
    if (
      target.azimuthMinDeg < -180 ||
      target.azimuthMaxDeg > 180 ||
      target.azimuthMinDeg > target.azimuthMaxDeg
    ) {
      throw new Error('目标角度范围无效；应在 -180°~180° 内且下限不大于上限')
    }
  }
  if (!(
    c.height > 0 &&
    c.fov > 0 &&
    c.fov < 180 &&
    c.minOffset < c.maxOffset &&
    c.maxOffset < 0 &&
    c.initialOffset >= c.minOffset &&
    c.initialOffset <= c.maxOffset
  )) {
    throw new Error('高度、FOV 或 OFFSET 范围无效；OFFSET 必须为负且初值在安全范围内')
  }
  if (!Number.isSafeInteger(c.personClassId) || c.personClassId < 0) {
    throw new Error('请确认目标类别编号')
  }
  if (
    !Number.isInteger(c.sampleCount) ||
    c.sampleCount < 3 ||
    c.sampleCount > 1000 ||
    c.windowMs < 200 ||
    c.windowMs > 10000 ||
    c.maxSpreadM <= 0 ||
    c.maxSpreadM > 1 ||
    c.settleMs < 500 ||
    c.settleMs > 10000 ||
    c.staleMs < 500 ||
    c.staleMs > 10000 ||
    !Number.isInteger(c.maxWrites) ||
    c.maxWrites < 1 ||
    c.maxWrites > 30 ||
    c.maxDurationMs < 1000 ||
    c.maxDurationMs > 120000
  ) {
    throw new Error('采样或运行限制无效（最多 30 次写入、120 秒）')
  }
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

const OFFSET_RESOLUTION_DEG = 0.001
const CORRECTION_DAMPING = 0.5

function offsetCorrectionDeg(height: number, measured: number, target: number): number {
  const correction = (Math.atan(height / measured) - Math.atan(height / target)) * (180 / Math.PI)
  return correction * CORRECTION_DAMPING
}

function targetInAzimuthRange(
  target: InssegFrame['targets'][number],
  config: CameraCalibrationTargetConfig,
): boolean {
  return (
    Number.isFinite(target.azimuth) &&
    target.azimuth >= config.azimuthMinDeg &&
    target.azimuth <= config.azimuthMaxDeg
  )
}

/** 忽略非指定类别及所有人员角度范围之外的目标，避免场内其他人员干扰标定 */
export function filterCalibrationTargets(
  targets: InssegFrame['targets'],
  config: CameraCalibrationConfig,
): InssegFrame['targets'] {
  return targets.filter(
    (target) =>
      target.classId === config.personClassId &&
      config.targets.some((targetConfig) => targetInAzimuthRange(target, targetConfig)),
  )
}

/** 双目标按角度范围匹配配置序号，不再依赖人工选择画面左右。 */
function assignTargets(
  targets: InssegFrame['targets'],
  config: CameraCalibrationConfig,
): InssegFrame['targets'] {
  const matches = (candidate: InssegFrame['targets']) =>
    candidate.every((target, index) => targetInAzimuthRange(target, config.targets[index]))
  if (matches(targets)) return targets
  if (targets.length === 2) {
    const reversed = [targets[1], targets[0]]
    if (matches(reversed)) return reversed
  }
  return targets
}

export class CameraCalibration {
  private readonly config: CameraCalibrationConfig
  private progress: CameraCalibrationProgress
  private readonly startedAt: number
  private lastValidAt: number
  private lastIndex: number | undefined
  private identity: string | undefined
  private samples: Array<{ at: number; distances: number[] }> = []
  private verifying = false
  private settleUntil = 0
  private pending: number | undefined
  /** 连续采样被打断的次数：参数写入或成功清零，连续达到上限则失败退出 */
  private interruptionStreak = 0

  public constructor(config: CameraCalibrationConfig, now: number) {
    validateCalibrationConfig(config)
    this.config = { ...config, targets: config.targets.map((target) => ({ ...target })) }
    this.startedAt = now
    this.lastValidAt = now
    this.progress = {
      ...createCalibrationProgress(),
      phase: 'sampling',
      offset: config.initialOffset,
      reason: `等待稳定的 ${config.targets.length} 个目标；将按实测偏差逐步修正 OFFSET`,
    }
  }

  public get phase(): CameraCalibrationPhase {
    return this.progress.phase
  }

  public snapshot(): CameraCalibrationProgress {
    return structuredClone(this.progress)
  }

  public push(frame: InssegFrame, now: number): number | undefined {
    this.tick(now)
    if (!isCalibrationRunning(this.progress.phase)) return
    this.progress.reportedCount = frame.targets.length
    if (this.lastIndex !== undefined && frame.index <= this.lastIndex) {
      this.invalidate('重复或倒序报文，等待新的连续数据', now)
      return
    }
    if (this.lastIndex !== undefined && frame.index !== this.lastIndex + 1) {
      this.invalidate('报文序号不连续，重新采样', now)
    }
    this.lastIndex = frame.index
    const expected = this.config.targets.length
    const eligibleTargets = filterCalibrationTargets(frame.targets, this.config)
    if (eligibleTargets.length !== expected) {
      this.invalidate(`必须恰好上报 ${expected} 个指定类别的目标，已暂停调参`, now)
      return
    }
    const assigned = assignTargets(eligibleTargets, this.config)
    if (
      assigned.some((target, index) => !targetInAzimuthRange(target, this.config.targets[index]))
    ) {
      this.invalidate('目标角度与目标配置不匹配，已暂停调参', now)
      return
    }
    if (
      assigned.some((t) => !Number.isFinite(t.distance) || t.distance <= 0) ||
      (expected === 2 &&
        (assigned[0].trackId === assigned[1].trackId ||
          assigned[0].left + assigned[0].right === assigned[1].left + assigned[1].right))
    ) {
      this.invalidate('目标身份或位置不明确', now)
      return
    }
    const identity = assigned.map((t) => t.trackId).join(':')
    if (this.identity !== undefined && identity !== this.identity)
      this.invalidate('目标发生变化，重新采样', now)
    this.identity = identity
    this.lastValidAt = now
    if (this.pending !== undefined || now < this.settleUntil) return
    this.progress.phase = this.verifying ? 'verifying' : 'sampling'
    this.progress.reason = this.verifying
      ? '区间合格，正在独立复验'
      : `正在采集稳定的 ${expected} 个目标样本`
    this.samples.push({ at: now, distances: assigned.map((t) => t.distance) })
    if (this.samples.length > 2000) this.samples.shift()
    this.progress.sampleCount = this.samples.length
    if (
      this.samples.length < this.config.sampleCount ||
      now - this.samples[0].at < this.config.windowMs
    )
      return
    return this.evaluate(now)
  }

  public tick(now: number): void {
    if (!isCalibrationRunning(this.progress.phase)) return
    if (now - this.startedAt >= this.config.maxDurationMs) this.fail('达到最大标定时长')
    else if (now - this.lastValidAt >= this.config.staleMs)
      this.invalidate('测量数据超时，已暂停调参', now)
  }

  public invalidate(reason: string, _now: number): void {
    if (!isCalibrationRunning(this.progress.phase)) return
    // 已处于 paused 时的重复 invalidate（如数据中断期间每个 tick 触发一次）
    // 算同一次打断，不累计，避免短暂的链路抖动被误判为死循环
    const isNewInterruption = this.progress.phase !== 'paused'
    this.samples = []
    this.verifying = false
    this.progress.sampleCount = 0
    this.progress.distances = null
    this.progress.spreads = null
    this.pending = undefined
    this.progress.phase = 'paused'
    this.progress.reason = reason
    if (!isNewInterruption) return
    this.interruptionStreak += 1
    if (this.interruptionStreak >= MAX_CONSECUTIVE_INTERRUPTIONS) {
      this.fail(
        `连续 ${this.interruptionStreak} 次采样被打断（最近原因：${reason}）；` +
          '现场目标无法稳定，请检查人数/站位或放宽稳定性参数后重试',
      )
    }
  }

  public written(offset: number, now: number): void {
    if (this.pending !== offset) return
    this.pending = undefined
    this.progress.offset = offset
    if (!isCalibrationRunning(this.progress.phase)) return
    this.progress.writeCount++
    this.samples = []
    this.progress.sampleCount = 0
    // 一次成功写入是实质进展，打断计数清零
    this.interruptionStreak = 0
    this.progress.phase = 'settling'
    this.progress.reason = '参数已写入，等待测量稳定'
    this.settleUntil = now + this.config.settleMs
  }

  public fail(reason: string): void {
    this.finish('failed', reason)
  }

  public stop(reason = '已停止；保留最后发送的参数'): void {
    this.finish('stopped', reason)
  }

  private evaluate(now: number): number | undefined {
    const perTarget = this.config.targets.map((_, index) =>
      this.samples.map((sample) => sample.distances[index]),
    )
    const distances = perTarget.map((values) => median(values))
    const spreads = perTarget.map((values) => Math.max(...values) - Math.min(...values))
    this.samples = []
    this.progress.sampleCount = 0
    if (spreads.some((spread) => spread > this.config.maxSpreadM + EPSILON)) {
      this.invalidate('测距波动过大，重新采样', now)
      return
    }
    this.progress.distances = distances
    this.progress.spreads = spreads
    const errorsCm = distances.map(
      (measured, index) => (measured - this.config.targets[index].distance) * 100,
    )
    const tooFarList = errorsCm.map(
      (error, index) => error > this.config.targets[index].biasMaxM * 100 + EPSILON,
    )
    const tooNearList = errorsCm.map(
      (error, index) => error < this.config.targets[index].biasMinM * 100 - EPSILON,
    )
    const accepted = !tooFarList.some(Boolean) && !tooNearList.some(Boolean)
    const offset = this.progress.offset!
    const previous = this.progress.history.at(-1)
    // 窗口阶段以评估时刻为准：verifying=true 说明本窗是复验窗，否则是初验采样窗
    const isVerifyWindow = this.verifying
    this.progress.history.push({
      offset,
      distances,
      errorsCm,
      accepted,
      verification: isVerifyWindow,
    })
    if (previous && offset !== previous.offset) {
      const sign = Math.sign(offset - previous.offset)
      const diverged = distances.some(
        (measured, index) =>
          sign * (measured - previous.distances[index]) < -this.config.maxSpreadM,
      )
      if (diverged) {
        this.fail('测距变化与预期调整方向相反，请检查目标及参数定义')
        return
      }
    }
    if (accepted) {
      if (this.verifying) this.finish('succeeded', '所有目标距离均通过独立窗口复验；标定参数已保持')
      else {
        this.verifying = true
        this.progress.phase = 'verifying'
        this.progress.reason = '所有目标距离已合格，保持参数并独立复验'
      }
      return
    }
    this.verifying = false
    const tooFar = tooFarList.some(Boolean)
    const tooNear = tooNearList.some(Boolean)
    if (tooFar && tooNear) {
      this.fail('部分目标偏远而部分偏近，单一 OFFSET 无共同单调解')
      return
    }
    if (this.progress.writeCount >= this.config.maxWrites) {
      this.fail('达到最大参数写入次数，未满足全部目标的容差')
      return
    }
    const driver = errorsCm.reduce(
      (worst, error, index) => {
        const target = this.config.targets[index]
        const tolerance = (error >= 0 ? target.biasMaxM : -target.biasMinM) * 100
        const score = Math.abs(error) / Math.max(tolerance, EPSILON)
        return score > worst.score ? { index, score } : worst
      },
      { index: 0, score: -1 },
    ).index
    const correction = offsetCorrectionDeg(
      this.config.height,
      distances[driver],
      this.config.targets[driver].distance,
    )
    const candidate = Number(
      Math.max(this.config.minOffset, Math.min(this.config.maxOffset, offset + correction)).toFixed(
        3,
      ),
    )
    if (
      Math.abs(candidate - offset) < OFFSET_RESOLUTION_DEG - EPSILON ||
      this.progress.history.some((entry) => Math.abs(entry.offset - candidate) < EPSILON)
    ) {
      this.fail('达到 OFFSET 安全边界或参数分辨率，未进入容差')
      return
    }
    this.pending = candidate
    this.progress.phase = 'writing'
    this.progress.reason = `按实测偏差修正 OFFSET ${correction >= 0 ? '+' : ''}${correction.toFixed(3)}°`
    return candidate
  }

  private finish(phase: 'failed' | 'stopped' | 'succeeded', reason: string): void {
    this.progress.phase = phase
    this.progress.reason = reason
    // 保留待写 offset：迟到的成功写入只更新最终参数，不恢复标定。
    this.samples = []
    this.verifying = false
    this.interruptionStreak = 0
    this.progress.sampleCount = 0
  }
}
