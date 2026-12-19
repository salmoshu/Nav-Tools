<template>
  <div
    class="dashboard"
    :class="{ 'dashboard-resizing': isGridResizing }"
    :style="dashboardStyle"
    @pointerdown.capture="handleDashboardPointerDown"
    @dragover="device.handleDragOver"
    @dragenter="device.handleDragEnter"
    @dragleave="device.handleDragLeave"
    @drop="device.handleDrop"
  >
    <!-- 拖拽提示遮罩层 -->
    <div v-if="!settingsOpen && device.isDragOver.value" class="drag-overlay"></div>

    <!-- 原有内容 -->
    <ToolBar
      v-if="toolbarRendered"
      v-show="!settingsOpen"
      @position-change="handleToolbarPositionChange"
    />

    <StatusBar
      v-if="statusbarRendered"
      v-show="!settingsOpen"
      @position-change="handleStatusbarPositionChange"
    />

    <div
      v-show="!settingsOpen"
      class="dashboard-content"
      :class="contentClasses"
      :style="contentStyle"
    >
      <!-- Grid Layout Plus 拖拽布局区域 -->
      <div class="dashboard-grid">
        <!-- use-css-transforms 需设置为 false，也即禁用 CSS 变换，否则会导致内层字体模糊 -->
        <grid-layout
          ref="gridLayoutRef"
          v-model:layout="layoutDraggableList"
          :col-num="12"
          :row-height="60"
          :is-draggable="true"
          :is-resizable="true"
          :vertical-compact="true"
          :use-css-transforms="false"
          :margin="[10, 10]"
          class="grid-layout"
        >
          <grid-item
            v-for="item in layoutDraggableList"
            :key="item.i"
            :drag-allow-from="'.card-header, .pure-content-card'"
            :drag-ignore-from="'.card-content *, .pure-content-actions, .vgl-item__resizer, a, button'"
            :x="item.x"
            :y="item.y"
            :w="item.w"
            :h="item.h"
            :i="item.i"
            :min-w="item.minW || 4"
            :min-h="item.minH || DEFAULT_PANEL_MIN_HEIGHT_ROWS"
            :max-w="item.maxW || 12"
            :max-h="item.maxH || 12"
            :class="{ 'pure-content-grid-item': pureContentItems.includes(item.i) }"
            @resize="resizeEvent"
            @resized="resizedEvent"
            @moved="movedEvent"
          >
            <div :id="`grid-item-${item.i}`" class="layout-component">
              <el-card
                class="box-card"
                shadow="never"
                :class="{
                  'full-screen-card': fullScreenItem === item.i,
                  'pure-content-card':
                    pureContentItems.includes(item.i) && fullScreenItem !== item.i,
                }"
              >
                <template v-if="fullScreenItem !== item.i" #header>
                  <div
                    class="card-header"
                    :title="t('app.dashboard.maximizeHint')"
                    @dblclick.stop="toggleCardFullScreen(item.i)"
                  >
                    <button
                      class="title panel-settings-entry"
                      type="button"
                      :title="t('app.settings')"
                      :aria-label="`${t(item.titleName)} · ${t('app.settings')}`"
                      @click.stop="openComponentSettings(item)"
                      @dblclick.stop="handlePanelTitleDoubleClick(item)"
                    >
                      <el-icon class="panel-title-icon" :size="15">
                        <component
                          :is="getPanelIconComponent(getWindowById(item.windowId)?.action)"
                        />
                      </el-icon>
                      <span>{{ t(item.titleName) }}</span>
                    </button>
                    <span
                      v-if="shouldShowNoData(item.windowId)"
                      class="panel-data-hint"
                      role="status"
                      :title="t('app.dashboard.noValidDataHint')"
                    >
                      <el-icon><InfoFilled /></el-icon>
                      <span>{{ t('app.dashboard.noValidData') }}</span>
                    </span>
                    <div class="card-actions" @dblclick.stop>
                      <PanelActionsMenu
                        show-detach
                        :pure-content="false"
                        :pure-content-available="fullScreenItem !== item.i"
                        @create-shortcut="createItemDesktopShortcut(item)"
                        @toggle-pure-content="togglePureContent(item)"
                        @detach="detachItem(item)"
                      />
                      <el-button
                        type="text"
                        class="fullscreen-btn"
                        :title="t('app.dashboard.fullscreen')"
                        :aria-label="t('app.dashboard.fullscreen')"
                        @click="toggleCardFullScreen(item.i)"
                      >
                        <el-icon><FullScreen /></el-icon>
                      </el-button>
                      <el-button
                        type="text"
                        class="remove-btn"
                        :title="t('app.dashboard.removeCard')"
                        :aria-label="t('app.dashboard.removeCard')"
                        @click="handleRemoveItem(item)"
                      >
                        <el-icon><Close /></el-icon>
                      </el-button>
                    </div>
                  </div>
                </template>
                <div
                  v-if="pureContentItems.includes(item.i) && fullScreenItem !== item.i"
                  class="pure-content-actions"
                >
                  <button
                    class="pure-content-fab"
                    type="button"
                    :title="t('app.dashboard.exitPureContent')"
                    :aria-label="t('app.dashboard.exitPureContent')"
                    @click.stop="togglePureContent(item)"
                    @dblclick.stop
                  >
                    <el-icon><Back /></el-icon>
                  </button>
                  <button
                    class="pure-content-fab is-close"
                    type="button"
                    :title="t('app.dashboard.removeCard')"
                    :aria-label="t('app.dashboard.removeCard')"
                    @click.stop="handleRemoveItem(item)"
                    @dblclick.stop
                  >
                    <el-icon><Close /></el-icon>
                  </button>
                </div>
                <div class="card-content component-surface">
                  <GnssSolverScope v-if="isSolverWorkspace"
                    ><component :is="item.component"
                  /></GnssSolverScope>
                  <component :is="item.component" v-else />
                </div>
              </el-card>
            </div>
          </grid-item>
        </grid-layout>
      </div>
    </div>

    <ApplicationSelector
      :open="isApplicationSelectorOpen"
      @close="closeApplicationSelector"
      @select="handleApplicationSelect"
      @open-window="openApplicationWindow"
      @open-component-window="openComponentWindow"
    />
  </div>
