import { useState, useEffect, useRef } from 'react';
import { Thermometer, Cpu, Gauge, AlertCircle, BarChart3, LayoutGrid, Activity } from 'lucide-react';

const deviceMessages = {
  no_device: ['No Device Detected', 'Connect your phone via USB with USB Debugging enabled'],
  unauthorized: ['Device Unauthorized', 'Accept the RSA fingerprint prompt on your phone'],
  adb_not_found: ['ADB Not Found', 'Install Android platform tools or set ADB_PATH env var'],
};

const MAX_SAMPLES = 60;
const CHART_HEIGHT = 200;
const PAD = { top: 18, right: 16, bottom: 26, left: 48 };
const CORE_COLORS = [
  '#22d3ee',
  '#34d399',
  '#fbbf24',
  '#f472b6',
  '#a78bfa',
  '#fb923c',
  '#4ade80',
  '#f87171',
];

function avg(nums) {
  const valid = nums.filter((n) => n != null);
  if (valid.length === 0) return null;
  return Math.round(valid.reduce((a, b) => a + b, 0) / valid.length);
}

function buildPolyline(points) {
  const valid = points.filter(Boolean);
  return valid.length >= 2 ? valid.join(' ') : null;
}

function MiniSparkline({ values, color, maxMhz }) {
  const w = 160;
  const h = 44;
  const valid = values.filter((v) => v != null);
  if (valid.length < 2) {
    return (
      <div className="h-11 flex items-center justify-center text-[10px] font-mono text-slate-600">
        {valid.length === 1 ? `${valid[0]} MHz` : 'No signal'}
      </div>
    );
  }
  const hi = Math.max(maxMhz || 0, ...valid, 500);
  const offset = MAX_SAMPLES - values.length;
  const pts = values.map((v, i) => {
    if (v == null) return null;
    const x = ((offset + i) / (MAX_SAMPLES - 1)) * w;
    const y = h - 4 - (v / hi) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = buildPolyline(pts);
  const validPts = pts.filter(Boolean);
  const firstX = validPts[0].split(',')[0];
  const lastX = validPts[validPts.length - 1].split(',')[0];
  const area = line ? `${firstX},${h} ${line} ${lastX},${h}` : null;

  return (
    <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-11 overflow-visible" preserveAspectRatio="none">
      {area && <polygon points={area} fill={color} fillOpacity={0.14} />}
      {line && (
        <polyline
          points={line}
          fill="none"
          stroke={color}
          strokeWidth={1.6}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

function GpuHistoryChart({ history, gpu, width }) {
  const h = 150;
  const pad = { top: 16, right: 44, bottom: 24, left: 44 };
  const cw = Math.max(width - pad.left - pad.right, 100);
  const ch = h - pad.top - pad.bottom;

  const hasLoad = history.some((e) => e.gpuUsage != null);
  const hasFreq = history.some((e) => e.gpuMhz != null);

  if (!hasLoad && !hasFreq) {
    return (
      <div className="mt-4 pt-4 border-t border-white/[0.06] flex items-center justify-between gap-4 rounded-xl bg-white/[0.02] px-4 py-4">
        <div className="flex items-center gap-3 text-slate-400">
          <Activity size={18} className="text-slate-500 shrink-0" />
          <div>
            <p className="text-xs font-medium text-slate-300">GPU telemetry unavailable on this device</p>
            <p className="text-[11px] text-slate-500">
              Non-rooted Android devices often restrict kernel GPU sysfs nodes ({gpu?.model || 'Unknown GPU'}).
            </p>
          </div>
        </div>
      </div>
    );
  }

  const maxAvailMhz = Array.isArray(gpu?.availableFreqsMhz) && gpu.availableFreqsMhz.length > 0
    ? gpu.availableFreqsMhz[gpu.availableFreqsMhz.length - 1]
    : 0;
  const maxObservedMhz = Math.max(maxAvailMhz, ...history.map((e) => e.gpuMhz || 0), 300);

  const offset = MAX_SAMPLES - history.length;
  const toX = (i) => pad.left + ((offset + i) / (MAX_SAMPLES - 1)) * cw;
  const toYLoad = (v) => pad.top + ch - (Math.min(Math.max(v, 0), 100) / 100) * ch;
  const toYFreq = (v) => pad.top + ch - (Math.min(v, maxObservedMhz) / maxObservedMhz) * ch;

  const loadPts = history.map((e, i) => (e.gpuUsage != null ? `${toX(i).toFixed(1)},${toYLoad(e.gpuUsage).toFixed(1)}` : null));
  const freqPts = history.map((e, i) => (e.gpuMhz != null ? `${toX(i).toFixed(1)},${toYFreq(e.gpuMhz).toFixed(1)}` : null));
  const loadLine = buildPolyline(loadPts);
  const freqLine = buildPolyline(freqPts);

  const validLoad = loadPts.filter(Boolean);
  const loadArea = loadLine && validLoad.length >= 2
    ? `${validLoad[0].split(',')[0]},${pad.top + ch} ${loadLine} ${validLoad[validLoad.length - 1].split(',')[0]},${pad.top + ch}`
    : null;

  return (
    <div className="mt-5 pt-4 border-t border-white/[0.06]">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2">
          <Activity size={13} className="text-cyan-400" />
          <span className="stat-label">GPU Activity & Frequency</span>
          {gpu?.model && <span className="text-[10px] text-slate-500 font-mono">· {gpu.model}</span>}
        </div>
        <div className="flex items-center gap-3 text-[10px] font-mono">
          {hasLoad && (
            <span className="flex items-center gap-1.5 text-cyan-300">
              <span className="w-2 h-2 rounded-full bg-cyan-400" />
              Load {gpu?.usagePercent != null ? `${gpu.usagePercent.toFixed(0)}%` : '--'}
            </span>
          )}
          {hasFreq && (
            <span className="flex items-center gap-1.5 text-emerald-300">
              <span className="w-2 h-2 rounded-full bg-emerald-400" />
              Freq {gpu?.currentFreqMhz != null ? `${gpu.currentFreqMhz} MHz` : '--'}
            </span>
          )}
        </div>
      </div>

      <svg width={width} height={h} className="overflow-visible">
        {[0, 50, 100].map((pct) => (
          <g key={pct}>
            <line
              x1={pad.left} y1={toYLoad(pct)}
              x2={pad.left + cw} y2={toYLoad(pct)}
              stroke="#334155" strokeWidth={1} strokeDasharray="4 4"
            />
            {hasLoad && (
              <text x={pad.left - 8} y={toYLoad(pct) + 3} textAnchor="end" className="text-[9px] fill-cyan-500/80 font-mono">
                {pct}%
              </text>
            )}
            {hasFreq && (
              <text x={pad.left + cw + 8} y={toYLoad(pct) + 3} className="text-[9px] fill-emerald-500/80 font-mono">
                {Math.round((pct / 100) * maxObservedMhz)}
              </text>
            )}
          </g>
        ))}

        {loadArea && <polygon points={loadArea} fill="#22d3ee" fillOpacity={0.14} />}
        {loadLine && (
          <polyline points={loadLine} fill="none" stroke="#22d3ee" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
        )}
        {freqLine && (
          <polyline points={freqLine} fill="none" stroke="#34d399" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" strokeDasharray={hasLoad ? '5 3' : undefined} />
        )}

        <text x={pad.left} y={h - 4} className="text-[9px] fill-slate-600 font-mono">-{Math.round((MAX_SAMPLES * 2) / 60)}m</text>
        <text x={pad.left + cw} y={h - 4} textAnchor="end" className="text-[9px] fill-slate-600 font-mono">now</text>
      </svg>
    </div>
  );
}

export default function CpuFreqChart({
  perCoreFrequencies,
  temperature,
  gpuFreqLevel,
  gpu,
  cpuMaxFreqMhz,
  coreCount,
  deviceSerial,
  deviceError,
}) {
  const [history, setHistory] = useState([]);
  const [viewMode, setViewMode] = useState('cluster');
  const [showGpuChart, setShowGpuChart] = useState(false);
  const [hoverIdx, setHoverIdx] = useState(null);
  const containerRef = useRef(null);
  const [width, setWidth] = useState(600);

  useEffect(() => {
    setHistory([]);
    setHoverIdx(null);
  }, [deviceSerial]);

  const visibleCores = Array.isArray(perCoreFrequencies)
    ? (coreCount > 0 && coreCount < perCoreFrequencies.length
        ? perCoreFrequencies.slice(0, coreCount)
        : perCoreFrequencies)
    : [];

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) setWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!perCoreFrequencies && !gpu) return;
    const freqs = visibleCores.map((c) => c.freqMhz);
    const valid = freqs.filter((f) => f != null);
    const peakMhz = valid.length > 0 ? Math.max(...valid) : null;
    const avgMhz = avg(freqs);
    const littleAvgMhz = freqs.length > 4 ? avg(freqs.slice(0, 4)) : avgMhz;
    const bigAvgMhz = freqs.length > 4 ? avg(freqs.slice(4)) : null;

    setHistory((prev) => {
      const next = [...prev, {
        timestamp: Date.now(),
        cores: freqs,
        peakMhz,
        avgMhz,
        littleAvgMhz,
        bigAvgMhz,
        gpuUsage: gpu?.usagePercent ?? null,
        gpuMhz: gpu?.currentFreqMhz ?? null,
      }];
      return next.length > MAX_SAMPLES ? next.slice(next.length - MAX_SAMPLES) : next;
    });
  }, [perCoreFrequencies, gpu?.usagePercent, gpu?.currentFreqMhz]);

  if (!perCoreFrequencies || visibleCores.length === 0) {
    const isError = deviceError && deviceMessages[deviceError];
    return (
      <div className="glass p-6 flex items-center justify-center h-72">
        <div className="flex flex-col items-center gap-3 text-slate-500 text-center max-w-xs">
          <AlertCircle size={36} className={isError ? 'text-amber-400' : 'animate-pulse text-slate-500'} />
          <span className="text-sm font-medium">{isError ? deviceMessages[deviceError][0] : 'Awaiting CPU frequency data...'}</span>
          {isError && <span className="text-xs text-slate-600">{deviceMessages[deviceError][1]}</span>}
        </div>
      </div>
    );
  }

  const activeCores = visibleCores.filter((c) => c.freqMhz != null);
  const hasAnyCpuData = activeCores.length > 0;
  const gpuMaxLevel = Array.isArray(gpu?.availableFreqsMhz) && gpu.availableFreqsMhz.length > 0
    ? gpu.availableFreqsMhz.length - 1
    : null;

  const isMultiCluster = visibleCores.length > 4;
  const cw = Math.max(width - PAD.left - PAD.right, 120);
  const ch = CHART_HEIGHT - PAD.top - PAD.bottom;

  let yMax = cpuMaxFreqMhz || 0;
  let yMin = Infinity;
  for (const c of activeCores) {
    if (c.freqMhz > yMax) yMax = c.freqMhz;
    if (c.freqMhz < yMin) yMin = c.freqMhz;
  }
  for (const entry of history) {
    if (entry.peakMhz != null && entry.peakMhz > yMax) yMax = entry.peakMhz;
    if (entry.avgMhz != null && entry.avgMhz < yMin) yMin = entry.avgMhz;
  }
  if (yMax === 0) yMax = 2000;
  if (yMin === Infinity) yMin = 0;
  const yLow = Math.max(0, Math.floor((yMin * 0.85) / 100) * 100);
  const yHigh = Math.ceil((yMax * 1.05) / 100) * 100 || 2000;

  const offset = MAX_SAMPLES - history.length;
  const toX = (i) => PAD.left + ((offset + i) / (MAX_SAMPLES - 1)) * cw;
  const toY = (v) => PAD.top + ch - ((v - yLow) / Math.max(yHigh - yLow, 1)) * ch;

  const gridValues = [0, 0.25, 0.5, 0.75, 1].map((t) => yLow + (yHigh - yLow) * t);

  const peakPts = history.map((e, i) => (e.peakMhz != null ? `${toX(i).toFixed(1)},${toY(e.peakMhz).toFixed(1)}` : null));
  const bigPts = history.map((e, i) => {
    const val = isMultiCluster ? e.bigAvgMhz : e.avgMhz;
    return val != null ? `${toX(i).toFixed(1)},${toY(val).toFixed(1)}` : null;
  });
  const littlePts = history.map((e, i) => (isMultiCluster && e.littleAvgMhz != null ? `${toX(i).toFixed(1)},${toY(e.littleAvgMhz).toFixed(1)}` : null));

  const peakLine = buildPolyline(peakPts);
  const bigLine = buildPolyline(bigPts);
  const littleLine = buildPolyline(littlePts);

  const validBig = bigPts.filter(Boolean);
  const bigArea = bigLine && validBig.length >= 2
    ? `${validBig[0].split(',')[0]},${PAD.top + ch} ${bigLine} ${validBig[validBig.length - 1].split(',')[0]},${PAD.top + ch}`
    : null;

  const hovered = hoverIdx != null && history[hoverIdx] ? history[hoverIdx] : null;
  const latest = history[history.length - 1] || null;
  const displaySample = hovered || latest;

  const handleMouseMove = (e) => {
    if (history.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const ratio = (x - PAD.left) / cw;
    const samplePos = Math.round(ratio * (MAX_SAMPLES - 1)) - offset;
    if (samplePos >= 0 && samplePos < history.length) {
      setHoverIdx(samplePos);
    } else {
      setHoverIdx(null);
    }
  };

  return (
    <div className="glass p-6" ref={containerRef}>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2 className="stat-label flex items-center gap-2">
            <Cpu size={14} className="text-cyan-400" />
            CPU Frequencies
          </h2>
          <div className="flex items-center rounded-lg bg-white/[0.04] p-0.5 border border-white/[0.06]">
            <button
              onClick={() => setViewMode('cluster')}
              className={`px-2.5 py-1 rounded-md text-[10px] font-medium flex items-center gap-1.5 transition-colors ${
                viewMode === 'cluster' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <BarChart3 size={11} />
              Cluster + Bars
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`px-2.5 py-1 rounded-md text-[10px] font-medium flex items-center gap-1.5 transition-colors ${
                viewMode === 'grid' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <LayoutGrid size={11} />
              Core Grid
            </button>
          </div>
          {gpu && (
            <button
              onClick={() => setShowGpuChart((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-medium border flex items-center gap-1.5 transition-colors ${
                showGpuChart
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                  : 'bg-white/[0.03] border-white/[0.06] text-slate-400 hover:text-slate-200'
              }`}
            >
              <Activity size={11} />
              GPU Chart
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5">
          {temperature?.celsius != null && (
            <span className="badge-cyan text-[10px]">
              <Thermometer size={10} />
              {temperature.celsius.toFixed(1)}°C
            </span>
          )}
          {gpuFreqLevel != null && (() => {
            const isMax = gpuMaxLevel != null && Number(gpuFreqLevel) === gpuMaxLevel;
            return (
              <span className={`text-[10px] ${isMax ? 'badge-emerald' : 'badge-amber'}`}>
                <Gauge size={10} />
                GPU: {isMax ? `MAX (Lvl ${gpuFreqLevel})` : `Cap Lvl ${gpuFreqLevel}`}{gpu?.currentFreqMhz != null ? ` · ${gpu.currentFreqMhz} MHz` : ''}
              </span>
            );
          })()}
        </div>
      </div>

      {!hasAnyCpuData ? (
        <div className="flex items-center justify-center h-44 text-slate-500 text-center">
          <div className="flex flex-col items-center gap-2 max-w-xs">
            <Cpu size={30} className="text-slate-500" />
            <span className="text-sm font-medium">Per-core frequency data unavailable</span>
            <span className="text-xs text-slate-600">This device restricts reading cpufreq sysfs nodes</span>
          </div>
        </div>
      ) : viewMode === 'cluster' ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[10px] font-mono">
            <div className="flex flex-wrap items-center gap-4">
              <span className="flex items-center gap-1.5 text-amber-300">
                <span className="w-2.5 h-0.5 bg-amber-400 inline-block" />
                Peak: {displaySample?.peakMhz != null ? `${displaySample.peakMhz} MHz` : '--'}
              </span>
              {isMultiCluster ? (
                <>
                  <span className="flex items-center gap-1.5 text-cyan-300">
                    <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" />
                    BIG (C4–C{visibleCores.length - 1}): {displaySample?.bigAvgMhz != null ? `${displaySample.bigAvgMhz} MHz` : 'OFF'}
                  </span>
                  <span className="flex items-center gap-1.5 text-emerald-300">
                    <span className="w-2.5 h-0.5 bg-emerald-400 inline-block" />
                    LITTLE (C0–C3): {displaySample?.littleAvgMhz != null ? `${displaySample.littleAvgMhz} MHz` : 'OFF'}
                  </span>
                </>
              ) : (
                <span className="flex items-center gap-1.5 text-cyan-300">
                  <span className="w-2.5 h-0.5 bg-cyan-400 inline-block" />
                  Avg: {displaySample?.avgMhz != null ? `${displaySample.avgMhz} MHz` : '--'}
                </span>
              )}
            </div>
            <span className="text-slate-500">
              {hovered ? new Date(hovered.timestamp).toLocaleTimeString() : 'Hover chart to inspect'}
            </span>
          </div>

          <svg
            width={width}
            height={CHART_HEIGHT}
            className="overflow-visible select-none"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoverIdx(null)}
          >
            {gridValues.map((v, i) => (
              <g key={i}>
                <line
                  x1={PAD.left} y1={toY(v)}
                  x2={PAD.left + cw} y2={toY(v)}
                  stroke="#334155" strokeWidth={1} strokeDasharray="4 4"
                />
                <text x={PAD.left - 8} y={toY(v) + 3} textAnchor="end" className="text-[10px] fill-slate-500 font-mono">
                  {Math.round(v)}
                </text>
              </g>
            ))}

            <text
              x={12} y={PAD.top + ch / 2}
              textAnchor="middle"
              transform={`rotate(-90, 12, ${PAD.top + ch / 2})`}
              className="text-[9px] fill-slate-600 font-mono uppercase tracking-wider"
            >
              MHz
            </text>

            {bigArea && <polygon points={bigArea} fill="#22d3ee" fillOpacity={0.14} />}
            {littleLine && (
              <polyline points={littleLine} fill="none" stroke="#34d399" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round" />
            )}
            {bigLine && (
              <polyline points={bigLine} fill="none" stroke="#22d3ee" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            )}
            {peakLine && (
              <polyline points={peakLine} fill="none" stroke="#fbbf24" strokeWidth={1.6} strokeDasharray="4 3" strokeLinejoin="round" strokeLinecap="round" />
            )}

            {hoverIdx != null && (
              <line
                x1={toX(hoverIdx)} y1={PAD.top}
                x2={toX(hoverIdx)} y2={PAD.top + ch}
                stroke="rgba(148,163,184,0.4)" strokeWidth={1}
              />
            )}

            {history.length > 0 && (() => {
              const idx = hoverIdx != null ? hoverIdx : history.length - 1;
              const sample = history[idx];
              if (!sample) return null;
              const bigVal = isMultiCluster ? sample.bigAvgMhz : sample.avgMhz;
              return (
                <g>
                  {sample.peakMhz != null && (
                    <circle cx={toX(idx)} cy={toY(sample.peakMhz)} r={3.5} fill="#fbbf24" stroke="#0f172a" strokeWidth={1.5} />
                  )}
                  {bigVal != null && (
                    <circle cx={toX(idx)} cy={toY(bigVal)} r={3.5} fill="#22d3ee" stroke="#0f172a" strokeWidth={1.5} />
                  )}
                  {isMultiCluster && sample.littleAvgMhz != null && (
                    <circle cx={toX(idx)} cy={toY(sample.littleAvgMhz)} r={3.5} fill="#34d399" stroke="#0f172a" strokeWidth={1.5} />
                  )}
                </g>
              );
            })()}

            <text x={PAD.left} y={CHART_HEIGHT - 4} className="text-[9px] fill-slate-600 font-mono">
              -{Math.round((MAX_SAMPLES * 2) / 60)}m
            </text>
            <text x={PAD.left + cw} y={CHART_HEIGHT - 4} textAnchor="end" className="text-[9px] fill-slate-600 font-mono">
              now
            </text>
          </svg>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4">
            {visibleCores.map((core, idx) => {
              const freq = core.freqMhz;
              const pct = freq != null ? Math.min((freq / yMax) * 100, 100) : 0;
              const color = CORE_COLORS[idx % CORE_COLORS.length];
              return (
                <div key={core.core} className="rounded-xl bg-white/[0.03] border border-white/[0.06] px-3 py-2">
                  <div className="flex items-center justify-between text-[10px] font-mono mb-1.5">
                    <span className="text-slate-400 flex items-center gap-1.5">
                      <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: freq != null ? color : '#475569' }} />
                      CPU{core.core}
                      {isMultiCluster && (
                        <span className="text-[8px] text-slate-600">{idx < 4 ? 'LTL' : 'BIG'}</span>
                      )}
                    </span>
                    <span className={freq != null ? 'text-slate-200 font-semibold' : 'text-slate-600'}>
                      {freq != null ? `${freq} MHz` : 'OFF'}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.05] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${pct}%`, backgroundColor: color }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {visibleCores.map((core, idx) => {
            const color = CORE_COLORS[idx % CORE_COLORS.length];
            const coreSeries = history.map((e) => e.cores[idx] ?? null);
            return (
              <div key={core.core} className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-mono text-slate-400 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full" style={{ backgroundColor: color }} />
                    CPU{core.core}
                  </span>
                  <span className={`text-xs font-mono font-semibold ${core.freqMhz != null ? 'text-slate-100' : 'text-slate-600'}`}>
                    {core.freqMhz != null ? `${core.freqMhz} MHz` : 'OFF'}
                  </span>
                </div>
                <MiniSparkline values={coreSeries} color={color} maxMhz={yMax} />
              </div>
            );
          })}
        </div>
      )}

      {showGpuChart && (
        <GpuHistoryChart history={history} gpu={gpu} width={width} />
      )}
    </div>
  );
}
