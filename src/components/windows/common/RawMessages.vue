<template>
  <div
    ref="consoleRoot"
    class="flow-console-virtual"
    :class="{ 'hide-message-dividers': !showMessageDividers, 'solver-console': !!solverSession }"
    tabindex="0"
  >
    <!-- 头部控制栏 -->
    <div class="console-header">
      <div class="console-controls">
        <!-- 左侧按钮组 -->
        <div class="left-controls panel-icon-actions">
          <el-select
            v-if="solverSession"
            v-model="solverSession.channel.value"
            class="solver-message-channel panel-control-select"
            size="small"
            :aria-label="t('gnssLib.solver.messageChannel')"
          >
            <el-option :label="t('gnssLib.solver.solutionMessages')" value="solution" />
            <el-option :label="t('gnssLib.solver.logMessages')" value="log" />
          </el-select>
          <button
            v-else
            type="button"
            class="data-parser-badge"
            :title="t('common.rawMessages.parserBadgeTitle')"
            @click="openParserConfig"
          >
            <el-icon aria-hidden="true"><DataAnalysis /></el-icon>
            <strong>{{
              mixedMessages
                ? 'NMEA + RTCM3'
                : dataFormat === 'rtcm3'
                  ? 'RTCM3'
                  : parserLabel(activeDataParser)
            }}</strong>
          </button>
          <el-select
            class="message-view-select panel-control-select"
            :model-value="activeView"
            size="small"
            :aria-label="t('common.rawMessages.viewMode')"
            @update:model-value="setMessageViewMode"
          >
            <el-option value="raw" :label="t('common.rawMessages.rawView')" />
            <el-option
              value="packet"
              :label="t('common.rawMessages.packetView')"
              :disabled="solverLog"
            />
            <el-option
              value="message"
              :label="t('common.rawMessages.messageView')"
              :disabled="solverLog"
            />
          </el-select>

          <el-button
            v-if="!solverSession"
            class="panel-icon-action"
            size="small"
            :type="dataFilter ? 'success' : 'default'"
            :title="
              dataFilter ? t('common.rawMessages.filterOff') : t('common.rawMessages.filterOn')
            "
            :aria-label="t('common.rawMessages.filter')"
            :aria-pressed="dataFilter"
            :disabled="dataFormat === 'none'"
            @click="toggleFilter"
          >
            <el-icon aria-hidden="true"><Filter /></el-icon>
          </el-button>
          <el-button
            class="panel-icon-action"
            size="small"
            :type="dataTimestamp ? 'success' : 'default'"
            :title="
              dataTimestamp
                ? t('common.rawMessages.timestampOff')
                : t('common.rawMessages.timestampOn')
            "
            :aria-label="t('common.rawMessages.time')"
            :aria-pressed="dataTimestamp"
            @click="toggleTimestamp"
          >
            <el-icon aria-hidden="true"><Clock /></el-icon>
          </el-button>
          <el-button
            v-if="!messageView"
            class="panel-icon-action"
            :type="dataAutoScroll ? 'success' : 'default'"
            size="small"
            :title="
              dataAutoScroll
                ? t('common.rawMessages.scrollManual')
                : t('common.rawMessages.scrollAuto')
            "
            :aria-label="t('common.rawMessages.scrollToBottom')"
            :aria-pressed="dataAutoScroll"
            @click="handleAutoScroll"
          >
            <el-icon aria-hidden="true"><Bottom /></el-icon>
          </el-button>

          <el-button
            v-if="dataFormat !== 'rtcm3' && activeView === 'raw'"
            class="message-encoding-action"
            size="small"
            :type="displayFormat === 'hex' ? 'success' : 'default'"
            :title="
              displayFormat === 'hex'
                ? t('common.rawMessages.asciiDisplay')
                : t('common.rawMessages.hexDisplay')
            "
            :aria-pressed="displayFormat === 'hex'"
            @click="toggleDisplayFormat"
          >
            HEX
          </el-button>
        </div>

        <!-- 右侧按钮组 -->
        <div class="right-controls panel-icon-actions">
          <el-button
            v-if="!messageView"
            class="panel-icon-action"
            size="small"
            :type="showSearchBox ? 'primary' : 'text'"
            :title="
              showSearchBox
                ? t('common.rawMessages.searchClose')
                : t('common.rawMessages.searchOpen')
            "
            :aria-label="
              showSearchBox
                ? t('common.rawMessages.searchClose')
                : t('common.rawMessages.searchOpen')
            "
            :aria-pressed="showSearchBox"
            @click="toggleSearch"
          >
            <el-icon aria-hidden="true"><Search /></el-icon>
          </el-button>
          <el-button
            class="panel-icon-action"
            type="text"
            size="small"
            :disabled="totalCount === 0"
            :title="t('common.rawMessages.saveFile')"
            :aria-label="t('common.rawMessages.saveFile')"
            @click="saveConsoleData"
          >
            <el-icon aria-hidden="true"><Document /></el-icon>
          </el-button>
          <el-button
            class="panel-icon-action"
            type="text"
            size="small"
            :title="t('common.rawMessages.clearConsole')"
            :aria-label="t('common.rawMessages.clearConsole')"
            @click="clearConsole"
          >
            <el-icon aria-hidden="true"><Delete /></el-icon>
          </el-button>
          <el-button
            class="panel-icon-action"
            size="small"
            :type="isPaused ? 'text' : 'success'"
            :title="
              isPaused
                ? t('common.rawMessages.resumeReceive')
                : t('common.rawMessages.pauseReceive')
            "
            :aria-label="
              isPaused
                ? t('common.rawMessages.resumeReceive')
                : t('common.rawMessages.pauseReceive')
            "
            :aria-pressed="isPaused"
            @click="togglePause"
          >
            <el-icon v-if="!isPaused" aria-hidden="true"><VideoPause /></el-icon>
            <el-icon v-else aria-hidden="true"><VideoPlay /></el-icon>
          </el-button>
        </div>
      </div>
    </div>

    <!-- 搜索框 -->
    <div v-if="showSearchBox && !messageView" class="search-bar">
      <div class="search-container">
        <el-input
          ref="searchInput"
          v-model="searchQuery"
          size="small"
          :placeholder="t('common.rawMessages.searchPlaceholder')"
          class="message-search-input"
          @input="performSearch"
          @keyup.enter="findNext"
        >
          <template #suffix>
            <el-icon><Search /></el-icon>
          </template>
        </el-input>
        <div class="panel-icon-actions">
          <el-button
            class="panel-icon-action"
            text
            size="small"
            :aria-label="t('common.rawMessages.previousMatch')"
            :title="t('common.rawMessages.previousMatch')"
            @click="findPrev"
          >
            <el-icon aria-hidden="true"><ArrowUp /></el-icon>
          </el-button>
          <el-button
            class="panel-icon-action"
            text
            size="small"
            :aria-label="t('common.rawMessages.nextMatch')"
            :title="t('common.rawMessages.nextMatch')"
            @click="findNext"
          >
            <el-icon aria-hidden="true"><ArrowDown /></el-icon>
          </el-button>
        </div>
        <span v-if="searchQuery && !isSearching" class="search-info-text">
          {{
            t('common.rawMessages.searchResults', {
              count: searchResults.length,
              index: currentResultIndex + 1,
            })
          }}
        </span>
        <el-button
          type="text"
          size="small"
          style="color: #909399; margin-left: 10px"
          @click="clearSearch"
          >{{ t('common.rawMessages.clear') }}</el-button
        >
      </div>
    </div>

    <!-- 虚拟滚动消息列表 -->
    <div ref="consoleContent" class="console-content-virtual" @mousedown="sortMessageRows">
      <MessageBrowser
        v-if="messageView"
        :records="filteredMessages"
        :format="recognizedFormat"
        :encoding="displayFormat"
        :valid-only="dataFilter"
        :csv-header-key="csvSchema?.headerKey"
        :csv-columns="csvColumns"
        :regex="regexPattern"
        :position-headers="positionHeaders"
        :show-timestamp="dataTimestamp"
      />
      <RecycleScroller
        v-else
        :key="scrollerGeneration"
        ref="scrollerRef"
        class="scroller"
        :class="{ 'scroller--csv': csvView }"
        :style="csvView ? csvLayoutStyle : undefined"
        :items="visibleMessages"
        :item-size="25"
        key-field="key"
      >
        <template v-if="csvView && csvColumns.length" #before>
          <div class="message-csv-header">
            <span v-if="dataTimestamp">{{ t('common.rawMessages.receivedTime') }}</span>
            <span v-for="(column, index) in csvColumns" :key="index" :title="column">{{
              column
            }}</span>
          </div>
        </template>
        <template #default="{ item, index }">
          <div
            class="message-line"
            :class="[
              getMessageClasses(item, index),
              {
                'message-line--formatted': packetView,
                'message-line--csv': csvView,
                'message-line--inspecting': selectedRecord?.key === item.key,
              },
            ]"
            :title="!packetView ? item.raw : undefined"
          >
            <button
              v-if="packetView"
              class="formatted-message-item"
              type="button"
              :aria-expanded="selectedRecord?.key === item.key"
              @click="selectedRecord = selectedRecord?.key === item.key ? null : item"
            >
              <span v-if="dataTimestamp" class="timestamp">{{
                item.timestamp.split(' [', 1)[0]
              }}</span>
              <MessageRecordPreview
                :text="textFor(item)"
                :format="formatFor(item)"
                :csv-columns="csvView ? csvColumns : undefined"
                :regex="regexPattern"
                :position-headers="positionHeaders"
              />
            </button>
            <template v-else>
              <span v-if="dataTimestamp" class="timestamp">{{ item.timestamp }}: </span>
              <span
                :class="[
                  item.isValid && (mixedMessages || item.dataType === dataFormat)
                    ? 'valid-message'
                    : 'invalid-message',
                  'message-content',
                ]"
                v-html="highlightSearch(item.raw, searchQuery)"
              ></span>
            </template>
          </div>
        </template>
      </RecycleScroller>
    </div>
    <MessageInspectionPanel
      v-if="packetView && selectedRecord"
      :key="selectedRecord.key"
      :inspection="selectedInspection"
      :raw="selectedRecord.raw"
      @close="selectedRecord = null"
    />

    <!-- 消息输入框 -->
    <div v-if="!solverSession" class="console-input-bar">
      <div class="input-container">
        <div class="message-entry">
          <el-select
            v-model="inputFormat"
            class="format-select"
            size="default"
            :placeholder="t('common.rawMessages.format')"
            :aria-label="t('common.rawMessages.format')"
            :disabled="!deviceConnected || loopSendActive"
            :teleported="false"
          >
            <el-option label="ASCII" value="ascii"></el-option>
            <el-option label="HEX" value="hex"></el-option>
          </el-select>

          <el-input
            v-model="inputMessage"
            class="message-input"
            size="default"
            :placeholder="
              inputFormat === 'hex'
                ? t('common.rawMessages.inputHexPlaceholder')
                : t('common.rawMessages.inputAsciiPlaceholder')
            "
            :aria-label="
              inputFormat === 'hex'
                ? t('common.rawMessages.inputHexPlaceholder')
                : t('common.rawMessages.inputAsciiPlaceholder')
            "
            :disabled="!deviceConnected || loopSendActive"
            @keyup.enter="handleSendMessage"
          >
            <template #suffix>
              <el-icon><Edit /></el-icon>
            </template>
          </el-input>
        </div>

        <div class="composer-actions">
          <div class="message-actions">
            <el-button
              type="primary"
              size="default"
              :disabled="!deviceConnected || !inputMessage.trim() || loopSendActive"
              :title="t('common.rawMessages.sendMessage')"
              @click="handleSendMessage"
            >
              <el-icon><Position /></el-icon>
              <span>{{ t('common.rawMessages.send') }}</span>
            </el-button>
          </div>

          <div class="iap-actions">
            <el-button
              type="warning"
              size="default"
              :title="t('common.rawMessages.iapUpgrade')"
              @click="iapDialogVisible = true"
            >
              <el-icon><UploadFilled /></el-icon>
              <span>{{ t('common.rawMessages.iap') }}</span>
            </el-button>

            <el-button
              text
              class="icon-only-action newline-button"
              :class="{ active: addNewLine }"
              size="default"
              :disabled="inputFormat === 'hex' || !deviceConnected || loopSendActive"
              :title="
                addNewLine ? t('common.rawMessages.newlineOn') : t('common.rawMessages.newlineOff')
              "
              :aria-pressed="addNewLine"
              :aria-label="t('common.rawMessages.newline')"
              @click="addNewLine = !addNewLine"
            >
              <svg
                class="newline-icon"
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
              >
                <path d="M9 10l-5 5 5 5" />
                <path d="M20 4v7a4 4 0 0 1-4 4H4" />
              </svg>
            </el-button>

            <el-popover
              v-if="serialConnected"
              placement="top-end"
              :width="240"
              trigger="click"
              popper-class="loop-send-popover"
            >
              <template #reference>
                <el-button
                  text
                  class="icon-only-action loop-send-button"
                  :class="{ active: loopSendActive, danger: loopSendActive }"
                  size="default"
                  :disabled="(!inputMessage.trim() && !loopSendActive) || !serialConnected"
                  :title="
                    loopSendActive
                      ? t('common.rawMessages.loopStop')
                      : t('common.rawMessages.loopSend')
                  "
                  :aria-label="t('common.rawMessages.loopSend')"
                >
                  <el-icon><Clock /></el-icon>
                </el-button>
              </template>
              <div class="loop-send-settings">
                <label for="serial-loop-frequency">{{
                  t('common.rawMessages.loopFrequency')
                }}</label>
                <div class="loop-frequency-row">
                  <el-input-number
                    id="serial-loop-frequency"
                    v-model="loopSendFrequency"
                    size="small"
                    :min="0.1"
                    :max="100"
                    :precision="1"
                    :step="1"
                    :disabled="loopSendActive"
                    :aria-label="t('common.rawMessages.loopFrequency')"
                  />
                  <span>Hz</span>
                </div>
                <small v-if="loopMetrics" class="loop-metrics" role="status">
                  {{
                    t('common.rawMessages.loopStats', {
                      ...loopMetrics,
                      hz: loopMetrics.hz.toFixed(1),
                    })
                  }}
                </small>
                <el-button
                  size="small"
                  :type="loopSendActive ? 'danger' : 'primary'"
                  :disabled="!inputMessage.trim() || !serialConnected || !loopFrequencyValid"
                  @click="toggleLoopSend"
                >
                  {{
                    loopSendActive
                      ? t('common.rawMessages.loopStop')
                      : t('common.rawMessages.loopStart')
                  }}
                </el-button>
              </div>
            </el-popover>
          </div>
        </div>
      </div>
    </div>

    <!-- 底部状态栏 -->
    <div class="console-footer">
      <span>{{ t('common.rawMessages.totalMessages', { count: totalCount }) }}</span>
      <span>&nbsp;|&nbsp;{{ t('common.rawMessages.validCount', { count: validMsgCount }) }}</span>
      <span v-if="historyTruncated"
        >&nbsp;|&nbsp;{{ t('common.rawMessages.historyTruncated') }}</span
      >
      <span v-if="errorSummary">&nbsp;|&nbsp;{{ errorSummary }}</span>
      <span v-if="messageRate > 0"
        >&nbsp;|&nbsp;{{ messageRate }} {{ t('common.rawMessages.perSecond') }}</span
      >
      <span v-if="isPaused">&nbsp;|&nbsp;{{ t('common.rawMessages.paused') }}</span>
    </div>
    <IapUpgradeDialog v-model="iapDialogVisible" />
  </div>
