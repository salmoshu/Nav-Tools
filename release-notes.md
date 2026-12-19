# Nav-Tools 更新日志

## v1.9.9

- 串口和网络连接按窗口及连接编号隔离。旧窗口或重连前的请求无法操作新连接。串口循环发送等待写入完成，失败时停止。
- 录制保留接收到的原始字节，带时间标签的日志按接收时刻回放。GNSS 支持混合 NMEA 与 RTCM3 的分流、逐帧回放和拆分导出，有可靠日期时可转换 RINEX 观测文件。
- 统一 GNSS 定位有效性、跨日时间、椭球高与 ENU 计算。固定率和偏差统计使用完整有效历元。改进多条参考轨迹与 Moving Base 双天线对比，失去定位时隐藏地图上的当前位置。
- 长日志和大型 RTCM3、MCAP 文件分块读取，GNSS 曲线更新只处理受影响的区段。修复 JSON、CSV 分包产生重复曲线点，以及连续 HEX 收流时消息不刷新的问题。
- 独立面板仅接收所属窗口的数据，退出时等待日志落盘和连接关闭。SSH 凭据按目标绑定，升级后旧版未绑定的密码需要重新输入。

- Serial and network sessions are isolated by window and connection ID. Stale requests cannot operate on a new connection. Serial loop send waits for each write and stops on failure.
- Recording preserves incoming bytes. Tagged logs replay at their receive times. GNSS can separate, replay frame by frame, and export mixed NMEA and RTCM3, and can convert RINEX observations when the source date is reliable.
- GNSS uses consistent fix validation, day rollover, ellipsoidal heights, and ENU coordinates. Fix rates and deviation statistics include all valid epochs. Multi-reference tracks and Moving Base comparisons have been refined, and the map hides the current marker when position is lost.
- Large text, RTCM3, and MCAP files are read in chunks, and GNSS charts update the affected history blocks. Fixed duplicate JSON/CSV samples across chunk boundaries and delayed HEX display under continuous input.
- Detached panels receive data from their own window. The app waits for recordings and connections to close on exit. SSH credentials are bound to their target, so legacy unbound passwords must be entered again after upgrading.

## v1.9.8

- 精简重复的消息提醒：组件全屏与纯净模式、串口/网络连接成功、播放与文件加载、参考轨迹加载、图表清空及状态项增删不再弹出成功提示；左下角连接开关和组件内容直接显示状态。错误、异常断线及导出、保存、复制等操作结果提醒保留。
- GNSS Solver 的 StarRTK 引擎升级为 StarRTK-OG，后处理与实时解算统一使用分组 YAML 配置，支持按模式应用参数、SPP/RTK 配置及原生时间范围参数。
- 相机参数支持在本机预检并通过 SSH 部署 host/lidar 功能包，双包按 host → lidar 顺序安装，不再依赖 WSL；PowerShell 默认快速启动，可按需加载个人配置并处理启动超时。
- 完善 Deviation 双轨迹、当前历元标记和定位状态显示，改进 GNSS 配置、图表交互及应用切换时的数据源清理。

- Removes redundant success messages for fullscreen and pure-content modes, serial/network connections, playback and file loading, reference tracks, chart clearing, and status-item edits. The connection switch and panel content already show these states. Errors, unexpected disconnections, and confirmations for exports, saves, and clipboard actions remain.
- Upgrades the GNSS Solver StarRTK engine to StarRTK-OG with grouped YAML configuration for post-processing and real-time operation, mode-scoped parameters, SPP/RTK settings, and native time-range arguments.
- Adds local validation and SSH deployment for camera host/lidar packages, ordered host-before-lidar installation without WSL. PowerShell now starts quickly by default, with optional profile loading and slow-start handling.
- Improves Deviation dual tracks, current-epoch markers, and position status, along with GNSS configuration, chart interactions, and data-source cleanup when switching applications.

## v1.9.7

- 消息组件新增 Raw、Packet、Message 视图，可查看识别后的字段和表格。GNSS 的 RTCM3 文件和实时流在消息组件中保留原始帧，其他组件使用内置单点定位生成的 NMEA。
- 消息工具栏按钮、格式入口和下拉框统一为 28 px 高。Deviation 和地图使用图标显示跟踪、参考轨迹和定位状态等操作，Deviation 底栏显示 Single、Float、Fix 等解状态。
- Signals 的卫星范围显示完整名称，柱状图的星座和频段合并到一个筛选入口，启用筛选时有提示。
- GNSS Solver 新增 RTKLIB-EX 后处理，OpenGNSS、RTKLIB-EX 和 StarRTK 使用统一的配置布局与字体，分别读写原生配置。定位引擎的选择可在重启后恢复。
- 默认只启用 Serial 与 GNSS，独立 Flow 应用移除。非模态提醒移至右下角，文件加载和回放的进度条样式统一。

- Messages adds Raw, Packet and Message views with decoded fields and tables. GNSS keeps original RTCM3 file and stream frames in Messages and feeds other compatible panels NMEA from its built-in single-point solver.
- Message toolbar controls share a 28 px height. Deviation and Map use compact icons for actions such as tracking, loading a reference track and showing position status. Deviation names solution states such as Single, Float and Fix.
- Signals shows full satellite-scope names and groups the bar chart's constellation and frequency filters behind one button with an active indicator.
- GNSS Solver adds RTKLIB-EX post-processing and shares the configuration layout and typography across RTKLIB-EX, OpenGNSS and StarRTK. Native configuration formats stay separate and the selected engine is restored on restart.
- Only Serial and GNSS are enabled by default, and the standalone Flow app is removed. Notifications appear at the bottom right and file loading uses the same progress styling as playback.

## v1.9.6

- GNSS 内置 RTCM3 单点定位升级为 Open-GNSS EKF，改进多频观测解析和 NMEA 输出。
- Signals 支持多频信号显示，星座下拉框只列出现有观测中的星座，卫星数目移到视图列表第三项。柱状图沿用 Sky Plot 的星座色，柱内文字统一用白色。
- Signals 表格的 Constellation 表头保持单行，仰角和方位角用随数值变化的图标辅助阅读。
- Deviation 的 Sat Num 首次进入和重置时按曲线数据自动铺满，Y 轴手动缩放范围限制为 -80 到 +80。地图模式自动在磁盘缓存已浏览的瓦片，重启后可以复用，无需先收到定位数据。

- GNSS upgrades its built-in RTCM3 single-point positioning to the Open-GNSS EKF and improves multi-frequency observations and NMEA output.
- Signals displays multiple frequency bands, lists detected constellations only, and puts Sat Num third in the view menu. The bars use colors based on the Sky Plot palette with white in-bar labels.
- The Signals table keeps the Constellation heading on one line and shows elevation and azimuth indicators that reflect their values.
- Deviation fits the Sat Num curve on first entry and reset, with manual Y-axis zoom limited to -80 through +80. Its map saves viewed tiles to disk for reuse after a restart, even when no position fix is available.

## v1.9.5

- GNSS 从实时 RTCM3 和录制文件自动运行 Open-GNSS 单点定位，输出 GGA、RMC、GSV、GSA，支持时间轴回放。Signals 和 Sky Plot 支持分别查看全部卫星和参与解算的卫星。
- 相机标定记录用米显示误差，悬浮时保持固定合格列背景不透明。视频只保留最新待显示帧，暂停即清空画面，长时间断帧后更新连接状态。
- GNSS Deviation 的 Sat Num 默认显示完整范围。Signals 窄窗工具栏自动换行，卫星总数使用琥珀色。Sky Plot 悬浮提示使用紧凑排版。
- 终端新建标签图标垂直居中。缩短数据格式识别提示，文件连接卡片通过配置入口打开文件。组件标题的无数据提示根据组件实际可用的数据判断。

- GNSS uses Open-GNSS single-point positioning for RTCM3 streams and files, producing GGA, RMC, GSV and GSA and supporting timeline replay. Signals and Sky Plot can display all satellites or satellites used in the fix.
- Camera calibration errors are shown in metres and the sticky Accepted column stays opaque on hover. Video keeps only the latest waiting frame, clears immediately on pause and reports a stalled stream.
- Deviation opens Sat Num with the full data range. Signals controls wrap in narrow panels, the satellite total uses amber and Sky Plot has compact tooltips.
- Centered the terminal tab add icon, shortened the format detection message and removed Connect from file cards. Panel data hints now follow the data available to each panel.

## v1.9.4

- GNSS Solver 新增 StarRTK 后处理与实时解算配置，支持 YAML 载入/保存、诊断目录选择、频点与模糊度参数；参数页采用与 RNX2RTKP 一致的搜索、分类和折叠布局。
- StarRTK 后处理支持观测时间范围选择，输出仅保留所选历元；Rover 路径、输入文件和输出目录在引擎切换及 Options 加载配置时保持不变。
- RNX2RTKP 实时配置载入同步定位模式等公共参数；Rover 文件变更时自动生成同目录解决方案，自动创建缺失的输出与诊断目录。
- GNSS Deviation 新增 Sat Num 整数卫星数曲线，点颜色与解状态一致；新增 rtkplot 风格底部状态栏，支持当前历元、整体质量分布及鼠标位置的经纬度/历元信息。
- Position Status 默认关闭，采用紧凑半透明样式，统计内容对齐 rtkplot Show Statistics，包含 AVE/STD/RMS 的 E/N/U/2D 指标。
- 修复消息组件清空后接收新消息，复制时仍夹带旧消息的问题；清空时同步清除原生选区并重建虚拟列表。

