import { describe, expect, it, vi } from 'vitest'
import { CameraCalibrationService } from '../../electron/main/services/CameraCalibrationService'
import type {
  CameraMeasurementAccess,
  CameraMeasurementTeardown,
} from '../../electron/main/services/CameraSshMeasurementChannel'
import type { CameraCalibrationHost } from '../../electron/main/services/CameraCalibrationService'
import type { CameraCalibrationConfig } from '../../src/core/camera/CameraCalibrationTypes'

class FakeHost implements Partial<CameraCalibrationHost> {
  public channelOpen = false
  public startCalls = 0
  public stopCalls = 0
  public writes: string[] = []
  public calibWrites: boolean[] = []
  public waits: number[] = []
  public sequence: string[] = []
  public failWrites = false
  public failCalibSwitch = false
  public onMeasurementStart?: () => void
  public device = { version: 'test', height: 0.55, fov: 1.087, thetaOffset: -21.5, raw: 'test' }
  private ticks = 0

  public now(): number {
    this.ticks += 100
    return this.ticks
  }

  public tcpTarget(): { host: string; port: number } | undefined {
    return { host: '192.168.3.14', port: 8080 }
  }

  /** 模拟设备：set_params 后内存参数随之更新（fov 在设备侧为弧度） */
  public async writeParams(content: string): Promise<void> {
    if (this.failWrites) throw new Error('模拟写入失败')
    this.writes.push(content)
    const [height, fovDeg, offset] = content.split(',').map(Number)
    this.device = {
      ...this.device,
      height,
      thetaOffset: offset,
      fov: (fovDeg * Math.PI) / 180,
      raw: `test, ${height},${(fovDeg * Math.PI) / 180},${offset}`,
    }
  }

  /** 模拟设备：set_calibParam 开关写入 */
  public async writeCalibSwitch(enabled: boolean): Promise<void> {
    if (this.failCalibSwitch) throw new Error('模拟开关写入失败')
    this.calibWrites.push(enabled)
    this.sequence.push(`calib:${enabled}`)
  }

  public async wait(ms: number): Promise<void> {
    this.waits.push(ms)
    this.sequence.push(`wait:${ms}`)
  }

  public async readbackParams() {
    return { ...this.device }
  }

  public async startMeasurement(_access: CameraMeasurementAccess): Promise<void> {
    if (this.channelOpen) throw new Error('测量通道已存在，请先停止')
    this.channelOpen = true
    this.startCalls++
    this.sequence.push('start')
    this.onMeasurementStart?.()
  }

  public async stopMeasurement(): Promise<CameraMeasurementTeardown> {
    this.channelOpen = false
    this.stopCalls++
    return { straceCleared: true, tracerPidZero: true, tracerPid: '0', detail: '' }
  }
}

