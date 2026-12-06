import os from "node:os";
import fs from "node:fs/promises";
import path from "node:path";
import { readJsonState, writeJsonState } from "./ottoStorage.mjs";
import { list } from "./ottoNotification.mjs";

const STATE_FILE = "otto-diagnostic-packages.json";

const DEFAULT_PACKAGES = [
  {
    packageId: "otto.diagnostics.install-status",
    packageName: "Install Status",
    version: "1.0.0",
    description: "Runs the Otto install scan and records repair attempts in Diagnostics.",
    status: "not-run",
    lastRun: null,
    repairHistory: []
  },
  {
    packageId: "otto.diagnostics.ai-runtime-health",
    packageName: "AI Runtime Health",
    version: "1.0.0",
    description: "Checks local model runtimes and active AI endpoints.",
    status: "not-run",
    lastRun: null
  },
  {
    packageId: "otto.diagnostics.agent-reachability",
    packageName: "Agent Reachability",
    version: "1.0.0",
    description: "Validates agent orchestration and command-service reachability.",
    status: "not-run",
    lastRun: null
  },
  {
    packageId: "otto.diagnostics.memory-analyzer",
    packageName: "Memory Analyzer",
    version: "1.0.0",
    description: "Measures available system memory and detects constrained capacity.",
    status: "not-run",
    lastRun: null
  },
  {
    packageId: "otto.diagnostics.storage-analyzer",
    packageName: "Storage Analyzer",
    version: "1.0.0",
    description: "Checks the Maestro runtime volume for capacity and write access.",
    status: "not-run",
    lastRun: null
  },
  {
    packageId: "otto.diagnostics.network-analyzer",
    packageName: "Network Analyzer",
    version: "1.0.0",
    description: "Checks configured network interfaces and route availability.",
    status: "not-run",
    lastRun: null
  },
  {
    packageId: "otto.diagnostics.workflow-validator",
    packageName: "Workflow Validator",
    version: "1.0.0",
    description: "Validates Maestro workflow and UI contract artifacts.",
    status: "not-run",
    lastRun: null
  }
];

async function packagesState() {
  const state = await readJsonState(STATE_FILE, { packages: DEFAULT_PACKAGES, removedDefaultPackageIds: [] });
  if (!Array.isArray(state.packages)) {
    throw new Error("Diagnostic package state is malformed.");
  }
  if (!Array.isArray(state.removedDefaultPackageIds)) {
    state.removedDefaultPackageIds = [];
  }
  const defaultOrder = DEFAULT_PACKAGES.map((item) => item.packageId);
  const defaultById = new Map(DEFAULT_PACKAGES.map((item) => [item.packageId, item]));
  const existingById = new Map(state.packages.map((item) => [item.packageId, item]));
  let mutated = false;

  for (const [packageId, defaultPackage] of defaultById.entries()) {
    if (state.removedDefaultPackageIds.includes(packageId)) {
      continue;
    }
    if (!existingById.has(packageId)) {
      state.packages.push(structuredClone(defaultPackage));
      mutated = true;
      continue;
    }

    const installed = existingById.get(packageId);
    if (installed.packageName === undefined) {
      installed.packageName = defaultPackage.packageName;
      mutated = true;
    }
    if (installed.version === undefined) {
      installed.version = defaultPackage.version;
      mutated = true;
    }
    if (installed.description === undefined) {
      installed.description = defaultPackage.description;
      mutated = true;
    }
    if (packageId === "otto.diagnostics.install-status" && !Array.isArray(installed.repairHistory)) {
      installed.repairHistory = [];
      mutated = true;
    }
  }

  state.packages.sort((left, right) => {
    const leftIndex = defaultOrder.indexOf(left.packageId);
    const rightIndex = defaultOrder.indexOf(right.packageId);
    if (leftIndex === -1 && rightIndex === -1) return left.packageId.localeCompare(right.packageId);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });

  if (mutated) {
    await writeJsonState(STATE_FILE, state);
  }
  return state;
}

function result(status, message, recommendation = null) {
  return { status, message, recommendation };
}

async function maestroRoot() {
  const { resolveMaestroRoot } = await import("./ottoStorage.mjs");
  return resolveMaestroRoot();
}

