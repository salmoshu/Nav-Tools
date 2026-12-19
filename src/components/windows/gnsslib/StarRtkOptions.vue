<template>
  <div class="star-native-config solver-option-editor" data-testid="starrtk-og-options">
    <div class="solver-config-actions">
      <el-button
        size="small"
        :icon="FolderOpened"
        class="keep-action-label"
        :disabled="disabled || busy"
        data-testid="starrtk-load-yaml"
        @click="load"
      >
        {{ t('gnssLib.starRtk.loadYaml') }}
      </el-button>
      <el-button
        size="small"
        :icon="Download"
        class="keep-action-label"
        :disabled="disabled || busy || !!error"
        data-testid="starrtk-save-yaml"
        @click="save"
      >
        {{ t('gnssLib.starRtk.saveYaml') }}
      </el-button>
    </div>
    <details v-if="profile?.passthrough.size" class="star-native-extra" data-testid="starrtk-passthrough">
      <summary>{{ t('gnssLib.starRtk.passthrough', { count: profile.passthrough.size }) }}</summary>
      <code>{{ [...profile.passthrough].join(', ') }}</code>
    </details>
    <RtkLibExOptions
      :model-value="parameters"
      :config-path="configPath"
      :disabled="disabled || busy || !!error"
      :options="editableOptions"
      :profile-keys="configContent.trim() ? profile?.passthrough : undefined"
      :search-label="t('gnssLib.starRtk.searchYaml')"
      :save-config="saveConfig"
      :validate-parameters="validateStarRtkOgParameters"
      label-namespace="starRtk"
      embedded
      @update:model-value="updateParameters"
    />
    <details class="star-native-source">
      <summary>StarRTK-OG YAML</summary>
      <textarea
        :value="configContent"
        :disabled="disabled || busy"
        aria-label="StarRTK-OG YAML"
        data-testid="starrtk-yaml-editor"
        spellcheck="false"
        @input="edit($event)"
      />
      <p v-if="error" role="alert">{{ error }}</p>
    </details>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'
import { Download, FolderOpened } from '@element-plus/icons-vue'
import { ElMessage } from '@/components/appMessage'
import type { RtkLibExParameters } from '@/core/gnsslib/RtkLibExConfig'
import {
  inspectStarRtkOgConfig,
  isStarRtkProfileFormat,
  mergeStarRtkOgConfig,
  STAR_RTK_OG_OPTIONS,
  type StarRtkOgScope,
  validateStarRtkOgParameters,
} from '@/core/gnsslib/StarRtkOgConfig'
import type { StarRtkOutputFormat } from '@/core/gnsslib/RtkPost'
import { t } from '@/i18n'
import RtkLibExOptions from './RtkLibExOptions.vue'

const props = defineProps<{
  disabled: boolean
  scope: StarRtkOgScope
  saveConfig(): Promise<string | null>
}>()
const emit = defineEmits<{
  'output-format': [format: StarRtkOutputFormat]
  'runtime-options': [options: RtkLibExParameters, sourcePath: string, passthrough: Set<string>]
}>()
const parameters = defineModel<RtkLibExParameters>('parameters', { required: true })
const configPath = defineModel<string>('configPath', { required: true })
const configContent = defineModel<string>('configContent', { required: true })
const editableOptions = STAR_RTK_OG_OPTIONS.filter((field) => field.key !== 'out-solformat')
const busy = ref(false)
const inspection = computed(() => {
  try {
    return { profile: inspectStarRtkOgConfig(configContent.value, props.scope), error: '' }
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) }
  }
})
const error = computed(() => inspection.value.error)
const profile = computed(() => inspection.value.profile)

function updateParameters(values: RtkLibExParameters): void {
  if (configContent.value.trim()) {
    configContent.value = mergeStarRtkOgConfig(configContent.value, values, props.scope)
  }
  parameters.value = values
}

function apply(content: string, sourcePath = configPath.value): number {
  const { parameters: parsed, runtime, passthrough } = inspectStarRtkOgConfig(content, props.scope)
  const { 'out-solformat': format, ...options } = parsed
  configContent.value = content
  parameters.value = options
  if (isStarRtkProfileFormat(format)) {
    emit('output-format', format)
  } else if (props.scope === 'postprocess') {
    emit('output-format', content.trim() ? 'yaml' : 'llh')
  }
  emit('runtime-options', runtime, sourcePath, passthrough)
  return Object.keys(parsed).length
}

function edit(event: Event): void {
  const content = (event.target as HTMLTextAreaElement).value
  try {
    apply(content)
  } catch {
    // Keep the invalid draft visible while the user corrects it.
    configContent.value = content
  }
}

async function load(): Promise<void> {
  const api = window.electronAPI
  if (!api?.openFileDialog || !api.rtkPostReadConfig) {
    ElMessage.warning(t('gnssRaw.rtkpost.desktopOnly'))
    return
  }
  busy.value = true
  try {
    const paths = await api.openFileDialog({
      scope: 'starrtk-config',
      filters: [{ name: 'StarRTK-OG YAML', extensions: ['yaml', 'yml'] }],
    })
    if (!paths?.[0]) return
    if (!/\.ya?ml$/i.test(paths[0])) throw new Error(t('gnssLib.starRtk.yamlRequired'))
    const content = await api.rtkPostReadConfig(paths[0])
    const count = apply(content, paths[0])
    configPath.value = paths[0]
    ElMessage.success(t('gnssLib.starRtk.loaded', { count }))
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : String(err))
  } finally {
    busy.value = false
  }
}

async function save(): Promise<void> {
  busy.value = true
  try {
    if (await props.saveConfig()) ElMessage.success(t('gnssRaw.rtkpost.configSaved'))
  } catch (err) {
    ElMessage.error(err instanceof Error ? err.message : String(err))
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.star-native-extra {
  margin-block: 6px;
  font-size: 12px;
  line-height: 1.6;
  color: var(--el-text-color-secondary);
  overflow-wrap: anywhere;
}

.star-native-extra summary,
.star-native-source summary {
  cursor: pointer;
}

.star-native-source {
  margin-top: 12px;
}

.star-native-source summary {
  margin-bottom: 8px;
}

.star-native-source textarea {
  box-sizing: border-box;
  width: 100%;
  min-height: 140px;
  padding: 8px;
  resize: vertical;
  color: var(--el-text-color-primary);
  background: var(--el-fill-color-blank);
  border: 1px solid var(--el-border-color);
  border-radius: var(--el-border-radius-base);
  font-family: monospace;
}

.star-native-source [role='alert'] {
  color: var(--el-color-danger);
}
</style>
