export type ActiveDataTransportType = 'serial' | 'network'
export type DataTransferFormat = 'ascii' | 'hex'

export class ActiveDataTransport {
  private activeType: ActiveDataTransportType | undefined
  private id?: number

  public get connectionId(): number | undefined {
    return this.id
  }

  public get current(): ActiveDataTransportType | undefined {
    return this.activeType
  }

  public activate(type: ActiveDataTransportType, connectionId: number): void {
    this.id = connectionId
    this.activeType = type
  }

  public clear(type?: ActiveDataTransportType): void {
    if (!type || this.activeType === type) {
      this.activeType = undefined
      this.id = undefined
    }
  }

  public message(data: string, format: DataTransferFormat) {
    if (!this.activeType || this.id === undefined) throw new Error('没有可用的数据连接')
    return { data, format, transport: this.activeType, connectionId: this.id }
  }
}

export const activeDataTransport = new ActiveDataTransport()
