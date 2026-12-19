/** Decode the route once and preserve it when crossing from one renderer to another. */
export function detachedMessage(data: unknown, observations: unknown, route: unknown) {
  if (typeof data !== 'string') return
  const args = [data, Array.isArray(observations) ? observations : undefined, route] as const
  if (route === undefined || route === null || route === 'spp' || route === 'mixed')
    return { args, rawOnly: false }
  if (Array.isArray(route)) return { args, rawOnly: true }
  if (
    typeof route === 'object' &&
    'mixed' in route &&
    Array.isArray(route.mixed) &&
    route.mixed.every((f) => f && typeof f.kind === 'string' && f.bytes instanceof Uint8Array)
  )
    return { args, rawOnly: true }
}

export function acceptsDetachedMessage(
  panel: { originWebContentsId: number; windowId: string },
  sender: number,
  rawOnly: boolean,
) {
  return panel.originWebContentsId === sender && (!rawOnly || panel.windowId === 'raw-messages')
}
