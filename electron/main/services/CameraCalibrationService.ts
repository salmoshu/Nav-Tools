import {
  CameraCalibration,
  filterCalibrationTargets,
} from '../../../src/core/camera/CameraCalibration'
import { InssegParser } from '../../../src/core/camera/InssegParser'
import {
  createCalibrationSnapshot,
  isCalibrationRunning,
  type CameraCalibrationConfig,
  type CameraCalibrationRecovery,
  type CameraCalibrationSnapshot,
} from '../../../src/core/camera/CameraCalibrationTypes'
import type {
  CameraMeasurementAccess,
  CameraMeasurementTeardown,
} from './CameraSshMeasurementChannel'

type Endpoint = { host: string; port: number }

export class CalibrationTargetCountError extends Error {
  public constructor(
    public readonly inRange: number,
    public readonly expected: number,
  ) {
    super(`角度范围内有 ${inRange} 个目标，与配置的 ${expected} 个目标不符`)
  }
}

export interface CameraCalibrationHost {
  now(): number
  tcpTarget(): Endpoint | undefined
  writeParams(content: string): Promise<void>
  /** 建立 SSH 测量通道，INSSEG 文本流经 onText 到达 receive() */
  startMeasurement(access: CameraMeasurementAccess): Promise<void>
  /** 拆除测量通道并核实现场（无 strace 残留、TracerPid 归零） */
  stopMeasurement(): Promise<CameraMeasurementTeardown>
  /** 标定开关 set_calibParam：1 = 串口全量上报，0 = 跟随 + ≤1.5 m 过滤（重启归 0）；固件不支持时缺省 */
  writeCalibSwitch?(enabled: boolean): Promise<void>
  /** 测试可注入等待器；生产环境缺省使用 setTimeout */
  wait?(ms: number): Promise<void>
}

export class CameraCalibrationService {
  private state = createCalibrationSnapshot()
  private readonly parser = new InssegParser()
  private engine: CameraCalibration | undefined
  private owner: number | undefined
  private observationLeases = 0
  private observationStart: Promise<CameraCalibrationSnapshot> | undefined
  private observationRevision = 0
  private teardown?: Promise<void>
  private lastFrameAt = -Infinity
  private previewTimer?: ReturnType<typeof setTimeout>
  private totals: NonNullable<CameraCalibrationSnapshot['measurementTotals']> = {}
  private rawBuffer = ''
  private writing = false
  private manualWrites = 0
  private finalizing = false
  private finalized = false
  private calibSwitchOn = false
  private publish: (state: CameraCalibrationSnapshot) => void = () => undefined

  public constructor(private readonly host: CameraCalibrationHost) {}

  public configure(publish: (state: CameraCalibrationSnapshot) => void): void {
    this.publish = publish
  }

  public snapshot(): CameraCalibrationSnapshot {
    return {
      ...structuredClone(this.state),
      ...this.engine?.snapshot(),
      busy: this.writing || this.manualWrites > 0,
    }
  }

  public async manual<T>(action: () => Promise<T>): Promise<T> {
    if (this.writing || isCalibrationRunning(this.snapshot().phase))
      throw new Error('自动标定占用控制通道，请先停止标定')
    this.manualWrites++
    this.emit()
    try {
      return await action()
    } finally {
      this.manualWrites--
      this.emit()
    }
  }

  /** 共享一份人物信息观测；全量上报在首次观测时开启，最后一个观测方关闭时恢复 */
  public async observe(
    owner: number,
    access: CameraMeasurementAccess,
  ): Promise<CameraCalibrationSnapshot> {
    if (this.owner !== undefined && this.owner !== owner) throw new Error('另一窗口正在观测或标定')
    if (this.observationStart) {
      this.observationLeases++
      return this.observationStart
    }
    // 订阅仍在不代表采样仍在：设备端 timeout/SSH 故障后必须重建通道。
    if (
      this.state.observing &&
      (this.state.ssh?.state === 'connecting' || this.state.ssh?.state === 'streaming')
    ) {
      this.observationLeases++
      return this.emit()
    }
    if (this.writing || this.manualWrites || isCalibrationRunning(this.snapshot().phase))
      throw new Error('请先停止标定并等待发送结束')
    this.owner = owner
    this.observationLeases = (this.state.observing ? this.observationLeases : 0) + 1
    const revision = ++this.observationRevision
    const task = this.observeInternal(access, revision)
    this.observationStart = task
    try {
      return await task
    } finally {
      if (this.observationStart === task) this.observationStart = undefined
    }
  }