</template>

<script setup lang="ts">
import ToolBar from './ToolBar.vue'
import GnssSolverScope from './windows/gnsslib/GnssSolverScope.vue'
import StatusBar from './StatusBar.vue'
import ApplicationSelector from './ApplicationSelector.vue'
import { ref, computed, nextTick, onMounted, onUnmounted, provide, watch } from 'vue'
import { GridLayout, GridItem } from 'grid-layout-plus'
import { ElButton, ElCard, ElIcon, ElMessageBox } from 'element-plus'
import { ElMessage } from '@/components/appMessage'
import { Back, Close, FullScreen, InfoFilled } from '@element-plus/icons-vue'
import PanelActionsMenu from './PanelActionsMenu.vue'
import emitter from '@/hooks/useMitt'
import { useLayoutManager } from '@/composables/useLayoutManager'
import { DEFAULT_PANEL_MIN_HEIGHT_ROWS, expandPanel } from '@/core/layout/PanelCollapse'
import type { LayoutItem } from '@/composables/useLayoutManager'
import {
  showStatusBar,
  showToolBar,
  toolbarPosition,
  statusbarPosition,
} from '@/composables/useStatusManager'
import { getWindowById, getWindowsByIds, windowCatalog } from '@/settings/config'
import { createComponentDesktopShortcut } from '@/core/panels/componentIcon'
import { settingsSectionForComponent } from '@/core/settings/ComponentSettings'
import { getPanelIconComponent } from '@/settings/panelIcons'
import { useDevice } from '@/hooks/useDevice'
import { detectGnssTextParser } from '@/core/data/GnssTextFormat'
import type { GnssLaunch } from '@/core/handoff/AppHandoff'
import { useApplicationSelector } from '@/composables/useApplicationSelector'
import { shouldPreserveDeviceForHandoff } from '@/composables/useAppHandoff'
import { usePanelDataStatus } from '@/composables/usePanelDataStatus'
import { createBrowserIpcTransport } from '@/core/platform/IpcTransport'
import {
  buildConfigurationExport,
  downloadConfigurationExport,
} from '@/core/config/ConfigurationExport'
import { t } from '@/i18n'

const props = defineProps<{
  initialApplicationId?: string
  settingsOpen?: boolean
}>()

const emit = defineEmits<{
  'fullscreen-panel-change': [panel?: { title: string; action?: string; windowId: string }]
  'application-selected': []
}>()

const {
  applications,
  currentApplication,
  currentApplicationId,
  isApplicationSelectorOpen,
  selectApplication,
  openApplicationSelector,
  closeApplicationSelector,
} = useApplicationSelector()
const isSolverWorkspace = computed(
  () =>
    currentApplication.value?.id === 'gnsslib' ||
    (currentApplication.value?.windowIds.includes('gnsslib-solver') ?? false),
)
const { shouldShowNoData } = usePanelDataStatus()
const ipc = createBrowserIpcTransport()
let removeSaveListener: (() => void) | undefined
let removeRestoreListener: (() => void) | undefined

if (props.initialApplicationId) {
  selectApplication(props.initialApplicationId, false)
}

// 初始化设备管理和文件拖放功能 - 移到这里！
const device = useDevice()
// A lazy GNSS panel may mount after the main file has finished loading.
const pendingGnssReferences = ref<GnssLaunch>()
provide('pendingGnssReferences', pendingGnssReferences)
watch(
  currentApplicationId,
  (next, previous) => {
    pendingGnssReferences.value = undefined
    if (next !== previous && !shouldPreserveDeviceForHandoff(previous, next))
      device.removeCurrDevice({ clearWorkspace: true })
  },
  { flush: 'sync' },
)

