import fs from "node:fs/promises";
import { accessSync, constants, existsSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { resolveMaestroRoot, writeJsonState } from "./ottoStorage.mjs";

const SUPPORTED_PLATFORMS = new Set(["win32", "linux", "darwin"]);

function parseVersion(raw) {
  const cleaned = String(raw ?? "").trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return null;
  return {
    major: Number(match[1] ?? 0),
    minor: Number(match[2] ?? 0),
    patch: Number(match[3] ?? 0)
  };
}

function compareVersion(leftRaw, rightRaw) {
  const left = parseVersion(leftRaw);
  const right = parseVersion(rightRaw);
  if (!left || !right) return null;
  if (left.major !== right.major) return left.major > right.major ? 1 : -1;
  if (left.minor !== right.minor) return left.minor > right.minor ? 1 : -1;
  if (left.patch !== right.patch) return left.patch > right.patch ? 1 : -1;
  return 0;
}

function checkResult(id, ok, detail, recovery = null) {
  return { id, ok, detail, recovery };
}

function normalizePaths(values) {
  if (!Array.isArray(values)) return [];
  return values.filter((value) => typeof value === "string" && value.trim().length > 0);
}

function detectPython() {
  const commands = ["python", "python3"];
  for (const command of commands) {
    const result = spawnSync(command, ["--version"], { stdio: "pipe", encoding: "utf8" });
    if (result.status === 0) {
      const output = `${result.stdout || ""} ${result.stderr || ""}`.trim();
      const versionMatch = output.match(/(\d+\.\d+\.\d+)/);
      return {
        found: true,
        command,
        version: versionMatch ? versionMatch[1] : null,
        output
      };
    }
  }
  return { found: false, command: null, version: null, output: "" };
}

function detectCommandVersion(command, args = ["--version"]) {
  const candidates = process.platform === "win32" && !command.includes(".")
    ? [command, `${command}.cmd`, `${command}.exe`]
    : [command];

  for (const candidate of candidates) {
    const result = spawnSync(candidate, args, { stdio: "pipe", encoding: "utf8" });
    if (result.status !== 0) {
      continue;
    }

    const output = `${result.stdout || ""} ${result.stderr || ""}`.trim();
    const match = output.match(/(\d+\.\d+\.\d+)/);
    return {
      found: true,
      version: match ? match[1] : null,
      output
    };
  }

  return {
    found: false,
    version: null,
    output: ""
  };
}

function summarizeChecks(checks) {
  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    failures
  };
}

export async function envValidateHost(params = {}) {
  const platform = params.targetPlatform || process.platform;
  const architecture = params.targetArchitecture || process.arch;
  const checks = [
    checkResult(
      "platform.supported",
      SUPPORTED_PLATFORMS.has(platform),
      `Platform ${platform} ${SUPPORTED_PLATFORMS.has(platform) ? "is supported" : "is not supported"}`,
      "Use Windows, Linux, or macOS deployment targets."
    ),
    checkResult(
      "architecture.present",
      typeof architecture === "string" && architecture.length > 0,
      `Architecture resolved as ${architecture || "unknown"}`,
      "Provide a valid target architecture."
    )
  ];

  const summary = summarizeChecks(checks);
  return {
    ok: summary.ok,
    platform,
    architecture,
    checks,
    failures: summary.failures,
    recovery: summary.failures.map((entry) => entry.recovery).filter(Boolean)
  };
}