const ACCESS: CameraMeasurementAccess = {
  host: '192.168.3.14',
  port: 22,
  username: 'root',
  password: 'x',
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

describe('CameraCalibrationService 观测生命周期', () => {
  it('人物信息观测启动 3 秒后才开启全量上报', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)

    await service.observe(1, ACCESS)

    expect(host.waits).toEqual([3000])
    expect(host.sequence).toEqual(['start', 'wait:3000', 'calib:true'])
  })

  it('3 秒等待期间关闭观测会取消尚未发送的开关命令', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    let releaseWait: (() => void) | undefined
    host.wait = () =>
      new Promise<void>((resolve) => {
        releaseWait = resolve
      })

    const observing = service.observe(1, ACCESS)
    await flushMicrotasks()
    expect(host.calibWrites).toEqual([])
    service.close(1)
    releaseWait?.()
    await observing
    await flushMicrotasks()

    expect(host.calibWrites).toEqual([])
    expect(host.channelOpen).toBe(false)
  })

  it.each(['error', 'stopped'] as const)('测量通道 %s 后再次连接会重新启动采样', async (state) => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    host.onMeasurementStart = () => service.measurementState('streaming', '正在采样')

    await service.observe(1, ACCESS)
    service.measurementState('stopped', '采样已结束')
    if (state === 'error') service.measurementFailed('采样进程提前退出')

    const reconnected = await service.observe(1, ACCESS)
    expect(host.startCalls).toBe(2)
    expect(reconnected.ssh?.state).toBe('streaming')
    service.receive(TWO_PEOPLE)
    expect(service.snapshot().validFrames).toBe(1)
  })

  it('关闭观测后迟到的重连回调不能重新开启采样', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    await service.observe(1, ACCESS)
    const stop = host.stopMeasurement.bind(host)
    let resume!: () => void
    vi.spyOn(host, 'stopMeasurement').mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        resume = resolve
      })
      return stop()
    })
    const reconnecting = expect(service.reconnect(1, ACCESS)).rejects.toThrow('已取消')
    service.close(1, true)
    resume()
    await reconnecting
    await flushMicrotasks()
    expect(host.startCalls).toBe(1)
    expect(host.channelOpen).toBe(false)
    expect(service.snapshot().observing).toBe(false)
  })

  it('旧观测通道延迟拆除时，新窗口等待拆除完成再开启', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    await service.observe(1, ACCESS)
    const stop = host.stopMeasurement.bind(host)
    let resume!: () => void
    vi.spyOn(host, 'stopMeasurement').mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        resume = resolve
      })
      return stop()
    })
    service.close(1, true)
    const next = service.observe(2, ACCESS)
    await flushMicrotasks()
    expect(host.startCalls).toBe(1)
    resume()
    await next
    expect(host.startCalls).toBe(2)
    expect(host.channelOpen).toBe(true)
    service.close(2, true)
    await flushMicrotasks()
  })

  it('强制重连终止旧连接尝试并保留共享观测租约', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    let releaseFirstStart: (() => void) | undefined
    host.onMeasurementStart = () => {
      if (host.startCalls !== 1) return
      return new Promise<void>((resolve) => {
        releaseFirstStart = resolve
      })
    }

    const first = service.observe(1, ACCESS)
    await flushMicrotasks()
    const reconnected = service.reconnect(1, ACCESS)
    await flushMicrotasks()
    expect(host.stopCalls).toBeGreaterThan(0)
    releaseFirstStart?.()
    await first
    await reconnected
    expect(host.startCalls).toBe(2)
    expect(service.snapshot().observing).toBe(true)

    service.close(1)
    await flushMicrotasks()
    expect(host.channelOpen).toBe(false)
  })

  it('重连共享测量通道后保留已有观测订阅，最后一方退出才拆除', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    host.onMeasurementStart = () => service.measurementState('streaming', '正在采样')

    await service.observe(1, ACCESS) // 视频
    await service.observe(1, ACCESS) // 标定
    service.measurementState('stopped', '采样已结束')
    service.measurementFailed('采样已达到时限')

    await service.observe(1, ACCESS) // 数据源中点击重连
    expect(host.startCalls).toBe(2)
    service.close(1)
    service.close(1)
    await flushMicrotasks()
    expect(host.channelOpen).toBe(true)

    service.close(1)
    await flushMicrotasks()
    expect(host.channelOpen).toBe(false)
    expect(host.calibWrites).toEqual([true, true, false])
  })

  it('停止观测后可以立即重新观测(纯观测路径必须拆除测量通道)', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)

    await service.observe(1, ACCESS)
    expect(host.channelOpen).toBe(true)

    service.close(1)
    await flushMicrotasks()
    expect(host.channelOpen).toBe(false)

    await expect(service.observe(1, ACCESS)).resolves.toBeDefined()
    expect(host.startCalls).toBe(2)
  })

  it('观测前置拆除能清理陈旧通道(即使上一轮未正常关闭)', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    host.channelOpen = true // 模拟遗留的陈旧通道

    await expect(service.observe(1, ACCESS)).resolves.toBeDefined()
    expect(host.startCalls).toBe(1)
    expect(host.channelOpen).toBe(true)
  })

  it('窗口关闭会释放观测权, 其他窗口随后可观测', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)

    await service.observe(1, ACCESS)
    service.close(1)
    await flushMicrotasks()

    await expect(service.observe(2, ACCESS)).resolves.toBeDefined()
  })

  it('视频和标定共享观测, 最后一个观测方退出才拆除通道并恢复开关', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)

    await service.observe(1, ACCESS)
    await service.observe(1, ACCESS)
    expect(host.startCalls).toBe(1)
    expect(host.calibWrites).toEqual([true])

    service.close(1)
    await flushMicrotasks()
    expect(host.channelOpen).toBe(true)
    expect(host.calibWrites).toEqual([true])

    service.close(1)
    await flushMicrotasks()
    expect(host.channelOpen).toBe(false)
    expect(host.calibWrites).toEqual([true, false])
  })
})