const {
  layoutDraggableList,
  pureContentItems,
  initLayout,
  saveCurrentLayout,
  saveLayout,
  autoLayout,
  resetLayout,
  editLayout,
  addItem,
  removeItem,
  handleApplicationChange,
} = useLayoutManager()

const handleExportConfiguration = () => {
  try {
    const exportedAt = new Date()
    saveCurrentLayout()
    const configuration = buildConfigurationExport(localStorage, {
      applications: applications.value,
      selectedApplicationId: currentApplicationId.value,
      exportedAt,
    })
    downloadConfigurationExport(configuration, exportedAt)
    ElMessage({
      message: t('app.toolbar.exportConfigurationSuccess'),
      type: 'success',
      placement: 'bottom-right',
      offset: 50,
    })
  } catch (error) {
    console.error('Failed to export Nav-Tools configuration:', error)
    ElMessage({
      message: t('app.toolbar.exportConfigurationFailed'),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  }
}

const handleApplicationSelect = async (applicationId: string) => {
  const application = selectApplication(applicationId)
  if (!application) return

  exitFullScreen()
  await handleApplicationChange(application.id, true)
  emit('application-selected')
}

const openApplicationWindow = async (applicationId: string) => {
  const application = applications.value.find((candidate) => candidate.id === applicationId)
  if (!application) return

  const windowId = await window.ipcRenderer.invoke('open-application-window', {
    id: application.id,
    name: application.name,
  })
  if (windowId === null) {
    ElMessage({
      message: t('app.dashboard.openWindowFailed'),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  }
}

let panelSettingsTimer: ReturnType<typeof setTimeout> | undefined

const openComponentSettings = (item: LayoutItem) => {
  if (panelSettingsTimer) clearTimeout(panelSettingsTimer)
  panelSettingsTimer = setTimeout(() => {
    panelSettingsTimer = undefined
    emitter.emit('open-settings', settingsSectionForComponent(item.windowId))
  }, 220)
}

const handlePanelTitleDoubleClick = (item: LayoutItem) => {
  if (panelSettingsTimer) clearTimeout(panelSettingsTimer)
  panelSettingsTimer = undefined
  toggleCardFullScreen(item.i)
}

/**
 * 组件卡片的「...」菜单:为该组件创建桌面快捷方式(保存位置自选,双击直达独立窗口,
 * 图标 = 应用主图标 + 组件角标)。用户在保存对话框取消时静默返回。
 */
const createItemDesktopShortcut = async (item: { windowId: string }) => {
  const definition = getWindowsByIds([item.windowId])[0]
  if (!definition) return
  try {
    const saved = await createComponentDesktopShortcut(definition.id, t(definition.title))
    if (!saved) return
    ElMessage({
      message: t('app.dashboard.shortcutCreated'),
      type: 'success',
      placement: 'bottom-right',
      offset: 50,
    })
  } catch (error) {
    ElMessage({
      message: error instanceof Error ? error.message : String(error),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  }
}

/**
 * 组件快捷方式:把单个组件直接开成桌面独立窗口(原卡片保留在布局中,不是分离)。
 * windowId 沿用面板目录 id,独立窗口据此接收主窗口广播的实时数据路由。
 * 传入卡片 item 时按其当前尺寸开窗,体验与分离窗口一致。
 */
const openComponentWindow = async (windowId: string, item?: { i: string }) => {
  const definition = getWindowsByIds([windowId])[0]
  if (!definition || !window.ipcRenderer) return

  const element = item ? document.getElementById(`grid-item-${item.i}`) : null
  const cardData = {
    componentName: definition.componentName,
    windowId: definition.id,
    title: t(definition.title),
    props: {},
    width: element ? element.clientWidth : 980,
    height: element ? element.clientHeight : 660,
  }
  try {
    const opened = await window.ipcRenderer.invoke('open-card-window', JSON.stringify(cardData))
    if (typeof opened !== 'number') {
      ElMessage({
        message: t('app.dashboard.openWindowFailed'),
        type: 'error',
        placement: 'bottom-right',
        offset: 50,
      })
    }
  } catch (error) {
    ElMessage({
      message: error instanceof Error ? error.message : String(error),
      type: 'error',
      placement: 'bottom-right',
      offset: 50,
    })
  }
}

// 工具栏和状态栏位置状态
// toolbarPosition / statusbarPosition 为 useStatusManager 提供的全局共享引用
// （兼顾持久化与跨组件同步）
const toolbarSize = ref({ width: 40, height: 40 })
const statusbarSize = ref({ width: 200, height: 60 })

// 全屏相关状态
const fullScreenItem = ref<string | null>(null)

watch(pureContentItems, () => saveCurrentLayout(), { deep: true })

function togglePureContent(item: LayoutItem) {
  if (fullScreenItem.value !== null) return
  if (pureContentItems.value.includes(item.i)) {
    pureContentItems.value = pureContentItems.value.filter((id) => id !== item.i)
    return
  }
  expandPanel(item)
  pureContentItems.value.push(item.i)
}

const isGridResizing = ref(false)
const gridLayoutRef = ref<InstanceType<typeof GridLayout> | null>(null)

// 工具栏/状态栏实际渲染状态：延迟跟随用户切换状态。
// 全屏模式下隐藏时，先让 full-screen-card 拉伸（dashboardStyle 已基于 showToolBar 更新），
// 等待浏览器渲染一帧后再移除 toolbar/statusbar，避免瞬间露出下方内容。
// 显示时立即渲染，由 toolbar 填充全屏卡片让出的空间。
const toolbarRendered = ref(showToolBar.value)
const statusbarRendered = ref(showStatusBar.value)

watch(showToolBar, (visible) => {
  if (visible) {
    // 显示：立即渲染 toolbar，填充全屏卡片让出的空间
    toolbarRendered.value = true
    return
  }
  // 隐藏：非全屏时立即移除；全屏时先拉伸全屏卡片再移除
  if (fullScreenItem.value === null) {
    toolbarRendered.value = false
    return
  }
  // 等待两帧：第一帧 dashboardStyle 更新触发 full-screen-card 拉伸，
  // 第二帧确认渲染完成后再隐藏 toolbar
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      toolbarRendered.value = false
    })
  })
})

watch(showStatusBar, (visible) => {
  if (visible) {
    statusbarRendered.value = true
    return
  }
  if (fullScreenItem.value === null) {
    statusbarRendered.value = false
    return
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      statusbarRendered.value = false
    })
  })
})

