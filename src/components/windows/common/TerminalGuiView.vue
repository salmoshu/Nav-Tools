<template>
  <div class="terminal-gui-view" :class="{ 'has-rail': railEntries.length > 0 }">
    <div class="terminal-gui-view__body">
      <div ref="scrollElement" class="terminal-gui-view__blocks" @click="handleBlocksClick">
      <div v-if="blocks.length === 0" class="gui-empty" role="status">
        <span class="gui-empty__icon"><LayoutGrid /></span>
        <strong>{{ t('common.terminal.guiEmptyTitle') }}</strong>
        <small>{{ t('common.terminal.guiEmptyDescription') }}</small>
      </div>
      <article
        v-for="entry in renderedBlocks"
        :key="entry.block.id"
        class="command-block"
        :class="[blockStatus(entry.block), { 'is-nav-target': entry.block.id === navBlockId }]"
        :data-block-id="entry.block.id"
        @contextmenu="openBlockMenu($event, entry.block, entry.output)"
      >
        <header class="command-block__header" @click="toggleCollapsed(entry.block.id)">
          <span class="command-block__status" aria-hidden="true">
            <el-icon v-if="blockStatus(entry.block) === 'success'"><Select /></el-icon>
            <el-icon v-else-if="blockStatus(entry.block) === 'error'"><CloseBold /></el-icon>
            <el-icon v-else-if="blockStatus(entry.block) === 'running'" class="is-spinning"
              ><Loading
            /></el-icon>
          </span>
          <span class="command-block__command" :title="entry.block.command"
            ><template v-if="entry.block.command">
              <span
                v-for="(token, tokenIndex) in headerTokens(entry.block.command)"
                :key="tokenIndex"
                :class="`syn-${token.kind}`"
                >{{ token.text }}</span
              > </template
            ><template v-else>{{ t('common.terminal.guiUnknownCommand') }}</template></span
          >
          <span class="command-block__meta">
            <span
              v-if="entry.block.notification"
              class="command-block__notify"
              :title="entry.block.notification.title || entry.block.notification.body"
            >
              <el-icon><Bell /></el-icon>
            </span>
            <span v-if="entry.block.cwd" class="command-block__cwd" :title="entry.block.cwd">{{
              entry.block.cwd
            }}</span>
            <span
              v-if="entry.block.exitCode !== undefined && entry.block.exitCode !== 0"
              class="command-block__exit-code"
              >{{ t('common.terminal.guiExitCode', { code: entry.block.exitCode }) }}</span
            >
            <span class="command-block__time">{{ formatTime(entry.block.startedAt) }}</span>
          </span>
          <span class="command-block__actions" @click.stop>
            <el-tooltip
              v-if="entry.sniffedPayload"
              :content="
                rawView.has(entry.block.id)
                  ? t('common.terminal.guiShowRendered')
                  : t('common.terminal.guiShowRaw')
              "
              placement="bottom"
              :show-after="400"
            >
              <el-button
                text
                class="command-block__action"
                :aria-label="t('common.terminal.guiShowRaw')"
                @click="toggleRawView(entry.block.id)"
                ><el-icon><View /></el-icon
              ></el-button>
            </el-tooltip>
            <el-tooltip
              v-if="entry.block.command"
              :content="t('common.terminal.copyCommand')"
              placement="bottom"
              :show-after="400"
            >
              <el-button
                text
                class="command-block__action"
                :aria-label="t('common.terminal.copyCommand')"
                @click="$emit('copy', entry.block.command)"
                ><el-icon><DocumentCopy /></el-icon
              ></el-button>
            </el-tooltip>
            <el-tooltip
              :content="t('common.terminal.copyOutput')"
              placement="bottom"
              :show-after="400"
            >
              <el-button
                text
                class="command-block__action"
                :aria-label="t('common.terminal.copyOutput')"
                @click="$emit('copy', entry.output)"
                ><el-icon><CopyDocument /></el-icon
              ></el-button>
            </el-tooltip>
            <el-tooltip
              v-if="entry.block.command"
              :content="t('common.terminal.rerunCommand')"
              placement="bottom"
              :show-after="400"
            >
              <el-button
                text
                class="command-block__action"
                :aria-label="t('common.terminal.rerunCommand')"
                @click="$emit('rerun', entry.block.command || '')"
                ><el-icon><RefreshRight /></el-icon
              ></el-button>
            </el-tooltip>
            <el-tooltip
              :content="
                collapsed.has(entry.block.id)
                  ? t('common.terminal.expandBlock')
                  : t('common.terminal.collapseBlock')
              "
              placement="bottom"
              :show-after="400"
            >
              <el-button
                text
                class="command-block__action"
                :aria-label="t('common.terminal.collapseBlock')"
                @click="toggleCollapsed(entry.block.id)"
                ><el-icon
                  ><component
                    :is="collapsed.has(entry.block.id) ? ArrowDownBold : ArrowUpBold" /></el-icon
              ></el-button>
            </el-tooltip>
          </span>
        </header>
        <!-- OSC 9;4 进度:仅在运行中的块显示;不确定流转/错误态各有样式 -->
        <div
          v-if="blockStatus(entry.block) === 'running' && entry.block.progressState"
          class="command-block__progress"
          role="progressbar"
          :aria-valuenow="entry.block.progress"
        >
          <div
            class="command-block__progress-bar"
            :class="{
              'is-indeterminate': entry.block.progressState === 'indeterminate',
              'is-error': entry.block.progressState === 'error',
            }"
            :style="
              entry.block.progress !== undefined
                ? { width: `${entry.block.progress}%` }
                : undefined
            "
          ></div>
          <span
            v-if="entry.block.progress !== undefined"
            class="command-block__progress-text"
            >{{ entry.block.progress }}%</span
          >
        </div>
        <template v-if="!collapsed.has(entry.block.id)">
          <TerminalRichContent
            v-for="(payload, index) in entry.block.rich ?? []"
            :key="`${entry.block.id}-${index}`"
            :payload="payload"
          />
          <!-- 嗅探命中且未被用户切回原始:富化渲染;否则按可点击路径的普通文本 -->
          <TerminalRichContent
            v-if="entry.sniffedPayload && !rawView.has(entry.block.id)"
            :payload="entry.sniffedPayload"
          />
          <div v-else-if="entry.output" class="command-block__output">
            <template v-for="(segment, index) in entry.segments" :key="index">
              <a
                v-if="segment.url"
                class="command-block__url"
                :title="t('common.terminal.guiUrlClickHint')"
                href="#"
                @click.prevent="openExternalLink(segment.url.url)"
                ><template v-if="segment.parts.length">
                  <span
                    v-for="(part, partIndex) in segment.parts"
                    :key="partIndex"
                    class="search-hit"
                    :class="{ 'is-hit': part.hit, 'is-current': part.current }"
                    >{{ part.text }}</span
                  >
                </template>
                <template v-else>{{ segment.text }}</template></a
              >
              <a
                v-else-if="segment.path && isExistingPath(segment.path.path)"
                class="command-block__path"
                :title="t('common.terminal.guiPathClickHint')"
                href="#"
                @click.prevent="togglePreview(entry.block, segment.path)"
                ><template v-if="segment.parts.length">
                  <span
                    v-for="(part, partIndex) in segment.parts"
                    :key="partIndex"
                    class="search-hit"
                    :class="{ 'is-hit': part.hit, 'is-current': part.current }"
                    >{{ part.text }}</span
                  >
                </template>
                <template v-else>{{ segment.text }}</template></a
              >
              <span
                v-else-if="segment.path"
                class="command-block__path-candidate"
                @mouseenter="probePath(segment.path)"
                ><template v-if="segment.parts.length">
                  <span
                    v-for="(part, partIndex) in segment.parts"
                    :key="partIndex"
                    class="search-hit"
                    :class="{ 'is-hit': part.hit, 'is-current': part.current }"
                    >{{ part.text }}</span
                  >
                </template>
                <template v-else>{{ segment.text }}</template></span
              >
              <span v-else-if="segment.parts.length"
                ><span
                  v-for="(part, partIndex) in segment.parts"
                  :key="partIndex"
                  class="search-hit"
                  :class="{ 'is-hit': part.hit, 'is-current': part.current }"
                  >{{ part.text }}</span
                ></span
              >
              <span v-else>{{ segment.text }}</span>
            </template>
            <span v-if="entry.block.truncated" class="command-block__truncated">{{
              t('common.terminal.guiOutputTruncated')
            }}</span>
          </div>
          <div v-if="previews.get(entry.block.id)" class="command-block__preview">
            <div class="command-block__preview-header">
              <span class="command-block__preview-path">{{
                previews.get(entry.block.id)!.path
              }}</span>
              <el-button
                text
                class="command-block__action"
                :aria-label="t('common.terminal.guiPreviewClose')"
                @click="closePreview(entry.block.id)"
                ><el-icon><CloseBold /></el-icon
              ></el-button>
            </div>
            <div
              v-if="previews.get(entry.block.id)!.status === 'loading'"
              class="command-block__preview-note"
            >
              {{ t('common.terminal.guiPreviewLoading') }}
            </div>
            <div
              v-else-if="previews.get(entry.block.id)!.status === 'unavailable'"
              class="command-block__preview-note"
            >
              {{ t('common.terminal.guiPreviewUnavailable') }}
            </div>
            <TerminalFileTree
              v-else-if="previews.get(entry.block.id)!.kind === 'directory'"
              class="command-block__preview-tree"
              :session-id="sessionId!"
              :root-path="previews.get(entry.block.id)!.path"
              @load-error="(path, root) => handleInlineTreeLoadError(entry.block.id, path, root)"
            />
            <template v-else>
              <TerminalRichContent :payload="previews.get(entry.block.id)!.payload!" />
              <span
                v-if="previews.get(entry.block.id)!.truncated"
                class="command-block__preview-note"
                >{{ t('common.terminal.guiPreviewTruncated') }}</span
              >
            </template>
          </div>
        </template>
      </article>
      </div>
      <!-- 命令块预览导航条：快速查看/跳转到任意块，条目多时自身可滚动 -->
      <TerminalBlockRail
        v-if="railEntries.length > 0"
        :entries="railEntries"
        :active-id="activeRailBlockId"
        :nav-id="navBlockId"
        :follow-tail="!showScrollToBottom"
        :unknown-label="t('common.terminal.guiUnknownCommand')"
        @select="scrollBlockIntoView"
      />
    </div>
    <!-- 回底按钮:向上翻阅历史块后出现,一键回最新输出并恢复吸底 -->
    <button
      v-if="showScrollToBottom"
      type="button"
      class="scroll-to-bottom"
      :aria-label="t('common.terminal.guiScrollToBottom')"
      :title="t('common.terminal.guiScrollToBottom')"
      @click="scrollToLatest"
    >
      <el-icon><ArrowDownBold /></el-icon>
    </button>
    <!-- 块右键菜单(Warp 交互):复制所选/命令/输出、重跑、折叠,菜单项按块能力裁剪 -->
    <div
      v-if="blockMenu.visible"
      class="block-menu"
      :style="{ left: `${blockMenu.x}px`, top: `${blockMenu.y}px` }"
      role="menu"
      @contextmenu.prevent
      @mousedown.stop
    >
      <button v-if="blockMenu.selectionText" class="block-menu__item" type="button" role="menuitem" @click="copyBlockSelection">
        {{ t('common.terminal.guiCopySelection') }}
      </button>
      <button
        v-if="blockMenu.hasCommand"
        class="block-menu__item"
        type="button"
        role="menuitem"
        @click="copyBlockCommand"
      >
        {{ t('common.terminal.copyCommand') }}
      </button>
      <button
        v-if="blockMenu.hasOutput"
        class="block-menu__item"
        type="button"
        role="menuitem"
        @click="copyBlockOutput"
      >
        {{ t('common.terminal.copyOutput') }}
      </button>
      <button
        v-if="blockMenu.hasCommand"
        class="block-menu__item"
        type="button"
        role="menuitem"
        @click="rerunBlockCommand"
      >
        {{ t('common.terminal.rerunCommand') }}
      </button>
      <button class="block-menu__item" type="button" role="menuitem" @click="toggleBlockCollapsed">
        {{
          blockMenu.collapsed
            ? t('common.terminal.expandBlock')
            : t('common.terminal.collapseBlock')
        }}
      </button>
    </div>
    <div class="gui-input-row">
      <!-- Ctrl+R 历史模糊搜索:输入行即查询框,回车选中回填,Esc 关闭 -->
      <div v-if="historySearchOpen" class="history-search" role="listbox">
        <div v-if="historyMatches.length === 0" class="history-search__empty">
          {{ t('common.terminal.guiHistorySearchEmpty') }}
        </div>
        <button
          v-for="(match, index) in historyMatches"
          :key="match.text + index"
          class="history-search__item"
          :class="{ 'is-active': index === historySearchIndex }"
          type="button"
          role="option"
          :aria-selected="index === historySearchIndex"
          @click="pickHistory(match.text)"
          @mousemove="historySearchIndex = index"
        >
          <span
            v-for="(char, charIndex) in match.text"
            :key="charIndex"
            class="history-search__char"
            :class="{ 'is-hit': match.positions.includes(charIndex) }"
            >{{ char }}</span
          >
        </button>
      </div>
      <!-- 命令补全:输入时自动弹出,Ctrl+Space/Tab 显式唤起;候选带图标与说明,右侧详情面板(Warp 形态) -->
      <div v-if="completionOpen" class="completion" role="listbox">
        <div class="completion__list">
          <div v-if="completionCandidates.length === 0" class="completion__empty">
            {{ t('common.terminal.guiCompletionEmpty') }}
          </div>
          <button
            v-for="(candidate, index) in completionCandidates"
            :key="`${candidate.kind}-${candidate.text}`"
            class="completion__item"
            :class="{ 'is-active': index === completionIndex }"
            type="button"
            role="option"
            :aria-selected="index === completionIndex"
            @click="applyCompletion(candidate)"
            @mousemove="completionIndex = index"
          >
            <el-icon class="completion__icon"><component :is="completionIcon(candidate.kind)" /></el-icon>
            <span class="completion__text">{{ candidate.text }}</span>
            <span class="completion__kind">{{ completionKindLabel(candidate.kind) }}</span>
          </button>
        </div>
        <div v-if="activeCompletion" class="completion__detail">
          <strong class="completion__detail-title">{{ activeCompletion.text }}</strong>
          <small class="completion__detail-body">{{ completionDetailText(activeCompletion) }}</small>
          <small class="completion__detail-kind">{{ completionKindLabel(activeCompletion.kind) }}</small>
        </div>
        <div class="completion__hint">{{ t('common.terminal.guiCompletionHint') }}</div>
      </div>
      <el-icon class="gui-input-row__prompt"><ChevronRight /></el-icon>
      <span v-if="cwd" class="gui-input-row__cwd" :title="cwd">{{ cwdDisplay }}</span>
      <div class="gui-input-editor">
        <!-- 语法着色层:与 textarea 同网格叠放,逐字符对齐;文字本体在 textarea 里透明 -->
        <pre class="gui-input-highlight" aria-hidden="true"><span
          v-for="(token, index) in inputTokens"
          :key="index"
          :class="`syn-${token.kind}`"
          >{{ token.text }}</span
        ><span v-if="suggestionRemainder" class="syn-suggestion">{{ suggestionRemainder }}</span></pre>
        <textarea
          ref="inputElement"
          v-model="draft"
          class="gui-input"
          rows="1"
          spellcheck="false"
          autocomplete="off"
          :placeholder="t('common.terminal.guiInputPlaceholder')"
          :aria-label="t('common.terminal.guiInputPlaceholder')"
          @input="handleInput"
          @click="syncCaret"
          @keyup="syncCaret"
          @select="syncCaret"
          @keydown="handleInputKeydown"
        ></textarea>
      </div>
      <!-- 块间导航:快捷键之外也给个可点的入口,否则这功能等于藏起来了 -->
      <span v-if="blocks.length > 0" class="gui-input-row__nav">
        <el-tooltip :content="t('common.terminal.navPrevBlock')" placement="top" :show-after="400">
          <el-button
            text
            class="gui-input-row__nav-action"
            :aria-label="t('common.terminal.navPrevBlock')"
            @click="stepBlock(-1)"
            ><el-icon><ArrowUpBold /></el-icon
          ></el-button>
        </el-tooltip>
        <el-tooltip :content="t('common.terminal.navNextBlock')" placement="top" :show-after="400">
          <el-button
            text
            class="gui-input-row__nav-action"
            :aria-label="t('common.terminal.navNextBlock')"
            @click="stepBlock(1)"
            ><el-icon><ArrowDownBold /></el-icon
          ></el-button>
        </el-tooltip>
        <el-tooltip :content="t('common.terminal.navErrorBlock')" placement="top" :show-after="400">
          <el-button
            text
            class="gui-input-row__nav-action"
            :aria-label="t('common.terminal.navErrorBlock')"
            @click="jumpToErrorBlock"
            ><el-icon><WarningFilled /></el-icon
          ></el-button>
        </el-tooltip>
      </span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { ElMessage } from '@/components/appMessage'
