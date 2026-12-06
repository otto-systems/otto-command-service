import fs from "node:fs/promises";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { backupCreateSnapshot, rollbackExecuteState } from "./ottoRecoveryCore.mjs";
import { packageAcquireRepository } from "./ottoAutonomousRemediation.mjs";
import { readJsonState, resolveMaestroRoot, writeJsonState } from "./ottoStorage.mjs";

const TRANSACTION_STATE_FILE = "otto-transaction-state.json";

function check(id, ok, detail, recovery = null) {
  return { id, ok, detail, recovery };
}

function nonEmpty(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function normalizeArray(values) {
  if (!Array.isArray(values)) return [];
  return values.filter((value) => typeof value === "string" && value.trim()).map((value) => value.trim());
}

async function computeSha256(filePath) {
  const content = await fs.readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

async function loadJson(filePath) {
  return JSON.parse(await fs.readFile(filePath, "utf8"));
}

async function loadTransactionState() {
  const state = await readJsonState(TRANSACTION_STATE_FILE, { transactions: [] });
  if (!Array.isArray(state.transactions)) {
    throw new Error("Transaction state is malformed.");
  }
  return state;
}

async function saveTransactionState(state) {
  return writeJsonState(TRANSACTION_STATE_FILE, state);
}

function parseVersion(value) {
  if (!nonEmpty(value)) return null;
  const parts = value.trim().split(".").map((part) => Number.parseInt(part, 10));
  if (parts.some((part) => Number.isNaN(part) || part < 0)) return null;
  while (parts.length < 3) parts.push(0);
  return parts.slice(0, 3);
}

function compareVersion(a, b) {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] > b[i]) return 1;
    if (a[i] < b[i]) return -1;
  }
  return 0;
}

export async function artifactVerifySignature(params = {}) {
  const artifactPath = params.artifactPath;
  const signaturePath = params.signaturePath;
  if (!nonEmpty(artifactPath) || !nonEmpty(signaturePath)) {
    throw new Error("artifactPath and signaturePath are required");
  }

  const checks = [];
  let signature;
  try {
    signature = await loadJson(signaturePath);
    checks.push(check("signature.parse", true, "Signature payload parsed."));
  } catch (error) {
    checks.push(check("signature.parse", false, `Unable to parse signature payload: ${error.message}`, "Publish valid signature payload."));
    return {
      ok: false,
      artifactPath,
      signaturePath,
      checks,
      failures: checks.filter((entry) => !entry.ok),
      trustDecision: "deny"
    };
  }

  let digest = "";
  try {
    digest = await computeSha256(artifactPath);
    checks.push(check("artifact.digest", true, "Artifact digest computed."));
  } catch (error) {
    checks.push(check("artifact.digest", false, `Unable to read artifact: ${error.message}`, "Restore artifact and retry."));
    return {
      ok: false,
      artifactPath,
      signaturePath,
      checks,
      failures: checks.filter((entry) => !entry.ok),
      trustDecision: "deny"
    };
  }

  const expectedDigest = nonEmpty(signature.digest) ? signature.digest.trim().toLowerCase() : "";
  checks.push(check(
    "signature.digest.match",
    expectedDigest === digest,
    expectedDigest === digest ? "Signature digest matches artifact digest." : "Signature digest does not match artifact digest.",
    "Regenerate signature for exact artifact."
  ));

  const signerId = nonEmpty(signature.signerId) ? signature.signerId.trim() : "";
  checks.push(check(
    "signature.signer.present",
    nonEmpty(signerId),
    nonEmpty(signerId) ? `Signature signer present: ${signerId}` : "Signature signer is missing.",
    "Provide signerId in signature payload."
  ));

  const allowedSigners = normalizeArray(params.allowedSigners);
  if (allowedSigners.length > 0) {
    checks.push(check(
      "signature.signer.allowed",
      allowedSigners.includes(signerId),
      allowedSigners.includes(signerId) ? "Signer is allow-listed." : `Signer ${signerId || "<unknown>"} is not allow-listed.`,
      "Use an approved signer identity."
    ));
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    artifactPath,
    signaturePath,
    signerId: signerId || null,
    digest,
    checks,
    failures,
    trustDecision: failures.length === 0 ? "allow" : "deny"
  };
}

