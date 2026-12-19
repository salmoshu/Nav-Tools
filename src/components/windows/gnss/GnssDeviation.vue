<template>
  <div class="deviation-container">
    <div class="control-panel">
      <div class="controls">
        <div class="view-controls">
          <el-select v-model="currentView" size="small" class="view-switch panel-control-select">
            <el-option :label="t('gnss.deviation.deviationView')" value="deviation" />
            <el-option :label="t('gnss.deviation.positionView')" value="position" />
            <el-option :label="t('gnss.deviation.speedView')" value="speed" />
            <el-option :label="t('gnss.deviation.satNum')" value="satnum" />
            <el-option
              v-if="attitudeSource"
              :label="t('gnss.movingBase.attitude')"
              value="attitude"
            />
            <el-option
              v-if="attitudeSource === 'mb'"
              :label="t('gnss.movingBase.baseline')"
              value="baseline"
            />
          </el-select>
          <el-button
            size="small"
            class="tracking-switch panel-icon-action"
            :class="{ 'panel-icon-action--active': isTracking }"
            :aria-pressed="isTracking"
            :aria-label="t('gnss.deviation.tracking')"
            :title="t('gnss.deviation.tracking')"
            @click="toggleTracking"
          >
            <el-icon aria-hidden="true"><Aim /></el-icon>
          </el-button>
          <div
            v-if="!orientationView"
            class="point-size-control point-size-control--inline"
            data-testid="point-size-inline"
          >
            <el-icon class="point-size-icon" :title="t('gnss.deviation.size')" aria-hidden="true">
              <CircleDot />
            </el-icon>
            <el-slider
              v-model="pointSize"
              :min="5"
              :max="20"
              :step="1"
              :show-tooltip="false"
              :aria-label="t('gnss.deviation.size')"
              class="point-slider"
              @change="updatePointSize"
              @dblclick="resetPointSize"
            />
            <span class="size-value">{{ pointSize }}</span>
          </div>
          <span v-if="!orientationView" class="point-size-popover-control">
            <el-popover
              placement="bottom-start"
              :width="190"
              trigger="click"
              popper-class="point-size-popover"
            >
              <template #reference>
                <el-button
                  size="small"
                  class="control-btn panel-icon-action"
                  :aria-label="t('gnss.deviation.size')"
                  :title="t('gnss.deviation.size')"
                  data-testid="point-size-popover-trigger"
                >
                  <el-icon aria-hidden="true"><CircleDot /></el-icon>
                </el-button>
              </template>
              <div class="point-size-control">
                <el-icon
                  class="point-size-icon"
                  :title="t('gnss.deviation.size')"
                  aria-hidden="true"
                >
                  <CircleDot />
                </el-icon>
                <el-slider
                  v-model="pointSize"
                  :min="5"
                  :max="20"
                  :step="1"
                  :show-tooltip="false"
                  :aria-label="t('gnss.deviation.size')"
                  class="point-slider"
                  data-testid="point-size-popover-slider"
                  @change="updatePointSize"
                  @dblclick="resetPointSize"
                />
                <span class="size-value">{{ pointSize }}</span>
              </div>
            </el-popover>
          </span>
        </div>

        <div class="track-and-actions">
          <section
            v-if="comparisonActive && !orientationView"
            class="comparison-options"
            :aria-label="t('gnss.deviation.comparisonOptions')"
            :title="t('gnss.deviation.commonOrigin')"
            data-testid="deviation-track-controls"
          >
            <button
              v-for="track in availableComparisonTracks"
              v-show="track.key !== 'difference' || currentView !== 'satnum'"
              :key="track.key"
              type="button"
              class="comparison-series-toggle"
              :aria-pressed="comparisonVisibility[track.key]"
              :disabled="!canToggleTrack(track.key)"
              :style="{ '--track-color': track.color }"
              :aria-label="trackLabel(track.key)"
              :title="comparisonSeriesTitle(track.key)"
              :data-testid="`show-track-${track.key}`"
              @click="toggleComparisonTrack(track.key)"
            >
              <span class="comparison-series-swatch" aria-hidden="true"></span>
              <span class="comparison-series-label">{{ comparisonToolbarLabel(track.key) }}</span>
            </button>
            <el-select
              v-if="hasMainTrack && availableReferenceTracks.length > 1"
              v-model="selectedReferenceKey"
              size="small"
              class="comparison-reference-select"
              :aria-label="t('gnss.deviation.differenceReference')"
              :title="t('gnss.deviation.differenceReference')"
              data-testid="difference-reference-select"
            >
              <el-option
                v-for="track in availableReferenceTracks"
                :key="track.key"
                :label="comparisonToolbarLabel(track.key)"
                :value="track.key"
              />
            </el-select>
            <button
              v-if="currentView === 'position' && differenceViewActive"
              type="button"
              class="comparison-series-toggle"
              :aria-pressed="horizontalErrorVisible"
              :title="t('gnss.deviation.horizontalError')"
              data-testid="show-horizontal-error"
              @click="showHorizontalError = !showHorizontalError"
            >
              2D
            </button>
            <span
              v-if="hasMainTrack && comparison && comparison.differences.length === 0"
              class="comparison-match-info"
              :title="comparisonMatchTitle"
              data-testid="comparison-match-info"
            >
              {{ t('gnss.deviation.noMatchedEpochsShort') }}
            </span>
            <el-button
              text
              size="small"
              class="comparison-close panel-icon-action"
              :aria-label="t('gnss.deviation.clearReferenceTrack')"
              :title="t('gnss.deviation.clearReferenceTrack')"
              @click="clearReferenceTrack"
            >
              <el-icon aria-hidden="true"><Close /></el-icon>
            </el-button>
          </section>

          <div class="right-buttons panel-icon-actions">
            <el-checkbox
              v-if="attitudeSource === 'mb' && !comparisonActive && currentView === 'deviation'"
              v-model="showOtherTrack"
              class="mb-other-track"
              size="small"
              :data-testid="`mb-${otherAntenna}-track`"
              >{{
                t('gnss.movingBase.otherTrack', {
                  antenna: otherAntenna === 'base' ? 'Base' : 'Rover',
                })
              }}</el-checkbox
            >
            <el-select
              v-if="
                attitudeSource === 'mb' &&
                !comparisonActive &&
                (currentView === 'position' || currentView === 'deviation')
              "
              v-model="antenna"
              :aria-label="t('gnss.movingBase.antenna')"
              size="small"
              style="width: 78px"
              data-testid="mb-antenna"
            >
              <el-option label="Rover" value="rover" />
              <el-option label="Base" value="base" />
            </el-select>
            <input
              ref="referenceTrackInputRef"
              class="comparison-file-input"
              type="file"
              accept=".nmea,.pos,.csv,.txt,.log"
              :multiple="replacementTarget === null"
              data-testid="reference-track-input"
              @change="handleReferenceTrackInput"
              @cancel="replacementTarget = null"
            />
            <GnssReferenceTrackManager
              :items="referenceManagerItems"
              :capacity="MAX_REFERENCE_TRACKS"
              :loading="loadingReference"
              @add="chooseReferenceTrack"
              @clear-all="clearReferenceTrack"
              @select="selectReferenceTrack"
              @toggle="toggleReferenceTrack"
              @remove="removeReferenceTrack"
              @replace="replaceReferenceTrack"
              @rename="renameReferenceTrack"
            >
              <el-button
                size="small"
                class="control-btn reference-load-btn panel-icon-action"
                :class="{ 'panel-icon-action--active': referenceTrackCount > 0 }"
                :aria-busy="loadingReference"
                :aria-label="t('gnss.deviation.loadReferenceTrack')"
                :title="referenceFileTitle"
                data-testid="load-reference-track"
                @dblclick.stop
              >
                <el-icon aria-hidden="true"><Flag /></el-icon>
              </el-button>
            </GnssReferenceTrackManager>
            <el-button
              v-if="!orientationView"
              size="small"
              class="control-btn status-toggle-btn panel-icon-action"
              :class="{ 'panel-icon-action--active': statusCardVisible }"
              :aria-pressed="statusCardVisible"
              :aria-label="t('gnss.deviation.toggleStatus')"
              :title="t('gnss.deviation.toggleStatus')"
              @click="statusCardVisible = !statusCardVisible"
            >
              <el-icon aria-hidden="true"><Odometer /></el-icon>
            </el-button>
            <el-button
              size="small"
              class="control-btn zoom-btn panel-icon-action"
              :aria-label="t('gnss.deviation.resetLayout')"
              :title="t('gnss.deviation.resetLayout')"
              @click="resetLayout"
            >
              <el-icon aria-hidden="true"><RefreshLeft /></el-icon>
            </el-button>
            <el-button
              size="small"
              class="control-btn clear-btn panel-icon-action"
              :aria-label="t('gnss.deviation.clear')"
              :title="t('gnss.deviation.clear')"
              @click="clearTrack"
            >
              <el-icon aria-hidden="true"><Delete /></el-icon>
            </el-button>
          </div>
        </div>
      </div>
    </div>
    <div
      v-show="currentView === 'deviation'"
      ref="visualContainerRef"
      class="deviation-visual-container"
    >
      <div v-show="layerMode === 'grid'" ref="chartContainerRef" class="chart-container">
        <canvas v-show="!comparisonActive" ref="canvasRef" class="chart"></canvas>
        <canvas
          v-show="comparisonActive"
          ref="comparisonCanvasRef"
          class="comparison-chart"
          data-testid="comparison-canvas"
          :data-current-time-ms="comparisonTargetTimeMs ?? ''"
        ></canvas>
        <canvas ref="axisCanvasRef" class="axis-layer"></canvas>
        <div
          v-show="tooltipVisible"
          ref="tooltipRef"
          class="deviation-tooltip"
          :style="tooltipStyle"
        >
          {{ tooltipText }}
        </div>
      </div>
      <div v-if="mapLayerReady" v-show="layerMode === 'map'" class="map-layer-container">
        <GnssMap
          ref="mapLayerRef"
          v-model:tracking="isTracking"
          v-model:point-size="pointSize"
          :active="currentView === 'deviation' && layerMode === 'map'"
          :view-sync="mapViewState"
          :overlay-track="overlayTrack"
          :antenna="trackAntenna"
          :show-toolbar="false"
          cache-visible-tiles
          @view-change="handleMapViewChange"
        />
      </div>

      <div class="scale-readout-container" :aria-label="scaleLabel">
        <span class="scale-readout-label">{{ scaleLabel }}</span>
        <span
          class="scale-readout-line"
          :style="{ width: `${scaleBarDisplayWidth}px` }"
          aria-hidden="true"
        ></span>
      </div>
      <div
        class="layer-switcher"
        :class="{ 'is-map': layerMode === 'map' }"
        role="group"
        :aria-label="t('gnss.deviation.layerToggle')"
      >
        <button
          type="button"
          class="layer-icon-button"
          :class="{ active: layerMode === 'grid' }"
          :aria-pressed="layerMode === 'grid'"
          :aria-label="t('gnss.deviation.gridLayer')"
          :title="t('gnss.deviation.gridLayer')"
          @click="selectLayer('grid')"
        >
          <el-icon><Grid /></el-icon>
        </button>
        <button
          type="button"
          class="layer-icon-button"
          :class="{ active: layerMode === 'map' }"
          :aria-pressed="layerMode === 'map'"
          :aria-label="t('gnss.deviation.mapLayer')"
          :title="
            comparisonActive ? t('gnss.deviation.comparisonOnlyGrid') : t('gnss.deviation.mapLayer')
          "
          :disabled="comparisonActive"
          @click="selectLayer('map')"
        >
          <el-icon><MapLocation /></el-icon>
        </button>
      </div>
    </div>

    <!-- 定位状态覆盖在图表行内，顶部工具栏换行时也不会遮住工具栏。 -->
    <div ref="floatingLayerRef" class="deviation-floating-layer">
      <section
        v-if="statusCardVisible && !orientationView"
        class="deviation-status-card"
        :class="{ 'is-compact': statusCardCompact }"
        :aria-label="t('gnss.deviation.positionStatus')"
        data-testid="deviation-status-card"
      >
        <div class="status-card-header">
          <div v-if="currentStats || comparisonActive" class="status-card-heading">
            <span
              class="status-card-indicator"
              :style="{ backgroundColor: currentStatusColor }"
            ></span>
            <el-select
              v-if="comparisonActive"
              v-model="comparisonStatsKey"
              size="small"
              class="comparison-stats-select"
              :aria-label="t('gnss.deviation.statisticsFor')"
              :title="trackLabel(comparisonStatsKey)"
              data-testid="comparison-stats-select"
            >
              <el-option
                v-for="track in availableComparisonTracks"
                :key="track.key"
                :label="comparisonToolbarLabel(track.key)"
                :value="track.key"
                :disabled="comparisonPoints(track.key).length === 0"
              />
            </el-select>
            <span v-else class="status-card-title">{{ t('gnss.deviation.positionStatus') }}</span>
          </div>
          <strong class="status-card-summary" :style="{ color: currentStatusColor }">
            {{ currentStatusLabel }}
          </strong>
          <button
            type="button"
            class="status-card-close"
            :aria-label="t('gnss.deviation.closeStatus')"
            :title="t('gnss.deviation.closeStatus')"
            @click="statusCardVisible = false"
          >
            <el-icon><Close /></el-icon>
          </button>
        </div>

        <div v-if="!statusCardCompact && currentStats" class="status-card-body">
          <div class="status-card-metrics">
            <div class="status-card-metric">
              <span>AVE</span>
              <span>E {{ formatStatMeters(currentStats.aveE) }}</span>
              <span>N {{ formatStatMeters(currentStats.aveN) }}</span>
              <span>U {{ formatStatMeters(currentVerticalStats?.aveU) }}</span>
            </div>
            <div class="status-card-metric">
              <span>STD</span>
              <span>E {{ formatStatMeters(currentStats.stdE) }}</span>
              <span>N {{ formatStatMeters(currentStats.stdN) }}</span>
              <span>U {{ formatStatMeters(currentVerticalStats?.stdU) }}</span>
            </div>
            <div class="status-card-metric status-card-metric-rms">
              <span>RMS</span>
              <span>E {{ formatStatMeters(currentStats.rmsE) }}</span>
              <span>N {{ formatStatMeters(currentStats.rmsN) }}</span>
              <span>U {{ formatStatMeters(currentVerticalStats?.rmsU) }}</span>
              <span>2D {{ formatStatMeters(currentStats.rms2dDoubled) }}</span>
            </div>
          </div>
        </div>
      </section>
    </div>

    <div
      v-show="currentView === 'position'"
      class="position-chart-grid"
      :class="{ 'is-expanded': expandedAxis !== null || horizontalErrorVisible }"
    >
      <GnssMetricTimeSeries
        v-if="horizontalErrorVisible"
        ref="horizontalSeriesRef"
        field="HORIZONTAL_ERROR"
        :label="t('gnss.deviation.horizontalError')"
        unit="m"
        :active="horizontalErrorVisible"
        :tracking="isTracking"
        :point-size="pointSize"
        v-bind="metricDifferenceBindings"
        @cursor-position="handleMetricCursor"
      />
      <GnssMetricTimeSeries
        v-show="axisVisible('E')"
        ref="eSeriesRef"
        :key="positionField('E')"
        :field="positionField('E')"
        :x-scrollbar="false"
        :label="t('gnss.deviation.axisE')"
        unit="m"
        :active="currentView === 'position' && axisVisible('E')"
        :tracking="isTracking"
        :point-size="pointSize"
        expandable
        :expanded="expandedAxis === 'E'"
        :expand-label="t('gnss.deviation.expandAxis')"
        :collapse-label="t('gnss.deviation.collapseAxis')"
        v-bind="metricReferenceBindings.E"
        @cursor-position="handleMetricCursor"
        @toggle-expand="toggleAxisExpand('E')"
      />
      <GnssMetricTimeSeries
        v-show="axisVisible('N')"
        ref="nSeriesRef"
        :key="positionField('N')"
        :field="positionField('N')"
        :x-scrollbar="false"
        :label="t('gnss.deviation.axisN')"
        unit="m"
        :active="currentView === 'position' && axisVisible('N')"
        :tracking="isTracking"
        :point-size="pointSize"
        expandable
        :expanded="expandedAxis === 'N'"
        :expand-label="t('gnss.deviation.expandAxis')"
        :collapse-label="t('gnss.deviation.collapseAxis')"
        v-bind="metricReferenceBindings.N"
        @cursor-position="handleMetricCursor"
        @toggle-expand="toggleAxisExpand('N')"
      />
      <!-- 最下方的 U 图提供共享时间滚动条，经视口广播同步 E/N/U。 -->
      <GnssMetricTimeSeries
        v-show="axisVisible('U')"
        ref="uSeriesRef"
        :key="positionField('U')"
        :field="positionField('U')"
        :label="t('gnss.deviation.axisU')"
        unit="m"
        :active="currentView === 'position' && axisVisible('U')"
        :tracking="isTracking"
        :point-size="pointSize"
        expandable
        :expanded="expandedAxis === 'U'"
        :expand-label="t('gnss.deviation.expandAxis')"
        :collapse-label="t('gnss.deviation.collapseAxis')"
        v-bind="metricReferenceBindings.U"
        @cursor-position="handleMetricCursor"
        @toggle-expand="toggleAxisExpand('U')"
      />
    </div>
    <div v-show="currentView === 'speed'" class="speed-chart-container">
      <GnssMetricTimeSeries
        ref="speedSeriesRef"
        field="SPEED"
        :label="t('gnss.deviation.speed')"
        unit="km/h"
        :active="currentView === 'speed'"
        :tracking="isTracking"
        :point-size="pointSize"
        v-bind="metricReferenceBindings.SPEED"
        @cursor-position="handleMetricCursor"
      />
    </div>
    <div
      v-show="currentView === 'satnum'"
      class="sat-num-chart-container"
      data-testid="sat-num-chart"
    >
      <GnssMetricTimeSeries
        ref="satNumSeriesRef"
        field="SATS_USED"
        :label="t('gnss.deviation.satNum')"
        unit=""
        :value-decimals="0"
        :axis-decimals="0"
        :active="currentView === 'satnum'"
        :tracking="isTracking"
        :point-size="pointSize"
        @cursor-position="handleMetricCursor"
      />
    </div>
    <GnssMovingBase
      v-if="orientationView"
      ref="movingBaseView"
      v-model:antenna="antenna"
      :baseline="currentView === 'baseline'"
      :tracking="isTracking"
      :point-size="pointSize"
      @cursor-position="handleMetricCursor"
    />
    <footer class="deviation-bottom-status" data-testid="deviation-bottom-status">
      <span class="bottom-status-message">{{ statusBarMessage }}</span>
      <span v-if="cursorStatusMessage" class="bottom-status-cursor">{{ cursorStatusMessage }}</span>
      <div v-if="!orientationView" class="bottom-status-quality">
        <el-select
          v-if="qualityTrackOptions.length > 1"
          v-model="qualityTrack"
          size="small"
          class="bottom-status-track-select"
          :aria-label="t('gnss.deviation.qualityTrack')"
          data-testid="quality-track-select"
        >
          <el-option
            v-for="track in qualityTrackOptions"
            :key="track"
            :label="comparisonToolbarLabel(track)"
            :value="track"
          />
        </el-select>
        <div class="bottom-status-legend">
          <span
            v-if="!comparisonActive && isTracking && currentQuality !== null"
            class="bottom-status-current-quality"
            :style="{ color: fixStatusColor(currentQuality) }"
            :data-quality="currentQuality"
            >{{ fixStatusShortLabel(currentQuality) }}</span
          >
          <span
            v-for="row in statusBarQualityRows"
            :key="row.quality"
            :style="{ color: fixStatusColor(row.quality) }"
            :data-quality="row.quality"
            >{{ fixStatusShortLabel(row.quality) }}:{{ row.count }} ({{ row.ratio }}%)</span
          >
        </div>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import {
  computed,
  inject,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  shallowRef,
  watch,
  nextTick,
  type Ref,
} from 'vue'
import { gnssDisplayContext } from '@/composables/gnss/GnssDisplayContext'
import { CircleDot } from '@lucide/vue'
import {
  Aim,
  Close,
  Delete,
  Flag,
  Grid,
  MapLocation,
  Odometer,
  RefreshLeft,
} from '@element-plus/icons-vue'
import { ElMessage } from '@/components/appMessage'
import { useNmea, numberToQuality } from '@/composables/gnss/useNmea'
import { useFileTimeline } from '@/composables/useFileTimeline'
import { useApplicationSelector } from '@/composables/useApplicationSelector'
import {
  fixStatusColor,
  fixStatusColorRgb01,
  fixStatusShortLabel,
} from '@/components/windows/gnss/fixStatusColors'
import {
  referenceQualityColor,
  referenceQualityColorRgb01,
  RTKPLOT_REFERENCE_COLORS,
} from '@/components/windows/gnss/referenceTrackColors'
import { useTheme } from '@/composables/useTheme'
import { usePersistentSelection } from '@/composables/usePersistentSelection'
import { createTrajectoryRenderer } from '@/core/render/createTrajectoryRenderer'
import { createMultiSeriesTrajectoryRenderer } from '@/core/render/createMultiSeriesTrajectoryRenderer'
import type { MultiSeriesTrajectoryRenderer } from '@/core/render/MultiSeriesTrajectoryRenderer'
import {
  compareTracks,
  parseTrackFile,
  readPrimaryTrackEpochs,
  toDeviationPoints,
  trackSpeedKmh,
  TRACK_TIME_TOLERANCE_MS,
  type TrackEpoch,
} from '@/core/gnss/DualTrack'
import type { GnssTextParser } from '@/core/data/GnssTextFormat'
import { findNearestTimeIndex, type MetricOverlaySample } from '@/core/gnss/MetricOverlay'
import { NumericEpochStore } from '@/core/gnss/NumericEpochStore'
import { t } from '@/i18n'
import type { TrajectoryRenderer } from '@/core/render/TrajectoryRenderer'
import GnssMetricTimeSeries from './GnssMetricTimeSeries.vue'
import GnssReferenceTrackManager from './GnssReferenceTrackManager.vue'
import GnssMovingBase from './GnssMovingBase.vue'
import type { AntennaRole } from '@/composables/gnss/useGnssAttitude'
import {
  MAX_GNSS_REFERENCE_TRACKS as MAX_REFERENCE_TRACKS,
  type GnssLaunch,
} from '@/core/handoff/AppHandoff'
import GnssMap, { type GnssMapViewSync, type GnssMapViewChange } from './GnssMap.vue'
import {
  clampVisibleSpan,
  clampViewportCenter,
  equalizeViewportScale,
  fitDeviationPoints,
  fitDeviationPointsAroundCenter,
  GNSS_MIN_VISIBLE_SPAN_METERS,
} from '@/core/deviation/DeviationViewport'
import {
  computeDeviationStats,
  computeVerticalStats,
  type DeviationStats,
} from '@/core/deviation/DeviationStats'
import { findPositionEpoch, recordingClockDifference } from '@/core/gnss/EpochSelection'
import { drawCurrentTrackMarker } from './drawCurrentTrackMarker'
import {
  ANTENNA_BLUE,
  baseToRoverArrow,
  drawDirection,
  gridAntennaPoint,
  useAntennaTrack,
  useOverlayTrack,
} from './movingBaseTrack'