  public async reconnect(
    owner: number,
    access: CameraMeasurementAccess,
  ): Promise<CameraCalibrationSnapshot> {
    if (this.owner !== undefined && this.owner !== owner) throw new Error('另一窗口正在观测或标定')
    if (this.writing || this.manualWrites || isCalibrationRunning(this.snapshot().phase))
      throw new Error('请先停止标定并等待发送结束')
    const revision = ++this.observationRevision
    this.owner = owner
    const leases = this.observationLeases
    const pending = this.observationStart
    await this.host.stopMeasurement().catch(() => undefined)
    if (pending) await pending.catch(() => undefined)
    if (revision !== this.observationRevision || this.owner !== owner)
      throw new Error('观测重连已取消')
    this.state.observing = true
    if (this.state.ssh) this.state.ssh = { ...this.state.ssh, state: 'stopped' }
    await this.observe(owner, access)
    if (this.owner !== owner || this.observationRevision !== revision + 1)
      throw new Error('观测重连已取消')
    this.observationLeases = Math.max(1, leases)
    return this.emit()
  }

  private async observeInternal(
    access: CameraMeasurementAccess,
    revision: number,
  ): Promise<CameraCalibrationSnapshot> {
    if (this.teardown) {
      await this.teardown
      if (revision !== this.observationRevision) return this.emit()
    }
    this.engine = undefined
    this.finalized = false
    this.finalizing = false
    this.calibSwitchOn = false
    this.parser.reset()
    this.rawBuffer = ''
    this.totals = {}
    this.lastFrameAt = -Infinity
    this.state = {
      ...createCalibrationSnapshot(),
      observing: true,
      ssh: {
        host: access.host,
        port: access.port,
        username: access.username,
        state: 'connecting',
        detail: '正在建立测量通道',
      },
      phase: 'observing',
      reason: '全量上报人物信息，不写标定参数',
    }
    this.emit()
    try {
      // 防陈旧通道:上一轮 close/finalize 未及拆除时先补拆(通道空闲时为瞬时空操作)
      await this.host.stopMeasurement().catch(() => undefined)
      if (revision !== this.observationRevision) return this.emit()
      await this.host.startMeasurement(access)
      // 先让人物信息观测运行 3 秒，再开启固件全量上报；等待期间关闭/重连会取消本次写入。
      await (this.host.wait?.(3000) ?? new Promise<void>((resolve) => setTimeout(resolve, 3000)))
      if (revision !== this.observationRevision) return this.emit()
      if (this.host.writeCalibSwitch) {
        this.ensureControlLink()
        this.writing = true
        this.emit()
        try {
          await this.sendCalibSwitch(true)
          this.calibSwitchOn = true
        } catch (error) {
          throw new Error(`人物信息全量上报开启失败：${errorMessage(error)}`)
        } finally {
          this.writing = false
          this.emit()
        }
      }
    } catch (error) {
      if (revision !== this.observationRevision) return this.emit()
      this.state.observing = false
      this.state.ssh = { ...this.state.ssh!, state: 'error', detail: errorMessage(error) }
      this.owner = undefined
      this.observationLeases = 0
      this.state.phase = 'stopped'
      this.state.reason = '观测开启失败'
      await this.resetSwitchQuietly()
      // 新流程先建立测量再延迟写开关；任何后续失败都不能遗留 SSH 采样进程。
      await this.host.stopMeasurement().catch(() => undefined)
      this.emit()
      throw error
    }
    return this.emit()
  }

  public start(owner: number, config: CameraCalibrationConfig): Promise<CameraCalibrationSnapshot> {
    return this.startInternal(owner, config)
  }

