<template>
  <section class="mb-view" data-testid="mb-view" :data-source="source" :data-mode="tab">
    <div class="mb-toolbar">
      <div class="mb-tabs" role="group" :aria-label="label(baseline ? 'baseline' : 'attitude')">
        <button
          v-for="key in tabs"
          :key="key"
          type="button"
          :data-testid="'mb-tab-' + key"
          :aria-pressed="tab === key"
          @click="tab = key"
        >
          {{ label(key) }}
        </button>
      </div>
      <div class="mb-clock">
        <span>{{ source === 'mb' ? 'GPST' : 'UTC' }} {{ reading?.time ?? '—' }}</span>
        <span v-if="reading" :class="{ invalid: !valid }" data-testid="mb-valid">{{
          label(valid ? 'valid' : 'invalid')
        }}</span>
      </div>
    </div>
    <div v-if="overview" class="mb-overview">
      <div class="mb-dial">
        <svg
          viewBox="-112 -112 224 224"
          role="img"
          :aria-label="label('trueHeading')"
          data-testid="mb-dial"
        >
          <circle r="90" class="disc" />
          <circle r="48" class="grid" />
          <path d="M-80 0H80 M0 -80V80" class="grid" />
          <g v-for="a in ticks" :key="a" :transform="'rotate(' + a + ')'">
            <line
              y1="-89"
              :y2="a % 90 === 0 ? -78 : a % 30 === 0 ? -82 : -86"
              :class="a % 30 ? 'grid' : 'tick'"
            />
          </g>
          <text x="0" y="-102">{{ label('north') }}</text>
          <text x="102" y="0">{{ label('east') }}</text>
          <text x="0" y="102">{{ label('south') }}</text>
          <text x="-102" y="0">{{ label('west') }}</text>
          <g v-if="end" :class="{ tentative: !valid }">
            <line x1="0" y1="0" :x2="end.x" :y2="end.y" class="rod" />
            <path
              data-testid="mb-link-arrow"
              :transform="`translate(${end.x / 2} ${end.y / 2}) rotate(${end.linkAngle})`"
              d="M0 -7 L-5 6 L0 3 L5 6Z"
              class="link-arrow"
            />
            <circle r="5" class="base-dot" />
            <circle :cx="end.x" :cy="end.y" r="5" class="rover-dot" />
            <circle
              :cx="antenna === 'rover' ? end.x : 0"
              :cy="antenna === 'rover' ? end.y : 0"
              r="9"
              class="selected"
            />
            <text :x="end.bx" :y="end.by">B</text>
            <text :x="end.rx" :y="end.ry">R</text>
          </g>
          <g
            v-if="valid"
            :transform="'rotate(' + reading?.heading + ')'"
            data-testid="mb-heading-arrow"
          >
            <path v-if="end" d="M0 -87 L-6 -72 L0 -75 L6 -72Z" class="arrow" />
            <path v-else d="M0 -78 L-8 7 L0 3 L8 7Z" class="arrow" />
          </g>
          <text v-if="!valid && !end" y="0" class="missing">{{ label('invalid') }}</text>
        </svg>
        <span>{{ label(source === 'mb' ? 'bearing' : 'nmea') }}</span>
      </div>
      <div class="mb-values">
        <div class="mb-pair">
          <div v-for="m in measures" :key="m.key">
            <span>{{ label(m.key) }}</span>
            <strong :data-testid="'mb-' + m.key">{{ m.value }}</strong>
            <small v-if="m.note">{{ m.note }}</small>
          </div>
        </div>
        <dl class="mb-table">
          <div v-for="m in details" :key="m.key">
            <dt>{{ m.key }}</dt>
            <dd>{{ m.value }}</dd>
          </div>
        </dl>
        <div class="mb-point">
          <span>{{ label('antenna') }}</span>
          <div v-if="source === 'mb'" class="mb-tabs" role="group" :aria-label="label('antenna')">
            <button
              v-for="key in roles"
              :key="key"
              type="button"
              :aria-pressed="antenna === key"
              :data-testid="'mb-' + key"
              @click="antenna = key"
            >
              {{ key === 'rover' ? 'Rover' : 'Base' }}
            </button>
          </div>
          <b v-else>Rover</b>
        </div>
        <div class="mb-coords" data-testid="mb-point">
          <template v-if="position">
            <span
              >{{ label('lat') }} <b>{{ fmt(position.latitude, 8, '°') }}</b></span
            >
            <span
              >{{ label('lon') }} <b>{{ fmt(position.longitude, 8, '°') }}</b></span
            >
            <span
              >{{ label('height') }} <b>{{ fmt(position.height, 3, ' m') }}</b></span
            >
          </template>
          <span v-else>{{ label('noPoint') }}</span>
        </div>
      </div>
    </div>
    <div v-else class="mb-plots" :class="{ 'three-plots': visibleAxes.length === 3 }">
      <GnssMetricTimeSeries
        v-for="([field, title, unit], index) in visibleAxes"
        :key="field"
        ref="charts"
        :field="field"
        :label="title"
        :unit="unit"
        :value-decimals="3"
        :axis-decimals="2"
        :source-override="history"
        :source-revision="revision"
        :x-scrollbar="index === visibleAxes.length - 1"
        :hide-time-labels="index !== visibleAxes.length - 1"
        :expandable="axes.length > 1"
        :expanded="expanded === field"
        :expand-label="t('gnss.deviation.expandAxis')"
        :collapse-label="t('gnss.deviation.collapseAxis')"
        :active="true"
        :point-size="pointSize"
        :tracking="tracking"
        :primary-label="title"
        @toggle-expand="expanded = expanded === field ? null : field"
        @cursor-position="$emit('cursor-position', $event)"
      />
    </div>
    <footer class="mb-health">
      <div class="mb-meta">
        <span v-if="source === 'mb'" data-testid="mb-quality">
          {{ label('roverQuality') }}
          <b v-if="mb?.quality != null">Q{{ mb.quality }} · {{ qualityLabel }}</b>
          <template v-else>{{ mb?.legacy ? label('legacy') : '—' }}</template>
        </span>
        <span :title="label('headingRate')" data-testid="mb-rate">
          {{ label('rate') }} <b>{{ rate }}</b> · {{ validCount }} / {{ history.length }}
        </span>
      </div>
      <div class="mb-tape">
        <div>
          <span>{{ label('quality') }}</span
          ><span>{{ label('valid') }}</span>
        </div>
        <div
          class="mb-bands"
          :class="{ seekable: timeline.active.value }"
          @pointerdown="selectTime"
        >
          <svg
            preserveAspectRatio="none"
            viewBox="0 0 800 24"
            role="img"
            :aria-label="label('timeAxis')"
          >
            <rect
              v-for="(b, k) in bands"
              :key="k"
              :x="b.x"
              :y="b.y"
              :width="b.width"
              height="7"
              rx="1"
              :fill="b.color"
            />
          </svg>
          <i
            v-if="reading"
            :style="{ left: ((reading.index + 0.5) * 100) / history.length + '%' }"
          />
        </div>
      </div>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, ref, watch } from 'vue'