// ---- 启动基线直发（表单即真值，不回读） + 标定开关 ----
function sentence(payload: string): string {
  let checksum = 0
  for (const char of payload) checksum ^= char.charCodeAt(0)
  return `$${payload}*${checksum.toString(16).padStart(2, '0')}
`
}

const TWO_PEOPLE = sentence(
  'ESTAR,INSSEG,240601.120000.123,1,42,2,0,10,10,20,100,200,1.260,-5.000,0,11,200,20,300,200,2.030,5.000',
)

function frameWithOptionalDistractor(index: number, distractorAzimuth?: number): string {
  const targets = ['0,10,10,20,100,200,1.260,-20.000', '0,11,200,20,300,200,2.030,20.000']
  if (distractorAzimuth !== undefined) {
    targets.push(`0,12,400,-5,500,200,3.000,${distractorAzimuth}`)
  }
  return sentence(
    `ESTAR,INSSEG,240601.120000.124,${index},43,${targets.length},${targets.join(',')}`,
  )
}

function farFrame(index: number): string {
  return sentence(
    `ESTAR,INSSEG,240601.120000.123,${index},42,2,0,10,10,20,100,200,1.300,-5.000,0,11,200,20,300,200,2.100,5.000`,
  )
}

function calConfig(overrides: Partial<CameraCalibrationConfig> = {}): CameraCalibrationConfig {
  return {
    height: 0.55,
    fov: 62.292,
    initialOffset: -21.5,
    minOffset: -25,
    maxOffset: -18,
    targets: [
      { distance: 1.2, biasMinM: 0.02, biasMaxM: 0.06, azimuthMinDeg: -180, azimuthMaxDeg: 180 },
      { distance: 2, biasMinM: 0.02, biasMaxM: 0.06, azimuthMinDeg: -180, azimuthMaxDeg: 180 },
    ],
    personClassId: 0,
    sampleCount: 3,
    windowMs: 200,
    maxSpreadM: 0.04,
    settleMs: 500,
    staleMs: 1000,
    maxWrites: 12,
    maxDurationMs: 120000,
    ...overrides,
  }
}