  private async startInternal(
    owner: number,
    config: CameraCalibrationConfig,
  ): Promise<CameraCalibrationSnapshot> {
    this.requireOwner(owner)
    if (this.writing || this.manualWrites || isCalibrationRunning(this.snapshot().phase))
      throw new Error('控制通道忙')
    if (!this.state.observing || this.host.now() - this.lastFrameAt > 1500)
      throw new Error('请先取得实时 INSSEG 数据')
    if (!this.host.tcpTarget())
      throw new Error('相机控制连接已断开，请检查工具栏数据接入的 TCP 连接')
    // 先校验配置合法性，再开启标定开关或写入任何参数。
    const engine = new CameraCalibration(config, this.host.now())

    // 观测通常已经开启全量上报；兼容未提供开关写入的旧观测通道。
    if (this.host.writeCalibSwitch && !this.calibSwitchOn) {
      this.writing = true
      this.emit()
      try {
        await this.sendCalibSwitch(true)
        this.calibSwitchOn = true
      } catch (error) {
        throw new Error(`标定开关开启失败，未启动标定：${errorMessage(error)}`)
      } finally {
        this.writing = false
        this.emit()
      }
    }

    // 等待开关生效后的新一帧再做人数核对（INSSEG 约 47 Hz，正常几十毫秒内到达）
    if (this.calibSwitchOn) await this.waitForFreshFrame(2000)

    const last = this.state.lastFrame
    const eligibleCount = last ? filterCalibrationTargets(last.targets, config).length : 0
    if (!last || eligibleCount !== config.targets.length) {
      throw new CalibrationTargetCountError(eligibleCount, config.targets.length)
    }
    this.state.config = { ...config }

    // 表单即真值：启动时把表单参数整组下发作为搜索基线（不回读核对），
    // 随后等待 settle 时长，让设备应用参数并重建 INSSEG 流，再开始采样
    const baseline = `${config.height},${config.fov},${config.initialOffset}`
    this.ensureControlLink()
    this.writing = true
    this.state.originalParams = baseline
    this.state.lastSentParams = baseline
    this.emit()
    try {
      await this.writeWithTimeout(baseline)
      await new Promise((resolve) => setTimeout(resolve, Math.max(500, config.settleMs)))
    } catch (error) {
      throw new Error(`基线参数下发失败，未启动标定：${errorMessage(error)}`)
    } finally {
      this.writing = false
      this.emit()
    }

    this.engine = engine
    this.parser.reset()
    this.finalized = false
    this.finalizing = false
    return this.emit()
  }

  public receive(data: string): void {
    if (!this.state.observing) return
    this.rawBuffer = (this.rawBuffer + data).slice(-32768)
    const lines = this.rawBuffer.split('\n')
    this.rawBuffer = lines.pop() ?? ''
    const results = this.parser.push(data)
    if (!results.length) return
    const raw = lines.filter((line) => line.startsWith('$ESTAR,INSSEG,'))
    if (raw.length) this.state.rawLines = [...this.state.rawLines, ...raw].slice(-20)
    const previousPhase = this.engine?.phase
    let candidate: number | undefined
    for (const result of results) {
      if (result.type === 'error') {
        this.state.invalidFrames++
        this.state.reason = result.message
        this.engine?.invalidate(result.message, this.host.now())
        candidate = undefined
        continue
      }
      this.state.validFrames++
      const previous = this.state.lastFrame
      const { timestamp, index, pictureIndex, targets } = result.frame
      if (!targets.length) this.totals = {}
      if (
        previous?.index !== index ||
        previous.pictureIndex !== pictureIndex ||
        previous.timestamp !== timestamp
      ) {
        for (const { trackId, distance, azimuth } of targets) {
          const sum = (this.totals[trackId] ??= { distance: 0, azimuth: 0, count: 0 })
          sum.distance += distance
          sum.azimuth += azimuth
          sum.count++
        }
      }
      this.state.lastFrame = result.frame
      this.state.reportedCount = result.frame.targets.length
      this.lastFrameAt = this.host.now()
      const next = this.engine?.push(result.frame, this.host.now())
      if (next !== undefined) candidate = next
      if (this.engine?.phase !== 'writing') candidate = undefined
    }
    if (candidate !== undefined && !this.writing) {
      void this.sendCandidate(candidate)
    } else if (this.engine?.phase !== previousPhase) {
      this.emit()
    } else if (!this.previewTimer) {
      // Coalesce only display snapshots, after parsing, validation and calibration.
      this.previewTimer = setTimeout(() => this.emit(), 100)
    }
  }

  public tick(): void {
    if (this.engine && isCalibrationRunning(this.engine.phase)) {
      const phase = this.engine.phase
      try {
        this.ensureControlLink()
      } catch (error) {
        this.engine.fail(String(error))
      }
      this.engine.tick(this.host.now())
      if (phase !== this.engine.phase) this.emit()
      return
    }
    if (this.engine && !this.finalized && !this.finalizing) void this.finalize()
  }

  public stop(reason = '已停止；保留最后发送的参数'): CameraCalibrationSnapshot {
    if (this.engine && isCalibrationRunning(this.engine.phase)) this.engine.stop(reason)
    this.emit()
    if (this.engine && !this.finalized && !this.finalizing) void this.finalize()
    return this.snapshot()
  }