// grid-layout-plus 对 ResizeObserver 做了尾触发防抖；高速数据流下主动同步，避免卡片保留旧宽度。
function syncGridLayoutWidth() {
  const gridLayout = gridLayoutRef.value
  const gridElement = gridLayout?.$el as HTMLElement | undefined
  if (!gridLayout || !gridElement) return

  const width = gridElement.offsetWidth
  if (width > 0 && gridLayout.state.width !== width) {
    gridLayout.state.width = width
  }

  void nextTick(() => window.dispatchEvent(new Event('resize')))
}

watch(
  [showToolBar, showStatusBar, toolbarPosition, statusbarPosition, fullScreenItem],
  syncGridLayoutWidth,
  { flush: 'post' },
)

// 提供工具栏和状态栏位置的响应式引用
provide('toolbarPosition', toolbarPosition)
provide('statusbarPosition', statusbarPosition)
provide('toolbarSize', toolbarSize)
provide('statusbarSize', statusbarSize)

// 位置处理函数
const handleToolbarPositionChange = (position: 'top' | 'right' | 'bottom' | 'left') => {
  toolbarPosition.value = position
}

const handleStatusbarPositionChange = (position: 'left' | 'right') => {
  statusbarPosition.value = position
}

const exitFullScreen = () => {
  if (fullScreenItem.value === null) return

  fullScreenItem.value = null
  // 退出全屏时立即同步渲染状态：若 toolbar/statusbar 正处于延迟隐藏中，
  // 直接同步为用户实际开关状态，避免与内容区域重叠
  toolbarRendered.value = showToolBar.value !== false
  statusbarRendered.value = showStatusBar.value !== false
  emit('fullscreen-panel-change', undefined)
}

// 切换卡片全屏状态
const toggleCardFullScreen = (itemId: string | null) => {
  if (itemId === null || fullScreenItem.value === itemId) {
    exitFullScreen()
    return
  }

  const item = layoutDraggableList.value.find((candidate) => candidate.i === itemId)
  if (!item) return

  expandPanel(item)
  fullScreenItem.value = itemId
  emit('fullscreen-panel-change', {
    title: t(item.titleName),
    action: getWindowById(item.windowId)?.action,
    windowId: item.windowId,
  })
}

defineExpose({ exitFullScreen, navigateToApplication: handleApplicationSelect })

const runAfterExitingFullScreen = async (action: () => void | Promise<void>) => {
  if (fullScreenItem.value !== null) {
    exitFullScreen()
    await nextTick()
  }

  await action()
}

const openPanelFromToolbar = (windowId: string) =>
  runAfterExitingFullScreen(() => addItem(windowId))

// 处理键盘事件
const handleKeyDown = (event: KeyboardEvent) => {
  if (event.key !== 'Escape') return
  if (fullScreenItem.value !== null) {
    toggleCardFullScreen(null)
    return
  }
  if (pureContentItems.value.length > 0) {
    pureContentItems.value.pop()
    event.preventDefault()
  }
}