const scopedDisplay = inject(gnssDisplayContext, null)
const {
  deviationPoints: plotData,
  attitude,
  mapTrackPoints,
  mapPositionEpochHistory,
  currentData,
  positionEpochHistory,
  speedEpochHistory,
  statusEpochHistory,
  clearData,
} = scopedDisplay?.data ?? useNmea()
const { satelliteCountEpochHistory } = scopedDisplay?.signals ?? useNmea()
const fileTimeline = scopedDisplay?.timeline ?? useFileTimeline()
const attitudeSource = attitude.source
const currentAttitude = attitude.current(fileTimeline)
const antenna = ref<AntennaRole>('rover')
const showOtherTrack = ref(true)
const movingBaseView = ref<InstanceType<typeof GnssMovingBase> | null>(null)
const { currentApplicationId } = useApplicationSelector()
const { chartTheme, resolvedTheme } = useTheme()

const LIMIT_METERS = 10000
const RENDER_QUEUE_TARGET_FRAMES = 2
const RENDER_MAX_POINTS_PER_FRAME = 128
const RENDER_BUDGET_MS = 4
const BULK_RENDER_THRESHOLD = 512

const canvasRef = ref<HTMLCanvasElement | null>(null)
const axisCanvasRef = ref<HTMLCanvasElement | null>(null)
const chartContainerRef = ref<HTMLDivElement | null>(null)
const visualContainerRef = ref<HTMLDivElement | null>(null)
const floatingLayerRef = ref<HTMLDivElement | null>(null)
const tooltipRef = ref<HTMLDivElement | null>(null)

let renderer: TrajectoryRenderer | null = null
let axisCtx: CanvasRenderingContext2D | null = null

let axisDpr = 1
let axisCssWidth = 0
let axisCssHeight = 0

const DEFAULT_POINT_SIZE = 10
const isTracking = ref(true)
const pointSize = ref(DEFAULT_POINT_SIZE)
const tooltipVisible = ref(false)
const tooltipText = ref('')
const tooltipStyle = ref<Record<string, string>>({})
const cursorStatusMessage = ref('')

const viewport = ref({
  xMin: -10,
  xMax: 10,
  yMin: -10,
  yMax: 10,
})

let trackingXHalfSpan = 10
let trackingYHalfSpan = 10

// 用户拖拽产生的偏移（相对于最新数据点），跟踪模式下保持此偏移不回中
let panOffsetX = 0
let panOffsetY = 0

let renderedPointCount = 0
let firstRenderedPoint: [number, number, number] | undefined
let lastOverviewOrigin: [number, number, number] | undefined

let nmeaUpdateFrame: number | null = null
let themeRefreshFrame: number | null = null

let resizeObserver: ResizeObserver | null = null
let resizeFrame: number | null = null
const statusCardVisible = ref(false)
const statusCardCompact = ref(false)
const mapLayerReady = ref(false)
const mapLayerRef = ref<InstanceType<typeof GnssMap> | null>(null)
const scaleLabel = ref('—')
const scaleBarLength = ref(52)
const scaleBarDisplayWidth = computed(() => Math.max(1, scaleBarLength.value))

let stopWatch: (() => void) | null = null
let stopThemeWatch: (() => void) | null = null
let stopTimelineWatch: (() => void) | null = null

type DeviationView = 'deviation' | 'position' | 'speed' | 'satnum'
type DeviationLayer = 'grid' | 'map'

const standardView = usePersistentSelection<DeviationView>('gnss-deviation:view', 'deviation', [
  'deviation',
  'position',
  'speed',
  'satnum',
])
type OrientationView = 'attitude' | 'baseline'
// Only an explicit Moving Base choice may override the last standard view on import.
const mbView = usePersistentSelection<OrientationView | 'standard'>(
  'gnss-deviation:mb-view',
  'standard',
  ['standard', 'attitude', 'baseline'],
)
const orientationView = ref<OrientationView | null>(null)
const currentView = computed<DeviationView | OrientationView>({
  get: () => orientationView.value ?? standardView.value,
  set: (view) => {
    if (view === 'attitude' || view === 'baseline') {
      orientationView.value = view
      if (attitudeSource.value === 'mb') mbView.value = view
    } else {
      orientationView.value = null
      mbView.value = 'standard'
      standardView.value = view
    }
  },
})
watch(
  attitudeSource,
  (source) => {
    antenna.value = 'rover'
    showOtherTrack.value = true
    if (source === 'mb') {
      orientationView.value = mbView.value === 'standard' ? null : mbView.value
    } else {
      orientationView.value = source === 'nmea' ? 'attitude' : null
    }
  },
  { immediate: true, flush: 'sync' },
)
const layerMode = ref<DeviationLayer>('grid')
const expandedAxis = ref<PositionAxis | null>(null)
const showHorizontalError = ref(false)

function axisVisible(axis: PositionAxis): boolean {
  return (
    !horizontalErrorVisible.value && (expandedAxis.value === null || expandedAxis.value === axis)
  )
}

function toggleAxisExpand(axis: PositionAxis): void {
  expandedAxis.value = expandedAxis.value === axis ? null : axis
}

const referenceTrackKeys = ['reference', 'reference2', 'reference3', 'reference4'] as const
type ReferenceTrackKey = (typeof referenceTrackKeys)[number]
type SolutionTrackKey = 'main' | ReferenceTrackKey
type ComparisonTrackKey = SolutionTrackKey | 'difference'
type MetricField = 'E' | 'N' | 'U' | 'SPEED'
type PositionAxis = Exclude<MetricField, 'SPEED'>
type ReferenceTrackSource = Pick<File, 'name' | 'text'> & { initiallyVisible?: boolean }
interface LoadedTrackFile {
  name: string
  format: GnssTextParser
  points: TrackEpoch[]
  timeline: NumericEpochStore
}

function emptyReferenceSlots(): Array<LoadedTrackFile | null> {
  return Array.from({ length: MAX_REFERENCE_TRACKS }, () => null)
}

const solutionTrackKeys: readonly SolutionTrackKey[] = ['main', ...referenceTrackKeys]
const comparisonCanvasRef = ref<HTMLCanvasElement | null>(null)
const referenceTrackInputRef = ref<HTMLInputElement | null>(null)
const referenceFiles = shallowRef<Array<LoadedTrackFile | null>>(emptyReferenceSlots())
const referenceTrackNames = reactive<Record<ReferenceTrackKey, string>>({
  reference: '',
  reference2: '',
  reference3: '',
  reference4: '',
})
const referenceOrigin = shallowRef<TrackEpoch | undefined>()
const replacementTarget = ref<ReferenceTrackKey | null>(null)
const selectedReferenceKey = ref<ReferenceTrackKey>('reference')
const loadingReference = ref(false)
const selectedComparisonTimeMs = ref<number | null>(null)
const comparisonStatsKey = ref<ComparisonTrackKey>('main')
const preferredQualityTrack = ref<SolutionTrackKey>('main')
const trackVisibility = reactive<Record<ComparisonTrackKey, boolean>>({
  main: true,
  reference: true,
  reference2: true,
  reference3: true,
  reference4: true,
  difference: false,
})
const REFERENCE_TRACK_COLORS = [referenceQualityColor(4), '#00796b', '#7b4bab', '#b26a00']
const differenceTrackColor = '#f56c6c'
const comparisonTracks: Array<{ key: ComparisonTrackKey; color: string }> = [
  { key: 'main', color: fixStatusColor(4) },
  ...referenceTrackKeys.map((key, index) => ({ key, color: REFERENCE_TRACK_COLORS[index] })),
  { key: 'difference', color: differenceTrackColor },
]
const comparisonColors: Record<ComparisonTrackKey, [number, number, number, number]> = {
  main: qualityToColor(4),
  reference: referenceQualityToColor(4),
  reference2: hexToRgba(REFERENCE_TRACK_COLORS[1]),
  reference3: hexToRgba(REFERENCE_TRACK_COLORS[2]),
  reference4: hexToRgba(REFERENCE_TRACK_COLORS[3]),
  difference: [245 / 255, 108 / 255, 108 / 255, 0.95],
}
let comparisonRenderer: MultiSeriesTrajectoryRenderer | null = null

function isReferenceTrack(track: string): track is ReferenceTrackKey {
  return referenceTrackKeys.includes(track as ReferenceTrackKey)
}

function referenceFileForTrack(track: ReferenceTrackKey): LoadedTrackFile | null {
  return referenceFiles.value[referenceTrackKeys.indexOf(track)] ?? null
}

const loadedReferenceFiles = computed(() =>
  referenceTrackKeys.flatMap((key) => {
    const file = referenceFileForTrack(key)
    return file ? [{ key, file }] : []
  }),
)
const referenceTrackCount = computed(() => loadedReferenceFiles.value.length)
const selectedReferenceFile = computed(
  () =>
    referenceFileForTrack(selectedReferenceKey.value) ??
    loadedReferenceFiles.value[0]?.file ??
    null,
)
const referenceTrackColor = computed(
  () => REFERENCE_TRACK_COLORS[referenceTrackKeys.indexOf(selectedReferenceKey.value)],
)
const mainTrackEpochs = computed(() => {
  void mapTrackPoints.value
  return readPrimaryTrackEpochs(
    mapPositionEpochHistory,
    positionEpochHistory.value,
    statusEpochHistory?.value,
  )
})
const hasMainTrack = computed(() => mainTrackEpochs.value.length > 0)
const availableReferenceTracks = computed(() =>
  comparisonTracks.filter(
    (track): track is { key: ReferenceTrackKey; color: string } =>
      isReferenceTrack(track.key) && referenceFileForTrack(track.key) !== null,
  ),
)
const availableComparisonTracks = computed(() =>
  comparisonTracks.filter(
    (track) =>
      (track.key !== 'difference' || hasMainTrack.value) &&
      (!isReferenceTrack(track.key) || referenceFileForTrack(track.key) !== null),
  ),
)
const referenceManagerItems = computed(() =>
  availableReferenceTracks.value.map((track) => {
    const file = referenceFileForTrack(track.key)!
    return {
      key: track.key,
      label: comparisonToolbarLabel(track.key),
      color: track.color,
      name: file.name,
      format: formatLabel(file.format),
      pointCount: file.points.length,
      visible: trackVisibility[track.key],
      selected: selectedReferenceKey.value === track.key,
    }
  }),
)

