const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const SERIAL_RE = /^[a-zA-Z0-9._:-]+$/;

function isValidSerial(serial) {
  return typeof serial === 'string' && serial.length > 0 && serial.length <= 128 && SERIAL_RE.test(serial);
}

function resolveAdbPath() {
  const envPath = process.env.ADB_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) return envPath;

  const besideExe = path.join(path.dirname(process.execPath), process.platform === 'win32' ? 'adb.exe' : 'adb');
  if (fs.existsSync(besideExe)) return besideExe;

  return 'adb';
}

const ADB_PATH = resolveAdbPath();

function getAdbPath() {
  return ADB_PATH;
}

function execAdbArgs(args, serial, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const finalArgs = [];
    if (serial !== undefined && serial !== null && serial !== '') {
      if (!isValidSerial(serial)) {
        reject(new Error('Invalid device serial'));
        return;
      }
      finalArgs.push('-s', serial);
    }
    finalArgs.push(...args);

    execFile(ADB_PATH, finalArgs, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(stderr?.trim() || error.message));
        return;
      }
      resolve(stdout.trim());
    });
  });
}

function execAdbCommand(command, serial) {
  const trimmed = String(command || '').trim();
  if (!trimmed) return Promise.reject(new Error('Empty ADB command'));
  if (trimmed.startsWith('shell ')) {
    return execAdbArgs(['shell', trimmed.slice(6)], serial);
  }
  return execAdbArgs(trimmed.split(/\s+/), serial);
}

async function listDevices() {
  try {
    const stdout = await execAdbArgs(['devices']);
    const lines = stdout.split('\n').map(l => l.trim()).filter(Boolean);
    const entries = [];
    for (const line of lines) {
      const parts = line.split(/\s+/);
      if (parts.length < 2 || parts[0] === 'List' || parts[0] === '*') continue;
      const serial = parts[0];
      const state = parts[parts.length - 1];
      if (!isValidSerial(serial)) continue;
      entries.push({ serial, state });
    }

    return Promise.all(entries.map(async ({ serial, state }) => {
      let info = null;
      if (state === 'device') {
        const model = await execAdbArgs(['shell', 'getprop ro.product.model'], serial).catch(() => '');
        info = { model: model || 'Unknown' };
      }
      return { serial, state, info };
    }));
  } catch {
    return [];
  }
}

async function detectDevice(serial, preloadedDevices) {
  const all = preloadedDevices || await listDevices();
  if (serial) {
    const found = all.find(d => d.serial === serial && d.state === 'device');
    return found
      ? { connected: true, serial: found.serial, info: found.info }
      : { connected: false, serial, error: 'not_found' };
  }
  const first = all.find(d => d.state === 'device');
  if (first) return { connected: true, serial: first.serial, info: first.info };
  const unauth = all.find(d => d.state === 'unauthorized');
  if (unauth) return { connected: false, serial: unauth.serial, error: 'unauthorized' };
  return { connected: false, serial: null, error: 'no_device' };
}

function parseBatteryStats(raw) {
  const result = {
    level: 0,
    voltage: 0,
    temperature: 0,
    technology: 'Unknown',
    health: 'Unknown',
    status: 'Unknown',
    scale: 100,
  };
  if (!raw) return result;

  const keys = new Set(['level', 'voltage', 'temperature', 'technology', 'health', 'status', 'scale']);
  for (const line of raw.split('\n')) {
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) continue;
    const key = line.slice(0, colonIdx).trim();
    if (!keys.has(key)) continue;
    const val = line.slice(colonIdx + 1).trim();
    if (key === 'temperature') result[key] = (parseInt(val, 10) || 0) / 10;
    else if (key === 'voltage' || key === 'level' || key === 'scale') result[key] = parseInt(val, 10) || 0;
    else result[key] = val;
  }

  const healthMap = {
    '1': 'Unknown', '2': 'Good', '3': 'Overheat', '4': 'Dead',
    '5': 'Over Voltage', '6': 'Unspecified Failure', '7': 'Cold',
  };
  const statusMap = {
    '1': 'Unknown', '2': 'Charging', '3': 'Discharging', '4': 'Not Charging', '5': 'Full',
  };
  result.health = healthMap[result.health] || result.health;
  result.status = statusMap[result.status] || result.status;
  return result;
}