  public close(owner?: number, force = false): CameraCalibrationSnapshot {
    if (owner !== undefined && owner !== this.owner) return this.snapshot()
    if (this.observationStart) {
      if (!force && this.observationLeases > 1) {
        this.observationLeases--
        return this.emit()
      }
      this.observationLeases = 0
      // 作废仍在 3 秒等待中的旧观测，避免关闭后迟到发送 set_calibParam=1。
      ++this.observationRevision
      const pending = this.observationStart
      const cleanup = () => {
        if (this.observationLeases === 0) this.close(owner, true)
      }
      void pending.then(cleanup, cleanup)
      return this.snapshot()
    }
    if (!force && owner !== undefined && this.observationLeases > 1) {
      this.observationLeases--
      return this.emit()
    }
    this.observationLeases = 0
    ++this.observationRevision
    this.stop('观测已结束；清理测量通道')
    this.state.observing = false
    this.owner = undefined
    this.parser.reset()
    if (!this.engine) {
      this.state.phase = 'stopped'
      this.state.reason = '已结束观测订阅'
    }
    this.emit()
    if (!this.finalizing && !this.teardown) {
      const cleanup =
        this.engine && !this.finalized ? this.finalizeThenTeardown() : this.teardownChannelQuietly()
      this.teardown = cleanup
      const done = () => {
        if (this.teardown === cleanup) this.teardown = undefined
      }
      void cleanup.then(done, done)
    }
    return this.snapshot()
  }

  /** 窗口关闭/人为停止观测：保留最后参数 → 拆除测量通道并核实现场 */
  private async finalizeThenTeardown(): Promise<void> {
    await this.finalize()
    await this.teardownChannelQuietly()
  }

  /** 最后一个观测方退出时恢复普通上报，并拆除测量通道 */
  private async teardownChannelQuietly(): Promise<void> {
    try {
      let calibSwitchRestored: boolean | undefined
      if (this.calibSwitchOn && this.host.writeCalibSwitch) {
        calibSwitchRestored = await this.resetSwitchQuietly()
      }
      const teardown = await this.host.stopMeasurement()
      if (this.state.ssh) {
        this.state.ssh = {
          ...this.state.ssh,
          state: 'stopped',
          detail:
            teardown.straceCleared && teardown.tracerPidZero
              ? '通道已拆除'
              : `通道拆除核查异常: TracerPid=${teardown.tracerPid}`,
        }
      }
      const base = this.state.recovery
      this.state.recovery = {
        straceCleared: teardown.straceCleared,
        tracerPidZero: teardown.tracerPidZero,
        paramsVerified: base?.paramsVerified ?? false,
        restored: base?.restored ?? false,
        expected: base?.expected ?? '',
        readback: base?.readback ?? '',
        detail:
          teardown.straceCleared && teardown.tracerPidZero
            ? (base?.detail ?? '观测已停止，现场已核查')
            : `观测已停止；设备侧核查异常: TracerPid=${teardown.tracerPid}`,
        pendingChecks: false,
        ...(calibSwitchRestored === undefined ? {} : { calibSwitchRestored }),
      }
      this.emit()
    } catch {
      /* 拆除失败不阻塞, 设备端 timeout 兜底 */
    }
  }

  /** 控制链路断开/更换时调用：停止标定并保留最后参数，观测（SSH 测量通道）保持运行 */
  public stopForControlLinkChange(reason: string): CameraCalibrationSnapshot {
    this.stop(reason)
    this.state.reason = reason
    this.emit()
    return this.snapshot()
  }

  /** 测量通道状态回报（来自 SSH 通道回调） */
  public measurementState(state: 'connecting' | 'streaming' | 'stopped', detail: string): void {
    if (!this.state.ssh) return
    this.state.ssh = { ...this.state.ssh, state, detail }
    this.emit()
  }

  /** 测量通道故障：快速失败并进入自动恢复 */
  public measurementFailed(message: string): void {
    if (!this.state.ssh) return
    this.state.ssh = { ...this.state.ssh, state: 'error', detail: message }
    this.engine?.fail(`测量通道故障：${message}`)
    this.emit()
    if (
      this.engine &&
      !isCalibrationRunning(this.engine.phase) &&
      !this.finalized &&
      !this.finalizing
    ) {
      void this.finalize()
    }
  }

  public async restore(owner: number): Promise<CameraCalibrationSnapshot> {
    this.requireOwner(owner)
    if (this.writing || this.manualWrites || isCalibrationRunning(this.snapshot().phase))
      throw new Error('请先停止标定并等待发送结束')
    if (!this.state.originalParams) throw new Error('没有可恢复的标定前参数')
    await this.restoreOriginalParams()
    this.state.recovery = {
      straceCleared: this.state.recovery?.straceCleared ?? true,
      tracerPidZero: this.state.recovery?.tracerPidZero ?? true,
      paramsVerified: true,
      restored: true,
      expected: this.state.originalParams,
      readback: '',
      detail: '已发送恢复参数（未做回读核对，请人工核实）',
      pendingChecks: this.state.recovery?.pendingChecks ?? true,
    }
    this.emit()
    return this.snapshot()
  }

