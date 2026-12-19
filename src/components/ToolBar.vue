<template>
  <div
    class="toolbar"
    :class="[`toolbar-${position}`, { 'toolbar-dragging': isDragging }]"
    :style="toolbarStyle"
    @mousedown="startDrag"
  >
    <div class="toolbar-handle">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
        <path d="M3 18h18v-2H3v2zm0-5h18v-2H3v2zm0-7v2h18V6H3z" />
      </svg>
    </div>
    <div class="toolbar-content">
      <!-- IO: Input/Output -->
      <div v-show="!deviceToggleHidden" class="toggle-switch-container">
        <div
          class="toggle-switch"
          :class="{
            'toggle-on': deviceConnected && !fileInputActive,
            'toggle-pending': deviceConnecting && !fileInputActive,
            'toggle-disabled': fileInputActive,
          }"
          :aria-busy="deviceConnecting && !fileInputActive"
          :aria-disabled="fileInputActive"
          :title="
            fileInputActive
              ? t('app.toolbar.fileConnectionDisabled')
              : deviceConnecting
                ? t('app.toolbar.connectCancel')
                : deviceConnected
                  ? t('app.toolbar.disconnect')
                  : t('app.toolbar.connect')
          "
          @click="handleDeviceConnected"
        >
          <div class="toggle-slider">
            <span
              class="slider-icon"
              v-html="
                deviceConnecting && !fileInputActive
                  ? toolBarIcon.connecting
                  : deviceConnected && !fileInputActive
                    ? toolBarIcon.connected
                    : toolBarIcon.disconnected
              "
            ></span>
          </div>
        </div>
      </div>
      <button
        v-for="item in ioList"
        :key="item.msg"
        class="toolbar-btn"
        :title="item.title"
        @click="
          handleIo(item.msg)
          ;($event.currentTarget as HTMLElement)?.blur()
        "
        v-html="item.icon"
      ></button>
      <button
        class="toolbar-btn log-record-button"
        :class="{ 'is-recording': logRecordingActive }"
        :title="
          logRecordingActive
            ? logRecordingPath
              ? t('app.toolbar.stopRecordPath', { v: logRecordingPath })
              : t('app.toolbar.stopRecord')
            : t('app.toolbar.recordLog')
        "
        :aria-pressed="logRecordingActive"
        :aria-label="t('app.toolbar.recordLog')"
        @click="
          toggleLogRecording()
          ;($event.currentTarget as HTMLElement)?.blur()
        "
      >
        <span class="log-record-icon" aria-hidden="true"></span>
      </button>
      <MixedGnssControl />

      <span class="divider" aria-hidden="true"></span>

      <!-- Actions: Draw/Data/Config... -->
      <button
        v-for="item in handleList"
        :key="item.msg"
        class="toolbar-btn"
        :title="t(item.title)"
        @click="
          handleAction(item.msg)
          ;($event.currentTarget as HTMLElement)?.blur()
        "
      >
        <el-icon class="toolbar-window-icon" :size="18">
          <component :is="getPanelIconComponent(item.action)" />
        </el-icon>
      </button>

      <span class="divider" aria-hidden="true"></span>

      <!-- Layout: Edit/Save/Reset -->
      <button
        v-if="showSaveButton"
        class="toolbar-btn"
        :title="t(layoutList[1].title)"
        @click="
          handleLayout('save')
          ;($event.currentTarget as HTMLElement)?.blur()
        "
        v-html="layoutList[1].icon"
      ></button>
      <button
        class="toolbar-btn"
        :title="t(layoutList[2].title)"
        @click="
          handleLayout('auto')
          ;($event.currentTarget as HTMLElement)?.blur()
        "
        v-html="layoutList[2].icon"
      ></button>
      <button
        class="toolbar-btn"
        :title="t(layoutList[3].title)"
        @click="
          handleLayout('reset')
          ;($event.currentTarget as HTMLElement)?.blur()
        "
        v-html="layoutList[3].icon"
      ></button>

      <button
        class="toolbar-btn"
        :title="t('app.toolbar.exportConfiguration')"
        :aria-label="t('app.toolbar.exportConfiguration')"
        @click="
          handleExportConfiguration()
          ;($event.currentTarget as HTMLElement)?.blur()
        "
      >
        <el-icon :size="18" aria-hidden="true"><Download /></el-icon>
      </button>

      <span v-if="fileTimelineActive" class="divider timeline-divider" aria-hidden="true"></span>
      <FileTimelineControl
        v-if="fileTimelineActive"
        :key="isSolverWorkspace ? 'solver' : 'device'"
        :timeline="workspaceTimeline"
        :position="position"
        :speed="isSolverWorkspace ? solverSession.playbackSpeed.value : replaySpeedSelection"
        :speed-options="isSolverWorkspace ? replaySpeedOptions : replaySpeedSelectionOptions"
        @update:speed="applyWorkspaceTimelineSpeed"
      />
      <span v-if="lidarTimelineActive" class="divider timeline-divider" aria-hidden="true"></span>
      <LidarTimelineControl v-if="lidarTimelineActive" :position="position" />
      <span v-if="gnssRawLoading" class="divider timeline-divider" aria-hidden="true"></span>
      <GnssRawLoadingControl v-if="gnssRawLoading" :position="position" />
    </div>
    <div v-if="isDragging && activeDockZone" class="toolbar-dock-zones">
      <div
        :class="['dock-zone', `dock-zone-${activeDockZone}`]"
        :style="getDockZoneStyle(activeDockZone)"
      ></div>
    </div>
  </div>
  <el-dialog
    v-model="showInputDialog"
    :title="t('app.toolbar.dataInputTitle')"
    class="app-dialog data-input-dialog"
    width="min(760px, calc(100vw - 32px))"
    :close-on-click-modal="true"
    :close-on-press-escape="true"
    :append-to-body="true"
    modal-class="data-input-overlay"
    :z-index="8000"
    align-center
  >
    <template #header>
      <div class="data-source-dialog-title">
        <span class="dialog-title-icon"><Connection :size="20" /></span>
        <div>
          <strong>{{ t('app.toolbar.dataInputTitle') }}</strong>
          <span>{{ t('app.toolbar.dataInputDesc') }}</span>
        </div>
      </div>
    </template>

    <el-tabs v-model="inputMainTab" class="data-source-main-tabs">
      <el-tab-pane :label="t('app.toolbar.dataSourceConfigTab')" name="config">
        <el-tabs
          v-model="activeTab"
          :tab-position="inputTabPosition"
          :stretch="inputTabPosition === 'top'"
          class="data-source-tabs"
          :before-leave="() => !fileInputLoading"
        >
          <el-tab-pane :label="t('app.toolbar.fileTab')" name="file">
            <template #label>
              <span class="source-tab-label">
                <el-icon><FolderOpened /></el-icon>
                <span class="source-tab-copy">
                  <strong
                    ><span class="tab-name-full">{{ t('app.toolbar.fileTab') }}</span
                    ><span class="tab-name-compact">{{
                      t('app.toolbar.fileTabShort')
                    }}</span></strong
                  >
                  <small>File</small>
                </span>
              </span>
            </template>
            <div class="source-panel-heading">
              <strong>{{ t('app.toolbar.fileSource') }}</strong>
              <span>{{ t('app.toolbar.fileSourceDesc') }}</span>
            </div>
            <div class="source-config-card">
              <div class="input-group">
                <span class="input-label">{{ t('app.toolbar.filePath') }}</span>
                <el-input
                  v-model="filePath"
                  :placeholder="t('app.toolbar.filePathPlaceholder')"
                  :aria-label="t('app.toolbar.filePath')"
                  :disabled="fileInputLoading"
                  @keyup.enter="handleInputSubmit"
                />
                <el-button type="default" :disabled="fileInputLoading" @click="selectTargetFile">{{
                  t('app.toolbar.selectFile')
                }}</el-button>
              </div>
              <div v-if="fileIsMcap" class="mcap-hint">
                <strong>{{ t('app.toolbar.mcapSource') }}</strong>
                <span v-if="selectedFileCount > 1">{{
                  t('app.toolbar.mcapSelectedParts', { count: selectedFileCount })
                }}</span>
                <span v-else-if="fileIsMcapPartSlice">{{
                  t('app.toolbar.mcapPartFamilyHint')
                }}</span>
              </div>
              <label v-if="fileIsRtcmSpp" class="input-group compact-input-group">
                <span class="input-label">{{ t('data.sppCaptureTime') }}</span>
                <el-input v-model="rtcmSppCaptureTime" type="datetime-local"
                  :title="t('data.sppCaptureTimeHint')" />
              </label>
              <template v-if="true">
                <template v-if="!fileIsMcap">
                  <div class="input-group compact-input-group">
                    <span class="input-label">{{ t('app.toolbar.replaySpeed') }}</span>
                    <el-select
                      v-model="replaySpeedSelection"
                      :teleported="true"
                      popper-class="replay-speed-dropdown"
                    >
                      <el-option
                        v-for="speed in replaySpeedSelectionOptions"
                        :key="speed"
                        :label="`×${speed}`"
                        :value="speed"
                      />
                    </el-select>
                  </div>
                  <div v-if="fileTimeTag" class="time-tag-options">
                    <div class="input-group compact-input-group">
                      <span class="input-label">{{ t('app.toolbar.startOffset') }}</span>
                      <el-input-number
                        v-model="fileStartOffset"
                        :min="0"
                        :step="1"
                        :precision="0"
                        controls-position="right"
                      />
                      <span class="input-unit">{{ t('app.toolbar.second') }}</span>
                    </div>
                    <div v-if="!fileIsRtcmSpp" class="input-group compact-input-group">
                      <span class="input-label">{{ t('app.toolbar.posFormat') }}</span>
                      <el-select v-model="filePositionBytes" :teleported="false">
                        <el-option :label="t('app.toolbar.bytes', { v: 4 })" :value="4" />
                        <el-option :label="t('app.toolbar.bytes', { v: 8 })" :value="8" />
                      </el-select>
                    </div>
                    <div v-if="!fileIsRtcmSpp" class="input-group compact-input-group">
                      <span class="input-label">{{ t('app.toolbar.sampleInterval') }}</span>
                      <el-input-number
                        v-model="fileSampleInterval"
                        :min="1"
                        :step="10"
                        :precision="0"
                        controls-position="right"
                      />
                      <span class="input-unit">{{ t('app.toolbar.millisecond') }}</span>
                    </div>
                  </div>
                </template>
                <div class="parser-card">
                  <div class="parser-copy">
                    <strong>{{ t('app.toolbar.dataSection') }}</strong>
                    <span>{{ activeParserDescription }}</span>
                  </div>
                  <div class="input-group">
                    <span class="input-label">{{ t('app.toolbar.parseMethod') }}</span>
                    <el-cascader
                      v-model="sourceFormat"
                      :options="formatOptions"
                      :props="parserCascaderProps"
                      :show-all-levels="false"
                      :aria-label="t('app.toolbar.parseMethod')"
                      :class="['parser-select', { 'parser-select-flash': parserFlash }]"
                      popper-class="parser-select-dropdown"
                    />
                    <small
                      v-if="sourceFormat === 'auto'"
                      :class="['format-detected', formatDetectionTone]"
                      :title="formatDetectionLabel"
                      >{{ formatDetectionLabel }}</small
                    >
                  </div>
                  <div v-if="sourceFormat === 'regex'" class="regex-parser-config">
                    <div class="input-group">
                      <span class="input-label">{{ t('app.toolbar.regexPattern') }}</span>
                      <el-input
                        v-model="sourceRegexPattern"
                        type="textarea"
                        :rows="3"
                        resize="vertical"
                        :placeholder="t('app.toolbar.regexPatternPlaceholder')"
                        :aria-label="t('app.toolbar.regexPattern')"
                      />
                    </div>
                    <small :class="{ invalid: regexPatternError }">
                      {{ regexPatternError || t('app.toolbar.regexPatternHint') }}
                    </small>
                  </div>
                </div>
              </template>
              <div v-if="recentInputFiles.length > 0" class="input-group compact-input-group">
                <span class="input-label">{{ t('app.toolbar.recentFiles') }}</span>
                <el-select
                  :model-value="
                    recentInputFiles.some((item) => item.path === filePath) ? filePath : undefined
                  "
                  :placeholder="t('app.toolbar.recentFilesPlaceholder')"
                  :aria-label="t('app.toolbar.recentFiles')"
                  :disabled="fileInputLoading"
                  class="recent-files-select"
                  popper-class="recent-files-dropdown"
                  filterable
                  :teleported="true"
                  @change="selectFilePath"
                >
                  <el-option
                    v-for="item in recentInputFiles"
                    :key="item.path"
                    :value="item.path"
                    :label="`${item.name} — ${item.path}`"
                    class="recent-file-option"
                    :title="item.paths?.join('\n') ?? item.path"
                  >
                    <span class="recent-file-text">
                      <span class="recent-file-name">
                        {{ item.name
                        }}<template v-if="(item.paths?.length ?? 0) > 1"
                          >（{{
                            t('lidar.playback.partCount', { count: item.paths!.length })
                          }}）</template
                        >
                      </span>
                      <span class="recent-file-path">{{ item.path }}</span>
                    </span>
                    <span class="recent-file-size">{{ formatMcapSize(item.sizeBytes) }}</span>
                  </el-option>
                </el-select>
              </div>
            </div>
          </el-tab-pane>

          <el-tab-pane :label="t('app.toolbar.serialTab')" name="serial">
            <template #label>
              <span class="source-tab-label">
                <el-icon><Connection /></el-icon>
                <span class="source-tab-copy">
                  <strong
                    ><span class="tab-name-full">{{ t('app.toolbar.serialTab') }}</span
                    ><span class="tab-name-compact">{{
                      t('app.toolbar.serialTabShort')
                    }}</span></strong
                  >
                  <small>Serial</small>
                </span>
              </span>
            </template>
            <div class="source-panel-heading">
              <strong>{{ t('app.toolbar.serialSource') }}</strong>
              <span>{{ t('app.toolbar.serialSourceDesc') }}</span>
            </div>
            <div class="source-config-card">
              <div class="input-group">
                <span class="input-label">
                  {{ t('app.toolbar.port') }}
                  <el-button
                    class="icon-only-refresh"
                    :disabled="serialPortsRefreshing"
                    @click="refreshSerialPorts"
                  >
                    <el-icon :class="{ 'is-refreshing': serialPortsRefreshing }"
                      ><Refresh
                    /></el-icon>
                  </el-button>
                </span>
                <el-select
                  v-model="serialPort"
                  :placeholder="t('app.toolbar.portPlaceholder')"
                  style="flex: 1"
                  :teleported="true"
                  popper-class="serial-port-dropdown"
                  @click="searchSerialPorts"
                >
                  <el-option v-for="port in serialPorts" :key="port.path" :label="port.label" :value="port.path" />
                </el-select>
              </div>
              <div class="input-group">
                <span class="input-label">{{ t('app.toolbar.baudRate') }}</span>
                <el-select
                  v-model="serialBaudRate"
                  :placeholder="t('app.toolbar.baudRatePlaceholder')"
                  filterable
                  allow-create
                  style="flex: 1"
                  :teleported="false"
                >
                  <el-option v-for="rate in baudRates" :key="rate" :label="rate" :value="rate" />
                </el-select>
              </div>
              <div v-if="serialAdvanced" class="input-group">
                <span class="input-label">{{ t('app.toolbar.dataBits') }}</span>
                <el-select
                  v-model="serialDataBits"
                  :placeholder="t('app.toolbar.dataBitsPlaceholder')"
                  style="flex: 1"
                  :teleported="false"
                >
                  <el-option v-for="bit in dataBits" :key="bit" :label="bit" :value="bit" />
                </el-select>
              </div>
              <div v-if="serialAdvanced" class="input-group">
                <span class="input-label">{{ t('app.toolbar.stopBits') }}</span>
                <el-select
                  v-model="serialStopBits"
                  :placeholder="t('app.toolbar.stopBitsPlaceholder')"
                  style="flex: 1"
                  :teleported="false"
                >
                  <el-option v-for="bit in stopBits" :key="bit" :label="bit" :value="bit" />
                </el-select>
              </div>
              <div v-if="serialAdvanced" class="input-group">
                <span class="input-label">{{ t('app.toolbar.parity') }}</span>
                <el-select
                  v-model="serialParity"
                  :placeholder="t('app.toolbar.parityPlaceholder')"
                  style="flex: 1"
                  :teleported="false"
                >
                  <el-option
                    v-for="parity in parities"
                    :key="parity.value"
                    :label="parity.label"
                    :value="parity.value"
                  />
                </el-select>
              </div>
              <div v-if="serialAdvanced" class="input-group serial-signal-options">
                <span class="input-label" :title="t('app.toolbar.rtsDtrHint')">{{
                  t('app.toolbar.controlLines')
                }}</span>
                <el-checkbox v-model="serialRts">RTS</el-checkbox>
                <el-checkbox v-model="serialDtr">DTR</el-checkbox>
              </div>
              <div class="input-group compact-input-group">
                <span class="input-label">{{ t('app.toolbar.advanced') }}</span>
                <el-checkbox v-model="serialAdvanced">{{
                  t('app.toolbar.showAdvanced')
                }}</el-checkbox>
              </div>
              <div class="parser-card">
                <div class="parser-copy">
                  <strong>{{ t('app.toolbar.dataSection') }}</strong>
                  <span>{{ activeParserDescription }}</span>
                </div>
                <div class="input-group">
                  <span class="input-label">{{ t('app.toolbar.parseMethod') }}</span>
                  <el-cascader
                    v-model="sourceFormat"
                    :options="formatOptions"
                    :props="parserCascaderProps"
                    :show-all-levels="false"
                    :aria-label="t('app.toolbar.parseMethod')"
                    :class="['parser-select', { 'parser-select-flash': parserFlash }]"
                    popper-class="parser-select-dropdown"
                  />
                  <small
                    v-if="sourceFormat === 'auto'"
                    :class="['format-detected', formatDetectionTone]"
                    :title="formatDetectionLabel"
                    >{{ formatDetectionLabel }}</small
                  >
                </div>
                <div v-if="sourceFormat === 'regex'" class="regex-parser-config">
                  <div class="input-group">
                    <span class="input-label">{{ t('app.toolbar.regexPattern') }}</span>
                    <el-input
                      v-model="sourceRegexPattern"
                      type="textarea"
                      :rows="3"
                      resize="vertical"
                      :placeholder="t('app.toolbar.regexPatternPlaceholder')"
                      :aria-label="t('app.toolbar.regexPattern')"
                    />
                  </div>
                  <small :class="{ invalid: regexPatternError }">
                    {{ regexPatternError || t('app.toolbar.regexPatternHint') }}
                  </small>
                </div>
              </div>
            </div>
          </el-tab-pane>

          <el-tab-pane :label="t('app.toolbar.networkTab')" name="network">
            <template #label>
              <span class="source-tab-label">
                <el-icon><Monitor /></el-icon>
                <span class="source-tab-copy">
                  <strong
                    ><span class="tab-name-full">{{ t('app.toolbar.networkTab') }}</span
                    ><span class="tab-name-compact">{{
                      t('app.toolbar.networkTabShort')
                    }}</span></strong
                  >
                  <small>TCP / UDP</small>
                </span>
              </span>
            </template>
            <div class="source-panel-heading">
              <strong>{{ t('app.toolbar.networkSource') }}</strong>
              <span>{{ t('app.toolbar.networkSourceDesc') }}</span>
            </div>
            <div class="source-config-card network-config-card">
              <div class="input-group">
                <span class="input-label">{{ t('app.toolbar.networkProtocol') }}</span>
                <el-select v-model="networkProtocol" :teleported="false">
                  <el-option label="TCP" value="tcp" />
                  <el-option label="UDP" value="udp" />
                </el-select>
              </div>
              <div class="input-group">
                <span class="input-label">{{
                  t(networkProtocol === 'tcp' ? 'app.toolbar.remoteAddr' : 'app.toolbar.listenAddr')
                }}</span>
                <el-input
                  v-model="networkIp"
                  :placeholder="networkProtocol === 'tcp' ? '127.0.0.1' : '0.0.0.0'"
                />
              </div>
              <div class="input-group">
                <span class="input-label">{{ t('app.toolbar.networkPort') }}</span>
                <el-input
                  v-model="networkPortText"
                  inputmode="numeric"
                  maxlength="5"
                  :placeholder="t('app.toolbar.networkPortPlaceholder')"
                />
              </div>
              <div class="input-group">
                <span class="input-label">{{ t('app.toolbar.networkLoop') }}</span>
                <el-switch v-model="networkLoop" :aria-label="t('app.toolbar.networkLoop')" />
              </div>
              <div class="parser-card">
                <div class="parser-copy">
                  <strong>{{ t('app.toolbar.dataSection') }}</strong>
                  <span>{{ activeParserDescription }}</span>
                </div>
                <div class="input-group">
                  <span class="input-label">{{ t('app.toolbar.parseMethod') }}</span>
                  <el-cascader
                    v-model="sourceFormat"
                    :options="formatOptions"
                    :props="parserCascaderProps"
                    :show-all-levels="false"
                    :aria-label="t('app.toolbar.parseMethod')"
                    :class="['parser-select', { 'parser-select-flash': parserFlash }]"
                    popper-class="parser-select-dropdown"
                  />
                  <small
                    v-if="sourceFormat === 'auto'"
                    :class="['format-detected', formatDetectionTone]"
                    :title="formatDetectionLabel"
                    >{{ formatDetectionLabel }}</small
                  >
                </div>
                <div v-if="sourceFormat === 'regex'" class="regex-parser-config">
                  <div class="input-group">
                    <span class="input-label">{{ t('app.toolbar.regexPattern') }}</span>
                    <el-input
                      v-model="sourceRegexPattern"
                      type="textarea"
                      :rows="3"
                      resize="vertical"
                      :placeholder="t('app.toolbar.regexPatternPlaceholder')"
                      :aria-label="t('app.toolbar.regexPattern')"
                    />
                  </div>
                  <small :class="{ invalid: regexPatternError }">
                    {{ regexPatternError || t('app.toolbar.regexPatternHint') }}
                  </small>
                </div>
              </div>
            </div>
          </el-tab-pane>
        </el-tabs>
      </el-tab-pane>
      <el-tab-pane :label="t('app.injection.tab')" name="injection">
        <DataInjectionPanel ref="injectionPanelRef" :tab-position="inputTabPosition" />
      </el-tab-pane>
      <el-tab-pane :label="t('app.toolbar.appConnections')" name="connections">
        <div
          v-if="appConnectionItems.length > 0"
          class="app-connections-grid app-connections-tab-grid"
        >
          <div
            v-for="item in appConnectionItems"
            :key="item.id"
            class="app-connection-card"
            :class="`is-${item.status}`"
          >
            <div class="app-connection-card-head">
              <span class="app-connection-dot" :class="`is-${item.status}`"></span>
              <span class="app-connection-label">{{ item.label }}</span>
              <span class="app-connection-proto">{{ item.proto }}</span>
            </div>
            <span class="app-connection-endpoint">{{ item.endpoint }}</span>
            <p v-if="item.error" class="app-connection-error" role="alert">{{ item.error }}</p>
            <div class="app-connection-foot">
              <span v-if="item.note" class="app-connection-note">{{ item.note }}</span>
              <button
                v-if="item.configAction"
                type="button"
                class="app-connection-action"
                :disabled="item.busy"
                @click="item.configAction()"
              >
                {{ item.configActionLabel }}
              </button>
              <button
                v-if="item.action"
                type="button"
                class="app-connection-action"
                :disabled="item.busy"
                :aria-busy="item.busy"
                @click="item.action()"
              >
                {{ item.actionLabel }}
              </button>
            </div>
          </div>
        </div>
        <div v-else class="app-connections-empty">{{ t('app.toolbar.appConnEmpty') }}</div>
      </el-tab-pane>
    </el-tabs>
    <template #footer>
      <el-button @click="showInputDialog = false">{{ t('app.cancel') }}</el-button>
      <el-button
        v-if="inputMainTab !== 'connections'"
        type="primary"
        :loading="fileInputLoading"
        :disabled="inputMainTab === 'injection' && !injectionPanelRef?.desktop"
        @click="submitInputDialog"
        >{{ inputSubmitLabel }}</el-button
      >
    </template>
  </el-dialog>
  <el-dialog
    v-if="hasCameraSshConfig"
    v-model="cameraSshDialogVisible"
    :title="t('common.camera.sshTitle')"
    class="app-dialog camera-ssh-dialog"
    width="min(520px, calc(100vw - 32px))"
    :close-on-click-modal="true"
    :close-on-press-escape="true"
    :append-to-body="true"
    :z-index="9000"
    align-center
  >
    <div class="camera-ssh-config">
      <p class="camera-ssh-config-hint">{{ t('app.toolbar.appConnSshConfigHint') }}</p>
      <div class="camera-ssh-config-grid">
        <label>
          <span>{{ t('common.camera.calibration.sshHost') }}</span>
          <el-input
            v-model="cameraSshAccess.host"
            :disabled="cameraSshConnecting || cameraSshPasswordLoading"
            :aria-label="t('common.camera.calibration.sshHost')"
          />
        </label>
        <label>
          <span>{{ t('common.camera.calibration.sshPort') }}</span>
          <el-input-number
            v-model="cameraSshAccess.port"
            :disabled="cameraSshConnecting || cameraSshPasswordLoading"
            :min="1"
            :max="65535"
            :precision="0"
            controls-position="right"
            :aria-label="t('common.camera.calibration.sshPort')"
          />
        </label>
        <label>
          <span>{{ t('common.camera.calibration.sshUsername') }}</span>
          <el-input
            v-model="cameraSshAccess.username"
            :disabled="cameraSshConnecting || cameraSshPasswordLoading"
            :aria-label="t('common.camera.calibration.sshUsername')"
          />
        </label>
        <label>
          <span>{{ t('common.camera.calibration.sshPassword') }}</span>
          <el-input
            v-model="cameraSshAccess.password"
            :type="showCameraSshPassword ? 'text' : 'password'"
            :disabled="cameraSshConnecting || cameraSshPasswordLoading"
            autocomplete="off"
            :aria-label="t('common.camera.calibration.sshPassword')"
            :placeholder="
              cameraSshAccess.hasPassword
                ? t('common.camera.calibration.sshPasswordSaved')
                : t('common.camera.calibration.sshPassword')
            "
          >
            <template #suffix>
              <button
                type="button"
                class="camera-ssh-password-toggle"
                :aria-pressed="showCameraSshPassword"
                :aria-label="
                  t(
                    showCameraSshPassword
                      ? 'app.toolbar.appConnHidePassword'
                      : 'app.toolbar.appConnShowPassword',
                  )
                "
                @click="showCameraSshPassword = !showCameraSshPassword"
              >
                <el-icon aria-hidden="true">
                  <Hide v-if="showCameraSshPassword" />
                  <View v-else />
                </el-icon>
              </button>
            </template>
          </el-input>
        </label>
      </div>
      <p v-if="cameraSshError" class="app-connection-error" role="alert">{{ cameraSshError }}</p>
    </div>
    <template #footer>
      <el-button @click="cameraSshDialogVisible = false">{{ t('app.cancel') }}</el-button>
      <el-button
        type="primary"
        :loading="cameraSshConnecting"
        :disabled="cameraSshPasswordLoading"
        @click="connectCameraSsh"
      >
        {{
          t(cameraSshConnecting ? 'app.toolbar.appConnConnecting' : 'app.toolbar.appConnConnect')
        }}
      </el-button>
    </template>
  </el-dialog>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, inject, nextTick, type Ref } from 'vue'