import {
  ArrowDownBold,
  ArrowUpBold,
  Bell,
  Clock,
  CloseBold,
  CopyDocument,
  Document,
  DocumentCopy,
  Folder,
  Loading,
  Operation,
  RefreshRight,
  Select,
  Star,
  View,
  WarningFilled,
} from '@element-plus/icons-vue'
import { ChevronRight, LayoutGrid } from '@lucide/vue'
import {
  normalizeTerminalLayout,
  encodeTextBase64,
  type TerminalCommandBlock,
} from '@/core/terminal/CommandBlocks'
import { tokenizeShellLine, type ShellSyntaxToken } from '@/core/terminal/ShellSyntax'
import {
  isListingCommand,
  splitOutputByPaths,
  type DetectedPath,
} from '@/core/terminal/PathDetection'
import { sniffContent, type SniffedContent } from '@/core/terminal/ContentSniff'
import { fuzzySearch } from '@/core/terminal/FuzzyMatch'
import {
  BUILTIN_SPECS,
  completeCommandLine,
  completionPathContext,
  completionToken,
  suggestCommandLine,
  type CompletionCandidate,
  type CompletionKind,
  type CompletionPathEntry,
} from '@/core/terminal/CommandCompletion'
import { useTerminalTranslate } from '@/core/terminal/TerminalI18n'
import type { TerminalRichPayload } from '@/core/terminal/CommandBlocks'
import {
  createTerminalHistoryStore,
  TERMINAL_HISTORY_MAX_ENTRIES,
} from '@/core/terminal/TerminalHistoryStorage'
import type { TerminalPathStat, TerminalSessionDir } from '@/core/terminal/TerminalTypes'
import TerminalFileTree from './TerminalFileTree.vue'
import TerminalRichContent from './TerminalRichContent.vue'
import TerminalBlockRail from './TerminalBlockRail.vue'
import { railAnchorIndex } from '@/core/terminal/BlockRail'

const t = useTerminalTranslate()

/** 输入行只展示路径:OSC 7 的 host:path 剥离多字符 host 前缀(WSL 会上报
 *  Windows 主机名),Windows 盘符路径(C:\、C:/)与 ~ 开头之外的不动 */