const commonTrackOrigin = computed(() => mainTrackEpochs.value[0] ?? referenceOrigin.value)
const comparisons = computed(
  () =>
    Object.fromEntries(
      referenceTrackKeys.map((key) => {
        const file = referenceFileForTrack(key)
        return [
          key,
          file
            ? compareTracks(
                mainTrackEpochs.value,
                file.points,
                TRACK_TIME_TOLERANCE_MS,
                commonTrackOrigin.value,
              )
            : null,
        ]
      }),
    ) as Record<ReferenceTrackKey, ReturnType<typeof compareTracks>>,
)
const comparison = computed(() => comparisons.value[selectedReferenceKey.value])
const comparisonActive = computed(() => referenceTrackCount.value > 0 && comparison.value !== null)
const differenceAvailable = computed(() => (comparison.value?.differences.length ?? 0) > 0)
const differenceViewActive = computed(
  () => currentView.value !== 'satnum' && trackVisibility.difference && differenceAvailable.value,
)
const horizontalErrorVisible = computed(
  () => currentView.value === 'position' && differenceViewActive.value && showHorizontalError.value,
)
const comparisonVisibility = computed<Record<ComparisonTrackKey, boolean>>(() => ({
  main: trackVisibility.main && !differenceViewActive.value,
  reference: trackVisibility.reference && !differenceViewActive.value,
  reference2:
    trackVisibility.reference2 &&
    referenceFileForTrack('reference2') !== null &&
    !differenceViewActive.value,
  reference3:
    trackVisibility.reference3 &&
    referenceFileForTrack('reference3') !== null &&
    !differenceViewActive.value,
  reference4:
    trackVisibility.reference4 &&
    referenceFileForTrack('reference4') !== null &&
    !differenceViewActive.value,
  difference: differenceViewActive.value,
}))
const referenceSpeedsKmh = computed<Record<ReferenceTrackKey, Array<number | null>>>(() => ({
  reference: trackSpeedKmh(comparisons.value.reference?.trackB ?? []),
  reference2: trackSpeedKmh(comparisons.value.reference2?.trackB ?? []),
  reference3: trackSpeedKmh(comparisons.value.reference3?.trackB ?? []),
  reference4: trackSpeedKmh(comparisons.value.reference4?.trackB ?? []),
}))
const referenceSpeedKmh = computed(() => referenceSpeedsKmh.value[selectedReferenceKey.value])
const fallbackSpeedSource = computed(() => {
  if (
    !comparisonActive.value ||
    speedEpochHistory.value.length > 0 ||
    mainTrackEpochs.value.length < 2
  ) {
    return null
  }
  const speeds = trackSpeedKmh(mainTrackEpochs.value)
  const store = new NumericEpochStore(['SPEED', 'QUALITY'])
  for (const [index, speed] of speeds.entries()) {
    if (speed === null) continue
    const epoch = mainTrackEpochs.value[index]
    store.append(new Date(epoch.timeMs).toISOString(), { SPEED: speed, QUALITY: epoch.quality })
  }
  return store
})
const metricReferencePoints = computed<Record<MetricField, MetricOverlaySample[]>>(() => {
  const reference =
    comparisonActive.value && comparisonVisibility.value[selectedReferenceKey.value]
      ? (comparison.value?.trackB ?? [])
      : []
  return {
    E: reference.map((point) => ({
      timeMs: point.timeMs,
      value: point.east,
      quality: point.quality,
    })),
    N: reference.map((point) => ({
      timeMs: point.timeMs,
      value: point.north,
      quality: point.quality,
    })),
    U: reference.map((point) => ({
      timeMs: point.timeMs,
      value: point.height === null ? null : point.up,
      quality: point.quality,
    })),
    SPEED: reference.map((point, index) => ({
      timeMs: point.timeMs,
      value: referenceSpeedKmh.value[index] ?? null,
      quality: point.quality,
    })),
  }
})

function metricReferenceTimeOffset(field: MetricField): number {
  if (field === 'SPEED' && fallbackSpeedSource.value) return 0
  const positions = positionEpochHistory.value
  const first = mainTrackEpochs.value[0]
  if (!first || positions.length === 0) return 0
  const positionStart = positions.getTimestamp(0)
  const speeds = speedEpochHistory.value
  if (field !== 'SPEED' || speeds.length === 0) return positionStart - first.timeMs
  // Keep the actual gap before the first speed observation and reconcile midnight rollover.
  const speedStart = speeds.getTimestamp(0)
  return speedStart - (first.timeMs + recordingClockDifference(speedStart, positionStart))
}

const differenceMetricSource = computed(() => {
  const store = new NumericEpochStore(['E', 'N', 'U', 'SPEED', 'HORIZONTAL_ERROR', 'QUALITY'])
  const tracks = comparison.value
  if (!tracks?.differences.length) return store

  const reportedSpeeds = speedEpochHistory.value
  const speedTimes = Array.from({ length: reportedSpeeds.length }, (_, index) =>
    reportedSpeeds.getTimestamp(index),
  )
  const speedOffset = speedTimes.length > 0 ? metricReferenceTimeOffset('SPEED') : 0
  const derivedMainSpeeds = trackSpeedKmh(tracks.trackA)
  const referenceSpeeds = referenceSpeedKmh.value
  for (const point of tracks.differences) {
    const speedIndex = findNearestTimeIndex(
      speedTimes,
      point.timeMs + speedOffset,
      TRACK_TIME_TOLERANCE_MS,
    )
    const reportedSpeed = speedIndex >= 0 ? reportedSpeeds.getValue('SPEED', speedIndex) : null
    const mainSpeed = reportedSpeed ?? derivedMainSpeeds[point.mainIndex]
    const refSpeed = referenceSpeeds[point.referenceIndex]
    store.append(new Date(point.timeMs).toISOString(), {
      E: point.east,
      N: point.north,
      U: point.up,
      SPEED: mainSpeed === null || refSpeed === null ? null : mainSpeed - refSpeed,
      HORIZONTAL_ERROR: Math.hypot(point.east, point.north),
      QUALITY: point.quality,
    })
  }
  return store
})

const metricDifferenceBindings = computed(() => ({
  differenceOnly: true,
  differenceColor: differenceTrackColor,
  primaryLabel: trackLabel('difference'),
  sourceOverride: differenceMetricSource.value,
  selectedTimeMs: comparisonTargetTimeMs.value,
  onSelectEpoch: selectComparisonEpoch,
}))

const trackAntenna = computed<AntennaRole>(() =>
  attitudeSource.value === 'mb' && !comparisonActive.value ? antenna.value : 'rover',
)
const alternatePosition = computed(() => trackAntenna.value !== 'rover')
const alternateTrack = useAntennaTrack(attitude, trackAntenna, 'grid')
const otherAntenna = computed<AntennaRole>(() =>
  trackAntenna.value === 'rover' ? 'base' : 'rover',
)
const overlayTrack = useOverlayTrack(
  attitude,
  computed(() => (showOtherTrack.value && !comparisonActive.value ? otherAntenna.value : null)),
)
function displayedPoints() {
  return alternateTrack.value?.points ?? plotData.value
}
function positionField(axis: 'E' | 'N' | 'U') {
  if (!alternatePosition.value) return axis
  return `BASE_${axis}` as const
}
const metricReferenceBindings = computed(() => {
  if (alternatePosition.value) {
    const selected = {
      primaryLabel: 'Base',
      sourceOverride: attitude.history.value,
      sourceRevision: attitude.revision.value,
    }
    return { E: selected, N: selected, U: selected, SPEED: {} }
  }
  if (
    differenceViewActive.value &&
    (currentView.value === 'position' || currentView.value === 'speed')
  ) {
    const difference = metricDifferenceBindings.value
    return { E: difference, N: difference, U: difference, SPEED: difference }
  }
  const shared = {
    referenceColor: referenceTrackColor.value,
    referenceColors: selectedReferenceKey.value === 'reference' ? RTKPLOT_REFERENCE_COLORS : {},
    referenceLabel: trackLabel(selectedReferenceKey.value),
    primaryLabel: trackLabel('main'),
    differenceLabel: trackLabel('difference'),
    primaryVisible: comparisonVisibility.value.main,
    selectedTimeMs: comparisonTargetTimeMs.value,
    onSelectEpoch: selectComparisonEpoch,
  }
  return {
    E: {
      ...shared,
      referencePoints: metricReferencePoints.value.E,
      referenceTimeOffset: metricReferenceTimeOffset('E'),
    },
    N: {
      ...shared,
      referencePoints: metricReferencePoints.value.N,
      referenceTimeOffset: metricReferenceTimeOffset('N'),
    },
    U: {
      ...shared,
      referencePoints: metricReferencePoints.value.U,
      referenceTimeOffset: metricReferenceTimeOffset('U'),
    },
    SPEED: {
      ...shared,
      referencePoints: metricReferencePoints.value.SPEED,
      referenceTimeOffset: metricReferenceTimeOffset('SPEED'),
      sourceOverride: fallbackSpeedSource.value,
    },
  }
})

const comparisonSeriesPoints = computed<
  Record<ComparisonTrackKey, Array<[number, number, number]>>
>(() => ({
  main: toDeviationPoints(comparison.value?.trackA ?? []),
  reference: toDeviationPoints(comparisons.value.reference?.trackB ?? []),
  reference2: toDeviationPoints(comparisons.value.reference2?.trackB ?? []),
  reference3: toDeviationPoints(comparisons.value.reference3?.trackB ?? []),
  reference4: toDeviationPoints(comparisons.value.reference4?.trackB ?? []),
  difference: toDeviationPoints(comparison.value?.differences ?? []),
}))
const isDifferenceStats = computed(
  () => comparisonActive.value && comparisonStatsKey.value === 'difference',
)

function comparisonPoints(track: ComparisonTrackKey): Array<[number, number, number]> {
  return comparisonSeriesPoints.value[track]
}

function comparisonTrackEpochs(track: ComparisonTrackKey) {
  if (track === 'main') return comparison.value?.trackA ?? []
  if (track === 'difference') return comparison.value?.differences ?? []
  return comparisons.value[track]?.trackB ?? []
}

function canToggleTrack(track: ComparisonTrackKey): boolean {
  if (track === 'difference') return currentView.value !== 'satnum' && differenceAvailable.value
  return comparisonPoints(track).length > 0
}

function toggleComparisonTrack(track: ComparisonTrackKey): void {
  if (!canToggleTrack(track)) return
  if (differenceViewActive.value && track !== 'difference') {
    // 退出差值视图时不修改此前的 Main / Ref 可见性。
    trackVisibility.difference = false
    return
  }
  trackVisibility[track] = !trackVisibility[track]
}

const qualityTrackOptions = computed(() => {
  if (!comparisonActive.value) return []
  return solutionTrackKeys.filter(
    (track) =>
      comparisonPoints(track).length > 0 &&
      (differenceViewActive.value || comparisonVisibility.value[track]),
  )
})

const qualityTrack = computed({
  get: (): SolutionTrackKey | undefined => {
    const options = qualityTrackOptions.value
    const preferred = preferredQualityTrack.value
    return options.includes(preferred) ? preferred : options[0]
  },
  set: (track: SolutionTrackKey) => {
    preferredQualityTrack.value = track
  },
})

function trackLabel(track: ComparisonTrackKey): string {
  if (track === 'main') return t('gnss.deviation.mainTrack')
  if (track === 'difference') {
    return availableReferenceTracks.value.length > 1
      ? t('gnss.deviation.trackDifferenceFor', {
          reference: comparisonToolbarLabel(selectedReferenceKey.value),
        })
      : t('gnss.deviation.trackDifference')
  }
  const custom = referenceTrackNames[track].trim()
  if (custom) return custom
  const index = referenceTrackKeys.indexOf(track)
  return index === 0
    ? t('gnss.deviation.referenceTrack')
    : `${t('gnss.deviation.referenceTrack')} ${index + 1}`
}

function comparisonToolbarLabel(track: ComparisonTrackKey): string {
  if (track === 'difference') return trackLabel(track)
  if (track === 'main') return t('gnss.deviation.mainTrackShort')
  const custom = referenceTrackNames[track].trim()
  if (custom) return custom
  const index = referenceTrackKeys.indexOf(track)
  return index === 0 ? t('gnss.deviation.referenceTrackShort') : `Ref${index + 1}`
}

function comparisonSeriesTitle(track: ComparisonTrackKey): string {
  const label = trackLabel(track)
  return differenceViewActive.value ? `${label} · ${t('gnss.deviation.exitDifference')}` : label
}

function formatLabel(format: GnssTextParser): string {
  return format === 'nmea' ? 'NMEA' : 'RTKLIB POS'
}

const referenceFileTitle = computed(() => {
  const files = loadedReferenceFiles.value
  if (files.length === 0) return t('gnss.deviation.loadReferenceTrack')
  if (files.length === 1) {
    const file = files[0].file
    return `${file.name} · ${formatLabel(file.format)} · ${file.points.length}`
  }
  return files
    .map(
      ({ key, file }) =>
        `${comparisonToolbarLabel(key)}: ${file.name} · ${formatLabel(file.format)} · ${file.points.length}`,
    )
    .join('\n')
})
const comparisonMatchTitle = computed(() =>
  comparison.value?.differences.length
    ? t('gnss.deviation.matchedEpochs', {
        count: comparison.value.differences.length,
        tolerance: TRACK_TIME_TOLERANCE_MS,
      })
    : t('gnss.deviation.noMatchedEpochs', { tolerance: TRACK_TIME_TOLERANCE_MS }),
)

function comparisonEpoch(track: ComparisonTrackKey, index: number) {
  if (track === 'main') return comparison.value?.trackA[index]
  if (track === 'difference') return comparison.value?.differences[index]
  return comparisons.value[track]?.trackB[index]
}

const comparisonEpochTimes = computed<Record<ComparisonTrackKey, number[]>>(() => ({
  main: comparison.value?.trackA.map((epoch) => epoch.timeMs) ?? [],
  reference: comparisons.value.reference?.trackB.map((epoch) => epoch.timeMs) ?? [],
  reference2: comparisons.value.reference2?.trackB.map((epoch) => epoch.timeMs) ?? [],
  reference3: comparisons.value.reference3?.trackB.map((epoch) => epoch.timeMs) ?? [],
  reference4: comparisons.value.reference4?.trackB.map((epoch) => epoch.timeMs) ?? [],
  difference: comparison.value?.differences.map((epoch) => epoch.timeMs) ?? [],
}))

function comparisonIndexAtTime(
  track: ComparisonTrackKey,
  timeMs: number | null,
  toleranceMs = TRACK_TIME_TOLERANCE_MS,
): number {
  const times = comparisonEpochTimes.value[track]
  return timeMs === null ? times.length - 1 : findNearestTimeIndex(times, timeMs, toleranceMs)
}

function mainTimelineTimeMs(): number | null {
  const first = mainTrackEpochs.value[0]
  const history = mapPositionEpochHistory
  if (!first || history.length === 0) return null
  const elapsed = fileTimeline.elapsedFor(history)
  const index = history.findNearestElapsedTime(elapsed)
  const utc = history.getValue('UTC_TIME', index)
  // Carry the cursor's exact clock through even if the map has no fix at this epoch.
  return utc === null ? first.timeMs + elapsed : utc + elapsed - history.getElapsedTime(index)
}

/** Use the timeline's shared clock during file playback. */
const comparisonTargetTimeMs = computed<number | null>(() => {
  if (!comparisonActive.value) return null
  if (fileTimeline.active.value && !fileTimeline.indexing.value) {
    const mainTime = mainTimelineTimeMs()
    if (mainTime !== null) return mainTime
    const source = selectedReferenceFile.value?.timeline
    if (source && fileTimeline.usesSource(source)) {
      return source.getTimestamp(fileTimeline.cursorIndex.value)
    }
  }
  return selectedComparisonTimeMs.value
})

function comparisonCurrentPoint(track: ComparisonTrackKey): [number, number, number] | undefined {
  const points = comparisonPoints(track)
  if (points.length === 0) return undefined
  const index = comparisonIndexAtTime(track, comparisonTargetTimeMs.value)
  return index >= 0 ? points[index] : undefined
}

function selectComparisonEpoch(timeMs: number): void {
  if (!comparisonActive.value || !Number.isFinite(timeMs)) return
  selectedComparisonTimeMs.value = timeMs
  const history = mapPositionEpochHistory
  if (fileTimeline.active.value && !fileTimeline.indexing.value) {
    const first = mainTrackEpochs.value[0]
    const source = selectedReferenceFile.value?.timeline
    if (first && history.length) {
      fileTimeline.seekEpoch(history, history.findNearestElapsedTime(timeMs - first.timeMs))
    } else if (source && fileTimeline.usesSource(source)) {
      fileTimeline.seekElapsedTime(timeMs - source.getTimestamp(0))
    }
  } else if (!fileTimeline.active.value) {
    // 实时模式暂停自动跟随，否则下一次数据刷新会立即覆盖用户选中的历元。
    isTracking.value = false
  }
  drawAxisLayer()
  drawCurrentPosition()
}

function handleReferenceTrackInput(event: Event): void {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  const replacement = replacementTarget.value
  input.value = ''
  replacementTarget.value = null
  if (files.length) void loadReferenceTracks(() => files, replacement ?? undefined)
}

function desktopReference(path: string): ReferenceTrackSource {
  return {
    name: path.split(/[\\/]/).pop() || path,
    text: async () => (await window.ipcRenderer.invoke('read-file-utf8', path)) as string,
  }
}

const pendingGnssReferences = inject<Ref<GnssLaunch | undefined> | null>(
  'pendingGnssReferences',
  null,
)
if (pendingGnssReferences) {
  watch(
    pendingGnssReferences,
    (launch) => {
      if (!launch || currentApplicationId.value !== 'gnss') return
      pendingGnssReferences.value = undefined
      // Keep visibility tied to the requested file even if an earlier file fails to parse.
      void loadReferenceTracks(() =>
        launch.references.map((path, index) => ({
          ...desktopReference(path),
          initiallyVisible: !launch.hideReferences && index === 0,
        })),
      )
    },
    { immediate: true },
  )
}

async function pickDesktopReferenceTracks(multi: boolean): Promise<ReferenceTrackSource[]> {
  const paths = await window.electronAPI.openFileDialog({
    scope: 'gnss-deviation-reference',
    multi,
    filters: [
      {
        name: t('gnss.deviation.referenceTrackFiles'),
        extensions: ['nmea', 'pos', 'csv', 'txt', 'log'],
      },
      { name: t('gnss.deviation.allFiles'), extensions: ['*'] },
    ],
  })
  return (paths ?? []).map(desktopReference)
}

async function chooseReferenceTrack(): Promise<void> {
  const desktop = window.electronAPI
  const ipc = window.ipcRenderer
  replacementTarget.value = null
  if (!desktop?.openFileDialog || !ipc?.invoke) {
    referenceTrackInputRef.value?.click()
    return
  }
  await loadReferenceTracks(() => pickDesktopReferenceTracks(true))
}