</template>

<script setup lang="ts">
import { ref, shallowRef, computed, inject, watch, nextTick, onMounted, onUnmounted } from 'vue'
import { useNmea } from '@/composables/gnss/useNmea'
import { gnssSolverSessionKey } from '@/composables/useGnssSolverSession'
import {
  Filter,
  Clock,
  Bottom,
  Search,
  Delete,
  VideoPause,
  VideoPlay,
  ArrowUp,
  ArrowDown,
  Edit,
  Position,
  Document,
  DataAnalysis,
  UploadFilled,
} from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { activeDataTransport } from '@/core/device/ActiveDataTransport'
import { SerialLoopSender, type SendMetrics } from '@/core/serial/SerialLoopSender'
import {
  findTimelineMessageIndex,
  useConsole,
  type ConsoleMessage,
} from '@/composables/flow/useConsole'
import { useFileTimeline } from '@/composables/useFileTimeline'
import { useMessageSettings } from '@/composables/useMessageSettings'
import { useDevice } from '@/hooks/useDevice'
import emitter from '@/hooks/useMitt'
import { RecycleScroller } from 'vue-virtual-scroller'
import { parserLabel } from '@/composables/useDataSourceManager'
import { t } from '@/i18n'
import IapUpgradeDialog from './IapUpgradeDialog.vue'
import MessageRecordPreview from './MessageRecordPreview.vue'
import MessageInspectionPanel from './MessageInspectionPanel.vue'
import MessageBrowser from './MessageBrowser.vue'
import {
  inspectMessage,
  messageText,
  type InspectableMessageFormat,
} from '@/core/data/MessageViewModel'
import { splitCsvLine } from '@/core/data/TextRecordParser'