- Added StarRTK post-processing and real-time solver configuration with YAML load/save, diagnostics directory selection, frequency and ambiguity options, and an RNX2RTKP-style searchable, categorized, collapsible options layout.
- Added observation time-range selection for StarRTK post-processing, limiting published solutions to the selected epochs. Rover, input, and output paths now remain unchanged when switching engines or loading options.
- RNX2RTKP real-time configuration loading now synchronizes common settings such as positioning mode. Changing Rover files generates solutions in the same directory, while missing output and diagnostics directories are created automatically.
- GNSS Deviation adds an integer Sat Num curve with solution-quality colors and an rtkplot-style bottom status bar covering current epochs, quality summaries, and cursor latitude/longitude or epoch information.
- Position Status is hidden by default and uses a compact translucent style. Its statistics now match rtkplot Show Statistics with AVE/STD/RMS for E/N/U/2D.
- Fixed cleared messages reappearing when newly received messages are selected and copied. Clearing the console now also clears the native selection and rebuilds the virtual list.

## v1.9.3

- 应用 Header 在应用名左侧显示与应用选择器一致的应用图标（含强调色）。
- Deviation 组件窄窗时 Config/Track 按钮仅保留图标并收紧间距，Track 文案简化，四条轨迹仅显示颜色方块。
- 导入文件时的索引进度条与 GNSS-Raw 加载进度条加长，便于观察进度。
- GNSS Signals 鼠标交互对齐 GNSS Deviation 的位置/速度图（左键平移、右键水平缩放、滚轮纵向缩放、双击复位）；卫星数目视图新增布局重置按钮、限制滚轮缩放范围，拖动端点可越过数据边界。
- GNSS Signals 视图下拉框将卫星数目置于首位；柱状图星座配色与 Sky Plot 一致并保留渐变质感；取消悬停切换柱状图时的白色指示带闪烁；按钮区样式与 GNSS Deviation 统一。
- 串口支持 RTS/DTR 控制线配置并在连接与重连时应用；串口选择下拉框提升层级并限制高度。
- 消息组件支持串口循环发送（频率可配置，断开连接自动停止）；换行与循环发送按钮移到 IAP 右侧，仅保留图标，循环发送改用时钟图标并去除按钮底色。
- 修复十六进制电机指令在串口未连接时仍提示发送成功的问题，改为提示串口未连接。
- 双击组件标题栏改为最大化组件，再次双击或按 Esc 退出；移除折叠交互，旧布局中的折叠卡片恢复时自动展开。

- Added the application icon (matching the application selector) to the left of the application name in the header.
- In narrow Deviation panels, Config/Track buttons now show icons only with tighter spacing and the shorter Track label; the four tracks collapse to color swatches.
- Widened the file import/indexing progress bar and the GNSS-Raw loading progress bar.
- GNSS Signals mouse interactions now match GNSS Deviation position/speed views (left-drag pan, right-drag horizontal zoom, wheel vertical zoom, double-click reset). The satellite-count view gains a layout reset button, bounded wheel zoom, and draggable edge overscan.
- Moved Satellite Count to the top of the GNSS Signals view selector. Bar chart constellation colors now match the Sky Plot while keeping the existing gradient finish, bar hover no longer flashes a white axis band, and the control buttons match GNSS Deviation.
- Serial ports now support RTS/DTR control-line settings applied on connect and reconnect; the serial port dropdown is raised above dialogs with a bounded height.
- Messages gained serial loop sending with configurable frequency and automatic stop on disconnect. Newline and loop-send buttons moved to the right of IAP, are icon-only, and loop send uses a clock icon without a button background.
- Fixed hex motor commands reporting success while the serial port was disconnected; they now warn that the port is not connected.
- Double-clicking a panel header now maximizes the panel (double-click again or press Esc to exit). The collapse interaction was removed and previously collapsed cards expand automatically.

## v1.9.2

- GNSS Signals 加粗逐星 SNR 与卫星数曲线，支持左键平移、滚轮缩放、右键水平缩放和双击复位；卫星数图例仅列出当前数据中实际存在的星座。
- GNSS Signals 的 Bar Chart 选项移到 Table View 上方；Signals、Deviation、Sky Plot、LiDAR Plot 与 GNSS-Raw SNR 的视图/筛选下拉框支持重启后恢复，失效历史选项自动回退。
- 相机自动标定窄屏表格提高 Accepted 固定列的层级并补齐背景，避免 Remark 文本穿透到固定列。
- 相机自动标定角度表盘的拖拽和键盘操作均吸附到最近的 5° 倍数，起止端点同步处理并保留全局边界限制。

- Thickened per-satellite and satellite-count curves in GNSS Signals, with left-drag panning, wheel zoom, right-drag horizontal zoom and double-click reset. The satellite-count legend now lists only constellations present in the data.
- Moved Bar Chart above Table View in GNSS Signals. View and filter selections in Signals, Deviation, Sky Plot, LiDAR Plot and GNSS-Raw SNR now persist across restarts with fallback for stale values.
- Raised the fixed Accepted column above Remark text in narrow calibration tables with an opaque background and corrected fixed-cell selectors.
- Auto-calibration dial dragging and keyboard input now snap both endpoints to the nearest 5-degree increment while preserving global boundaries.

## v1.9.1

- 应用选择器列表模式的标题与描述间距缩小一半，卡片与列表切换按钮保持紧凑的方形视觉。
- 自动标定的人员相关描述统一更名为目标，新增角度范围表盘，支持拖动扇区整体旋转、拖动端点调整扇区大小及键盘精细调节，并处理 ±180° 边界。
- GNSS Solver 的 Execute 与 Inspect in GNSS 按钮间距收紧为 10px，交接成功提示统一从右下角向左弹出。
- 长文件名仅在自身区域内省略，不再挤压应用名和组件名；组件全屏时同样保持标题完整。
- GNSS Deviation 的 Fixed、Float 等解状态文字、数量与百分比按解质量配色，便于快速识别。

- Reduced the spacing between application titles and descriptions in row view by half while retaining the compact, squared view-switch buttons.
- Renamed person-related Auto Calibration labels to Target and added an azimuth-range dial with sector rotation, endpoint resizing, keyboard adjustment and ±180° boundary handling.
- Tightened the Execute and Inspect in GNSS button spacing to 10px and made successful handoff messages enter from the bottom-right like other messages.
- Long file names now truncate within their own space instead of ellipsizing application or component titles, including component fullscreen mode.
- GNSS Deviation now colors Fixed, Float and other solution-quality labels, counts and percentages by status for faster recognition.

## v1.9.0

- 新增通用应用交接机制：按产物类型、文件角色与格式匹配兼容目标，支持解算结果、RINEX 文件组、已停止录制及源文件，并提供单步返回与来源现场保护。
- GNSS-Lib 解算结果可在 GNSS 中检核；GNSS-Raw 的 RINEX 文件组可预填 GNSS-Lib，RTCM 转换观测进入基站槽，交接仅预填表单而不自动解算。
- 已停止的 NMEA/POS、JSON、CSV、regex 与 raw 录制可交接到兼容的 GNSS、Serial 或 Flow 应用，保留解析配置；修复 Flow 回放首段曲线被清空的问题。
- GNSS Deviation 完善双轨迹显示、同历元联动、最新点跟踪、双轨迹提示与主参考差值；轨迹按历元顺序连接，轨迹尺寸控件支持双击恢复默认值。
- GNSS Solver 选项按类别组织并支持搜索、草稿确认、配置载入与保存；实时解算可复用基础配置，后处理时间范围与配置双向同步。
- 应用选择器新增卡片/按行显示切换并持久化偏好，保留拖拽与键盘排序，窄屏布局同步优化。

- Added a general application handoff framework that matches compatible targets by artifact kind, file role and format, covering solver results, RINEX groups, stopped recordings and source files, with single-step return and source-workspace preservation.
- GNSS-Lib solutions can now be inspected in GNSS. GNSS-Raw RINEX groups prefill GNSS-Lib, while RTCM-derived observations populate the base slot; handoff never starts processing automatically.
- Stopped NMEA/POS, JSON, CSV, regex and raw recordings can be handed to compatible GNSS, Serial or Flow targets with parser settings preserved. Fixed Flow clearing the first replayed curve segment during mount.
- GNSS Deviation now provides refined dual-track display, same-epoch selection, latest-point tracking, dual-track hints and main-reference deltas. Track polylines follow epoch order, and point-size controls reset on double-click.
- GNSS Solver options are categorized and searchable, with draft confirmation plus configuration loading and saving. Realtime solving can reuse a base configuration, and post-processing time bounds synchronize with the configuration.
- The application selector supports persistent card and row layouts while retaining drag and keyboard reordering, with improved narrow-screen behavior.

## v1.8.11

- 相机人员均值标记明确为“2s avg”，避免与历史平均混淆；纯净内容状态随应用布局保存，重启后自动恢复。
- 连接管理中的 TCP、RTSP、SSH、串口、文件、MCAP 和 GNSS-Raw 均支持统一的连接/断开操作，并保留独立配置入口。
- 开启 Retry 后，任一相机链路成功会取消并重连其他无效连接中的链路；区分 RTSP 连接中与播放中状态，重连保留共享观测租约，手动断开的链路不会被自动拉起。
- 自动标定停止或失败时保留最后发送的参数，不再自动回写基线；Reset Parameters 更名为 Reset Params，Accepted 列固定在最右侧。
- 标定搜索不再配置固定步长，改用实测距离与目标距离的几何偏差计算 OFFSET 修正量，并通过阻尼逐步收敛到容差内。

