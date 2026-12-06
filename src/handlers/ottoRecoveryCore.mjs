import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { readJsonState, resolveMaestroRoot, writeJsonState } from "./ottoStorage.mjs";

const SNAPSHOT_INDEX_FILE = "otto-recovery-snapshot-index.json";
const ROLLBACK_HISTORY_FILE = "otto-recovery-rollback-history.json";

function snapshotsRoot() {
  return path.join(resolveMaestroRoot(), "runtime", "otto-recovery-snapshots");
}

function normalizePaths(values) {
  if (!Array.isArray(values)) return [];
  return values
    .filter((value) => typeof value === "string" && value.trim().length > 0)
    .map((value) => value.trim());
}

function defaultSnapshotTargets() {
  const root = resolveMaestroRoot();
  return [
    path.join(root, "otto", "payload.json"),
    path.join(root, "otto", "maestro-payload.json"),
    path.join(root, "runtime", "otto-install-orchestration-state.json")
  ];
}

function toAbsolutePath(candidate) {
  if (path.isAbsolute(candidate)) return candidate;
  return path.join(resolveMaestroRoot(), candidate);
}

async function loadSnapshotIndex() {
  const state = await readJsonState(SNAPSHOT_INDEX_FILE, { snapshots: [] });
  if (!Array.isArray(state.snapshots)) {
    throw new Error("Recovery snapshot index is malformed.");
  }
  return state;
}

async function loadRollbackHistory() {
  const state = await readJsonState(ROLLBACK_HISTORY_FILE, { rollbacks: [] });
  if (!Array.isArray(state.rollbacks)) {
    throw new Error("Recovery rollback history is malformed.");
  }
  return state;
}

function summarizeEntries(entries) {
  let captured = 0;
  let missing = 0;
  for (const entry of entries) {
    if (entry.exists) captured += 1;
    else missing += 1;
  }
  return { captured, missing };
}

export async function backupCreateSnapshot(params = {}) {
  const targets = normalizePaths(params.includePaths).length > 0
    ? normalizePaths(params.includePaths).map(toAbsolutePath)
    : defaultSnapshotTargets();
  const dryRun = params.dryRun === true;
  const snapshotId = randomUUID();
  const createdAt = new Date().toISOString();
  const category = typeof params.category === "string" && params.category.trim()
    ? params.category.trim()
    : "manual";
  const reason = typeof params.reason === "string" && params.reason.trim()
    ? params.reason.trim()
    : "Manual backup request";
  const root = resolveMaestroRoot();
  const entries = [];

  for (const absolutePath of targets) {
    try {
      const content = await fs.readFile(absolutePath);
      entries.push({
        path: absolutePath,
        relativePath: path.relative(root, absolutePath),
        exists: true,
        encoding: "base64",
        content: content.toString("base64"),
        sizeBytes: content.byteLength
      });
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
        entries.push({
          path: absolutePath,
          relativePath: path.relative(root, absolutePath),
          exists: false,
          encoding: null,
          content: null,
          sizeBytes: 0
        });
        continue;
      }
      throw error;
    }
  }

  const summary = summarizeEntries(entries);
  const snapshotRecord = {
    snapshotId,
    category,
    reason,
    createdAt,
    status: "ready",
    dryRun,
    pathCount: entries.length,
    capturedPathCount: summary.captured,
    missingPathCount: summary.missing
  };

  if (!dryRun) {
    const snapshotDir = snapshotsRoot();
    await fs.mkdir(snapshotDir, { recursive: true });
    await fs.writeFile(
      path.join(snapshotDir, `${snapshotId}.json`),
      JSON.stringify({
        snapshotId,
        category,
        reason,
        createdAt,
        entries
      }, null, 2),
      "utf8"
    );

    const index = await loadSnapshotIndex();
    index.snapshots = [snapshotRecord, ...index.snapshots].slice(0, 200);
    await writeJsonState(SNAPSHOT_INDEX_FILE, index);
  }

  return {
    ok: true,
    snapshotId,
    category,
    reason,
    createdAt,
    dryRun,
    summary: {
      pathCount: entries.length,
      capturedPathCount: summary.captured,
      missingPathCount: summary.missing
    },
    state: dryRun ? "preview" : "ready"
  };
}

export async function backupListSnapshots(params = {}) {
  const limit = Number.isInteger(params.limit) ? Math.max(1, Math.min(params.limit, 200)) : 50;
  const includePreview = params.includePreview === true;
  const index = await loadSnapshotIndex();
  const snapshots = index.snapshots
    .filter((entry) => includePreview || entry.dryRun !== true)
    .slice(0, limit);
  return {
    ok: true,
    count: snapshots.length,
    snapshots
  };
}