async function loadReferenceTracks(
  select: () => ReferenceTrackSource[] | Promise<ReferenceTrackSource[]>,
  replacement?: ReferenceTrackKey,
): Promise<void> {
  if (loadingReference.value) return
  if (replacement && !referenceFileForTrack(replacement)) return
  const previousCount = referenceTrackCount.value
  const remaining = replacement ? 1 : MAX_REFERENCE_TRACKS - previousCount
  if (remaining <= 0) {
    ElMessage.warning(t('gnss.deviation.referenceLimit', { limit: MAX_REFERENCE_TRACKS }))
    return
  }
  const applicationId = currentApplicationId.value
  const isCurrentApplication = () => currentApplicationId.value === applicationId
  loadingReference.value = true
  try {
    const files = await select()
    if (!isCurrentApplication()) return
    const accepted = files.slice(0, remaining)
    const loaded: Array<{ file: LoadedTrackFile; visible: boolean }> = []
    for (const file of accepted) {
      try {
        const contents = await file.text()
        if (!isCurrentApplication()) return
        const parsed = parseTrackFile(contents)
        if (!parsed || parsed.points.length === 0) {
          ElMessage.warning(t('gnss.deviation.noTrackData', { name: file.name }))
          continue
        }
        const timeline = new NumericEpochStore(['QUALITY'])
        for (const point of [...parsed.points].sort((a, b) => a.timeMs - b.timeMs)) {
          timeline.append(new Date(point.timeMs).toISOString(), [point.quality])
        }
        loaded.push({
          file: { name: file.name, format: parsed.format, points: parsed.points, timeline },
          visible: file.initiallyVisible ?? true,
        })
      } catch {
        if (isCurrentApplication()) {
          ElMessage.error(t('gnss.deviation.importFailed', { name: file.name }))
        }
      }
    }
    if (!isCurrentApplication()) return
    if (loaded.length > 0) {
      const next = [...referenceFiles.value]
      let addedKey: ReferenceTrackKey | undefined
      if (replacement) {
        if (!referenceFileForTrack(replacement)) return
        next[referenceTrackKeys.indexOf(replacement)] = loaded[0].file
      } else {
        const emptyKeys = referenceTrackKeys.filter((key) => !referenceFileForTrack(key))
        loaded.forEach(({ file, visible }, index) => {
          const key = emptyKeys[index]
          next[referenceTrackKeys.indexOf(key)] = file
          trackVisibility[key] = visible
        })
        addedKey = emptyKeys[0]
      }
      referenceFiles.value = next
      if (!referenceOrigin.value) {
        referenceOrigin.value = loadedReferenceFiles.value[0]?.file.points[0]
      }
      selectedComparisonTimeMs.value = null
      isTracking.value = false
      if (addedKey) {
        selectedReferenceKey.value = addedKey
        comparisonStatsKey.value = !trackVisibility[addedKey]
          ? 'main'
          : differenceAvailable.value
            ? 'difference'
            : addedKey
        trackVisibility.difference = false
        if (previousCount === 0) currentView.value = 'deviation'
        layerMode.value = 'grid'
      }
    }
    if (files.length > accepted.length) {
      ElMessage.warning(t('gnss.deviation.referenceLimit', { limit: MAX_REFERENCE_TRACKS }))
    }
  } catch {
    if (isCurrentApplication()) {
      ElMessage.error(t('gnss.deviation.openReferenceTrackFailed'))
    }
  } finally {
    loadingReference.value = false
  }
}

function selectReferenceTrack(track: string): void {
  if (!isReferenceTrack(track) || !referenceFileForTrack(track)) return
  selectedReferenceKey.value = track
}

function toggleReferenceTrack(track: string): void {
  if (!isReferenceTrack(track) || !referenceFileForTrack(track)) return
  if (differenceViewActive.value) trackVisibility.difference = false
  trackVisibility[track] = !trackVisibility[track]
}

async function replaceReferenceTrack(track: string): Promise<void> {
  if (!isReferenceTrack(track) || !referenceFileForTrack(track)) return
  const desktop = window.electronAPI
  const ipc = window.ipcRenderer
  if (!desktop?.openFileDialog || !ipc?.invoke) {
    replacementTarget.value = track
    referenceTrackInputRef.value?.click()
    return
  }
  await loadReferenceTracks(() => pickDesktopReferenceTracks(false), track)
}

function renameReferenceTrack(track: string, name: string): void {
  if (!isReferenceTrack(track) || !referenceFileForTrack(track)) return
  referenceTrackNames[track] = name.trim()
}

function removeReferenceTrack(track: string): void {
  if (!isReferenceTrack(track) || !referenceFileForTrack(track)) return
  if (referenceTrackCount.value === 1) {
    clearReferenceTrack()
    return
  }
  hideTooltip()
  clearReferenceTimeline(referenceFileForTrack(track))
  const next = [...referenceFiles.value]
  next[referenceTrackKeys.indexOf(track)] = null
  referenceFiles.value = next
  referenceTrackNames[track] = ''
  trackVisibility[track] = true
  if (selectedReferenceKey.value === track) {
    selectedReferenceKey.value = loadedReferenceFiles.value[0]?.key ?? 'reference'
  }
  if (comparisonStatsKey.value === track) {
    comparisonStatsKey.value = selectedReferenceKey.value
  }
  if (preferredQualityTrack.value === track) {
    preferredQualityTrack.value = selectedReferenceKey.value
  }
  nextTick(() => {
    syncComparisonRenderer()
    if (currentView.value === 'deviation') resetZoom()
  })
}

function clearReferenceTrack(): void {
  hideTooltip()
  clearReferenceTimeline(selectedReferenceFile.value)
  selectedComparisonTimeMs.value = null
  referenceFiles.value = emptyReferenceSlots()
  referenceOrigin.value = undefined
  replacementTarget.value = null
  selectedReferenceKey.value = 'reference'
  comparisonStatsKey.value = 'main'
  preferredQualityTrack.value = 'main'
  trackVisibility.main = true
  for (const key of referenceTrackKeys) {
    referenceTrackNames[key] = ''
    trackVisibility[key] = true
  }
  trackVisibility.difference = false
  comparisonRenderer?.clear()
  nextTick(() => {
    if (currentView.value === 'deviation') {
      resetZoom()
      scheduleNmeaUpdate()
    } else {
      resetLayout()
    }
  })
}

function syncComparisonRenderer(): void {
  if (!comparisonRenderer) return
  for (const { key } of comparisonTracks) {
    comparisonRenderer.setSeriesVisible(key, comparisonVisibility.value[key])
    comparisonRenderer.setSeriesData(key, comparisonActive.value ? comparisonPoints(key) : [])
  }
  comparisonRenderer.setPointSize(pointSize.value)
  const { xMin, xMax, yMin, yMax } = viewport.value
  comparisonRenderer.setViewport(xMin, xMax, yMin, yMax)
  comparisonRenderer.render()
  drawAxisLayer()
  drawCurrentPosition()
  if (comparisonCanvasRef.value) {
    comparisonCanvasRef.value.dataset.currentTimeMs =
      comparisonTargetTimeMs.value === null ? '' : String(comparisonTargetTimeMs.value)
  }
}

function clearReferenceTimeline(file: LoadedTrackFile | null): void {
  if (file && fileTimeline.usesSource(file.timeline)) fileTimeline.clearTimeline()
}

watch(currentApplicationId, () => {
  if (referenceTrackCount.value > 0) clearReferenceTrack()
})

watch(
  [selectedReferenceFile, () => mainTrackEpochs.value.length > 0],
  ([file, hasMain], [previous]) => {
    if (file !== previous || hasMain) clearReferenceTimeline(previous)
    if (file && !hasMain && !fileTimeline.active.value) {
      fileTimeline.attachTimeline(file.timeline, { mode: 'loaded' })
    }
  },
)

watch(referenceFiles, () => {
  nextTick(() => {
    syncComparisonRenderer()
    if (comparisonActive.value && currentView.value === 'deviation') resetZoom()
  })
})
watch(selectedReferenceKey, () => {
  nextTick(() => {
    syncComparisonRenderer()
    if (differenceViewActive.value && currentView.value === 'deviation') resetZoom()
  })
})
watch(differenceAvailable, (available) => {
  if (available) return
  trackVisibility.difference = false
  if (comparisonStatsKey.value === 'difference') {
    comparisonStatsKey.value = selectedReferenceKey.value
  }
})
watch(differenceViewActive, (active) => {
  if (!active) showHorizontalError.value = false
})
watch(comparisonVisibility, (visibility, previous) => {
  if (!comparisonActive.value || !comparisonRenderer) return
  hideTooltip()
  for (const { key } of comparisonTracks) {
    comparisonRenderer.setSeriesVisible(key, visibility[key])
  }
  if (visibility.difference !== previous.difference) {
    resetZoom()
  } else if (currentView.value === 'deviation') {
    drawAxisLayer()
    drawCurrentPosition()
  }
})
watch(mainTrackEpochs, (current, previous) => {
  if (!comparisonActive.value) return
  if (
    current.length > 0 &&
    previous.length === 0 &&
    differenceAvailable.value &&
    trackVisibility[selectedReferenceKey.value]
  ) {
    comparisonStatsKey.value = 'difference'
  } else if (!current.length && comparisonStatsKey.value === 'main') {
    comparisonStatsKey.value = selectedReferenceKey.value
  }
  nextTick(() => {
    syncComparisonRenderer()
    if (
      current[0]?.timeMs !== previous[0]?.timeMs ||
      (current.length > 0 && previous.length === 0)
    ) {
      if (currentView.value === 'deviation') resetZoom()
    }
    if (isTracking.value && currentView.value === 'deviation') applyTrackingViewport()
  })
})
watch(comparisonStatsKey, () => {
  drawAxisLayer()
  drawCurrentPosition()
})

const currentStatusPoint = computed<[number, number, number] | undefined>(() => {
  if (comparisonActive.value) return comparisonCurrentPoint(comparisonStatsKey.value)
  if (attitudeSource.value === 'mb') return currentPlotPoint()
  const timelinePoint = getTimelinePositionPoint()
  if (timelinePoint) return timelinePoint
  const points = plotData.value
  return points.length > 0 ? points[points.length - 1] : undefined
})

const currentStatusLabel = computed(() => {
  const point = currentStatusPoint.value
  if (!point) return t('gnss.deviation.statusUnavailable')
  return isDifferenceStats.value ? trackLabel('difference') : numberToQuality(point[2])
})

const currentStatusColor = computed(() => {
  const point = currentStatusPoint.value
  if (!point) return 'var(--app-text-muted)'
  if (comparisonActive.value) {
    return comparisonPointColor(comparisonStatsKey.value, point[2])
  }
  const [r, g, b] = qualityToRgb(point[2])
  return `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, 1)`
})

const mapViewState = computed<GnssMapViewSync | null>(() => {
  const { firstLongitude, firstLatitude } = currentData.value
  if (mapTrackPoints.value.length === 0 || firstLongitude === null || firstLatitude === null) {
    return null
  }
  const widthPixels = Math.max(
    1,
    axisCssWidth ||
      chartContainerRef.value?.clientWidth ||
      visualContainerRef.value?.clientWidth ||
      1,
  )
  let centerE = (viewport.value.xMin + viewport.value.xMax) / 2
  let centerN = (viewport.value.yMin + viewport.value.yMax) / 2
  if (isTracking.value && !comparisonActive.value && mapPositionEpochHistory.length > 0) {
    const history = mapPositionEpochHistory
    const index = fileTimeline.active.value
      ? history.findNearestElapsedTime(fileTimeline.elapsedFor(history))
      : history.length - 1
    const selected = currentAttitude.value?.[trackAntenna.value]
    const longitude = alternatePosition.value
      ? (selected?.longitude ?? null)
      : history.getValue('LONGITUDE', index)
    const latitude = alternatePosition.value
      ? (selected?.latitude ?? null)
      : history.getValue('LATITUDE', index)
    if (longitude !== null && latitude !== null) {
      centerE =
        (longitude - firstLongitude) * 111320 * Math.cos((firstLatitude * Math.PI) / 180) +
        panOffsetX
      centerN = (latitude - firstLatitude) * 110574 + panOffsetY
    }
  }
  return {
    centerE,
    centerN,
    // Use the same fixed origin as the ENU parser, including when the file
    // timeline is positioned before the final map point.
    anchorE: 0,
    anchorN: 0,
    anchorLongitude: firstLongitude,
    anchorLatitude: firstLatitude,
    spanMeters: Math.max(GNSS_MIN_VISIBLE_SPAN_METERS, viewport.value.xMax - viewport.value.xMin),
    widthPixels,
  }
})

// 位置/速度图实例：工具栏 reset/clear 在这些视图下转发给它们
const eSeriesRef = ref<InstanceType<typeof GnssMetricTimeSeries> | null>(null)
const nSeriesRef = ref<InstanceType<typeof GnssMetricTimeSeries> | null>(null)
const uSeriesRef = ref<InstanceType<typeof GnssMetricTimeSeries> | null>(null)
const horizontalSeriesRef = ref<InstanceType<typeof GnssMetricTimeSeries> | null>(null)
const speedSeriesRef = ref<InstanceType<typeof GnssMetricTimeSeries> | null>(null)
const satNumSeriesRef = ref<InstanceType<typeof GnssMetricTimeSeries> | null>(null)

/** 工具栏「重置布局」：偏差图重置轨迹视口；位置/速度图重置各轴（fit/居中/清手动范围） */
function resetLayout(): void {
  if (orientationView.value) {
    movingBaseView.value?.resetLayout()
    return
  }
  if (currentView.value === 'deviation') {
    if (layerMode.value === 'map') {
      mapLayerRef.value?.resetLayout?.()
      return
    }
    resetZoom()
    return
  }
  if (currentView.value === 'position') {
    if (horizontalErrorVisible.value) {
      horizontalSeriesRef.value?.resetLayout()
    } else {
      const positionSeries = { E: eSeriesRef, N: nSeriesRef, U: uSeriesRef }
      const axis = expandedAxis.value
      if (axis) positionSeries[axis].value?.resetLayout()
      else for (const series of Object.values(positionSeries)) series.value?.resetLayout()
    }
  } else if (currentView.value === 'speed') {
    speedSeriesRef.value?.resetLayout()
  } else {
    satNumSeriesRef.value?.resetLayout()
  }
}

function selectLayer(layer: DeviationLayer): void {
  if (comparisonActive.value && layer === 'map') return
  if (layerMode.value === layer) return
  if (layer === 'map') mapLayerReady.value = true
  layerMode.value = layer
  if (layer === 'grid') {
    requestAnimationFrame(() => {
      if (currentView.value === 'deviation') {
        drawAxisLayer()
        drawCurrentPosition()
      }
    })
  }
}

function handleMapViewChange(view: GnssMapViewChange): void {
  if (
    currentView.value !== 'deviation' ||
    layerMode.value !== 'map' ||
    !Number.isFinite(view.spanMeters) ||
    view.spanMeters <= 0 ||
    !Number.isFinite(view.widthPixels) ||
    view.widthPixels <= 0
  ) {
    return
  }
  const height = Math.max(1, visualContainerRef.value?.clientHeight || axisCssHeight)
  const ySpan = view.spanMeters * (height / view.widthPixels)
  const step = niceTickStep(Math.min(view.spanMeters, ySpan))
  scaleLabel.value = formatScaleLabel(step)
  scaleBarLength.value = (step / view.spanMeters) * view.widthPixels

  const { centerE, centerN } = view
  if (
    view.synchronized ||
    centerE === undefined ||
    centerN === undefined ||
    !Number.isFinite(centerE) ||
    !Number.isFinite(centerN)
  ) {
    return
  }
  // Map gestures update the shared viewport before the next live epoch can
  // apply tracking, preserving the user's zoom and offset from the track.
  updateViewport(
    centerE - view.spanMeters / 2,
    centerE + view.spanMeters / 2,
    centerN - ySpan / 2,
    centerN + ySpan / 2,
  )
  syncTrackingSpans()
  const trackingPoint = getTrackingCenterPoint()
  if (trackingPoint) {
    panOffsetX = (viewport.value.xMin + viewport.value.xMax) / 2 - trackingPoint[0]
    panOffsetY = (viewport.value.yMin + viewport.value.yMax) / 2 - trackingPoint[1]
  }
}

// 用悬浮层所在的图表行判断状态卡是否要缩为一行，不计工具栏和底栏高度。
const STATUS_CARD_COMPACT_MAX_WIDTH = 840
const STATUS_CARD_COMPACT_MAX_HEIGHT = 520

function updateStatusCardCompact(): void {
  const container = floatingLayerRef.value
  if (!container) return
  statusCardCompact.value =
    container.clientWidth < STATUS_CARD_COMPACT_MAX_WIDTH ||
    container.clientHeight < STATUS_CARD_COMPACT_MAX_HEIGHT
}

// 文件与实时数据使用不同的默认视口：文件全览，数据接入跟随最新历元。
// 只在输入模式变化时设置默认值，用户之后手动切换 Track 不会被逐帧覆盖。
watch(
  [fileTimeline.active, fileTimeline.indexing],
  ([active]) => {
    isTracking.value = !active
  },
  { immediate: true },
)

watch(currentView, (view) => {
  cursorStatusMessage.value = ''
  if (view === 'satnum') trackVisibility.difference = false
  if (view !== 'deviation') {
    cancelScheduledNmeaUpdate()
  } else {
    scheduleNmeaUpdate()
  }
})

