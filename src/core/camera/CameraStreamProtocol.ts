/** The isolated preload transfers this port to the video worker once per FFmpeg attempt. */
export interface CameraStreamConnection {
  sessionId: number
  mode: 'avc' | 'jpeg'
}

export interface CameraStreamInit extends CameraStreamConnection {
  canvas: OffscreenCanvas
  port: MessagePort
}

// Acknowledgements are for transport chunks, not decoded frames. A decoder
// may need several chunks, including future frames, before producing output.
export type CameraStreamReply = 'consumed' | 'presented' | 'unsupported' | 'failed'