import { gnssDisplayContext } from '@/composables/gnss/GnssDisplayContext'
import { useNmea } from '@/composables/gnss/useNmea'
import { useFileTimeline } from '@/composables/useFileTimeline'
import type { AntennaRole, OrientationField } from '@/composables/gnss/useGnssAttitude'
import { t } from '@/i18n'
import { fixStatusColor, fixStatusShortLabel } from './fixStatusColors'
import { gridAntennaPoint, screenBearing } from './movingBaseTrack'
import GnssMetricTimeSeries from './GnssMetricTimeSeries.vue'

const props = defineProps<{ baseline: boolean; tracking: boolean; pointSize: number }>()
defineEmits<{ (event: 'cursor-position', timeLabel: string | null): void }>()
const antenna = defineModel<AntennaRole>('antenna', { required: true })
const display = inject(gnssDisplayContext, null)
const attitude = (display?.data ?? useNmea()).attitude
const { history, source, validCount, revision } = attitude
const timeline = display?.timeline ?? useFileTimeline()
const reading = attitude.current(timeline)
const mb = computed(() => reading.value?.mb)
const valid = computed(() => reading.value?.heading != null)
const position = computed(() => reading.value?.[source.value === 'mb' ? antenna.value : 'rover'])
const roles = ['rover', 'base'] as const
const label = (key: string) => t('gnss.movingBase.' + key)
const ticks = Array.from({ length: 72 }, (_, i) => i * 5)
const end = computed(() => {
  const a = reading.value
  if (!a?.mb || !a.rover || !a.base) return null
  // The dial shows horizontal direction, even when pitch or length is unavailable.
  let enu = a.mb.enu
  if (!enu) {
    const r = gridAntennaPoint(history.value, a.index, 'rover')
    const b = gridAntennaPoint(history.value, a.index, 'base')
    if (!r || !b) return null
    enu = [r[0] - b[0], r[1] - b[1], 0]
  }
  const horizontal = Math.hypot(enu[0], enu[1])
  if (horizontal < 1e-6) return null
  const norm = 60
  const x = (enu[0] * norm) / horizontal
  const y = (-enu[1] * norm) / horizontal
  return {
    x,
    y,
    linkAngle: screenBearing(x, y),
    bx: (-17 * x + 7 * y) / norm,
    by: (-17 * y - 7 * x) / norm,
    rx: x - (16 * y) / norm,
    ry: y + (16 * x) / norm,
  }
})
const charts = ref<InstanceType<typeof GnssMetricTimeSeries>[]>([])
defineExpose({ resetLayout: () => charts.value.forEach((c) => c.resetLayout()) })
const tabs = computed(() =>
  props.baseline
    ? ['diagnostics', 'components', 'length', 'residuals']
    : source.value === 'mb'
      ? ['instrument', 'angles', 'precision']
      : ['instrument', 'angles'],
)
const tab = ref(tabs.value[0])
const expanded = ref<OrientationField | null>(null)
watch(tab, () => {
  expanded.value = null
})
watch(tabs, (keys) => {
  tab.value = keys[0]
})
const overview = computed(() => tab.value === 'diagnostics' || tab.value === 'instrument')
const axes = computed<[OrientationField, string, string][]>(() => {
  switch (tab.value) {
    case 'precision':
      return [
        ['HEADING_STD', label('headingStd'), '°'],
        ['PITCH_STD', label('pitchStd'), '°'],
      ]
    case 'components':
      return [
        ['BASELINE_E', t('gnss.deviation.axisE'), 'm'],
        ['BASELINE_N', t('gnss.deviation.axisN'), 'm'],
        ['BASELINE_U', t('gnss.deviation.axisU'), 'm'],
      ]
    case 'length':
      return [
        ['LENGTH', label('length'), 'm'],
        ['ERROR_MM', label('error'), 'mm'],
      ]
    case 'residuals':
      return [
        ['RESIDUAL_MM', label('residual'), 'mm'],
        ['OFFSET_MS', label('offset'), 'ms'],
        ['RATIO', 'Ratio', ''],
      ]
    default:
      return source.value === 'mb'
        ? [
            ['HEADING', label('continuous'), '°'],
            ['PITCH', label('pitch'), '°'],
          ]
        : [['HEADING', label('continuous'), '°']]
  }
})
const visibleAxes = computed(() =>
  expanded.value ? axes.value.filter(([field]) => field === expanded.value) : axes.value,
)
const fmt = (v: number | null | undefined, k: number, unit = '') =>
  v != null && Number.isFinite(v) ? v.toFixed(k) + unit : '—'