// DOM引用
const consoleRoot = ref<HTMLDivElement | null>(null)
const consoleContent = ref<HTMLDivElement | null>(null)
const searchInput = ref<InstanceType<typeof HTMLInputElement> | null>(null)
const scrollerRef = ref<InstanceType<typeof RecycleScroller> | null>(null)
const scrollerGeneration = ref(0)

// 搜索状态
const showSearchBox = ref(false)
const currentResultIndex = ref(-1)
const searchResults = ref<any[]>([])
const isSearching = ref(false)

const solverSession = inject(gnssSolverSessionKey, null)
// Solver messages are isolated from receiver/serial messages.
const {
  messages,
  validMsgCount,
  mixedMessages,
  historyTruncated,
  skippedLines,
  dataFormat,
  regexPattern,
  csvSchema,
  positionHeaders,
  displayFormat,
  dataFilter,
  dataTimestamp,
  dataAutoScroll,
  isPaused,
  filteredMessages,
  totalCount,
  searchQuery,
  clearMessages,
  toggleFilter,
  toggleDisplayFormat,
  toggleTimestamp,
  toggleAutoScroll,
  togglePause,
  saveToFile,
  sendMessage,
} = solverSession?.displayConsole ?? useConsole(true)

// 获取设备连接状态
const { deviceConnected, activeDataParser, globalDevice } = useDevice()
const { showMessageDividers, messageViewMode, setMessageViewMode } = useMessageSettings()
const { parseErrors } = useNmea()
const errorSummary = computed(() => {
  const errors = !solverSession && dataFormat.value === 'nmea' ? parseErrors.value : null
  const checksum = errors?.checksum ?? 0
  const malformed = errors?.malformed ?? 0
  const dropped = (errors?.dropped ?? 0) + skippedLines.value
  return checksum + malformed + dropped
    ? t('common.rawMessages.inputErrors', { checksum, malformed, dropped })
    : ''
})
const solverLog = computed(() => solverSession?.channel.value === 'log')
const recognizedFormat = computed<InspectableMessageFormat | 'none'>(() => {
  if (solverLog.value) return 'none'
  if (dataFormat.value !== 'none') return dataFormat.value
  if (solverSession?.display.signals?.satelliteCountSource?.value === 'rtklib-pos')
    return 'rtklib-pos'
  if (!solverSession && activeDataParser.value === 'rtklib-pos') return 'rtklib-pos'
  return (
    messages.value.slice(0, 24).find((message) => message.dataType !== 'none' && message.isValid)
      ?.dataType ?? 'none'
  )
})
const activeView = computed(() => (solverLog.value ? 'raw' : messageViewMode.value))
const packetView = computed(() => activeView.value === 'packet')
const messageView = computed(() => activeView.value === 'message')
const csvView = computed(() => packetView.value && recognizedFormat.value === 'csv')
const csvColumns = computed(() => {
  if (activeView.value === 'raw' || recognizedFormat.value !== 'csv') return []
  const schema = csvSchema.value
  let count = schema?.columns.length ?? 0
  // Extra columns on the first records get their own cells even when not
  // named by the original header. The detail view is not column-limited.
  for (const message of messages.value.slice(0, 24)) {
    if (message.dataType === 'csv') {
      const text = messageText(message.raw, 'csv', message.sourceFormat ?? 'ascii')
      count = Math.max(count, splitCsvLine(text).length)
    }
  }
  return Array.from({ length: Math.min(count, 64) }, (_, index) => {
    const title = schema?.headerKey ? schema.columns[index] : undefined
    return title || t('common.rawMessages.csvColumn', { number: index + 1 })
  })
})
const csvLayoutStyle = computed(() => ({
  '--message-csv-width': `${csvColumns.value.length * 110 + (dataTimestamp.value ? 103 : 0)}px`,
  '--message-csv-grid': `${dataTimestamp.value ? '103px ' : ''}repeat(${Math.max(1, csvColumns.value.length)}, minmax(110px, 1fr))`,
}))
const headerOffset = computed(() =>
  csvView.value &&
  csvSchema.value?.headerKey &&
  csvSchema.value.headerKey === filteredMessages.value[0]?.key
    ? 1
    : 0,
)
const visibleMessages = computed(() =>
  headerOffset.value ? filteredMessages.value.slice(headerOffset.value) : filteredMessages.value,
)
const selectedRecord = shallowRef<ConsoleMessage | null>(null)
const selectedInspection = computed(() => {
  const record = selectedRecord.value
  return (
    record &&
    inspectMessage(textFor(record), formatFor(record), {
      csvColumns: csvColumns.value,
      regex: regexPattern.value,
      positionHeaders: positionHeaders.value,
    })
  )
})

