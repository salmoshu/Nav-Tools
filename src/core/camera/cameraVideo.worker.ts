/* global VideoDecoder, VideoDecoderConfig, VideoFrame, EncodedVideoChunk */
import type { CameraStreamInit, CameraStreamReply } from './CameraStreamProtocol'
import { FlvAvcParser, type AvcPacket } from './FlvAvcParser'
import { JpegStreamParser } from './JpegStreamParser'

self.onmessage = ({ data }: MessageEvent<CameraStreamInit>) => {
  const { canvas, port, mode } = data
  const reply = (value: CameraStreamReply) => port.postMessage(value)
  const context = canvas.getContext('2d', { alpha: false, desynchronized: true })
  if (!context) {
    reply('failed')
    return
  }

  let failed = false
  let decoder: VideoDecoder | undefined
  let lastHeartbeat = -Infinity
  let visible = true
  self.onmessage = ({ data }: MessageEvent<{ visible: boolean }>) => {
    visible = data.visible
  }

  // Keep the AVC reference chain warm when covered, but avoid compositing
  // invisible frames. A periodic real frame still validates decoder health.
  const skipPaint = () => !visible && performance.now() - lastHeartbeat < 1000
  function fail() {
    if (failed) return
    failed = true
    if (decoder && decoder.state !== 'closed') decoder.close()
    reply(mode === 'avc' ? 'unsupported' : 'failed')
  }

  function present(image: VideoFrame | ImageBitmap) {
    try {
      if (failed || skipPaint()) return
      const width = 'displayWidth' in image ? image.displayWidth : image.width
      const height = 'displayHeight' in image ? image.displayHeight : image.height
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      context!.drawImage(image, 0, 0, width, height)
      const now = performance.now()
      if (now - lastHeartbeat >= 1000) {
        lastHeartbeat = now
        reply('presented')
      }
    } catch {
      fail()
    } finally {
      image.close()
    }
  }

  let config: VideoDecoderConfig | undefined
  let waitingForKey = true
  function decodeAvc(packet: AvcPacket) {
    if (failed) return
    if (packet.kind === 'config') {
      config = { codec: packet.codec, description: packet.description, optimizeForLatency: true }
      decoder ??= new VideoDecoder({ output: present, error: fail })
      decoder.configure(config)
      waitingForKey = true
      return
    }
    if (!config || !decoder) return
    // A delta frame depends on earlier frames. Recover a slow decoder at the
    // next random access point instead of replaying a growing queue of old video.
    if (decoder.decodeQueueSize >= 8) {
      decoder.reset()
      decoder.configure(config)
      waitingForKey = true
    }
    if (waitingForKey && packet.kind !== 'key') return
    waitingForKey = false
    decoder.decode(
      new EncodedVideoChunk({
        type: packet.kind,
        timestamp: packet.timestamp,
        data: packet.data,
      }),
    )
  }

  // Independent JPEGs can be dropped safely. Decode one and keep only the most
  // recent waiting image, even if a slow GPU or a system stall backs up output.
  let pending: Uint8Array<ArrayBuffer> | undefined
  let decoding = false
  async function decodeLatestJpeg() {
    if (decoding) return
    decoding = true
    try {
      while (pending && !failed) {
        const blob = new Blob([pending], { type: 'image/jpeg' })
        pending = undefined
        try {
          present(await createImageBitmap(blob))
        } catch {
          // A damaged JPEG is recoverable; the watchdog handles sustained loss.
        }
      }
    } finally {
      decoding = false
    }
  }

  const avc = mode === 'avc' ? new FlvAvcParser() : undefined
  const jpeg = mode === 'jpeg' ? new JpegStreamParser() : undefined
  port.onmessage = ({ data: chunk }: MessageEvent<Uint8Array>) => {
    if (failed) return
    try {
      if (avc) {
        avc.push(chunk, decodeAvc)
      } else if (jpeg) {
        const latest = jpeg.push(chunk).at(-1)
        if (latest && !skipPaint()) {
          pending = latest
          void decodeLatestJpeg()
        }
      }
      reply('consumed')
    } catch {
      fail()
    }
  }
  port.onmessageerror = fail
}