describe('CameraCalibrationService 启动基线直发', () => {
  async function readyToStart(host: FakeHost): Promise<CameraCalibrationService> {
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    await service.observe(1, ACCESS)
    service.receive(TWO_PEOPLE)
    return service
  }

  /** 启动期间补一帧：开关开启后服务会等待新鲜帧再做人数核对 */
  async function startWithFreshFrame(
    service: CameraCalibrationService,
    config: CameraCalibrationConfig = calConfig(),
  ): Promise<ReturnType<typeof service.start>> {
    const promise = service.start(1, config)
    await flushMicrotasks()
    service.receive(TWO_PEOPLE)
    return promise
  }

  it('启动时把表单参数整组下发作为搜索基线', async () => {
    const host = new FakeHost()
    const service = await readyToStart(host)
    const state = await startWithFreshFrame(service)
    expect(state.phase).toBe('sampling')
    expect(host.writes).toEqual(['0.55,62.292,-21.5'])
    expect(host.device.thetaOffset).toBe(-21.5)
    expect(state.originalParams).toBe('0.55,62.292,-21.5')
    expect(state.lastSentParams).toBe('0.55,62.292,-21.5')
  })

  it('基线写入失败时拒绝启动并保持观测', async () => {
    const host = new FakeHost()
    host.failWrites = true
    const service = await readyToStart(host)
    await expect(startWithFreshFrame(service)).rejects.toThrow(/基线参数下发失败/)
    expect(service.snapshot().phase).toBe('observing')
    expect(host.writes).toEqual([])
  })

  it('范围外人员出现或消失时，正常启动、采样并通过复验', async () => {
    const host = new FakeHost()
    const service = await readyToStart(host)
    const base = calConfig()
    const filteredConfig = calConfig({
      targets: [
        { ...base.targets[0], azimuthMinDeg: -20, azimuthMaxDeg: 0 },
        { ...base.targets[1], azimuthMinDeg: 0, azimuthMaxDeg: 20 },
      ],
    })
    const promise = service.start(1, filteredConfig)
    await flushMicrotasks()
    service.receive(frameWithOptionalDistractor(2, 20.1))
    const state = await promise
    expect(state.phase).toBe('sampling')
    expect(state.lastFrame?.targets).toHaveLength(3)
    expect(
      state.config?.targets.map((target) => [target.azimuthMinDeg, target.azimuthMaxDeg]),
    ).toEqual([
      [-20, 0],
      [0, 20],
    ])

    service.receive(frameWithOptionalDistractor(3, -20.1))
    service.receive(frameWithOptionalDistractor(4))
    service.receive(frameWithOptionalDistractor(5, 20.1))
    expect(service.snapshot().phase).toBe('verifying')
    service.receive(frameWithOptionalDistractor(6))
    service.receive(frameWithOptionalDistractor(7, -20.1))
    service.receive(frameWithOptionalDistractor(8))

    expect(service.snapshot()).toMatchObject({
      phase: 'succeeded',
      invalidFrames: 0,
      history: [
        { distances: [1.26, 2.03], accepted: true, verification: false },
        { distances: [1.26, 2.03], accepted: true, verification: true },
      ],
    })
    expect(host.writes).toEqual(['0.55,62.292,-21.5'])
  })

  it('启动包含 settle 等待, 让设备应用参数后再开始采样', async () => {
    const host = new FakeHost()
    const service = await readyToStart(host)
    const started = Date.now()
    await startWithFreshFrame(service)
    expect(Date.now() - started).toBeGreaterThanOrEqual(450)
  })
})