- Camera person averages are now labeled “2s avg” to distinguish them from lifetime averages. Pure-content state is persisted with each application layout and restored after restart.
- TCP, RTSP, SSH, serial, file, MCAP and GNSS-Raw connection cards now provide consistent connect/disconnect actions while retaining separate configuration entries.
- With Retry enabled, a successful camera link cancels and reconnects other links stuck in invalid connection attempts. RTSP distinguishes connecting from playing, shared observation leases are preserved, and manually disconnected links stay disconnected.
- Stopping or failing calibration retains the last parameters sent instead of restoring the baseline. Reset Parameters is renamed Reset Params, and the Accepted column is pinned to the right edge.
- Calibration no longer uses fixed search steps. It calculates OFFSET corrections from measured and target distance geometry, with damped iterations toward the configured tolerance.

## v1.8.10

- 调整 Camera Video、Camera Parameters 与 Hex Message 的组件图标；纯净内容模式恢复与普通组件一致的边框。
- Deviation 在无定位数据时仅显示简洁的“No positioning data”，不再拼接或重复显示 Position status，普通与纯净模式表现一致。
- GNSS Solver 移除 Summary 标签，统一 Inputs/Options 与底部状态区；收紧文件输入间距并关闭拼写检查；后处理支持读取流动站/基站观测重叠时段、双滑块选择、刷新及恢复全部时段。
- 删除 Options 中重复的 GPST 起止时间输入；载入 Open-GNSS 配置文件后立即映射到表单，执行时保留未管理配置行并由当前表单覆盖同名参数；新增 Settings2、测量误差、初始状态及过程噪声等配置项。

- Camera Video, Camera Parameters and Hex Message now use distinct icons, and pure-content cards retain the standard component border.
- Deviation shows only a concise “No positioning data” message when empty, without a concatenated or duplicated Position status label, in both normal and pure-content modes.
- GNSS Solver removes the Summary tab and unifies Inputs/Options with the bottom status area. File inputs are tighter and disable spellcheck. Post-processing now reads the rover/base overlap, provides dual-handle time selection, refresh and full-span reset.
- Removed duplicate GPST bounds from Options. Open-GNSS configuration files now populate the form immediately; runtime preserves unmanaged entries while current form values override matching options. Added Settings2, measurement-error, initial-state and process-noise parameters.

## v1.8.9

- 相机视频左下角持续显示人员距离和方位角，提供 2 秒窗口平均值、无人员及未连接状态和连接配置入口；人员观测独立于自动标定，重复目标报文按完整字段去重，重连开关更名为重试。
- 自动标定默认使用 1.2 m 与 2.0 m 双目标及 ±0.02 m 容差，失败原因通过弹窗展示；相机子命令分别记忆输入内容和格式，读取命令无需填写内容。
- 数据源连接管理合并重复相机 TCP 卡片并集中管理 SSH 配置，移除相机参数中的重复连接页和连接管理底部确定按钮。
- Camera 应用默认包含消息组件，相机命令与脚本输出统一进入消息区域，消息组件使用独立图标。
- 组件操作统一收纳到“...”菜单，支持创建快捷方式、分离独立窗口和纯净内容；纯净模式支持多卡片、顶部边框拖动及悬浮还原和关闭按钮，容器卡片最小高度可缩至两行。

- Camera Video keeps person distance and azimuth visible with two-second rolling averages, empty and disconnected states, and a connection configuration shortcut. Person observation is independent of automatic calibration, duplicate reports are removed by full target fields, and the reconnect switch is renamed Retry.
- Auto Calibration defaults to two targets at 1.2 m and 2.0 m with ±0.02 m tolerance, with failures shown in dialogs. Camera subcommands remember their content and format independently, while read commands require no content.
- Data Source connection management merges duplicate camera TCP cards, centralizes SSH settings, and removes the duplicated camera connection tab and the management dialog's OK button.
- Camera now includes Messages by default. Camera command and script output is routed to Messages, which uses a distinct component icon.
- Component actions are consolidated into a "..." menu for shortcuts, detached windows and pure content. Pure content supports multiple cards, top-border dragging and floating restore/close controls, while container cards can shrink to two rows.

## v1.8.8

- 数据接入增加自动识别和手动选择：按文件内容识别 RTCM3、RINEX、NMEA、RTKLIB POS、JSON、CSV 和 MCAP；识别结果显示在数据格式下方，通用扩展名和无扩展名也可识别。
- 设置页可为每个应用分别勾选自动识别格式；GNSS 默认识别 NMEA/POS，GNSS-Raw 默认识别 RTCM3/RINEX。串口与 TCP/UDP 支持流式识别，RTCM3 使用原始字节增量解码。
- GNSS-Lib 统一后处理和实时解算组件，复用消息与轨迹视图，增加错误、处理进度及 NMEA/POS 结果识别；Open-GNSS WASM 依赖同步更名。
- 文件、后处理结果及停止的串口/网络定位历史支持时间轴查看，双击轨迹点联动消息和历元视图。

- Data input now detects RTCM3, RINEX, NMEA, RTKLIB POS, JSON, CSV and MCAP by content, displays the detected format and supports manual selection.
- Automatic detection formats can be configured per application. Serial and TCP/UDP input support incremental detection and byte-preserving RTCM3 decoding.
- GNSS-Lib unifies post-processing and real-time solving with shared messages and trajectory views, processing status and NMEA/POS results. The Open-GNSS WASM dependency has been renamed.
- File, post-processing and stopped live-position histories support timeline navigation and linked trajectory selection.

## v1.8.7

- 修复设置页打开后内容不可见的问题：Dashboard 在选择器关闭时不再占据整页高度，设置内容从主内容区顶部正常显示；选择器弹出、取消和确认应用的行为保持不变。
- 文件输入与播放时，工具栏连接开关固定为关闭并禁用，点击不会触发设备连接；文件播放与数据路由不受影响。

- Fixed Settings rendering out of view because Dashboard retained full-page height. The workspace is hidden while Settings is open unless the selector is active; selector cancel and confirmation behavior is unchanged.
- File input and playback now keep the toolbar connection switch off and disabled, with clicks ignored. Playback and data routing remain unaffected.

## v1.8.6

- 修复新建 SSH 会话显示“需要重新连接”且不自动弹出配置的问题：新标签不再标记为旧会话，窗格复用时也会响应自动打开连接设置。
- 设置页可正常打开应用选择器；取消选择器后停留在设置页，选择并确认应用后退出设置并进入对应主界面。
- 设置页返回按钮移除文字，改为 32px 圆角图标按钮，保留悬浮提示与无障碍名称。
- 优化 GNSS 卫星数视图的图例、悬浮框、虚线网格和坐标轴层级；信号表格统一为 13px 字号并使用等宽数字。
- GNSS-Lib 默认顺序调整到 GNSS-Raw 与 Camera 之间；已有用户手动排序保持不变。

- Fixed new SSH tabs showing a reconnect prompt without opening their connection dialog. Fresh tabs no longer impersonate restored sessions, and reused panes now honor automatic dialog opening.
- The application selector now works above Settings. Cancelling keeps Settings open, while confirming an application returns directly to its workspace.
- The Settings back action is now a 32px rounded icon button without a text label, retaining its tooltip and accessible name.
- Refined the GNSS satellite-count legend, tooltip, dashed grid and axes; signal tables now use consistent 13px text and tabular numerals.
- GNSS-Lib now appears between GNSS-Raw and Camera by default without overwriting existing custom ordering.

## v1.8.5

- 修复 GNSS Status View 在未加载或清空数据后将 Quality 显示为 0、状态圆点误亮绿色的问题；无数据时显示破折号和灰点，标题显示等待数据并仅统计有值字段。
- GNSS Deviation 位置图共用最下方的一条时间滚动条，位置图和速度图支持在滚动条上使用滚轮平移时间轴；优化滚动条外观和鼠标命中区域。
- GNSS Deviation 位置图支持独立的 Y 轴手动缩放、任意方向拖动和 X 轴滚动条，X 轴缩放不再自动铺满 Y 轴。
- Status View 图标与文字垂直居中，GNSS 字段图标跟随当前解状态颜色。
- GNSS 每次载入文件都按内容重新识别 NMEA 与 RTKLIB POS，兼容 `.nmea`、`.pos` 及后缀与内容不一致的文件。
- 窄窗口下 GNSS Deviation 状态卡仅保留解状态和圆点；状态信息、重置视图和清空按钮尺寸一致，间距更紧凑。
- 消息组件跳转数据格式时，使用边框和柔和光晕高亮数据格式下拉框。
- 数据接入“应用连接”更名为“连接管理”。

- Fixed GNSS Status View showing Quality as 0 with a green dot before loading data or after clearing it; missing data shows a dash and gray dot, and the header waits for data and counts only populated metrics.
- GNSS Deviation position charts share one bottom timeline scrollbar. Position and speed scrollbars support mouse-wheel panning, with a refined appearance and larger mouse targets.
- GNSS Deviation position charts now support independent Y-axis scaling, free diagonal panning and an X-axis scrollbar; changing X no longer refits Y automatically.
- Status View icons and values are vertically aligned, and GNSS field icons follow the current fix color.
- Each GNSS file load detects NMEA and RTKLIB POS independently by content, including files with misleading or non-standard suffixes.
- Narrow GNSS Deviation windows retain only the fix label and dot, with equally sized status, reset and clear buttons and tighter spacing.
- The Messages shortcut highlights the data-format selector with a border and soft glow.
- “App connections” is renamed to “Connection management”.

## v1.8.4