export async function envValidateRuntime(params = {}) {
  const requiredNodeVersion = typeof params.requiredNodeVersion === "string"
    ? params.requiredNodeVersion
    : "22.0.0";
  const requiredPythonVersion = typeof params.requiredPythonVersion === "string"
    ? params.requiredPythonVersion
    : "3.11.0";
  const requireNpm = params.requireNpm !== false;
  const requirePython = params.requirePython !== false;

  const checks = [];
  const nodeComparison = compareVersion(process.versions.node, requiredNodeVersion);
  checks.push(checkResult(
    "runtime.node",
    nodeComparison !== null && nodeComparison >= 0,
    `Node ${process.versions.node} (required >= ${requiredNodeVersion})`,
    `Install Node.js ${requiredNodeVersion}+ and retry.`
  ));

  if (requireNpm) {
    const npm = detectCommandVersion("npm");
    const npmComparison = npm.version ? compareVersion(npm.version, "9.0.0") : null;
    checks.push(checkResult(
      "runtime.npm",
      npm.found && npmComparison !== null && npmComparison >= 0,
      npm.found
        ? `npm ${npm.version ?? "unknown"} detected (required >= 9.0.0)`
        : "npm command not detected",
      "Install npm 9.0.0+ and ensure it is available on PATH."
    ));
  }

  if (requirePython) {
    const python = detectPython();
    const pythonComparison = python.version ? compareVersion(python.version, requiredPythonVersion) : null;
    checks.push(checkResult(
      "runtime.python",
      python.found && pythonComparison !== null && pythonComparison >= 0,
      python.found
        ? `Python ${python.version ?? "unknown"} detected (required >= ${requiredPythonVersion})`
        : "Python runtime not detected",
      `Install Python ${requiredPythonVersion}+ and ensure python/python3 is available on PATH.`
    ));
  }

  const summary = summarizeChecks(checks);
  return {
    ok: summary.ok,
    required: {
      node: requiredNodeVersion,
      python: requirePython ? requiredPythonVersion : null,
      npm: requireNpm ? "9.0.0" : null
    },
    detected: {
      node: process.versions.node
    },
    checks,
    failures: summary.failures,
    recovery: summary.failures.map((entry) => entry.recovery).filter(Boolean)
  };
}

export async function envValidatePaths(params = {}) {
  const requiredPaths = normalizePaths(params.requiredPaths);
  const writablePaths = normalizePaths(params.writablePaths);
  const checks = [];

  for (const requiredPath of requiredPaths) {
    checks.push(checkResult(
      `path.exists:${requiredPath}`,
      existsSync(requiredPath),
      `${requiredPath} ${existsSync(requiredPath) ? "exists" : "is missing"}`,
      `Create or provide access to ${requiredPath}.`
    ));
  }

  for (const writablePath of writablePaths) {
    let writable = false;
    try {
      accessSync(writablePath, constants.W_OK);
      writable = true;
    } catch {
      writable = false;
    }

    checks.push(checkResult(
      `path.writable:${writablePath}`,
      writable,
      `${writablePath} ${writable ? "is writable" : "is not writable"}`,
      `Grant write permissions to ${writablePath} or select a different location.`
    ));
  }

  const summary = summarizeChecks(checks);
  return {
    ok: summary.ok,
    checks,
    failures: summary.failures,
    recovery: summary.failures.map((entry) => entry.recovery).filter(Boolean)
  };
}