async function executePackage(diagnosticPackage) {
  const start = Date.now();
  let check;

  switch (diagnosticPackage.packageId) {
    case "otto.diagnostics.install-status": {
      const { handle } = await import("./maestroRepair.mjs");
      const scan = await handle({ verifyOnly: true });
      if (scan.ok) {
        check = result("passed", `Install scan passed (${scan.checks?.length ?? 0} checks).`);
      } else if ((scan.missing?.length ?? 0) > 0) {
        check = result(
          "warning",
          `Install scan found ${scan.missing.length} missing artifact(s).`,
          "Use Repair on this package to replay install lifecycle validation."
        );
      } else {
        check = result("failed", "Install scan failed unexpectedly.", scan.error ?? "Review Maestro repair logs.");
      }
      check.scan = {
        ok: scan.ok,
        mode: scan.mode,
        missing: scan.missing ?? [],
        checks: scan.checks ?? []
      };
      break;
    }
    case "otto.diagnostics.ai-runtime-health": {
      const inventoryPath = path.join(await maestroRoot(), "runtime", "discovery-inventory.json");
      try {
        const inventory = JSON.parse(await fs.readFile(inventoryPath, "utf8"));
        const runtimes = (inventory.nodes ?? []).filter((node) =>
          ["ollama", "lmstudio", "runtime", "model"].includes(String(node.type).toLowerCase())
        );
        check = runtimes.length > 0
          ? result("passed", `Found ${runtimes.length} local AI runtime or model resource(s).`)
          : result("warning", "No local AI runtimes or models were discovered.", "Run an AI Center scan.");
      } catch (error) {
        check = error?.code === "ENOENT"
          ? result("warning", "No AI discovery inventory is available yet.", "Run an AI Center scan.")
          : result("failed", `AI inventory is invalid: ${error.message}`);
      }
      break;
    }
    case "otto.diagnostics.agent-reachability": {
      const notifications = await list({ limit: 1 });
      check = notifications.ok
        ? result("passed", "Otto command and notification storage are reachable.")
        : result("failed", "Otto command storage did not respond.");
      break;
    }
    case "otto.diagnostics.memory-analyzer": {
      const availablePercent = os.totalmem() === 0 ? 0 : (os.freemem() / os.totalmem()) * 100;
      check = availablePercent >= 10
        ? result("passed", `${availablePercent.toFixed(1)}% memory is available.`)
        : result("warning", `${availablePercent.toFixed(1)}% memory is available.`, "Close unused applications or processes.");
      break;
    }
    case "otto.diagnostics.storage-analyzer": {
      const runtimeDir = path.join(await maestroRoot(), "runtime");
      const probePath = path.join(runtimeDir, ".storage-diagnostic.tmp");
      try {
        await fs.mkdir(runtimeDir, { recursive: true });
        await fs.writeFile(probePath, "ok", "utf8");
        await fs.rm(probePath);
        check = result("passed", "Maestro runtime storage is writable.");
      } catch (error) {
        check = result("failed", `Runtime storage is unavailable: ${error.message}`, "Check storage permissions.");
      }
      break;
    }
    case "otto.diagnostics.network-analyzer": {
      const addresses = Object.values(os.networkInterfaces()).flat().filter((entry) =>
        entry && !entry.internal && entry.address
      );
      check = addresses.length > 0
        ? result("passed", `${addresses.length} active network address(es) detected.`)
        : result("warning", "No active non-loopback network interfaces were detected.", "Connect to a network.");
      break;
    }
    case "otto.diagnostics.workflow-validator": {
      const root = await maestroRoot();
      const required = [
        "otto/manifests/maestro-feature-catalog.json",
        "otto/manifests/maestro-ui-contract.json",
        "ui/navigation/maestro-panels.json"
      ];
      try {
        await Promise.all(required.map(async (file) => JSON.parse(await fs.readFile(path.join(root, file), "utf8"))));
        check = result("passed", `Validated ${required.length} workflow and UI contract artifacts.`);
      } catch (error) {
        check = result("failed", `Workflow contract validation failed: ${error.message}`);
      }
      break;
    }
    default:
      check = result("failed", `Package ${diagnosticPackage.packageId} has no registered analyzer.`);
  }

  return {
    ...check,
    executionDuration: Date.now() - start,
    timestamp: new Date().toISOString()
  };
}

export async function listPackages() {
  const state = await packagesState();
  if (state.packages === DEFAULT_PACKAGES) {
    await writeJsonState(STATE_FILE, state);
  }
  const installedIds = new Set(state.packages.map((item) => item.packageId));
  return {
    ok: true,
    packages: state.packages,
    availablePackages: DEFAULT_PACKAGES.filter((item) => !installedIds.has(item.packageId))
  };
}

export async function run(params = {}) {
  const state = await packagesState();
  const packageIds = Array.isArray(params.packageIds) && params.packageIds.length > 0
    ? new Set(params.packageIds)
    : new Set(state.packages.map((item) => item.packageId));
  const selected = state.packages.filter((item) => packageIds.has(item.packageId));
  if (selected.length === 0) throw new Error("No installed diagnostic packages matched the selection.");

  const results = [];
  for (const diagnosticPackage of selected) {
    const diagnostic = await executePackage(diagnosticPackage);
    diagnosticPackage.status = diagnostic.status;
    diagnosticPackage.lastRun = diagnostic.timestamp;
    diagnosticPackage.lastResult = diagnostic;
    results.push({ packageId: diagnosticPackage.packageId, ...diagnostic });
  }
  await writeJsonState(STATE_FILE, state);
  return { ok: true, results, packages: state.packages };
}