function formatFor(record: ConsoleMessage): InspectableMessageFormat | 'none' {
  return record.dataType === 'none' ? recognizedFormat.value : record.dataType
}

function textFor(record: ConsoleMessage): string {
  const format = formatFor(record)
  return format === 'none' ? record.raw : messageText(record.raw, format, displayFormat.value)
}

watch([recognizedFormat, activeView, () => solverSession?.channel.value], () => {
  selectedRecord.value = null
})
watch(
  totalCount,
  (count) => {
    if (count === 0) selectedRecord.value = null
  },
  { flush: 'sync' },
)
const fileTimeline = solverSession?.display.timeline ?? useFileTimeline()
const timelineMessageIndex = computed(() => {
  if (
    !fileTimeline.active.value ||
    fileTimeline.indexing.value ||
    dataFormat.value === 'rtcm3' ||
    solverSession?.channel.value === 'log'
  )
    return -1
  const source = filteredMessages.value
  const index = findTimelineMessageIndex(source, fileTimeline.elapsedMilliseconds.value)
  const elapsed = source[index]?.fileElapsedMilliseconds
  // Untimed GSV fragments may follow a timed fix. Keep the selected row on the fix itself.
  for (
    let candidate = index;
    candidate >= 0 && source[candidate].fileElapsedMilliseconds === elapsed;
    candidate--
  ) {
    if (
      /^\s*(?:\$..(?:GGA|RMC),|\d{4}[/-]\d{2}[/-]\d{2}\s|\d{1,4}\s+\d)/.test(source[candidate].raw)
    )
      return candidate
  }
  return index
})
const timelineMessageKey = computed(
  () => filteredMessages.value[timelineMessageIndex.value]?.key ?? '',
)