// 计算内容区域的类
const contentClasses = computed(() => {
  return {
    'toolbar-top': showToolBar.value === true && toolbarPosition.value === 'top',
    'toolbar-bottom': showToolBar.value === true && toolbarPosition.value === 'bottom',
    'toolbar-left': showToolBar.value === true && toolbarPosition.value === 'left',
    'toolbar-right': showToolBar.value === true && toolbarPosition.value === 'right',
    'statusbar-left': statusbarPosition.value === 'left',
    'statusbar-right': statusbarPosition.value === 'right',
  }
})

// Dashboard 根元素样式：将状态栏宽度作为 CSS 变量暴露给全屏卡片定位使用。
// 状态栏隐藏时置 0，全屏卡片无需为其让出空间。
const dashboardStyle = computed(() => {
  const statusbarW = showStatusBar.value ? statusbarSize.value.width : 0
  const toolbarW = showToolBar.value === true ? toolbarSize.value.width : 0
  const toolbarH = showToolBar.value === true ? toolbarSize.value.height : 0

  // 全屏卡片的左右偏移：综合考虑工具栏(左右)与状态栏(左右)的位置
  // 工具栏在左侧时，全屏卡片左侧需让出工具栏宽度；状态栏在左侧时再让出状态栏宽度
  let fsLeft = 0
  let fsRight = 0
  if (toolbarPosition.value === 'left') fsLeft += toolbarW
  if (toolbarPosition.value === 'right') fsRight += toolbarW
  if (showStatusBar.value) {
    if (statusbarPosition.value === 'left') fsLeft += statusbarW
    if (statusbarPosition.value === 'right') fsRight += statusbarW
  }
  // 全屏卡片的上下偏移：工具栏在上下时让出工具栏高度
  let fsTop = 0
  let fsBottom = 0
  if (toolbarPosition.value === 'top') fsTop += toolbarH
  if (toolbarPosition.value === 'bottom') fsBottom += toolbarH

  return {
    '--app-statusbar-size': `${statusbarW}px`,
    '--fs-left': `${fsLeft}px`,
    '--fs-right': `${fsRight}px`,
    '--fs-top': `${fsTop}px`,
    '--fs-bottom': `${fsBottom}px`,
    '--fs-width': `calc(100vw - ${fsLeft}px - ${fsRight}px)`,
    '--fs-height': `calc(100vh - var(--app-header-height, 38px) - ${fsTop}px - ${fsBottom}px)`,
  }
})

// 计算内容区域的样式
const contentStyle = computed(() => {
  let marginTop = 0
  let marginBottom = 0
  let marginLeft = 0
  let marginRight = 0

  // 先计算状态栏的位置（只在左右两侧）
  // 只有当showStatusBar为true时才计算状态栏的占位
  if (showStatusBar.value && !fullScreenItem.value) {
    switch (statusbarPosition.value) {
      case 'left':
        marginLeft += statusbarSize.value.width
        break
      case 'right':
        marginRight += statusbarSize.value.width
        break
    }
  }

  // 处理工具栏的位置，考虑与状态栏的边缘限制
  if (showToolBar.value === true && !fullScreenItem.value) {
    switch (toolbarPosition.value) {
      case 'top':
        // 当ToolBar在上边时，限制ToolBar下边缘在StatusBar上边缘
        marginTop += toolbarSize.value.height
        break
      case 'bottom':
        // 当ToolBar在下边时，限制ToolBar上边缘在StatusBar下边缘
        marginBottom += toolbarSize.value.height
        break
      case 'left':
        // 当ToolBar在左边时，限制ToolBar右边缘在StatusBar左边缘
        if (showStatusBar.value && statusbarPosition.value === 'left') {
          // 如果状态栏在左边，工具栏在状态栏右侧
          marginLeft = statusbarSize.value.width + toolbarSize.value.width
        } else {
          // 如果状态栏在右边或不存在，工具栏在左侧
          marginLeft += toolbarSize.value.width
        }
        break
      case 'right':
        // 当ToolBar在右边时，限制ToolBar左边缘在StatusBar右边缘
        if (showStatusBar.value && statusbarPosition.value === 'right') {
          // 如果状态栏在右边，工具栏在状态栏左侧
          marginRight = statusbarSize.value.width + toolbarSize.value.width
        } else {
          // 如果状态栏在左边或不存在，工具栏在右侧
          marginRight += toolbarSize.value.width
        }
        break
    }
  }

  return {
    marginTop: `${marginTop}px`,
    marginBottom: `${marginBottom}px`,
    marginLeft: `${marginLeft}px`,
    marginRight: `${marginRight}px`,
    height: `calc(100% - ${marginTop + marginBottom}px)`,
    width: `calc(100% - ${marginLeft + marginRight}px)`,
  }
})

function clearTextSelection() {
  window.getSelection()?.removeAllRanges()
}