export async function packageVerifyProvenance(params = {}) {
  const packagePath = params.packagePath;
  if (!nonEmpty(packagePath)) {
    throw new Error("packagePath is required");
  }

  const checks = [];
  let descriptor;
  try {
    descriptor = await loadJson(packagePath);
    checks.push(check("package.parse", true, "Package metadata parsed."));
  } catch (error) {
    checks.push(check("package.parse", false, `Unable to parse package metadata: ${error.message}`, "Fix package metadata JSON."));
    return {
      ok: false,
      packagePath,
      checks,
      failures: checks.filter((entry) => !entry.ok),
      trustDecision: "deny"
    };
  }

  const provenance = descriptor.provenance ?? {};
  checks.push(check("package.provenance.repository", nonEmpty(provenance.sourceRepository), nonEmpty(provenance.sourceRepository) ? "sourceRepository present." : "sourceRepository missing.", "Provide sourceRepository."));
  checks.push(check("package.provenance.commit", nonEmpty(provenance.commitSha), nonEmpty(provenance.commitSha) ? "commitSha present." : "commitSha missing.", "Provide commitSha."));
  checks.push(check("package.provenance.signer", nonEmpty(provenance.signerId), nonEmpty(provenance.signerId) ? "signerId present." : "signerId missing.", "Provide signerId."));

  if (nonEmpty(params.expectedRepository)) {
    checks.push(check(
      "package.provenance.repository.expected",
      provenance.sourceRepository === params.expectedRepository,
      provenance.sourceRepository === params.expectedRepository
        ? "sourceRepository matches expected value."
        : "sourceRepository does not match expected value.",
      "Use expected sourceRepository."
    ));
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    packagePath,
    checks,
    failures,
    trustDecision: failures.length === 0 ? "allow" : "deny"
  };
}

export async function manifestVerifyProvenance(params = {}) {
  const manifestPath = params.manifestPath;
  if (!nonEmpty(manifestPath)) {
    throw new Error("manifestPath is required");
  }

  const checks = [];
  let manifest;
  try {
    manifest = await loadJson(manifestPath);
    checks.push(check("manifest.parse", true, "Manifest parsed."));
  } catch (error) {
    checks.push(check("manifest.parse", false, `Unable to parse manifest: ${error.message}`, "Fix manifest JSON."));
    return {
      ok: false,
      manifestPath,
      checks,
      failures: checks.filter((entry) => !entry.ok),
      trustDecision: "deny"
    };
  }

  const provenance = manifest.provenance ?? {};
  checks.push(check("manifest.provenance.signer", nonEmpty(provenance.signerId), nonEmpty(provenance.signerId) ? "signerId present." : "signerId missing.", "Provide provenance.signerId."));
  checks.push(check("manifest.provenance.digest", nonEmpty(provenance.manifestDigest), nonEmpty(provenance.manifestDigest) ? "manifestDigest present." : "manifestDigest missing.", "Provide provenance.manifestDigest."));
  checks.push(check("manifest.provenance.issuedAt", nonEmpty(provenance.issuedAt), nonEmpty(provenance.issuedAt) ? "issuedAt present." : "issuedAt missing.", "Provide provenance.issuedAt."));

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    manifestPath,
    checks,
    failures,
    trustDecision: failures.length === 0 ? "allow" : "deny"
  };
}

export async function releaseTrustDecide(params = {}) {
  const checks = [];
  const signatureOk = params.signatureOk === true;
  const packageOk = params.packageProvenanceOk === true;
  const manifestOk = params.manifestProvenanceOk === true;
  const channel = nonEmpty(params.channel) ? params.channel.trim() : "stable";
  const allowedChannels = normalizeArray(params.allowedChannels);

  checks.push(check("release.signature", signatureOk, signatureOk ? "Artifact signature accepted." : "Artifact signature rejected.", "Sign artifact with approved signer."));
  checks.push(check("release.package.provenance", packageOk, packageOk ? "Package provenance accepted." : "Package provenance rejected.", "Provide valid package provenance."));
  checks.push(check("release.manifest.provenance", manifestOk, manifestOk ? "Manifest provenance accepted." : "Manifest provenance rejected.", "Provide valid manifest provenance."));
  if (allowedChannels.length > 0) {
    checks.push(check(
      "release.channel.allowed",
      allowedChannels.includes(channel),
      allowedChannels.includes(channel) ? `Channel ${channel} is allowed.` : `Channel ${channel} is not allowed.`,
      "Route release through an approved channel."
    ));
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    channel,
    checks,
    failures,
    decision: failures.length === 0 ? "allow" : "deny"
  };
}