function scheduleThemeRefresh(): void {
  if (themeRefreshFrame !== null) cancelAnimationFrame(themeRefreshFrame)
  themeRefreshFrame = requestAnimationFrame(() => {
    themeRefreshFrame = requestAnimationFrame(() => {
      themeRefreshFrame = null
      if (currentView.value === 'deviation') {
        drawAxisLayer()
        drawCurrentPosition()
      }
    })
  })
}

const DRAG_THRESHOLD_PX = 3
let isDragging = false
let dragStartClientX = 0
let dragStartClientY = 0
let dragLastClientX = 0
let dragLastClientY = 0
let dragHasMoved = false

function formatDistance(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const numericValue = Number(value)
  if (Math.abs(numericValue) < 0.01) return `${(numericValue * 100).toFixed(2)} cm`
  return `${numericValue.toFixed(2)} m`
}

/** 轴刻度纯数字（rtkplot numText 口径：小数位由刻度步长决定，单位集中到右下角标尺） */
function formatTickNumber(value: number, step: number): string {
  const decimals = Math.min(4, Math.max(0, Math.floor(0.9 - Math.log10(step))))
  return value.toFixed(decimals)
}

/** rtkplot 口径刻度单位：mm/cm/m/km 择一 */
function formatScaleLabel(meters: number): string {
  if (meters < 0.0099) return `${Number((meters * 1000).toPrecision(3))} mm`
  if (meters < 0.999) return `${(meters * 100).toFixed(0)} cm`
  if (meters < 999) return `${meters.toFixed(0)} m`
  return `${(meters / 1000).toFixed(0)} km`
}

function qualityToRgb(quality: number): [number, number, number] {
  return fixStatusColorRgb01(quality)
}

function qualityToColor(quality: number): [number, number, number, number] {
  const [r, g, b] = qualityToRgb(quality)
  return [r, g, b, 1]
}

function referenceQualityToColor(quality: number): [number, number, number, number] {
  const [r, g, b] = referenceQualityColorRgb01(quality)
  return [r, g, b, 0.9]
}

function hexToRgba(color: string, alpha = 0.9): [number, number, number, number] {
  return [
    Number.parseInt(color.slice(1, 3), 16) / 255,
    Number.parseInt(color.slice(3, 5), 16) / 255,
    Number.parseInt(color.slice(5, 7), 16) / 255,
    alpha,
  ]
}

function comparisonPointColor(track: ComparisonTrackKey, quality: number): string {
  if (track === 'main') return fixStatusColor(quality)
  if (track === 'reference') return referenceQualityColor(quality)
  return comparisonTracks.find((item) => item.key === track)?.color ?? 'var(--app-text-muted)'
}

function dataToScreenX(x: number): number {
  if (axisCssWidth <= 0) return 0
  const { xMin, xMax } = viewport.value
  return ((x - xMin) / (xMax - xMin)) * axisCssWidth
}

function dataToScreenY(y: number): number {
  if (axisCssHeight <= 0) return 0
  const { yMin, yMax } = viewport.value
  return axisCssHeight - ((y - yMin) / (yMax - yMin)) * axisCssHeight
}

function niceTickStep(span: number, targetTicks = 12): number {
  if (!Number.isFinite(span) || span <= 0) return 1
  const rough = span / targetTicks
  const exp = Math.floor(Math.log10(rough))
  const fraction = rough / Math.pow(10, exp)
  let step = 10
  if (fraction <= 2) step = 2
  else if (fraction <= 5) step = 5
  return Math.max(GNSS_MIN_VISIBLE_SPAN_METERS, step * Math.pow(10, exp))
}

function drawAxisLayer(): void {
  if (!axisCtx || !axisCanvasRef.value) return

  const width = axisCssWidth
  const height = axisCssHeight
  const colors = chartTheme.value
  const ctx = axisCtx

  ctx.save()
  ctx.setTransform(axisDpr, 0, 0, axisDpr, 0, 0)
  ctx.clearRect(0, 0, width, height)

  const { xMin, xMax, yMin, yMax } = viewport.value
  // 两轴共用同一步长：等比例视口下网格为正方形，且比稀疏的 6 格线密一倍
  const step = niceTickStep(Math.min(xMax - xMin, yMax - yMin))
  const xStep = step
  const yStep = step

  const xStart = Math.ceil(xMin / xStep) * xStep
  const xEnd = Math.floor(xMax / xStep) * xStep
  const yStart = Math.ceil(yMin / yStep) * yStep
  const yEnd = Math.floor(yMax / yStep) * yStep

  ctx.strokeStyle = colors.grid
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.font = '12px sans-serif'
  // 轴数值用主文字色：textMuted 在浅色主题下偏灰难以辨认
  ctx.fillStyle = colors.text

  // Vertical grid lines and x-axis labels at the bottom edge.
  ctx.textAlign = 'center'
  ctx.textBaseline = 'top'
  for (let x = xStart; x <= xEnd + 1e-9; x += xStep) {
    const sx = dataToScreenX(x)
    ctx.beginPath()
    ctx.moveTo(sx, 0)
    ctx.lineTo(sx, height)
    ctx.stroke()
    ctx.fillText(formatTickNumber(x, xStep), sx, height - 18)
  }

  // Horizontal grid lines and y-axis labels at the left edge.
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  for (let y = yStart; y <= yEnd + 1e-9; y += yStep) {
    const sy = dataToScreenY(y)
    ctx.beginPath()
    ctx.moveTo(0, sy)
    ctx.lineTo(width, sy)
    ctx.stroke()
    ctx.fillText(formatTickNumber(y, yStep), 8, sy)
  }

  // Origin cross lines (solid, slightly thicker).
  ctx.setLineDash([])
  ctx.strokeStyle = colors.border
  ctx.lineWidth = 1.5
  if (xMin <= 0 && xMax >= 0) {
    const sx = dataToScreenX(0)
    ctx.beginPath()
    ctx.moveTo(sx, 0)
    ctx.lineTo(sx, height)
    ctx.stroke()
  }
  if (yMin <= 0 && yMax >= 0) {
    const sy = dataToScreenY(0)
    ctx.beginPath()
    ctx.moveTo(0, sy)
    ctx.lineTo(width, sy)
    ctx.stroke()
  }

  // The hidden grid must not overwrite the visible map's scale readout.
  const barLength = dataToScreenX(step) - dataToScreenX(0)
  if (layerMode.value === 'grid' && barLength > 0) {
    scaleBarLength.value = barLength
    scaleLabel.value = formatScaleLabel(step)
  }

  ctx.restore()
}

/** 统计缓存：仅当数据量或首点引用变化时重算（跟踪模式每帧重绘轴层） */
let statsCache: DeviationStats | null = null
let statsCacheLength = -1
let statsCacheFirst: readonly number[] | undefined

const comparisonStats = {
  main: computed(() => computeDeviationStats(comparisonPoints('main'))),
  reference: computed(() => computeDeviationStats(comparisonPoints('reference'))),
  reference2: computed(() => computeDeviationStats(comparisonPoints('reference2'))),
  reference3: computed(() => computeDeviationStats(comparisonPoints('reference3'))),
  reference4: computed(() => computeDeviationStats(comparisonPoints('reference4'))),
  difference: computed(() => computeDeviationStats(comparisonPoints('difference'))),
}

function deviationStats(): DeviationStats | null {
  if (comparisonActive.value) return comparisonStats[comparisonStatsKey.value].value
  const points = displayedPoints()
  if (statsCacheLength === points.length && statsCacheFirst === points[0]) return statsCache
  statsCache = computeDeviationStats(points)
  statsCacheLength = points.length
  statsCacheFirst = points[0]
  return statsCache
}

const currentStats = computed(() => deviationStats())
const qualityTrackStats = computed(() => {
  const track = qualityTrack.value
  return track ? comparisonStats[track].value : null
})
const qualityTrackEpochs = computed(() => {
  const track = qualityTrack.value
  return track ? comparisonTrackEpochs(track) : []
})

function qualityRateRows(counts: ReadonlyMap<number, number>, total: number) {
  return [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([quality, count]) => ({
      quality,
      count,
      ratio: ((count / total) * 100).toFixed(2),
    }))
}

const currentVerticalStats = computed(() => {
  if (comparisonActive.value) {
    const points = comparisonTrackEpochs(comparisonStatsKey.value)
    return computeVerticalStats(points.map((point) => point.up))
  }
  const history = alternateTrack.value?.history ?? positionEpochHistory.value
  const up = positionField('U')
  return computeVerticalStats(
    Array.from({ length: history.length }, (_, index) => history.getValue(up, index)),
  )
})

function timelineMetricEpoch(
  store: NumericEpochStore,
  field: string,
  trackTimeMs: number | null = null,
) {
  if (store.length === 0) return undefined
  const index =
    trackTimeMs !== null
      ? store.findNearestElapsedTime(trackTimeMs - store.getTimestamp(0))
      : fileTimeline.active.value
        ? store.findNearestElapsedTime(fileTimeline.elapsedFor(store))
        : store.length - 1
  if (index < 0) return undefined
  if (
    trackTimeMs !== null &&
    Math.abs(store.getTimestamp(index) - trackTimeMs) > TRACK_TIME_TOLERANCE_MS
  ) {
    return undefined
  }
  return {
    timeLabel: store.formatTime(index),
    value: store.getValue(field, index),
    quality: store.getValue('QUALITY', index) ?? 0,
  }
}

const currentSatNumEpoch = computed(() =>
  timelineMetricEpoch(satelliteCountEpochHistory.value, 'SATS_USED'),
)
const currentSpeedEpoch = computed(() => {
  const track = qualityTrack.value
  if (track && isReferenceTrack(track)) {
    const index = comparisonIndexAtTime(track, comparisonTargetTimeMs.value)
    const epoch = comparisonEpoch(track, index)
    return epoch
      ? {
          timeLabel: epoch.timeLabel,
          value: referenceSpeedsKmh.value[track][index] ?? null,
          quality: epoch.quality,
        }
      : undefined
  }
  const fallback = fallbackSpeedSource.value
  return fallback
    ? timelineMetricEpoch(fallback, 'SPEED', comparisonTargetTimeMs.value)
    : timelineMetricEpoch(speedEpochHistory.value, 'SPEED')
})
const statusTimelineTimeMs = computed(() => {
  if (comparisonActive.value) return comparisonTargetTimeMs.value
  return fileTimeline.active.value ? mainTimelineTimeMs() : null
})
const currentTrackEpoch = computed(() => {
  const track = comparisonActive.value ? qualityTrack.value : 'main'
  if (!track) return undefined
  const tolerance = comparisonActive.value ? TRACK_TIME_TOLERANCE_MS : Infinity
  const index = comparisonIndexAtTime(track, statusTimelineTimeMs.value, tolerance)
  return comparisonEpoch(track, index)
})
const currentQuality = computed(() => {
  if (currentView.value === 'satnum') return currentSatNumEpoch.value?.quality ?? null
  if (currentView.value === 'speed') return currentSpeedEpoch.value?.quality ?? null
  if (alternatePosition.value) return currentStatusPoint.value?.[2] ?? null
  return currentTrackEpoch.value?.quality ?? null
})

/** Use the same UTC epoch as the Rover status bar, even when a missing fix was skipped. */
function antennaTimeLabel(history: NumericEpochStore, index: number) {
  const map = mapPositionEpochHistory
  if (map.length) {
    const timestamp = history.getTimestamp(index)
    const i = map.findNearestElapsedTime(timestamp - map.getTimestamp(0))
    if (i >= 0 && map.getTimestamp(i) === timestamp) {
      const utc = map.getValue('UTC_TIME', i)
      if (utc !== null) return new Date(utc).toISOString().replace('T', ' ').replace('Z', ' UTC')
    }
  }
  return `GPST ${history.formatTime(index)}`
}

const statusBarMessage = computed(() => {
  if (
    alternatePosition.value &&
    (currentView.value === 'position' || currentView.value === 'deviation')
  ) {
    const track = alternateTrack.value
    if (currentView.value === 'deviation' && !isTracking.value && track) {
      const { history, firstEpoch, lastEpoch, points } = track
      if (!points.length) return t('gnss.movingBase.noPoint')
      return `[1] ${antennaTimeLabel(history, firstEpoch)} - ${antennaTimeLabel(history, lastEpoch)} : N = ${points.length}`
    }
    const reading = currentAttitude.value
    if (!reading || !reading[antenna.value]) return t('gnss.movingBase.noPoint')
    const history = attitude.history.value
    const coords = (['E', 'N', 'U'] as const).map(
      (axis) =>
        axis + ' = ' + formatStatMeters(history.getValue(positionField(axis), reading.index)),
    )
    const quality = isTracking.value ? ', Q = ' : ''
    return `[1] ${antennaTimeLabel(history, reading.index)} : ${coords.join(', ')}${quality}`
  }
  if (orientationView.value) {
    const h = currentAttitude.value?.heading
    const p = currentAttitude.value?.pitch
    const heading = h == null ? '—' : ((Math.round(h * 100) % 36000) / 100).toFixed(2) + '°'
    return (
      t('gnss.movingBase.trueHeading') +
      ' ' +
      heading +
      (attitudeSource.value === 'mb'
        ? '  ·  ' + t('gnss.movingBase.pitch') + ' ' + (p == null ? '—' : p.toFixed(2) + '°')
        : '')
    )
  }
  const comparing = comparisonActive.value
  const satNumView = currentView.value === 'satnum'
  if (comparing && !qualityTrack.value) return t('gnss.deviation.statusUnavailable')

  if (isTracking.value) {
    const quality =
      comparing && currentQuality.value !== null ? fixStatusShortLabel(currentQuality.value) : ''
    if (satNumView) {
      const epoch = currentSatNumEpoch.value
      if (!comparing && epoch) return `[1] ${epoch.timeLabel} : NS = ${epoch.value ?? '—'}, Q = `
    } else if (currentView.value === 'speed') {
      const epoch = currentSpeedEpoch.value
      if (epoch) {
        const speed = epoch.value?.toFixed(3) ?? '—'
        return `[1] ${epoch.timeLabel} : SPEED = ${speed} km/h, Q = ${quality}`
      }
    } else {
      const epoch = currentTrackEpoch.value
      if (epoch) {
        return `[1] ${epoch.timeLabel} : E = ${formatStatMeters(epoch.east)}, N = ${formatStatMeters(epoch.north)}, U = ${formatStatMeters(epoch.up)}, Q = ${quality}`
      }
    }
    if (!comparing) return t('gnss.deviation.statusUnavailable')
  }

  if (satNumView && !comparing) {
    const store = satelliteCountEpochHistory.value
    if (store.length === 0) return t('gnss.deviation.statusUnavailable')
    return `[1] ${store.formatTime(0)} - ${store.formatTime(store.length - 1)} : N = ${store.length}`
  }
  const points = comparing ? qualityTrackEpochs.value : mainTrackEpochs.value
  if (points.length === 0) return t('gnss.deviation.statusUnavailable')
  const stats = comparing ? qualityTrackStats.value : currentStats.value
  return `[1] ${points[0].timeLabel} - ${points.at(-1)!.timeLabel} : N = ${stats?.count ?? points.length}`
})
const statusBarQualityRows = computed(() => {
  if (comparisonActive.value) {
    const stats = qualityTrackStats.value
    if (!stats) return []
    const counts = new Map(stats.qualityCounts)
    if (!counts.has(4)) counts.set(4, 0)
    return qualityRateRows(counts, stats.count)
  }
  if (isTracking.value) return []
  if (currentView.value !== 'satnum') {
    const stats = currentStats.value
    return stats ? qualityRateRows(stats.qualityCounts, stats.count) : []
  }
  const store = satelliteCountEpochHistory.value
  const counts = new Map<number, number>()
  for (let index = 0; index < store.length; index += 1) {
    const quality = store.getValue('QUALITY', index) ?? 0
    counts.set(quality, (counts.get(quality) ?? 0) + 1)
  }
  return qualityRateRows(counts, store.length)
})

function formatStatMeters(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const abs = Math.abs(value)
  if (abs >= 100) return `${value.toFixed(1)} m`
  if (abs >= 1) return `${value.toFixed(3)} m`
  return `${value.toFixed(4)} m`
}

/**
 * rtkplot 风格统计信息层：画在轴层右上角空白处。
 * 内容对齐 rtkplot drawTrackStatistics / updateInfoSolution：
 * 当前解状态（时间线光标或最新点）、点数 N、解质量分布、AVE/STD/RMS(E/N) 与 2D RMS。
 */
