<script setup lang="ts">
import { computed, ref } from 'vue'
import { DataAnalysis } from '@element-plus/icons-vue'
import { ElMessage } from 'element-plus'
import { t } from '@/i18n'
import { hasEphemeris, hasObservations } from '@/core/data/MixedGnss'
import {
  mixedSummary as stats,
  mixedClock,
  mixedFile,
  mixedReady,
  mixedExporting,
  mixedPaged,
  exportMixed,
} from '@/composables/gnss/useMixedGnss'
import { formatByteSize } from '@/core/lidar/timeFormat'

const clockLabels = {
  tag: 'data.mixedTag',
  gnss: 'data.mixedGnss',
  order: 'data.mixedOrder',
  live: 'data.mixedLive',
}
const receiver = computed(() => stats.value?.receiver)
const issues = computed(
  () =>
    stats.value &&
    (stats.value.checksumErrors + stats.value.crcErrors + stats.value.unknownBytes > 0 ||
      stats.value.dateConflict),
)
const validDate = computed(
  () =>
    stats.value?.captureTimeMs !== undefined &&
    !stats.value.dateConflict &&
    !stats.value.unresolvedWeek,
)
const busy = ref('')
async function save(kind: 'nmea' | 'rtcm3' | 'rinex') {
  busy.value = kind
  try {
    await exportMixed(kind)
  } catch (error) {
    ElMessage.error(
      t('data.dataLoadFailed', { error: error instanceof Error ? error.message : String(error) }),
    )
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <el-popover v-if="stats" trigger="click" :width="344" placement="bottom-start">
    <template #reference>
      <button
        type="button"
        class="mixed-trigger"
        :class="{ warn: issues }"
        :title="t('data.mixedTitle')"
        :aria-label="t('data.mixedTitle')"
        data-testid="mixed-summary"
        @mousedown.stop
      >
        <el-icon :size="19"><DataAnalysis /></el-icon>
      </button>
    </template>
    <section class="mixed-summary" data-testid="mixed-panel" @click.stop @wheel.stop>
      <header>
        <strong>NMEA + RTCM3</strong><span>{{ formatByteSize(stats.totalBytes) }}</span>
      </header>
      <p v-if="mixedFile" class="file" :title="mixedFile.name">{{ mixedFile.name }}</p>
      <dl>
        <dt>{{ t('data.mixedNmea') }}</dt>
        <dd data-testid="mixed-nmea">{{ stats.nmea }}</dd>
        <dt>{{ t('data.mixedRtcm') }}</dt>
        <dd data-testid="mixed-rtcm">{{ stats.rtcm3 }}</dd>
        <dt>{{ t('data.mixedXor') }}</dt>
        <dd :class="{ warn: stats.checksumErrors }">{{ stats.checksumErrors }}</dd>
        <dt>{{ t('data.mixedCrc') }}</dt>
        <dd :class="{ warn: stats.crcErrors }">{{ stats.crcErrors }}</dd>
        <dt>{{ t('data.mixedInvalid') }}</dt>
        <dd :class="{ warn: stats.invalidBytes }">{{ stats.invalidBytes }}</dd>
        <dt>{{ t('data.mixedUnknown') }}</dt>
        <dd :class="{ warn: stats.unknownBytes }">{{ stats.unknownBytes }}</dd>
      </dl>
      <details
        v-if="receiver && (receiver.valid || receiver.noFix || receiver.invalid)"
        data-testid="mixed-quality"
      >
        <summary>{{ t('data.mixedReceiver') }}</summary>
        <dl>
          <dt>{{ t('data.mixedFixRate') }}</dt>
          <dd data-testid="mixed-rate">
            {{ receiver.valid ? ((100 * receiver.fixed) / receiver.valid).toFixed(2) + '%' : '—' }}
          </dd>
          <dt>{{ t('data.mixedFixedValid') }}</dt>
          <dd>{{ receiver.fixed }} / {{ receiver.valid }}</dd>
          <dt>{{ t('data.mixedNoFix') }}</dt>
          <dd>{{ receiver.noFix }} / {{ receiver.invalid }}</dd>
          <template v-if="receiver.minSatellites !== null">
            <dt>{{ t('data.mixedSatellites') }}</dt>
            <dd data-testid="mixed-satellites">
              {{ receiver.minSatellites }} – {{ receiver.maxSatellites }}
            </dd>
          </template>
          <dt>{{ t('data.mixedRecovery') }}</dt>
          <dd data-testid="mixed-interruptions">
            {{ receiver.interruptions }} / {{ receiver.recoveries }}
          </dd>
          <dt>{{ t('data.mixedMaxRecovery') }}</dt>
          <dd>
            {{
              receiver.longestRecoveryMs === null
                ? '—'
                : (receiver.longestRecoveryMs / 1000).toFixed(3) + ' s'
            }}
          </dd>
          <template v-if="receiver.outOfOrder">
            <dt>{{ t('data.mixedSkippedTimes') }}</dt>
            <dd>{{ receiver.outOfOrder }}</dd>
          </template>
        </dl>
        <p>{{ t('data.mixedQualityNote') }}</p>
      </details>
      <details v-if="stats.unknownRanges.length">
        <summary>{{ t('data.mixedRange') }}</summary>
        <ul>
          <li v-for="range in stats.unknownRanges" :key="range.offset">
            @{{ range.offset }} · {{ range.length }} B
          </li>
        </ul>
        <p v-if="stats.rangesTruncated">{{ t('data.mixedTruncated') }}</p>
      </details>
      <details v-if="Object.keys(stats.types).length">
        <summary>{{ t('data.mixedTypes') }}</summary>
        <ul>
          <li v-for="(count, type) in stats.types" :key="type">{{ type }} × {{ count }}</li>
        </ul>
      </details>
      <p v-if="validDate">
        {{ t('data.mixedTime') }} ·
        {{ new Date(stats.captureTimeMs!).toISOString().slice(0, 19).replace('T', ' ') }} UTC
      </p>
      <p>{{ t(clockLabels[mixedClock]) }}</p>
      <p v-if="mixedPaged">{{ t('data.mixedPage') }}</p>
      <p v-if="!hasObservations(stats)">{{ t('data.mixedNoObs') }}</p>
      <template v-else>
        <p>{{ t(hasEphemeris(stats) ? 'data.mixedObsRole' : 'data.mixedNoEph') }}</p>
        <p v-if="!validDate" class="warn">{{ t('data.mixedMissingDate') }}</p>
      </template>
      <template v-if="mixedFile">
        <p>{{ t('data.mixedExport') }}</p>
        <el-button-group size="small">
          <el-button
            :loading="busy === 'nmea'"
            :disabled="!mixedReady || mixedExporting || !stats.nmea"
            @click="save('nmea')"
            >NMEA</el-button
          >
          <el-button
            :loading="busy === 'rtcm3'"
            :disabled="!mixedReady || mixedExporting || !stats.rtcm3"
            @click="save('rtcm3')"
            >RTCM3</el-button
          >
          <el-button
            :loading="busy === 'rinex'"
            :disabled="!mixedReady || mixedExporting || !hasObservations(stats) || !validDate"
            @click="save('rinex')"
            >RINEX</el-button
          >
        </el-button-group>
      </template>
      <p v-else>{{ t('data.mixedNoSplit') }}</p>
    </section>
  </el-popover>
</template>

<style scoped>
.mixed-trigger {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 30px;
  height: 30px;
  width: 30px;
  color: var(--el-color-primary);
  background: transparent;
  border: 0;
  border-radius: 5px;
  cursor: pointer;
}
.mixed-trigger:hover {
  background: var(--el-fill-color);
}
.mixed-summary {
  max-height: min(72vh, 600px);
  overflow: auto;
  line-height: 1.45;
  font-size: 13px;
}
header {
  display: flex;
  justify-content: space-between;
  gap: 8px;
}
p {
  margin: 7px 0;
  color: var(--el-text-color-regular);
}
.file {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
dl {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 2px 12px;
  margin: 9px 0;
  padding: 8px;
  border-radius: 6px;
  background: var(--el-fill-color-light);
}
dd {
  margin: 0;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
summary {
  cursor: pointer;
  color: var(--el-color-primary);
}
ul {
  padding: 0 6px;
  list-style: none;
  font-variant-numeric: tabular-nums;
}
.warn {
  color: var(--el-color-warning-dark-2);
}
</style>