export async function distributionTrustDecide(params = {}) {
  const checks = [];
  const os = nonEmpty(params.osTarget) ? params.osTarget.trim().toLowerCase() : "unknown";
  const signatureOk = params.signatureOk === true;
  const notarizationOk = params.notarizationOk === true;
  const repositoryTrustOk = params.repositoryTrustOk === true;

  checks.push(check("distribution.signature", signatureOk, signatureOk ? "Signature validation succeeded." : "Signature validation failed.", "Use signed distribution artifact."));
  if (os === "macos") {
    checks.push(check("distribution.notarization", notarizationOk, notarizationOk ? "Notarization accepted." : "Notarization missing or invalid.", "Notarize and staple macOS artifact."));
  }
  if (os === "linux") {
    checks.push(check("distribution.repository.trust", repositoryTrustOk, repositoryTrustOk ? "Repository trust accepted." : "Repository trust policy failed.", "Publish through trusted repository channel."));
  }

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    osTarget: os,
    checks,
    failures,
    decision: failures.length === 0 ? "allow" : "deny"
  };
}

export async function installTransactionBegin(params = {}) {
  const transactionId = randomUUID();
  const startedAt = new Date().toISOString();
  const operation = nonEmpty(params.operation) ? params.operation.trim() : "install";
  const autoBackup = params.autoBackup !== false;
  let backup = null;
  if (autoBackup) {
    backup = await backupCreateSnapshot({
      category: "transaction",
      reason: `pre-${operation} snapshot`,
      includePaths: normalizeArray(params.includePaths),
      dryRun: params.dryRun === true
    });
  }

  const state = await loadTransactionState();
  state.transactions = [{
    transactionId,
    operation,
    status: "started",
    startedAt,
    backupSnapshotId: backup?.snapshotId ?? null,
    dryRun: params.dryRun === true,
    context: params.context ?? {}
  }, ...state.transactions].slice(0, 200);
  await saveTransactionState(state);

  return {
    ok: true,
    transactionId,
    operation,
    status: "started",
    backupSnapshotId: backup?.snapshotId ?? null,
    startedAt
  };
}

function findTransaction(state, transactionId) {
  return state.transactions.find((entry) => entry.transactionId === transactionId) ?? null;
}

export async function installTransactionCommit(params = {}) {
  const transactionId = params.transactionId;
  if (!nonEmpty(transactionId)) {
    throw new Error("transactionId is required");
  }
  const state = await loadTransactionState();
  const transaction = findTransaction(state, transactionId);
  if (!transaction) {
    throw new Error(`Unknown transactionId: ${transactionId}`);
  }
  if (transaction.status !== "started") {
    return {
      ok: false,
      transactionId,
      status: transaction.status,
      message: `Transaction is not in started state: ${transaction.status}`
    };
  }

  transaction.status = "committed";
  transaction.committedAt = new Date().toISOString();
  transaction.summary = params.summary ?? {};
  await saveTransactionState(state);

  return {
    ok: true,
    transactionId,
    status: transaction.status,
    committedAt: transaction.committedAt
  };
}

export async function installTransactionAbort(params = {}) {
  const transactionId = params.transactionId;
  if (!nonEmpty(transactionId)) {
    throw new Error("transactionId is required");
  }
  const state = await loadTransactionState();
  const transaction = findTransaction(state, transactionId);
  if (!transaction) {
    throw new Error(`Unknown transactionId: ${transactionId}`);
  }
  if (transaction.status !== "started") {
    return {
      ok: false,
      transactionId,
      status: transaction.status,
      message: `Transaction is not in started state: ${transaction.status}`
    };
  }

  const reason = nonEmpty(params.reason) ? params.reason.trim() : "Transaction aborted";
  const autoRollback = params.autoRollback !== false;
  let rollback = null;
  if (autoRollback && nonEmpty(transaction.backupSnapshotId)) {
    rollback = await rollbackExecuteState({
      snapshotId: transaction.backupSnapshotId,
      trigger: "transaction-abort",
      reason
    });
  }

  transaction.status = "aborted";
  transaction.abortedAt = new Date().toISOString();
  transaction.abortReason = reason;
  await saveTransactionState(state);

  return {
    ok: rollback ? rollback.ok : true,
    transactionId,
    status: transaction.status,
    abortedAt: transaction.abortedAt,
    rollback
  };
}

export async function compatValidateHandshake(params = {}) {
  const currentVersion = parseVersion(params.currentVersion);
  const targetVersion = parseVersion(params.targetVersion);
  if (!currentVersion || !targetVersion) {
    throw new Error("currentVersion and targetVersion must be valid semantic versions");
  }

  const checks = [];
  const direction = compareVersion(targetVersion, currentVersion);
  checks.push(check("compat.version.direction", direction >= 0, direction >= 0 ? "Target version is same/newer." : "Target version is older than current.", "Disallow downgrade unless rollback path is explicit."));

  const majorDelta = Math.abs(targetVersion[0] - currentVersion[0]);
  checks.push(check("compat.major.delta", majorDelta <= 1, majorDelta <= 1 ? "Major version delta within policy." : "Major version delta exceeds policy.", "Use supported major upgrade path."));

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    currentVersion: params.currentVersion,
    targetVersion: params.targetVersion,
    checks,
    failures
  };
}