export async function packageVerifyManifest(params = {}) {
  const manifestPath = typeof params.manifestPath === "string" ? params.manifestPath : "";
  if (!manifestPath) {
    throw new Error("manifestPath is required");
  }

  let manifest;
  try {
    manifest = JSON.parse(await fs.readFile(manifestPath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      manifestPath,
      checks: [],
      failures: [{
        id: "manifest.parse",
        ok: false,
        detail: `Unable to parse manifest: ${error.message}`,
        recovery: "Fix malformed JSON and re-run verification."
      }],
      recovery: ["Fix malformed JSON and re-run verification."]
    };
  }

  const requiredFields = Array.isArray(params.requiredFields) && params.requiredFields.length > 0
    ? params.requiredFields
    : ["schemaVersion", "payloadId", "payloadVersion"];
  const checks = requiredFields.map((fieldName) => {
    const segments = String(fieldName).split(".");
    let value = manifest;
    for (const segment of segments) {
      if (value && typeof value === "object" && segment in value) {
        value = value[segment];
      } else {
        value = undefined;
        break;
      }
    }

    const ok = value !== undefined && value !== null && value !== "";
    return checkResult(
      `manifest.field:${fieldName}`,
      ok,
      ok ? `${fieldName} is present` : `${fieldName} is missing`,
      `Populate ${fieldName} in manifest ${manifestPath}.`
    );
  });

  const summary = summarizeChecks(checks);
  return {
    ok: summary.ok,
    manifestPath,
    schemaVersion: manifest.schemaVersion ?? null,
    payloadId: manifest.payloadId ?? null,
    payloadVersion: manifest.payloadVersion ?? null,
    checks,
    failures: summary.failures,
    recovery: summary.failures.map((entry) => entry.recovery).filter(Boolean)
  };
}

export async function artifactVerifyChecksum(params = {}) {
  const artifactPath = typeof params.artifactPath === "string" ? params.artifactPath : "";
  const expectedDigestRaw = typeof params.expectedDigest === "string" ? params.expectedDigest : "";
  const algorithm = typeof params.algorithm === "string" ? params.algorithm : "sha256";

  if (!artifactPath) {
    throw new Error("artifactPath is required");
  }
  if (!expectedDigestRaw) {
    throw new Error("expectedDigest is required");
  }

  const expectedDigest = expectedDigestRaw.replace(/^sha256:/i, "").trim().toLowerCase();
  const artifact = await fs.readFile(artifactPath);
  const actualDigest = createHash(algorithm).update(artifact).digest("hex").toLowerCase();
  const match = expectedDigest === actualDigest;

  return {
    ok: match,
    artifactPath,
    algorithm,
    expectedDigest,
    actualDigest,
    sizeBytes: artifact.byteLength,
    checks: [
      checkResult(
        "artifact.digest",
        match,
        match ? "Digest matches expected checksum" : "Digest mismatch detected",
        "Re-download artifact from a trusted source and re-verify checksum."
      )
    ],
    failures: match ? [] : [checkResult(
      "artifact.digest",
      false,
      "Digest mismatch detected",
      "Re-download artifact from a trusted source and re-verify checksum."
    )],
    recovery: match ? [] : ["Re-download artifact from a trusted source and re-verify checksum."]
  };
}

export async function installOrchestrate(params = {}) {
  const maestroRoot = resolveMaestroRoot();
  const mode = typeof params.mode === "string" ? params.mode : "validate";
  const dryRun = params.dryRun === true;
  const ottoPayloadPath = typeof params.ottoPayloadPath === "string"
    ? params.ottoPayloadPath
    : path.join(maestroRoot, "otto", "payload.json");
  const maestroPayloadPath = typeof params.maestroPayloadPath === "string"
    ? params.maestroPayloadPath
    : path.join(maestroRoot, "otto", "maestro-payload.json");
  const hooks = [
    path.join(maestroRoot, "installer", "hooks", "pre-install.sh"),
    path.join(maestroRoot, "installer", "hooks", "post-install.sh"),
    path.join(maestroRoot, "installer", "hooks", "pre-update.sh"),
    path.join(maestroRoot, "installer", "hooks", "post-update.sh")
  ];
  const shouldManageRecovery = mode === "install" || mode === "repair";
  const autoRollbackOnFailure = params.autoRollbackOnFailure !== false;
  let backupSnapshot = null;
  let rollbackResult = null;

  const host = await envValidateHost(params);
  const runtime = await envValidateRuntime({
    requiredNodeVersion: params.requiredNodeVersion ?? "22.0.0",
    requiredPythonVersion: params.requiredPythonVersion ?? "3.11.0",
    requireNpm: params.requireNpm,
    requirePython: params.requirePython
  });
  const paths = await envValidatePaths({
    requiredPaths: [path.dirname(ottoPayloadPath), path.dirname(maestroPayloadPath), ...normalizePaths(params.requiredPaths)],
    writablePaths: [path.join(maestroRoot, "runtime"), ...normalizePaths(params.writablePaths)]
  });
  const ottoManifest = await packageVerifyManifest({
    manifestPath: ottoPayloadPath,
    requiredFields: ["schemaVersion", "payloadId", "payloadVersion", "embeddedCore.ottoUpdateVersion", "embeddedCore.commandServiceVersion"]
  });
  const maestroManifest = await packageVerifyManifest({
    manifestPath: maestroPayloadPath,
    requiredFields: ["schemaVersion", "payloadId", "payloadVersion", "product.id", "commands.manifest", "lifecycleHooks.preInstall", "lifecycleHooks.postInstall"]
  });

  const hookChecks = hooks.map((hookPath) => checkResult(
    `hook.exists:${path.basename(hookPath)}`,
    existsSync(hookPath),
    `${hookPath} ${existsSync(hookPath) ? "exists" : "is missing"}`,
    `Restore lifecycle hook ${hookPath}.`
  ));

  const stepSummary = [
    { step: "env.validate.host", ok: host.ok, detail: host.failures.map((entry) => entry.detail) },
    { step: "env.validate.runtime", ok: runtime.ok, detail: runtime.failures.map((entry) => entry.detail) },
    { step: "env.validate.paths", ok: paths.ok, detail: paths.failures.map((entry) => entry.detail) },
    { step: "package.verify.otto-payload", ok: ottoManifest.ok, detail: ottoManifest.failures.map((entry) => entry.detail) },
    { step: "package.verify.maestro-payload", ok: maestroManifest.ok, detail: maestroManifest.failures.map((entry) => entry.detail) },
    { step: "hooks.verify", ok: hookChecks.every((entry) => entry.ok), detail: hookChecks.filter((entry) => !entry.ok).map((entry) => entry.detail) }
  ];

  if (shouldManageRecovery) {
    const recoveryModule = await import("./ottoRecoveryCore.mjs");
    backupSnapshot = await recoveryModule.backupCreateSnapshot({
      category: mode,
      reason: `auto-${mode}-preflight`,
      includePaths: [ottoPayloadPath, maestroPayloadPath, ...hooks],
      dryRun
    });
    stepSummary.push({
      step: "backup.create.snapshot",
      ok: backupSnapshot.ok,
      detail: backupSnapshot.ok
        ? [`Snapshot ${backupSnapshot.snapshotId} created (${backupSnapshot.state})`]
        : ["Snapshot creation failed"]
    });
  }

  const failures = [
    ...host.failures,
    ...runtime.failures,
    ...paths.failures,
    ...ottoManifest.failures,
    ...maestroManifest.failures,
    ...hookChecks.filter((entry) => !entry.ok)
  ];

  const ok = failures.length === 0;
  const orchestratedAt = new Date().toISOString();
  const result = {
    ok,
    mode,
    dryRun,
    orchestratedAt,
    steps: stepSummary,
    failures,
    recovery: failures.map((entry) => entry.recovery).filter(Boolean),
    target: {
      ottoPayloadPath,
      maestroPayloadPath
    },
    recoveryFlow: {
      backupSnapshot
    }
  };

  if (!ok && shouldManageRecovery && autoRollbackOnFailure && backupSnapshot?.snapshotId) {
    const recoveryModule = await import("./ottoRecoveryCore.mjs");
    rollbackResult = await recoveryModule.rollbackExecuteState({
      snapshotId: backupSnapshot.snapshotId,
      dryRun,
      trigger: "install-orchestration-validation-failure",
      reason: `Automatic rollback for ${mode} validation failure`
    });
    stepSummary.push({
      step: "rollback.execute.state",
      ok: rollbackResult.ok,
      detail: rollbackResult.ok
        ? [`Rollback ${rollbackResult.rollbackId} completed`]
        : ["Rollback validation or restore failed"]
    });
    result.recoveryFlow.rollback = rollbackResult;
  }

  if (!dryRun) {
    await writeJsonState("otto-install-orchestration-state.json", result);
  }

  return result;
}