function parseTopOutput(raw) {
  const result = {
    cpuUsagePercent: 0,
    totalMemoryKb: 0,
    usedMemoryKb: 0,
    freeMemoryKb: 0,
    buffersKb: 0,
    cachedKb: 0,
    availableKb: 0,
    processes: [],
  };
  if (!raw) return result;

  const lines = raw.replace(/\u001b\[.*?[a-zA-Z]/g, '').split('\n').map(l => l.trim()).filter(Boolean);

  const cpuLine = lines.find(l => /%cpu/.test(l));
  if (cpuLine) {
    const user = parseFloat(cpuLine.match(/(\d+\.?\d*)%user/)?.[1] || 0);
    const nice = parseFloat(cpuLine.match(/(\d+\.?\d*)%nice/)?.[1] || 0);
    const sys = parseFloat(cpuLine.match(/(\d+\.?\d*)%sys/)?.[1] || 0);
    const maxCpu = parseInt(cpuLine.match(/(\d+)%cpu/)?.[1] || 100, 10);
    const numCores = Math.max(maxCpu / 100, 1);
    result.cpuUsagePercent = Math.round(((user + nice + sys) / numCores) * 10) / 10;
  }

  const parseMemField = (line, label) => {
    const m = line.match(new RegExp(`(\\d+\\.?\\d*)\\s*([kmg]?)\\s+${label}`, 'i'));
    if (!m) return 0;
    const val = parseFloat(m[1]) || 0;
    const unit = (m[2] || 'k').toLowerCase();
    if (unit === 'g') return Math.round(val * 1024 * 1024);
    if (unit === 'm') return Math.round(val * 1024);
    return Math.round(val);
  };

  const memLine = lines.find(l => /^Mem:/i.test(l));
  if (memLine) {
    result.totalMemoryKb = parseMemField(memLine, 'total');
    result.usedMemoryKb = parseMemField(memLine, 'used');
    result.freeMemoryKb = parseMemField(memLine, 'free');
    result.buffersKb = parseMemField(memLine, 'buffers');
  }

  const swapLine = lines.find(l => /^Swap:/i.test(l));
  if (swapLine) {
    result.cachedKb = parseMemField(swapLine, 'cached');
  }
  result.availableKb = result.freeMemoryKb + result.buffersKb + result.cachedKb;

  const headerIdx = lines.findIndex(l => /^\s*PID\s/.test(l));
  if (headerIdx >= 0) {
    for (let i = headerIdx + 1; i < lines.length && result.processes.length < 8; i++) {
      const parts = lines[i].replace(/\+$/, '').trim().split(/\s+/);
      if (parts.length < 12) continue;
      const pid = parseInt(parts[0], 10);
      if (!pid) continue;
      const cpu = parseFloat(parts[8].replace(/[[\]%]/g, '')) || 0;
      const name = parts.slice(11).join(' ');
      if (name) result.processes.push({ pid, cpu, name });
    }
  }
  return result;
}

function parsePerformanceGovernor(raw) {
  const val = raw?.trim() || '';
  return { restricted: val.replace(/\s+/g, '') === '1,1', raw: val };
}

async function getDeviceInfo(serial) {
  try {
    const raw = await execAdbArgs([
      'shell',
      'echo "$(getprop ro.product.model)|$(getprop ro.product.manufacturer)|$(getprop ro.board.platform)|$(getprop ro.build.version.release)"',
    ], serial);
    const [model, manufacturer, platform, release] = raw.split('|').map(s => s.trim());
    return {
      model: model || 'Unknown',
      manufacturer: manufacturer || 'Unknown',
      platform: platform || '',
      androidVersion: release || '',
    };
  } catch {
    return { model: 'Unknown', manufacturer: 'Unknown', platform: '', androidVersion: '' };
  }
}

async function getCpuInfo(serial) {
  try {
    const raw = await execAdbArgs([
      'shell',
      'echo "$(cat /sys/devices/system/cpu/possible 2>/dev/null)|$(cat /sys/devices/system/cpu/cpu0/cpufreq/cpuinfo_max_freq 2>/dev/null)|$(cat /sys/devices/system/cpu/cpu0/cpufreq/scaling_governor 2>/dev/null)"',
    ], serial);
    const [possibleRaw, maxFreqRaw, governorRaw] = raw.split('|').map(s => s.trim());
    const cores = possibleRaw?.includes('-') ? parseInt(possibleRaw.split('-')[1], 10) + 1 : 0;
    const maxFreqMhz = maxFreqRaw ? Math.round(parseInt(maxFreqRaw, 10) / 1000) : 0;
    return {
      cores: cores || 0,
      maxFreqMhz: isNaN(maxFreqMhz) ? 0 : maxFreqMhz,
      governor: governorRaw || 'unknown',
    };
  } catch {
    return { cores: 0, maxFreqMhz: 0, governor: 'unknown' };
  }
}

function parseBatteryHealth(dumpsysRaw, sysfsCycleRaw) {
  let cycleCount = null;
  let chargeFull = null;
  let chargeFullDesign = null;

  if (sysfsCycleRaw) {
    for (const line of sysfsCycleRaw.split('\n')) {
      const parsed = parseInt(line.trim(), 10);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 10000) {
        cycleCount = parsed;
        break;
      }
    }
  }

  if (dumpsysRaw) {
    if (cycleCount === null) {
      const mUsage = dumpsysRaw.match(/mSavedBatteryUsage:\s+(\d+)/i);
      if (mUsage) {
        const parsed = parseInt(mUsage[1], 10);
        if (!isNaN(parsed) && parsed > 0 && parsed <= 3000) cycleCount = parsed;
      }
    }
    const fullMatch = dumpsysRaw.match(/charge_full:\s+(\d+)/i);
    if (fullMatch) chargeFull = parseInt(fullMatch[1], 10);
    const designMatch = dumpsysRaw.match(/charge_full_design:\s+(\d+)/i);
    if (designMatch) chargeFullDesign = parseInt(designMatch[1], 10);
  }

  return { cycleCount, chargeFull, chargeFullDesign };
}