const cwdDisplay = computed(() => {
  const value = props.cwd ?? ''
  const match = /^([^:/\\]{2,}):([~/].*)$/.exec(value)
  return match ? match[2] : value
})

const props = defineProps<{
  blocks: TerminalCommandBlock[]
  /** 当前会话最近上报的工作目录(OSC 7 为 host:path),显示在输入行,告诉用户下一条命令在哪个目录执行 */
  cwd?: string
  /** xterm 当前列宽,用于折行续写判定;未知时按 80 列处理 */
  cols?: number
  /** 会话标识,用于把输出里的路径候选解析到正确的文件系统(本机 / WSL / SSH) */
  sessionId?: string
  /** 父级搜索条的查询词;空串表示搜索未激活 */
  searchQuery?: string
  /** 「下一条」触发计数,父级每点击/回车一次自增 */
  searchNextTick?: number
  /** 「上一条」触发计数 */
  searchPrevTick?: number
  /** 「上一块」触发计数,父级每按一次快捷键自增 */
  navPrevTick?: number
  /** 「下一块」触发计数 */
  navNextTick?: number
  /** 「跳到出错块」触发计数 */
  navErrorTick?: number
  /**
   * 历史持久化作用域(`local:bash` / `wsl:Ubuntu` / `ssh:user@host:22`):
   * 同类会话共享历史并在重启后保留;缺省时历史仅存内存。
   */
  historyScope?: string
  /** 目标 shell 家族,驱动输入行/块头的语法着色;缺省按 posix */
  shellFamily?: 'posix' | 'powershell' | 'cmd'
}>()
const emit = defineEmits<{
  rerun: [command: string]
  copy: [text: string]
  submit: [text: string]
  /** 搜索状态回报:命中总数与当前序号(1 起);总数为 0 表示无命中 */
  'search-status': [total: number, current: number]
}>()

/** 路径预览最大读取字节数:预览不需要整个文件,超限时交给 truncated 提示 */
const PREVIEW_MAX_BYTES = 512 * 1024

interface PreviewState {
  path: string
  kind: 'file' | 'directory'
  status: 'loading' | 'ready' | 'unavailable'
  payload?: TerminalRichPayload
  size?: number
  truncated?: boolean
}

const scrollElement = ref<HTMLDivElement | null>(null)
const inputElement = ref<HTMLTextAreaElement | null>(null)
const collapsed = ref<Set<number>>(new Set())
/** 用户回滚查看历史时不再强制吸底 */
let stickToBottom = true

const draft = ref('')
/** 会话内输入历史,↑/↓ 翻阅;按 historyScope 持久化,同类会话重启后仍在 */
const history = reactive<string[]>([])
let historyIndex = -1
/** 翻历史前的草稿:回到最新一条时还原,未发完的输入不丢(Warp 行为) */
let historyDraft: string | null = null

const historyStore = createTerminalHistoryStore(localStorage)

function rememberCommand(command: string): void {
  const previous = history.indexOf(command)
  if (previous >= 0) history.splice(previous, 1)
  history.push(command)
  if (history.length > TERMINAL_HISTORY_MAX_ENTRIES) history.shift()
  persistHistory()
}

/** 历史写入合并去抖:块回放一次灌入上百条,逐条同步写 localStorage 得不偿失 */
let historySaveTimer: ReturnType<typeof setTimeout> | undefined
function persistHistory(): void {
  const scope = props.historyScope
  if (!scope) return
  if (historySaveTimer) clearTimeout(historySaveTimer)
  historySaveTimer = setTimeout(() => {
    historySaveTimer = undefined
    historyStore.save(scope, history)
  }, 300)
}

/** 把同一会话已经捕获的命令也纳入提示，不局限于 GUI 输入行提交的命令。 */
const rememberedBlockIds = new Set<number>()
let rememberedSessionId = props.sessionId
let rememberedScope = props.historyScope
watch(
  [() => props.sessionId, () => props.historyScope, () => props.blocks],
  ([sessionId, scope, blocks]) => {
    if (sessionId !== rememberedSessionId || scope !== rememberedScope) {
      rememberedSessionId = sessionId
      rememberedScope = scope
      rememberedBlockIds.clear()
      history.splice(0)
      historyIndex = -1
      historyDraft = null
      // 持久化历史先入列(较旧),块回放的命令经 rememberCommand 浮到队尾(较新)
      if (scope) {
        for (const command of historyStore.load(scope)) {
          if (!history.includes(command)) history.push(command)
        }
      }
    }
    for (const block of blocks) {
      if (!block.command || rememberedBlockIds.has(block.id)) continue
      rememberedBlockIds.add(block.id)
      rememberCommand(block.command)
    }
  },
  { immediate: true },
)

/** Ctrl+R 历史模糊搜索的开关与选中项 */
const historySearchOpen = ref(false)
const historySearchIndex = ref(0)
const historyMatches = computed(() =>
  historySearchOpen.value ? fuzzySearch(draft.value.trim(), history, 10) : [],
)

function closeHistorySearch(): void {
  historySearchOpen.value = false
  historySearchIndex.value = 0
}

/** 查询词变化后选中项可能越界,回到第一条 */
watch(draft, () => {
  if (historySearchOpen.value) historySearchIndex.value = 0
  if (completionOpen.value) completionIndex.value = -1
  void nextTick(syncCaret)
})

/** 命令补全:候选计算交给 CommandCompletion 纯函数,这里只管开关与选中项 */
const completionOpen = ref(false)
const completionIndex = ref(-1)
const caret = ref(0)
const completionPaths = ref<CompletionPathEntry[]>([])
const loadedPathKey = ref('')
let pendingPathKey = ''
let pathRequest = 0

/** 光标位置;补全按光标所在 token 计算,而不是整行 */
function caretPosition(): number {
  return inputElement.value?.selectionStart ?? draft.value.length
}

function syncCaret(): void {
  caret.value = caretPosition()
}

/** 用户手动输入:脱离历史翻阅态(草稿归属用户),灰字与补全跟随光标,输入框自动增高 */
function handleInput(): void {
  if (historyIndex !== -1) {
    historyIndex = -1
    historyDraft = null
  }
  caret.value = caretPosition()
  autoGrow()
  autoOpenCompletion()
}

const INPUT_LINE_HEIGHT_PX = 20
const INPUT_MAX_LINES = 8

/** 自动增高:随内容长高到最多 8 行,再多的部分内部滚动 */
function autoGrow(): void {
  const element = inputElement.value
  if (!element) return
  element.style.height = 'auto'
  const maxHeight = INPUT_LINE_HEIGHT_PX * INPUT_MAX_LINES
  const height = Math.min(element.scrollHeight, maxHeight)
  element.style.height = `${height}px`
  element.style.overflowY = element.scrollHeight > maxHeight ? 'auto' : 'hidden'
}

/** 光标是否在草稿的第一行/最后一行:决定裸 ↑/↓ 先移光标还是翻历史 */
function caretLinePosition(): { first: boolean; last: boolean } {
  const position = inputElement.value?.selectionStart ?? draft.value.length
  return {
    first: !draft.value.slice(0, position).includes('\n'),
    last: !draft.value.slice(position).includes('\n'),
  }
}

function moveCaretToEnd(): void {
  const element = inputElement.value
  const end = draft.value.length
  element?.setSelectionRange(end, end)
  caret.value = end
}

/** Alt/Shift+Enter 插入换行,支持 Warp 式多行命令编辑 */
function insertNewline(): void {
  const element = inputElement.value
  const start = element?.selectionStart ?? draft.value.length
  const end = element?.selectionEnd ?? start
  draft.value = draft.value.slice(0, start) + '\n' + draft.value.slice(end)
  const cursor = start + 1
  void nextTick(() => {
    element?.setSelectionRange(cursor, cursor)
    caret.value = cursor
    autoGrow()
  })
}

/** 翻阅历史;进入翻阅时记下草稿,翻回最新一条时还原 */
function recallHistory(delta: 1 | -1): void {
  if (delta === -1) {
    if (historyIndex === -1) {
      historyDraft = draft.value
      historyIndex = history.length - 1
    } else {
      historyIndex = Math.max(0, historyIndex - 1)
    }
  } else {
    historyIndex += 1
    if (historyIndex >= history.length) {
      historyIndex = -1
      draft.value = historyDraft ?? ''
      historyDraft = null
      void nextTick(() => {
        moveCaretToEnd()
        autoGrow()
      })
      return
    }
  }
  draft.value = history[historyIndex] ?? ''
  void nextTick(() => {
    moveCaretToEnd()
    autoGrow()
  })
}

const availableCompletionPaths = computed(() => {
  const context = completionPathContext(draft.value, caret.value)
  const key =
    context && props.sessionId
      ? `${props.sessionId}\0${props.cwd ?? ''}\0${context.directory}`
      : ''
  return key === loadedPathKey.value ? completionPaths.value : []
})

async function loadCompletionPaths(): Promise<void> {
  const context = completionPathContext(draft.value, caret.value)
  const sessionId = props.sessionId
  if (!context || !sessionId) {
    pathRequest += 1
    pendingPathKey = ''
    loadedPathKey.value = ''
    completionPaths.value = []
    return
  }
  const key = `${sessionId}\0${props.cwd ?? ''}\0${context.directory}`
  if (key === loadedPathKey.value || key === pendingPathKey) return
  const request = ++pathRequest
  pendingPathKey = key
  try {
    const result = (await window.ipcRenderer.invoke('terminal-session-list-dir', {
      sessionId,
      path: context.directory,
    })) as TerminalSessionDir | null
    if (request !== pathRequest) return
    loadedPathKey.value = key
    completionPaths.value = result?.entries ?? []
  } catch {
    if (request !== pathRequest) return
    loadedPathKey.value = key
    completionPaths.value = []
  } finally {
    if (request === pathRequest) pendingPathKey = ''
  }
}