import { toolBarIcon } from '@/settings/icons'
import {
  getWindowButtonList,
  getLayoutList,
  getIoList,
  handleIo,
} from '@/composables/useToolsManager'
import { showStatusBar, toolbarPosition } from '@/composables/useStatusManager'

import emitter from '@/hooks/useMitt'
import { ElMessage } from '@/components/appMessage'
import {
  ElDialog,
  ElTabs,
  ElTabPane,
  ElButton,
  ElSelect,
  ElOption,
  ElCascader,
  ElInput,
  ElInputNumber,
  ElSwitch,
  ElCheckbox,
  ElIcon,
} from 'element-plus'
import {
  Connection,
  Download,
  Film,
  FolderOpened,
  Hide,
  Monitor,
  Refresh,
  View,
} from '@element-plus/icons-vue'
import { useApplicationSelector } from '@/composables/useApplicationSelector'
import { getPanelIconComponent } from '@/settings/panelIcons'
import { textDataParserOptions, dataFormatOptions } from '@/composables/useDataSourceManager'
import { FORMAT_LABELS } from '@/core/data/DataFormat'
import { useFileTimeline } from '@/composables/useFileTimeline'
import { useGnssSolverSession } from '@/composables/useGnssSolverSession'
import FileTimelineControl from '@/components/FileTimelineControl.vue'
import LidarTimelineControl from '@/components/LidarTimelineControl.vue'
import MixedGnssControl from './MixedGnssControl.vue'
import GnssRawLoadingControl from '@/components/GnssRawLoadingControl.vue'
import DataInjectionPanel from '@/components/DataInjectionPanel.vue'
import { useGnssRaw } from '@/composables/useGnssRaw'
import { useAppConnections } from '@/composables/useAppConnections'
import { useMcapPlayer } from '@/composables/useMcapPlayer'
import { RecentInputFiles } from '@/core/file/RecentInputFiles'
import { JsonStorage } from '@/core/storage/JsonStorage'
import { createRecordRegex } from '@/core/data/TextRecordParser'
import { t } from '@/i18n'