// 点击解析徽标：打开数据接入弹框并短暂高亮数据格式配置
// 注意：useDevice 状态非单例，必须经 emitter 由 ToolBar 自己的实例打开弹框
const openParserConfig = () => {
  emitter.emit('input-event')
  emitter.emit('highlight-parser-format')
}

const iapDialogVisible = ref(false)

// 输入框状态
const inputMessage = ref('')
const inputFormat = ref<'hex' | 'ascii'>('ascii')
const addNewLine = ref(false)
const loopSendFrequency = ref(1)
const loopSendActive = ref(false)
const loopSender = new SerialLoopSender()
const loopMetrics = shallowRef<SendMetrics>()
const serialConnected = computed(
  () => globalDevice.value.type === 'serial' && deviceConnected.value,
)
const loopFrequencyValid = computed(
  () =>
    Number.isFinite(loopSendFrequency.value) &&
    loopSendFrequency.value >= 0.1 &&
    loopSendFrequency.value <= 100,
)

function stopLoopSend(): void {
  loopSender.stop()
  loopSendActive.value = false
  if (loopMetrics.value) loopMetrics.value = { ...loopMetrics.value, pending: 0 }
}

function toggleLoopSend(): void {
  if (loopSendActive.value) {
    stopLoopSend()
    return
  }
  if (!serialConnected.value || !inputMessage.value.trim() || !loopFrequencyValid.value) return
  const connectionId = activeDataTransport.connectionId
  loopSender.start(
    loopSendFrequency.value,
    () => {
      if (activeDataTransport.connectionId !== connectionId || !serialConnected.value)
        throw new Error(t('common.rawMessages.loopSerialRequired'))
      return sendMessage(inputMessage.value.trim(), inputFormat.value, addNewLine.value)
    },
    (metrics, error) => {
      loopMetrics.value = metrics
      if (metrics.failed) {
        stopLoopSend()
        ElMessage.error(error instanceof Error ? error.message : String(error))
      }
    },
  )
  loopSendActive.value = loopSender.running
}

watch(serialConnected, (connected) => {
  if (!connected) stopLoopSend()
})
watch(iapDialogVisible, (visible) => {
  if (visible) stopLoopSend()
})

// 性能监控
const messageRate = ref(0)
const lastMessageCount = ref(0)
const lastRateCheck = ref(Date.now())

// 搜索相关方法
const performSearch = () => {
  if (!searchQuery.value.trim()) {
    searchResults.value = []
    currentResultIndex.value = -1
    return
  }

  isSearching.value = true

  // 执行搜索（忽略空格）
  const searchText = searchQuery.value.toLowerCase().replace(/\s+/g, '')
  const results = filteredMessages.value.filter((msg) => {
    const rawText = msg.raw.toLowerCase().replace(/\s+/g, '')
    const timestampText = msg.timestamp.toLowerCase().replace(/\s+/g, '')
    return rawText.includes(searchText) || timestampText.includes(searchText)
  })

  searchResults.value = results
  currentResultIndex.value = results.length > 0 ? 0 : -1

  isSearching.value = false

  // 如果有搜索结果，自动滚动到第一条并居中显示
  if (results.length > 0 && currentResultIndex.value >= 0) {
    nextTick(() => {
      scrollToSearchResult()
      // 搜索完成后聚焦到搜索框，方便继续操作
      searchInput.value?.focus()
    })
  }
}

// 搜索导航
const findNext = () => {
  if (searchResults.value.length === 0) return

  currentResultIndex.value = (currentResultIndex.value + 1) % searchResults.value.length
  scrollToSearchResult()
}

const findPrev = () => {
  if (searchResults.value.length === 0) return

  currentResultIndex.value =
    currentResultIndex.value === 0 ? searchResults.value.length - 1 : currentResultIndex.value - 1
  scrollToSearchResult()
}

const scrollToSearchResult = () => {
  if (currentResultIndex.value < 0 || !searchResults.value[currentResultIndex.value]) return

  const targetMessage = searchResults.value[currentResultIndex.value]
  const targetIndex = filteredMessages.value.findIndex((msg) => msg.key === targetMessage.key)

  if (targetIndex !== -1) {
    nextTick(() => {
      scrollToIndexWithCenter(targetIndex)
    })
  }
}

const scrollToIndexWithCenter = (index: number) => {
  if (!scrollerRef.value) return

  try {
    const scroller = scrollerRef.value
    if (typeof scroller.scrollToItem === 'function') {
      // 尝试使用center选项，如果支持的话
      scroller.scrollToItem(Math.max(0, index - headerOffset.value))
    }
  } catch (error) {
    console.warn('[搜索] 滚动失败:', error)
  }
}

// 清除搜索
const clearSearch = () => {
  searchQuery.value = ''
  searchResults.value = []
  currentResultIndex.value = -1
}

// RecycleScroller 复用 DOM 节点,行的 DOM 顺序与视觉顺序经常不一致——库自己只在滚动
// 停止约 300ms 后才重排(sortViews)。若用户在重排前拖选,浏览器按 DOM 顺序序列化选区,
// 会把夹在中间的十几行无关消息一起复制走。拖选开始前主动重排一次,让 DOM 顺序对齐视觉
// 顺序,原生复制即为所见即所选。
const sortMessageRows = (event: MouseEvent) => {
  if (event.button !== 0) return
  const scroller = scrollerRef.value
  if (scroller && typeof scroller.sortViews === 'function') scroller.sortViews()
}