- GNSS Deviation 在窄小窗口中仅显示当前解状态，拉宽后恢复完整统计；更小的窗口也保留当前状态。
- 数据注入的 NTRIP 配置增加获取挂载点按钮，支持从服务器列表选择、搜索或直接输入；兼容旧版源列表、HTTP 和分块传输。
- GNSS Signals 柱状图参考 u-center 2 的信号视图重新布局：按星座分组、横向卫星编号、柱内 C/N₀ 和近期峰值标记，窄窗支持横向滚动。
- 消息组件切换 HEX/ASCII 时转换全部已有消息，保留来源格式以避免后续 HEX 输入被二次编码，并支持 UTF-8 内容的往返切换。
- 组件卡片的图标和名称、全屏及独立窗口的组件标题均可点击进入设置；Messages 与 Terminal 分别直达消息和快捷键设置。
- 设置页新增消息行分割线开关，默认显示，修改后即时生效、持久化保存并在独立窗口间同步。

- GNSS Deviation keeps only the current fix status in small windows and restores full statistics when space permits.
- NTRIP data injection can retrieve caster mountpoints, search and select them, or accept a manually entered name. Legacy, HTTP and chunked source tables are supported.
- GNSS signal bars now group satellites by constellation, use horizontal labels, display current C/N₀ and recent peaks, and scroll horizontally in narrow windows, inspired by the u-center 2 signal view.
- Switching Messages between HEX and ASCII now converts every existing message while retaining each message's source format, preventing double-encoded HEX input and supporting UTF-8 round trips.
- Component icons and titles in cards, fullscreen views and detached windows now open settings; Messages and Terminal navigate directly to their dedicated sections.
- A persisted Messages setting controls row dividers immediately and synchronizes the preference across detached windows.

## v1.8.3

- GNSS Map 自动缓存实际浏览且与有效轨迹 1 公里走廊相交的在线图片瓦片；独立自动缓存目录使用 HTTP 新鲜度元数据、原子写入和 1 GiB LRU 容量控制，保留手动 `offline-tiles` 数据。
- 修复连续 GNSS 数据导致缓存轨迹同步被一直推迟，以及并发瓦片请求和离线重启时缓存读取失败的问题。
- 应用选择器标题栏的默认应用、新应用和重置应用操作改为图标按钮，同时保留悬浮提示和无障碍名称。
- 组件卡片、独立窗口和全屏组件按自身容器宽度响应式隐藏带图标操作按钮的文字，拉宽后恢复。

- The GNSS Map now automatically caches viewed image tiles that intersect the 1 km corridor around a valid track. Automatic tiles use HTTP freshness metadata, atomic writes and a 1 GiB LRU limit in a separate directory; hand-maintained `offline-tiles` data is preserved.
- Fixed deferred cache-track updates during continuous GNSS input, shared response bodies in concurrent tile requests and incomplete cache initialization after an offline restart.
- The application selector header uses icon-only buttons for default applications, new applications and reset, with accessible names and tooltips retained.
- Dashboard cards, detached windows and full-screen components hide labels on icon actions according to their own container width and restore them when widened.

## v1.8.2

- 终端识别 47/1047/1049 备用屏幕控制序列：Vim、less、top 等全屏交互程序在 GUI 模式下临时切换为真实终端，Escape、方向键、编辑与退出命令直接写入会话，退出后自动恢复原 GUI 视图；覆盖 SSH、WSL 与本机终端及跨帧控制序列
- 终端标签新增右键「重新配置终端」：配置当前聚焦窗格的 SSH 主机/认证/目录/转发、WSL 发行版与目录、本机 Shell 与目录；新会话连接成功后替换旧会话，失败时保留旧会话
- 消息组件底部输入栏在默认半栏与窄窗口（≤720px）下，换行/发送/IAP 按钮仅保留图标并避免换行；卡片拉宽后恢复完整文字，悬浮提示始终保留

## v1.8.1

- 组件视图右下角的缩放手柄与卡片边框统一使用相同圆角，消除直角线段与弧形边框交界处的视觉突兀；拖动命中区域和缩放行为不变
- GNSS Map 在银灰轨迹连线之上显示质量分色的历史定位点，悬浮可查看点的序号、经纬度与解质量；历史点随尺寸调整、尾点替换、轨迹清除和缩放重建同步更新
- 终端文件树的单个文件夹右键菜单新增“进入该目录”：按当前终端的 shell 家族转义路径并自动执行 cd，本机、WSL 与 SSH 会话共用同一通道
- ZIP 等压缩包、可执行文件及常见二进制文件不再创建耗时预览；文件树会提示下载后用其他工具打开，预览组件与主进程读取入口同步拦截，双击提醒去重

## v1.8.0

- 新增 GNSS-Lib 应用，统一收纳 Open-GNSS 工具；RTKPOST 从 GNSS-Raw 迁入 GNSS-Lib，旧面板 ID 与存量应用配置自动迁移，GNSS-Raw 继续专注原始观测数据分析
- GNSS-Lib 新增 RTKNAVI 实时解算组件：直接调用 Open-GNSS rtkrcv，支持流动站/基站/改正数三路输入，覆盖文件、串口、TCP 与 NTRIP 链路；可设置数据格式、文件 time-tag 与回放倍速、定位模式、频点、星座、模糊度策略、基站坐标和基础 rtkrcv.conf
- RTKNAVI 提供实时监控视图：增量读取 rtkrcv 输出的 .pos 文件，展示历元数与 fixed/float/single 等质量统计、最新经纬度/高程/卫星数/Age/Ratio，并以相对平面轨迹呈现定位变化；配置本地持久化，切换面板不中断后台解算
- RTKNAVI 使用 rtkrcv 后台模式运行，启动前清理旧输出避免覆盖确认阻塞，停止时通过信号触发正常退出并清理运行配置；已使用真实 RTCM 实录完成解算与退出验证
- 设置页标题栏改为仅铺满左侧导航栏，不再横向贯穿整个应用；返回箭头与 Back 文字垂直居中对齐

## v1.7.29

- GNSS-Raw 新增 RTKPOST 后处理组件：调用 rnx2rtkp 对 RINEX 观测/导航文件进行 GNSS 事后解算，支持定位模式/频点数/解算方向/模糊度固定策略/星座/高度截止角/Ratio 阈值/时间窗/历元间隔/输出格式/时间系统等全套参数；运行日志实时流式显示，解算完成统计历元数与 fixed/float/sbas/dgps/single/ppp 质量分布并预览解决方案；每窗口同时仅一个任务、可取消、窗口关闭自动终止；输出路径经保存对话框选择且不允许覆盖输入文件；设置本地持久化，存量应用配置自动补挂组件
- 文件时间轴进度区新增播放倍速下拉：与「数据接入 → 文件输入」的播放倍速共用同一状态，两处改动互相同步（×0 = 不按时间标签回放），横向进度条与竖向停靠弹层均有
- GNSS Deviation 偏差图坐标轴改为 rtkplot 口径：轴刻度只画数字、不再逐个携带 m/cm 单位，单位集中显示在右下角刻度标尺（横线+两端竖刻度，长度=一个刻度步长的屏幕像素，mm/cm/m/km 自适应）；轴数值文字调深为主文字色，浅色主题下不再发灰
- GNSS 应用载入文件后文件名同步显示在应用 header（应用名右侧，悬浮完整路径），与 LiDAR 同一机制；组件全屏时文件名排到组件名右侧
- GNSS Sky Plot 星座图例支持点击显隐：点击图例项切换对应星座卫星的显示/隐藏（隐藏项半透明），与星座下拉筛选叠加生效，下拉选具体星座时清空隐藏集合
- GNSS Signals 卫星信号表 status 列取消冻结：窄窗横向滚动时状态列随内容一起滚动，不再常驻贴右遮挡
- 消息面板窄窗（≤520px）输入栏的 换行/发送/IAP 按钮仅保留图标不显示文字，避免按钮区换行（悬浮提示保留语义）
- 版本更新提醒弹框两个操作按钮等宽铺满整行，左右对称

## v1.7.28

- GNSS Deviation 组件 track/尺寸/重置布局/清除四个操作控件在偏差/位置/速度三个视图常驻（此前仅偏差视图可用）：位置/速度图 track = x 视口自动跟随回放光标或最新历元，E/N/U 三轴联动且拖拽偏移保持不回中；尺寸 = 点线图点直径；重置布局 = 清除手动 y 范围与偏移（track 开启时保持跨度居中到目标）；偏差图状态信息层在小窗口（<380×280）降级为仅显示当前解一行，过小（<200×160）整层隐藏
- GNSS Map 轨迹渲染去卡顿：移除 滑窗/全部 保留模式开关，全量轨迹常驻；渲染层改为像素密度抽稀——与上一渲染点屏幕距离不足 1.5px 的采样点跳过渲染，渲染开销由屏幕密度而非数据长度决定，几十万点回放不再拖慢平移/缩放/跟随；缩放级别变化后按新精度全量重建（放大补回细节），且不重置用户的居中与缩放状态；逻辑轨迹在数据源中完整保留
- GNSS Map 工具栏与 Deviation 统一：follow 更名为 track（同款开关）、新增尺寸滑杆（当前定位点大小）与重置布局（全轨迹 fit 视野），清除保留；解质量颜色保留在定位点标记
- 修复位置图 E/N/U 三轴联动失效：视口广播通道的订阅表此前写在组件 setup 作用域内，每个实例各持一份只含自己的订阅表，平移/伸缩广播到不了其他图表（表现为只动被拖拽的一张）；现抽到独立模块作用域，三轴真正同步移动/伸缩
- 偏差图与地图轨迹连线改为 rtkplot 同款银灰 #c0c0c0 细线（不透明；地图瓦片底图上 1.5px 保可见性）：与 rtkplot"CColor[3] 线 + 质量分色点"的轨迹形态一致，解质量颜色保留在点/定位标记上
- 应用默认顺序调整为 Serial/Flow/GNSS/GNSS-Raw/Camera/LiDAR：存量配置按新顺序一次性重排（自定义应用沉底且相对顺序稳定），此后手动拖动的顺序不再被覆盖