const ipcRenderer = window.ipcRenderer
// 工具栏停靠位置：使用 useStatusManager 提供的全局共享引用，
// 既与 Dashboard 保持单一数据源，也能在隐藏/重新显示（组件重载）后保持位置，
// 并由布局持久化层跨重启恢复。
const position = toolbarPosition
const { currentApplication, currentApplicationId, currentWindows } = useApplicationSelector()
const deviceTimeline = useFileTimeline()
const solverSession = useGnssSolverSession()
const isSolverWorkspace = computed(
  () =>
    currentApplication.value?.id === 'gnsslib' ||
    (currentApplication.value?.windowIds.includes('gnsslib-solver') ?? false),
)
const workspaceTimeline = computed(() =>
  isSolverWorkspace.value ? solverSession.display.timeline : deviceTimeline,
)
// 时间轴控件可见性：GNSS 时间轴之外，文本样本时钟回放（flow/motor/plot/raw-messages）也用同一条时间轴
const TIMELINE_FUNC_MODES = new Set(['gnss', 'flow', 'motor'])
const TIMELINE_WINDOW_IDS = new Set(['plot', 'raw-messages'])
const fileTimelineActive = computed(
  () =>
    workspaceTimeline.value.active.value &&
    (isSolverWorkspace.value ||
      currentWindows.value.some(
        (windowDefinition) =>
          TIMELINE_FUNC_MODES.has(windowDefinition.funcMode) ||
          TIMELINE_WINDOW_IDS.has(windowDefinition.id),
      )),
)