watch([draft, caret, () => props.sessionId, () => props.cwd], () => void loadCompletionPaths(), {
  immediate: true,
  flush: 'post',
})

const completionCandidates = computed<CompletionCandidate[]>(() =>
  completionOpen.value
    ? completeCommandLine(
        draft.value,
        caret.value,
        history,
        BUILTIN_SPECS,
        20,
        availableCompletionPaths.value,
      )
    : [],
)

// 命令位也参与路径补全后,输入未知命令会先以空候选开层等待目录列表;
// 列表载入(或当前键无匹配)后仍无候选时自动收起,不留空弹层
watch(
  [() => completionCandidates.value.length, loadedPathKey],
  () => {
    if (completionOpen.value && autoCompletionOpen && completionCandidates.value.length === 0) {
      closeCompletion()
    }
  },
)

const suggestedLine = computed(() => {
  // 多行草稿不给灰字建议:着色层的建议段无法对齐换行后的文本
  if (
    historySearchOpen.value ||
    caret.value !== draft.value.length ||
    draft.value.includes('\n')
  ) {
    return undefined
  }
  return suggestCommandLine(draft.value, history, BUILTIN_SPECS, availableCompletionPaths.value)
})

/** 灰字建议的剩余部分(建议行去掉已输入前缀),直接渲染在着色层尾部,与正文逐字对齐 */
const suggestionRemainder = computed(() => {
  const suggestion = suggestedLine.value
  if (!suggestion || !suggestion.startsWith(draft.value)) return ''
  return suggestion.slice(draft.value.length)
})

/** 输入行着色 token:与 textarea 内容逐字符对齐,拼接恒等于草稿原文 */
const inputTokens = computed<ShellSyntaxToken[]>(() =>
  tokenizeShellLine(draft.value, props.shellFamily ?? 'posix'),
)

/** 块头命令的着色 token;无命令时由模板走占位文案 */
function headerTokens(command: string | undefined): ShellSyntaxToken[] {
  if (!command) return []
  return tokenizeShellLine(command, props.shellFamily ?? 'posix')
}

/** 自动补全开关(Warp 行为):敲下任意非空 token 自动开弹层;Esc 关闭后
 * 同一个 token 内不再打扰,换词后恢复。显式 Ctrl+Space/Tab 不受此限。 */
let autoCompletionOpen = false
let dismissedToken = ''

/** 有候选才开弹层;返回是否打开,供 Tab 决定要不要拦住焦点移动 */
function openCompletion(): boolean {
  const candidates = completeCommandLine(
    draft.value,
    caret.value,
    history,
    BUILTIN_SPECS,
    20,
    availableCompletionPaths.value,
  )
  const canLoadPaths = Boolean(props.sessionId && completionPathContext(draft.value, caret.value))
  if (candidates.length === 0 && !canLoadPaths) return false
  closeHistorySearch()
  completionOpen.value = true
  completionIndex.value = -1
  void loadCompletionPaths()
  return true
}

function closeCompletion(): void {
  completionOpen.value = false
  completionIndex.value = -1
  autoCompletionOpen = false
}

function autoOpenCompletion(): void {
  const token = completionToken(draft.value, caret.value)
  if (token.text.length === 0) {
    if (autoCompletionOpen) closeCompletion()
    return
  }
  if (token.text === dismissedToken) return
  if (openCompletion()) autoCompletionOpen = true
}

/**
 * 把候选写回输入行,替换光标所在的那个 token。
 * 补到行尾时多补一个空格,这样 `gi`→`git `→`st`→`status` 的连续补全走得通。
 */
function applyCompletion(candidate: CompletionCandidate): void {
  const position = caretPosition()
  const { start } = completionToken(draft.value, position)
  const addSpace =
    position >= draft.value.length && !(candidate.kind === 'path' && candidate.text.endsWith('/'))
  const inserted = addSpace ? `${candidate.text} ` : candidate.text
  draft.value = draft.value.slice(0, start) + inserted + draft.value.slice(position)
  const cursor = start + inserted.length
  closeCompletion()
  dismissedToken = ''
  void nextTick(() => {
    inputElement.value?.setSelectionRange(cursor, cursor)
    caret.value = cursor
  })
}

function completionKindLabel(kind: CompletionKind): string {
  if (kind === 'command') return t('common.terminal.completionCommand')
  if (kind === 'subcommand') return t('common.terminal.completionSubcommand')
  if (kind === 'option') return t('common.terminal.completionOption')
  if (kind === 'path') return t('common.terminal.completionPath')
  return t('common.terminal.completionHistory')
}

/** 详情面板跟随的候选:已选中的那条,未选时取第一条(与 Enter 行为一致) */
const activeCompletion = computed<CompletionCandidate | undefined>(() => {
  const candidates = completionCandidates.value
  if (candidates.length === 0) return undefined
  return candidates[completionIndex.value >= 0 ? completionIndex.value : 0]
})

function completionIcon(kind: CompletionKind) {
  if (kind === 'command') return Star
  if (kind === 'subcommand') return Folder
  if (kind === 'option') return Operation
  if (kind === 'path') return Document
  return Clock
}

function completionDetailText(candidate: CompletionCandidate): string {
  if (candidate.description) return candidate.description
  if (candidate.kind === 'history') return t('common.terminal.guiCompletionFromHistory')
  if (candidate.kind === 'path') return t('common.terminal.guiCompletionFromDirectory')
  return t('common.terminal.completionKindLabel', {
    kind: completionKindLabel(candidate.kind),
  })
}

/**
 * 完成注意力(Warp 行为):命令结束(或命令内主动上报通知)时,若用户焦点不在
 * 输入行,弹 toast 把结果带回来;正在终端里敲命令时保持安静。
 * 只跟踪「未完成→已完成」的实时迁移:切 tab 重挂载会用 scrollback 重建整段
 * 历史命令块,首次见到的已完成块不补发 toast,否则每次切回都重复弹历史失败。
 */
const blockFinishedSeen = new Map<number, boolean>()
watch(
  () => props.blocks,
  blocks => {
    if (blocks.length === 0) blockFinishedSeen.clear()
    const focused = document.activeElement === inputElement.value
    for (const block of blocks) {
      const finished = block.finishedAt !== undefined
      const wasFinished = blockFinishedSeen.get(block.id)
      blockFinishedSeen.set(block.id, finished)
      // 首次见到(挂载/恢复历史)或早已完成:块列表本身可见,无需 toast
      if (wasFinished === undefined || wasFinished) continue
      if (!block.notification && !finished) continue
      if (focused) continue
      if (block.notification) {
        const title = block.notification.title || block.command || t('common.terminal.guiNotificationTitle')
        ElMessage({
          message: `${title}: ${block.notification.body}`,
          type: 'info',
          duration: 4000,
          showClose: true,
        })
        continue
      }
      if (block.exitCode !== undefined && block.exitCode !== 0) {
        ElMessage.error(
          t('common.terminal.guiCommandFailedToast', {
            command: block.command || t('common.terminal.guiUnknownCommand'),
            code: block.exitCode,
          }),
        )
      }
    }
  },
  { flush: 'post' },
)

/** 选中一条历史:回填输入行但不直接执行,让用户确认后再回车 */
function pickHistory(command: string): void {
  draft.value = command
  historyIndex = -1
  historyDraft = null
  closeHistorySearch()
  void nextTick(() => {
    moveCaretToEnd()
    autoGrow()
  })
}

/** 点击块区空白处把焦点交回输入行(Warp 行为);拖选文本或点到按钮时不打扰 */
function handleBlocksClick(event: MouseEvent): void {
  const target = event.target
  if (!(target instanceof HTMLElement)) return
  if (target.closest('button, a, input, textarea, .el-button, .command-block__preview')) return
  if (window.getSelection()?.isCollapsed === false) return
  inputElement.value?.focus()
}