function drawStatsOverlay(): void {
  if (!axisCtx || !axisCanvasRef.value) return
  const colors = chartTheme.value
  const ctx = axisCtx
  const width = axisCssWidth
  const height = axisCssHeight
  if (width <= 0 || height <= 0) return

  const currentPoint = currentPlotPoint()
  const lines: Array<{ text: string; color?: string; strong?: boolean }> = []

  if (currentPoint) {
    const [r, g, b] = qualityToRgb(currentPoint[2])
    lines.push({
      text: `${t('gnss.deviation.statsCurrent')}: ${numberToQuality(currentPoint[2])}`,
      color: `rgba(${Math.round(r * 255)}, ${Math.round(g * 255)}, ${Math.round(b * 255)}, 1)`,
      strong: true,
    })
  }

  // A normal dashboard card keeps the current fix visible without covering the
  // track. Full statistics also have to fit the available space after measuring.
  const compact = width < 620 || height < 340
  const stats = compact ? null : deviationStats()

  if (stats && !compact) {
    lines.push({ text: `N = ${stats.count.toLocaleString()}` })
    for (const [quality, count] of [...stats.qualityCounts.entries()].sort((a, b) => a[0] - b[0])) {
      const ratio = ((count / stats.count) * 100).toFixed(2)
      lines.push({ text: `${numberToQuality(quality)} ${count} (${ratio}%)` })
    }
    lines.push({
      text: `AVE = E: ${formatStatMeters(stats.aveE)}, N: ${formatStatMeters(stats.aveN)}`,
    })
    lines.push({
      text: `STD = E: ${formatStatMeters(stats.stdE)}, N: ${formatStatMeters(stats.stdN)}`,
    })
    lines.push({
      text: `RMS = E: ${formatStatMeters(stats.rmsE)}, N: ${formatStatMeters(stats.rmsN)}, 2D: ${formatStatMeters(stats.rms2dDoubled)}`,
    })
  }

  if (lines.length === 0) return

  ctx.save()
  ctx.setTransform(axisDpr, 0, 0, axisDpr, 0, 0)
  ctx.font = '11px sans-serif'
  ctx.textAlign = 'right'
  ctx.textBaseline = 'top'

  const lineHeight = 15
  const paddingX = 10
  const paddingY = 8
  const measuredWidth = () => Math.max(...lines.map((line) => ctx.measureText(line.text).width))
  let maxLineWidth = measuredWidth()
  if (
    lines.length > 1 &&
    (maxLineWidth + paddingX * 2 > width * 0.6 ||
      lines.length * lineHeight + paddingY * 2 > height * 0.5)
  ) {
    lines.splice(currentPoint ? 1 : 0)
    if (!lines.length) {
      ctx.restore()
      return
    }
    maxLineWidth = measuredWidth()
  }
  const boxWidth = Math.min(maxLineWidth + paddingX * 2, Math.max(1, width - 16))
  const boxHeight = lines.length * lineHeight + paddingY * 2
  const boxX = Math.max(8, width - boxWidth - 10)
  const boxY = 10

  ctx.fillStyle = colors.surface
  ctx.strokeStyle = colors.border
  ctx.lineWidth = 1
  ctx.beginPath()
  if (typeof ctx.roundRect === 'function') ctx.roundRect(boxX, boxY, boxWidth, boxHeight, 6)
  else ctx.rect(boxX, boxY, boxWidth, boxHeight)
  ctx.fill()
  ctx.stroke()

  lines.forEach((line, index) => {
    ctx.fillStyle = line.color ?? colors.text
    ctx.fillText(
      line.text,
      boxX + boxWidth - paddingX,
      boxY + paddingY + index * lineHeight,
      Math.max(1, boxWidth - paddingX * 2),
    )
  })
  ctx.restore()
}

function drawCurrentPosition(): void {
  if (!axisCtx || axisCssWidth <= 0 || axisCssHeight <= 0) return
  const ctx = axisCtx
  const radius = 2 * Math.max(2, (pointSize.value * 1.2) / 2)

  ctx.save()
  ctx.setTransform(axisDpr, 0, 0, axisDpr, 0, 0)
  if (overlayTrack.value.length) {
    const sx = dataToScreenX(1) - dataToScreenX(0)
    const sy = dataToScreenY(1) - dataToScreenY(0)
    ctx.save()
    ctx.translate(dataToScreenX(0), dataToScreenY(0))
    ctx.scale(sx, sy)
    ctx.lineWidth = 1.8 / Math.abs(sx)
    ctx.strokeStyle = ANTENNA_BLUE
    ctx.setLineDash([5 / Math.abs(sx), 4 / Math.abs(sx)])
    for (const chunk of overlayTrack.value) ctx.stroke(chunk.path)
    ctx.restore()
  }
  if (comparisonActive.value) {
    for (const key of ['difference', 'main', ...referenceTrackKeys] as ComparisonTrackKey[]) {
      if (!comparisonVisibility.value[key]) continue
      const latest = comparisonCurrentPoint(key)
      if (!latest) continue
      drawCurrentTrackMarker(
        ctx,
        dataToScreenX(latest[0]),
        dataToScreenY(latest[1]),
        radius,
        comparisonPointColor(key, latest[2]),
        axisDpr,
      )
    }
  } else {
    const a = currentAttitude.value
    const latestPoint = currentPlotPoint()
    if (latestPoint) {
      const [x, y, quality] = latestPoint
      const px = dataToScreenX(x),
        py = dataToScreenY(y)
      // The toggle controls history only. A paired epoch always shows the physical link.
      const other = a?.mb && gridAntennaPoint(attitude.history.value, a.index, otherAntenna.value)
      if (other) {
        const primary = { x: px, y: py }
        const secondary = { x: dataToScreenX(other[0]), y: dataToScreenY(other[1]) }
        const [rover, base] =
          trackAntenna.value === 'rover' ? [primary, secondary] : [secondary, primary]
        ctx.strokeStyle = ANTENNA_BLUE
        ctx.lineWidth = 2
        ctx.beginPath()
        ctx.moveTo(base.x, base.y)
        ctx.lineTo(rover.x, rover.y)
        ctx.stroke()
        drawCurrentTrackMarker(ctx, secondary.x, secondary.y, radius * 0.75, ANTENNA_BLUE, axisDpr)
        const arrow = baseToRoverArrow(base, rover, radius, { x: axisCssWidth, y: axisCssHeight })
        if (arrow) drawDirection(ctx, arrow.x, arrow.y, arrow.angle)
      }
      drawCurrentTrackMarker(ctx, px, py, radius, fixStatusColor(quality), axisDpr)
      if (!a?.mb && a?.heading != null) drawDirection(ctx, px, py, a.heading, radius + 12)
    }
  }
  ctx.restore()
}

function currentPlotPoint(): [number, number, number] | undefined {
  if (attitudeSource.value === 'mb') {
    const reading = currentAttitude.value
    if (!reading?.[trackAntenna.value]) return undefined
    return gridAntennaPoint(attitude.history.value, reading.index, trackAntenna.value)
  }
  return getTimelinePositionPoint() ?? getLatestRenderedPoint()
}

function getTimelinePositionPoint(): [number, number, number] | undefined {
  if (comparisonActive.value || !fileTimeline.active.value) return undefined
  const history = positionEpochHistory.value
  if (history.length === 0) return undefined
  const index = history.findNearestElapsedTime(fileTimeline.elapsedFor(history))
  if (index < 0) return undefined
  const east = history.getValue('E', index)
  const north = history.getValue('N', index)
  if (east === null || north === null) return undefined
  return [east, north, history.getValue('QUALITY', index) ?? 0]
}

function comparisonTrackingPoints(): Array<[number, number, number]> {
  return comparisonTracks
    .filter(({ key }) => comparisonVisibility.value[key])
    .map(({ key }) => comparisonCurrentPoint(key))
    .filter((point): point is [number, number, number] => point !== undefined)
}

/** 双轨迹以两个同历元点的包围盒中心跟踪，避免只追主轨迹而遗漏参考轨迹。 */
function getTrackingCenterPoint(): [number, number, number] | undefined {
  if (comparisonActive.value) {
    const points = comparisonTrackingPoints()
    if (points.length < 2) return points[0]
    return [
      (Math.min(...points.map((point) => point[0])) +
        Math.max(...points.map((point) => point[0]))) /
        2,
      (Math.min(...points.map((point) => point[1])) +
        Math.max(...points.map((point) => point[1]))) /
        2,
      0,
    ]
  }
  return currentPlotPoint()
}

/** 跟踪保持用户缩放；两点超出当前窗口时仅扩大到足以同时显示。 */
function applyTrackingViewport(): void {
  const center = getTrackingCenterPoint()
  if (!center) {
    renderer?.render()
    drawAxisLayer()
    drawCurrentPosition()
    return
  }
  if (comparisonActive.value) {
    const points = comparisonTrackingPoints()
    if (points.length > 1) {
      trackingXHalfSpan = Math.max(
        trackingXHalfSpan,
        (Math.max(...points.map((point) => point[0])) -
          Math.min(...points.map((point) => point[0]))) /
          2 +
          GNSS_MIN_VISIBLE_SPAN_METERS,
      )
      trackingYHalfSpan = Math.max(
        trackingYHalfSpan,
        (Math.max(...points.map((point) => point[1])) -
          Math.min(...points.map((point) => point[1]))) /
          2 +
          GNSS_MIN_VISIBLE_SPAN_METERS,
      )
    }
  }
  const centerX = center[0] + panOffsetX
  const centerY = center[1] + panOffsetY
  updateViewport(
    centerX - trackingXHalfSpan,
    centerX + trackingXHalfSpan,
    centerY - trackingYHalfSpan,
    centerY + trackingYHalfSpan,
  )
}

function updateViewport(xMin: number, xMax: number, yMin: number, yMax: number): void {
  // 统一入口：先按容器宽高比做等比例修正（x/y 每像素米数一致，轨迹形状真实），
  // 再把整体钳制在 ±LIMIT 内（只动中心不动跨度，比例不被破坏）
  const equalized = equalizeViewportScale(
    { xMin, xMax, yMin, yMax },
    axisCssHeight > 0 ? axisCssWidth / axisCssHeight : 1,
  )
  const next = clampViewportCenter(equalized, LIMIT_METERS)
  viewport.value = next
  renderer?.setViewport(next.xMin, next.xMax, next.yMin, next.yMax)
  comparisonRenderer?.setViewport(next.xMin, next.xMax, next.yMin, next.yMax)
  drawAxisLayer()
  drawCurrentPosition()
}

/** 从当前（已等比例的）视口同步跟踪半跨度，跟踪循环沿用同一比例 */
function syncTrackingSpans(): void {
  trackingXHalfSpan = (viewport.value.xMax - viewport.value.xMin) / 2
  trackingYHalfSpan = (viewport.value.yMax - viewport.value.yMin) / 2
}

function getLatestRenderedPoint(): [number, number, number] | undefined {
  if (comparisonActive.value) return comparisonTrackingPoints()[0]
  if (renderedPointCount <= 0) return undefined
  const points = displayedPoints()
  return points[Math.min(renderedPointCount, points.length) - 1]
}

function syncRendererData(): boolean {
  if (comparisonActive.value) return false
  if (!renderer) return false

  const points = displayedPoints()
  const firstChanged =
    points.length > 0 && renderedPointCount > 0 && points[0] !== firstRenderedPoint
  const resetNeeded = firstChanged || points.length < renderedPointCount

  if (resetNeeded) {
    renderer.clear()
    const { xMin, xMax, yMin, yMax } = viewport.value
    renderer.setViewport(xMin, xMax, yMin, yMax)
    renderedPointCount = 0
  }

  renderer.setLineBreaks(alternateTrack.value?.breaks)
  firstRenderedPoint = points[0]
  const remaining = points.length - renderedPointCount
  if (remaining <= 0) return false

  // File import publishes thousands of points in one reactive update. Upload
  // that backlog in one renderer batch; the per-point RAF path is reserved for
  // live data and otherwise can take tens of seconds to catch up.
  if (remaining >= BULK_RENDER_THRESHOLD) {
    renderer.addPointsBatch(points.slice(renderedPointCount))
    renderedPointCount = points.length
    return false
  }

  const targetCount = Math.min(
    RENDER_MAX_POINTS_PER_FRAME,
    Math.max(1, Math.ceil(remaining / RENDER_QUEUE_TARGET_FRAMES)),
  )
  const startedAt = performance.now()
  let processedCount = 0

  while (renderedPointCount < points.length && processedCount < targetCount) {
    const [x, y, q] = points[renderedPointCount]
    renderer.addPoint(x, y, q)
    renderedPointCount += 1
    processedCount += 1
    if (processedCount >= 2 && performance.now() - startedAt >= RENDER_BUDGET_MS) break
  }

  return renderedPointCount < points.length
}

function overviewPoints() {
  const points = displayedPoints()
  if (!overlayTrack.value.length) return points
  return points.concat(overlayTrack.value.flatMap((part) => part.bounds))
}

/** A stationary viewport makes the physical offset visible when changing antennas. */
function keepAntennaViewport(points: [number, number, number][]) {
  const origin = attitudeSource.value === 'mb' ? plotData.value[0] : undefined
  const sameFile = origin && origin === lastOverviewOrigin
  lastOverviewOrigin = origin
  const { xMin, xMax, yMin, yMax } = viewport.value
  return sameFile && points.some(([e, n]) => e >= xMin && e <= xMax && n >= yMin && n <= yMax)
}

function handleNmeaUpdate(): boolean {
  if (comparisonActive.value) {
    syncComparisonRenderer()
    if (isTracking.value) applyTrackingViewport()
    return false
  }
  if (!renderer) return false

  const points = displayedPoints()
  const sourceChanged =
    points.length !== renderedPointCount || (points.length > 0 && points[0] !== firstRenderedPoint)
  const hasMorePoints = syncRendererData()

  if (
    fileTimeline.active.value &&
    !isTracking.value &&
    sourceChanged &&
    !hasMorePoints &&
    visualContainerRef.value &&
    !keepAntennaViewport(points)
  ) {
    const { clientWidth, clientHeight } = visualContainerRef.value
    const fitted = fitDeviationPoints(
      overviewPoints(),
      clientWidth / Math.max(1, clientHeight),
      GNSS_MIN_VISIBLE_SPAN_METERS,
    )
    if (fitted) {
      panOffsetX = 0
      panOffsetY = 0
      updateViewport(fitted.xMin, fitted.xMax, fitted.yMin, fitted.yMax)
      syncTrackingSpans()
      return false
    }
  }

  // 拖拽中只更新数据渲染，不改变视口，避免视图跳动
  if (isDragging) {
    renderer.render()
    drawAxisLayer()
    drawCurrentPosition()
    return hasMorePoints
  }

  if (isTracking.value) {
    // 视口中心 = 跟踪点（回放时为时间线光标点）+ 用户拖拽偏移，保持当前跨度
    applyTrackingViewport()
  } else {
    renderer.render()
    drawAxisLayer()
    drawCurrentPosition()
  }

  return hasMorePoints
}

function scheduleNmeaUpdate(): void {
  if (document.hidden || currentView.value !== 'deviation' || nmeaUpdateFrame !== null) return
  nmeaUpdateFrame = requestAnimationFrame(() => {
    nmeaUpdateFrame = null
    if (handleNmeaUpdate()) scheduleNmeaUpdate()
  })
}

function cancelScheduledNmeaUpdate(): void {
  if (nmeaUpdateFrame !== null) {
    cancelAnimationFrame(nmeaUpdateFrame)
    nmeaUpdateFrame = null
  }
}

function handleDocumentVisibilityChange(): void {
  if (
    !document.hidden &&
    currentView.value === 'deviation' &&
    (renderedPointCount !== displayedPoints().length || displayedPoints()[0] !== firstRenderedPoint)
  ) {
    scheduleNmeaUpdate()
  }
}

function toggleTracking(): void {
  isTracking.value = !isTracking.value
  if (!renderer) return
  const latestPoint = getTrackingCenterPoint()
  if (!latestPoint) return

  if (isTracking.value) {
    if (!fileTimeline.active.value) selectedComparisonTimeMs.value = null
    // 开启跟踪：清除选点和拖拽偏移，并将主、参考当前点都纳入视口。
    panOffsetX = 0
    panOffsetY = 0
    trackingXHalfSpan = (viewport.value.xMax - viewport.value.xMin) / 2
    trackingYHalfSpan = (viewport.value.yMax - viewport.value.yMin) / 2
    applyTrackingViewport()
  }
}

function resetZoom(): void {
  if (!renderer || !chartContainerRef.value) return
  const points = comparisonActive.value
    ? comparisonTracks.flatMap(({ key }) =>
        comparisonVisibility.value[key] ? comparisonPoints(key) : [],
      )
    : overviewPoints()

  // 重置布局时清除用户拖拽偏移
  panOffsetX = 0
  panOffsetY = 0

  const width = visualContainerRef.value?.clientWidth || axisCssWidth
  const height = visualContainerRef.value?.clientHeight || axisCssHeight
  const aspectRatio = width / height
  const trackCenter = getTrackingCenterPoint()

  const newViewport =
    !comparisonActive.value && isTracking.value && points.length > 0 && trackCenter
      ? fitDeviationPointsAroundCenter(
          points,
          trackCenter[0],
          trackCenter[1],
          aspectRatio,
          GNSS_MIN_VISIBLE_SPAN_METERS,
        )
      : fitDeviationPoints(points, aspectRatio, GNSS_MIN_VISIBLE_SPAN_METERS)

  if (!newViewport) {
    trackingXHalfSpan = 10
    trackingYHalfSpan = 10
    updateViewport(-10, 10, -10, 10)
    syncTrackingSpans()
    return
  }

  updateViewport(newViewport.xMin, newViewport.xMax, newViewport.yMin, newViewport.yMax)
  syncTrackingSpans()
}

function clearTrack(): void {
  cancelScheduledNmeaUpdate()
  if (comparisonActive.value) {
    clearReferenceTrack()
    return
  }
  renderer?.clear()
  renderedPointCount = 0
  firstRenderedPoint = undefined
  lastOverviewOrigin = undefined
  panOffsetX = 0
  panOffsetY = 0
  statsCache = null
  statsCacheLength = -1
  statsCacheFirst = undefined
  updateViewport(-10, 10, -10, 10)
  clearData()
  fileTimeline.clearTimeline()
}

function updatePointSize(): void {
  renderer?.setPointSize(pointSize.value)
  comparisonRenderer?.setPointSize(pointSize.value)
  drawAxisLayer()
  drawCurrentPosition()
}

function resetPointSize(event: MouseEvent): void {
  const target = event.target
  if (
    !(target instanceof Element) ||
    !target.closest('.el-slider__button-wrapper, .el-slider__button')
  ) {
    return
  }
  event.preventDefault()
  event.stopPropagation()
  pointSize.value = DEFAULT_POINT_SIZE
  updatePointSize()
}