// 文件输入中的 MCAP 回放与最近文件（覆盖所有支持的输入类型）。
const mcapPlayer = useMcapPlayer()
const lidarTimelineActive = computed(
  () =>
    mcapPlayer.status.value === 'ready' &&
    currentWindows.value.some((windowDefinition) => windowDefinition.catalogGroup === 'lidar'),
)

// GNSS-Raw 解码加载指示：全局瞬态（后台解码期间任何应用下都应可见），不按窗口门控。
const gnssRaw = useGnssRaw()
const gnssRawLoading = computed(() => gnssRaw.status.value === 'loading')
const recentInputFilesStore = new RecentInputFiles(new JsonStorage(localStorage))
const recentInputFiles = ref(recentInputFilesStore.list())
function formatMcapSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '-'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MiB`
}

const deviceToggleHidden = computed(
  () => activeTab.value === 'file' && fileIsMcap.value && showInputDialog.value,
)
const viewportWidth = ref(window.innerWidth)
const inputTabPosition = computed(() => (viewportWidth.value <= 560 ? 'top' : 'left'))
const updateViewportWidth = () => {
  viewportWidth.value = window.innerWidth
}
const showSaveButton = ref(false)

// 数据格式级联：emitPath=false 使 v-model 直接得到叶子值（与 sourceParser 类型一致），
// hover 展开二级菜单
const parserCascaderProps = { emitPath: false, expandTrigger: 'hover' } as const

// 数据格式配置短暂高亮（由消息窗口解析徽标点击触发）
const parserFlash = ref(false)
let parserFlashTimer: ReturnType<typeof setTimeout> | null = null
let parserFlashResetTimer: ReturnType<typeof setTimeout> | null = null

const flashParserConfig = () => {
  if (parserFlashTimer) clearTimeout(parserFlashTimer)
  if (parserFlashResetTimer) clearTimeout(parserFlashResetTimer)
  parserFlash.value = false
  // 等待 el-dialog 渲染完成后再高亮
  parserFlashResetTimer = setTimeout(() => {
    parserFlash.value = true
    parserFlashTimer = setTimeout(() => {
      parserFlash.value = false
    }, 2200)
  }, 250)
}
import { useDevice } from '@/hooks/useDevice'

const deviceInstance = useDevice()
const deviceConnected = deviceInstance.deviceConnected
const deviceConnecting = deviceInstance.deviceConnecting
const fileInputActive = computed(() => deviceInstance.globalDevice.value.type === 'file')

// 从useDevice获取对话框相关状态和方法
const {
  showInputDialog,
  activeTab,
  serialPort,
  serialBaudRate,
  serialDataBits,
  serialStopBits,
  serialParity,
  serialRts,
  serialDtr,
  serialAdvanced,
  selectTargetFile,
  selectFilePath,
  filePath,
  fileIsMcap,
  fileIsRtcmSpp,
  rtcmSppCaptureTime,
  fileInputLoading,
  selectedFileCount,
  fileIsMcapPartSlice,
  fileTimeTag,
  fileReplaySpeed,
  fileStartOffset,
  fileSampleInterval,
  filePositionBytes,
  networkIp,
  networkPort,
  networkProtocol,
  networkLoop,
  sourceFormat,
  sourceDetectedFormat,
  sourceFormatAttempted,
  sourceRegexPattern,
  serialPorts,
  baudRates,
  dataBits,
  stopBits,
  parities,
  inputDialog,
  searchSerialPorts,
  handleInputSubmit,
  logRecordingActive,
  logRecordingPath,
  toggleLogRecording,
} = deviceInstance
watch([showInputDialog, mcapPlayer.status], () => {
  recentInputFiles.value = recentInputFilesStore.list()
})
const serialPortsRefreshing = ref(false)

async function refreshSerialPorts(): Promise<void> {
  if (serialPortsRefreshing.value) return
  serialPortsRefreshing.value = true
  const startedAt = performance.now()
  try {
    await searchSerialPorts()
  } finally {
    const remaining = Math.max(0, 420 - (performance.now() - startedAt))
    if (remaining) await new Promise((resolve) => window.setTimeout(resolve, remaining))
    serialPortsRefreshing.value = false
  }
}

const replaySpeedOptions = [0.1, 0.2, 0.5, 1, 2, 5, 10]

const replaySpeedSelectionOptions = [0, ...replaySpeedOptions]

const replaySpeedSelection = computed<number>({
  get: () => (fileTimeTag.value ? fileReplaySpeed.value : 0),
  set: (value: number) => {
    if (value === 0) {
      fileTimeTag.value = false
    } else {
      fileTimeTag.value = true
      fileReplaySpeed.value = value
    }
  },
})

/** 时间轴控制条的速度下拉与数据接入弹框共用 replaySpeedSelection 状态 */
function applyTimelineSpeed(value: number): void {
  replaySpeedSelection.value = value
}

function applyWorkspaceTimelineSpeed(value: number): void {
  if (isSolverWorkspace.value) solverSession.setPlaybackSpeed(value)
  else applyTimelineSpeed(value)
}

const formatOptions = computed(() => dataFormatOptions(activeTab.value))
const formatDetectionLabel = computed(() =>
  sourceDetectedFormat.value
    ? t(
        sourceDetectedFormat.value.disabled
          ? 'data.formatDisabled'
          : sourceDetectedFormat.value.candidate
            ? 'data.formatCandidate'
            : 'data.formatDetected',
        { format: FORMAT_LABELS[sourceDetectedFormat.value.format] },
      )
    : t(sourceFormatAttempted.value ? 'data.formatUnknown' : 'data.formatPending'),
)
const formatDetectionTone = computed(() => {
  const result = sourceDetectedFormat.value
  if (result?.disabled) return 'is-disabled'
  if (result?.candidate) return 'is-candidate'
  if (result) return 'is-success'
  return sourceFormatAttempted.value ? 'is-unknown' : 'is-pending'
})
const activeParserDescription = computed(() =>
  sourceFormat.value === 'auto'
    ? t('data.formatAutoDesc')
    : (textDataParserOptions.find((option) => option.value === sourceFormat.value)?.description ??
      FORMAT_LABELS[sourceFormat.value]),
)
const regexPatternError = computed(() => {
  if (sourceFormat.value !== 'regex') return ''
  try {
    createRecordRegex(sourceRegexPattern.value)
    return ''
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
})
const inputSubmitLabel = computed(() =>
  inputMainTab.value === 'injection'
    ? t(
        injectionPanelRef.value?.active || injectionPanelRef.value?.starting
          ? 'app.injection.stop'
          : 'app.injection.start',
      )
    : t('app.confirm'),
)

watch(networkProtocol, (protocol) => {
  if (protocol === 'udp' && networkIp.value === '127.0.0.1') networkIp.value = '0.0.0.0'
  if (protocol === 'tcp' && networkIp.value === '0.0.0.0') networkIp.value = '127.0.0.1'
})

const networkPortText = computed({
  get: () => (networkPort.value === undefined ? '' : String(networkPort.value)),
  set: (value: string) => {
    const digits = value.replace(/\D/g, '').slice(0, 5)
    if (!digits) {
      networkPort.value = undefined
      return
    }

    const port = Number(digits)
    networkPort.value = port > 65535 ? 65535 : port
  },
})

// ---- 应用连接总览: 按当前应用组件派生数据通道状态（useAppConnections） ----
// 数据源 A、数据注入 B、应用连接 C 各自配置；B 的确认按钮不会提交 A 的设置。
const inputMainTab = ref<'config' | 'injection' | 'connections'>('config')
const injectionPanelRef = ref<InstanceType<typeof DataInjectionPanel> | null>(null)
const submitInputDialog = () => {
  if (inputMainTab.value === 'injection') {
    const panel = injectionPanelRef.value
    if (panel?.active || panel?.starting) void panel.stop()
    else void panel?.start()
  } else void handleInputSubmit()
}
const {
  items: appConnectionItems,
  cameraAccess: cameraSshAccess,
  cameraSshConfigVisible: cameraSshDialogVisible,
  cameraSshConnecting,
  cameraSshPasswordLoading,
  cameraSshError,
  connect: connectCameraSshObservation,
  refresh: refreshAppConnections,
} = useAppConnections({
  gotoTab: (tab) => {
    inputMainTab.value = 'config'
    activeTab.value = tab
  },
})
const hasCameraSshConfig = computed(() =>
  appConnectionItems.value.some((item) => item.id === 'camera-ssh-measure'),
)
const showCameraSshPassword = ref(false)
watch(cameraSshDialogVisible, (visible) => {
  if (visible) showCameraSshPassword.value = false
  else cameraSshAccess.value.password = ''
})

async function connectCameraSsh() {
  const connected = await connectCameraSshObservation(cameraSshAccess.value.host)
  if (connected) {
    cameraSshDialogVisible.value = false
  }
}

const handleDeviceConnected = () => {
  if (fileInputActive.value) return
  if (deviceConnecting.value === true) {
    // 连接中点击开关: 终止当前正在进行的连接尝试
    if (deviceInstance.globalDevice.value.type === 'network') deviceInstance.cancelNetworkConnect()
    else void deviceInstance.closeCurrDevice().catch(showDeviceCloseError)
    return
  }
  if (deviceConnected.value === true) {
    void deviceInstance.closeCurrDevice().catch(showDeviceCloseError)
  } else {
    if (deviceInstance.globalDevice.value.connected === null) {
      // 如果没有设备配置，打开输入对话框
      showInputDialog.value = true
      searchSerialPorts(true)
    } else {
      deviceInstance.openCurrDevice()
    }
  }
}

function showDeviceCloseError(error: unknown): void {
  ElMessage.error(error instanceof Error ? error.message : String(error))
}

watch(showInputDialog, (open) => {
  if (open) {
    if (inputMainTab.value !== 'connections') inputMainTab.value = 'config'
    void refreshAppConnections()
  }
})

watch(inputMainTab, (tab) => {
  if (tab === 'connections' && showInputDialog.value) void refreshAppConnections()
})

watch([showInputDialog, inputMainTab], ([open, tab], _previous, onCleanup) => {
  if (!open || tab !== 'connections') return
  const timer = window.setInterval(() => void refreshAppConnections(), 3000)
  onCleanup(() => window.clearInterval(timer))
})

const handleList = computed(() => getWindowButtonList(currentApplication.value?.windowIds ?? []))

// 使用computed属性替代原来的reactive数组
const layoutList = computed(() => getLayoutList(position.value))
const ioList = computed(() => getIoList(position.value))

watch(currentApplicationId, (newApplicationId, oldApplicationId) => {
  if (newApplicationId === oldApplicationId) return

  showSaveButton.value = false
  ipcRenderer?.send('console-to-node', ['watch:application', newApplicationId])
})

// 扩展事件定义
const emit = defineEmits<{
  action: [action: string]
  positionChange: [position: 'top' | 'right' | 'bottom' | 'left']
}>()

const isDragging = ref(false)
const dragOffset = ref({ x: 0, y: 0 })
const toolbarRect = ref({ x: 0, y: 0 })
const activeDockZone = ref<'top' | 'right' | 'bottom' | 'left' | null>(null)
const toolbarSize = 40

const getHeaderHeight = () => {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--app-header-height')
  return Number.parseFloat(value) || 0
}

const toolbarStyle = computed(() => {
  return {
    left: `${toolbarRect.value.x}px`,
    top: `${toolbarRect.value.y}px`,
  }
})

// 新增：根据dock-zone类型返回样式
const getDockZoneStyle = (zone: 'top' | 'right' | 'bottom' | 'left') => {
  const windowWidth = window.innerWidth
  const windowHeight = window.innerHeight
  const headerHeight = getHeaderHeight()

  switch (zone) {
    case 'top':
      return {
        top: `${headerHeight}px`,
        left: '0px',
        width: `${windowWidth}px`,
        height: `${toolbarSize}px`,
      }
    case 'right':
      // 当statusbar在右边时，dock-zone应该避开statusbar
      // const rightOffset = statusbarPosition?.value === 'right' ? statusbarWidth : 0
      return {
        top: `${headerHeight}px`,
        // left: `${windowWidth - dockWidth - rightOffset}px`,
        left: `${windowWidth - toolbarSize}px`,
        width: `${toolbarSize}px`,
        height: `${windowHeight - headerHeight}px`,
      }
    case 'bottom':
      return {
        top: `${windowHeight - toolbarSize}px`,
        left: '0px',
        width: `${windowWidth}px`,
        height: `${toolbarSize}px`,
      }
    case 'left':
      // 当statusbar在左边时，dock-zone应该避开statusbar
      // const leftOffset = statusbarPosition?.value === 'left' ? statusbarWidth : 0
      return {
        top: `${headerHeight}px`,
        // left: `${leftOffset}px`,
        left: `0px`,
        width: `${toolbarSize}px`,
        height: `${windowHeight - headerHeight}px`,
      }
    default:
      return {}
  }
}

// 在变量声明区域添加
const originalState = ref({
  x: 0,
  y: 0,
  position: 'top' as const,
})

// 修改startDrag函数
const startDrag = (event: MouseEvent) => {
  const handle = (event.target as HTMLElement).closest('.toolbar-handle')
  if (!handle) return

  isDragging.value = true
  activeDockZone.value = null

  // 保存拖动前的状态
  originalState.value = {
    x: toolbarRect.value.x,
    y: toolbarRect.value.y,
    position: position.value as typeof originalState.value.position,
  }

  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect()
  dragOffset.value = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  }

  document.addEventListener('mousemove', handleDrag)
  document.addEventListener('mouseup', stopDrag)
}

const stopDrag = () => {
  if (!isDragging.value) return

  isDragging.value = false

  const threshold = 50
  const windowWidth = window.innerWidth
  const windowHeight = window.innerHeight
  const headerHeight = getHeaderHeight()
  const x = toolbarRect.value.x
  const y = toolbarRect.value.y

  let shouldSnap = false
  let finalPosition = position.value

  // 计算最近的边缘
  const distances = [
    { zone: 'top' as const, distance: Math.abs(y - headerHeight) },
    { zone: 'bottom' as const, distance: Math.abs(windowHeight - y - toolbarSize) },
    { zone: 'left' as const, distance: Math.abs(x) },
    { zone: 'right' as const, distance: Math.abs(windowWidth - x - toolbarSize) },
  ]

  let minDistance = Infinity
  distances.forEach(({ zone, distance }) => {
    if (distance < threshold && distance < minDistance) {
      minDistance = distance
      finalPosition = zone
      shouldSnap = true
    }
  })

  if (shouldSnap) {
    // 吸附到边缘
    position.value = finalPosition
    emit('positionChange', finalPosition)
    snapToEdge()
  } else {
    // 恢复到拖动前的状态
    toolbarRect.value = {
      x: originalState.value.x,
      y: originalState.value.y,
    }
    position.value = originalState.value.position
    emit('positionChange', originalState.value.position)
  }

  activeDockZone.value = null
  document.removeEventListener('mousemove', handleDrag)
  document.removeEventListener('mouseup', stopDrag)
}

const handleDrag = (event: MouseEvent) => {
  if (!isDragging.value) return

  const x = event.clientX - dragOffset.value.x
  const y = event.clientY - dragOffset.value.y

  // 只更新临时位置，不改变实际位置
  toolbarRect.value = { x, y }

  // 简化的边缘检测，只用于高亮显示
  const threshold = 50
  const windowWidth = window.innerWidth
  const windowHeight = window.innerHeight
  const headerHeight = getHeaderHeight()

  let nearestZone: 'top' | 'right' | 'bottom' | 'left' | null = null
  let minDistance = Infinity

  const distances = [
    { zone: 'top', distance: Math.abs(y - headerHeight) },
    { zone: 'bottom', distance: Math.abs(windowHeight - y - toolbarSize) },
    { zone: 'left', distance: Math.abs(x) },
    { zone: 'right', distance: Math.abs(windowWidth - x - toolbarSize) },
  ]

  distances.forEach(({ zone, distance }) => {
    if (distance < threshold && distance < minDistance) {
      minDistance = distance
      nearestZone = zone as 'top' | 'right' | 'bottom' | 'left'
    }
  })

  activeDockZone.value = nearestZone
  // 注意：这里不再调用emit('positionChange')和实时更新position
}

const handleAction = (action: string) => {
  emitter.emit(action)
}

const handleExportConfiguration = () => {
  emitter.emit('export-configuration')
}

const dataInputNoDragSelector = [
  '.data-input-overlay',
  '.data-input-overlay *',
  '.data-input-dialog',
  '.data-input-dialog *',
  '.el-popper',
  '.el-select-dropdown',
  '.el-select-dropdown *',
].join(',')

let dataInputMutationObserver: MutationObserver | undefined
let lastPointerInput: HTMLInputElement | HTMLTextAreaElement | undefined
let lastPointerInputUntil = 0

function forceNoDragOnDataInputDialog() {
  document.body.style.setProperty('-webkit-app-region', 'no-drag', 'important')
  document.querySelectorAll<HTMLElement>(dataInputNoDragSelector).forEach((element) => {
    element.style.setProperty('-webkit-app-region', 'no-drag', 'important')
  })
  document
    .querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      '.data-input-dialog input, .data-input-dialog textarea, .data-input-dialog .el-input__inner',
    )
    .forEach((element) => {
      element.spellcheck = false
      element.style.setProperty('pointer-events', 'auto', 'important')
      element.style.setProperty('user-select', 'text', 'important')
      element.style.setProperty('-webkit-user-select', 'text', 'important')
    })
}

function resolveDialogTextInput(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return undefined
  if (!target.closest('.data-input-dialog')) return undefined
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return target

  return (
    target
      .closest('.el-input')
      ?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea') ?? undefined
  )
}

function restorePointerInputFocus() {
  const input = lastPointerInput
  if (!input || Date.now() > lastPointerInputUntil || !document.contains(input)) return
  if (document.activeElement !== input) input.focus({ preventScroll: true })
}

function handleDataInputPointer(event: Event) {
  if (!showInputDialog.value) return
  forceNoDragOnDataInputDialog()

  const input = resolveDialogTextInput(event.target)
  if (!input) {
    lastPointerInput = undefined
    lastPointerInputUntil = 0
    return
  }

  lastPointerInput = input
  lastPointerInputUntil = Date.now() + 300
  requestAnimationFrame(restorePointerInputFocus)
  window.setTimeout(restorePointerInputFocus, 0)
  window.setTimeout(restorePointerInputFocus, 60)
  window.setTimeout(restorePointerInputFocus, 160)
}

watch(showInputDialog, async (visible) => {
  if (!visible) {
    dataInputMutationObserver?.disconnect()
    dataInputMutationObserver = undefined
    lastPointerInput = undefined
    lastPointerInputUntil = 0
    return
  }

  await nextTick()
  forceNoDragOnDataInputDialog()
  dataInputMutationObserver?.disconnect()
  dataInputMutationObserver = new MutationObserver(forceNoDragOnDataInputDialog)
  dataInputMutationObserver.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['class', 'style'],
  })
})

// 修改handleLayout函数
const handleLayout = (action: string) => {
  switch (action) {
    case 'save':
      showSaveButton.value = false
      emitter.emit('save')
      break
    case 'auto':
      emitter.emit('auto')
      break
    case 'reset':
      showStatusBar.value = true
      emitter.emit('reset')
      break
  }
}

// 注入状态栏位置信息
const statusbarPosition = inject<Ref<'left' | 'right'>>('statusbarPosition')
const statusbarSize = inject<Ref<{ width: number; height: number }>>('statusbarSize')

const snapToEdge = () => {
  const windowWidth = window.innerWidth
  const windowHeight = window.innerHeight
  const headerHeight = getHeaderHeight()

  switch (position.value) {
    case 'top':
      toolbarRect.value = { x: 0, y: headerHeight }
      break
    case 'right':
      // 当ToolBar在右边时，紧贴屏幕右边缘
      toolbarRect.value = { x: windowWidth - toolbarSize, y: headerHeight }
      break
    case 'bottom':
      toolbarRect.value = { x: 0, y: windowHeight - toolbarSize }
      break
    case 'left':
      // 当ToolBar在左边时，紧贴屏幕左边缘
      toolbarRect.value = { x: 0, y: headerHeight }
      break
  }

  emit('positionChange', position.value)
}

function handleDeviceEvent(event: KeyboardEvent) {
  // 处理Ctrl+F快捷键 - 打开搜索框
  if ((event.ctrlKey || event.metaKey) && event.key === 'd') {
    event.preventDefault()
    event.stopPropagation()
    handleDeviceConnected()
  }
}

function handleInputDialogEscape(event: KeyboardEvent) {
  if (event.key !== 'Escape' || !showInputDialog.value) return
  event.preventDefault()
  showInputDialog.value = false
}

function handleInputEvent(request?: unknown) {
  const openConnections =
    typeof request === 'object' &&
    request !== null &&
    'tab' in request &&
    (request as { tab?: unknown }).tab === 'connections'
  inputMainTab.value = openConnections ? 'connections' : 'config'
  inputDialog(request)
}

onMounted(() => {
  searchSerialPorts(true)
  emitter.on('input-event', handleInputEvent)
  emitter.on('highlight-parser-format', flashParserConfig)
  document.addEventListener('pointerdown', handleDataInputPointer, true)
  document.addEventListener('mousedown', handleDataInputPointer, true)
  document.addEventListener('click', handleDataInputPointer, true)
  document.addEventListener('focusout', restorePointerInputFocus, true)

  snapToEdge()
  window.addEventListener('resize', snapToEdge)
  window.addEventListener('resize', updateViewportWidth)
  window.addEventListener('keyup', handleDeviceEvent)
  window.addEventListener('keydown', handleInputDialogEscape, { capture: true })

  // 监听状态栏位置变化
  watch(
    [statusbarPosition, statusbarSize],
    () => {
      snapToEdge()
    },
    { immediate: true },
  )

  // 监听停靠位置变化（如跨重启恢复、重置布局），重新吸附到对应边缘
  watch(position, () => {
    snapToEdge()
  })

  // 添加布局更改监听
  emitter.on('layout-changed', () => {
    showSaveButton.value = true
  })
})

onUnmounted(() => {
  dataInputMutationObserver?.disconnect()
  document.removeEventListener('mousemove', handleDrag)
  document.removeEventListener('mouseup', stopDrag)
  document.removeEventListener('pointerdown', handleDataInputPointer, true)
  document.removeEventListener('mousedown', handleDataInputPointer, true)
  document.removeEventListener('click', handleDataInputPointer, true)
  document.removeEventListener('focusout', restorePointerInputFocus, true)
  window.removeEventListener('resize', snapToEdge)
  window.removeEventListener('resize', updateViewportWidth)
  window.removeEventListener('keyup', handleDeviceEvent)
  window.removeEventListener('keydown', handleInputDialogEscape, { capture: true })

  // 移除布局更改监听
  emitter.off('layout-changed')
  emitter.off('highlight-parser-format', flashParserConfig)
  if (parserFlashTimer) clearTimeout(parserFlashTimer)
  if (parserFlashResetTimer) clearTimeout(parserFlashResetTimer)
})
</script>

<style scoped>
.toolbar {
  position: fixed;
  box-sizing: border-box;
  color: var(--app-text-secondary);
  background: var(--app-surface);
  display: flex;
  align-items: center;
  border: 1px solid var(--app-border);
  box-shadow: 0 2px 10px var(--app-shadow);
  z-index: 1000;
  transition: none;
  padding: 0;
  margin: 0;
  user-select: none; /* 现代浏览器 */
  -webkit-user-select: none; /* Safari */
  -moz-user-select: none; /* Firefox */
  -ms-user-select: none; /* IE11/Edge 旧版 */
}

.toolbar-top {
  top: var(--app-header-height, 0px);
  left: 0;
  width: 100%;
  height: 40px;
  transform: none;
  border-radius: 0;
  border-width: 0 0 1px;
  flex-direction: row;
  padding: 0;
  margin: 0;
}

.toolbar-bottom {
  bottom: 0;
  left: 0;
  width: 100%;
  height: 40px;
  transform: none;
  border-radius: 0;
  border-width: 1px 0 0;
  flex-direction: row;
  padding: 0;
  margin: 0;
}

.toolbar-left {
  top: var(--app-header-height, 0px);
  left: 0;
  width: 40px;
  height: calc(100vh - var(--app-header-height, 0px));
  transform: none;
  border-radius: 0;
  border-width: 0 1px 0 0;
  flex-direction: column;
  padding: 0;
  margin: 0;
}

.toolbar-right {
  top: var(--app-header-height, 0px);
  right: 0;
  width: 40px;
  height: calc(100vh - var(--app-header-height, 0px));
  transform: none;
  border-radius: 0;
  border-width: 0 0 0 1px;
  flex-direction: column;
  padding: 0;
  margin: 0;
}

.toolbar-handle {
  color: var(--app-text-muted);
  cursor: grab;
  padding: 4px;
  margin: 8px 4px;
  opacity: 0.7;
  transition: opacity 0.2s;
}

.toolbar-handle:hover {
  opacity: 1;
}

.toolbar-left .toolbar-handle,
.toolbar-right .toolbar-handle {
  display: grid;
  flex: none;
  place-items: center;
  width: 32px;
  height: 32px;
  margin: 4px 0 6px;
  padding: 0;
  transform: rotate(90deg);
}

.toolbar-content {
  display: flex;
  min-width: 0;
  gap: var(--ui-space-xs);
  font-size: 12px;
  font-family: inherit;
  align-items: center;
}

.toolbar-top .toolbar-content,
.toolbar-bottom .toolbar-content {
  flex: 1;
  overflow-x: auto;
  scrollbar-width: none;
}

.toolbar-top .toolbar-content::-webkit-scrollbar,
.toolbar-bottom .toolbar-content::-webkit-scrollbar {
  display: none;
}

.toolbar-left .toolbar-content,
.toolbar-right .toolbar-content {
  width: 100%;
  flex-direction: column;
  align-items: center;
  overflow-x: hidden;
  overflow-y: auto;
  scrollbar-width: none;
}

.toolbar-left .toolbar-content::-webkit-scrollbar,
.toolbar-right .toolbar-content::-webkit-scrollbar {
  display: none;
}

.toolbar-btn {
  width: 32px;
  height: 32px;
  background: transparent;
  border: none;
  border-radius: 4px;
  color: var(--app-text-secondary);
  padding: 5px;
  cursor: pointer;
  transition:
    color 140ms ease,
    background-color 140ms ease;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.toolbar-btn :deep(svg) {
  display: block;
  width: 18px !important;
  height: 18px !important;
  color: inherit;
}

.toolbar-btn :deep(svg path),
.toolbar-btn :deep(svg circle),
.toolbar-btn :deep(svg rect),
.toolbar-btn :deep(svg polygon),
.toolbar-btn :deep(svg polyline) {
  fill: currentColor !important;
  opacity: 1;
}

.toolbar-btn :deep(svg [fill='none']) {
  fill: none !important;
  stroke: currentColor !important;
}

.divider {
  flex: none;
  width: 1px;
  height: 20px;
  padding: 0;
  border: 0;
  background: var(--app-border);
  color: transparent;
  cursor: default;
}

.toolbar-left .divider,
.toolbar-right .divider {
  width: 20px;
  height: 1px;
}

.toolbar-left .toolbar-btn,
.toolbar-right .toolbar-btn {
  margin: 0 auto;
  padding: 5px;
  font-size: 12px;
  flex: none;
}

.toolbar-btn:hover {
  color: var(--app-text);
  background: var(--app-hover);
}

.log-record-icon {
  display: grid;
  width: 12px;
  height: 12px;
  border: 2px solid currentColor;
  border-radius: 50%;
  place-items: center;
}

.log-record-icon::after {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: currentColor;
  content: '';
}

.log-record-button {
  color: var(--app-text-muted);
}

.log-record-button.is-recording {
  color: #ef4444;
}

.log-record-button.is-recording .log-record-icon {
  border-radius: 3px;
  border-color: currentColor;
  background: currentColor;
}

.log-record-button.is-recording .log-record-icon::after {
  display: none;
}

.toolbar-dock-zones {
  position: fixed;
  top: 0;
  left: 0;
  width: 100vw;
  height: 100vh;
  opacity: 0;
  transition: opacity 0.3s;
  pointer-events: none;
  z-index: 9000;
}

.toolbar-dragging .toolbar-dock-zones {
  opacity: 1;
  pointer-events: auto;
}

.dock-zone {
  position: fixed;
  background: color-mix(in srgb, var(--el-color-primary) 18%, transparent);
  border: 2px dashed var(--el-color-primary);
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--el-color-primary);
  font-size: 12px;
  font-weight: bold;
  z-index: 999;
  transition: all 0.3s;
  box-sizing: border-box;
}

.dock-zone:hover {
  background: color-mix(in srgb, var(--el-color-primary) 30%, transparent);
}
/* 更新滑块容器样式 */
.toggle-switch-container {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 2px; /* 减少内边距 */
}

/* 更新水平滑轨样式 */
.toggle-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  cursor: pointer;
  padding: 2px;
  width: 44px;
  height: 24px;
  box-sizing: border-box;
  border-radius: 12px; /* 从14px减小到12px */
  border: 1px solid var(--app-border-strong);
  background-color: var(--app-surface-muted);
  transition: background-color 0.3s;
}

.toggle-switch.toggle-disabled {
  cursor: not-allowed;
  opacity: 0.55;
}

/* 更新滑块样式 */
.toggle-slider {
  position: absolute;
  width: 18px;
  height: 18px;
  left: 3px;
  top: 50%;
  transform: translateY(-50%);
  transition: transform 0.3s;
  display: flex;
  align-items: center;
  justify-content: center;
}

/* 更新滑块激活状态的移动距离 */
.toggle-switch.toggle-on .toggle-slider {
  transform: translate(18px, -50%);
}

/* 连接进行中：滑块移到右侧，圆形橙色图标自身闪烁，点击开关即终止连接回左侧 */
.toggle-switch.toggle-pending .toggle-slider {
  transform: translate(18px, -50%);
}

.toggle-switch.toggle-pending .slider-icon {
  animation: toggle-pending-pulse 1s ease-in-out infinite;
}

@keyframes toggle-pending-pulse {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.35;
  }
}

@keyframes conn-blink {
  0%,
  100% {
    opacity: 1;
  }
  50% {
    opacity: 0.3;
  }
}

.app-connections-tab-grid {
  min-height: 290px;
  align-content: start;
  padding-top: 4px;
}

.app-connections-empty {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 290px;
  color: var(--app-text-muted);
  font-size: 12px;
}

.app-connections-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--ui-space-md);
}

.camera-ssh-config {
  margin-top: 14px;
  padding: 12px;
  border: 1px solid var(--app-border);
  border-radius: 10px;
  background: var(--app-surface-muted);
}

.camera-ssh-config-heading {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--ui-space-lg);
  margin-bottom: 10px;
  color: var(--app-text);
  font-size: 12px;
}

.camera-ssh-config-heading span {
  color: var(--app-text-muted);
  font-size: 11px;
}

.camera-ssh-config-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--ui-space-md) var(--ui-space-lg);
}

.camera-ssh-config-grid label {
  display: grid;
  gap: var(--ui-space-xs);
  min-width: 0;
  color: var(--app-text-secondary);
  font-size: 11px;
}

.camera-ssh-config-grid :deep(.el-input-number) {
  width: 100%;
}

.camera-ssh-password-toggle {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  padding: 4px;
  background: transparent;
  color: var(--app-text-muted);
  font-size: 16px;
  cursor: pointer;
}

.camera-ssh-password-toggle:hover,
.camera-ssh-password-toggle:focus-visible {
  color: var(--el-color-primary);
}

.app-connection-error {
  margin: 4px 0;
  color: var(--el-color-danger);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}

.app-connection-action:disabled {
  opacity: 0.6;
  cursor: wait;
}

.app-connection-card {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-xs);
  padding: 10px 12px;
  border: 1px solid var(--app-border);
  border-radius: 10px;
  background: var(--app-surface-muted);
  transition:
    border-color 0.2s,
    background 0.2s;
}

.app-connection-card.is-connected {
  border-color: color-mix(in srgb, var(--el-color-success) 35%, var(--app-border));
  background: color-mix(in srgb, var(--el-color-success) 6%, var(--app-surface-muted));
}

.app-connection-card.is-connecting {
  border-color: color-mix(in srgb, var(--el-color-warning) 45%, var(--app-border));
}

.app-connection-card-head {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  min-width: 0;
}

.app-connection-dot {
  flex: 0 0 8px;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.app-connection-dot.is-connected {
  background: var(--el-color-success);
  box-shadow: 0 0 6px var(--el-color-success);
}

.app-connection-dot.is-connecting {
  background: var(--el-color-warning);
  animation: conn-blink 1s ease-in-out infinite;
}

.app-connection-dot.is-disconnected {
  background: var(--el-color-danger);
}

.app-connection-label {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  color: var(--app-text);
  font-size: 12.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-connection-proto {
  flex: 0 0 auto;
  margin-left: auto;
  padding: 1px 7px;
  border: 1px solid var(--app-border-strong);
  border-radius: 999px;
  color: var(--app-text-muted);
  font-size: 10.5px;
  letter-spacing: 0.4px;
  line-height: 1.5;
}

.app-connection-endpoint {
  min-width: 0;
  overflow: hidden;
  color: var(--app-text-secondary);
  font-family: Consolas, 'Courier New', monospace;
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-connection-foot {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  min-height: 22px;
}

.app-connection-note {
  min-width: 0;
  overflow: hidden;
  color: var(--app-text-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.app-connection-action {
  flex: 0 0 auto;
  margin-left: auto;
  padding: 2px 14px;
  border: 1px solid color-mix(in srgb, var(--el-color-primary) 45%, transparent);
  border-radius: var(--radius-button);
  background: transparent;
  color: var(--el-color-primary);
  cursor: pointer;
  font-size: 11.5px;
  line-height: 1.6;
  transition:
    background 0.2s,
    color 0.2s;
}

.app-connection-action:hover {
  background: var(--el-color-primary);
  color: #fff;
}

@media (max-width: 660px) {
  .app-connections-grid,
  .camera-ssh-config-grid {
    grid-template-columns: 1fr;
  }

  .camera-ssh-config-heading {
    align-items: flex-start;
    flex-direction: column;
    gap: var(--ui-space-xs);
  }
}

/* 更新滑块图标大小 */
.slider-icon {
  font-size: 12px; /* 从14px减小到12px */
  line-height: 0;
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}

.slider-icon :deep(svg) {
  display: block;
  width: 18px !important;
  height: 18px !important;
}

/* 更新垂直工具栏的滑轨样式 */
.toolbar-left .toggle-switch,
.toolbar-right .toggle-switch {
  flex-direction: column;
  width: 24px;
  height: 44px;
  border-radius: 12px; /* 从14px减小到12px */
}

.toolbar-left .toggle-slider,
.toolbar-right .toggle-slider {
  top: 3px;
  left: 50%;
  margin-left: -9px;
  transform: none;
}

/* 更新垂直工具栏的滑块激活状态移动距离 */
.toolbar-left .toggle-switch.toggle-on .toggle-slider,
.toolbar-right .toggle-switch.toggle-on .toggle-slider {
  transform: translateY(18px);
}

.toolbar-left .toggle-switch.toggle-pending .toggle-slider,
.toolbar-right .toggle-switch.toggle-pending .toggle-slider {
  transform: translateY(18px);
}

.toolbar-left .toggle-content,
.toolbar-right .toggle-content {
  writing-mode: vertical-rl;
  transform: rotate(180deg);
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
}
/* 输入对话框样式 */
.data-source-dialog-title {
  display: flex;
  align-items: center;
  gap: var(--ui-space-lg);
}

.data-source-dialog-title > div,
.source-panel-heading,
.parser-copy {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-tight);
}

.data-source-dialog-title strong {
  color: var(--app-text);
  font-size: 16px;
  line-height: 1.2;
}

.data-source-dialog-title span {
  color: var(--app-text-muted);
  font-size: 11px;
}

.dialog-title-icon {
  display: grid;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 9px;
  color: var(--el-color-primary) !important;
  background: color-mix(in srgb, var(--el-color-primary) 11%, var(--app-surface));
  place-items: center;
}

.source-panel-heading strong,
.parser-copy strong {
  color: var(--app-text);
  font-size: 13px;
}

.source-panel-heading span,
.parser-copy span {
  color: var(--app-text-muted);
  font-size: 12px;
  line-height: 1.45;
}
.format-detected {
  flex: 1 1 auto;
  min-width: 0;
  max-width: none;
  margin-left: 8px;
  overflow: hidden;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.format-detected.is-success {
  color: var(--el-color-success);
}

.format-detected.is-candidate,
.format-detected.is-unknown {
  color: var(--el-color-warning);
}

.format-detected.is-disabled {
  color: var(--el-color-danger);
}

.format-detected.is-pending {
  color: var(--app-text-muted);
  font-weight: 400;
}

.source-tab-label {
  display: flex;
  align-items: center;
  width: 100%;
  gap: var(--ui-space-md);
}

.source-tab-label > .el-icon {
  flex: none;
  font-size: 17px;
}

.source-tab-copy {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
  gap: 1px;
  line-height: 1.2;
}

.source-tab-copy strong {
  font-size: 12px;
  font-weight: 600;
}

.source-tab-copy small {
  color: var(--app-text-muted);
  font-size: 10px;
  font-weight: 400;
}

.tab-name-compact {
  display: none;
}

.data-source-tabs {
  min-height: 290px;
}

.source-panel-heading {
  margin: 2px 2px 13px;
}

.source-panel-heading strong {
  font-size: 15px;
}

.parser-copy strong {
  font-size: 15px;
}

.source-config-card {
  padding: 5px 2px 0;
}

.serial-signal-options .el-checkbox {
  margin-right: 16px;
}

.source-info-card {
  display: grid;
  grid-template-columns: minmax(80px, auto) 1fr;
  gap: var(--ui-space-md) var(--ui-space-xl);
  margin: 3px 0 14px 106px;
  padding: 12px 14px;
  border: 1px solid var(--app-border);
  border-radius: 7px;
  background: var(--app-surface-muted);
  font-size: 12px;
}

.source-info-card span {
  color: var(--app-text-muted);
}

.source-info-card strong {
  color: var(--app-text-secondary);
  font-weight: 600;
}

.time-tag-options {
  margin-left: 0;
  padding-bottom: 2px;
}

.time-tag-options .input-label {
  min-width: 94px;
}

.input-unit {
  margin-left: 8px;
  color: var(--app-text-muted);
  font-size: 12px;
}

.parser-card {
  position: relative;
  display: flex;
  align-items: stretch;
  flex-direction: column;
  gap: var(--ui-space-md);
  margin-top: 2px;
  padding: 13px 0 12px;
  border-top: 1px solid var(--app-border);
}

/* 消息窗口解析徽标点击后，仅短暂高亮数据格式选择框。 */
.parser-card :deep(.parser-select-flash .el-input__wrapper) {
  animation: parser-select-flash 2.2s ease-out;
}

@keyframes parser-select-flash {
  0%,
  100% {
    box-shadow: 0 0 0 1px var(--el-input-border-color, var(--el-border-color)) inset;
  }
  12%,
  75% {
    box-shadow:
      0 0 0 1px var(--el-color-primary) inset,
      0 0 0 4px color-mix(in srgb, var(--el-color-primary) 18%, transparent),
      0 4px 14px color-mix(in srgb, var(--el-color-primary) 20%, transparent);
  }
}

.parser-copy {
  min-width: 0;
}

/* 数据格式/正则表达式行与上方连接设置的输入行对齐（标签 94px + 间距 12px） */
.parser-card .input-group {
  margin-bottom: 0;
}

.parser-card :deep(.parser-select) {
  flex: 0 1 auto;
  width: 180px;
  min-width: 0;
  max-width: 100%;
}

.regex-parser-config :deep(.el-textarea) {
  flex: 1;
}

.regex-parser-config small {
  display: block;
  margin-top: 6px;
  margin-left: 106px;
  color: var(--app-text-muted);
  line-height: 1.45;
}

.regex-parser-config small.invalid {
  color: var(--el-color-danger);
}

.compact-input-group {
  margin-bottom: 12px;
}

.input-group {
  display: flex;
  align-items: center;
  min-height: 32px;
  margin-bottom: 14px;
}

.input-label {
  min-width: 94px;
  text-align: left;
  margin-right: 12px;
  font-size: 14px;
  color: var(--app-text-secondary);
}

/* 添加输入框和按钮之间的间距 */
.input-group .el-input {
  flex: 1;
  margin-right: 8px; /* 在输入框右侧添加间距 */
}

.input-group > .el-input:last-child {
  margin-right: 0;
}

.input-group :deep(.el-select),
.input-group :deep(.el-input-number) {
  flex: 1;
}

/* NETWORK 配置卡片：所有行统一两列 grid（标签 94px + 控件占满），
   保证多行输入框左边界一致，不再依赖 flex/内联宽度混用 */
.network-config-card .input-group {
  display: grid;
  grid-template-columns: 94px minmax(0, 1fr);
  column-gap: var(--ui-space-lg);
  align-items: center;
}

.network-config-card .parser-card .input-group {
  grid-template-columns: 94px minmax(120px, 180px) minmax(0, 1fr);
}

.network-config-card .input-group .input-label {
  min-width: 0;
  margin-right: 0;
}

.network-config-card .input-group .el-input,
.network-config-card .input-group :deep(.el-select) {
  width: 100%;
  margin-right: 0;
}

:global(.data-input-dialog .el-input-number .el-input__inner) {
  text-align: left !important;
}

:global(.data-input-dialog .el-dialog__body) {
  padding: 16px 20px 10px;
}

:global(.data-input-dialog .el-dialog__header) {
  margin-right: 0;
  padding: 16px 20px 14px;
  border-bottom: 1px solid var(--app-border);
}

:global(.data-input-dialog .el-dialog__headerbtn) {
  top: 12px;
  right: 13px;
}

:global(.data-input-dialog .el-dialog__close) {
  font-size: 18px;
}

:global(.data-input-dialog .el-dialog__footer) {
  display: flex;
  justify-content: flex-end;
  padding: 13px 20px 15px;
  border-top: 1px solid var(--app-border);
}

:global(.data-input-dialog .el-dialog__footer .el-button) {
  min-height: 34px;
}

:global(.data-input-dialog .el-dialog__footer .el-button--primary) {
  min-width: 110px;
}

:global(.data-input-overlay),
:global(.data-input-overlay *),
:global(.data-input-overlay .el-overlay-dialog),
:global(.data-input-dialog),
:global(.data-input-dialog *),
:global(.data-input-dialog .el-input__wrapper),
:global(.data-input-dialog .el-input__inner),
:global(.data-input-dialog .el-select),
:global(.data-input-dialog .el-button),
:global(.el-popper),
:global(.el-select-dropdown),
:global(.el-select-dropdown *) {
  -webkit-app-region: no-drag !important;
}

/* 播放倍速下拉框 teleport 到 body，需置于数据接入对话框（z-index 8000）之上，
   否则会落入对话框的 overflow 容器被截断，看不到 10× 等末尾选项。 */
:global(.replay-speed-dropdown) {
  z-index: 8002 !important;
}

/* 数据格式下拉同样 teleport 到 body，避免被对话框 overflow 容器截断分组选项 */
:global(.parser-select-dropdown) {
  z-index: 8002 !important;
}

:global(.data-input-dialog .el-input__inner),
:global(.data-input-dialog input),
:global(.data-input-dialog textarea) {
  user-select: text;
  -webkit-user-select: text;
  pointer-events: auto;
}

:global(.data-input-dialog .el-input__inner) {
  color: var(--app-text);
}

:global(.data-input-dialog .el-input__inner::placeholder) {
  color: var(--app-text-muted);
}

:global(.data-input-dialog .el-tabs__header.is-left) {
  width: 148px;
  margin: 0;
  padding: 8px;
  border: none;
  border-right: 1px solid var(--app-border);
  border-radius: 0;
  background: var(--app-surface-muted);
}

:global(.data-input-dialog .el-tabs__nav-wrap.is-left) {
  margin-right: 0;
  padding-right: 0;
}

:global(.data-input-dialog .el-tabs__nav-wrap::after),
:global(.data-input-dialog .el-tabs__active-bar) {
  display: none;
}

:global(.data-input-dialog .el-tabs__item.is-left) {
  justify-content: flex-start;
  width: 130px;
  height: 58px;
  margin-bottom: 3px;
  padding: 0 11px;
  border-radius: 7px;
  color: var(--app-text-secondary);
  transition:
    color 140ms ease,
    background-color 140ms ease;
}

:global(.data-input-dialog .el-tabs__item.is-left:hover) {
  color: var(--app-text);
  background: var(--app-hover);
}

:global(.data-input-dialog .el-tabs__item.is-left.is-active) {
  color: var(--el-color-primary);
  background: color-mix(in srgb, var(--el-color-primary) 11%, var(--app-surface));
}

:global(.data-input-dialog .el-tabs__content) {
  min-width: 0;
  min-height: 290px;
}

:global(.data-input-dialog .el-tabs--left > .el-tabs__content) {
  padding-left: 20px;
}

/* 内容区右/底补内边距：el-tabs__content 有 overflow:hidden，
   数据格式高亮边框外扩时不被裁掉 */
:global(.data-input-dialog .el-tabs__content) {
  padding-right: 20px;
  padding-bottom: 12px;
}

:global(.data-input-dialog .el-tabs--top > .el-tabs__content) {
  padding-left: 20px;
}

@media (max-width: 560px) {
  .data-source-dialog-title span {
    display: none;
  }

  .data-source-tabs {
    min-height: 410px;
  }

  .parser-card {
    gap: var(--ui-space-md);
  }

  .regex-parser-config small {
    margin-left: 0;
  }

  .source-info-card,
  .time-tag-options {
    margin-left: 0;
  }

  .source-config-card {
    padding: 2px 0 1px;
  }

  .input-group {
    align-items: stretch;
    flex-direction: column;
    gap: var(--ui-space-sm);
  }

  .parser-card .input-group .format-detected {
    max-width: none;
    margin-left: 0;
  }

  .input-label {
    min-width: 0;
    margin-right: 0;
    text-align: left;
  }

  :global(.data-input-dialog .el-dialog__body) {
    padding-right: 14px;
    padding-left: 14px;
  }

  :global(.data-input-dialog .el-tabs__header.is-top) {
    width: auto;
    margin: 0 0 14px;
    padding: 4px;
    border: 1px solid var(--app-border);
    border-radius: 9px;
    background: var(--app-surface-muted);
  }

  :global(.data-input-dialog .el-tabs__item.is-top) {
    flex: 1;
    min-width: 0;
    height: 44px;
    padding: 0 5px;
    border-radius: 6px;
  }

  :global(.data-input-dialog .el-tabs__item.is-top.is-active) {
    color: var(--el-color-primary);
    background: color-mix(in srgb, var(--el-color-primary) 11%, var(--app-surface));
  }

  :global(.data-input-dialog .el-tabs__content) {
    min-height: 330px;
  }

  .source-tab-label {
    justify-content: center;
    gap: var(--ui-space-sm);
  }

  .source-tab-copy small {
    display: none;
  }

  .tab-name-full {
    display: none;
  }

  .tab-name-compact {
    display: inline;
  }

  :global(.data-input-dialog .el-dialog__footer .el-button) {
    min-height: 40px;
  }

  :global(.data-input-dialog .el-dialog__footer .el-button--primary) {
    flex: 1;
  }
}

/* 优化文件选择按钮的样式 */
.input-group .el-button {
  white-space: nowrap; /* 确保按钮文字不换行 */
}

/* 保留原有的.el-input样式 */
.el-input {
  flex: 1;
}

.dialog-footer {
  text-align: right;
}

.icon-only-refresh {
  background: transparent !important;
  border: none !important;
  padding: 4px !important;
  min-width: auto !important;
  width: 32px !important;
  height: 32px !important;
  display: inline-block !important;
  align-items: center !important;
  justify-content: center !important;
  color: var(--app-text-secondary) !important;
}

.icon-only-refresh:hover {
  background: var(--app-hover) !important;
  color: #4096ff !important;
}

.icon-only-refresh .el-icon {
  font-size: 16px !important;
}
.icon-only-refresh .el-icon.is-refreshing {
  animation: serial-refresh-spin 0.65s linear infinite;
}
@keyframes serial-refresh-spin {
  to {
    transform: rotate(360deg);
  }
}

/* 文件输入中的最近文件 */

.recent-files-select {
  min-width: 0;
  flex: 1;
}

:global(.serial-port-dropdown) {
  z-index: 9000 !important;
}

:global(.serial-port-dropdown .el-select-dropdown__wrap) {
  max-height: min(240px, calc(100vh - 48px));
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}

:global(.recent-files-dropdown) {
  /* Keep long paths inside a predictable popper instead of letting the
     select grow to the width of the longest recent-file label. */
  width: min(560px, calc(100vw - 48px)) !important;
  min-width: 0 !important;
  max-width: calc(100vw - 48px);
  z-index: 9000 !important;
}

:global(.recent-files-dropdown .el-select-dropdown__wrap),
:global(.recent-files-dropdown .el-select-dropdown__list) {
  width: 100%;
  max-width: 100%;
  box-sizing: border-box;
}

.recent-file-option {
  display: flex;
  align-items: center;
  gap: var(--ui-space-md);
  width: 100%;
  box-sizing: border-box;
  height: auto;
  min-height: 48px;
  padding: 6px 20px;
  font-size: 12px;
  line-height: 18px;
}

.recent-file-text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
}

.recent-file-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-file-path {
  overflow: hidden;
  color: var(--app-text-muted);
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.recent-file-size {
  flex: none;
  color: var(--app-text-muted);
}

.mcap-hint p {
  margin: 6px 0 0;
}

.mcap-hint > span {
  margin-left: 8px;
}

.mcap-hint {
  margin: 6px 0 8px;
  padding: 8px 10px;
  color: var(--app-text-muted);
  font-size: 12px;
  line-height: 1.5;
  background: var(--app-surface-muted);
  border: 1px dashed var(--app-border);
  border-radius: 8px;
}
</style>