function handleInputKeydown(event: KeyboardEvent): void {
  // 输入法组词期间的回车是选词,不应提交
  if (event.isComposing) return

  // Ctrl+R:开/续历史模糊搜索;搜索已开时按键移到下一条
  if (event.ctrlKey && (event.key === 'r' || event.key === 'R')) {
    if (history.length === 0) return
    event.preventDefault()
    closeCompletion()
    if (!historySearchOpen.value) {
      historySearchOpen.value = true
      historySearchIndex.value = 0
    } else if (historyMatches.value.length > 0) {
      historySearchIndex.value = (historySearchIndex.value + 1) % historyMatches.value.length
    }
    return
  }

  // Ctrl+Space 显式唤起/收起补全
  if (event.ctrlKey && event.code === 'Space') {
    event.preventDefault()
    if (completionOpen.value) closeCompletion()
    else openCompletion()
    return
  }

  // → 优先接受补全弹层的选中候选(未选时取第一条),其次接受灰字建议(Warp 行为)
  if (
    event.key === 'ArrowRight' &&
    !event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    caretPosition() === draft.value.length
  ) {
    if (completionOpen.value && completionCandidates.value.length > 0) {
      event.preventDefault()
      applyCompletion(
        completionCandidates.value[completionIndex.value >= 0 ? completionIndex.value : 0],
      )
      return
    }
    if (suggestedLine.value) {
      event.preventDefault()
      draft.value = suggestedLine.value
      const cursor = draft.value.length
      void nextTick(() => {
        inputElement.value?.setSelectionRange(cursor, cursor)
        caret.value = cursor
      })
      return
    }
  }

  // 初始不预选候选，避免 Enter 误补全；方向键或再次 Tab 才选择。
  if (completionOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      // Esc 关掉自动弹层后,当前 token 内不再自动重开(换词恢复)
      dismissedToken = completionToken(draft.value, caretPosition()).text
      closeCompletion()
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (completionCandidates.value.length === 0) return
      event.preventDefault()
      const delta = event.key === 'ArrowUp' ? -1 : 1
      const count = completionCandidates.value.length
      completionIndex.value =
        completionIndex.value < 0
          ? event.key === 'ArrowUp'
            ? count - 1
            : 0
          : (completionIndex.value + delta + count) % count
      return
    }
    if (event.key === 'Tab' || event.key === 'Enter') {
      const candidate = completionCandidates.value[completionIndex.value]
      if (candidate) {
        event.preventDefault()
        applyCompletion(candidate)
        return
      }
      if (event.key === 'Tab') {
        event.preventDefault()
        if (completionCandidates.value.length > 0) completionIndex.value = 0
        return
      }
      // 候选被输入过滤空了：收起弹层，让 Enter 按原义提交。
      closeCompletion()
    }
  }

  // Tab 未开弹层时:有候选就开并拦下焦点移动;没候选就放行,不破坏键盘可达性。
  // 空 token 上一律放行——否则光标停在空输入行时 Tab 会被永久吞掉,焦点出不去
  if (event.key === 'Tab' && !completionOpen.value) {
    const position = caretPosition()
    const hasCompletableToken =
      completionToken(draft.value, position).text.length > 0 ||
      Boolean(completionPathContext(draft.value, position))
    if (hasCompletableToken && openCompletion()) {
      event.preventDefault()
    }
    return
  }

  if (historySearchOpen.value) {
    if (event.key === 'Escape') {
      event.preventDefault()
      closeHistorySearch()
      return
    }
    if (event.key === 'Enter') {
      // 搜索态回车 = 选中回填;再按一次回车才执行
      const match = historyMatches.value[historySearchIndex.value]
      if (match) {
        event.preventDefault()
        pickHistory(match.text)
      }
      return
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      if (historyMatches.value.length === 0) return
      event.preventDefault()
      const delta = event.key === 'ArrowUp' ? -1 : 1
      const count = historyMatches.value.length
      historySearchIndex.value = (historySearchIndex.value + delta + count) % count
      return
    }
  }

  if (event.key === 'Enter') {
    // textarea 的回车默认行为是插换行,必须拦下:Alt/Shift+Enter 手动插,裸回车提交
    event.preventDefault()
    if (event.altKey || event.shiftKey) {
      insertNewline()
      return
    }
    const command = draft.value.trim()
    if (!command) return
    rememberCommand(command)
    historyIndex = -1
    historyDraft = null
    draft.value = ''
    autoGrow()
    closeHistorySearch()
    emit('submit', command)
    return
  }
  // Ctrl+↑/↓ 在块间跳转,与 Alt+↑/↓ 等效(Warp 的提示间跳转)
  if (
    event.ctrlKey &&
    !event.altKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.key === 'ArrowUp' || event.key === 'ArrowDown')
  ) {
    event.preventDefault()
    stepBlock(event.key === 'ArrowUp' ? -1 : 1)
    return
  }
  if (event.key === 'ArrowUp') {
    // 多行草稿里光标先在行间移动,到第一行才开始翻历史
    if (history.length === 0 || !caretLinePosition().first) return
    event.preventDefault()
    recallHistory(-1)
    return
  }
  if (event.key === 'ArrowDown') {
    if (historyIndex === -1 || !caretLinePosition().last) return
    event.preventDefault()
    recallHistory(1)
  }
}

function displayOutput(block: TerminalCommandBlock): string {
  return normalizeTerminalLayout(block.output, props.cols ?? 80).trim()
}

/** 每块归一化输出:搜索与切片共用,避免同一周期重复做布局归一化 */
const blockOutputs = computed(() => props.blocks.map((block) => displayOutput(block)))

/** 文本搜索的命中:块下标 + 在该块归一化输出里的绝对区间(供高亮与导航) */
interface SearchMatch {
  blockIndex: number
  start: number
  end: number
}

const searchMatches = computed<SearchMatch[]>(() => {
  const query = props.searchQuery?.trim() ?? ''
  if (!query) return []
  const needle = query.toLowerCase()
  const matches: SearchMatch[] = []
  blockOutputs.value.forEach((output, blockIndex) => {
    const haystack = output.toLowerCase()
    let cursor = 0
    for (;;) {
      const found = haystack.indexOf(needle, cursor)
      if (found === -1) break
      matches.push({ blockIndex, start: found, end: found + needle.length })
      cursor = found + Math.max(1, needle.length)
    }
  })
  return matches
})

const activeMatchIndex = ref(0)

function emitSearchStatus(): void {
  const total = searchMatches.value.length
  emit('search-status', total, total > 0 ? activeMatchIndex.value + 1 : 0)
}

/** 把当前命中滚动进可视区;用户在导航历史,吸底逻辑应让位 */
function scrollActiveMatchIntoView(): void {
  const match = searchMatches.value[activeMatchIndex.value]
  if (!match) return
  const block = props.blocks[match.blockIndex]
  scrollElement.value
    ?.querySelector(`[data-block-id="${block?.id}"]`)
    ?.scrollIntoView({ block: 'center' })
}

function stepActiveMatch(direction: 1 | -1): void {
  const total = searchMatches.value.length
  if (total === 0) return
  activeMatchIndex.value = (activeMatchIndex.value + direction + total) % total
  emitSearchStatus()
  scrollActiveMatchIntoView()
}

watch(
  () => props.searchQuery,
  async () => {
    activeMatchIndex.value = 0
    emitSearchStatus()
    if (searchMatches.value.length > 0) {
      await nextTick()
      scrollActiveMatchIntoView()
    }
  },
)
watch(searchMatches, () => {
  if (activeMatchIndex.value >= searchMatches.value.length) activeMatchIndex.value = 0
  emitSearchStatus()
})
watch(
  () => props.searchNextTick,
  () => stepActiveMatch(1),
)
watch(
  () => props.searchPrevTick,
  () => stepActiveMatch(-1),
)

/**
 * 块间导航。navIndex 是「当前选中块」在 blocks 里的下标,-1 表示还没导航过。
 * 用父级的自增计数驱动(与搜索的上一条/下一条同构),这样快捷键在窗格任意
 * 有焦点的位置都生效,不要求焦点一定在输入行。
 */
const navIndex = ref(-1)

/** 当前导航选中的块 id,供模板加高亮 */
const navBlockId = computed(() => props.blocks[navIndex.value]?.id)

function scrollBlockIntoView(index: number): void {
  const block = props.blocks[index]
  if (!block) return
  navIndex.value = index
  void nextTick(() => {
    scrollElement.value
      ?.querySelector(`[data-block-id="${block.id}"]`)
      ?.scrollIntoView({ block: 'center' })
  })
}

/** 还没导航过时,两个方向都从最后一块(最新)起算 */
function stepBlock(direction: 1 | -1): void {
  const count = props.blocks.length
  if (count === 0) return
  if (navIndex.value < 0 || navIndex.value >= count) {
    scrollBlockIntoView(count - 1)
    return
  }
  scrollBlockIntoView(Math.min(count - 1, Math.max(0, navIndex.value + direction)))
}

// ---- 命令块预览导航条：条目映射 + 主视图滚动位置跟踪「当前块」 ----
const railEntries = computed(() =>
  props.blocks.map((block, index) => ({
    id: block.id,
    index,
    command: block.command ?? '',
    status: blockStatus(block),
    title: railEntryTitle(block),
  })),
)

function railEntryTitle(block: TerminalCommandBlock): string {
  const parts = [block.command ?? t('common.terminal.guiUnknownCommand')]
  if (block.cwd) parts.push(block.cwd)
  parts.push(formatTime(block.startedAt))
  if (block.exitCode !== undefined) {
    parts.push(t('common.terminal.guiExitCode', { code: block.exitCode }))
  }
  return parts.join(' · ')
}

/** 主视图滚动位置锚线（视口顶部 25%）命中的块，预览条据此高亮「当前块」 */
const activeRailBlockId = ref<number | undefined>(undefined)

function updateActiveRailBlock(): void {
  const element = scrollElement.value
  if (!element || props.blocks.length === 0) {
    activeRailBlockId.value = undefined
    return
  }
  const containerTop = element.getBoundingClientRect().top
  const anchor = containerTop + element.clientHeight * 0.25
  const tops: number[] = []
  const articles = Array.from(element.querySelectorAll<HTMLElement>('[data-block-id]'))
  for (const article of articles) {
    tops.push(article.getBoundingClientRect().top)
  }
  const index = railAnchorIndex(tops, anchor)
  activeRailBlockId.value = index >= 0 ? props.blocks[index]?.id : undefined
}

let railRaf = 0
function scheduleRailUpdate(): void {
  if (railRaf) return
  railRaf = requestAnimationFrame(() => {
    railRaf = 0
    updateActiveRailBlock()
  })
}

/** 跳到最近一个失败的块;没有失败块就保持不动 */
function jumpToErrorBlock(): void {
  for (let index = props.blocks.length - 1; index >= 0; index -= 1) {
    const block = props.blocks[index]
    if (block.exitCode !== undefined && block.exitCode !== 0) {
      scrollBlockIntoView(index)
      return
    }
  }
}

watch(
  () => props.navPrevTick,
  () => stepBlock(-1),
)
watch(
  () => props.navNextTick,
  () => stepBlock(1),
)
watch(
  () => props.navErrorTick,
  () => jumpToErrorBlock(),
)

/** 块列表变短后选中下标可能越界 */
watch(
  () => props.blocks.length,
  (count) => {
    if (navIndex.value >= count) navIndex.value = count - 1
  },
)