function handleWheel(e: WheelEvent): void {
  e.preventDefault()
  e.stopPropagation()

  if (!renderer || !canvasRef.value) return

  const { xMin, xMax, yMin, yMax } = viewport.value
  const xRange = xMax - xMin
  const yRange = yMax - yMin

  // 与 canvas(ECharts) 版一致的 RTKLIB 缩放：以视图中心为锚点。
  // x/y 用同一因子，min 钳制后由 updateViewport 的等比例修正统一兜底，
  // 保证两轴每像素米数始终一致。
  const zoomRatio = Math.pow(2.0, e.deltaY / 1200.0)
  const xSpan = clampVisibleSpan(xRange * zoomRatio, GNSS_MIN_VISIBLE_SPAN_METERS, LIMIT_METERS * 2)
  const ySpan = clampVisibleSpan(yRange * zoomRatio, GNSS_MIN_VISIBLE_SPAN_METERS, LIMIT_METERS * 2)

  const xCenter = (xMin + xMax) / 2
  const yCenter = (yMin + yMax) / 2
  updateViewport(xCenter - xSpan / 2, xCenter + xSpan / 2, yCenter - ySpan / 2, yCenter + ySpan / 2)
  syncTrackingSpans()

  // 缩放后更新偏移：新视口中心相对于跟踪点（回放时为时间线光标点）的偏移
  const latestPoint = getTrackingCenterPoint()
  if (latestPoint) {
    panOffsetX = (viewport.value.xMin + viewport.value.xMax) / 2 - latestPoint[0]
    panOffsetY = (viewport.value.yMin + viewport.value.yMax) / 2 - latestPoint[1]
  }
}

function updateDeviationCursor(x: number, y: number): void {
  if (currentView.value !== 'deviation' || layerMode.value !== 'grid') {
    cursorStatusMessage.value = ''
    return
  }
  const canvas = comparisonActive.value ? comparisonCanvasRef.value : canvasRef.value
  const rect = canvas?.getBoundingClientRect()
  if (!rect || x < 0 || y < 0 || x > rect.width || y > rect.height) {
    cursorStatusMessage.value = ''
    return
  }
  const { xMin, xMax, yMin, yMax } = viewport.value
  const east = xMin + (x / rect.width) * (xMax - xMin)
  const north = yMax - (y / rect.height) * (yMax - yMin)
  if (differenceViewActive.value) {
    cursorStatusMessage.value = `E: ${east.toFixed(4)} m, N: ${north.toFixed(4)} m`
    return
  }
  const reference =
    comparison.value?.trackA[0] ?? comparison.value?.trackB[0] ?? mainTrackEpochs.value[0]
  const firstLatitude = reference?.latitude ?? currentData.value.firstLatitude
  const firstLongitude = reference?.longitude ?? currentData.value.firstLongitude
  if (
    firstLatitude === null ||
    firstLongitude === null ||
    firstLatitude === undefined ||
    firstLongitude === undefined
  ) {
    cursorStatusMessage.value = `E: ${east.toFixed(4)} m, N: ${north.toFixed(4)} m`
    return
  }
  const latitude = firstLatitude + north / 110574
  const longitude = firstLongitude + east / (111320 * Math.cos((firstLatitude * Math.PI) / 180))
  cursorStatusMessage.value = `${Math.abs(latitude).toFixed(8)}°${latitude < 0 ? 'S' : 'N'}, ${Math.abs(longitude).toFixed(8)}°${longitude < 0 ? 'W' : 'E'}`
}

function handleMetricCursor(timeLabel: string | null): void {
  cursorStatusMessage.value = timeLabel ?? ''
}

function handleMouseMove(e: MouseEvent): void {
  if (isDragging) {
    hideTooltip()
    return
  }
  const canvas = comparisonActive.value ? comparisonCanvasRef.value : canvasRef.value
  if (!canvas) return
  const rect = canvas.getBoundingClientRect()
  const x = e.clientX - rect.left
  const y = e.clientY - rect.top
  updateDeviationCursor(x, y)
  const picked = comparisonActive.value
    ? comparisonRenderer?.pickPoint(x, y)
    : renderer?.pickPoint(x, y)
  if (picked) {
    tooltipVisible.value = true
    tooltipText.value = `${t('gnss.deviation.tooltipPositionPrefix')}: (${formatDistance(picked.x)}, ${formatDistance(picked.y)})`
    if (comparisonActive.value && 'seriesId' in picked) {
      const track = picked.seriesId as ComparisonTrackKey
      const epoch = comparisonEpoch(track, picked.pointIndex)
      tooltipText.value = `${trackLabel(track)}\n${tooltipText.value}\nU: ${formatDistance(epoch?.up)}\n${epoch?.timeLabel ?? ''}`
    } else {
      tooltipText.value += `\n${t('gnss.deviation.tooltipQuality')}: ${numberToQuality(picked.quality)}`
    }
    tooltipStyle.value = {
      left: `${x + 12}px`,
      top: `${y + 12}px`,
    }
  } else {
    tooltipVisible.value = false
  }
}

function hideTooltip(): void {
  tooltipVisible.value = false
  cursorStatusMessage.value = ''
}

function handleComparisonClick(event: MouseEvent): void {
  if (!comparisonActive.value || dragHasMoved || event.button !== 0) return
  const canvas = comparisonCanvasRef.value
  if (!canvas) return
  const bounds = canvas.getBoundingClientRect()
  const point = comparisonRenderer?.pickPoint(
    event.clientX - bounds.left,
    event.clientY - bounds.top,
  )
  if (!point) return
  const epoch = comparisonEpoch(point.seriesId as ComparisonTrackKey, point.pointIndex)
  if (!epoch) return
  event.preventDefault()
  event.stopPropagation()
  selectComparisonEpoch(epoch.timeMs)
}

function handleDoubleClick(event: MouseEvent): void {
  if (comparisonActive.value) return
  if (!fileTimeline.active.value || fileTimeline.indexing.value || !canvasRef.value) return
  const bounds = canvasRef.value.getBoundingClientRect()
  const point = renderer?.pickPoint(event.clientX - bounds.left, event.clientY - bounds.top)
  if (!point) return
  event.preventDefault()
  event.stopPropagation()
  const track = alternateTrack.value
  const history = track?.history ?? positionEpochHistory.value
  const index = findPositionEpoch(
    history,
    track?.fields ?? ['E', 'N'],
    point.x,
    point.y,
    fileTimeline.elapsedFor(history),
  )
  if (index >= 0) fileTimeline.seekEpoch(history, index)
}

function handleMouseDown(e: MouseEvent): void {
  if (e.button !== 0 || !canvasRef.value) return
  isDragging = true
  dragHasMoved = false
  dragStartClientX = e.clientX
  dragStartClientY = e.clientY
  dragLastClientX = e.clientX
  dragLastClientY = e.clientY
  window.addEventListener('mousemove', handleWindowMouseMove)
  window.addEventListener('mouseup', handleWindowMouseUp)
}

function handleWindowMouseMove(e: MouseEvent): void {
  if (!isDragging) return
  const dx = e.clientX - dragLastClientX
  const dy = e.clientY - dragLastClientY
  const totalDx = e.clientX - dragStartClientX
  const totalDy = e.clientY - dragStartClientY
  dragLastClientX = e.clientX
  dragLastClientY = e.clientY
  if (!dragHasMoved && Math.hypot(totalDx, totalDy) >= DRAG_THRESHOLD_PX) {
    dragHasMoved = true
    hideTooltip()
  }
  if (!dragHasMoved) return

  const canvas = comparisonActive.value ? comparisonCanvasRef.value : canvasRef.value
  const rect = canvas?.getBoundingClientRect()
  if (!rect || rect.width <= 0 || rect.height <= 0) return
  const { xMin, xMax, yMin, yMax } = viewport.value
  const xRange = xMax - xMin
  const yRange = yMax - yMin

  // 内容跟随鼠标：屏幕 Y 向下而数据 Y 向上，X 取反、Y 取正。
  // 只移动中心、跨度不变（±LIMIT 钳制由 updateViewport 统一处理），
  // 等比例视口在拖拽全程保持。
  const dataDx = -(dx / rect.width) * xRange
  const dataDy = (dy / rect.height) * yRange
  const centerX = (xMin + xMax) / 2 + dataDx
  const centerY = (yMin + yMax) / 2 + dataDy

  updateViewport(
    centerX - xRange / 2,
    centerX + xRange / 2,
    centerY - yRange / 2,
    centerY + yRange / 2,
  )

  // 拖拽后更新偏移：视口中心相对于跟踪点（回放时为时间线光标点）的偏移，
  // 跟踪模式在拖拽结束后保持该偏移而不回中
  const latestPoint = getTrackingCenterPoint()
  if (latestPoint) {
    panOffsetX = (viewport.value.xMin + viewport.value.xMax) / 2 - latestPoint[0]
    panOffsetY = (viewport.value.yMin + viewport.value.yMax) / 2 - latestPoint[1]
  }
}

function handleWindowMouseUp(): void {
  if (!isDragging) return
  isDragging = false
  window.removeEventListener('mousemove', handleWindowMouseMove)
  window.removeEventListener('mouseup', handleWindowMouseUp)
}

function resizeAxisCanvas(cssWidth: number, cssHeight: number): void {
  if (!axisCanvasRef.value || !axisCtx) return
  axisDpr = window.devicePixelRatio || 1
  axisCssWidth = cssWidth
  axisCssHeight = cssHeight
  axisCanvasRef.value.width = cssWidth * axisDpr
  axisCanvasRef.value.height = cssHeight * axisDpr
  axisCanvasRef.value.style.width = `${cssWidth}px`
  axisCanvasRef.value.style.height = `${cssHeight}px`
}

function setupResizeObserver(): void {
  if (!chartContainerRef.value) return
  teardownResizeObserver()
  resizeObserver = new ResizeObserver(() => {
    if (resizeFrame !== null) cancelAnimationFrame(resizeFrame)
    resizeFrame = requestAnimationFrame(() => {
      resizeFrame = null
      updateStatusCardCompact()
      if (!chartContainerRef.value || !canvasRef.value || !axisCanvasRef.value) return
      const width = visualContainerRef.value?.clientWidth || chartContainerRef.value.clientWidth
      const height = visualContainerRef.value?.clientHeight || chartContainerRef.value.clientHeight
      if (width <= 0 || height <= 0) return
      renderer?.onResize(width, height)
      comparisonRenderer?.onResize(width, height)
      resizeAxisCanvas(width, height)
      if (!isTracking.value && (fileTimeline.active.value || comparisonActive.value)) {
        // 文件全览与轨迹比较按新画布比例重新适配，避免全屏或还原后仍沿用旧跨度。
        resetZoom()
      } else {
        // 实时跟踪保留当前中心与缩放，仅按新比例修正等比例视口。
        const current = viewport.value
        updateViewport(current.xMin, current.xMax, current.yMin, current.yMax)
        syncTrackingSpans()
      }
      renderer?.render()
      drawCurrentPosition()
    })
  })
  resizeObserver.observe(chartContainerRef.value)
  if (visualContainerRef.value) resizeObserver.observe(visualContainerRef.value)
  // 悬浮层随图表行尺寸变化，适用于任一视图及工具栏换行。
  if (floatingLayerRef.value) resizeObserver.observe(floatingLayerRef.value)
  updateStatusCardCompact()
}

function teardownResizeObserver(): void {
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  if (resizeFrame !== null) {
    cancelAnimationFrame(resizeFrame)
    resizeFrame = null
  }
}

function initRenderer(): void {
  if (!canvasRef.value || !axisCanvasRef.value || !chartContainerRef.value) return
  renderer = createTrajectoryRenderer(canvasRef.value)
  axisCtx = axisCanvasRef.value.getContext('2d')

  const width = chartContainerRef.value.clientWidth
  const height = chartContainerRef.value.clientHeight
  renderer.onResize(width, height)
  resizeAxisCanvas(width, height)

  renderer.setPointSize(pointSize.value)
  renderer.setColorMapper(qualityToColor)

  if (comparisonCanvasRef.value) {
    comparisonRenderer = createMultiSeriesTrajectoryRenderer(comparisonCanvasRef.value)
    comparisonRenderer.onResize(width, height)
    for (const { key } of comparisonTracks) {
      comparisonRenderer.addSeries(key, comparisonColors[key])
      if (key === 'main') comparisonRenderer.setSeriesColorMapper(key, qualityToColor)
      if (key === 'reference') {
        comparisonRenderer.setSeriesColorMapper(key, referenceQualityToColor)
      }
    }
  }
  updateViewport(-10, 10, -10, 10)

  for (const canvas of [canvasRef.value, comparisonCanvasRef.value]) {
    if (!canvas) continue
    canvas.addEventListener('wheel', handleWheel, { passive: false, capture: true })
    canvas.addEventListener('mousemove', handleMouseMove)
    canvas.addEventListener('mouseleave', hideTooltip)
    canvas.addEventListener('mousedown', handleMouseDown)
    canvas.addEventListener('click', handleComparisonClick)
    canvas.addEventListener('dblclick', handleDoubleClick)
  }
}

watch(trackAntenna, hideTooltip)
watch(
  [showOtherTrack, trackAntenna, attitude.revision, () => currentAttitude.value?.heading],
  () => {
    if (currentView.value === 'deviation' && !comparisonActive.value) scheduleNmeaUpdate()
  },
)
onMounted(() => {
  nextTick(() => {
    initRenderer()
    setupResizeObserver()
    document.addEventListener('visibilitychange', handleDocumentVisibilityChange)

    stopWatch = watch(
      plotData,
      () => {
        if (currentView.value === 'deviation' && !comparisonActive.value) scheduleNmeaUpdate()
      },
      { immediate: true },
    )

    stopThemeWatch = watch(resolvedTheme, scheduleThemeRefresh)
    stopTimelineWatch = watch(
      [fileTimeline.active, fileTimeline.cursorIndex, fileTimeline.elapsedMilliseconds],
      () => {
        if (currentView.value !== 'deviation') return
        if (isTracking.value) applyTrackingViewport()
        else {
          drawAxisLayer()
          drawCurrentPosition()
        }
      },
    )
  })
})

onUnmounted(() => {
  clearReferenceTimeline(selectedReferenceFile.value)
  cancelScheduledNmeaUpdate()
  document.removeEventListener('visibilitychange', handleDocumentVisibilityChange)
  if (themeRefreshFrame !== null) {
    cancelAnimationFrame(themeRefreshFrame)
    themeRefreshFrame = null
  }
  stopWatch?.()
  stopThemeWatch?.()
  stopTimelineWatch?.()
  teardownResizeObserver()
  for (const canvas of [canvasRef.value, comparisonCanvasRef.value]) {
    if (!canvas) continue
    canvas.removeEventListener('wheel', handleWheel)
    canvas.removeEventListener('mousemove', handleMouseMove)
    canvas.removeEventListener('mouseleave', hideTooltip)
    canvas.removeEventListener('mousedown', handleMouseDown)
    canvas.removeEventListener('click', handleComparisonClick)
    canvas.removeEventListener('dblclick', handleDoubleClick)
  }
  window.removeEventListener('mousemove', handleWindowMouseMove)
  window.removeEventListener('mouseup', handleWindowMouseUp)
  renderer?.dispose()
  renderer = null
  comparisonRenderer?.dispose()
  comparisonRenderer = null
  axisCtx = null
})
</script>

<style scoped>
.deviation-container {
  position: relative;
  display: grid;
  grid-template:
    'controls' auto
    'plot' minmax(0, 1fr)
    'footer' auto
    / minmax(0, 1fr);
  height: 100%;
  width: 100%;
  container-type: inline-size;
  color: var(--app-text);
  background-color: var(--app-surface);
  border-radius: 8px;
  overflow: hidden;
  box-shadow: 0 2px 12px 0 var(--app-shadow);
}

.control-panel {
  grid-area: controls;
  box-sizing: border-box;
  min-height: 50px;
  padding: 6px 12px;
  background-color: var(--app-surface-muted);
  border-bottom: 1px solid var(--app-border);
  display: flex;
  align-items: center;
}

.deviation-visual-container,
.position-chart-grid,
.speed-chart-container,
.sat-num-chart-container,
.deviation-floating-layer {
  grid-area: plot;
}

.deviation-floating-layer {
  position: relative;
  z-index: 30;
  display: flex;
  align-items: flex-start;
  min-height: 0;
  padding-top: 10px;
  pointer-events: none;
}

.deviation-floating-layer > * {
  pointer-events: auto;
}

.comparison-file-input {
  display: none;
}

.comparison-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--ui-space-tight);
  box-sizing: border-box;
  min-width: 0;
  max-width: 100%;
  padding: var(--ui-space-tight);
  border: 1px solid var(--app-border);
  border-radius: 7px;
  color: var(--app-text-secondary);
  background-color: var(--app-surface);
  font-size: 11px;
  font-weight: 500;
}

.comparison-close.panel-icon-action {
  --panel-control-size: 22px;
  margin: 0;
  padding: 2px;
}

.comparison-reference-select {
  flex: none;
  width: 54px;
}

.comparison-series-toggle {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--ui-space-xs);
  min-height: 22px;
  padding: 0 5px;
  border: 0;
  border-radius: 4px;
  color: var(--app-text);
  background: transparent;
  cursor: pointer;
  font: inherit;
  white-space: nowrap;
}

.comparison-series-toggle[aria-pressed='true'] {
  background-color: color-mix(in srgb, var(--app-text) 8%, transparent);
}

