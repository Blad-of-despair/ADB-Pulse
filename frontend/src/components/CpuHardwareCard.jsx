import { useState } from 'react';
import { Cpu, ShieldCheck, ShieldAlert, Gauge, Hash, AlertCircle, Zap, Activity } from 'lucide-react';

const deviceMessages = {
  no_device: ['No Device Detected', 'Connect your J7 Max via USB with USB Debugging enabled'],
  unauthorized: ['Device Unauthorized', 'Accept the RSA fingerprint prompt on your phone'],
  adb_not_found: ['ADB Not Found', 'Install Android platform tools or set ADB_PATH env var'],
};

function cpuLoadColor(pct) {
  if (pct < 30) return 'bg-emerald-400';
  if (pct < 60) return 'bg-cyan-400';
  if (pct < 80) return 'bg-amber-400';
  return 'bg-red-400';
}

function cpuTextColor(pct) {
  if (pct < 30) return 'text-emerald-400';
  if (pct < 60) return 'text-cyan-400';
  if (pct < 80) return 'text-amber-400';
  return 'text-red-400';
}

export default function CpuHardwareCard({ cpu, cpuInfo, governor, gpu, deviceError }) {
  const [settingLevel, setSettingLevel] = useState(null);
  const [gpuError, setGpuError] = useState(null);
  const [probing, setProbing] = useState(false);
  const [probeResult, setProbeResult] = useState(null);

  const applyGpuLevel = async (level) => {
    setSettingLevel(level);
    setGpuError(null);
    try {
      const res = await fetch('/api/gpu/speed', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ level }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setGpuError(data.error || 'Failed to update GPU speed');
      }
    } catch (err) {
      setGpuError(err.message);
    } finally {
      setSettingLevel(null);
    }
  };

  const runGpuProbe = async () => {
    setProbing(true);
    setGpuError(null);
    try {
      const res = await fetch('/api/gpu/probe', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setGpuError(data.error || 'Probe failed');
      } else {
        setProbeResult(data);
      }
    } catch (err) {
      setGpuError(err.message);
    } finally {
      setProbing(false);
    }
  };

  if (!cpu) {
    const msg = deviceMessages[deviceError];
    return (
      <div className="glass p-6 flex items-center justify-center h-72">
        <div className="flex flex-col items-center gap-3 text-slate-500 text-center max-w-xs">
          <AlertCircle size={36} className={deviceError ? 'text-amber-400' : 'animate-pulse text-slate-500'} />
          <span className="text-sm font-medium">{msg?.[0] || 'Awaiting CPU data...'}</span>
          {msg?.[1] && <span className="text-xs text-slate-600">{msg[1]}</span>}
        </div>
      </div>
    );
  }

  const usage = cpu.usagePercent ?? 0;
  const restricted = governor?.restricted ?? false;
  const cores = cpuInfo?.cores || 0;
  const maxFreq = cpuInfo?.maxFreqMhz || 0;
  const freqLabel = maxFreq ? `${(maxFreq / 1000).toFixed(1)} GHz` : '';
  const cpuModel = cpuInfo?.governor || '';

  return (
    <div className="glass p-6 relative overflow-hidden">
      <div className="flex items-center justify-between mb-6">
        <h2 className="stat-label flex items-center gap-2">
          <Cpu size={14} className="text-cyan-400" />
          CPU & Hardware{cores ? ` (${cores} Cores)` : ''}
        </h2>
        <span className={`badge-${restricted ? 'emerald' : 'amber'} text-[10px]`}>
          {restricted ? 'Capped' : 'Uncapped'}
        </span>
      </div>

      <div className="mb-6">
        <div className="flex items-baseline justify-between mb-2">
          <span className="stat-label">Total CPU Load</span>
          <span className={`stat-value text-2xl ${cpuTextColor(usage)}`}>
            {usage.toFixed(1)}<span className="text-xs text-slate-500 ml-0.5">%</span>
          </span>
        </div>
        <div className="h-3 glass rounded-full overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-700 ease-out ${cpuLoadColor(usage)}`}
            style={{ width: `${Math.min(usage, 100)}%` }}
          />
        </div>
        <div className="flex justify-between mt-1.5 text-[10px] text-slate-500">
          <span>Idle</span>
          <span>Max</span>
        </div>
      </div>

      <div className={`glass rounded-xl px-4 py-3.5 border ${restricted ? 'border-emerald-500/20' : 'border-amber-500/20'} mb-3`}>
        {restricted ? (
          <div className="flex items-start gap-3">
            <ShieldCheck size={20} className="text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-emerald-400">Hardware Protection Active</p>
              <p className="text-xs text-slate-400 mt-0.5">
                CPU Capped{freqLabel ? ` (${freqLabel} Max)` : ''}
              </p>
              <div className="flex items-center gap-3 mt-2 text-[10px] text-slate-500">
                {freqLabel && <span className="flex items-center gap-1"><Gauge size={10} /> {freqLabel} Max</span>}
                {cores > 0 && <span className="flex items-center gap-1"><Hash size={10} /> {cores} Cores</span>}
              </div>
            </div>
          </div>
        ) : (
          <div className="flex items-start gap-3">
            <ShieldAlert size={20} className="text-amber-400 shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-amber-400">CPU Performance Uncapped</p>
              <p className="text-xs text-slate-400 mt-0.5">
                Standard Mode{freqLabel ? ` (${freqLabel} Max)` : ''}
              </p>
              <div className="flex items-center gap-3 mt-2 text-[10px] text-slate-500">
                {freqLabel && <span className="flex items-center gap-1"><Gauge size={10} /> {freqLabel} Max</span>}
                {cores > 0 && <span className="flex items-center gap-1"><Hash size={10} /> {cores} Cores</span>}
              </div>
            </div>
          </div>
        )}
      </div>

      {gpu && (
        <div className="glass rounded-xl px-4 py-3 border border-white/[0.06] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="stat-label flex items-center gap-1.5">
              <Cpu size={10} className="text-cyan-400" />
              GPU
              {gpu.currentFreqMhz != null && (
                <span className="font-mono text-[11px] font-semibold text-cyan-300 ml-1">
                  {gpu.currentFreqMhz} MHz{gpu.currentLevel != null ? ` (Lvl ${gpu.currentLevel})` : ''}
                </span>
              )}
            </span>
            <span className="text-xs text-slate-500 truncate">{gpu.model || ''}</span>
          </div>

          {gpu.usagePercent != null ? (
            <div className="flex items-center gap-3">
              <div className="flex-1 h-2 glass rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full bg-cyan-400 transition-all duration-700"
                  style={{ width: `${Math.min(gpu.usagePercent, 100)}%` }}
                />
              </div>
              <span className="font-mono text-xs font-semibold text-cyan-400 w-12 text-right">
                {gpu.usagePercent.toFixed(1)}%
              </span>
            </div>
          ) : (
            <div className="text-[10px] text-slate-500">Usage data unavailable</div>
          )}

          {gpu.canControlSpeed && Array.isArray(gpu.availableFreqsMhz) && gpu.availableFreqsMhz.length > 0 && (
            <div className="pt-2 border-t border-white/[0.06] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                  <Zap size={10} />
                  Rooted GPU Speed Cap
                </span>
                {gpu.hasGpufreqProbe && (
                  <button
                    onClick={runGpuProbe}
                    disabled={probing}
                    className="text-[10px] font-mono px-2 py-0.5 rounded bg-white/[0.05] hover:bg-cyan-500/20 text-cyan-300 border border-white/[0.08] transition-colors flex items-center gap-1 disabled:opacity-50"
                    title="Sample live GPU frequency at 50ms intervals for 2s"
                  >
                    <Activity size={10} />
                    {probing ? 'Probing...' : 'Probe Spikes'}
                  </button>
                )}
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {gpu.availableFreqsMhz.map((mhz, level) => {
                  const active = gpu.upboundLevel === level;
                  const busy = settingLevel === level;
                  const isMin = level === 0;
                  const isMax = level === gpu.availableFreqsMhz.length - 1;
                  return (
                    <button
                      key={level}
                      onClick={() => applyGpuLevel(level)}
                      disabled={settingLevel !== null}
                      className={`px-2 py-1.5 rounded-lg border text-left transition-all disabled:opacity-50 ${
                        active
                          ? (isMax
                              ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                              : 'bg-cyan-500/20 border-cyan-400/50 text-cyan-300')
                          : 'bg-white/[0.03] border-white/[0.06] text-slate-400 hover:bg-white/[0.07] hover:text-slate-200'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[10px] font-mono font-semibold">
                        <span>{busy ? '...' : `${mhz}`}</span>
                        <span className="text-[9px] opacity-75">
                          {isMax ? 'MAX' : isMin ? 'MIN' : `L${level}`}
                        </span>
                      </div>
                      <div className="text-[9px] text-slate-500 font-mono">
                        Lvl {level} · MHz
                      </div>
                    </button>
                  );
                })}
              </div>

              <p className="text-[10px] text-slate-500">
                Higher level = faster GPU cap:{' '}
                <span className="text-amber-400 font-mono">Lvl 0</span> ({gpu.availableFreqsMhz[0]} MHz Min) →{' '}
                <span className="text-emerald-400 font-mono">Lvl {gpu.availableFreqsMhz.length - 1}</span> ({gpu.availableFreqsMhz[gpu.availableFreqsMhz.length - 1]} MHz MAX).
              </p>

              {probeResult && (
                <div className="text-[10px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 rounded-lg px-2.5 py-1.5 flex items-center justify-between">
                  <span>2s Probe ({probeResult.samplesMhz.length} samples):</span>
                  <span>Min {probeResult.minMhz} · Avg {probeResult.avgMhz} · Peak {probeResult.maxMhz} MHz</span>
                </div>
              )}

              {gpuError && (
                <p className="text-[10px] text-red-400 font-mono">{gpuError}</p>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