/** 搜索高亮切片:一段文本按命中区间切成小段,命中段标 hit,当前段标 current */
interface SearchPart {
  text: string
  hit: boolean
  current: boolean
}

function buildSearchParts(
  text: string,
  segmentStart: number,
  blockMatches: SearchMatch[],
  currentMatch: SearchMatch | undefined,
): SearchPart[] {
  if (blockMatches.length === 0) return []
  const parts: SearchPart[] = []
  let cursor = 0
  for (const match of blockMatches) {
    if (match.end <= segmentStart) continue
    if (match.start >= segmentStart + text.length) break
    const relStart = Math.max(0, match.start - segmentStart)
    const relEnd = Math.min(text.length, match.end - segmentStart)
    if (relStart > cursor)
      parts.push({ text: text.slice(cursor, relStart), hit: false, current: false })
    parts.push({
      text: text.slice(relStart, relEnd),
      hit: true,
      current: match === currentMatch,
    })
    cursor = relEnd
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false, current: false })
  return parts
}

/**
 * 归一化后的输出按路径候选切片,供模板直接渲染成可点击片段。
 * 段带绝对起始下标,搜索激活时按命中区间再细分为高亮切片。
 * sniffed 是渲染侧内容嗅探结论:已有程序主动上报的富内容时不嗅探,
 * 避免同一份内容渲染两遍。
 */
const renderedBlocks = computed(() => {
  const queryActive = (props.searchQuery?.trim() ?? '').length > 0
  return props.blocks.map((block, blockIndex) => {
    const output = blockOutputs.value[blockIndex] ?? ''
    const sniffed = block.rich?.length ? null : sniffContent(output)
    const blockMatches = queryActive
      ? searchMatches.value.filter((match) => match.blockIndex === blockIndex)
      : []
    const currentMatch = queryActive ? searchMatches.value[activeMatchIndex.value] : undefined
    let offset = 0
    // 列举命令(ls/dir)的输出里裸文件名也作为路径候选,与 pwd 的绝对路径同一交互
    const segments = splitOutputByPaths(output, {
      listing: isListingCommand(block.command ?? ''),
    }).map((segment) => {
      const parts = buildSearchParts(segment.text, offset, blockMatches, currentMatch)
      offset += segment.text.length
      return { ...segment, parts }
    })
    return {
      block,
      output,
      segments,
      /** 嗅探命中时的等价富内容负载;未命中为 undefined,模板按普通文本渲染 */
      sniffedPayload: sniffed ? buildSniffedPayload(sniffed, output) : undefined,
    }
  })
})

/** 用户显式要求看原始输出的块;嗅探富化一律可一键撤销 */
const rawView = ref(new Set<number>())

function toggleRawView(id: number): void {
  const next = new Set(rawView.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  rawView.value = next
}

/** 嗅探结论 → 富内容负载;MIME 与程序主动上报的 OSC 1338 保持同一套映射 */
function buildSniffedPayload(type: NonNullable<SniffedContent>, text: string): TerminalRichPayload {
  const mime =
    type === 'markdown' ? 'text/markdown' : type === 'json' ? 'application/json' : 'text/csv'
  return { mime, data: encodeTextBase64(text) }
}

/** 路径属性缓存:键为 `会话|路径`——同一路径在不同会话里结论不同 */
const pathStats = ref(new Map<string, TerminalPathStat>())
const probing = new Set<string>()

function pathKey(path: string): string {
  return `${props.sessionId ?? ''}|${path}`
}

function isExistingPath(path: string): boolean {
  return pathStats.value.get(pathKey(path))?.exists === true
}

/**
 * 悬停时确认路径是否真实存在,只有确认过的才给「可点击」外观。
 * 纯语法判断无法区分 `foo.txt` 是文件名还是普通文本,这一步是必需的。
 */
async function probePath(found: DetectedPath): Promise<void> {
  if (!props.sessionId) return
  const key = pathKey(found.path)
  if (pathStats.value.has(key) || probing.has(key)) return
  probing.add(key)
  try {
    const stat = (await window.ipcRenderer.invoke('terminal-path-stat', {
      sessionId: props.sessionId,
      path: found.path,
    })) as TerminalPathStat | null
    const next = new Map(pathStats.value)
    next.set(key, stat ?? { exists: false, directory: false, resolvedPath: found.path, size: 0 })
    pathStats.value = next
  } catch {
    // 探测失败保持"不可点击":宁可不给入口,也不给一个点了报错的入口
  } finally {
    probing.delete(key)
  }
}

/** http(s) 链接:点击交给系统默认浏览器(scheme 由主进程再校验一道,只放行 http/https) */
function openExternalLink(url: string): void {
  void window.ipcRenderer.invoke('terminal-open-external', url)
}

const previews = ref(new Map<number, PreviewState>())

function closePreview(blockId: number): void {
  const next = new Map(previews.value)
  next.delete(blockId)
  previews.value = next
}

async function togglePreview(block: TerminalCommandBlock, found: DetectedPath): Promise<void> {
  const current = previews.value.get(block.id)
  if (current?.path === found.path) {
    closePreview(block.id)
    return
  }
  if (!props.sessionId) return

  const stat = pathStats.value.get(pathKey(found.path))
  const next = new Map(previews.value)
  if (stat?.directory) {
    next.set(block.id, { path: found.path, kind: 'directory', status: 'ready' })
    previews.value = next
    return
  }

  next.set(block.id, { path: found.path, kind: 'file', status: 'loading' })
  previews.value = next

  let state: PreviewState
  try {
    const read = (await window.ipcRenderer.invoke('terminal-path-read', {
      sessionId: props.sessionId,
      path: found.path,
      maxBytes: PREVIEW_MAX_BYTES,
    })) as { mime: string; data: string; size: number; truncated: boolean } | null
    state = read
      ? {
          path: found.path,
          kind: 'file',
          status: 'ready',
          payload: { mime: read.mime, data: read.data },
          size: read.size,
          truncated: read.truncated,
        }
      : { path: found.path, kind: 'file', status: 'unavailable' }
  } catch {
    state = { path: found.path, kind: 'file', status: 'unavailable' }
  }
  // 读取期间用户可能已经关闭预览或改点目录；旧请求不得把新树/关闭状态覆盖掉。
  const currentPreview = previews.value.get(block.id)
  if (!currentPreview || currentPreview.kind !== 'file' || currentPreview.path !== found.path) {
    return
  }
  const applied = new Map(previews.value)
  applied.set(block.id, state)
  previews.value = applied
}

function handleInlineTreeLoadError(blockId: number, path: string, root: boolean): void {
  if (!root) return
  const current = previews.value.get(blockId)
  if (!current || current.kind !== 'directory' || current.path !== path) return
  const applied = new Map(previews.value)
  applied.set(blockId, { ...current, status: 'unavailable' })
  previews.value = applied
}

function blockStatus(block: TerminalCommandBlock): string {
  if (block.finishedAt === undefined) return 'running'
  return block.exitCode === undefined || block.exitCode === 0 ? 'success' : 'error'
}

function formatTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

function toggleCollapsed(id: number): void {
  const next = new Set(collapsed.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  collapsed.value = next
}

function handleScroll(): void {
  const element = scrollElement.value
  if (!element) return
  stickToBottom = element.scrollHeight - element.scrollTop - element.clientHeight < 40
  showScrollToBottom.value = !stickToBottom
  scheduleRailUpdate()
  // 菜单锚定在视口,块区一滚就错位,直接收掉
  if (blockMenu.visible) closeBlockMenu()
}

/** 一键回底:跳到最新输出并恢复吸底跟随 */
function scrollToLatest(): void {
  const element = scrollElement.value
  if (!element) return
  element.scrollTop = element.scrollHeight
  stickToBottom = true
  showScrollToBottom.value = false
}

const showScrollToBottom = ref(false)

// ---- 块右键菜单:复制所选/命令/输出、重跑、折叠,动作与块头按钮同源 ----
interface BlockMenuState {
  visible: boolean
  x: number
  y: number
  block: TerminalCommandBlock | undefined
  output: string
  selectionText: string
  hasCommand: boolean
  hasOutput: boolean
  collapsed: boolean
}

const blockMenu = reactive<BlockMenuState>({
  visible: false,
  x: 0,
  y: 0,
  block: undefined,
  output: '',
  selectionText: '',
  hasCommand: false,
  hasOutput: false,
  collapsed: false,
})

const MENU_WIDTH_PX = 168
const MENU_ITEM_HEIGHT_PX = 30

function openBlockMenu(event: MouseEvent, block: TerminalCommandBlock, output: string): void {
  // 路径链接/文件树/预览里的右键保留原生菜单(复制链接地址等场景)
  const target = event.target
  if (target instanceof HTMLElement && target.closest('a, .command-block__preview, .file-tree')) {
    return
  }
  event.preventDefault()
  const selection = window.getSelection()?.toString() ?? ''
  const itemCount = [
    Boolean(selection),
    Boolean(block.command), // 复制命令
    Boolean(output),
    Boolean(block.command), // 重新运行
    true, // 折叠/展开
  ].filter(Boolean).length
  blockMenu.visible = true
  blockMenu.x = Math.min(event.clientX, window.innerWidth - MENU_WIDTH_PX - 8)
  blockMenu.y = Math.min(event.clientY, window.innerHeight - itemCount * MENU_ITEM_HEIGHT_PX - 12)
  blockMenu.block = block
  blockMenu.output = output
  blockMenu.selectionText = selection
  blockMenu.hasCommand = Boolean(block.command)
  blockMenu.hasOutput = Boolean(output)
  blockMenu.collapsed = collapsed.value.has(block.id)
}

function closeBlockMenu(): void {
  blockMenu.visible = false
}

function copyBlockSelection(): void {
  if (blockMenu.selectionText) emit('copy', blockMenu.selectionText)
  closeBlockMenu()
}

function copyBlockCommand(): void {
  if (blockMenu.block?.command) emit('copy', blockMenu.block.command)
  closeBlockMenu()
}

function copyBlockOutput(): void {
  if (blockMenu.output) emit('copy', blockMenu.output)
  closeBlockMenu()
}

function rerunBlockCommand(): void {
  const command = blockMenu.block?.command
  closeBlockMenu()
  if (command) emit('rerun', command)
}

function toggleBlockCollapsed(): void {
  const block = blockMenu.block
  closeBlockMenu()
  if (block) toggleCollapsed(block.id)
}

function handleBlockMenuPageClick(event: MouseEvent): void {
  if (!blockMenu.visible) return
  const target = event.target
  if (target instanceof HTMLElement && target.closest('.block-menu')) return
  closeBlockMenu()
}

function handleBlockMenuPageKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && blockMenu.visible) closeBlockMenu()
}