const mm = (v: number | null | undefined, unit = ' mm') => fmt(v != null ? v * 1000 : null, 3, unit)
const measures = computed(() => {
  const r = reading.value,
    m = mb.value
  if (props.baseline)
    return [
      {
        key: 'length',
        value: fmt(m?.length, 4, ' m'),
        note: m?.quality === 5 ? label('single') : '',
      },
      {
        key: 'error',
        value: mm(m?.lengthError),
        note: m?.base && m.lengthError === null ? label('unknownLength') : '',
      },
    ]
  const h = r?.heading
  const items = [
    {
      key: 'heading',
      value: fmt(h != null ? (Math.round(h * 100) % 36000) / 100 : null, 2, '°'),
      note:
        h == null
          ? label(m?.quality === 5 ? 'single' : 'invalid')
          : m
            ? '1σ ' + fmt(m.headingStd, 2, '°')
            : 'NMEA',
    },
  ]
  if (source.value === 'mb')
    items.push({
      key: 'pitch',
      value: fmt(r?.pitch, 2, '°'),
      note: r?.pitch != null ? '1σ ' + fmt(m?.pitchStd, 2, '°') : label('noPitch'),
    })
  return items
})
const details = computed(() => {
  const m = mb.value
  const values: [string, string][] = props.baseline
    ? [
        ['E', fmt(m?.enu?.[0], 4, ' m')],
        ['N', fmt(m?.enu?.[1], 4, ' m')],
        ['U', fmt(m?.enu?.[2], 4, ' m')],
        [label('offset'), mm(m?.timeDifference, ' ms')],
        [label('residual'), mm(m?.residual)],
        ['Ratio', fmt(m?.ratio, 2)],
      ]
    : source.value === 'mb'
      ? [
          [label('length'), fmt(m?.length, 3, ' m')],
          [label('sats'), fmt(m?.satellites, 0)],
          [label('residual'), mm(m?.residual)],
          ['Ratio', fmt(m?.ratio, 2)],
        ]
      : [[label('sats'), fmt(reading.value?.satellites, 0)]]
  return values.map(([key, value]) => ({ key, value }))
})
const qualityLabel = computed(() =>
  reading.value
    ? fixStatusShortLabel(history.value.getValue('QUALITY', reading.value.index) ?? 0)
    : '',
)
const rate = computed(() =>
  history.value.length ? fmt((100 * validCount.value) / history.value.length, 1, '%') : '—',
)
// Bound DOM size by the width of the status strip even for all-day recordings.
const bands = computed(() => {
  const s = history.value,
    n = s.length,
    cols = Math.min(800, n)
  const result: { x: number; y: number; width: number; color: string }[] = []
  for (const y of [1, 16]) {
    let last = ''
    for (let i = 0; i < cols; i++) {
      const row = Math.floor((i * n) / cols)
      const color =
        y === 1
          ? fixStatusColor(s.getValue('QUALITY', row) ?? 0)
          : s.getValue('HEADING', row) == null
            ? 'var(--app-border)'
            : 'var(--app-primary)'
      if (last === color) result[result.length - 1].width += 800 / cols
      else result.push({ x: (i * 800) / cols, y, width: 800 / cols, color })
      last = color
    }
  }
  return result
})
function selectTime(e: PointerEvent) {
  if (!timeline.active.value || !history.value.length) return
  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const i = Math.floor(((e.clientX - rect.left) * history.value.length) / rect.width)
  timeline.seekEpoch(history.value, Math.min(history.value.length - 1, Math.max(0, i)))
}
</script>

