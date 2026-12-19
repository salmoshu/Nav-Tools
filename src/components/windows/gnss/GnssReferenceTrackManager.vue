<template>
  <el-popover
    placement="bottom-end"
    :width="320"
    trigger="click"
    :teleported="true"
    popper-class="reference-track-manager-popover"
  >
    <template #reference>
      <slot />
    </template>

    <section
      class="reference-manager"
      role="dialog"
      :aria-label="t('gnss.deviation.manageReferenceTracks')"
      data-testid="reference-track-manager"
    >
      <header class="reference-manager-header">
        <div>
          <strong class="reference-manager-title">{{
            t('gnss.deviation.referenceTrackManager')
          }}</strong>
          <span class="reference-manager-count">{{ items.length }}/{{ capacity }}</span>
        </div>
        <el-button
          text
          size="small"
          type="primary"
          :icon="Plus"
          :disabled="loading || items.length >= capacity"
          :loading="loading"
          data-testid="add-reference-track"
          @click="emit('add')"
        >
          {{ t('gnss.deviation.addReferenceTrack') }}
        </el-button>
      </header>

      <div class="reference-manager-list">
        <div
          v-for="item in items"
          :key="item.key"
          class="reference-manager-row"
          :class="{ 'is-current': item.selected, 'is-editing': editingKey === item.key }"
          :data-testid="`reference-manager-row-${item.key}`"
        >
          <div v-if="editingKey === item.key" class="reference-manager-rename-editor">
            <el-input
              :ref="setRenameInputRef"
              v-model="renameValue"
              size="small"
              :maxlength="MAX_REFERENCE_NAME_LENGTH"
              :aria-label="t('gnss.deviation.referenceName')"
              :data-testid="`rename-reference-input-${item.key}`"
              @keydown.enter.prevent="commitRename"
              @keydown.esc.prevent="cancelRename"
            />
            <el-button
              text
              size="small"
              class="reference-manager-action"
              :aria-label="t('gnss.deviation.saveReferenceName')"
              :title="t('gnss.deviation.saveReferenceName')"
              :data-testid="`save-reference-name-${item.key}`"
              @click="commitRename"
            >
              <el-icon aria-hidden="true"><Check /></el-icon>
            </el-button>
            <el-button
              text
              size="small"
              class="reference-manager-action"
              :aria-label="t('gnss.deviation.cancelReferenceRename')"
              :title="t('gnss.deviation.cancelReferenceRename')"
              :data-testid="`cancel-rename-reference-${item.key}`"
              @click="cancelRename"
            >
              <el-icon aria-hidden="true"><Close /></el-icon>
            </el-button>
          </div>

          <template v-else>
            <div class="reference-manager-label">
              <button
                type="button"
                class="reference-manager-selector"
                :aria-pressed="item.selected"
                :aria-label="t('gnss.deviation.setCurrentReference', { name: item.label })"
                :title="t('gnss.deviation.setCurrentReference', { name: item.label })"
                :data-testid="`select-reference-${item.key}`"
                @click="emit('select', item.key)"
              >
                <span
                  class="reference-manager-swatch"
                  :style="{ backgroundColor: item.color }"
                  aria-hidden="true"
                ></span>
              </button>
              <button
                type="button"
                class="reference-manager-track-name"
                :aria-label="t('gnss.deviation.renameReference', { name: item.label })"
                :title="t('gnss.deviation.renameReference', { name: item.label })"
                :data-testid="`rename-reference-${item.key}`"
                @click="startRename(item)"
              >
                <strong>{{ item.label }}</strong>
              </button>
            </div>

            <el-switch
              :model-value="item.visible"
              :disabled="loading"
              :aria-label="t('gnss.deviation.toggleReferenceVisibility', { name: item.label })"
              :data-testid="`reference-visibility-${item.key}`"
              @change="emit('toggle', item.key)"
            />

            <div class="reference-manager-file">
              <span class="reference-manager-name" :title="item.name">{{ item.name }}</span>
              <span class="reference-manager-meta">
                {{ item.format }} · {{ item.pointCount.toLocaleString() }}
                {{ t('gnss.deviation.epochs') }}
              </span>
            </div>

            <el-button
              text
              size="small"
              class="reference-manager-action"
              :disabled="loading"
              :aria-label="t('gnss.deviation.replaceReference', { name: item.label })"
              :title="t('gnss.deviation.replaceReference', { name: item.label })"
              :data-testid="`replace-reference-${item.key}`"
              @click="emit('replace', item.key)"
            >
              <el-icon aria-hidden="true"><Edit /></el-icon>
            </el-button>
            <el-button
              text
              size="small"
              class="reference-manager-action reference-manager-remove"
              :disabled="loading"
              :aria-label="t('gnss.deviation.removeReference', { name: item.label })"
              :title="t('gnss.deviation.removeReference', { name: item.label })"
              :data-testid="`remove-reference-${item.key}`"
              @click="emit('remove', item.key)"
            >
              <el-icon aria-hidden="true"><Delete /></el-icon>
            </el-button>
          </template>
        </div>
      </div>

      <footer class="reference-manager-footer">
        <el-button
          text
          size="small"
          type="danger"
          :icon="Delete"
          :disabled="loading"
          data-testid="clear-all-references"
          @click="emit('clear-all')"
        >
          {{ t('gnss.deviation.clearAllReferences') }}
        </el-button>
      </footer>
    </section>
  </el-popover>