## v1.7.26

- GNSS Deviation 组件面板更名 "GNSS Deviation Chart/GNSS 偏差图" → "GNSS Deviation/GNSS 偏差"
- 偏差图 x/y 轴严格等比例：所有视口变更（初始适配、跟踪、拖拽、滚轮缩放、容器尺寸变化）统一经等比例修正——按容器宽高比放大较小尺度跨度、钳制只动中心不动跨度，x/y 每像素米数全程一致，轨迹形状与真实一致；此前逐端钳制与窗口缩放会悄悄破坏比例
- 偏差图网格加密一倍：目标刻度 6→12，且两轴共用同一步长（等比例视口下网格为正方形）
- 偏差图空白处新增状态信息层（rtkplot 同源口径，右上角半透明面板）：当前解状态（回放时随时间线光标、按质量着色）、点数 N、解质量分布（各质量点数与占比）、AVE/STD/RMS（E/N）与 2D RMS；统计带缓存，仅数据变化时重算
- 修复文件回放时开启跟踪（track）不居中：跟踪中心此前取数据集最后一个点（文件末尾），现回放时取时间线光标处的定位点——当前定位点始终保持在视图中心；时间线拖动/播放时跟踪视口实时跟随，拖拽偏移在跟踪模式下持续保持不回中
- 位置/速度图交互重构：左键左右拖动平移时间轴且 E/N/U 三轴联动；滚轮改为当前图 y 轴伸缩（锚定光标数值，双击复位）；右键水平拖动进行 x 轴伸缩（同样三轴联动，向右拖放大）；x 视口经模块级广播在 E/N/U 间同步
- 位置/速度图线型改为点线图：细灰线（1px 中性灰）承载连续性，粗点（5px，保留质量分色）承载信息，WebGL 与 Canvas 回退渲染器同步支持（新增 setPointDiameter/setLineOverrideColor）

## v1.7.25

- LiDAR 帧计数/步进统一改为按文档帧索引（PlaybackTimeline）：可在规划帧 / 雷达帧 / 事件时间点三种口径间切换（下拉框选择，缺数据的口径禁用），帧计数与前后步进、快捷键共用同一索引，不再把消息序号冒充日志帧号；录制帧号不连续时 tooltip 仍显示真实规划编号
- 小窗口下 LiDAR 播放进度区不再挤压左侧组件图标：文件名移到应用 header 标题旁（完整路径悬浮可见），时间轴不再内嵌文件名片；帧计数区只留 当前/总数 数字，"Planner frame"等帧定义文字与规划编号挪进 tooltip（帧定义下拉框已承担语义）；横向时间只显示已播放时刻（完整区间在 tooltip），面板允许收缩、滑块最小 72px、时间不再固定占宽
- 终端文件树多文件下载只弹一次汇总提醒：下载结果 700ms 去抖聚合，多选批量或短时间连续下载合并为一条"已完成 N 项 / N 项成功 M 项失败"消息，不再逐文件刷屏；单文件下载提示保持原样（含失败详情）

## v1.7.24

- 修复隐藏部署功能"导入两个 e-wagon 包却提示只能注入 .sh"：包识别此前要求恰好两个文件且版本号不允许预发布后缀，逐个导入还会被新选择覆盖，导致 host/lidar 永远凑不成对；现支持 0.5.4-preview 等预发布版本号与 Windows 重复下载的 " (1)" 尾缀，选择中混有 mcu 包或脚本等其他文件也能凑对（多余文件忽略并在输出中说明），多次导入改为累加去重并新增清空按钮；只导入一个包时给出"需同时导入 host 与 lidar"的明确提示；凑对后仍走 E-Wagon 项目的 scripts/combine/install-rk3566.sh 统一部署脚本（--host-pkg/--lidar-pkg 指定本地包），部署语义与命令行一致
- 终端文件树打开 SSH 文件预览不再重定根目录：预览激活时优先在当前树内逐级展开到文件所在目录（懒加载逐层拉取并展开），不再把整棵树换成以该目录为根；只有目标不在当前根下时才回退为原来的导航行为
- LiDAR 回放现在能看到正在播放的文件：时间轴左侧新增文件名片（横向内联与竖屏弹层均有，完整路径在 tooltip 中，点击直达信息弹层），信息弹层头部下方逐条列出完整磁盘路径，多分片录像的所有切片路径一并展示、可选取复制
- 终端下载状态栏去掉左侧圆环进度：总进度条与百分比已完整承担进度展示，圆环及其动画/配色规则移除，状态栏更简洁

## v1.7.23

- GUI 终端输入框占位提示精简为“输入命令”（英文为“Type a command”），命令补全、建议接受与历史搜索快捷键保持不变
- 终端文件树批量下载多个文件或文件夹时，按整批字节显示总百分比和动态进度条，保留已传/总量、总速率与预计剩余时间；存在未知总量任务时改用不定态动画，不展示误导性的精确百分比
- 应用重启或类似场景下，WSL 不再自动重连：保留原窗格、发行版与工作目录，用户点击“重连”后才创建会话，与 SSH 一致；本地 shell 的自动恢复行为不变
- 文件对话框按模块分别持久化上次目录：IAP 固件与配置、数据接入文件与日志录制、相机脚本、终端上传、下载与私钥选择各自独立记忆，重启应用后仍然保留，不再因共用目录而频繁切换

## v1.7.22

- 右下角版本更新提醒弹框宽度收窄为原来的 3/4（320px → 240px）
- GUI 终端命令位支持路径补全：此前只在参数位提示路径，输入 `./scr` 或 `scr` 时不会提示当前目录下的 `scripts`；现在命令位在内置命令与历史命令之后附上匹配的路径候选，目录列表载入后仍无匹配的空补全层会自动收起，不会留空弹层
- 下拉框按品牌规格重做：浮层容器 12px 圆角 + 4px 内边距 + 弥散阴影 + 半像素细边（实底非毛玻璃）；菜单项 36px 高、10px 圆角、hover 与选中为 3% 黑浅灰底；选中项不再加粗，对勾改为品牌蓝（菜单里唯一彩色元素）；深浅主题色板自动跟随

## v1.7.21

- 终端文件树顶部的当前路径改为靠左显示：此前继承了应用全局的居中对齐
- 修复切换终端 tab 回来后重复弹出历史命令失败提示（如 build.sh 的 exit 126 / exit 1）：切 tab 重挂载会用 scrollback 重建整段命令块，旧实现把已完成的历史块当作新完成逐个补发「命令失败」toast；现在只有本视图存活期间真实经历「未完成 → 完成」的命令才会提醒，历史失败块在块列表中本就可见，不再重复报错
- GUI 终端底部输入行的工作目录去掉主机名前缀：OSC 7 上报的 host:path（如 LAPTOP-P70CKHGG:/mnt/e/...）现在只展示路径部分（悬停可看完整值）；Windows 盘符路径与 ~ 家目录缩写不受影响

## v1.7.20

- 修复工具栏弹层被裁掉看不见：LiDAR 场景工具栏的信息（感叹号）与时间范围弹层此前渲染在带 overflow 裁剪的工具栏容器内，点击后完全不可见；现改为 teleport 到 body 按锚点反向弹出并做视口钳制；NMEA 数据接入时间轴的同款弹层一并修复
- 终端文件树拖出到本地的手感补齐：文件仍在后台预下载时指针一出窗口，屏幕光标旁会跟随一个系统级置顶小浮层（不抢焦点、不进任务栏），全程维持"手上拖着文件"的状态；缓存就绪后同一手势自动移交系统原生拖放，回窗、松手或手势取消即收起
- 修复文件树右键菜单偶发不弹出：每节点各挂一个下拉菜单的实现改为单实例共享右键菜单，命中判定与视口钳制统一处理；菜单打开后点击外部或按 Esc 关闭
- 终端文件树支持 ctrl/cmd 点击多选：选中集合以品牌蓝底色高亮，右键菜单批量作用于整个集合——批量下载（一次选择目标目录，各条目以原名并发落盘，状态栏聚合总进度）、批量复制路径（一行一个）、批量删除（汇总成功/失败计数）；Esc 清空选择
- 删除文件/文件夹不再整树刷新：删除成功后仅局部摘除对应节点，其余目录的展开状态与滚动位置保持不动；被删节点的子孙展开键与多选残留一并清理，杜绝下次重建时被"复活"

## v1.7.19

- 修复更新下载进度条"到 100% 又归零重下"：关闭 electron-updater 差量更新（差分失败会静默回退全量重下，进度回退且流量翻倍），改为单调推进的全量下载；界面进度只进不退，杜绝回跳假象；更新器日志落盘 userData/updater.log 便于排障
- LiDAR 场景支持新录像的 /target 行人位置：蓝色行人点与红色车辆目标点独立开关与图例，空数组主动清除、缺精确 TF 时隐藏；旧录像无此通道时开关灰显
- 终端文件树侧边栏默认宽度由 300px 调小到 240px
- 修复文件树展开状态串扰：展开并折叠文件夹 A 后再展开 B，A 不再被"复活"展开（el-tree 的 default-expanded-keys 改为仅在重挂载前打快照，不再随展开/折叠实时回写）
- 修复文件树拖出体验：拖拽手势一激活即后台预下载到临时缓存，指针移出窗口时多半已就绪并同手势移交系统拖放，松手落在哪个文件夹就下载进哪个文件夹（此前出窗才开始下载，未就绪松手只能落到缓存目录）
- 终端下载状态栏改多任务队列聚合视图：多个文件/文件夹并发下载各占一条任务、按总字节聚合同步显示总带宽与预计剩余；单任务完成不再把状态栏切成"已完成"再切回，首尾相接与并发场景不再闪烁；全部完成后结果显示片刻再收起

