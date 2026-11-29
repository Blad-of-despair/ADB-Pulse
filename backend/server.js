const path = require('path');
const fs = require('fs');
const http = require('http');
const { execFile } = require('child_process');
const express = require('express');
const { WebSocketServer } = require('ws');
const cors = require('cors');

const envPath = path.join(__dirname, '.env');
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
}

const {
  fetchAllStats,
  listDevices,
  detectDevice,
  execAdbArgs,
  getAdbPath,
  isValidSerial,
  runRawCommands,
  setGpuSpeedLevel,
  probeGpuFreqBurst,
} = require('./adb-parser');

const HOST = process.env.HOST || '127.0.0.1';
const REQUESTED_PORT = Number(process.env.PORT) || 3400;
const POLL_INTERVAL = 2000;
const DEVICE_REFRESH_INTERVAL = 5000;
const LOCAL_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

let sea = null;
try {
  const seaMod = require('node:sea');
  if (seaMod.isSea()) sea = seaMod;
} catch {
  // Running in standard Node.js mode
}

const app = express();
app.use(cors({
  origin(origin, callback) {
    if (!origin || LOCAL_ORIGIN_RE.test(origin)) return callback(null, true);
    return callback(new Error('Cross-origin request blocked'));
  },
}));
app.use(express.json({ limit: '64kb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({
  server,
  verifyClient(info, done) {
    const origin = info.origin || info.req?.headers?.origin;
    if (!origin || LOCAL_ORIGIN_RE.test(origin)) return done(true);
    return done(false, 403, 'Forbidden origin');
  },
});

let latestStats = {
  timestamp: Date.now(),
  connected: false,
  device: null,
  devices: [],
  deviceInfo: null,
  battery: null,
  batteryHealth: null,
  cpu: null,
  cpuInfo: null,
  gpu: null,
  memory: null,
  processes: [],
  governor: null,
  activeSerial: null,
};
let polling = false;
let pollInFlight = false;
let pollTimer = null;
let deviceRefreshTimer = null;
let activeSerial = null;

function broadcast(payload) {
  const msg = JSON.stringify(payload);
  wss.clients.forEach((client) => {
    if (client.readyState === 1) client.send(msg);
  });
}

async function refreshDeviceList() {
  const all = await listDevices().catch(() => []);
  const connected = all.filter(d => d.state === 'device');
  broadcast({
    type: 'devices',
    devices: connected.map(d => ({ serial: d.serial, model: d.info?.model || 'Unknown' })),
    activeSerial,
  });
  latestStats.devices = connected;
  return connected;
}

async function pollStats() {
  if (!polling || pollInFlight) return;
  pollInFlight = true;
  try {
    latestStats = await fetchAllStats(activeSerial);
    if (!activeSerial && latestStats.device?.connected) {
      activeSerial = latestStats.device.serial;
    }
    latestStats.activeSerial = activeSerial;
  } catch {
    latestStats = {
      ...latestStats,
      timestamp: Date.now(),
      connected: false,
      device: null,
      deviceInfo: null,
      battery: null,
      batteryHealth: null,
      cpu: null,
      cpuInfo: null,
      gpu: null,
      memory: null,
      processes: [],
      governor: null,
      activeSerial,
    };
  } finally {
    pollInFlight = false;
  }
  broadcast(latestStats);
}

function startPolling() {
  if (polling) return;
  polling = true;
  pollStats();
  pollTimer = setInterval(pollStats, POLL_INTERVAL);
  deviceRefreshTimer = setInterval(refreshDeviceList, DEVICE_REFRESH_INTERVAL);
  console.log(`[server] Polling started every ${POLL_INTERVAL}ms`);
}

function stopPolling() {
  polling = false;
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
  if (deviceRefreshTimer) { clearInterval(deviceRefreshTimer); deviceRefreshTimer = null; }
  console.log('[server] Polling stopped');
}

wss.on('connection', (ws) => {
  console.log('[ws] Client connected');
  ws.send(JSON.stringify({ type: 'connected', message: 'Monitoring relay established' }));
  ws.send(JSON.stringify({ type: 'stats', ...latestStats }));

  const connected = (latestStats.devices || []).filter(d => d.state === 'device');
  ws.send(JSON.stringify({
    type: 'devices',
    devices: connected.map(d => ({ serial: d.serial, model: d.info?.model || 'Unknown' })),
    activeSerial,
  }));

  startPolling();

  ws.on('close', () => {
    console.log('[ws] Client disconnected');
    if (wss.clients.size === 0) stopPolling();
  });
});

app.get('/api/stats', (_req, res) => res.json(latestStats));

app.get('/api/devices', async (_req, res) => {
  const all = await listDevices();
  res.json({
    devices: all.filter(d => d.state === 'device').map(d => ({ serial: d.serial, model: d.info?.model || 'Unknown' })),
    activeSerial,
  });
});

app.post('/api/select-device', (req, res) => {
  const { serial } = req.body || {};
  if (!isValidSerial(serial)) {
    return res.status(400).json({ error: 'Valid device serial required' });
  }
  activeSerial = serial;
  console.log(`[server] Switched to device: ${serial}`);
  broadcast({ type: 'device-selected', serial });
  res.json({ success: true, activeSerial });
});

app.get('/api/diagnose', async (_req, res) => {
  const result = { adbPath: getAdbPath(), activeSerial };
  try {
    const version = await execAdbArgs(['version']);
    result.adbVersion = version.split('\n')[0];
  } catch (err) {
    result.adbVersion = null;
    result.adbError = err.message;
  }
  try {
    result.devicesRaw = await execAdbArgs(['devices']);
  } catch (err) {
    result.devicesRaw = null;
    result.devicesError = err.message;
  }
  const device = await detectDevice(activeSerial);
  result.device = device;
  if (device.connected) {
    result.raw = await runRawCommands(device.serial);
  }
  res.json(result);
});

app.post('/api/gpu/speed', async (req, res) => {
  const level = Number(req.body?.level);
  if (!Number.isInteger(level) || level < 0 || level > 15) {
    return res.status(400).json({ error: 'Valid integer GPU level (0-15) required', success: false });
  }

  let serial = activeSerial;
  if (!serial) {
    const device = await detectDevice();
    if (device.connected) {
      serial = device.serial;
      activeSerial = serial;
    } else {
      return res.status(404).json({ error: 'No device connected', success: false });
    }
  }

  const maxLevel = Array.isArray(latestStats?.gpu?.availableFreqsMhz) && latestStats.gpu.availableFreqsMhz.length > 0
    ? latestStats.gpu.availableFreqsMhz.length - 1
    : 7;
  if (level > maxLevel) {
    return res.status(400).json({ error: `GPU level must be between 0 and ${maxLevel}`, success: false });
  }

  try {
    const result = await setGpuSpeedLevel(serial, level);
    await pollStats();
    res.json({ success: true, level: result.level });
  } catch (err) {
    res.status(400).json({ error: err.message, success: false });
  }
});

app.post('/api/gpu/probe', async (_req, res) => {
  let serial = activeSerial;
  if (!serial) {
    const device = await detectDevice();
    if (device.connected) {
      serial = device.serial;
      activeSerial = serial;
    } else {
      return res.status(404).json({ error: 'No device connected', success: false });
    }
  }
  try {
    const probe = await probeGpuFreqBurst(serial);
    res.json({ success: true, ...probe });
  } catch (err) {
    res.status(400).json({ error: err.message, success: false });
  }
});

app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    clients: wss.clients.size,
    polling,
    activeSerial,
    deviceCount: (latestStats.devices || []).filter(d => d.state === 'device').length,
  });
});