.comparison-series-toggle[aria-pressed='false'] {
  color: var(--app-text-secondary);
}

.comparison-series-toggle:hover:not(:disabled) {
  color: var(--app-text);
  background-color: color-mix(in srgb, var(--app-text) 13%, transparent);
}

.comparison-series-toggle:focus-visible {
  outline: 1px solid var(--app-primary);
  outline-offset: 1px;
}

.comparison-series-toggle:disabled {
  cursor: default;
  opacity: 0.65;
}

.comparison-series-swatch {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background-color: var(--track-color);
}

.comparison-series-toggle[aria-pressed='false'] .comparison-series-swatch {
  background-color: currentColor;
}

.comparison-match-info {
  min-width: 0;
  padding-inline: var(--ui-space-xs);
  overflow: hidden;
  color: var(--el-color-warning);
  font-size: 10px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.layer-icon-button:disabled {
  cursor: not-allowed;
  opacity: 0.35;
}

.controls,
.view-controls,
.track-and-actions {
  display: flex;
  align-items: center;
  gap: var(--ui-space-xs) var(--controls-gap);
  min-width: 0;
}

.controls {
  --controls-gap: var(--ui-space-md);
  flex-wrap: wrap;
  width: 100%;
}

.view-controls {
  flex: none;
}

.track-and-actions {
  flex: 1 1 auto;
  flex-wrap: wrap;
}

.chart-container {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  min-height: 0;
}

.deviation-visual-container {
  position: relative;
  min-height: 0;
  width: 100%;
  overflow: hidden;
  background: var(--app-surface);
}

.map-layer-container {
  position: absolute;
  inset: 0;
  overflow: hidden;
  background: var(--app-surface);
}

.map-layer-container :deep(.gnss-map-container) {
  border-radius: 0;
}

.deviation-status-card {
  z-index: 20;
  width: min(360px, calc(100% - 64px));
  margin-left: auto;
  /* 给 Position 三轴右侧的最大化按钮保留完整点击区域。 */
  margin-right: 52px;
  overflow: hidden;
  color: var(--app-text);
  background: color-mix(in srgb, var(--app-surface-raised) 76%, transparent);
  border: 1px solid color-mix(in srgb, var(--app-border) 62%, transparent);
  border-radius: 10px;
  box-shadow: 0 6px 20px rgb(0 0 0 / 14%);
  backdrop-filter: blur(16px) saturate(125%);
}

.deviation-status-card.is-compact {
  width: fit-content;
  min-width: 0;
  max-width: calc(100% - 64px);
}

.status-card-header {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  width: 100%;
  min-height: 34px;
  padding: 6px 10px;
  box-sizing: border-box;
}

.deviation-status-card.is-compact .status-card-header {
  width: auto;
  min-height: 34px;
  gap: var(--ui-space-xs);
  padding: 6px 8px;
}

.status-card-heading {
  display: inline-flex;
  align-items: center;
  gap: var(--ui-space-md);
  min-width: 0;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}

.comparison-stats-select {
  flex: 0 1 96px;
  width: 96px;
  min-width: 0;
}

.comparison-stats-select :deep(.el-select__wrapper) {
  min-height: 24px;
  padding-block: 1px;
  font-size: 11px;
}

.status-card-indicator {
  width: 8px;
  height: 8px;
  flex: 0 0 auto;
  border-radius: 50%;
  box-shadow: 0 0 0 3px rgb(255 255 255 / 12%);
}

.status-card-summary {
  min-width: 0;
  margin-left: auto;
  overflow: hidden;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.deviation-status-card.is-compact .status-card-title {
  display: none;
}

.deviation-status-card.is-compact .status-card-summary {
  margin-left: 0;
  font-size: 11px;
}

.status-card-close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex: 0 0 20px;
  padding: 0;
  color: var(--app-text-muted);
  font-size: 13px;
  line-height: 1;
  text-align: center;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 5px;
}

.status-card-close:hover {
  color: var(--app-text);
  background: color-mix(in srgb, var(--app-primary) 12%, transparent);
}

.status-card-body {
  max-height: min(56vh, 420px);
  padding: 7px 10px 9px;
  overflow: auto;
  border-top: 1px solid color-mix(in srgb, var(--app-border) 70%, transparent);
}

.status-card-metric {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--ui-space-md);
}

.status-card-metrics {
  display: grid;
  gap: var(--ui-space-xs);
  padding-top: 2px;
  font-size: 10.5px;
}

.status-card-metric {
  justify-content: flex-start;
  flex-wrap: wrap;
  color: var(--app-text-muted);
  line-height: 1.35;
}

.status-card-metric-rms {
  flex-wrap: nowrap;
  gap: var(--ui-space-tight) var(--ui-space-xs);
  font-size: 10px;
}

.status-card-metric-rms > span {
  flex: 0 0 auto;
  white-space: nowrap;
}

.status-card-metric > span:first-child {
  width: 34px;
  color: var(--app-text);
  font-weight: 600;
}

.status-card-empty {
  padding: 12px 0 2px;
  color: var(--app-text-muted);
  font-size: 11px;
}

.scale-readout-container,
.layer-switcher {
  position: absolute;
  bottom: 24px;
  z-index: 25;
  display: inline-flex;
  align-items: center;
  min-height: 28px;
  color: var(--app-text-muted);
  border-radius: 10px;
}

.scale-readout-container {
  left: 54px;
  flex-direction: column;
  justify-content: center;
  gap: var(--ui-space-xs);
  min-width: 74px;
  color: var(--app-text);
  font-size: 10px;
  line-height: 1;
  padding: 0;
  background: transparent;
  border: 0;
  box-shadow: none;
  backdrop-filter: none;
}

.layer-switcher {
  right: 14px;
  gap: var(--ui-space-xs);
  padding: 5px;
  overflow: hidden;
  background: color-mix(in srgb, var(--app-surface-raised) 92%, transparent);
  border: 1px solid color-mix(in srgb, var(--app-border) 86%, transparent);
  box-shadow: 0 8px 20px rgb(0 0 0 / 16%);
  backdrop-filter: blur(10px);
}

.layer-switcher::before {
  position: absolute;
  top: 5px;
  bottom: 5px;
  left: 5px;
  width: 28px;
  content: '';
  background: var(--app-surface-raised);
  border-radius: 7px;
  box-shadow: 0 2px 6px rgb(0 0 0 / 14%);
  transition: transform 0.2s ease;
}

.layer-switcher.is-map::before {
  transform: translateX(32px);
}

.scale-readout-line {
  position: relative;
  display: block;
  height: 1px;
  background: var(--app-text);
}

.scale-readout-line::before,
.scale-readout-line::after {
  position: absolute;
  top: -3px;
  width: 1px;
  height: 7px;
  content: '';
  background: var(--app-text);
}

.scale-readout-line::before {
  left: 0;
}

.scale-readout-line::after {
  right: 0;
}

.scale-readout-label {
  white-space: nowrap;
}

.layer-icon-button {
  position: relative;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--app-text);
  font-size: 15px;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 7px;
  transition:
    color 0.15s ease,
    background-color 0.15s ease;
}

.layer-icon-button:hover {
  color: var(--app-text);
  background: color-mix(in srgb, var(--app-primary) 9%, transparent);
}

.layer-icon-button.active {
  color: var(--app-primary);
  background: transparent;
}

.position-chart-grid {
  display: grid;
  grid-template-rows: repeat(3, minmax(0, 1fr));
  grid-template-columns: 1fr;
  gap: clamp(4px, 1vh, 10px);
  overflow: hidden;
  min-height: 0;
  width: 100%;
  padding: clamp(4px, 1vh, 10px);
  box-sizing: border-box;
}

.position-chart-grid.is-expanded {
  grid-template-rows: minmax(0, 1fr);
}

.position-chart-grid > * {
  min-height: 0;
}

.speed-chart-container,
.sat-num-chart-container {
  min-height: 0;
  width: 100%;
  padding: 10px;
  box-sizing: border-box;
  overflow: hidden;
}

.deviation-bottom-status {
  grid-area: footer;
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  min-height: 29px;
  padding: 4px 12px;
  overflow: hidden;
  color: var(--app-text-secondary);
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  line-height: 1.5;
  letter-spacing: 0.015em;
  border-top: 1px solid color-mix(in srgb, var(--app-border) 72%, transparent);
}
.bottom-status-message {
  min-width: 0;
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bottom-status-cursor {
  min-width: 0;
  padding-left: 10px;
  overflow: hidden;
  color: var(--app-text);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-left: 1px solid color-mix(in srgb, var(--app-border) 64%, transparent);
}
.bottom-status-quality {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  gap: var(--ui-space-sm);
  max-width: calc(100% - 2 * var(--ui-space-md));
  margin-left: auto;
}
.bottom-status-track-select {
  flex: 0 0 64px;
  width: 64px;
}
.bottom-status-track-select :deep(.el-select__wrapper) {
  min-height: 22px;
  padding: 0 6px;
  background-color: transparent;
  font-family: var(--system-fonts);
  font-size: 11px;
  font-weight: 500;
}
.bottom-status-legend {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  min-width: 0;
  overflow-x: auto;
  white-space: nowrap;
  scrollbar-width: none;
}
.bottom-status-legend > span {
  font-weight: 600;
  letter-spacing: 0.02em;
}
.bottom-status-legend::-webkit-scrollbar {
  display: none;
}
.bottom-status-current-quality {
  font-weight: 700;
}

.view-switch {
  width: 100px;
  flex-shrink: 0;
}

.chart,
.comparison-chart {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  min-height: 0;
  touch-action: none;
  overscroll-behavior: none;
}

.axis-layer {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  min-height: 0;
}

.deviation-tooltip {
  position: absolute;
  pointer-events: none;
  padding: 6px 10px;
  border-radius: 4px;
  font-size: 12px;
  line-height: 1.4;
  white-space: pre-line;
  background-color: var(--app-surface);
  color: var(--app-text);
  border: 1px solid var(--app-border);
  box-shadow: 0 2px 8px 0 var(--app-shadow);
  z-index: 10;
}

.point-size-control {
  display: flex;
  align-items: center;
  gap: var(--ui-space-sm);
}

.point-size-popover-control {
  display: none;
  flex: none;
}

.point-size-popover-control .control-btn {
  margin: 0;
}

:global(.point-size-popover .point-slider) {
  flex: 1;
  min-width: 0;
}

.point-size-icon {
  flex: none;
  color: var(--app-text-secondary);
  font-size: 14px;
}

.point-slider {
  width: 60px;
}

.size-value {
  width: 24px;
  text-align: center;
  font-size: 12px;
}

:deep(.el-slider) {
  --el-slider-height: 5px;
  --el-slider-button-size: 22px;
}

:deep(.el-slider__runway) {
  background-color: var(--app-border);
  border-radius: 4px;
}

:deep(.el-slider__bar) {
  background: #6e6e6e;
  border-radius: 4px;
}

:deep(.el-slider__button) {
  width: var(--el-slider-button-size);
  height: var(--el-slider-button-size);
  background-image: url('data:image/svg+xml;charset=utf-8;base64,PHN2ZyBjbGFzcz0iaWNvbiIgdmlld0JveD0iMCAwIDEwMjQgMTAyNCIgdmVyc2lvbj0iMS4xIiB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHN0eWxlPSJoZWlnaHQ6IDE2cHg7IHdpZHRoOiAxNnB4OyI+PHBhdGggZD0iTTUxMiA2NGE0NDggNDQ4IDAgMCAxIDEzMC4yNCAxOS4yMzJjLTM3LjQwOCAxNDIuNzItMTUuMDQgMjM0LjQgNzUuODQgMjY0LjcwNGwxNy4yOCA1Ljg4OCAxNi40OCA1Ljg4OGMxMDUuNTM2IDM4Ljk3NiAxMjkuMzc2IDcxLjc0NCAxMDQuNjQgMTQ1Ljk4NC0xMS4yIDMzLjYtMzQuOTQ0IDQ5LjgyNC0xMDEuNjk2IDczLjE1MmwtMzUuODQgMTIuMjI0LTE3LjQ0IDYuMzA0Yy03Mi40NDggMjcuMTA0LTEwNC40MTYgNTIuMTI4LTEyMi41NiAxMDYuNTYtMjYuMTQ0IDc4LjM2OCA4LjY0IDE1My4zNzYgOTguMTc2IDIyNC42MDhBNDQ1Ljc5MiA0NDUuNzkyIDAgMCAxIDUxMiA5NjBjLTMyLjg2NCAwLTY0Ljg5Ni0zLjUyLTk1Ljc0NC0xMC4yNCA1Ni4wOTYtNDMuMDcyIDY2LjA0OC0xMDguOCAyNC44LTE5MS4yOTYtMjYuODgtNTMuNjk2LTY5LjI0OC04My4xMzYtMTI5LjkyLTEwMS4zNDRhNDgwLjk2IDQ4MC45NiAwIDAgMC0xOS43NDQtNS40NGwtMzMuNDA4LTcuOTM2Yy0zNC4yNC04LjEyOC00OC40OC0xMy45NTItNTQuNTI4LTIxLjYzMi02LjQtOC4xNi02LjM2OC0yNS45ODQgNi41OTItNjAuMzJsMi41Ni02LjY1NmM1My44MjQtMTM0LjU2IDE1LjEwNC0yMTkuMDcyLTEwNi40NjQtMjMzLjA4OEMxNzcuNjMyIDE2OS42IDMzMi40OCA2NCA1MTIgNjR6TTgyLjQ2NCAzODQuMjU2Yzg5LjYgMy42NDggMTEwLjYyNCA0My4wNCA3My41MDQgMTQwLjA2NGwtMi43ODQgNy4wNGMtMjMuMDQgNTcuNjk2LTI0LjEyOCA5OS42NDgtMC4wNjQgMTMwLjI3MiAxNy40MDggMjIuMjA4IDM4Ljg0OCAzMS43NzYgODIuNTYgNDIuNTZsMzMuMjggNy44NzJjOS4wMjQgMi4yMDggMTYuNjQgNC4yMjQgMjMuNzc2IDYuMzY4IDQ1LjI0OCAxMy41NjggNzMuMjQ4IDMzLjAyNCA5MS4wNzIgNjguNjcyIDM1LjIgNzAuMzY4IDIxLjQ0IDExMS4zNi01MS44NCAxMzUuMjMyQzE3NC4xNzYgODUzLjAyNCA2NCA2OTUuMzYgNjQgNTEyYzAtNDQuMzg0IDYuNDY0LTg3LjI2NCAxOC40NjQtMTI3Ljc0NHogbTYxOS44MDgtMjc3Ljk1MkM4NTQuNTYgMTc3LjgyNCA5NjAgMzMyLjYwOCA5NjAgNTEyYzAgMTYzLjUyLTg3LjYxNiAzMDYuNjI0LTIxOC40OTYgMzg0LjgzMi04OC4zMi02MS44MjQtMTE5LjY4LTExOS4xNjgtMTAxLjg1Ni0xNzIuNjQgMTEuMTY4LTMzLjUzNiAzNC44OC00OS43NiAxMDEuMzQ0LTczLjAyNGwxNy4xODQtNS44NTZjOTguNzItMzIuODk2IDEzOC4wNDgtNTYuNTEyIDE1OS4wNC0xMTkuMzYgNDIuMTc2LTEyNi41OTItMTUuNTUyLTE4NC4zMi0xNzguODgtMjM4LjcyLTQ3LjItMTUuNzQ0LTYyLjQ5Ni02OS42MzItMzguNzUyLTE3MC4w');
  background-size: contain;
  background-position: center;
  background-repeat: no-repeat;
  border: none;
  box-shadow: 0 2px 4px rgba(0, 0, 0, 0.1);
  transition: all 0.2s ease;
}

:deep(.el-slider__button:hover) {
  transform: scale(1.15);
  box-shadow: 0 4px 8px rgba(0, 0, 0, 0.15);
}

:deep(.el-slider__button:active) {
  transform: scale(0.95);
}

.right-buttons {
  flex: 0 0 auto;
  min-width: 0;
  margin-left: auto;
}

.right-buttons:has(.mb-other-track) {
  max-width: 100%;
  flex-wrap: wrap;
  justify-content: flex-end;
}

/* Keep the same chart area when the checkbox swaps between Rover and Base. */
.mb-other-track {
  width: 118px;
}

@container (max-width: 800px) {
  .control-panel {
    padding-inline: 8px;
  }

  .controls {
    flex-wrap: nowrap;
  }

  .track-and-actions {
    flex: 1 1 0;
  }

  .view-switch {
    width: 86px;
  }

  .point-size-control--inline {
    display: none;
  }

  .point-size-popover-control {
    display: inline-flex;
  }
}

@container (max-width: 760px) {
  .comparison-series-label {
    display: none;
  }

  .comparison-series-toggle {
    justify-content: center;
    min-width: 22px;
    padding-inline: 4px;
  }

  .comparison-series-toggle[aria-pressed='false'] .comparison-series-swatch {
    background-color: var(--track-color);
    opacity: 0.4;
  }
}

@container (max-width: 400px) {
  .point-size-control {
    display: none;
  }
}

@container (max-width: 320px) {
  .view-switch {
    width: 72px;
  }

  .controls {
    --controls-gap: var(--ui-space-xs);
    flex-wrap: wrap;
  }

  .track-and-actions {
    flex: 1 1 auto;
  }

  .right-buttons {
    gap: var(--ui-space-xs);
  }
}

@container (max-width: 260px) {
  .tracking-switch {
    display: none;
  }
}
</style>