## v1.7.18

- 修复组件图标在深色桌面背景下不可见：合成图标最底层新增浅色 squircle 底板（24% 圆角、细描边、弥散投影），深灰组件图形（如终端）在黑色壁纸上由底板衬出；已创建过桌面快捷方式的用户需重建以换新图标；顺带修复独立窗口 header 缺省 logo 在打包后 file:// 协议下图裂
- 消息组件操作行的换行/发送/IAP 按钮间距统一为 6px（此前容器层覆盖导致组内 6px、组间 2px）
- IAP 弹框不再撑出主窗口滚动条：套用共享弹框外壳，高度封顶视口内、内容内部滚动；Upgrade Log 改为可折叠且默认折叠（进度条常显，升级看进度条即可）
- 终端文件树拖出下载改为单手势：拖拽全程由指针事件掌控，拖出窗口时后台下载到临时缓存、就绪后同一手势移交系统拖放，拖到桌面哪个文件夹就落进哪个文件夹（此前首拖显示禁止图标、松手仅下载到缓存目录的两段式交互已移除）；树内拖到目录移动、拖到终端窗格插入路径行为不变；下载未就绪就松手时保留「缓存武装、再拖一次」降级

## v1.7.17

- 升级弹窗排版修正：正文段落与两个按钮改为居左，标题维持居中
- 组件图标构图主次互换：组件元素图标升为主体（组色单色素描），Nav-Tools logo 缩为右下角白圆角标；组件独立窗口 header 标题栏同步显示该合成图标；已创建的桌面快捷方式需重建以换新图标
- 圆角体系按品牌最新实测修正：普通按钮 8px、popover/菜单 12px、卡片/对话框/面板 16px（此前误用 24px），pill 全圆仅保留给纯图标圆钮/头像/胶囊——普通按钮不再 pill
- 终端下载状态栏改圆环进度：去掉百分比文本，左侧旋转图标换成环形进度弧（弧长即进度，未知总量时为旋转不定态动画，成功/失败配色跟随）；已传/总量的斜杠去掉两侧空格节省宽度
- 修复断线重连横幅文字不可见：文案沿用浅主题 45% 黑令牌，叠在深蓝终端底上近乎纯黑；改浅色文字 + 70% 深色毛玻璃底
- 终端文件树支持拖拽：树内拖到目录即远端移动（同名覆盖弹确认）；拖到终端窗格插入按 shell 转义的路径；拖出应用到资源管理器/桌面即下载（首次拖出先后台缓存到临时目录并提示，60 秒内再拖一次即原生拖放）

## v1.7.16

- 修复 LiDAR 场景空画布出现黄色箭头：车体朝向箭头构造时默认可见，未导入数据时停在原点；现默认隐藏，随首帧数据驱动显示
- 终端打开文件预览时文件树不再消失：预览 tab 没有会话导致侧边栏被隐藏，现回退绑定预览来源会话保持打开；切换不同文件的预览时，文件树自动跟随到该文件所在目录
- 下载状态栏数字定宽防跳动：已传/总量统一同一单位档（如 12.3 / 100.0 MB），预计剩余改 mm:ss 定宽格式，容器设最小宽度；下载速率与预计剩余时间改用最近 1 秒滑动窗口统计，不再逐事件跳变

## v1.7.15

- 终端目录下载改为聚合总进度：SSH/本机递归下载先遍历清单求出总字节，整棵树共用同一进度（已传/总量 + 速率 + 预计剩余时间），不再每个文件跳一次独立百分比；WSL 通道用 du 估算总量
- 修复目录下载的多余文件夹嵌套：WSL 下载不再在本地重建 home/user/... 整棵路径镜像（tar 只打包 basename）；目录下载保存对话框不再产生 name/name 双层
- WSL 下载改流式写盘：tar 输出经管道直写临时文件，不再整包缓冲进内存，移除 8MB 上限，大目录可正常下载；临时 tar 必清理
- 远端文件点击打开为预览 tab：文件内容显示在终端主区域的独立 tab（文档图标、无终端状态点），同文件重复点击复用 tab，预览 tab 不持久化；左侧文件树内嵌预览区移除
- 全局 UI 按 Kimi 品牌设计令牌重设计：引入亮/暗双套设计令牌，品牌蓝 #1783FF 为唯一强调色（Element Plus 主色同步），文字与分割线改透明度灰阶体系，弹窗与卡片 24px 大圆角 + 低透明弥散阴影，悬浮层毛玻璃，交互过渡统一 150–300ms ease-out，文字选中色品牌化；ECharts 图表色板同步；终端底色改品牌深蓝

## v1.7.14

- GNSS 天空图控制面板折叠改为整体滑出动画：面板以负边距平移收起（内容不压缩、不突然消失），折叠/展开按钮换用「面板 + 双箭头」组合图标；过渡期间逐帧协同、落定后精确重算图表尺寸铺满
- LiDAR 场景 goal 标记由箭头改为点标记：滚动 goal 只有位置语义（录制端四元数恒为单位占位，无朝向），箭头会暗示不存在的朝向；隐藏车体箭头时朝向状态仍持续更新
- LiDAR 场景警告列表改为悬浮画布左下角：警告条数随播放帧在 0/2/4 间变化时不再挤占文档流导致画布跳动

## v1.7.13

- GNSS 信号面板新增逐星 SNR 视图：视图下拉切换或在柱状图中点击任意卫星柱子进入，多选最多 6 颗卫星，按历元绘制 SNR 折线（同星座多选按亮度错开分色，缺席历元断点显示）；底层新增按星座-PRN 键控的有界滚动历史（默认 120 历元，随 GGA 历元提交，卫星滑出窗口自动清理并取消选择）
- 修复卫星可见性 Per-satellite timeline 滚动条两端样式怪异：该「滚动条」实为 y 轴 dataZoom slider，默认带描边握柄方块以窗口边缘为中心绘制、端部探出轨道，且 accent 色描边与主题不符；现改为 muted 圆角轨道 + 加深滑块 + 扁平端帽手柄，隐藏中段 moveHandle，对齐仓内原生滚动条风格
- 终端组件独立窗口关闭确认由 Electron 原生弹框改为应用内确认框（双语）：主进程拦截 close 后推送事件，渲染侧确认回报后再终止全部会话并关窗；全仓排查无其它原生 confirm/alert 残留（文件选择/保存对话框属系统功能，保留）
- 终端文件树侧边栏支持拖拽调宽（右缘手柄，220–560px 且不超容器 70%，支持键盘 ←/→）；文件树下方新增底部状态栏：下载中显示文件名与进度（SSH 通道字节级百分比，本机/WSL 通道为不定态），完成/失败终态保留展示
- 修复相机参数手动标定 Ctrl+Enter 发送后输入框失焦：发送期间 textarea 被禁用导致焦点丢失，需鼠标点击才能继续输入；现发送完成后自动恢复焦点，可连续键入命令

## v1.7.11

- 修复终端断线后的重连交互横幅偏左：内容改为居中显示
- 终端分割窗格操作栏折叠态图标由右向双箭头改为左向：操作栏吸附窗格右缘，展开实际是向左长出按钮，图标方向与展开方向一致
- 修复分割窗格操作栏长按拖拽不跟手：长按计时窗口内积累的指针位移此前在激活时被丢弃（锚点重新对齐到当前位置），要再移动一段距离操作栏才开始动；现锚点保持按下点，激活瞬间累计位移立即生效，全程与指针 1:1 跟随
- LiDAR 录像导入增强：只导入单个分片（part_N.mcap）时自动补齐同目录整族分片、加载完整录像，覆盖数据接入文件页签（路径输入/单选/最近文件重开）与单文件拖入；文件页签对分片路径显示「自动补齐」提示；已有多选/多拖合并加载不变

## v1.7.10

- 修复应用切换后数据状态假「已连接」：网络循环重连的在途连接尝试在切换应用（或手动断开）时未被作废，迟到的 open() 成功回调会在 socket 已被销毁后把状态重新置为已连接；现移除/断开设备会一并作废在途尝试，循环重连定时器与在途尝试均即刻终止，切换应用后连接真实断开、循环重连真实停止
- LiDAR 录像回放新增局部地图可视化（配套 E-Wagon-Lidar v1.3.1+ trace 新通道）：场景面板叠加滚动占据栅格（占据/已观测空闲/未知三态，随暗亮主题）与绕障 A* 规划路径图层；决策评分面板新增局部地图状态摘要（隔断/驻车保持/记忆暂停/原因）；旧录像无新通道时图层开关自动灰显；用户手册补充 LiDAR 章节

## v1.7.9

- 修复中文 Windows 系统上 PowerShell 会话中文输出乱码（如 `pnpm dev` 时 Electron 主进程报错显示「鍚姩澶辫触锛?」）：根因是中文系统默认 OEM 代码页为 GBK(936)，ConPTY 按该代码页解码子进程的字节输出再转 UTF-8 给终端，Node.js 等 CLI 输出的 UTF-8 字节被按 GBK 误读；现 PowerShell 会话启动即把控制台输入/输出编码切到 UTF-8（等效 chcp 65001，与 cmd 会话一致），未开启系统级「使用 UTF-8」的机器（如联想拯救者）也不再乱码
- 终端窗格操作栏的拖拽/折叠手柄移到操作栏最左侧：展开后各操作按钮跟随其后，折叠态图标改为右向双箭头（ChevronsRight）提示展开方向，单击折叠/长按拖拽交互不变
- 修复相机自动标定双目标模式可能陷入静默死循环：现场目标 flicker、测距波动反复超限或复验窗口反复失败时，引擎会无限「采样 → 暂停 → 恢复 → 重采」，既不写入参数也不失败（此前仅 90 秒全局超时兜底，期间表现为「标定不停但无任何动作」）；现连续 10 次采样被打断且未取得参数写入或成功即判定失败并给出最近原因，每次参数写入清零计数，正常的短暂干扰不受影响