// UI 控制方法
const toggleSearch = () => {
  showSearchBox.value = !showSearchBox.value
  if (showSearchBox.value) {
    nextTick(() => {
      searchInput.value?.focus()
    })
  } else {
    clearSearch()
  }
}

const clearConsole = () => {
  window.getSelection()?.removeAllRanges()
  selectedRecord.value = null
  clearMessages()
  scrollerGeneration.value += 1
}

const saveConsoleData = () => {
  saveToFile()
}

const getMessageClasses = (item: any, index?: number) => {
  const classes: any = {
    'valid-message': item.isValid,
    'invalid-message': !item.isValid,
    'timeline-current': item.key === timelineMessageKey.value,
    'search-match':
      searchQuery.value && item.raw.toLowerCase().includes(searchQuery.value.toLowerCase()),
  }

  // 添加数据类型类
  if (item.dataType === 'json') {
    classes['json'] = true
  } else if (item.dataType === 'nmea') {
    classes['nmea'] = true
  }

  // 如果是当前搜索结果，添加高亮类
  if (index !== undefined && searchResults.value[currentResultIndex.value]?.key === item.key) {
    classes['current-search-result'] = true
  }

  return classes
}

const highlightSearch = (text: string, query: string) => {
  const html = (value: string) =>
    value.replace(/[&<>]/g, (character) =>
      character === '&' ? '&amp;' : character === '<' ? '&lt;' : '&gt;',
    )
  if (!query) return html(text)

  // 移除查询中的空格用于匹配
  const searchText = query.replace(/\s+/g, '')
  if (!searchText) return html(text)

  // 在原始文本中查找匹配的字符序列，忽略中间的空格
  let lastIndex = 0
  let highlightedText = ''

  // 逐个字符匹配，忽略空格
  for (let i = 0; i < text.length; i++) {
    let matchCount = 0
    let textIndex = i
    let searchIndex = 0

    // 尝试匹配搜索文本
    while (textIndex < text.length && searchIndex < searchText.length) {
      if (text[textIndex] === ' ' || text[textIndex] === '\t') {
        textIndex++
        continue
      }
      if (text[textIndex].toLowerCase() === searchText[searchIndex].toLowerCase()) {
        matchCount++
        searchIndex++
      } else {
        break
      }
      textIndex++
    }

    // 如果完全匹配，高亮这部分内容
    if (matchCount === searchText.length) {
      const matchEnd = textIndex
      highlightedText += html(text.slice(lastIndex, i))
      highlightedText += `<mark>${html(text.slice(i, matchEnd))}</mark>`
      lastIndex = matchEnd
      i = matchEnd - 1
    }
  }

  // 添加剩余文本
  highlightedText += html(text.slice(lastIndex))

  return highlightedText
}

// 监控消息速率
watch(totalCount, (newCount) => {
  const now = Date.now()
  const timeDiff = now - lastRateCheck.value

  if (timeDiff >= 1000) {
    // 每秒更新一次
    messageRate.value = Math.round(((newCount - lastMessageCount.value) * 1000) / timeDiff)
    lastMessageCount.value = newCount
    lastRateCheck.value = now
  }
})

// 键盘事件处理
const handleKeydown = (event: KeyboardEvent) => {
  // ESC键关闭搜索框
  if (event.key === 'Escape' && showSearchBox.value) {
    toggleSearch()
  }

  // Ctrl+F 打开搜索
  if ((event.ctrlKey || event.metaKey) && event.key === 'f') {
    event.preventDefault()
    toggleSearch()
  }

  // 搜索模式下的导航快捷键
  if (showSearchBox.value) {
    switch (event.key) {
      case 'Enter':
        // 不处理Enter键，防止触发默认行为
        break
      case 'ArrowUp':
        event.preventDefault()
        findPrev()
        break
      case 'ArrowDown':
        event.preventDefault()
        findNext()
        break
    }
  }
}

const handleAutoScroll = () => {
  if (!dataAutoScroll.value) {
    handleScrollToBottom()
  }
  toggleAutoScroll()
}

// 发送消息
const handleSendMessage = async () => {
  if (!inputMessage.value.trim() || !deviceConnected.value || loopSendActive.value) return
  try {
    await sendMessage(inputMessage.value.trim(), inputFormat.value, addNewLine.value)
  } catch (error) {
    ElMessage.error(error instanceof Error ? error.message : String(error))
  }
}

// 滚动到底部函数 - rAF 节流版本，避免高频消息下的强制布局风暴
let scrollScheduled = false
const handleScrollToBottom = () => {
  if (scrollScheduled) return
  if (!scrollerRef.value || visibleMessages.value.length === 0) return
  scrollScheduled = true
  requestAnimationFrame(() => {
    scrollScheduled = false
    if (!scrollerRef.value) return
    if (visibleMessages.value.length)
      scrollerRef.value.scrollToItem(visibleMessages.value.length - 1)
  })
}

const scrollToTimelineMessage = () => {
  if (!scrollerRef.value || filteredMessages.value.length === 0) return

  const targetIndex = timelineMessageIndex.value
  if (targetIndex < 0) return
  scrollerRef.value.scrollToItem(Math.max(0, targetIndex - headerOffset.value))
}

// 监听搜索查询变化
watch(searchQuery, () => {
  performSearch()
})

// 监听消息变化，如果处于置底状态则保持置底
watch([() => visibleMessages.value.length, activeView], () => {
  if (dataAutoScroll.value && !isPaused.value) {
    nextTick(() => {
      handleScrollToBottom()
    })
  }
})

watch(
  () =>
    [
      fileTimeline.elapsedMilliseconds.value,
      fileTimeline.dragging.value,
      fileTimeline.active.value,
      fileTimeline.seekRevision.value,
    ] as const,
  (current, previous) => {
    if (!fileTimeline.active.value || fileTimeline.indexing.value) return
    if (solverSession?.channel.value === 'log') return
    if (!dataAutoScroll.value && !fileTimeline.dragging.value && current[3] === previous?.[3])
      return
    nextTick(() => {
      scrollToTimelineMessage()
    })
  },
)