<style scoped>
.mb-view {
  grid-area: plot;
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-height: 0;
  min-width: 0;
  padding: 6px 10px;
  overflow: auto;
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  container-type: size;
}
.mb-toolbar,
.mb-meta,
.mb-point,
.mb-coords,
.mb-clock,
.mb-tabs {
  display: flex;
  align-items: center;
  gap: 6px 12px;
  flex-wrap: wrap;
}
.mb-toolbar,
.mb-point,
.mb-meta {
  justify-content: space-between;
}
.mb-tabs {
  gap: 2px;
  border-radius: 6px;
  padding: 3px;
  background: var(--app-surface-muted);
}
.mb-tabs button {
  border: 0;
  color: var(--app-text-secondary);
  background: transparent;
  font: inherit;
  border-radius: 4px;
  padding: 4px 9px;
  cursor: pointer;
  white-space: nowrap;
}
.mb-tabs button[aria-pressed='true'],
.mb-tabs button:hover {
  background: var(--app-surface);
  color: var(--app-primary);
}
.mb-tabs button[aria-pressed='true'] {
  box-shadow: 0 1px 3px var(--app-shadow);
}
.mb-clock,
.mb-meta,
.mb-dial,
.mb-pair span,
.mb-pair small,
.mb-point,
.mb-coords,
.mb-table dt,
.mb-tape {
  color: var(--app-text-secondary);
}
.mb-clock [data-testid='mb-valid'] {
  color: var(--app-primary);
  font-weight: 600;
}
.mb-clock .invalid[data-testid='mb-valid'] {
  color: var(--el-color-warning);
}
.mb-overview {
  flex: 1 0 auto;
  min-height: 218px;
  display: grid;
  align-items: center;
  grid-template-columns: minmax(150px, 2fr) minmax(0, 3fr);
  gap: 18px;
}
.mb-dial {
  text-align: center;
  min-width: 0;
}
.mb-dial svg {
  width: 100%;
  height: clamp(158px, 34cqw, 310px);
  display: block;
}
.mb-dial text {
  font: 12px var(--app-font-family, sans-serif);
  fill: var(--app-text-secondary);
  text-anchor: middle;
  dominant-baseline: central;
}
.mb-dial .disc {
  fill: var(--app-surface-muted);
  stroke: var(--app-border);
}
.mb-dial .grid {
  stroke: var(--app-border);
  fill: none;
}
.mb-dial .tick {
  stroke: var(--app-text-secondary);
}
.mb-dial .rod {
  stroke: #1677ed;
  stroke-width: 2;
}
.mb-dial .link-arrow {
  fill: #1677ed;
}
.tentative .rod {
  stroke: var(--app-text-muted);
  stroke-dasharray: 3 3;
}
.mb-dial .selected {
  fill: none;
  stroke: var(--app-text);
  stroke-width: 1.4;
}
.mb-dial .base-dot {
  fill: var(--el-color-success);
}
.mb-dial .rover-dot,
.mb-dial .arrow {
  fill: var(--app-primary);
}
.mb-dial .missing {
  stroke: var(--app-surface-muted);
  stroke-width: 4;
  paint-order: stroke;
  fill: var(--app-text);
}
.mb-values {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-width: 0;
}
.mb-pair,
.mb-table {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px 18px;
  margin: 0;
}
.mb-pair strong {
  display: block;
  font-size: clamp(18px, 3.5cqw, 32px);
  font-weight: 600;
  white-space: nowrap;
  letter-spacing: -0.02em;
}
.mb-pair small,
.mb-dial span {
  font-size: 11px;
}
.mb-table {
  padding: 10px 0;
  border-block: 1px solid var(--app-border);
}
.mb-table > div {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 6px;
  align-items: center;
  justify-content: space-between;
}
.mb-table dd {
  margin: 0;
  white-space: nowrap;
}
.mb-coords b,
.mb-point b,
.mb-meta b {
  color: var(--app-text);
  font-weight: 500;
}
.mb-plots {
  display: grid;
  flex: 1 0 auto;
  min-height: 0;
  gap: 4px;
  grid-auto-rows: minmax(68px, 1fr);
}
.mb-plots:has(> :only-child) {
  grid-template-rows: minmax(110px, 1fr);
}
.mb-plots:has(> :nth-child(2):last-child) {
  grid-template-rows: minmax(68px, 1fr) minmax(96px, 1.3fr);
}
.mb-plots.three-plots {
  grid-template-rows: repeat(2, minmax(55px, 1fr)) minmax(87px, 1.4fr);
}
.mb-plots > * {
  min-height: 0;
}
.mb-health {
  padding-top: 8px;
  border-top: 1px solid var(--app-border);
}
.mb-tape {
  display: flex;
  gap: 10px;
  align-items: center;
  font-size: 11px;
  padding-top: 5px;
}
.mb-tape span {
  display: block;
  line-height: 18px;
}
.mb-bands {
  flex: 1;
  position: relative;
  height: 30px;
}
.mb-bands svg {
  width: 100%;
  height: 100%;
}
.mb-bands i {
  position: absolute;
  top: -2px;
  bottom: -2px;
  width: 1px;
  background: var(--app-text);
  box-shadow: 0 0 0 1px var(--app-surface);
  pointer-events: none;
}
.seekable {
  cursor: crosshair;
}
@container (max-height:365px) {
  .mb-overview {
    min-height: 148px;
    gap: 12px;
    grid-template-columns: minmax(134px, 1fr) minmax(0, 2fr);
  }
  .mb-dial svg {
    height: clamp(128px, 52cqh, 175px);
  }
  .mb-tabs button {
    padding: 3px 7px;
  }
  .mb-values {
    gap: 5px;
  }
  .mb-pair,
  .mb-table {
    gap: 3px 12px;
  }
  .mb-table {
    padding: 5px 0;
  }
  .mb-coords {
    gap: 2px 9px;
  }
  .mb-health {
    padding-top: 4px;
  }
  .mb-tape {
    padding-top: 2px;
  }
  .mb-tape span {
    line-height: 13px;
  }
  .mb-bands {
    height: 22px;
  }
  .mb-plots.three-plots + .mb-health .mb-tape {
    display: none;
  }
}
@container (max-height:295px) {
  .mb-plots + .mb-health .mb-tape {
    display: none;
  }
  .mb-plots.three-plots + .mb-health {
    display: none;
  }
  .mb-pair strong {
    font-size: 18px;
  }
  .mb-pair span,
  .mb-table,
  .mb-coords,
  .mb-clock,
  .mb-meta {
    font-size: 11px;
  }
}
@container (max-width:500px) {
  .mb-overview {
    grid-template-columns: 1fr;
    gap: 10px;
  }
  .mb-dial svg {
    height: 166px;
  }
  .mb-pair strong {
    font-size: 21px;
  }
  .mb-table {
    column-gap: 10px;
  }
  .mb-tabs button {
    padding-inline: 6px;
  }
}
</style>