</template>

<script setup lang="ts">
import { Check, Close, Delete, Edit, Plus } from '@element-plus/icons-vue'
import { nextTick, ref } from 'vue'
import type { InputInstance } from 'element-plus'
import { t } from '@/i18n'

const MAX_REFERENCE_NAME_LENGTH = 24

interface ReferenceManagerItem {
  key: string
  label: string
  color: string
  name: string
  format: string
  pointCount: number
  visible: boolean
  selected: boolean
}

withDefaults(
  defineProps<{
    items: readonly ReferenceManagerItem[]
    capacity: number
    loading?: boolean
  }>(),
  { loading: false },
)

const emit = defineEmits<{
  add: []
  'clear-all': []
  select: [key: string]
  toggle: [key: string]
  remove: [key: string]
  replace: [key: string]
  rename: [key: string, name: string]
}>()

const editingKey = ref<string | null>(null)
const renameValue = ref('')
const renameInputRef = ref<InputInstance | null>(null)

function setRenameInputRef(input: InputInstance | null): void {
  renameInputRef.value = input
}

async function startRename(item: ReferenceManagerItem): Promise<void> {
  editingKey.value = item.key
  renameValue.value = item.label
  await nextTick()
  renameInputRef.value?.focus()
  renameInputRef.value?.select()
}

function cancelRename(): void {
  editingKey.value = null
  renameValue.value = ''
}

function commitRename(): void {
  if (!editingKey.value) return
  emit('rename', editingKey.value, renameValue.value.trim())
  cancelRename()
}
</script>

<style scoped>
.reference-manager {
  color: var(--app-text);
}

.reference-manager-header,
.reference-manager-header > div,
.reference-manager-footer {
  display: flex;
  align-items: center;
}

.reference-manager-header {
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 8px;
  border-bottom: 1px solid var(--app-border);
}

.reference-manager-header > div {
  gap: 8px;
}

.reference-manager-title,
.reference-manager-count {
  line-height: 1;
}

.reference-manager-count {
  display: inline-flex;
  align-items: center;
  color: var(--app-text-secondary);
  font: 11px var(--font-mono);
}

.reference-manager-list {
  max-height: min(400px, 60vh);
  overflow-y: auto;
}

.reference-manager-row {
  display: grid;
  grid-template-columns: 80px 40px minmax(0, 1fr) 26px 26px;
  align-items: center;
  gap: 6px;
  min-height: 52px;
  padding: 5px 2px;
  border-bottom: 1px solid color-mix(in srgb, var(--app-border) 65%, transparent);
}

.reference-manager-row.is-editing {
  grid-template-columns: minmax(0, 1fr);
}

.reference-manager-rename-editor {
  display: flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.reference-manager-rename-editor > .el-input {
  flex: 1;
  min-width: 0;
}

.reference-manager-row:last-child {
  border-bottom: 0;
}

.reference-manager-row.is-current {
  background: color-mix(in srgb, var(--app-primary) 5%, transparent);
}

.reference-manager-label {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}

.reference-manager-selector {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 26px;
  padding: 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  cursor: pointer;
}

.reference-manager-selector:hover,
.reference-manager-selector:focus-visible {
  background: var(--app-hover);
  outline: none;
}

.reference-manager-selector[aria-pressed='true'] {
  background: color-mix(in srgb, var(--app-primary) 10%, transparent);
}

.reference-manager-track-name {
  display: inline-flex;
  flex: 1 1 auto;
  align-items: center;
  min-width: 0;
  max-width: 100%;
  height: 26px;
  padding: 0 4px;
  border: 0;
  border-radius: 5px;
  color: var(--app-text);
  background: transparent;
  cursor: text;
  text-align: left;
}

.reference-manager-track-name strong {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reference-manager-track-name:hover,
.reference-manager-track-name:focus-visible {
  background: var(--app-hover);
  outline: none;
}

.reference-manager-row.is-current .reference-manager-track-name {
  color: var(--app-primary);
}

.reference-manager-swatch {
  flex: none;
  width: 9px;
  height: 9px;
  border-radius: 50%;
}

.reference-manager-file {
  min-width: 0;
}

.reference-manager-name,
.reference-manager-meta {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reference-manager-name {
  font-size: 12px;
}

.reference-manager-meta {
  margin-top: 2px;
  color: var(--app-text-secondary);
  font-size: 10px;
}

.reference-manager-action.el-button {
  width: 26px;
  height: 26px;
  margin: 0;
  padding: 0;
}

.reference-manager-remove {
  color: var(--el-color-danger);
}

.reference-manager-footer {
  justify-content: flex-end;
  padding-top: 6px;
  border-top: 1px solid var(--app-border);
}

:global(.reference-track-manager-popover) {
  max-width: calc(100vw - 16px);
  box-sizing: border-box;
}

@media (max-width: 480px) {
  .reference-manager-row {
    grid-template-columns: 72px 40px minmax(0, 1fr) 26px 26px;
    gap: 3px;
  }
}
</style>
