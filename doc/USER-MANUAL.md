# Nav-Tools User Manual

> Nav-Tools is an Electron + Vue 3 workbench for robot development and debugging.
> It organizes dockable windows into **applications**, ingests real-time data,
> visualizes it, and drives devices over serial, network and SSH.
>
> - Download: <https://github.com/salmoshu/Nav-Tools/releases>
> - This manual replaces the legacy `Nav-Tools使用手册V1.2` Word/PDF documents.

---

## Table of Contents

1. [Overview](#1-overview)
2. [Installation and First Launch](#2-installation-and-first-launch)
3. [Applications and Layout](#3-applications-and-layout)
4. [Data Sources (Input)](#4-data-sources-input)
5. [Window Reference](#5-window-reference)
6. [IAP Firmware Upgrade](#6-iap-firmware-upgrade)
7. [Terminal](#7-terminal)
8. [Settings](#8-settings)
9. [Keyboard and Mouse Reference](#9-keyboard-and-mouse-reference)
10. [Troubleshooting](#10-troubleshooting)

---

## 1. Overview

### 1.1 What Nav-Tools Does

Nav-Tools gives you a workspace where every debugging task is a window you can
drop into an application, resize, detach, or run full screen. A single
**Input** dialog configures every data source, so windows share connections
instead of each asking for a port again.

### 1.2 Core Concepts

| Concept | Meaning |
|---|---|
| **Application** | A named collection of windows with its own theme color and icon. Built-ins: GNSS, Motor, Camera. You can create your own. |
| **Window** | A functional panel (Plot, Terminal, Camera Video, Sky Plot, …). Windows are independent of applications — the same window can appear in several applications. |
| **Data source** | A connection configured once in `Input`: file, serial port, TCP, UDP, or RTSP camera. |
| **Parser** | How incoming bytes are interpreted: `Raw`, `JSON`, or `NMEA`. |
| **Layout** | The position and size of every window in an application. Saved automatically. |

### 1.3 Available Windows

| Category | Window | Purpose |
|---|---|---|
| General | **Plot** | Plot numeric fields over time; configurable fields, colors, sliding window, dual axis |
| General | **Raw Messages** | View, filter, pause and save raw messages; run IAP over the current serial port |
| General | **Terminal** | Local shells, WSL and SSH; split panes, SFTP, port forwarding |
| General | **Camera Video** | Play an RTSP stream; zoom, pan, on-screen status |
| Flow | **Flow Deviation** | Analyze Flow trajectory and deviation |
| GNSS | **GNSS Deviation** | Positioning trajectory and fix status |
| GNSS | **GNSS Signals** | Satellite signal strength and status |
| GNSS | **Sky Plot** | Satellite azimuth/elevation distribution |
| GNSS-Raw | **Frame Stats** | RTCM stream statistics: valid/CRC-error frames, per-type message counts, station info |
| GNSS-Raw | **Visibility** | Per-constellation satellite visibility and sampling completeness over time |
| GNSS-Raw | **GF Combination** | Geometry-free carrier combination per satellite: cycle-slip and ionospheric drift check |
| GNSS-Raw | **Pseudorange Noise** | Per-frequency pseudorange noise (median / RMS / P95) by constellation |
| GNSS-Raw | **SNR Distribution** | Signal-strength histograms per constellation and frequency |
| GNSS-Raw | **Ephemeris Events** | Broadcast ephemeris updates: iode changes/flaps, expiry, per-type decode failures |
| Motor | **Motor Parameters** | Read, configure and write motor parameters |
| LiDAR | **LiDAR Scene** | MCAP replay 3D scene: point clouds, candidate/best paths, local occupancy grid and A* path, footprints and goal |
| LiDAR | **DWA Scores** | Per-candidate DWA scores, elimination reasons and decision summary |
| LiDAR | **Command Curves** | Command/odometry/score time series linked to the playhead; click to seek |
| LiDAR | **Message Inspector** | Decoded message of the current frame as a JSON tree |

---

## 2. Installation and First Launch

### 2.1 Run the Released Build

Download the installer for your platform from the
[releases page](https://github.com/salmoshu/Nav-Tools/releases) and install.

### 2.2 Run from Source

```bash
git clone https://github.com/salmoshu/Nav-Tools.git
cd Nav-Tools

# Optional: use a China mirror for Electron downloads
echo "electron_mirror=https://npmmirror.com/mirrors/electron/" >> .npmrc

pnpm install
# If pnpm asks to approve build scripts, approve: electron, esbuild, ffmpeg-static
pnpm approve-builds

pnpm run dev
```

### 2.3 First Launch

The **application selector** opens first:

1. Pick a built-in application (GNSS / Motor / Camera) or create a custom one.
2. Open `Input` in the toolbar to configure your data sources.
3. Drag a window header to move it; drag its bottom-right corner to resize.
4. Use the buttons in a window header to detach, maximize, or remove it.
5. Dialogs close with `Esc` or by clicking outside.

---

## 3. Applications and Layout

### 3.1 Managing Applications

- The application editor lets you set name, description, theme color, icon and
  which windows the application contains.
- 20 application icons are provided.
- Application cards can be drag-reordered; the custom order is persisted.

### 3.2 Window Operations

| Action | How |
|---|---|
| Move | Drag the window header |
| Resize | Drag the bottom-right corner |
| Auto-layout | Toolbar action |
| Save layout | Automatic; layouts are persisted per application |
| Full screen | Button in the window header (the header adapts to light/dark theme) |
| Detach | Button in the window header — the window becomes an independent OS window |
| Restore | In a detached window, restore it back into the main window |
| Keep on top | Available for detached windows |

Detached windows show the window name in their title bar.

### 3.3 Multiple Windows

An application can be opened on its own, and any window can be detached.
All of them share the same data sources.

### 3.4 Themes

`Settings → Theme`: follow system, light, or dark.

---

## 4. Data Sources (Input)

`Input` in the toolbar is the single place to configure every source. Parameters
are persisted, so you configure a connection once.

| Source | Configured here |
|---|---|
| **File** | Path to a recorded file for replay. Text logs replay through the timeline; `.mcap` loads onto the LiDAR timeline; RTCM3 captures (`.rtcm3/.rtcm/.rtc/.rt3`, including extension-less captures, auto-detected by frame sync + CRC) and RINEX files (`.rnx/.obs/.nav/.glo/...`, obs+nav pairs may be multi-selected) decode into the GNSS-Raw analysis dataset |
| **Serial port** | Port, baud rate and framing |
| **TCP** | Host and port |
| **UDP** | Host and port |
| **Camera RTSP** | RTSP URL, e.g. `rtsp://192.168.3.14:8554/rgbstream` |

Only one workspace window holds the primary serial or network connection at
a time. Disconnect it in that window before connecting from another. A loop
sender waits for the preceding write and stops on failure or disconnection.

Start recording after connecting to a live source. The log contains the
original incoming bytes, including binary messages. ASCII and HEX are display
choices. Keep the accompanying `.tag` file for receive-time playback. The
Messages panel provides a separate text export.

**Parsers**

| Parser | Use for |
|---|---|
| `Raw` | Undifferentiated byte/text streams |
| `NMEA + RTCM3` | Verified interleaved NMEA and RTCM3 frames from a live connection or a mixed file |
| `JSON` | Structured JSON messages |
| `NMEA` | GNSS NMEA-0183 sentences; when selected, file content is parsed as NMEA regardless of whether the file ends in `.log`, `.txt`, `.pos` or another suffix |
| `RTKLIB POS` | Open-GNSS/RTKLIB text solutions; reads header-described LLH, ECEF XYZ and ENU layouts, including calendar-time and GPS-week/time-of-week rows |

---

## 5. Window Reference

### 5.1 Plot

Plots numeric fields over time. Configure which fields to draw, their colors,
the sliding window length, and optionally a second Y axis.

### 5.2 Raw Messages

Shows the incoming stream with filtering, pause and save. When a serial port is
connected, this window also exposes the **IAP** entry (see §6).

### 5.3 Camera Video

1. Add `Camera Video` to an application.
2. Configure the RTSP URL in `Input → Camera RTSP`. You can also click the
   source info below the picture to jump straight to the configuration.
3. Click **Play** to connect; **Pause** stops it and **Play** restarts it.
4. Scroll to zoom; when zoomed, drag with the left button to pan; double-click
   resets to the original scale.
5. The client tries UDP first and automatically falls back to TCP when the
   connection fails or no frame arrives in time, showing a more specific FFmpeg
   error message.

> RTSP playback relies on the Electron main process and the bundled FFmpeg, so
> it is only available in the desktop build.

### 5.4 Flow Deviation

Analyzes Flow trajectory data and its deviation from the reference path.

### 5.5 GNSS Deviation

Displays the positioning trajectory together with the current fix status.

### 5.6 GNSS Signals

Per-satellite signal strength and status.

### 5.7 Sky Plot

Satellite distribution by azimuth and elevation.

### 5.8 Motor Parameters

Reads, edits and writes motor parameters to the connected device.

### 5.9 GNSS-Raw (Raw Data Analysis)

The GNSS-Raw application decodes RTCM3 captures (mixed RTCM3 + NMEA streams are
supported) and RINEX observation/navigation files with the Open-GNSS decoder
compiled to WebAssembly, and builds a columnar dataset for offline raw-data
analysis. It is aimed at GNSS R&D workflows: observation quality and
ephemeris-update anomaly investigation.

1. Add the **GNSS-Raw** application (it ships with six panels).
2. Load data via `Input → File` (select or paste the path) or simply drop the
   file(s) onto the main window:
   - **NMEA + RTCM3** supports `.nmea&rtcm` captures. Use the mixed-message
     toolbar button to inspect checksum failures, unknown offsets and message
     counts. Export either protocol to retain the original bytes of verified
     frames in arrival order. The original file retains all bytes. For a live
     source, record first and reopen the file to export it.
     RINEX observations require suitable RTCM observations and a reliable
     date from RMC or ZDA. Check the receiver configuration to identify the
     station before comparing a receiver fix with a computed solution.
   - **RTCM3** — one capture at a time (`.rtcm3/.rtcm/.rtc/.rt3`); files without
     an extension are sniffed for RTCM3 framing, so raw capture dumps work too.
   - **RINEX** — observation and navigation files (`.rnx/.obs/.nav/.glo/...`,
     RINEX 2 names like `.25o/.25n` included) are detected by name and by the
     `RINEX VERSION / TYPE` header label. An obs+nav pair of the same station
     can be selected or dropped together; the files are merged into one dataset.
3. Decoding runs in a background worker; all six panels share the resulting
   dataset.

- **Frame Stats** — stream totals (bytes, valid frames, CRC errors, decode
  failures), per-message-type counts (MSM, ephemeris, proprietary) and station
  (antenna position) events. For RTCM sources the header also offers
  **Export RINEX**, which converts the capture to RINEX 3.04 files (obs + nav,
  one per constellation) via the Open-GNSS convrnx engine and downloads them in
  the browser.
- **Visibility** — stacked per-constellation satellite counts over time,
  sampling interval/completeness, and a per-satellite visibility table.
- **GF Combination** — geometry-free carrier combination (λ1L1 − λ2L2) for a
  selected dual-frequency satellite; the linear drift rate highlights
  ionospheric drift, and steps in the series reveal cycle slips.
- **Pseudorange Noise** — epoch-differenced code-minus-carrier noise aggregated
  per constellation/frequency (median, RMS, P95, outlier rate).
- **SNR Distribution** — 1 dB histograms of signal strength per constellation
  and frequency slot.
- **Ephemeris Events** — per-satellite iode/iodc change counts, flap detection
  (repeated changes within one hour), expired ephemerides (age beyond fit
  interval) and per-message-type decode failures (e.g. GLONASS string errors).

> GNSS-Raw analyzes recorded files only; live serial RTCM streaming is not
> wired into these panels yet.

### 5.10 LiDAR Replay (MCAP)

The LiDAR application replays MCAP decision traces recorded by the
E-Wagon-Lidar on-board `--trace` sink (ROS 2 profile, CDR). It ships with four
panels plus a toolbar timeline.

1. Load a recording via `Input → File` (multi-select the `part_N` shards of one
   session) or drop the `.mcap` file(s) onto the main window. Importing a single
   `part_N.mcap` shard (typed path, single pick, one-file drop, recent entry)
   auto-expands to the whole shard family in that directory.
2. Drive playback from the toolbar timeline: play/pause, ±1/±10 frame step,
   speed (×0.25–×8) and loop. Space / ← / → / Home / End shortcuts work while
   any LiDAR panel is open. The timeline info button opens the topic table
   (per-topic scene visibility), the session fingerprint and load problems.

- **LiDAR Scene** — raw/filtered point clouds, planned obstacles,
  candidate/best paths, footprints, rolling goal and odometry trail. Recordings
  that contain the local_map channels additionally show the `/local_map`
  occupancy grid (occupied cells in a warm color, observed-free cells faint,
  unknown cells transparent) and the `/local_map_path` A* path (purple). On
  older recordings without these channels the corresponding toggles are greyed
  out.
- **DWA Scores** — per-candidate score table with elimination reasons and a
  summary strip; local_map status chips (blocked / nav hold / memory paused /
  reason) appear when the trace carries those fields.
- **Command Curves** — cmd/odom/scores time series linked to the playhead.
- **Message Inspector** — decoded message of the current frame as a JSON tree.

Topic visibility, speed, loop and follow-robot preferences are persisted.

---

## 6. IAP Firmware Upgrade

IAP reuses the **currently open serial port**, so connect the device first.

1. Connect the target serial port through `Input`, open `Raw Messages`, and click
   **IAP**.
2. Choose the firmware file. The built-in `IGK IAP` template uses 115200 baud,
   1024-byte packets and a 5000 ms timeout. Tick **Advanced** to configure frame
   header, commands, ACK, endianness, checksum algorithm and retry parameters for
   other devices.
3. During the upgrade the progress bar only advances when the device returns a
   valid ACK. A closed port, access denial, bad ACK or timeout stops the upgrade
   with an error — it never reports a false success.
4. After success, failure or cancellation, Nav-Tools restores the serial
   connection and baud rate that were in use before the upgrade.

> IAP requires the device bootloader to match the selected protocol template.
> The built-in template targets IGK IAP; other vendors' protocols can be
> configured as named templates and imported/exported as JSON.

---

## 7. Terminal

### 7.1 Session Types

| Type | Notes |
|---|---|
| PowerShell / CMD | Windows shells |
| Git Bash | Auto-detected on Windows |
| WSL | Detected distributions |
| SSH | Password, private key + passphrase, or SSH Agent |
| System shell | On Linux/macOS |

Click `+` at the end of the tab bar to create a session. Each pane header has
its own **split right** and **split down** buttons.

PowerShell uses fast startup by default, skipping personal profile scripts. To
use Conda or other profile customizations, select **Load your PowerShell profile**
in the launcher or when reconfiguring a tab. If the profile is slow to start, you
can keep waiting or retry without it.

### 7.2 SSH

- New connections try password authentication first.
- Enable **securely remember password/passphrase** to store credentials
  encrypted in the OS secure store. Changing the host, port, username or
  authentication method requires fresh credentials. Enter the jump host
  secret separately for each connection. Legacy entries without a verified
  destination require re-entry. Saving is disabled when the OS cannot
  protect the secret.
- The host key fingerprint is confirmed and recorded on first connect; if the
  fingerprint changes later, the connection is blocked.
- Nav-Tools reads `Host`, `HostName`, `User`, `Port`, `IdentityFile` and
  `ProxyJump` from `~/.ssh/config`.

### 7.3 SFTP Panel

Each tab shares one SFTP panel, opened from any SSH pane. Drag its edge to
change the width. Supports upload, download, create directory, rename and
delete.

### 7.4 Port Forwarding

Configured centrally in the SSH settings. Multiple rules are supported:

| Type | Flag |
|---|---|
| Local | `-L` |
| Remote | `-R` |
| SOCKS | `-D` |

### 7.5 Persistence

Tabs, the active tab, the recursive split layout and the terminal type are all
persisted. After a restart, local shells and WSL sessions are restored
automatically; SSH sessions keep their configuration and auto-fill credentials
when they were securely remembered.

### 7.6 Mouse and Sessions

- Right-click with a selection copies; right-click without a selection pastes.
- When a session drops or exits abnormally, a reconnect entry appears at the
  bottom of the terminal.
- An SSH connection in progress can be interrupted.

> Closing an active pane, a tab, or the whole Terminal window asks for
> confirmation first. After confirming, the associated shell, SSH session, SFTP
> transfers and port forwards are terminated.

### 7.7 GUI Command Block View

Each pane has two presentations, switchable per pane and remembered across
restarts:

- **Terminal view** — the classic xterm.js character grid, fully compatible with
  every shell and TUI program (`vim`, `less`, `top`, progress bars).
- **GUI view** — the same session rendered as Vue components: one card per
  command showing the command text, working directory, start time, exit code and
  output. Cards can be collapsed, copied, and re-run. A fixed input row at the
  bottom sends commands to the session (`↑`/`↓` walks the in-session history).

Paths detected in plain block output are verified against the active session.
Click a file to preview it inside the block; click a directory to show or hide a
lazy, collapsible file tree in place. Directory listing uses the matching local,
WSL, or SSH channel, so names are displayed as filesystem text rather than shell
commands.

Rich content: a program (or you) can push structured content into a block with
the injected `nav-render` helper:

```bash
nav-render report.md            # renders as Markdown
nav-render data.json            # renders as a JSON tree
nav-render metrics.csv          # renders as a table
nav-render plot.png             # renders as an image
```

Supported MIME types: `text/plain`, `text/markdown`, `application/json`,
`text/csv`, `image/png`, `image/jpeg`, `image/svg+xml`. Anything else is
ignored.

> The GUI view needs shell integration markers, which are injected into local
> bash-family shells (Git Bash / WSL) and PowerShell. **SSH and CMD sessions are
> not instrumented**, so those panes automatically fall back to the terminal
> view with a hint. Remote hosts can reproduce the equivalent helper in their
> own `.bashrc` if desired.

---

## 8. Settings

### 8.1 Theme

Follow system / Light / Dark.

### 8.2 Shortcuts

`Settings → Shortcuts → Terminal`. Every binding can be changed and reset to
default (see §9 for the defaults).

### 8.3 Credentials

SSH passwords and key passphrases are only stored when you explicitly enable
secure remembering; they are encrypted by the operating system's secure storage.

---

## 9. Keyboard and Mouse Reference

### 9.1 Terminal Shortcuts (defaults)

| Action | Windows / Linux | macOS |
|---|---|---|
| New tab | `Ctrl+T` | `Cmd+T` |
| Close active pane/tab | `Ctrl+W` | `Cmd+W` |
| Next tab | `Ctrl+Tab`, `Ctrl+PageDown` | same |
| Previous tab | `Ctrl+Shift+Tab`, `Ctrl+PageUp` | same |
| Select tab *n* | `Alt+1`…`Alt+9` | `Ctrl+1`…`Ctrl+9` |
| Focus next pane | `Ctrl+]` | `Cmd+]` |
| Focus previous pane | `Ctrl+[` | `Cmd+[` |
| Split right | `Ctrl+Shift+D` | `Cmd+D` |
| Split down | `Alt+Shift+D` | `Cmd+Shift+D` |
| Expand/collapse pane | `Ctrl+Shift+Enter` | `Cmd+Shift+Enter` |

### 9.2 Mouse

| Gesture | Result |
|---|---|
| Drag window header | Move the window |
| Drag window bottom-right corner | Resize |
| Scroll on camera picture | Zoom |
| Drag while camera is zoomed | Pan |
| Double-click camera picture | Reset zoom |
| Right-click in terminal (with selection) | Copy |
| Right-click in terminal (no selection) | Paste |

### 9.3 Dialogs

Any dialog closes with `Esc` or by clicking the area outside it.

---

## 10. Troubleshooting

**Camera shows no picture**

Check the RTSP URL in `Input → Camera RTSP`. The client tries UDP first and
falls back to TCP automatically; if it still fails, the error shown is the
FFmpeg message, which usually identifies the cause (wrong path, auth, codec).
RTSP playback requires the desktop build.

**IAP never reaches 100%**

Progress requires a valid ACK from the device bootloader. Verify that the
selected template matches your bootloader (the built-in template targets IGK
IAP) and that the baud rate matches.

**SSH connection refused with a fingerprint warning**

The host key changed. Nav-Tools blocks the connection on purpose — confirm the
new fingerprint with the host owner before updating the recorded entry.

**Terminal GUI view shows "not available for this session"**

The session type is SSH or CMD, which is not instrumented with shell
integration. Switch that pane back to the terminal view, or use a local
bash-family/WSL session to get the GUI view.

**A command block shows "(command not captured)"**

The shell integration marker was not received for that command line. This
happens when the command was run through a wrapper that bypasses the shell
integration. The output is still shown; only the command text is missing.

**Text selection behaves oddly while resizing windows**

Clearing the selection at the start of a grid resize is intentional — it keeps
adjacent cards from selecting text while you drag.

---

## Appendix: Further Reading

| Document | Contents |
|---|---|
| `README.md` | Feature overview and developer guide |
| `doc/terminal-component/` | Design and research notes for the Terminal window |
