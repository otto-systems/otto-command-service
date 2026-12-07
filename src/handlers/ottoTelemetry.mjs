import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readJsonState, resolveMaestroRoot } from "./ottoStorage.mjs";
import path from "node:path";
import fs from "node:fs/promises";

const execFileAsync = promisify(execFile);
let previousNetworkSample = null;

async function gpuSnapshot() {
  try {
    const { stdout } = await execFileAsync(
      "nvidia-smi",
      ["--query-gpu=name,memory.total,memory.used", "--format=csv,noheader,nounits"],
      { timeout: 1500, windowsHide: true }
    );
    const [name, totalMb, usedMb] = stdout.trim().split(",").map((value) => value.trim());
    return { name: name || "Unknown GPU", vramTotal: Number(totalMb || 0) * 1024 * 1024, vramUsed: Number(usedMb || 0) * 1024 * 1024 };
  } catch {
    if (process.platform === "win32") {
      try {
        const { stdout } = await execFileAsync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_VideoController | Select-Object -First 1 Name,AdapterRAM | ConvertTo-Json -Compress)"],
          { timeout: 2000, windowsHide: true }
        );
        const value = JSON.parse(stdout);
        return { name: value.Name || "Unknown GPU", vramTotal: Number(value.AdapterRAM || 0), vramUsed: 0 };
      } catch {
        // No GPU telemetry tool is available; return an explicit unavailable value.
      }
    }
    return { name: "Unavailable", vramTotal: 0, vramUsed: 0 };
  }
}

async function diskSnapshot() {
  const root = resolveMaestroRoot();
  const volumeRoot = process.platform === "win32" ? path.parse(root).root : root;
  if (process.platform === "win32") {
    try {
      const drive = volumeRoot.replaceAll("\\", "").replace(":", "");
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", `$d=Get-PSDrive -Name '${drive}'; [PSCustomObject]@{Used=$d.Used;Free=$d.Free;Total=$d.Used+$d.Free}|ConvertTo-Json -Compress`],
        { timeout: 2000, windowsHide: true }
      );
      const value = JSON.parse(stdout);
      return { total: Number(value.Total || 0), used: Number(value.Used || 0), available: Number(value.Free || 0) };
    } catch {
      // Fall back below so telemetry remains explicit rather than failing the page.
    }
  }
  const stats = await fs.statfs(volumeRoot);
  const total = stats.blocks * stats.bsize;
  const available = stats.bavail * stats.bsize;
  return { total, used: total - available, available };
}

async function cpuLoad() {
  const start = os.cpus();
  await new Promise((resolve) => setTimeout(resolve, 120));
  const end = os.cpus();
  let idleDelta = 0;
  let totalDelta = 0;
  for (let index = 0; index < start.length; index += 1) {
    const a = Object.values(start[index].times).reduce((sum, value) => sum + value, 0);
    const b = Object.values(end[index].times).reduce((sum, value) => sum + value, 0);
    idleDelta += end[index].times.idle - start[index].times.idle;
    totalDelta += b - a;
  }
  return totalDelta === 0 ? 0 : (1 - idleDelta / totalDelta) * 100;
}

async function runtimeSnapshot() {
  const inventory = await readJsonState("discovery-inventory.json", { nodes: [] });
  const active = (inventory.nodes ?? []).filter((node) =>
    !["missing", "degraded", "offline"].includes(String(node.status).toLowerCase())
  );
  return {
    runningAgents: active.filter((node) => node.type === "agent").length,
    runningWorkflows: 0,
    activeModels: active.filter((node) => node.type === "model").length
  };
}

async function networkSnapshot() {
  const connected = Object.values(os.networkInterfaces())
    .flat()
    .some((entry) => entry && !entry.internal && entry.address);
  let received = 0;
  let sent = 0;
  let latency = 0;

  if (process.platform === "win32") {
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "$s=Get-NetAdapterStatistics -ErrorAction Stop | Where-Object {$_.ReceivedBytes -or $_.SentBytes}; [PSCustomObject]@{Received=($s|Measure-Object ReceivedBytes -Sum).Sum;Sent=($s|Measure-Object SentBytes -Sum).Sum}|ConvertTo-Json -Compress"],
        { timeout: 2000, windowsHide: true }
      );
      const counters = JSON.parse(stdout);
      received = Number(counters.Received || 0);
      sent = Number(counters.Sent || 0);
    } catch (error) {
      console.warn(`Network counter collection unavailable: ${error.message}`);
    }
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", "(Test-Connection -ComputerName 1.1.1.1 -Count 1 -ErrorAction Stop).ResponseTime"],
        { timeout: 3000, windowsHide: true }
      );
      latency = Number.parseFloat(stdout) || 0;
    } catch (error) {
      console.warn(`Network latency collection unavailable: ${error.message}`);
    }
  }

  const now = Date.now();
  const elapsedSeconds = previousNetworkSample ? (now - previousNetworkSample.collectedAt) / 1000 : 0;
  const downloadSpeed = previousNetworkSample && elapsedSeconds > 0
    ? Math.max(0, received - previousNetworkSample.received) * 8 / elapsedSeconds / 1_000_000
    : 0;
  const uploadSpeed = previousNetworkSample && elapsedSeconds > 0
    ? Math.max(0, sent - previousNetworkSample.sent) * 8 / elapsedSeconds / 1_000_000
    : 0;
  previousNetworkSample = { collectedAt: now, received, sent };
  return { connected, downloadSpeed, uploadSpeed, latency };
}

export async function snapshot() {
  const [cpuUtilization, storage, gpu, runtime, network] = await Promise.all([
    cpuLoad(),
    diskSnapshot(),
    gpuSnapshot(),
    runtimeSnapshot(),
    networkSnapshot()
  ]);
  const cpus = os.cpus();
  const totalMemory = os.totalmem();
  const availableMemory = os.freemem();
  const load = os.loadavg();

  return {
    ok: true,
    collectedAt: new Date().toISOString(),
    network,
    cpu: {
      utilization: cpuUtilization,
      coreCount: cpus.length,
      load: load[0] ?? 0
    },
    memory: {
      total: totalMemory,
      used: Math.max(0, totalMemory - availableMemory),
      available: availableMemory
    },
    storage,
    gpu,
    runtime
  };
}