onMounted(() => {
  window.addEventListener('mousedown', handleBlockMenuPageClick, { capture: true })
  window.addEventListener('keydown', handleBlockMenuPageKeydown, { capture: true })
  scheduleRailUpdate()
})
onUnmounted(() => {
  window.removeEventListener('mousedown', handleBlockMenuPageClick, { capture: true })
  window.removeEventListener('keydown', handleBlockMenuPageKeydown, { capture: true })
  if (railRaf) cancelAnimationFrame(railRaf)
  railRaf = 0
})

watch(
  () => props.blocks,
  async () => {
    await nextTick()
    const element = scrollElement.value
    if (element && stickToBottom) element.scrollTop = element.scrollHeight
    scheduleRailUpdate()
  },
)

watch(scrollElement, (element, previous) => {
  previous?.removeEventListener('scroll', handleScroll)
  element?.addEventListener('scroll', handleScroll, { passive: true })
})
</script>

<style scoped>
/* 终端画布固定为深色(--terminal-bg),GUI 视图整体取终端配色而非应用浅色表面 */
.terminal-gui-view {
  position: relative;
  flex: 1;
  min-width: 0;
  min-height: 0;
  display: flex;
  flex-direction: column;
  background: var(--terminal-bg);
  text-align: left;
}
.terminal-gui-view__body {
  flex: 1;
  min-height: 0;
  display: flex;
}
/* 预览导航条占右側 136px 时,回底按钮左移让位 */
.terminal-gui-view.has-rail .scroll-to-bottom {
  right: 152px;
}
/* 回底按钮:块区滚动离开底部后浮现于右下角 */
.scroll-to-bottom {
  position: absolute;
  right: 16px;
  bottom: 56px;
  z-index: 6;
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border: 1px solid color-mix(in srgb, var(--terminal-fg) 18%, transparent);
  border-radius: 50%;
  color: var(--terminal-fg);
  background: var(--terminal-bg);
  box-shadow: 0 4px 14px rgb(0 0 0 / 30%);
  cursor: pointer;
}
.scroll-to-bottom:hover {
  border-color: var(--el-color-primary);
  color: var(--el-color-primary);
}
/* 块右键菜单:视口锚定的小浮层,与补全/历史搜索同风格 */
.block-menu {
  position: fixed;
  z-index: 20;
  display: flex;
  min-width: 168px;
  flex-direction: column;
  padding: 4px;
  border: 1px solid color-mix(in srgb, var(--terminal-fg) 16%, transparent);
  border-radius: 8px;
  background: var(--terminal-bg);
  box-shadow: 0 8px 22px rgb(0 0 0 / 38%);
}
.block-menu__item {
  padding: 5px 10px;
  border: none;
  border-radius: 6px;
  color: color-mix(in srgb, var(--terminal-fg) 85%, transparent);
  background: transparent;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.block-menu__item:hover {
  color: var(--terminal-fg);
  background: color-mix(in srgb, var(--el-color-primary) 20%, var(--terminal-bg));
}
.terminal-gui-view__blocks {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-md);
  padding: 10px 12px;
}
.gui-empty {
  display: flex;
  flex: 1;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--ui-space-sm);
  color: color-mix(in srgb, var(--terminal-fg) 55%, transparent);
  text-align: center;
}
.gui-empty__icon {
  display: grid;
  width: 38px;
  height: 38px;
  border-radius: 10px;
  color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 18%, var(--terminal-bg));
  place-items: center;
}
.gui-empty strong {
  font-size: 13px;
  font-weight: 650;
  color: var(--terminal-fg);
}
.gui-empty small {
  font-size: 11px;
  line-height: 1.5;
  max-width: 320px;
}
.command-block {
  flex: none;
  border: 1px solid color-mix(in srgb, var(--terminal-fg) 9%, transparent);
  border-radius: 8px;
  background: color-mix(in srgb, var(--terminal-fg) 4%, var(--terminal-bg));
  /* 必须是 clip 不是 hidden:overflow:hidden 会把本块变成滚动容器,
     sticky 块头就吸不到外层滚动区;clip 同样把内容裁进圆角,但不创建滚动容器 */
  overflow: clip;
}
.command-block__header {
  /* 长块滚动时块头吸在块内顶部,折叠/复制/重跑按钮始终可点 */
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  min-height: 30px;
  padding: 3px 8px;
  cursor: pointer;
  user-select: none;
  /* 吸顶时下方内容会从块头后面滚过,必须给不透明底色 */
  background: color-mix(in srgb, var(--terminal-fg) 4%, var(--terminal-bg));
}
.command-block__status {
  display: inline-flex;
  width: 16px;
  height: 16px;
  flex: none;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}