export async function repair(params = {}) {
  const packageId = params.packageId ?? "otto.diagnostics.install-status";
  if (packageId !== "otto.diagnostics.install-status") {
    throw new Error("Repair is supported only for the Install Status diagnostic package.");
  }

  const state = await packagesState();
  const diagnosticPackage = state.packages.find((item) => item.packageId === packageId);
  if (!diagnosticPackage) {
    throw new Error(`Diagnostic package ${packageId} is not installed.`);
  }

  const { backupCreateSnapshot, rollbackExecuteState } = await import("./ottoRecoveryCore.mjs");
  const { handle } = await import("./maestroRepair.mjs");
  const startedAt = new Date().toISOString();
  const preValidation = await handle({ verifyOnly: true });
  const backup = await backupCreateSnapshot({
    category: "repair",
    reason: "Diagnostics repair preflight snapshot",
    dryRun: params.dryRun === true
  });
  const repairResult = params.dryRun === true
    ? { ok: preValidation.ok, repaired: false, mode: "dry-run", missing: preValidation.missing ?? [], error: null }
    : await handle({ verifyOnly: false });
  const postValidation = await handle({ verifyOnly: true });
  let rollback = null;
  if (!postValidation.ok && params.autoRollback !== false && backup.snapshotId) {
    rollback = await rollbackExecuteState({
      snapshotId: backup.snapshotId,
      dryRun: params.dryRun === true,
      trigger: "diagnostics-repair-validation-failure",
      reason: "Automatic rollback after failed diagnostics repair validation"
    });
  }

  const repairStatus = repairResult.ok ? "passed" : "failed";
  const repairEntry = {
    attemptedAt: startedAt,
    status: repairStatus,
    repaired: Boolean(repairResult.repaired),
    mode: repairResult.mode,
    missing: repairResult.missing ?? [],
    error: repairResult.error ?? null,
    backupSnapshotId: backup.snapshotId,
    preValidationOk: preValidation.ok,
    postValidationOk: postValidation.ok,
    rollbackId: rollback?.rollbackId ?? null
  };

  diagnosticPackage.status = repairResult.ok ? "passed" : "failed";
  diagnosticPackage.lastRun = startedAt;
  diagnosticPackage.lastRepair = repairEntry;
  diagnosticPackage.lastResult = {
    status: repairStatus,
    message: repairResult.ok
      ? "Repair attempt completed successfully."
      : `Repair attempt failed${repairResult.error ? `: ${repairResult.error}` : "."}`,
    recommendation: repairResult.ok
      ? null
      : "Review missing artifacts and re-run repair after resolving prerequisites.",
    executionDuration: 0,
    timestamp: startedAt,
    repair: repairEntry,
    backup,
    preValidation,
    postValidation,
    rollback
  };
  diagnosticPackage.repairHistory = [repairEntry, ...(diagnosticPackage.repairHistory ?? [])].slice(0, 15);
  await writeJsonState(STATE_FILE, state);
  return { ok: true, packageId, repair: repairEntry, result: repairResult, packages: state.packages };
}

export async function install(params = {}) {
  const state = await packagesState();
  const packageId = params.packageId?.trim();
  if (!packageId) throw new Error("Package identifier is required.");
  if (state.packages.some((item) => item.packageId === packageId)) {
    throw new Error(`Diagnostic package ${packageId} is already installed.`);
  }
  const catalogPackage = DEFAULT_PACKAGES.find((item) => item.packageId === packageId);
  if (!catalogPackage) {
    throw new Error(`Diagnostic package ${packageId} is not available in the Otto package catalog.`);
  }
  const installed = {
    ...catalogPackage,
    packageName: params.packageName?.trim() || catalogPackage.packageName,
    version: params.version?.trim() || catalogPackage.version,
    description: params.description?.trim() || catalogPackage.description,
    status: "not-run",
    lastRun: null
  };
  state.packages.push(installed);
  state.removedDefaultPackageIds = state.removedDefaultPackageIds.filter((value) => value !== packageId);
  await writeJsonState(STATE_FILE, state);
  return { ok: true, package: installed, packages: state.packages };
}

export async function update(params = {}) {
  const state = await packagesState();
  const diagnosticPackage = state.packages.find((item) => item.packageId === params.packageId);
  if (!diagnosticPackage) throw new Error(`Diagnostic package ${params.packageId} is not installed.`);
  diagnosticPackage.version = params.version || bumpPatch(diagnosticPackage.version);
  diagnosticPackage.lastUpdated = new Date().toISOString();
  await writeJsonState(STATE_FILE, state);
  return { ok: true, package: diagnosticPackage, packages: state.packages };
}

export async function remove(params = {}) {
  const state = await packagesState();
  const remaining = state.packages.filter((item) => item.packageId !== params.packageId);
  if (remaining.length === state.packages.length) {
    throw new Error(`Diagnostic package ${params.packageId} is not installed.`);
  }
  state.packages = remaining;
  if (DEFAULT_PACKAGES.some((item) => item.packageId === params.packageId)) {
    if (!state.removedDefaultPackageIds.includes(params.packageId)) {
      state.removedDefaultPackageIds.push(params.packageId);
    }
  }
  await writeJsonState(STATE_FILE, state);
  return { ok: true, packageId: params.packageId, packages: state.packages };
}

function bumpPatch(version) {
  const [major = 1, minor = 0, patch = 0] = version.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
}