function beginGridResize() {
  isGridResizing.value = true
  document.documentElement.classList.add('dashboard-resizing')
  clearTextSelection()
}

function endGridResize() {
  if (!isGridResizing.value) return
  isGridResizing.value = false
  document.documentElement.classList.remove('dashboard-resizing')
  clearTextSelection()
}

function refreshCardBodyHeight(i: string) {
  setTimeout(() => {
    const gridItem = document.getElementById(`grid-item-${i}`)
    if (gridItem) {
      const cardBody = gridItem.querySelector('.el-card__body') as HTMLElement
      if (cardBody) {
        // 触发重排
        cardBody.style.height = 'auto'
        setTimeout(() => {
          cardBody.style.height = `calc(100% - 40px)`
        }, 0)
      }
    }
  }, 0)
}

const handleDashboardPointerDown = (event: PointerEvent) => {
  const target = event.target as HTMLElement | null
  if (target?.closest('.el-overlay, .el-dialog, .data-input-dialog')) return
  if (target?.closest('.vgl-item__resizer')) beginGridResize()
}

// 事件处理函数
const resizeEvent = (i: string, newH: number, newW: number, newHPx: number, newWPx: number) => {
  beginGridResize()
  // 强制触发重绘，确保内容区域正确计算高度
  refreshCardBodyHeight(i)
}

const resizedEvent = (i: string) => {
  refreshCardBodyHeight(i)
  endGridResize()
}

const movedEvent = (i: string, newX: number, newY: number) => {
  // console.log('MOVED i=' + i + ', X=' + newX + ', Y=' + newY)
}

// 分离卡片到独立窗口
const detachItem = async (item: any) => {
  pureContentItems.value = pureContentItems.value.filter((id) => id !== item.i)
  if (window.ipcRenderer && item.componentName) {
    console.log('Detaching item:', item)
    console.log('Props:', item.props)

    const element = document.getElementById(`grid-item-${item.i}`)
    const width = element ? element.clientWidth : 800
    const height = element ? element.clientHeight : 600

    const cardData = {
      componentName: item.componentName,
      windowId: item.windowId,
      title: t(item.titleName),
      props: item.props,
      width,
      height,
    }

    console.log('cardData to send:', cardData)

    try {
      const serializedData = JSON.stringify(cardData)
      console.log('Serialized data:', serializedData)
      const windowId = await window.ipcRenderer.invoke('open-card-window', serializedData)
      if (windowId) removeItem(item.i)
    } catch (error) {
      console.error('Error invoking open-card-window:', error)
    }
  }
}

const handleRemoveItem = async (item: any) => {
  pureContentItems.value = pureContentItems.value.filter((id) => id !== item.i)
  if (item?.windowId === 'terminal' && window.ipcRenderer) {
    const sessions = await window.ipcRenderer.invoke('terminal-session-list')
    if (Array.isArray(sessions) && sessions.length > 0) {
      try {
        await ElMessageBox.confirm(
          t('common.terminal.closeComponentConfirm'),
          t('common.terminal.closeSession'),
          { type: 'warning' },
        )
      } catch {
        return
      }
      await window.ipcRenderer.invoke('terminal-session-close-all')
    }
  }
  removeItem(item.i)
}

async function loadGnssLaunch() {
  if (props.initialApplicationId !== 'gnss' || !window.electronAPI?.takeGnssLaunch) return
  try {
    const launch = await window.electronAPI.takeGnssLaunch()
    if (!launch || currentApplicationId.value !== 'gnss') return
    // Older Dashboard archives can contain NMEA sentences in solution.pos.
    const head = await window.electronAPI.dataFormatReadHead(launch.track.path)
    const format = detectGnssTextParser(new TextDecoder().decode(head)) ?? launch.track.format
    if (currentApplicationId.value !== 'gnss') return
    const panel = layoutDraggableList.value.find((item) => item.windowId === 'gnss-deviation')
    if (panel) expandPanel(panel)
    else await addItem('gnss-deviation')
    const loaded = await device.loadGnssSolutionHandoff({ ...launch.track, format })
    if (loaded && launch.references.length && currentApplicationId.value === 'gnss') {
      pendingGnssReferences.value = launch
    }
  } catch (error) {
    ElMessage.error(t('app.handoff.failed', { message: String(error) }))
  }
}