async function getBatteryHealth(serial, preloadedDumpsys) {
  try {
    const cyclePaths = [
      '/sys/class/power_supply/battery/cycle_count',
      '/sys/class/power_supply/battery/battery_cycle',
      '/sys/devices/platform/battery/power_supply/battery/cycle_count',
      '/sys/class/battery/cycle_count',
    ].join(' ');

    const [sysfsRaw, dumpsysRaw] = await Promise.all([
      execAdbArgs([
        'shell',
        `for f in ${cyclePaths}; do [ -r "$f" ] && cat "$f"; done; true`,
      ], serial).catch(() => ''),
      preloadedDumpsys !== undefined
        ? Promise.resolve(preloadedDumpsys)
        : execAdbArgs(['shell', 'dumpsys battery'], serial).catch(() => ''),
    ]);

    const health = parseBatteryHealth(dumpsysRaw, sysfsRaw);

    if (health.cycleCount === null) {
      const rootSysfs = await execAdbArgs([
        'shell',
        `su -c "for f in ${cyclePaths}; do [ -r \\"$f\\" ] && cat \\"$f\\"; done; true" 2>/dev/null; true`,
      ], serial).catch(() => '');
      const rootParsed = parseBatteryHealth('', rootSysfs);
      if (rootParsed.cycleCount !== null) {
        health.cycleCount = rootParsed.cycleCount;
      } else {
        const efsRaw = await execAdbArgs([
          'shell',
          'su -c "cat /efs/FactoryApp/batt_discharge_level 2>/dev/null" 2>/dev/null; true',
        ], serial).catch(() => '');
        const discharge = parseInt(efsRaw.trim(), 10);
        if (!isNaN(discharge) && discharge >= 0) {
          const cycles = Math.floor(discharge / 100);
          if (cycles <= 10000) health.cycleCount = cycles;
        }
      }
    }

    return health;
  } catch {
    return { cycleCount: null, chargeFull: null, chargeFullDesign: null };
  }
}