// 生命周期钩子
onMounted(() => {
  if (!solverSession && !fileTimeline.active.value && !fileTimeline.indexing.value) {
    clearConsole()
  }

  if (dataAutoScroll.value) {
    nextTick(() => {
      handleScrollToBottom()
    })
  }

  if (solverSession) dataFormat.value = 'none'

  // 添加滚动事件监听
  nextTick(() => {
    if (consoleRoot.value) {
      consoleRoot.value.addEventListener('keydown', handleKeydown)
    }
  })
})

onUnmounted(() => {
  stopLoopSend()
  if (consoleRoot.value) {
    consoleRoot.value.removeEventListener('keydown', handleKeydown)
  }
})
</script>

<style scoped>
/* 浅色主题样式，与FlowConsole保持一致 */
.flow-console-virtual {
  display: flex;
  flex-direction: column;
  height: 800px;
  max-height: 100%;
  border: 1px solid var(--app-border);
  overflow: hidden;
  background-color: var(--app-surface);
  color: var(--app-text);
  box-sizing: border-box;
  position: relative;
  z-index: 1;
  outline: none;
  /* 容器查询锚点：组件在卡片窗口内，viewport 媒体查询感知不到实际宽度 */
  container-name: console-input;
  container-type: inline-size;
}

.flow-console-virtual:focus {
  outline: none;
}

/* 头部控制栏样式 - 浅色主题 */
.console-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 8px 12px;
  background-color: var(--app-surface-muted);
  border-bottom: 1px solid var(--app-border);
  flex: none;
  min-height: 50px;
  box-sizing: border-box;
}

.console-controls {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ui-space-xs) var(--ui-space-md);
  width: 100%;
}

.left-controls,
.right-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ui-space-sm);
}

.right-controls {
  margin-inline-start: auto;
}

.message-view-select {
  flex: 0 0 88px;
  width: 88px;
}

.console-controls .message-encoding-action {
  min-block-size: var(--panel-control-size);
  padding-inline: var(--ui-space-md);
}

.console-controls :deep(.el-button + .el-button) {
  margin-left: 0;
}

.solver-message-channel {
  flex: 0 0 140px;
  width: 140px;
}

/* 解析方式由 Input 数据源统一配置。 */
.data-parser-badge {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--ui-space-xs);
  box-sizing: border-box;
  block-size: var(--panel-control-size);
  padding: 0 var(--ui-space-md);
  border: 1px solid var(--app-border);
  border-radius: 5px;
  cursor: pointer;
  color: var(--app-text-muted);
  background: var(--app-surface);
  font: inherit;
  font-size: 12px;
  white-space: nowrap;
}

.data-parser-badge:hover {
  background: var(--app-hover);
  border-color: var(--el-color-primary);
}

.data-parser-badge strong {
  color: var(--el-color-primary);
  font-size: 12px;
  font-weight: 600;
}

/* 搜索框样式 - 浅色主题 */
.search-bar {
  background-color: color-mix(in srgb, var(--el-color-primary) 10%, var(--app-surface));
  border-bottom: 1px solid color-mix(in srgb, var(--el-color-primary) 30%, var(--app-border));
  padding: 8px 12px;
  backdrop-filter: blur(2px);
}

.search-container {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  flex-wrap: wrap;
}

.message-search-input {
  max-width: 100%;
  width: 200px;
}

.search-info-text {
  color: #096dd9;
  font-size: 12px;
}

/* 控制台内容区域 - 浅色主题 */
.console-content-virtual {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  background-color: var(--app-surface);
  position: relative;
}

.scroller {
  height: 100%;
  background: var(--app-surface);
  color: var(--app-text);
  font-family: 'Consolas', 'Monaco', 'Menlo', monospace;
  font-size: 14px;
  line-height: 1.5;
  padding: 12px;
  box-sizing: border-box;
}

.scroller--csv {
  padding: 0;
}

.scroller--csv :deep(.vue-recycle-scroller__item-wrapper),
.message-csv-header {
  min-width: var(--message-csv-width);
}

.scroller--csv :deep(.vue-recycle-scroller__slot) {
  position: sticky;
  top: 0;
  z-index: 1;
}

.message-csv-header {
  display: grid;
  grid-template-columns: var(--message-csv-grid);
  min-height: 25px;
  border-bottom: 1px solid var(--app-border-strong);
  background-color: var(--app-surface-muted);
  color: var(--app-text-secondary);
  font-family: inherit;
  font-size: 11px;
  font-weight: 650;
}

