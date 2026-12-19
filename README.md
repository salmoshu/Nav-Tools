# Nav-Tools

**串口调试与 GNSS 数据分析工作台**

接上设备，边收发消息边看遥测曲线。拖入 GNSS 日志，沿时间轴查看轨迹、定位状态和卫星信号。

[**下载 Windows 版**](https://github.com/salmoshu/Nav-Tools/releases/latest) · [更新日志](release-notes.md)

## Serial · 串口调试

给设备发一条命令，在同一个工作区查看原始回复和数值变化。适合固件联调、台架测试和快速排查通信问题。

![Serial 工作区实拍，左侧是目标转速与实测转速曲线，右侧是串口消息和发送框](doc/readme/serial-workspace.png)

*示例使用模拟串口遥测。Plot 对比目标转速和实测转速，Messages 保留原始数据。*

- **收发消息** 支持 ASCII / HEX，可配置波特率、RTS / DTR 和循环发送频率。
- **观察曲线** 从 JSON、CSV 等数据中选取字段，支持单轴或双轴绘图。
- **排查通信** 筛选、暂停滚动或保存原始消息，把异常和对应的曲线变化对上。

## GNSS · 定位与卫星分析

接入串口、TCP 或 UDP 实时数据，也可以直接打开录制文件。轨迹、天空图、信号强度和原始消息可以一起看。

![GNSS 工作区实拍，显示定位轨迹、卫星天空图、信号强度和 NMEA 消息](doc/readme/gnss-workspace.png)

*示例使用同一份 NMEA 日志回放轨迹、卫星信号和原始消息。*

- **定位与回放** 沿时间轴查看轨迹、定位质量、速度和在用卫星数。轨迹可在网格与地图间切换，已浏览的地图瓦片可在重启后复用。
- **RTCM3 单点定位** 对具备观测数据和所需星历的实时流或文件运行内置 SPP，输出 GGA、RMC、GSV 和 GSA。
- **卫星与多频信号** 用天空图查看卫星位置，按频点或单颗卫星查看 C/N₀。可在全部卫星 `All` 和参与解算的卫星 `Used` 之间切换。

## 开始使用

从发布页下载 `Nav-Tools-Windows-*-Setup.exe`。安装后选择 **Serial** 或 **GNSS**，通过 `Input` 接入数据，也可以把日志拖入工作区。

### 双天线定位定向（Moving Base）

把 StarRTK-OG 2.0.10 的 `.mb.pos` 或 `.mb.csv` 拖入 **GNSS**。两者都含 36 列，可自动识别，也可手选 POS 解析。轨迹面板首次打开 **偏差图**，已有视图偏好时沿用上次选择。手动选择 **定向图** 或 **基线诊断** 后，再次加载 Moving Base 数据会恢复该视图。普通 POS 文件仍使用上次选择的常规视图。

在 **定向图** 中，点击底部状态带可跳到某个历元。上排表示定位质量，下排表示航向有效性。有效率按已记录的历元数计算。

![转弯仿真第 33 个历元，Rover 航向 37.62°，俯仰 2.81°](doc/readme/gnss-moving-base.png)

*同一历元切到 [基线诊断](doc/readme/gnss-moving-base-diagnostics.png) 并选择 Base，可核对另一端坐标和 1.2 m 杆长。*

- **位置** 只在 Rover 和 Base 之间切换。网格和地图默认以 Rover 为彩色主轨迹、Base 为蓝色虚线。选中 Base 后，蓝色虚线显示 Rover。当前点、跟随中心、统计及双击回放都跟随主轨迹，坐标原点保持不变。解状态仍表示 Rover 的解质量，独立参考文件对比仍使用 Rover。
- **天线连线** 网格、地图和罗盘内的蓝色箭头始终从 Base 指向 Rover。取消勾选“显示 Base 轨迹”或“显示 Rover 轨迹”只隐藏虚线。两端有坐标且水平方向可判定时，即使航向无效也会画出连线箭头。
- **姿态** 解算基线从 Base 指向 Rover，罗盘外圈指针显示解算器已修正安装角的有效航向。真北为 0°，顺时针增加。角度曲线过北时连续展开，航向和俯仰分别按有效标志断开。
- **基线诊断** 查看 ENU 分量、基线长度、杆长误差、相位残差峰值、双端时差和 Ratio。角度标准差在定向图的 **角度精度** 中查看。Q1 说明双天线相对解固定，绝对位置精度仍受移动基站坐标影响。
- **缺测** Q5 单点回退保留 Rover 坐标，Base 轨迹断开，天线连线箭头和姿态留空。旧版 27 列 CSV 缺少完整 Q、卫星数、Ratio 和协方差，缺坐标的历元只保留状态。

在 **GNSS-Lib** 的 StarRTK 后处理或实时任务中，选择 `movingbase` 模式，配置两端观测输入、杆长、安装角和质量门限。推荐选择 `.mb.pos` 或 `.mb.csv`。对应 YAML 为 `pos1-posmode: movingbase` 和 `out-solformat: moving-base`，逗号分隔时再设 `out-fieldsep: ","`。旧版格式使用 `out-solformat: moving-base-csv`。结果可直接查看或转到 GNSS 回放。

只需位置和真航向时，可选择 NMEA，开启 `out-nmeahdt` 或 `out-nmeaths`。HDT 和 THS 关联到同一历元的 GGA，THS 有效标志优先。收到无效 THS、进入新历元或实时航向超过 2 秒未更新时，旧箭头消失。RMC 航迹角不参与航向显示。NMEA 无法还原 Base 坐标、俯仰或基线诊断。

### 从其他软件打开 GNSS

支持轨迹启动参数的桌面版可以直接载入 POS、Moving Base CSV 或 NMEA。CSV 须在文件前 64 KiB 中包含可识别的 Moving Base 记录。主轨迹使用 `--gnss-track`，可选的参考轨迹使用 `--gnss-reference`，可重复指定最多 4 条。两者都使用绝对路径。参考轨迹按参数顺序载入，默认只显示第一条。指定 `--gnss-hide-references` 或第一条解析失败时，所有载入的参考轨迹都保持关闭，可在“参考轨迹管理”中打开。已有窗口会保留当前数据，新请求会打开独立的 GNSS 窗口。

```powershell
& ".\Nav-Tools.exe" "--gnss-track=D:\轨迹\solution.nmea" "--gnss-reference=D:\轨迹\truth.pos" "--gnss-reference=D:\轨迹\reference.pos"
& ".\Nav-Tools.exe" "--gnss-track=D:\轨迹\turn.mb.csv"
```

使用源码时先执行 `pnpm run build:dir`。可用 `node tests/desktop/gnss-launch.mjs` 在独立配置目录验证双轨加载和再次启动。

其他工作区仍在完善。Nav-Tools 以 [MIT 许可证](LICENSE) 开源。