// 生命周期
onMounted(() => {
  // 监听主进程发送的保存请求
  removeSaveListener = ipc.on('save-app-mode', () => {
    if (currentApplication.value) {
      localStorage.setItem('nav-tools:selected-application', currentApplication.value.id)
    }
  })

  void initLayout().then(loadGnssLaunch)

  emitter.on('edit', editLayout)
  emitter.on('save', saveLayout)
  emitter.on('auto', () => {
    void runAfterExitingFullScreen(autoLayout)
  })
  emitter.on('reset', () => {
    void runAfterExitingFullScreen(resetLayout)
  })
  emitter.on('export-configuration', handleExportConfiguration)
  emitter.on('open-application-selector', openApplicationSelector)

  // 添加键盘事件监听
  window.addEventListener('keydown', handleKeyDown)
  window.addEventListener('pointerup', endGridResize)
  window.addEventListener('pointercancel', endGridResize)
  window.addEventListener('blur', endGridResize)

  windowCatalog.forEach((windowDefinition) => {
    emitter.on(windowDefinition.button.msg, () => {
      void openPanelFromToolbar(windowDefinition.id)
    })
  })
  removeRestoreListener = ipc.on('restore-detached-panel', (_event, payload) => {
    if (
      payload &&
      typeof payload === 'object' &&
      typeof (payload as { windowId?: unknown }).windowId === 'string'
    ) {
      void addItem((payload as { windowId: string }).windowId)
    }
  })
})

onUnmounted(() => {
  if (panelSettingsTimer) clearTimeout(panelSettingsTimer)
  removeSaveListener?.()
  removeRestoreListener?.()
  emitter.all.clear()
  // 移除键盘事件监听
  window.removeEventListener('keydown', handleKeyDown)
  window.removeEventListener('pointerup', endGridResize)
  window.removeEventListener('pointercancel', endGridResize)
  window.removeEventListener('blur', endGridResize)
  document.documentElement.classList.remove('dashboard-resizing')
})
</script>

<style scoped>
.dashboard {
  width: 100%;
  height: 100%;
  position: relative;
  background-color: var(--app-bg);
  overflow: hidden;
}

.dashboard.dashboard-resizing,
.dashboard.dashboard-resizing * {
  cursor: se-resize !important;
  user-select: none !important;
  -webkit-user-select: none !important;
}

:global(html.dashboard-resizing),
:global(html.dashboard-resizing body),
:global(html.dashboard-resizing #app),
:global(html.dashboard-resizing .dashboard),
:global(html.dashboard-resizing .dashboard *) {
  cursor: se-resize !important;
  user-select: none !important;
  -webkit-user-select: none !important;
}

.dashboard-content {
  width: 100%;
  height: 100%;
  position: relative;
  overflow: auto;
}

.dashboard-grid {
  padding: 10px;
  min-height: 100%;
  box-sizing: border-box;
  padding-bottom: 24px;
}

.grid-layout {
  border-radius: 8px;
  min-height: 100%;
}

.layout-component {
  height: 100%;
  width: 100%;
}

/* 确保卡片内部布局正确 */
.box-card {
  height: 100%;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  border: 1px solid var(--app-border);
  box-shadow: none;
  overflow: hidden;
  transition: all 0.3s ease;
}

/* 全屏卡片样式增强 */
.full-screen-card {
  position: fixed;
  z-index: 998; /* 低于 Toolbar(1000) 与 StatusBar(999)，避免遮挡二者 */
  margin: 0;
  border: none;
  border-radius: 0;
  box-shadow: none;
  /* 综合考虑 Header/Toolbar/StatusBar 位置，由 dashboardStyle 计算的 CSS 变量驱动 */
  top: calc(var(--app-header-height, 38px) + var(--fs-top, 0px));
  left: var(--fs-left, 0px);
  right: var(--fs-right, 0px);
  bottom: var(--fs-bottom, 0px);
  width: var(--fs-width, 100vw);
  height: var(--fs-height, calc(100vh - var(--app-header-height, 38px)));
  /* 确保全屏卡片不受父元素影响 */
  opacity: 1 !important;
  visibility: visible !important;
  pointer-events: auto !important;
  background-color: var(--app-surface);
  overflow: hidden;
}

/* 确保 el-card 的内容区域正确计算高度 - 使用更精确的选择器 */
.box-card :deep(.el-card__body) {
  flex: 1;
  min-height: 0; /* 防止flex子项溢出 */
  padding: 0;
  box-sizing: border-box;
}

/* 全屏模式下的内容区域 */
.full-screen-card :deep(.el-card__body) {
  height: 100%;
  overflow: auto;
}

.full-screen-card :deep(.el-card__header) {
  display: none;
}

.pure-content-card {
  position: relative;
}

.pure-content-card :deep(.el-card__header) {
  display: none;
}

.pure-content-card :deep(.el-card__body) {
  height: 100%;
  overflow: hidden;
}

.pure-content-card::before {
  position: absolute;
  z-index: 10;
  top: 0;
  right: 0;
  left: 0;
  height: 6px;
  cursor: move;
  content: '';
}

.pure-content-actions {
  position: absolute;
  z-index: 20;
  top: 8px;
  right: 8px;
  display: flex;
  gap: var(--ui-space-sm);
  padding: 4px;
  border: 1px solid var(--app-border);
  border-radius: 7px;
  background: color-mix(in srgb, var(--app-surface) 88%, transparent);
  opacity: 0.38;
  backdrop-filter: blur(6px);
  transition: opacity 0.15s ease;
}

.pure-content-actions:hover,
.pure-content-actions:focus-within {
  opacity: 1;
}

.pure-content-fab .el-icon {
  opacity: 0;
  transition: opacity 0.15s ease;
}

.pure-content-actions:hover .pure-content-fab .el-icon,
.pure-content-actions:focus-within .pure-content-fab .el-icon {
  opacity: 1;
}

.pure-content-fab {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  color: var(--app-text-muted);
  background: transparent;
  cursor: pointer;
}

.pure-content-fab:hover,
.pure-content-fab:focus-visible {
  color: var(--el-color-primary);
  background: var(--app-hover);
  outline: none;
}

.pure-content-fab.is-close:hover,
.pure-content-fab.is-close:focus-visible {
  color: var(--el-color-danger);
}

.pure-content-card :deep(.console-header),
.pure-content-card :deep(.search-bar),
.pure-content-card :deep(.console-input-bar),
.pure-content-card :deep(.console-footer),
.pure-content-card :deep(.camera-controls) {
  display: none;
}

/* 确保其他样式保持不变 */
.card-content {
  height: 100%;
  width: 100%;
  box-sizing: border-box;
}

/* 确保 el-card 的内容区域正确计算高度 */
:deep(.el-card__body) {
  height: calc(100% - 40px); /* 减去header的40px高度 */
  padding: 0;
  box-sizing: border-box;
}

/* 提高优先级，确保覆盖 Element Plus 默认样式 */
:deep(.el-card__header) {
  padding: 0 !important; /* 移除默认内边距 */
  box-sizing: border-box;
}

.card-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  border-bottom: 1px solid var(--app-border);
  height: 40px; /* 固定高度，与设计保持一致 */
  margin: 0;
  padding: 0 20px; /* 水平内边距，垂直内边距为 0 */
  box-sizing: border-box;
  user-select: none;
  -webkit-user-select: none;
  -moz-user-select: none;
  -ms-user-select: none;
}

