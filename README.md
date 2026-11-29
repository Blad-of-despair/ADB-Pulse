# ADB Pulse

A real-time Android device monitoring dashboard that streams live system telemetry from your phone to your browser over ADB. Originally tailored for the Samsung J7 Max (`mt6757`), and compatible with any ADB-connected Android device (rooted or non-rooted).

<img height="410" alt="ADB Pulse dashboard showing battery health and system telemetry" src="https://github.com/user-attachments/assets/f151b82d-491e-4c46-9192-bbb9e936c30b" />

## What It Does

ADB Pulse bridges your Android device and PC over local USB debugging (`127.0.0.1`) with:

- **Live WebSocket telemetry** — updates every 2 seconds without page reloads
- **Multi-device switching** — automatically detects and switches between connected ADB devices
- **Dual CPU frequency views** — **Cluster + Bars** trend chart (with hover inspection and BIG/LITTLE cluster averages) and a **Core Grid** mini-sparkline view
- **GPU monitor & chart** — toggleable GPU activity/frequency timeline, plus **Rooted GPU Speed Cap** (`Lvl 0`–`Lvl 7`) and **2s Spike Probe** on supported rooted MediaTek devices
- **Battery health & cycles** — level, voltage, thermal readout, health status, and charge cycles (with root sysfs / Samsung `/efs` fallback)
- **Memory & top processes** — RAM breakdown (used, free, buffers, cached) and top 8 CPU-consuming processes

## 📋 Requirements

| Item | Requirement |
|------|-------------|
| **OS** | Windows 10/11 (source also runs on Linux/macOS) |
| **ADB** | Android Platform-Tools (`adb`) installed in `PATH`, placed beside `ADB-Pulse.exe`, or set via `ADB_PATH` |
| **Device** | Any Android device with **USB Debugging** enabled (root optional; unlocks MediaTek GED GPU frequency/cap controls) |
| **Node.js** | **Only needed to run from source or build the `.exe`** — Node.js v24+ (for Node SEA `.exe` bundling) |

### ADB Setup

1. Download [Android Platform-Tools](https://developer.android.com/tools/releases/platform-tools) and extract it.
2. Either add the `platform-tools` folder to your system `PATH`, place `adb.exe` next to `ADB-Pulse.exe`, or create `backend\.env` with:
   ```env
   ADB_PATH=C:\full\path\to\adb.exe
   ```
3. On your phone, enable **Settings → Developer options → USB debugging** and accept the RSA prompt when connected.

## 🚀 Quick Start

### Option 1: Standalone Windows Executable (`ADB-Pulse.exe`)

1. Download `ADB-Pulse.exe` from the repository's **Releases** page (or build it yourself with `npm run build:exe`).
2. Connect your phone via USB with USB Debugging enabled.
3. Double-click `ADB-Pulse.exe` — it starts the local server on `http://127.0.0.1:3400` and opens the dashboard in your default browser automatically.

> **Flags / Environment Variables:** Pass `--no-open` (or `NO_OPEN=1`) to skip auto-opening the browser, or set `PORT` to use a custom port.

### Option 2: Run From Source (Development)

```bash
# Install dependencies for both backend and frontend
npm run install:all

# Build the frontend static bundle (served at http://127.0.0.1:3400)
npm run build

# Start the backend server (http://127.0.0.1:3400)
npm run backend

# Optional: run Vite dev server with hot reload (http://localhost:5173)
npm run frontend
```

## 🛠️ Features

| Feature | Description |
|---------|-------------|
| **Battery Card** | Charge %, voltage (mV/V), temperature (°C), health badge, technology, and charge cycles |
| **CPU & Hardware** | Core count, max frequency, governor protection status, and GPU load/frequency |
| **Rooted GPU Speed Cap** | Shown only on supported rooted MediaTek GED devices (`Lvl 0 = 270 MHz Min` → `Lvl 7 = 1000 MHz MAX`) |
| **GPU Spike Probe** | Samples `/proc/gpufreq/gpufreq_var_dump` every 50 ms for 2 seconds to capture min/avg/peak MHz |
| **CPU Frequencies Chart** | Switch between **Cluster + Bars** (default, with hover tooltip) and **Core Grid** sparklines |
| **GPU Chart Toggle** | Optional GPU load % and MHz timeline inside the frequency card |
| **Memory Allocations** | Total, used, available, buffers, and cached RAM |
| **Process Table** | Top 8 processes by CPU usage with PID and name |
| **Device Switching** | Switch active target when multiple phones are connected |

## 📡 API Endpoints

All endpoints are bound to `127.0.0.1` (localhost-only) with strict `localhost`/`127.0.0.1` CORS and WebSocket origin checks:

| Endpoint | Description |
|----------|-------------|
| `GET /api/stats` | Latest system statistics snapshot |
| `GET /api/devices` | List connected ADB devices |
| `POST /api/select-device` | Switch active device (`{ "serial": "..." }`) |
| `POST /api/gpu/speed` | Set rooted MTK GED GPU cap level (`{ "level": 0..7 }`) |
| `POST /api/gpu/probe` | Run a 2-second 50 ms GPU frequency spike probe |
| `GET /api/diagnose` | ADB path, version, device list, and raw diagnostic output |
| `GET /api/health` | Server status, uptime, client count, and active serial |

## 🔒 Security Design

- Binds exclusively to `127.0.0.1` (not exposed to the local network)
- Rejects cross-origin HTTP and WebSocket requests from external sites
- Executes `adb` via `execFile` (no host shell interpolation) with strict device serial validation (`[a-zA-Z0-9._:-]+`)
- Arbitrary ADB shell execution is disabled from both the UI and API

## 📦 Building the Standalone `.exe`

Requires Node.js v24+ (uses `esbuild` + Node.js Single Executable Applications):

```bash
npm run install:all
npm run build
npm run build:exe
```

This outputs the self-contained executable at `dist/ADB-Pulse.exe` with the frontend bundled inside.

## 🔧 Troubleshooting

| Issue | Fix |
|-------|-----|
| `ADB failed to execute` | Ensure `adb` is in your system `PATH`, placed beside `ADB-Pulse.exe`, or set via `ADB_PATH` |
| `No device connected` | Enable USB Debugging on the phone and try another USB port/cable |
| `Device Unauthorized` | Unlock the phone and accept the **Allow USB debugging** prompt |
| `GPU telemetry unavailable` | Non-rooted Android devices restrict kernel GPU sysfs nodes; CPU, battery, RAM, and processes still work normally |

## 🛠️ Tech Stack

- **Backend**: Node.js, Express, `ws` (WebSocket), `cors`, `dotenv`
- **Frontend**: React 18, Vite, Tailwind CSS, Lucide React
- **Bundling**: `esbuild` + Node.js Single Executable Application (SEA) + `postject`

---

*Built for real-time Android hardware diagnostics over ADB.*
