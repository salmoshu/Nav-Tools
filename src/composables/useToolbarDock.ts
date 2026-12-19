import { computed, onMounted, onUnmounted, ref, watch, type Ref } from 'vue'

type Edge = 'top' | 'right' | 'bottom' | 'left'
const size = 40
const snapDistance = 50
function viewport() {
  const top =
    Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue('--app-header-height'),
    ) || 0
  return { top, width: window.innerWidth, height: window.innerHeight }
}

// Preview and drop must use the same coordinates, including the title bar.
export function nearestToolbarEdge(
  x: number,
  y: number,
  { top, width, height }: ReturnType<typeof viewport>,
): Edge | null {
  const distances: [Edge, number][] = [
    ['top', Math.abs(y - top)],
    ['bottom', Math.abs(height - y - size)],
    ['left', Math.abs(x)],
    ['right', Math.abs(width - x - size)],
  ]
  let nearest: Edge | null = null
  let minimum = snapDistance
  for (const [zone, distance] of distances) {
    if (distance < minimum) {
      nearest = zone
      minimum = distance
    }
  }
  return nearest
}

export function useToolbarDock(position: Ref<Edge>, notify: (position: Edge) => void) {
  const isDragging = ref(false)
  const activeDockZone = ref<Edge | null>(null)
  const origin = ref({ x: 0, y: 0 })
  const toolbarStyle = computed(() => ({ left: origin.value.x + 'px', top: origin.value.y + 'px' }))
  let offsetX = 0
  let offsetY = 0

  function getDockZoneStyle(zone: Edge) {
    const { width, height, top } = viewport()
    const vertical = zone === 'left' || zone === 'right'
    return {
      left: (zone === 'right' ? width - size : 0) + 'px',
      top: (zone === 'bottom' ? height - size : top) + 'px',
      width: (vertical ? size : width) + 'px',
      height: (vertical ? height - top : size) + 'px',
    }
  }

  function snap() {
    const { width, height, top } = viewport()
    origin.value = {
      x: position.value === 'right' ? width - size : 0,
      y: position.value === 'bottom' ? height - size : top,
    }
    notify(position.value)
  }

  function startDrag(event: MouseEvent) {
    if (
      event.button !== 0 ||
      isDragging.value ||
      !(event.target instanceof Element) ||
      !event.target.closest('.toolbar-handle')
    )
      return
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
    offsetX = event.clientX - rect.left
    offsetY = event.clientY - rect.top
    isDragging.value = true
    document.addEventListener('mousemove', move)
    document.addEventListener('mouseup', drop)
    window.addEventListener('blur', cancel)
  }
  function move(event: MouseEvent) {
    const x = event.clientX - offsetX
    const y = event.clientY - offsetY
    origin.value = { x, y }
    activeDockZone.value = nearestToolbarEdge(x, y, viewport())
  }
  function release() {
    isDragging.value = false
    activeDockZone.value = null
    document.removeEventListener('mousemove', move)
    document.removeEventListener('mouseup', drop)
    window.removeEventListener('blur', cancel)
  }
  function drop() {
    const next = activeDockZone.value
    release()
    if (next && next !== position.value) position.value = next
    else snap()
  }
  function cancel() {
    release()
    snap()
  }

  watch(position, cancel)
  onMounted(() => {
    snap()
    window.addEventListener('resize', cancel)
  })
  onUnmounted(() => {
    release()
    window.removeEventListener('resize', cancel)
  })

  return { isDragging, toolbarStyle, activeDockZone, getDockZoneStyle, startDrag }
}