.title {
  display: inline-flex;
  align-items: center;
  gap: var(--ui-space-sm);
  font-family: 'Helvetica Neue', Arial, sans-serif;
  font-size: 13px;
  font-weight: 600;
  line-height: 20px;
  color: var(--app-text);
}

.panel-settings-entry {
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  cursor: pointer;
}

.panel-settings-entry:hover,
.panel-settings-entry:focus-visible {
  color: var(--el-color-primary);
}

.panel-title-icon {
  flex: none;
  color: var(--el-color-primary);
}

.panel-data-hint {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--ui-space-xs);
  margin-left: 8px;
  color: var(--el-color-warning);
  font-size: 10px;
  line-height: 1;
  white-space: nowrap;
}

.panel-data-hint .el-icon {
  font-size: 13px;
}

.card-actions {
  display: flex;
  gap: var(--ui-space-2xl);
  align-items: center;
}

.card-actions :deep(.el-button) {
  margin-left: 0;
}

.detach-btn,
.remove-btn,
.fullscreen-btn,
.shortcut-btn {
  padding: 0;
  color: var(--app-text-muted);
}

.shortcut-btn:hover {
  color: var(--el-color-primary);
}

.detach-btn:hover {
  color: var(--el-color-primary);
}

.remove-btn:hover {
  color: var(--el-color-danger);
}

.fullscreen-btn:hover {
  color: var(--el-color-success);
}

/* 调整 resizer 位置：可见线段与卡片右下角使用同一圆角，命中区仍保持矩形 */
:deep(.vgl-item__resizer) {
  --vgl-resizer-border-color: var(--app-text-muted);
  position: absolute;
  right: 0;
  bottom: 0;
  width: 15px; /* 增大锚点尺寸，便于点击 */
  height: 15px;
  border-radius: 0 0 var(--radius-card) 0;
  cursor: se-resize;
  z-index: 20; /* 确保锚点在卡片上层 */
  box-sizing: border-box;
  user-select: none;
  -webkit-user-select: none;
  touch-action: none;
}

:deep(.vgl-item__resizer::before) {
  right: 0;
  bottom: 0;
  border-bottom-right-radius: var(--radius-card);
  pointer-events: none;
}

:deep(.vgl-item__resizer::after) {
  position: absolute;
  inset: 0;
  content: '';
  pointer-events: auto;
}

/* 确保 grid-item 无内边距或边框干扰 */
:deep(.vue-grid-item) {
  padding: 0;
  margin: 0;
  border: none;
}

/* 拖拽相关样式 */
.drag-overlay {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background-color: color-mix(in srgb, var(--el-color-primary) 24%, transparent);
  border: 2px dashed var(--el-color-primary);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
  pointer-events: none;
}
</style>