.command-block.success .command-block__status {
  color: var(--el-color-success);
}
.command-block.error .command-block__status {
  color: var(--el-color-danger);
}
.command-block.running .command-block__status {
  color: var(--el-color-warning);
}
.command-block__status .is-spinning {
  animation: terminal-spin 1s linear infinite;
}
@keyframes terminal-spin {
  to {
    transform: rotate(360deg);
  }
}
/* OSC 9;4 进度条:贴在块头下方,细条 + 右侧百分比 */
.command-block__progress {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  height: 4px;
  margin: 2px 8px 4px 24px;
}
.command-block__progress-bar {
  flex: 1;
  height: 100%;
  border-radius: 2px;
  background: color-mix(in srgb, var(--el-color-primary) 65%, transparent);
  transition: width 200ms ease;
  overflow: hidden;
}
.command-block__progress-bar.is-indeterminate {
  position: relative;
  background: color-mix(in srgb, var(--terminal-fg) 12%, transparent);
}
.command-block__progress-bar.is-indeterminate::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  left: -30%;
  width: 30%;
  border-radius: 2px;
  background: var(--el-color-primary);
  animation: terminal-progress-slide 1.2s ease-in-out infinite;
}
.command-block__progress-bar.is-error {
  background: color-mix(in srgb, var(--el-color-danger) 70%, transparent);
}
@keyframes terminal-progress-slide {
  0% {
    left: -30%;
  }
  100% {
    left: 100%;
  }
}
.command-block__progress-text {
  position: absolute;
  right: 0;
  bottom: 6px;
  color: color-mix(in srgb, var(--terminal-fg) 45%, transparent);
  font-size: 10px;
}
.command-block__notify {
  display: inline-flex;
  align-items: center;
  color: color-mix(in srgb, var(--el-color-warning) 80%, transparent);
  font-size: 12px;
}
.command-block__command {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: var(--terminal-fg);
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.command-block__meta {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--ui-space-md);
}
.command-block__exit-code {
  padding: 0 6px;
  border-radius: 5px;
  color: var(--el-color-danger);
  background: color-mix(in srgb, var(--el-color-danger) 18%, transparent);
  font-size: 10px;
  line-height: 16px;
}
.command-block__time {
  color: color-mix(in srgb, var(--terminal-fg) 45%, transparent);
  font-size: 10px;
}
.command-block__cwd {
  max-width: 240px;
  overflow: hidden;
  color: color-mix(in srgb, var(--terminal-fg) 55%, transparent);
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.command-block__actions {
  display: flex;
  flex: none;
  align-items: center;
  opacity: 0;
  transition: opacity 0.12s ease;
}
.command-block:hover .command-block__actions,
.command-block:focus-within .command-block__actions {
  opacity: 1;
}
.command-block__actions :deep(.command-block__action) {
  width: 20px;
  height: 20px;
  margin: 0;
  padding: 0;
  border-radius: 5px;
  color: color-mix(in srgb, var(--terminal-fg) 55%, transparent);
}
.command-block__actions :deep(.command-block__action:hover) {
  color: var(--terminal-fg);
  background: color-mix(in srgb, var(--terminal-fg) 10%, transparent);
}
.command-block__output {
  margin: 0;
  padding: 8px 10px;
  border-top: 1px solid color-mix(in srgb, var(--terminal-fg) 8%, transparent);
  color: color-mix(in srgb, var(--terminal-fg) 88%, transparent);
  background: var(--terminal-bg);
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-all;
  user-select: text;
}
.command-block__output:empty {
  display: none;
}
.command-block__truncated {
  display: block;
  margin-top: 4px;
  color: var(--el-color-warning);
  font-size: 10px;
}
/* 已确认存在的路径(点击块内预览)与 http(s) 链接(点击在默认浏览器打开) */
.command-block__path,
.command-block__url {
  color: var(--el-color-primary);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 2px;
  cursor: pointer;
}
.command-block__path:hover,
.command-block__url:hover {
  text-decoration-style: solid;
}
.command-block__preview {
  /* 内嵌卡片:与块边缘(尤其是整体滚动条所在右缘)留出间距,
     预览自己的滚动条不会贴着整体滚动条,左右层次分明 */
  margin: 0 8px 8px;
  border: 1px solid color-mix(in srgb, var(--terminal-fg) 12%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--terminal-fg) 3%, var(--terminal-bg));
  /* clip 不创建滚动容器,内部树的 sticky 截断提示不受影响 */
  overflow: clip;
}
.command-block__preview-header {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  padding: 2px 8px;
}
.command-block__preview-path {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  color: color-mix(in srgb, var(--terminal-fg) 70%, transparent);
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 10px;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}
.command-block__preview-note {
  display: block;
  padding: 6px 10px;
  color: var(--el-color-warning);
  font-size: 11px;
}
.command-block__preview-tree {
  max-height: 320px;
  padding: 4px 6px 8px;
  color: color-mix(in srgb, var(--terminal-fg) 88%, transparent);
  background: var(--terminal-bg);
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
}
/* 文本搜索命中:全部命中给淡底,当前命中给主题色底 */
.search-hit.is-hit {
  border-radius: 3px;
  background: color-mix(in srgb, var(--el-color-warning) 40%, transparent);
  color: var(--terminal-fg);
}
.search-hit.is-current {
  border-radius: 3px;
  background: var(--el-color-primary);
  color: var(--terminal-bg);
}
.gui-input-row {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  padding: 7px 12px;
  border-top: 1px solid color-mix(in srgb, var(--terminal-fg) 10%, transparent);
  background: color-mix(in srgb, var(--terminal-fg) 4%, var(--terminal-bg));
}
.history-search {
  position: absolute;
  right: 12px;
  bottom: 100%;
  left: 12px;
  z-index: 10;
  display: flex;
  flex-direction: column;
  max-height: 260px;
  margin-bottom: 6px;
  padding: 4px;
  overflow-y: auto;
  border: 1px solid color-mix(in srgb, var(--terminal-fg) 16%, transparent);
  border-radius: 8px;
  background: var(--terminal-bg);
  box-shadow: 0 6px 18px rgb(0 0 0 / 35%);
}
.history-search__empty {
  padding: 8px 10px;
  color: color-mix(in srgb, var(--terminal-fg) 50%, transparent);
  font-size: 11px;
}
.history-search__item {
  display: block;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  color: color-mix(in srgb, var(--terminal-fg) 80%, transparent);
  background: transparent;
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.history-search__item.is-active {
  background: color-mix(in srgb, var(--el-color-primary) 22%, var(--terminal-bg));
}
.history-search__char.is-hit {
  color: var(--el-color-primary);
  font-weight: 700;
}
.gui-input-row:focus-within {
  background: color-mix(in srgb, var(--terminal-fg) 7%, var(--terminal-bg));
}
/* 补全弹层:底部对齐输入行左侧;左列候选 + 右列详情面板(Warp 形态) */
.completion {
  position: absolute;
  bottom: 100%;
  left: 12px;
  z-index: 11;
  display: flex;
  max-height: 300px;
  min-width: 300px;
  max-width: 72%;
  margin-bottom: 6px;
  border: 1px solid color-mix(in srgb, var(--terminal-fg) 16%, transparent);
  border-radius: 8px;
  background: var(--terminal-bg);
  box-shadow: 0 6px 18px rgb(0 0 0 / 35%);
}
.completion__list {
  flex: 1;
  min-width: 180px;
  max-height: 260px;
  padding: 4px;
  overflow-y: auto;
}
.completion__empty {
  padding: 8px 10px;
  color: color-mix(in srgb, var(--terminal-fg) 50%, transparent);
  font-size: 11px;
}
.completion__item {
  display: flex;
  flex: none;
  align-items: center;
  gap: var(--ui-space-md);
  width: 100%;
  padding: 4px 8px;
  border: none;
  border-radius: 6px;
  color: color-mix(in srgb, var(--terminal-fg) 80%, transparent);
  background: transparent;
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
  text-align: left;
  cursor: pointer;
}
.completion__item.is-active {
  background: color-mix(in srgb, var(--el-color-primary) 22%, var(--terminal-bg));
}
.completion__icon {
  flex: none;
  color: color-mix(in srgb, var(--terminal-fg) 50%, transparent);
  font-size: 12px;
}
.completion__item.is-active .completion__icon {
  color: var(--el-color-primary);
}
.completion__text {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.completion__kind {
  flex: none;
  color: color-mix(in srgb, var(--terminal-fg) 42%, transparent);
  font-size: 10px;
}
/* 详情面板:仅当存在候选时渲染,占右侧固定宽度 */
.completion__detail {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-sm);
  width: 180px;
  flex: none;
  padding: 10px;
  border-left: 1px solid color-mix(in srgb, var(--terminal-fg) 12%, transparent);
  background: color-mix(in srgb, var(--terminal-fg) 4%, var(--terminal-bg));
  border-radius: 0 8px 8px 0;
  overflow: hidden;
}
.completion__detail-title {
  overflow: hidden;
  color: var(--terminal-fg);
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.completion__detail-body {
  color: color-mix(in srgb, var(--terminal-fg) 72%, transparent);
  font-size: 11px;
  line-height: 1.5;
  word-break: break-word;
}
.completion__detail-kind {
  margin-top: auto;
  color: color-mix(in srgb, var(--terminal-fg) 42%, transparent);
  font-size: 10px;
}
.completion__hint {
  position: absolute;
  right: 8px;
  bottom: 3px;
  color: color-mix(in srgb, var(--terminal-fg) 35%, transparent);
  font-size: 10px;
  pointer-events: none;
}
.gui-input-row__nav {
  display: flex;
  flex: none;
  align-items: center;
}
.gui-input-row__nav :deep(.gui-input-row__nav-action) {
  width: 20px;
  height: 20px;
  margin: 0;
  padding: 0;
  border-radius: 5px;
  color: color-mix(in srgb, var(--terminal-fg) 45%, transparent);
}
.gui-input-row__nav :deep(.gui-input-row__nav-action:hover) {
  color: var(--terminal-fg);
  background: color-mix(in srgb, var(--terminal-fg) 10%, transparent);
}
/* 导航选中的块给一圈主题色描边,告诉用户「跳到这里了」 */
.command-block.is-nav-target {
  border-color: color-mix(in srgb, var(--el-color-primary) 55%, transparent);
}
.gui-input-row__prompt {
  flex: none;
  color: var(--el-color-primary);
  font-size: 14px;
}
.gui-input-row__cwd {
  flex: none;
  max-width: 40%;
  overflow: hidden;
  color: color-mix(in srgb, var(--terminal-fg) 60%, transparent);
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
  user-select: text;
}
/* 输入编辑器:着色层与 textarea 叠在同一网格单元,靠完全一致的字体/行高/换行
   规则逐字对齐;textarea 文字透明只留光标与选区,颜色由着色层负责 */
.gui-input-editor {
  position: relative;
  display: grid;
  flex: 1;
  min-width: 0;
}
.gui-input-highlight,
.gui-input {
  grid-area: 1 / 1;
  display: block;
  width: 100%;
  min-width: 0;
  margin: 0;
  padding: 0;
  border: none;
  outline: none;
  font-family: 'Cascadia Mono', Consolas, 'Noto Sans Mono', monospace;
  font-size: 12px;
  line-height: 20px;
  white-space: pre-wrap;
  overflow-wrap: break-word;
  word-break: normal;
  tab-size: 4;
}
.gui-input-highlight {
  pointer-events: none;
  color: var(--terminal-fg);
  overflow: hidden;
}
.gui-input {
  position: relative;
  z-index: 1;
  height: 20px;
  overflow-y: hidden;
  /* 覆盖 textarea 的默认可拖拽调整尺寸;换行行为保持浏览器默认的软换行 */
  resize: none;
  color: transparent;
  caret-color: var(--terminal-fg);
  background: transparent;
}
.gui-input::selection {
  background: color-mix(in srgb, var(--el-color-primary) 35%, transparent);
}
.gui-input::placeholder {
  color: color-mix(in srgb, var(--terminal-fg) 38%, transparent);
  /* 占位符在透明文字的 textarea 上仍要可见:着色层不渲染占位文本 */
  -webkit-text-fill-color: color-mix(in srgb, var(--terminal-fg) 38%, transparent);
}
/* shell 语法着色(输入行与块头共用) */
.syn-command {
  color: var(--el-color-success);
  font-weight: 600;
}
.syn-option {
  color: var(--el-color-primary);
}
.syn-string {
  color: var(--el-color-warning);
}
.syn-variable {
  color: color-mix(in srgb, var(--el-color-primary) 45%, var(--el-color-danger));
}
.syn-operator {
  color: color-mix(in srgb, var(--terminal-fg) 55%, transparent);
}
.syn-comment {
  color: color-mix(in srgb, var(--terminal-fg) 42%, transparent);
  font-style: italic;
}
.syn-glob {
  color: var(--el-color-warning);
}
.syn-suggestion {
  color: color-mix(in srgb, var(--terminal-fg) 34%, transparent);
}
/* 细滚动条(整体滚动条与预览等内嵌滚动区统一):透明轨道 + 终端色圆角滑块,
   替代默认 Windows 粗滚动条,与深色终端融为一体;悬停加深 */
.terminal-gui-view ::-webkit-scrollbar {
  width: 8px;
  height: 8px;
}
.terminal-gui-view ::-webkit-scrollbar-track {
  background: transparent;
}
.terminal-gui-view ::-webkit-scrollbar-thumb {
  border-radius: 4px;
  background: color-mix(in srgb, var(--terminal-fg) 22%, transparent);
}
.terminal-gui-view ::-webkit-scrollbar-thumb:hover {
  background: color-mix(in srgb, var(--terminal-fg) 38%, transparent);
}
.terminal-gui-view ::-webkit-scrollbar-corner {
  background: transparent;
}
</style>
