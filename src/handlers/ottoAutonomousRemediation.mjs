import fs from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { rollbackExecuteState } from "./ottoRecoveryCore.mjs";

function check(id, ok, detail, recovery = null) {
  return { id, ok, detail, recovery };
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

async function loadManifest(manifestPath) {
  const raw = await fs.readFile(manifestPath, "utf8");
  return JSON.parse(raw);
}

function resolveInstallRoot(manifest, installRoot) {
  if (isNonEmptyString(installRoot)) return installRoot;
  if (isNonEmptyString(manifest.installRoot)) return manifest.installRoot;
  return process.cwd();
}

export async function installVerifyManifest(params = {}) {
  const manifestPath = params.manifestPath;
  if (!isNonEmptyString(manifestPath)) {
    throw new Error("manifestPath is required");
  }

  let manifest;
  try {
    manifest = await loadManifest(manifestPath);
  } catch (error) {
    return {
      ok: false,
      manifestPath,
      checks: [check(
        "manifest.parse",
        false,
        `Unable to parse manifest: ${error.message}`,
        "Fix malformed manifest JSON and retry."
      )],
      failures: [check(
        "manifest.parse",
        false,
        `Unable to parse manifest: ${error.message}`,
        "Fix malformed manifest JSON and retry."
      )],
      recovery: ["Fix malformed manifest JSON and retry."]
    };
  }

  const checks = [];
  checks.push(check(
    "manifest.schemaVersion",
    isNonEmptyString(manifest.schemaVersion),
    isNonEmptyString(manifest.schemaVersion) ? "schemaVersion is present" : "schemaVersion is missing",
    "Set manifest.schemaVersion."
  ));
  checks.push(check(
    "manifest.repositories",
    Array.isArray(manifest.repositories) && manifest.repositories.length > 0,
    Array.isArray(manifest.repositories) && manifest.repositories.length > 0
      ? `${manifest.repositories.length} repositories defined`
      : "No repositories defined",
    "Define at least one repository in manifest.repositories."
  ));
  checks.push(check(
    "manifest.contracts",
    Array.isArray(manifest.contracts),
    Array.isArray(manifest.contracts)
      ? `${manifest.contracts.length} contracts defined`
      : "contracts collection missing",
    "Define manifest.contracts as an array."
  ));

  if (Array.isArray(manifest.repositories)) {
    for (const repo of manifest.repositories) {
      const repoId = repo?.id ?? "<unknown>";
      checks.push(check(
        `repository.id:${repoId}`,
        isNonEmptyString(repo?.id),
        isNonEmptyString(repo?.id) ? "Repository id is present" : "Repository id is missing",
        "Set repository.id."
      ));
      checks.push(check(
        `repository.url:${repoId}`,
        isNonEmptyString(repo?.url),
        isNonEmptyString(repo?.url) ? "Repository url is present" : "Repository url is missing",
        "Set repository.url."
      ));
      checks.push(check(
        `repository.installSubPath:${repoId}`,
        isNonEmptyString(repo?.installSubPath),
        isNonEmptyString(repo?.installSubPath) ? "Repository installSubPath is present" : "Repository installSubPath is missing",
        "Set repository.installSubPath."
      ));
    }
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    manifestPath,
    checks,
    failures,
    recovery: failures.map((entry) => entry.recovery).filter(Boolean)
  };
}

function invokeGit(args, workingDirectory = null) {
  const options = { stdio: "pipe", encoding: "utf8" };
  const result = workingDirectory
    ? spawnSync("git", args, { ...options, cwd: workingDirectory })
    : spawnSync("git", args, options);
  return {
    ok: result.status === 0,
    stdout: (result.stdout || "").trim(),
    stderr: (result.stderr || "").trim(),
    code: result.status
  };
}

export async function packageAcquireRepository(params = {}) {
  const repository = params.repository;
  const dryRun = params.dryRun === true;
  if (!repository || typeof repository !== "object") {
    throw new Error("repository is required");
  }

  const id = isNonEmptyString(repository.id) ? repository.id.trim() : "unknown-repo";
  const url = isNonEmptyString(repository.url) ? repository.url.trim() : "";
  const ref = isNonEmptyString(repository.ref) ? repository.ref.trim() : "main";
  const installRoot = isNonEmptyString(params.installRoot) ? params.installRoot.trim() : process.cwd();
  const installSubPath = isNonEmptyString(repository.installSubPath) ? repository.installSubPath.trim() : id;
  const repoPath = path.join(installRoot, installSubPath);
  const branchRef = `origin/${ref}`;

  if (!url) {
    return {
      ok: false,
      repositoryId: id,
      repoPath,
      action: "validate",
      message: `Repository ${id} is missing url`,
      recovery: "Provide repository.url in manifest."
    };
  }

  if (dryRun) {
    return {
      ok: true,
      repositoryId: id,
      repoPath,
      action: "dry-run",
      message: `Would acquire repository ${id} from ${url} @ ${ref}`
    };
  }

  await fs.mkdir(path.dirname(repoPath), { recursive: true });

  const gitDir = path.join(repoPath, ".git");
  let action = "update";
  try {
    await fs.access(gitDir);
  } catch {
    action = "clone";
  }

  if (action === "clone") {
    const cloned = invokeGit(["clone", "--depth", "1", "--branch", ref, url, repoPath]);
    if (!cloned.ok) {
      return {
        ok: false,
        repositoryId: id,
        repoPath,
        action,
        message: cloned.stderr || cloned.stdout || "git clone failed",
        recovery: "Check repository URL, credentials, and network availability."
      };
    }
    const requiredFiles = Array.isArray(repository.requiredFiles) ? repository.requiredFiles : [];
    for (const requiredFile of requiredFiles) {
      const requiredPath = path.join(repoPath, requiredFile);
      try {
        await fs.access(requiredPath);
      } catch {
        return {
          ok: false,
          repositoryId: id,
          repoPath,
          action: "verify-required-files",
          message: `Missing required file ${requiredFile} after clone`,
          recovery: "Repair repository content and verify required files."
        };
      }
    }

    return {
      ok: true,
      repositoryId: id,
      repoPath,
      action,
      message: `Cloned ${id} from ${url}`
    };
  }

  const fetch = invokeGit(["fetch", "--prune", "origin"], repoPath);
  if (!fetch.ok) {
    return {
      ok: false,
      repositoryId: id,
      repoPath,
      action,
      message: fetch.stderr || fetch.stdout || "git fetch failed",
      recovery: "Check repository connectivity and remote permissions."
    };
  }

  const checkout = invokeGit(["checkout", ref], repoPath);
  if (!checkout.ok) {
    return {
      ok: false,
      repositoryId: id,
      repoPath,
      action,
      message: checkout.stderr || checkout.stdout || "git checkout failed",
      recovery: `Ensure branch or ref '${ref}' exists.`
    };
  }

  const reset = invokeGit(["reset", "--hard", branchRef], repoPath);
  if (!reset.ok) {
    return {
      ok: false,
      repositoryId: id,
      repoPath,
      action,
      message: reset.stderr || reset.stdout || "git reset failed",
      recovery: "Ensure remote branch exists and local repository is healthy."
    };
  }

  const requiredFiles = Array.isArray(repository.requiredFiles) ? repository.requiredFiles : [];
  for (const requiredFile of requiredFiles) {
    const requiredPath = path.join(repoPath, requiredFile);
    try {
      await fs.access(requiredPath);
    } catch {
      return {
        ok: false,
        repositoryId: id,
        repoPath,
        action: "verify-required-files",
        message: `Missing required file ${requiredFile} after update`,
        recovery: "Repair repository content and verify required files."
      };
    }
  }

  return {
    ok: true,
    repositoryId: id,
    repoPath,
    action,
    message: `Updated ${id} to ${branchRef}`
  };
}

export async function contractValidateManifest(params = {}) {
  const manifestPath = params.manifestPath;
  if (!isNonEmptyString(manifestPath)) {
    throw new Error("manifestPath is required");
  }

  const manifest = await loadManifest(manifestPath);
  const installRoot = resolveInstallRoot(manifest, params.installRoot);
  const repoLookup = new Map();
  const checks = [];

  for (const repo of manifest.repositories ?? []) {
    const repoPath = path.join(installRoot, repo.installSubPath ?? "");
    repoLookup.set(repo.id, repoPath);
  }

  for (const contract of manifest.contracts ?? []) {
    const contractId = contract.id ?? "<unknown-contract>";
    const repoPath = repoLookup.get(contract.repository);
    if (!repoPath) {
      checks.push(check(
        `contract.repository:${contractId}`,
        false,
        `Contract ${contractId} references unknown repository ${contract.repository}`,
        "Fix contract.repository reference."
      ));
      continue;
    }
    const contractPath = path.join(repoPath, contract.path ?? "");
    try {
      await fs.access(contractPath);
      checks.push(check(
        `contract.file:${contractId}`,
        true,
        `Contract file exists: ${contractPath}`
      ));
    } catch {
      checks.push(check(
        `contract.file:${contractId}`,
        false,
        `Missing contract file: ${contractPath}`,
        `Restore contract file for ${contractId}.`
      ));
    }
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    manifestPath,
    installRoot,
    checks,
    failures,
    recovery: failures.map((entry) => entry.recovery).filter(Boolean)
  };
}

export async function recoveryPolicyEvaluate(params = {}) {
  const attemptCount = Number.isInteger(params.attemptCount) ? params.attemptCount : 1;
  const maxAttempts = Number.isInteger(params.maxAttempts) ? params.maxAttempts : 3;
  const rollbackAvailable = params.rollbackAvailable === true;
  const severity = isNonEmptyString(params.severity) ? params.severity.toLowerCase() : "medium";
  const failureClass = isNonEmptyString(params.failureClass) ? params.failureClass.toLowerCase() : "generic";

  let action = "retry";
  let reason = "Retry allowed within policy threshold.";

  if (["security", "signature", "provenance"].includes(failureClass)) {
    action = "escalate";
    reason = "Security-sensitive failure class requires escalation.";
  } else if (attemptCount >= maxAttempts) {
    if (rollbackAvailable) {
      action = "rollback";
      reason = "Retry threshold exceeded; rollback available.";
    } else {
      action = "escalate";
      reason = "Retry threshold exceeded and rollback unavailable.";
    }
  } else if (severity === "critical" && rollbackAvailable) {
    action = "rollback";
    reason = "Critical severity with rollback available.";
  }

  const delaySeconds = action === "retry" ? Math.min(60, Math.max(1, attemptCount * 2)) : 0;
  return {
    ok: true,
    attemptCount,
    maxAttempts,
    severity,
    failureClass,
    rollbackAvailable,
    action,
    delaySeconds,
    escalate: action === "escalate",
    reason
  };
}

export async function recoveryRepairExecute(params = {}) {
  const manifestPath = params.manifestPath;
  if (!isNonEmptyString(manifestPath)) {
    throw new Error("manifestPath is required");
  }

  const dryRun = params.dryRun === true;
  const autoRollback = params.autoRollback !== false;
  const installRoot = isNonEmptyString(params.installRoot) ? params.installRoot : null;
  const mode = isNonEmptyString(params.mode) ? params.mode : "repair";
  const maxAttempts = Number.isInteger(params.maxAttempts) ? params.maxAttempts : 3;

  const verification = await installVerifyManifest({ manifestPath });
  if (!verification.ok) {
    return {
      ok: false,
      mode,
      verification,
      acquisitions: [],
      contractValidation: null,
      rollback: null,
      policy: await recoveryPolicyEvaluate({
        attemptCount: 1,
        maxAttempts,
        rollbackAvailable: false,
        failureClass: "manifest",
        severity: "high"
      })
    };
  }

  const manifest = await loadManifest(manifestPath);
  const resolvedRoot = resolveInstallRoot(manifest, installRoot);
  const acquisitions = [];

  for (const repo of manifest.repositories ?? []) {
    let attempt = 1;
    let acquired = null;
    while (attempt <= maxAttempts) {
      acquired = await packageAcquireRepository({
        repository: repo,
        installRoot: resolvedRoot,
        dryRun
      });
      acquisitions.push({
        repositoryId: repo.id,
        attempt,
        result: acquired
      });
      if (acquired.ok) break;

      const policy = await recoveryPolicyEvaluate({
        attemptCount: attempt,
        maxAttempts,
        rollbackAvailable: false,
        failureClass: "acquisition",
        severity: "medium"
      });
      if (policy.action !== "retry") break;
      attempt += 1;
    }

    if (!acquired?.ok) {
      return {
        ok: false,
        mode,
        verification,
        acquisitions,
        contractValidation: null,
        rollback: null,
        policy: await recoveryPolicyEvaluate({
          attemptCount: maxAttempts,
          maxAttempts,
          rollbackAvailable: false,
          failureClass: "acquisition",
          severity: "high"
        })
      };
    }
  }

  const contractValidation = await contractValidateManifest({
    manifestPath,
    installRoot: resolvedRoot
  });
  let rollback = null;

  if (!contractValidation.ok && autoRollback) {
    rollback = await rollbackExecuteState({
      dryRun,
      trigger: "autonomous-remediation-contract-validation-failure",
      reason: "Contract validation failed during autonomous remediation repair flow."
    });
  }

  const ok = contractValidation.ok;
  const rollbackAvailable = rollback?.ok === true;
  const policy = await recoveryPolicyEvaluate({
    attemptCount: ok ? 1 : maxAttempts,
    maxAttempts,
    rollbackAvailable,
    failureClass: ok ? "none" : "contract",
    severity: ok ? "low" : "high"
  });

  return {
    ok,
    mode,
    verification,
    acquisitions,
    contractValidation,
    rollback,
    policy
  };
}