  /** 标定结束后保留最后发送的参数；只有手动 Reset 才回写表单基线 */
  private async finalize(): Promise<void> {
    const engine = this.engine
    if (!engine || this.finalizing) return
    this.finalizing = true
    const phase = engine.phase
    // 观测持续运行(测量通道不拆除): strace 现场核查延后到「停止观测」时执行
    const recovery: CameraCalibrationRecovery = {
      straceCleared: true,
      tracerPidZero: true,
      paramsVerified: true,
      restored: false,
      expected: this.state.originalParams ?? '',
      readback: '',
      detail:
        phase === 'succeeded'
          ? '标定成功，标定参数已保持'
          : '已保留最后发送的参数（未做回读核对，请人工核实）',
      pendingChecks: true,
    }

    this.state.recovery = recovery
    this.finalized = true
    this.finalizing = false
    this.emit()
  }

  private async restoreOriginalParams(): Promise<void> {
    const content = this.state.originalParams
    if (!content) throw new Error('没有可恢复的原始参数')
    this.ensureControlLink()
    this.writing = true
    this.state.lastSentParams = content
    this.emit()
    try {
      await this.writeWithTimeout(content)
    } finally {
      this.writing = false
      this.emit()
    }
  }

  private async sendCandidate(offset: number): Promise<void> {
    const engine = this.engine
    const config = this.state.config
    if (!engine || !config || this.writing || this.manualWrites || engine.phase !== 'writing')
      return
    this.writing = true
    const content = `${config.height},${config.fov},${offset}`
    try {
      this.ensureControlLink()
      this.state.lastSentParams = content
      this.emit()
      await this.writeWithTimeout(content)
      const phase = engine.phase
      engine.written(offset, this.host.now())
      if (phase !== 'writing' && isCalibrationRunning(phase)) {
        engine.fail('发送期间观测失效，参数可能已改变，请核实后重新开始')
      }
    } catch (error) {
      engine.fail(`参数发送失败，停止自动写入：${errorMessage(error)}`)
    } finally {
      this.writing = false
      this.emit()
    }
  }

  private async writeWithTimeout(content: string): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        this.host.writeParams(content),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () => reject(new Error('发送等待超过 5 秒；不能确定设备是否已应用')),
            5000,
          )
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** 标定开关写入（set_calibParam 1/0），与参数写入同样的 5 秒超时兜底 */
  private async sendCalibSwitch(enabled: boolean): Promise<void> {
    const write = this.host.writeCalibSwitch
    if (!write) return
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        write.call(this.host, enabled),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error('标定开关命令等待超过 5 秒')), 5000)
        }),
      ])
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /** 等待开关生效后的新一帧 INSSEG（47 Hz 流，正常几十毫秒内到达） */
  private async waitForFreshFrame(timeoutMs: number): Promise<void> {
    const startedAt = this.host.now()
    const baseline = this.lastFrameAt
    while (this.host.now() - startedAt < timeoutMs) {
      if (this.lastFrameAt > baseline) return
      await new Promise((resolve) => setTimeout(resolve, 50))
    }
    throw new Error('开启标定开关后未取得新的 INSSEG 数据，请检查测量通道')
  }

  /** 恢复普通上报；设备重启后也会默认归 0，因此清理失败不阻塞通道拆除 */
  private async resetSwitchQuietly(): Promise<boolean> {
    if (!this.host.writeCalibSwitch || !this.calibSwitchOn) return true
    try {
      await this.sendCalibSwitch(false)
      this.calibSwitchOn = false
      return true
    } catch {
      return false
    }
  }

  private ensureControlLink(): void {
    if (!this.host.tcpTarget()) throw new Error('相机控制连接已断开或改变')
  }

  private requireOwner(owner: number): void {
    if (this.owner !== owner) throw new Error('请在启动观测的窗口操作')
  }

  private emit(): CameraCalibrationSnapshot {
    clearTimeout(this.previewTimer)
    this.previewTimer = undefined
    const state = this.snapshot()
    if (state.observing && Object.keys(this.totals).length) state.measurementTotals = this.totals
    this.totals = {}
    this.publish(state)
    return state
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
