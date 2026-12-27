import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export async function sampleProcessMetrics(pids = []) {
  const validPids = [...new Set(pids.filter(pid => Number.isInteger(pid) && pid > 0))];
  const nodeMem = process.memoryUsage();
  const base = {
    timestamp: new Date().toISOString(),
    nodePid: process.pid,
    nodeMemory: {
      rssBytes: nodeMem.rss,
      heapTotalBytes: nodeMem.heapTotal,
      heapUsedBytes: nodeMem.heapUsed,
      externalBytes: nodeMem.external,
      arrayBuffersBytes: nodeMem.arrayBuffers
    },
    processes: {}
  };
  if (validPids.length === 0 || process.platform !== 'win32') return base;
  try {
    const pidList = validPids.join(',');
    const psScript = `Get-Process -Id ${pidList} -ErrorAction SilentlyContinue | Select-Object Id,ProcessName,CPU,WorkingSet64,PrivateMemorySize64,HandleCount | ConvertTo-Json -Compress`;
    const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 4000, windowsHide: true });
    const raw = stdout.trim();
    if (raw) {
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const proc of list) {
        base.processes[proc.Id] = {
          pid: proc.Id,
          name: proc.ProcessName,
          cpuSeconds: Number(proc.CPU ?? 0),
          workingSetBytes: Number(proc.WorkingSet64 ?? 0),
          privateBytes: Number(proc.PrivateMemorySize64 ?? 0),
          handleCount: Number(proc.HandleCount ?? 0)
        };
      }
    }
  } catch {
    // Process may have exited during sampling.
  }
  return base;
}

export function computeTrendSummary(samples = []) {
  if (samples.length < 2) return { count: samples.length, rssDeltaBytes: 0, heapDeltaBytes: 0 };
  const first = samples[0];
  const last = samples[samples.length - 1];
  return {
    count: samples.length,
    durationSec: (Date.parse(last.timestamp) - Date.parse(first.timestamp)) / 1000,
    rssStartBytes: first.nodeMemory.rssBytes,
    rssEndBytes: last.nodeMemory.rssBytes,
    rssDeltaBytes: last.nodeMemory.rssBytes - first.nodeMemory.rssBytes,
    heapStartBytes: first.nodeMemory.heapUsedBytes,
    heapEndBytes: last.nodeMemory.heapUsedBytes,
    heapDeltaBytes: last.nodeMemory.heapUsedBytes - first.nodeMemory.heapUsedBytes
  };
}