async function getGpuUsage(serial) {
  try {
    const rootGedCmd = `su -c 'echo "U=$(cat /sys/kernel/debug/ged/hal/gpu_utilization 2>/dev/null)"; echo "C=$(cat /sys/kernel/debug/ged/hal/current_freqency 2>/dev/null)"; echo "L=$(cat /sys/kernel/debug/ged/hal/custom_upbound_gpu_freq 2>/dev/null)"; echo "A=$(cat /sys/kernel/debug/ged/hal/gpufreq_available_freq 2>/dev/null)"; [ -w /sys/kernel/debug/ged/hal/custom_upbound_gpu_freq ] && echo "W=1" || echo "W=0"' 2>/dev/null; true`;
    const procGpuCmd = 'echo "F=$(grep g_cur_gpu_freq /proc/gpufreq/gpufreq_var_dump 2>/dev/null)"; echo "I=$(grep g_cur_gpu_idx /proc/gpufreq/gpufreq_var_dump 2>/dev/null)"; echo "GL=$(cat /sys/module/ged/parameters/gpu_loading 2>/dev/null)"; echo "M=$(cat /sys/devices/platform/*.mali/gpuinfo 2>/dev/null | head -n 1)"; true';

    const [rootGedRaw, procGpuRaw, kgslRaw, gpuBusyAlt, gpuDumpsys] = await Promise.all([
      execAdbArgs(['shell', rootGedCmd], serial).catch(() => ''),
      execAdbArgs(['shell', procGpuCmd], serial).catch(() => ''),
      execAdbArgs([
        'shell',
        'echo "B=$(cat /sys/class/kgsl/kgsl-3d0/gpubusy 2>/dev/null)"; echo "M=$(cat /sys/class/kgsl/kgsl-3d0/gpu_model 2>/dev/null)"; echo "F=$(cat /sys/class/kgsl/kgsl-3d0/gpuclk 2>/dev/null || cat /sys/class/kgsl/kgsl-3d0/devfreq/cur_freq 2>/dev/null)"; true',
      ], serial).catch(() => ''),
      execAdbArgs(['shell', 'cat /sys/kernel/gpu/gpu_busy 2>/dev/null; true'], serial).catch(() => ''),
      execAdbArgs(['shell', 'dumpsys gpu --local 2>/dev/null; true'], serial).catch(() => ''),
    ]);

    const parseKv = (raw) => {
      const out = {};
      for (const line of (raw || '').split('\n')) {
        const eq = line.indexOf('=');
        if (eq > 0) out[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
      }
      return out;
    };

    const procFields = parseKv(procGpuRaw);
    const rootFields = parseKv(rootGedRaw);
    const kgslFields = parseKv(kgslRaw);

    let model = procFields.M || kgslFields.M || '';

    // MediaTek / Samsung J7 Max GPU telemetry (rooted GED + /proc/gpufreq)
    const procFreqMatch = (procFields.F || '').match(/g_cur_gpu_freq\s*=\s*(\d+)/);
    const procIdxMatch = (procFields.I || '').match(/g_cur_gpu_idx\s*=\s*(\d+)/);
    const procLoad = parseInt(procFields.GL || '', 10);

    const utilParts = (rootFields.U || '').split(/\s+/).filter(Boolean);
    const rootLoad = utilParts.length >= 1 ? parseInt(utilParts[0], 10) : NaN;
    const usagePercent = !isNaN(rootLoad)
      ? Math.min(Math.max(rootLoad, 0), 100)
      : (!isNaN(procLoad) ? Math.min(Math.max(procLoad, 0), 100) : null);

    const curParts = (rootFields.C || '').split(/\s+/).filter(Boolean);
    const currentFreqMhz = procFreqMatch
      ? Math.round(parseInt(procFreqMatch[1], 10) / 1000)
      : (curParts.length >= 2 && !isNaN(parseInt(curParts[1], 10)) ? Math.round(parseInt(curParts[1], 10) / 1000) : null);

    const upboundParsed = parseInt(rootFields.L || '', 10);
    const upboundLevel = !isNaN(upboundParsed) ? upboundParsed : null;

    const availableFreqsMhz = (rootFields.A || '')
      .split(/\s+/)
      .map(v => parseInt(v, 10))
      .filter(v => !isNaN(v) && v > 0)
      .map(v => Math.round(v / 1000))
      .sort((a, b) => a - b);

    const rawOppIdx = procIdxMatch
      ? parseInt(procIdxMatch[1], 10)
      : (curParts.length >= 1 && !isNaN(parseInt(curParts[0], 10)) ? parseInt(curParts[0], 10) : null);
    const matchedLvl = currentFreqMhz != null ? availableFreqsMhz.indexOf(currentFreqMhz) : -1;
    const currentLevel = matchedLvl >= 0
      ? matchedLvl
      : (rawOppIdx != null && availableFreqsMhz.length > 0 ? Math.max(0, availableFreqsMhz.length - 1 - rawOppIdx) : rawOppIdx);

    const canControlSpeed = rootFields.W === '1' && availableFreqsMhz.length > 0;
    const upboundFreqMhz = upboundLevel != null ? (availableFreqsMhz[upboundLevel] ?? null) : null;

    if (usagePercent !== null || currentFreqMhz !== null || canControlSpeed) {
      return {
        usagePercent,
        model: model || 'Mali (MediaTek)',
        currentFreqMhz,
        currentLevel,
        upboundLevel,
        upboundFreqMhz,
        availableFreqsMhz,
        canControlSpeed,
        hasGpufreqProbe: Boolean(procFreqMatch),
      };
    }

    const kgslFreqHz = parseInt(kgslFields.F || '', 10);
    const kgslFreqMhz = !isNaN(kgslFreqHz) && kgslFreqHz > 0
      ? Math.round(kgslFreqHz > 1000000 ? kgslFreqHz / 1000000 : kgslFreqHz / 1000)
      : null;

    if (kgslFields.B) {
      const parts = kgslFields.B.trim().split(/\s+/);
      if (parts.length === 2) {
        const busy = parseInt(parts[0], 10);
        const total = parseInt(parts[1], 10);
        if (total > 0) {
          return {
            usagePercent: Math.round((busy / total) * 1000) / 10,
            model: model || 'Adreno (Qualcomm)',
            currentFreqMhz: kgslFreqMhz,
            canControlSpeed: false,
          };
        }
      }
    }

    if (gpuBusyAlt) {
      const pct = parseInt(gpuBusyAlt.trim(), 10);
      if (!isNaN(pct)) return { usagePercent: Math.min(pct, 100), model: model || 'GPU', canControlSpeed: false };
    }

    if (gpuDumpsys && gpuDumpsys.includes('GPU')) {
      const gpuLine = gpuDumpsys.split('\n').find(l => /GPU.*Busy/i.test(l) || /GPU.*Load/i.test(l));
      const pctMatch = gpuLine?.match(/(\d+\.?\d*)%/);
      if (pctMatch) return { usagePercent: parseFloat(pctMatch[1]), model: model || 'GPU', canControlSpeed: false };
      if (!model) {
        const nameLine = gpuDumpsys.split('\n').find(l => /GPU.*Renderer/i.test(l) || /GLES/i.test(l));
        if (nameLine) model = nameLine.split(':').pop()?.trim() || '';
      }
    }

    if (!model) {
      model = await execAdbArgs(['shell', 'getprop ro.hardware.egl'], serial).catch(() => '');
    }

    return { usagePercent: null, model: model || 'Unknown', currentFreqMhz: kgslFreqMhz, canControlSpeed: false };
  } catch {
    return { usagePercent: null, model: 'Unknown', canControlSpeed: false };
  }
}

async function probeGpuFreqBurst(serial) {
  const script = 'i=0; while [ $i -lt 40 ]; do grep "g_cur_gpu_freq" /proc/gpufreq/gpufreq_var_dump 2>/dev/null; usleep 50000 2>/dev/null || sleep 0.05; i=$((i+1)); done; true';
  const raw = await execAdbArgs(['shell', script], serial, 8000);
  const samplesMhz = [];
  for (const line of raw.split('\n')) {
    const m = line.match(/g_cur_gpu_freq\s*=\s*(\d+)/);
    if (m) samplesMhz.push(Math.round(parseInt(m[1], 10) / 1000));
  }
  if (samplesMhz.length === 0) {
    throw new Error('GPU frequency probe unavailable on this device');
  }
  const minMhz = Math.min(...samplesMhz);
  const maxMhz = Math.max(...samplesMhz);
  const avgMhz = Math.round(samplesMhz.reduce((a, b) => a + b, 0) / samplesMhz.length);
  return { samplesMhz, minMhz, maxMhz, avgMhz };
}

async function setGpuSpeedLevel(serial, level) {
  if (!Number.isInteger(level) || level < 0 || level > 15) {
    throw new Error('Invalid GPU frequency level');
  }
  const check = await execAdbArgs([
    'shell',
    'su -c "[ -w /sys/kernel/debug/ged/hal/custom_upbound_gpu_freq ] && echo 1 || echo 0" 2>/dev/null; true',
  ], serial);
  if (check.trim() !== '1') {
    throw new Error('Rooted GED GPU control is not available on this device');
  }
  const out = await execAdbArgs([
    'shell',
    `su -c "echo ${level} > /sys/kernel/debug/ged/hal/custom_upbound_gpu_freq && cat /sys/kernel/debug/ged/hal/custom_upbound_gpu_freq"`,
  ], serial);
  const applied = parseInt(out.trim(), 10);
  if (applied !== level) {
    throw new Error(`Failed to apply GPU level ${level}`);
  }
  return { level: applied };
}

async function runTopCommand(serial) {
  for (const cmd of ['top -m 8 -n 1 -b', 'top -m 8 -n 1', 'top -n 1']) {
    const raw = await execAdbArgs(['shell', cmd], serial).catch(() => '');
    if (raw && raw.length >= 50) return raw;
  }
  return '';
}

async function runRawCommands(serial) {
  return {
    battery: await execAdbArgs(['shell', 'dumpsys battery'], serial).catch(() => null),
    top: await runTopCommand(serial),
    topAlt1: await execAdbArgs(['shell', 'top -m 8 -n 1'], serial).catch(() => null),
    topAlt2: await execAdbArgs(['shell', 'top -n 1 -d 1'], serial).catch(() => null),
    governor: await execAdbArgs(['shell', 'settings get global restricted_device_performance'], serial).catch(() => null),
    deviceInfo: await getDeviceInfo(serial).catch(() => null),
    cpuInfo: await getCpuInfo(serial).catch(() => null),
    gpu: await getGpuUsage(serial).catch(() => null),
    devices: await listDevices().catch(() => []),
  };
}

async function getPerCoreFrequencies(serial) {
  try {
    const raw = await execAdbArgs([
      'shell',
      'for i in 0 1 2 3 4 5 6 7; do cat /sys/devices/system/cpu/cpu$i/cpufreq/scaling_cur_freq 2>/dev/null || echo NA; done',
    ], serial);
    const lines = raw.split('\n').map(l => l.trim());
    return Array.from({ length: 8 }, (_, i) => {
      const freq = parseInt(lines[i], 10);
      return { core: i, freqMhz: isNaN(freq) ? null : Math.round(freq / 1000) };
    });
  } catch {
    return Array.from({ length: 8 }, (_, i) => ({ core: i, freqMhz: null }));
  }
}

async function getTemperature(serial) {
  try {
    const raw = await execAdbArgs(['shell', 'cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null'], serial);
    const t = parseInt(raw.trim(), 10);
    if (isNaN(t)) return null;
    return { celsius: t > 1000 ? t / 1000 : t };
  } catch {
    return null;
  }
}

async function getGpuFreqLevel(serial) {
  try {
    const raw = await execAdbArgs([
      'shell',
      'su -c "cat /sys/kernel/debug/ged/hal/custom_upbound_gpu_freq 2>/dev/null" 2>/dev/null; true',
    ], serial);
    return raw.trim() || null;
  } catch {
    return null;
  }
}

async function fetchAllStats(serial) {
  const devices = await listDevices();
  const device = await detectDevice(serial, devices);
  const stats = {
    timestamp: Date.now(),
    connected: false,
    device,
    deviceInfo: null,
    battery: null,
    batteryHealth: null,
    cpu: null,
    cpuInfo: null,
    gpu: null,
    memory: null,
    processes: [],
    governor: null,
    devices,
    perCoreFrequencies: null,
    temperature: null,
    gpuFreqLevel: null,
  };

  if (!device.connected) return stats;
  const targetSerial = device.serial;

  try {
    const [batteryRaw, topRaw, govRaw, info, cpuSpec, gpu, coreFreqs, temp] = await Promise.all([
      execAdbArgs(['shell', 'dumpsys battery'], targetSerial).catch(() => ''),
      runTopCommand(targetSerial).catch(() => ''),
      execAdbArgs(['shell', 'settings get global restricted_device_performance'], targetSerial).catch(() => ''),
      getDeviceInfo(targetSerial).catch(() => null),
      getCpuInfo(targetSerial).catch(() => null),
      getGpuUsage(targetSerial).catch(() => null),
      getPerCoreFrequencies(targetSerial).catch(() => null),
      getTemperature(targetSerial).catch(() => null),
    ]);

    const battHealth = await getBatteryHealth(targetSerial, batteryRaw).catch(() => null);
    const battery = parseBatteryStats(batteryRaw);

    stats.connected = true;
    stats.deviceInfo = info;
    stats.cpuInfo = cpuSpec;
    stats.gpu = gpu;
    stats.batteryHealth = battHealth;
    stats.perCoreFrequencies = coreFreqs;
    stats.temperature = temp || (battery.temperature > 0 ? { celsius: battery.temperature } : null);
    stats.gpuFreqLevel = gpu?.upboundLevel != null ? String(gpu.upboundLevel) : null;
    stats.battery = battery;

    const top = parseTopOutput(topRaw);
    stats.cpu = { usagePercent: top.cpuUsagePercent };
    stats.memory = {
      totalKb: top.totalMemoryKb,
      usedKb: top.usedMemoryKb,
      freeKb: top.freeMemoryKb,
      buffersKb: top.buffersKb,
      cachedKb: top.cachedKb,
      availableKb: top.availableKb,
    };
    stats.processes = top.processes;
    stats.governor = parsePerformanceGovernor(govRaw);
  } catch {
    stats.connected = false;
  }

  return stats;
}

module.exports = {
  fetchAllStats,
  runRawCommands,
  listDevices,
  detectDevice,
  getAdbPath,
  isValidSerial,
  execAdbArgs,
  execAdbCommand,
  parseBatteryStats,
  parseTopOutput,
  parsePerformanceGovernor,
  getDeviceInfo,
  getCpuInfo,
  getGpuUsage,
  getBatteryHealth,
  getPerCoreFrequencies,
  getTemperature,
  getGpuFreqLevel,
  setGpuSpeedLevel,
  probeGpuFreqBurst,
};