.message-csv-header span {
  min-width: 0;
  align-content: center;
  overflow: hidden;
  padding: 2px 8px;
  border-inline-start: 1px solid var(--app-border);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.message-line.message-line--formatted {
  padding: 0;
}

.message-line.message-line--csv {
  border-inline-start: 0;
}

.formatted-message-item {
  display: flex;
  align-items: center;
  gap: var(--ui-space-sm);
  width: 100%;
  height: 100%;
  min-width: 0;
  padding: 0 7px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}

.formatted-message-item .timestamp {
  flex: none;
}

.message-line--csv .formatted-message-item {
  display: grid;
  grid-template-columns: var(--message-csv-grid);
  gap: 0;
  padding: 0;
}

.message-line--csv .timestamp {
  margin: 0;
  padding: 0 8px;
}

.message-line.message-line--inspecting {
  background: color-mix(in srgb, var(--el-color-primary) 13%, var(--app-surface));
  box-shadow: inset 2px 0 var(--el-color-primary);
}

.message-line {
  display: flex;
  height: 25px;
  box-sizing: border-box;
  padding: 2px 12px;
  border-bottom: 1px solid var(--app-border);
  min-height: 25px;
  align-items: center;
  margin-bottom: 0;
  padding-left: 12px;
  border-left: 2px solid transparent;
  white-space: nowrap;
  overflow: hidden;
  text-align: left;
  border-radius: 0;
  transition: background-color 0.1s ease;
}

.hide-message-dividers .message-line {
  border-bottom: none;
}

.message-line:hover {
  background-color: var(--app-hover);
}

.message-line.json {
  color: #096dd9;
}
.message-line.nmea {
  color: #13c2c2;
}
.message-line.error {
  color: #ff4d4f;
}

/* 有效和无效消息样式 - 参考FlowConsole实现 */
.valid-message {
  color: var(--app-text);
  border-left-color: #28a745;
}

.invalid-message {
  color: #dc3545;
  border-left-color: #dc3545;
}

.solver-console .invalid-message {
  color: var(--app-text);
  border-left-color: var(--app-border);
}

.message-line.search-match {
  background: color-mix(in srgb, #faad14 14%, var(--app-surface));
  border-left-color: #faad14;
}

.message-line.current-search-result {
  background-color: color-mix(in srgb, #409eff 14%, var(--app-surface)) !important;
  border-left-color: #096dd9;
  font-weight: bold;
}

.message-line.timeline-current {
  border-left-color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 12%, var(--app-surface));
}

.loop-send-settings {
  display: grid;
  gap: var(--ui-space-md);
  font-size: 12px;
}

.loop-frequency-row {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
}

.loop-frequency-row .el-input-number {
  width: 176px;
}

.loop-send-settings > .el-button {
  width: 100%;
}

.timestamp {
  margin-right: 12px;
  opacity: 1;
  color: #28a745;
  font-size: 12px;
  font-weight: 600;
}

.message-content {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.message-content :deep(mark) {
  background-color: color-mix(in srgb, #faad14 32%, var(--app-surface));
  color: var(--app-text);
  padding: 0 2px;
  border-radius: 2px;
}

/* 底部状态栏样式 - 浅色主题 */
.console-footer {
  padding: 4px 10px;
  background-color: var(--app-surface-muted);
  border-top: 1px solid var(--app-border);
  font-size: 12px;
  color: var(--app-text-muted);
  font-weight: 500;
  display: flex;
  justify-content: center;
  align-items: center;
  flex-shrink: 0;
  height: auto;
  min-height: 26px;
}

/* 消息输入栏样式 - 浅色主题 */
.console-input-bar {
  padding: 8px 10px;
  background-color: var(--app-surface-muted);
  border-top: 1px solid var(--app-border);
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.input-container {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  width: 100%;
  gap: var(--ui-space-sm);
}

.message-entry {
  display: flex;
  flex: 1 1 360px;
  align-items: center;
  min-width: min(100%, 260px);
  gap: var(--ui-space-sm);
}

.format-select {
  flex: 0 0 78px;
  width: 78px;
}

.message-input {
  flex: 1 1 auto;
  min-width: 0;
}

.composer-actions,
.message-actions,
.iap-actions {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--ui-space-sm);
}

.composer-actions {
  flex: 0 1 auto;
  justify-content: flex-end;
  margin-left: auto;
}

.input-container :deep(.el-button) {
  min-height: 32px;
  padding-inline: 11px;
  font-size: 12px;
}

.input-container :deep(.el-button + .el-button) {
  margin-left: 0;
}

/* 换行/循环发送仅保留图标，去掉按钮底色与边框 */
.input-container :deep(.icon-only-action.el-button) {
  min-width: 28px;
  padding-inline: 4px;
  border-color: transparent;
  background: transparent;
  box-shadow: none;
}

.input-container :deep(.icon-only-action.el-button:hover),
.input-container :deep(.icon-only-action.el-button:focus-visible) {
  border-color: transparent;
  background: transparent;
}

.input-container :deep(.icon-only-action.el-button.active) {
  color: var(--el-color-primary);
}

.input-container :deep(.icon-only-action.el-button.active.danger) {
  color: var(--el-color-danger);
}

/* 默认半栏与窄窗下输入栏按钮仅保留图标，拉宽后恢复文字（悬浮 title 保留语义）。
   EP 会把插槽内容包进一层 span，文字 span 在第二层，图标不能一并隐藏 */
@container console-input (max-width: 720px) {
  .input-container :deep(.el-button) {
    padding-inline: 9px;
  }

  .input-container :deep(.el-button > span > span) {
    display: none;
  }

  .newline-icon {
    margin-right: 0;
  }
}

.newline-icon {
  flex: none;
  margin-right: 6px;
}

/* Element Plus 按钮样式调整 - 浅色主题 */
:deep(.el-button--default) {
  padding: 8px 16px;
  font-size: 13px;
}

:deep(.el-button--small) {
  padding: 6px 12px;
  font-size: 12px;
}

:deep(.el-button--text) {
  color: #6c757d;
}

:deep(.el-button--text:hover) {
  color: #409eff;
}

:deep(.el-button--primary) {
  background: #409eff;
  border-color: #409eff;
}

:deep(.el-button--success) {
  background: #67c23a;
  border-color: #67c23a;
}

:deep(.el-button--warning) {
  background: #e6a700;
  border-color: #e6a700;
}

/* 优化滚动条样式 - 浅色主题 */
.scroller::-webkit-scrollbar {
  width: 8px;
}

.scroller::-webkit-scrollbar-track {
  background: var(--app-surface-muted);
}

.scroller::-webkit-scrollbar-thumb {
  background-color: var(--app-border-strong);
  border-radius: 4px;
  border: 2px solid var(--app-surface-muted);
}

.scroller::-webkit-scrollbar-thumb:hover {
  background-color: #adb5bd;
}

/* Element Plus 选择框样式调整 */
:deep(.el-select__wrapper) {
  font-size: 12px;
}

:deep(.el-select__placeholder) {
  font-size: 12px;
}
</style>