describe('CameraCalibrationService 全量上报开关', () => {
  async function readyToStart(host: FakeHost): Promise<CameraCalibrationService> {
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    await service.observe(1, ACCESS)
    service.receive(TWO_PEOPLE)
    return service
  }

  it('观测已开启全量上报, 标定启动不重复写开关', async () => {
    const host = new FakeHost()
    const service = await readyToStart(host)
    const promise = service.start(1, calConfig())
    await flushMicrotasks()
    expect(host.calibWrites).toEqual([true])
    expect(host.writes).toEqual([])
    service.receive(TWO_PEOPLE)
    const state = await promise
    expect(state.phase).toBe('sampling')
    expect(host.writes).toEqual(['0.55,62.292,-21.5'])
  })

  it('全量上报开启失败时拒绝观测并清理测量通道', async () => {
    const host = new FakeHost()
    host.failCalibSwitch = true
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    await expect(service.observe(1, ACCESS)).rejects.toThrow(/全量上报开启失败/)
    expect(host.startCalls).toBe(1)
    expect(host.channelOpen).toBe(false)
    expect(host.writes).toEqual([])
    expect(service.snapshot().observing).toBe(false)
  })

  it('合并预览刷新，完整处理每条测量，停止后不再重放预览', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    await service.observe(1, ACCESS)
    const publish = vi.fn()
    service.configure(publish)
    vi.useFakeTimers()
    try {
      for (let i = 1; i <= 50; i++) service.receive(frameWithOptionalDistractor(i))
      expect(service.snapshot().validFrames).toBe(50)
      expect(publish).not.toHaveBeenCalled()
      vi.advanceTimersByTime(100)
      expect(publish).toHaveBeenCalledTimes(1)
      const [state] = publish.mock.calls[0]
      expect(state.lastFrame.index).toBe(50)
      expect(state.measurementTotals[10].count).toBe(50)
      expect(state.measurementTotals[10].distance).toBeCloseTo(50 * 1.26)
      expect(state.rawLines).toHaveLength(20)
      service.receive(frameWithOptionalDistractor(51))
      service.close(1)
      await vi.advanceTimersByTimeAsync(0)
      expect(publish.mock.calls.at(-1)?.[0].observing).toBe(false)
      publish.mockClear()
      vi.advanceTimersByTime(200)
      expect(publish).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('目标数不符时拒绝启动但保持观测和全量上报', async () => {
    const host = new FakeHost()
    const service = await readyToStart(host)
    const promise = service.start(
      1,
      calConfig({
        targets: [
          {
            distance: 1.2,
            biasMinM: 0.02,
            biasMaxM: 0.06,
            azimuthMinDeg: -180,
            azimuthMaxDeg: 180,
          },
        ],
      }),
    )
    await flushMicrotasks()
    service.receive(TWO_PEOPLE)
    await expect(promise).rejects.toThrow(/与配置的 1 个目标不符/)
    await expect(promise).rejects.toMatchObject({ inRange: 2, expected: 1 })
    expect(host.calibWrites).toEqual([true])
    expect(service.snapshot().phase).toBe('observing')
  })

  it('重复报文去重后允许双目标启动', async () => {
    const host = new FakeHost()
    const service = new CameraCalibrationService(host as unknown as CameraCalibrationHost)
    const duplicated = sentence(
      'ESTAR,INSSEG,240601.120000.123,1,42,4,0,10,10,20,100,200,1.260,-5.000,0,11,200,20,300,200,2.030,5.000,0,10,10,20,100,200,1.260,-5.000,0,11,200,20,300,200,2.030,5.000',
    )
    await service.observe(1, ACCESS)
    service.receive(duplicated)
    const promise = service.start(1, calConfig())
    await flushMicrotasks()
    service.receive(duplicated)
    const state = await promise
    expect(state.phase).toBe('sampling')
    expect(state.lastFrame?.targets.map((target) => target.trackId)).toEqual([10, 11])
  })

  it('停止标定保留最后参数, 停止观测后才恢复开关为 0', async () => {
    const host = new FakeHost()
    const service = await readyToStart(host)
    const promise = service.start(1, calConfig())
    await flushMicrotasks()
    service.receive(TWO_PEOPLE)
    await promise
    for (const index of [2, 3, 4]) service.receive(farFrame(index))
    await flushMicrotasks()
    const retained = host.writes.at(-1)!
    expect(host.writes).toHaveLength(2)

    service.stop()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(host.calibWrites).toEqual([true])
    expect(host.writes).toEqual(['0.55,62.292,-21.5', retained])
    expect(service.snapshot().lastSentParams).toBe(retained)
    expect(service.snapshot().recovery).toMatchObject({ restored: false, paramsVerified: true })
    expect(service.snapshot().recovery?.calibSwitchRestored).toBeUndefined()

    service.close(1)
    await flushMicrotasks()
    expect(host.calibWrites).toEqual([true, false])
    expect(service.snapshot().recovery?.calibSwitchRestored).toBe(true)
  })

  it('标定失败也保留最后参数而不回写基线', async () => {
    const host = new FakeHost()
    const service = await readyToStart(host)
    const promise = service.start(1, calConfig())
    await flushMicrotasks()
    service.receive(TWO_PEOPLE)
    await promise
    for (const index of [2, 3, 4]) service.receive(farFrame(index))
    await flushMicrotasks()
    const retained = host.writes.at(-1)!

    service.measurementFailed('模拟测量通道故障')
    await flushMicrotasks()
    expect(host.writes).toEqual(['0.55,62.292,-21.5', retained])
    expect(service.snapshot().lastSentParams).toBe(retained)
    expect(service.snapshot().recovery).toMatchObject({ restored: false, paramsVerified: true })
  })
})