## v1.7.8

- 修复 PowerShell 会话 cd 切换目录后，终端 GUI 视图 Tab 补全与文件树仍停留在初始目录的问题：实测 ConPTY 不会代报 cwd，现由注入的 prompt 函数在每个提示符处上报 OSC 9;9（中文目录名同样正确），git-bash/WSL 原有上报不受影响
- 终端 GUI 视图输出中的 http(s) 链接可点击：链接独立成段（括号/引号不入链、结尾中英文标点自动剥除），点击在系统默认浏览器打开；链接 query 中的路径片段不再误判为文件路径，目录列举输出也不再把 URL 当文件名
- 终端窗格操作栏可折叠：拖拽手柄单击折叠/展开（折叠后仅余手柄并换为展开图标，手柄位置不动可原位再点），长按进入原有沿右缘拖拽；未达长按的快速甩动判为误触
- 终端路径识别新增列表模式：ls/ll/dir/gci/tree 等目录列举命令输出中的裸文件名（无分隔符/扩展名）也作为可点击候选，sudo/time 等包装器穿透，权限位/日期/时间/大小列按模式滤除
- 终端 GUI 视图新增命令块预览导航条：逐块一条（状态点 + 命令单行截断），点击跳转并高亮，主视图滚动以 25% 锚线跟踪当前块；同批合入第三批 Warp 交互——shell 家族驱动的输入行/块头语法着色、路径补全候选来源标注、OSC 9;4 进度、OSC 9/777 通知、OSC 7/9;9 cwd 展示
- 修复组件桌面快捷方式角标辨识度：terminal 与全部 lidar/gnssraw 组件此前角标整段缺失退化为纯应用 logo，现按借用表全覆盖图形并按组件组着色（GNSS 绿/相机蓝/LiDAR 紫/GNSS-Raw 青）；角标直径减半更精致，组件独立窗口任务栏与 Alt+Tab 图标同步角标

## v1.7.7

- 相机自动标定接入固件标定开关 `set_calibParam`（2026-10 固件新增）：启动标定自动置 1（串口全量上报，解除非跟随目标 ≤1.5 m 距离过滤），成功/失败/停止均自动归 0，启动中途失败也会尽力恢复；解锁 1.2 m + 2.0 m 双目标标定；人数核对提示区分开关状态；恢复核对清单新增「标定开关已恢复 0」项；手动命令下拉补充 set_calibParam / read_calibParam
- 组件桌面快捷方式完善：双击快捷方式冷启动直达组件独立窗口；开发模式下拒绝创建快捷方式（避免生成指向 node_modules electron 的坏入口）；独立窗口的「创建桌面快捷方式」入口移入标题栏；快捷方式入口图标统一为方框外开箭头；主界面快捷方式按钮改为仅生成快捷方式、保存位置可选

## v1.7.6

- 终端 GUI 视图对齐 Warp 交互（第一批）：输入行升级为多行编辑器——Alt/Shift+Enter 换行、最多 8 行自动增高、光标可在多行草稿任意移动，裸 ↑/↓ 先在行间移动、到首末行才翻历史且翻阅前的草稿自动还原；输入历史按会话类别（本机同 shell / 同 WSL 发行版 / 同 SSH 主机）持久化，重启保留，xterm 视图里敲的命令并入同一份；新增命令面板 Ctrl+Shift+P（模糊过滤全部工作台动作，可在设置中改键）；Ctrl+↑/↓ 与 Alt+↑/↓ 等效跳转提示块；点击块区空白自动聚焦输入行
- 终端 GUI 视图对齐 Warp 交互（第二批）：命令块右键菜单（有选区时「复制所选」+ 复制命令/输出、重新运行、折叠，路径链接与文件树内保留原生菜单）；向上翻阅历史块后右下角浮现回底按钮，一键回最新输出并恢复吸底；块头新增「复制命令」按钮
- 组件独立窗口快捷方式：应用选择器中每个组件徽章（两行流式布局，按卡片宽度动态收纳，余下收进 +N 弹层）、组件卡片头部 ↗ 按钮均可一键把该组件单独开成桌面独立窗口（原卡片保留在布局中，实时数据照常路由）
- 组件桌面快捷方式：卡片 ↗ 按钮右键或组件独立窗口内悬浮按钮，可在桌面创建真正的 Windows 快捷方式——双击直达该组件独立窗口，图标为 Nav-Tools 主图标叠加组件角标；应用改为单实例运行（避免多实例抢占串口/设备连接），已运行时双击快捷方式直接在现有实例中开窗
- 修复降级提示条「切回终端视图」按钮被窗格头部浮层遮挡无法点击的问题

## v1.7.5

- 数据接入弹框重构为「数据源配置」「应用连接」两个主 Tab：配置区（文件/串口/网络）回归单一职责，应用连接卡片移入独立 Tab，不再常驻弹框顶部
- 应用连接总览按当前应用包含的组件自动派生：GNSS 显示主数据源卡（协议/端点跟随数据源类型）、相机显示控制 TCP + RTSP + SSH 测量三卡、LiDAR 显示 MCAP 录像卡、GNSS-Raw 显示 RTCM/RINEX 文件卡；修复原实现写死相机通道、任何应用下都显示的问题
- 卡片动作统一为两类：「去配置」自动切换主 Tab 并定位到对应配置页；专属通道（如 SSH 测量）支持直接连接/断开
- 通道状态轮询仅在应用连接 Tab 可见时执行；当前应用无相关通道时显示空态提示

## v1.7.4

- GNSS-Raw 大数据文件加载体验：解码进度条并入底部工具栏（文件名 + 百分比 + 细轨道条，形态对齐时间轴控件，竖排工具栏仅显示百分比）；数据接入弹框点「确定」后立即关闭、后台解码，不再挡住进度显示；六个分析面板恢复纯文字加载态
- 修复 GNSS-Raw 各分析面板在数据先于面板加载时图表空白的问题；卫星可见性新增逐星时间线甘特图
- 卫星可见性面板视觉升级：分星座卫星数由堆叠柱改为折线（每星座细线 + 总数粗线，与 GNSS 信号组件 NSat 视图形态一致，消除系列间遮挡）；逐星时间线对齐观测质量报告风格——星座分组彩色标题行、浅色填充 + 深色描边圆角横条、行末可见率百分比标注、底部观测历元刻度带（连续段粗条、孤立历元 tick）
- open-gnss-wasm 升级 0.1.1：MAXPRNCMP 46→63，BDS-3 高编号卫星（PRN 47-63）的星历/观测不再被拒，1042 报文译码失败清零

## v1.7.3

- 修复取消连接后无法立即重连的问题：`network-connect-cancel` 等 IPC handler 漏注册导致取消从未到达主进程，旧连接尝试的迟到回调又会清掉新尝试的连接中状态，需等待约 20 秒系统级超时后才能再次操作；现在取消立即生效、可马上重新连接
- 修复 IAP 固件/配置导入与绘图配置导入的文件读取通道未注册导致的静默失败
- 主进程不再把正常取消/替换连接尝试以异常形式刷入控制台
- 界面优化：连接开关「连接中」状态改为圆形橙色图标，与断开(红)/已连接(绿)统一为圆形图标家族；「应用连接」总览改为卡片式布局，状态更一目了然

## v1.7.2

- 更新提示优化：新版本提示与“正在后台下载…”说明统一为次要色显示，文案间增加分隔符，不再出现颜色不一致
- 数据接入新增「应用连接」总览：集中展示相机应用的全部连接通道——相机控制(TCP 8080)、相机视频(RTSP 8554)、相机测量(SSH 22)的实时状态，SSH 测量通道可在总览中直接连接/断开
- 连接开关交互完善：连接尝试进行中滑块移至右侧并橙色闪烁(信号图标)，此时点击开关即终止当前连接并复位；连接成功转绿色、失败回左侧红色
- 修复循环重连与手动终止场景下误报“连接已取消”提示的问题；循环重连模式下连接失败与断线改为静默重试，不再反复弹框
- 脚本注入、IAP 固件/配置导入、绘图配置导入、数据接入文件载入统一切换为带独立目录记忆的原生文件对话框，各模块互不影响
- 移除数据接入中 LiDAR MCAP 的冗余提示文案

## v1.6.2

- 相机自动标定简化：移除几何参数门控与写入回读，表单参数即为下发真值——启动时整组下发并等待设备生效后开始搜索；标定失败/停止自动回写表单基线
- 观测生命周期自动化：设备连接并停留在标定页即自动开始观测；断开连接或离开页面自动停止（标定运行中会等其安全结束后再停，不中断任务）
- 相机参数默认 OFFSET 调整为 -22；height/OFFSET 输入精度提升至 3 位（与设备协议一致）；连接设备后自动回填当前参数作参考；双目标选项解锁
- 终端 WSL 会话文件树修复：wsl.exe 位置参数在部分环境下丢失导致无法列目录，现以 POSIX 转义内联路径
- 终端文件树支持右键下载文件/文件夹到本机（本地/WSL/SSH 三通道，目录递归），并支持复制路径
- 终端文件树在删除/重命名/刷新后保持已展开目录不再折叠
- 数据接入：连接中点击开关即终止当前连接尝试；循环重连模式下连接失败与断线不再反复弹框提示
- 文件选择对话框按模块独立记忆上次目录（数据接入/脚本注入/IAP 固件与配置/绘图配置/终端上传下载互不影响）

