import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { executeCommand } from "../src/index.js";

async function sha256(filePath: string): Promise<string> {
  const content = await fs.readFile(filePath);
  return createHash("sha256").update(content).digest("hex");
}

describe("Otto trust and transaction hardening commands", () => {
  let testRoot = "";
  let installRoot = "";
  let previousRoot: string | undefined;
  let artifactPath = "";
  let signaturePath = "";
  let manifestPath = "";
  let packagePath = "";

  beforeEach(async () => {
    previousRoot = process.env.OTTO_MAESTRO_ROOT;
    testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "otto-trust-transaction-"));
    process.env.OTTO_MAESTRO_ROOT = testRoot;
    installRoot = path.join(testRoot, "install-root");
    artifactPath = path.join(testRoot, "artifact.bin");
    signaturePath = path.join(testRoot, "artifact.sig.json");
    manifestPath = path.join(testRoot, "install-manifest.json");
    packagePath = path.join(testRoot, "package-metadata.json");

    await fs.mkdir(path.join(testRoot, "runtime"), { recursive: true });
    await fs.mkdir(installRoot, { recursive: true });
    await fs.writeFile(artifactPath, "trusted-artifact", "utf8");

    const digest = await sha256(artifactPath);
    await fs.writeFile(signaturePath, JSON.stringify({
      signerId: "otto-release-signing",
      algorithm: "sha256",
      digest
    }, null, 2), "utf8");

    await fs.writeFile(manifestPath, JSON.stringify({
      schemaVersion: "1.0.0",
      repositories: [],
      contracts: [],
      provenance: {
        signerId: "otto-release-signing",
        manifestDigest: "abc123",
        issuedAt: new Date().toISOString()
      }
    }, null, 2), "utf8");

    await fs.writeFile(packagePath, JSON.stringify({
      packageId: "otto.system",
      version: "1.2.0",
      provenance: {
        sourceRepository: "https://github.com/otto-systems/otto-update",
        commitSha: "0123456789abcdef",
        signerId: "otto-release-signing"
      }
    }, null, 2), "utf8");
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.OTTO_MAESTRO_ROOT;
    else process.env.OTTO_MAESTRO_ROOT = previousRoot;
    await fs.rm(testRoot, { recursive: true, force: true });
  });

  it("Corrupted Artifact Detection Test", async () => {
    await fs.writeFile(artifactPath, "tampered-artifact", "utf8");
    const result = await executeCommand("otto.artifact.verify.signature", {
      artifactPath,
      signaturePath,
      allowedSigners: ["otto-release-signing"]
    }) as any;
    expect(result.ok).toBe(false);
    expect(result.trustDecision).toBe("deny");
  });

  it("Bad Signature Detection Test", async () => {
    await fs.writeFile(signaturePath, JSON.stringify({ signerId: "unknown", digest: "bad" }, null, 2), "utf8");
    const result = await executeCommand("otto.artifact.verify.signature", {
      artifactPath,
      signaturePath,
      allowedSigners: ["otto-release-signing"]
    }) as any;
    expect(result.ok).toBe(false);
    expect(result.failures.length).toBeGreaterThan(0);
  });

  it("Invalid Manifest Detection Test", async () => {
    await fs.writeFile(manifestPath, JSON.stringify({ schemaVersion: "1.0.0" }, null, 2), "utf8");
    const result = await executeCommand("otto.manifest.verify.provenance", {
      manifestPath
    }) as any;
    expect(result.ok).toBe(false);
    expect(result.trustDecision).toBe("deny");
  });

  it("Failed Update Transaction Handling Test", async () => {
    const result = await executeCommand("otto.update.transaction.apply", {
      currentVersion: "1.0.0",
      targetVersion: "1.1.0",
      fromChannel: "preview",
      channel: "stable",
      forceFail: true,
      includePaths: [artifactPath]
    }) as any;
    expect(result.ok).toBe(false);
    expect(result.stage).toBe("apply");
    expect(result.aborted?.status).toBe("aborted");
  });

  it("Interrupted Install Recovery Test", async () => {
    const begin = await executeCommand("otto.install.transaction.begin", {
      operation: "install",
      includePaths: [artifactPath]
    }) as any;

    const aborted = await executeCommand("otto.install.transaction.abort", {
      transactionId: begin.transactionId,
      reason: "interrupted-install"
    }) as any;
    expect(aborted.ok).toBe(true);
    expect(aborted.status).toBe("aborted");
    expect(aborted.rollback).toBeTruthy();
  });

  it("Incompatible Version Detection Test", async () => {
    const result = await executeCommand("otto.compat.validate.handshake", {
      currentVersion: "2.0.0",
      targetVersion: "0.9.0"
    }) as any;
    expect(result.ok).toBe(false);
  });

  it("Channel Violation Detection Test", async () => {
    const result = await executeCommand("otto.channel.policy.evaluate", {
      fromChannel: "stable",
      toChannel: "dev",
      staleDays: 1,
      maxStaleDays: 30
    }) as any;
    expect(result.ok).toBe(false);
    expect(result.decision).toBe("deny");
  });

  it("Release and Distribution Trust Decision Test", async () => {
    const packageResult = await executeCommand("otto.package.verify.provenance", {
      packagePath,
      expectedRepository: "https://github.com/otto-systems/otto-update"
    }) as any;
    const manifestResult = await executeCommand("otto.manifest.verify.provenance", {
      manifestPath
    }) as any;
    const signatureResult = await executeCommand("otto.artifact.verify.signature", {
      artifactPath,
      signaturePath,
      allowedSigners: ["otto-release-signing"]
    }) as any;

    const release = await executeCommand("otto.release.trust.decide", {
      signatureOk: signatureResult.ok,
      packageProvenanceOk: packageResult.ok,
      manifestProvenanceOk: manifestResult.ok,
      channel: "stable",
      allowedChannels: ["stable", "preview"]
    }) as any;
    expect(release.ok).toBe(true);

    const macDistribution = await executeCommand("otto.distribution.trust.decide", {
      osTarget: "macos",
      signatureOk: true,
      notarizationOk: false
    }) as any;
    expect(macDistribution.ok).toBe(false);
  });
});