async function readSnapshot(snapshotId) {
  const snapshotPath = path.join(snapshotsRoot(), `${snapshotId}.json`);
  const raw = await fs.readFile(snapshotPath, "utf8");
  return {
    snapshotPath,
    snapshot: JSON.parse(raw)
  };
}

export async function restoreExecuteSnapshot(params = {}) {
  const snapshotId = typeof params.snapshotId === "string" ? params.snapshotId : "";
  if (!snapshotId) {
    throw new Error("snapshotId is required");
  }

  const dryRun = params.dryRun === true;
  const restoredAt = new Date().toISOString();
  const { snapshotPath, snapshot } = await readSnapshot(snapshotId);
  const restoredPaths = [];
  const removedPaths = [];

  for (const entry of snapshot.entries ?? []) {
    const targetPath = toAbsolutePath(entry.path ?? entry.relativePath ?? "");
    if (!targetPath) continue;

    if (entry.exists) {
      if (!dryRun) {
        await fs.mkdir(path.dirname(targetPath), { recursive: true });
        await fs.writeFile(targetPath, Buffer.from(entry.content ?? "", "base64"));
      }
      restoredPaths.push(targetPath);
    } else {
      if (!dryRun) {
        await fs.rm(targetPath, { force: true });
      }
      removedPaths.push(targetPath);
    }
  }

  return {
    ok: true,
    snapshotId,
    snapshotPath,
    dryRun,
    restoredAt,
    restoredPathCount: restoredPaths.length,
    removedPathCount: removedPaths.length,
    restoredPaths,
    removedPaths
  };
}

export async function rollbackValidateState(params = {}) {
  const requestedSnapshotId = typeof params.snapshotId === "string" ? params.snapshotId : "";
  const index = await loadSnapshotIndex();
  const target = requestedSnapshotId
    ? index.snapshots.find((entry) => entry.snapshotId === requestedSnapshotId)
    : index.snapshots.find((entry) => entry.status === "ready");

  const checks = [];
  const addCheck = (id, ok, detail, recovery = null) => checks.push({ id, ok, detail, recovery });

  addCheck(
    "rollback.snapshot.available",
    Boolean(target),
    target
      ? `Snapshot ${target.snapshotId} is available for rollback`
      : "No rollback snapshot is available",
    "Create a backup snapshot before retrying rollback."
  );

  if (target) {
    const filePath = path.join(snapshotsRoot(), `${target.snapshotId}.json`);
    try {
      await fs.access(filePath);
      addCheck(
        "rollback.snapshot.file",
        true,
        `Snapshot file found at ${filePath}`
      );
    } catch {
      addCheck(
        "rollback.snapshot.file",
        false,
        `Snapshot file is missing at ${filePath}`,
        "Recreate snapshot and re-run rollback."
      );
    }
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    snapshotId: target?.snapshotId ?? null,
    checks,
    failures,
    recovery: failures.map((entry) => entry.recovery).filter(Boolean)
  };
}

export async function rollbackExecuteState(params = {}) {
  const validation = await rollbackValidateState({ snapshotId: params.snapshotId });
  if (!validation.ok) {
    return {
      ok: false,
      rollbackId: null,
      snapshotId: validation.snapshotId,
      validation
    };
  }

  const rollbackId = randomUUID();
  const dryRun = params.dryRun === true;
  const executedAt = new Date().toISOString();
  const restore = await restoreExecuteSnapshot({
    snapshotId: validation.snapshotId,
    dryRun
  });
  const trigger = typeof params.trigger === "string" && params.trigger.trim()
    ? params.trigger.trim()
    : "manual";
  const reason = typeof params.reason === "string" && params.reason.trim()
    ? params.reason.trim()
    : "Rollback requested";

  const rollbackEntry = {
    rollbackId,
    snapshotId: validation.snapshotId,
    trigger,
    reason,
    executedAt,
    dryRun,
    status: restore.ok ? "completed" : "failed",
    restoredPathCount: restore.restoredPathCount ?? 0,
    removedPathCount: restore.removedPathCount ?? 0
  };

  if (!dryRun) {
    const history = await loadRollbackHistory();
    history.rollbacks = [rollbackEntry, ...history.rollbacks].slice(0, 200);
    await writeJsonState(ROLLBACK_HISTORY_FILE, history);
  }

  return {
    ok: restore.ok,
    rollbackId,
    snapshotId: validation.snapshotId,
    trigger,
    reason,
    dryRun,
    validation,
    restore
  };
}