function setupFrontendServing() {
  if (sea) {
    const mimeTypes = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.ico': 'image/x-icon',
      '.json': 'application/json; charset=utf-8',
    };

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      const assetKey = req.path === '/' ? 'dist/index.html' : `dist${req.path}`;
      try {
        const buf = Buffer.from(sea.getRawAsset(assetKey));
        const ext = path.extname(assetKey).toLowerCase();
        res.type(mimeTypes[ext] || 'application/octet-stream').send(buf);
      } catch {
        try {
          const indexBuf = Buffer.from(sea.getRawAsset('dist/index.html'));
          res.type('text/html; charset=utf-8').send(indexBuf);
        } catch {
          res.status(404).send('Frontend assets not found in bundle');
        }
      }
    });
    return;
  }

  const distDir = path.join(__dirname, '../frontend/dist');
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }
}

setupFrontendServing();

function openBrowser(url) {
  if (process.env.NO_OPEN === '1' || process.argv.includes('--no-open')) return;
  if (process.platform === 'win32') {
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, () => {});
  } else if (process.platform === 'darwin') {
    execFile('open', [url], () => {});
  } else {
    execFile('xdg-open', [url], () => {});
  }
}

async function startupCheck() {
  const adbPath = getAdbPath();
  console.log(`[server] ADB path: ${adbPath}`);
  try {
    const version = await execAdbArgs(['version']);
    console.log(`[server] ${version.split('\n')[0]}`);
    await execAdbArgs(['start-server'], undefined, 15000).catch(() => {});
  } catch (err) {
    console.log(`[server] ⚠ ADB failed to execute (${err.message})`);
    console.log(`[server]   → Ensure Android Platform-Tools (adb) is in PATH or set ADB_PATH`);
    return;
  }

  const all = await listDevices();
  const connected = all.filter(d => d.state === 'device');
  if (connected.length > 0) {
    activeSerial = connected[0].serial;
    console.log(`[server] ✓ ${connected.length} device(s) detected, active: ${activeSerial}`);
    for (const d of connected) {
      console.log(`[server]    ${d.serial} — ${d.info?.model || 'Unknown'}`);
    }
  } else {
    console.log('[server] ⚠ No device connected — plug in a phone via USB with USB debugging enabled');
  }
}

function startServer(port) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && port !== 0 && !process.env.PORT) {
      console.log(`[server] Port ${port} in use, selecting an available port...`);
      startServer(0);
      return;
    }
    console.error(`[server] Failed to start: ${err.message}`);
    process.exit(1);
  });

  server.listen(port, HOST, async () => {
    const actualPort = server.address().port;
    const url = `http://${HOST}:${actualPort}`;
    console.log('[server] ═══════════════════════════════════════');
    console.log('[server]  ADB Pulse — Multi-Device Monitor');
    console.log(`[server]  Dashboard: ${url}`);
    console.log(`[server]  API:       ${url}/api/stats`);
    console.log(`[server]  Devices:   ${url}/api/devices`);
    console.log('[server] ═══════════════════════════════════════');
    await startupCheck();
    if (sea || process.argv.includes('--open')) {
      openBrowser(url);
    }
  });
}

startServer(REQUESTED_PORT);