export async function channelPolicyEvaluate(params = {}) {
  const fromChannel = nonEmpty(params.fromChannel) ? params.fromChannel.trim() : "stable";
  const toChannel = nonEmpty(params.toChannel) ? params.toChannel.trim() : "stable";
  const staleDays = Number.isFinite(params.staleDays) ? Number(params.staleDays) : 0;
  const maxStaleDays = Number.isFinite(params.maxStaleDays) ? Number(params.maxStaleDays) : 30;

  const checks = [];
  const ordered = ["dev", "preview", "stable"];
  const fromIndex = ordered.indexOf(fromChannel);
  const toIndex = ordered.indexOf(toChannel);

  checks.push(check(
    "channel.transition",
    fromIndex !== -1 && toIndex !== -1 && toIndex >= fromIndex,
    fromIndex !== -1 && toIndex !== -1 && toIndex >= fromIndex
      ? "Channel transition accepted."
      : "Channel transition is not allowed.",
    "Use non-regressive channel transition policy."
  ));
  checks.push(check(
    "channel.staleness",
    staleDays <= maxStaleDays,
    staleDays <= maxStaleDays ? "Channel state is within staleness policy." : "Channel state is stale.",
    "Refresh channel metadata before rollout."
  ));

  const failures = checks.filter((entry) => !entry.ok);
  return {
    ok: failures.length === 0,
    fromChannel,
    toChannel,
    staleDays,
    maxStaleDays,
    checks,
    failures,
    decision: failures.length === 0 ? "allow" : "deny"
  };
}

export async function updateTransactionApply(params = {}) {
  const begin = await installTransactionBegin({
    operation: "update",
    includePaths: normalizeArray(params.includePaths),
    dryRun: params.dryRun === true,
    context: { updateChannel: params.channel ?? "stable" }
  });

  const compat = await compatValidateHandshake({
    currentVersion: params.currentVersion ?? "0.0.0",
    targetVersion: params.targetVersion ?? "0.0.0"
  });
  if (!compat.ok) {
    const aborted = await installTransactionAbort({
      transactionId: begin.transactionId,
      reason: "compatibility-validation-failed",
      autoRollback: true
    });
    return {
      ok: false,
      transactionId: begin.transactionId,
      stage: "compatibility",
      compat,
      aborted
    };
  }

  const channel = await channelPolicyEvaluate({
    fromChannel: params.fromChannel ?? "stable",
    toChannel: params.channel ?? "stable",
    staleDays: params.staleDays ?? 0,
    maxStaleDays: params.maxStaleDays ?? 30
  });
  if (!channel.ok) {
    const aborted = await installTransactionAbort({
      transactionId: begin.transactionId,
      reason: "channel-policy-violation",
      autoRollback: true
    });
    return {
      ok: false,
      transactionId: begin.transactionId,
      stage: "channel-policy",
      channel,
      aborted
    };
  }

  const acquisitions = [];
  for (const repository of params.repositories ?? []) {
    const result = await packageAcquireRepository({
      repository,
      installRoot: nonEmpty(params.installRoot) ? params.installRoot : resolveMaestroRoot(),
      dryRun: params.dryRun === true
    });
    acquisitions.push(result);
    if (!result.ok) {
      const aborted = await installTransactionAbort({
        transactionId: begin.transactionId,
        reason: `package-acquisition-failed:${result.repositoryId ?? "unknown"}`,
        autoRollback: true
      });
      return {
        ok: false,
        transactionId: begin.transactionId,
        stage: "package-acquisition",
        acquisitions,
        aborted
      };
    }
  }

  if (params.forceFail === true) {
    const aborted = await installTransactionAbort({
      transactionId: begin.transactionId,
      reason: "forced-update-failure",
      autoRollback: true
    });
    return {
      ok: false,
      transactionId: begin.transactionId,
      stage: "apply",
      message: "Forced update failure for resilience testing.",
      acquisitions,
      aborted
    };
  }

  const committed = await installTransactionCommit({
    transactionId: begin.transactionId,
    summary: {
      acquisitions: acquisitions.length,
      targetVersion: params.targetVersion ?? null,
      channel: params.channel ?? "stable"
    }
  });

  return {
    ok: committed.ok,
    transactionId: begin.transactionId,
    stage: "committed",
    acquisitions,
    committed
  };
}