## v1.5.3

- 相机参数新增**自动标定**：经 SSH 旁听相机板 ttyS6 的 INSSEG 报文（约 47 Hz），单/双目标模式按人员独立配置参考距离与合格区间；OFFSET 有限步搜索（粗调 + 二分细调）并通过独立窗口复验，历史表标注初验/复验阶段
- 参数写入全程 `read_params` 回读核对：启动时自动同步 OFFSET 基线（height/FOV 几何常量不一致则拒绝启动），每次写入确认设备已应用，失败立即停止自动调参
- 标定结束自动恢复现场：失败/停止自动回写标定前参数并核对；**标定结束后观测持续运行**，直到人为停止观测才拆除测量通道并核查 strace 残留与 TracerPid，恢复核对清单三项可视化
- 新增**脚本注入**：本地 shell 脚本经 SFTP 上传相机板 /tmp 限时执行（1~600 秒），输出实时回显，结束后自动删除远端脚本，支持随时停止
- 相机视频移除 Paddle OCR 标签识别，连带移除 onnxruntime 依赖与模型资源，安装包显著减小
- 观测生命周期修复：停止观测后可立即重新观测，不再报“测量通道已存在”；标定页启动后自动置底跟随标定信息

## v1.5.2

- 修复消息面板拖选复制时多出十几行无关内容的问题：虚拟滚动复用 DOM 节点导致行的 DOM 顺序与视觉顺序不一致，库在滚动停止约 300ms 后才重排；现在在拖选开始前主动重排，复制所见即所选
- 终端 GUI 输入行新增 Warp 风格灰字历史建议（→ 键接受），命令补全纳入当前会话的目录路径候选
- 终端支持 PowerShell 的 OSC 133;C 命令捕获，Windows 本地终端也能正确划分命令块
- 终端输出中的目录路径可在命令块内展开懒加载文件树，与侧边文件树面板复用同一组件；三种目录通道统一限制 2000 条并显示截断提示
- 预设命令模板新增 `{{name:bool}}` 布尔参数；支持从当前会话工作目录的 `.nav-tools/terminal-presets.json` 加载只读项目级预设，与全局预设合并并标注作用域
- 修正 system shell 在 Windows/Unix 平台上的转义家族判定；Electron 主进程与 preload 纳入严格 TypeScript 检查并串联进构建命令
- 终端事件总线与翻译函数改为 Vue 依赖注入，TerminalService 的文件系统、PTY、SSH 等宿主能力收敛到 TerminalServiceHost

## v1.5.1

- 更新安装改为 oneClick 进度条窗口：点击“立即重启”后显示安装进度，窗口可最小化，不再有安装向导页（手动运行安装包同样直接安装到默认目录）
- 修复 GitHub Actions Ubuntu 构建失败：pnpm 在 Linux 下会把 `--` 原样拼入脚本尾部，导致 `--publish never` 失效、electron-builder 误尝试发布并报 GH_TOKEN 缺失；改为显式 `build:dir` + `electron-builder --publish never`
- 终端窗格的操作栏（向右/向下分割等图标）新增拖动手柄，可沿右侧上下移动，水平方向始终吸附右侧
- 修复 WSL 终端在未知当前目录时打开文件树报 “unable to list directory”：相对路径不再错误拼接宿主机进程目录

## v1.5.0

- 终端命令感知渲染（批次 1-4）：嗅探命令语义，对 `ls` 等目录列举呈现文件树视图，`cat` 渲染 Markdown 为格式化内容，按 Warp 风格策略实现而非复制其代码
- 新增文件树面板与预设命令面板（批次 2）：文件树支持本机/WSL/SSH 三通道路径访问与懒加载；预设命令面板提供常用命令一键执行
- 预设命令 L2 表单工作流（批次 3）：参数化模板表单，参数值在主进程按会话自身 shell 家族（posix/powershell/cmd）转义，杜绝注入
- 命令补全与块间导航（批次 4）：基于高频命令规格表的前缀补全，以及 Alt+↑↓/Alt+E 的块间跳转与错误块定位
- 修复 bash 注入把 stderr 永久重定向导致输入回显不可见的问题（原始视图输入命令看不见、回车后才见输出）
- GUI 视图块头滚动时吸顶，长 `cat` 文档可随时折叠，便于快速回到更早的块

## v1.4.5

- 终端采用 Orca 默认的 Ghostty Dark 配色，统一背景、前景、光标、选区与 ANSI 16 色，提升着色输出的鲜明度和辨识度
- 终端支持 `Ctrl+V` 稳定粘贴，通过系统剪贴板桥接读取文本，并避免单次按键重复粘贴

## v1.4.4

- 数据接入 NETWORK 配置改为统一两列网格布局，多行输入框左边界对齐；新增持久化的循环重连开关，连接失败或断线后按固定间隔自动重连
- 底部数据连接开关在点击后立即显示进行中反馈，失败时不再长时间无响应
- 相机视频与数据接入 NETWORK 共用 IP 和循环重连开关，相机配置仅保留流协议、端口与路径后缀
- 修复恢复终端时出现欢迎语重复、PROMPT_COMMAND 回显和 `;185R` 乱码的问题：SSH 不再注入启动命令，恢复的历史缓冲在回放前剥离终端查询/应答序列
- 终端标签的活动动画只对真实输出显示，输入回显不再触发
- 修复终端快捷键被不可见遮罩层误判拦截导致无响应的问题
- 终端重连不再弹出连接对话框，直接使用当前配置与安全存储凭据原位重连（凭据缺失时才回退对话框）

## v1.4.3

- 终端标签增加忙状态指示：有输出/刷新时状态圆点变为同尺寸的橙色残缺旋转环
- 同一标签下连接参数相同的 SSH 终端共享登录状态；其中一个重连成功后，其余断开的终端自动静默重连
- 终端自动跟踪当前工作目录（OSC 7），重启应用或重连后恢复到此前的目录（支持 WSL、Git Bash、bash 远端）
- 终端补齐 ANSI 16 色（Nord 调色板），ls、grep、git 等着色输出多彩可读
- 更新提醒不再展示版本更新日志，仅提示有新版本
- 修复点击“立即重启”更新时弹出安装向导的问题，自动更新全程静默安装（手动运行安装包仍保留安装引导）
- 修复 GitHub Actions Ubuntu 构建因 Electron 下载请求失败导致的构建中断

## v1.4.2

- 数据接入的串口端口刷新按钮增加旋转反馈，并覆盖端口扫描的完整过程
- 修复终端拆分或切回应用时偶发输出 `;33R`、`;72R` 的问题，历史缓冲回放不再向在线会话回写终端响应
- 终端改为右键复制选中文字、无选区时右键粘贴，并移除导致 `Ctrl+V` 重复粘贴的额外处理
- 终端标签支持拖拽换位；每个标签共享一个可切换的 SFTP 面板，拆分窗格不再重复创建文件面板
- 移除终端悬浮端口转发入口，端口转发继续在 SSH 连接设置中集中配置
- 断开和重连入口移动到终端内容底部，保留当前终端上下文并支持原位重连
- SSH 新连接默认使用密码认证；连接成功后可通过系统安全存储加密记住密码或私钥口令
- SSH 连接中的请求可随时中断，主进程会同步终止底层连接与通道创建
- 右下角通知增加关闭按钮，同时保留自动消失行为

## v1.4.1

- 应用选择器支持拖拽排序，拖动时相邻应用卡片会平滑让位，并持久化用户自定义顺序
- Terminal 的新建标签按钮改为终端类型菜单，可直接选择本地 Shell、WSL、SSH 或空终端
- 优化 Terminal 标签栏状态圆点与新增按钮布局；拆分操作改为独立的“向右拆分”和“向下拆分”按钮
- Terminal 快捷键迁移到设置页面并按组件分类，支持录入自定义组合键、冲突校验和恢复默认
- SFTP 文件面板支持鼠标拖拽和键盘调整宽度
- Terminal 会持久化活动标签、分割布局和终端类型；重启后自动恢复本地 Shell/WSL，SSH 保留连接信息并重新认证
- 终端断开或异常退出时在原窗格显示状态与重连入口，支持原位重建会话
- 修复 SSH 创建请求长期停留在“正在连接”、关闭会话后的延迟 resize 报错，以及 Windows 终端无法使用 Ctrl+V 粘贴的问题

## v1.4.0

- Raw Messages 移除通用文件发送，新增复用当前串口的 IAP 固件升级；内置 IGK IAP 模板，并支持高级协议配置、命名模板、JSON 导入导出、多种校验算法、三次重试、真实 ACK 进度及串口连接恢复
- 新增 Terminal 通用组件，支持 Windows 本地 PowerShell、CMD、Git Bash、WSL，以及 Linux/macOS 系统 Shell
- Terminal 支持 SSH 密码、私钥和 Agent 认证，读取常用 `~/.ssh/config` 配置，并提供主机指纹首次确认与变更拦截
- Terminal 支持标签页、向右/向下递归分屏、空终端或继承会话、布局恢复，以及组件分离/还原时保持活动会话
- 新增远程 SFTP 文件面板，支持上传、下载、新建目录、重命名、删除和拖拽上传
- 新增 SSH Local、Remote 和 SOCKS 动态端口转发，多规则可独立启停，单条规则失败不影响 SSH 主会话

## v1.3.1

- 设置页面改为整页设置
- 新增版本更新功能：自动检查更新、弹框提醒、自动下载
- Camera Video 组件新增循环重连开关
