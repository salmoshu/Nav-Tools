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
    <RtkLibExOptions
      v-model="parameters"
      :config-path="configPath"
      :disabled="disabled || busy || !!error"
      :options="editableOptions"
      :search-label="t('gnssLib.starRtk.searchYaml')"
      :save-config="saveConfig"
      :validate-parameters="validateStarRtkOgParameters"
      label-namespace="starRtk"
      embedded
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
  parseStarRtkOgConfig,
  readStarRtkOgRuntimeOptions,
  STAR_RTK_OG_OPTIONS,
  type StarRtkOgScope,
  validateStarRtkOgParameters,
} from '@/core/gnsslib/StarRtkOgConfig'
import { t } from '@/i18n'
import RtkLibExOptions from './RtkLibExOptions.vue'

const props = defineProps<{
  disabled: boolean
  scope: StarRtkOgScope
  saveConfig(): Promise<string | null>
}>()
const emit = defineEmits<{
  'output-format': [format: 'llh' | 'nmea']
  'runtime-options': [options: RtkLibExParameters, sourcePath: string]
}>()
const parameters = defineModel<RtkLibExParameters>('parameters', { required: true })
const configPath = defineModel<string>('configPath', { required: true })
const configContent = defineModel<string>('configContent', { required: true })
const editableOptions = STAR_RTK_OG_OPTIONS.filter((field) => field.key !== 'out-solformat')
const busy = ref(false)
const error = computed(() => {
  try {
    parseStarRtkOgConfig(configContent.value, props.scope)
    return ''
  } catch (err) {
    return err instanceof Error ? err.message : String(err)
  }
})

function apply(content: string, parsed: RtkLibExParameters, sourcePath = configPath.value): void {
  const runtime = readStarRtkOgRuntimeOptions(content, props.scope)
  const { 'out-solformat': outputFormat, ...options } = parsed
  configContent.value = content
  parameters.value = options
  if (outputFormat) emit('output-format', outputFormat === 'nmea' ? 'nmea' : 'llh')
  emit('runtime-options', runtime, sourcePath)
}

function edit(event: Event): void {
  const content = (event.target as HTMLTextAreaElement).value
  configContent.value = content
  try {
    apply(content, parseStarRtkOgConfig(content, props.scope))
  } catch {
    // Keep the invalid draft visible while the user corrects it.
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
    const parsed = parseStarRtkOgConfig(content, props.scope)
    configPath.value = paths[0]
    apply(content, parsed, paths[0])
    ElMessage.success(t('gnssRaw.rtkpost.configLoaded', { count: Object.keys(parsed).length }))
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
