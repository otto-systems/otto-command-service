import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { executeCommand } from "../src/index.js";

function runGit(args: string[], cwd: string) {
  const result = spawnSync("git", args, { cwd, stdio: "pipe", encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
}

describe("Otto autonomous remediation commands", () => {
  let tempRoot = "";
  let installRoot = "";
  let sourceRepo = "";
  let manifestPath = "";
  let invalidManifestPath = "";
  let previousRoot: string | undefined;

  beforeEach(async () => {
    previousRoot = process.env.OTTO_MAESTRO_ROOT;
    tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "otto-autonomous-remediation-"));
    process.env.OTTO_MAESTRO_ROOT = tempRoot;
    installRoot = path.join(tempRoot, "install-root");
    sourceRepo = path.join(tempRoot, "source-repo");
    manifestPath = path.join(tempRoot, "manifest.json");
    invalidManifestPath = path.join(tempRoot, "manifest-invalid-contract.json");

    await fs.mkdir(installRoot, { recursive: true });
    await fs.mkdir(sourceRepo, { recursive: true });

    runGit(["init"], sourceRepo);
    runGit(["checkout", "-b", "main"], sourceRepo);
    runGit(["config", "user.email", "test@example.com"], sourceRepo);
    runGit(["config", "user.name", "Otto Test"], sourceRepo);
    await fs.writeFile(path.join(sourceRepo, "contract.json"), JSON.stringify({ ok: true }, null, 2), "utf8");
    runGit(["add", "."], sourceRepo);
    runGit(["commit", "-m", "seed"], sourceRepo);

    const manifest = {
      schemaVersion: "1.0.0",
      repositories: [
        {
          id: "local-source",
          url: sourceRepo,
          ref: "main",
          installSubPath: "repos/local-source"
        }
      ],
      contracts: [
        {
          id: "local-contract",
          repository: "local-source",
          path: "contract.json"
        }
      ]
    };

    const invalidManifest = {
      ...manifest,
      contracts: [
        {
          id: "missing-contract",
          repository: "local-source",
          path: "does-not-exist.json"
        }
      ]
    };

    await fs.writeFile(manifestPath, JSON.stringify(manifest, null, 2), "utf8");
    await fs.writeFile(invalidManifestPath, JSON.stringify(invalidManifest, null, 2), "utf8");
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.OTTO_MAESTRO_ROOT;
    else process.env.OTTO_MAESTRO_ROOT = previousRoot;
    await fs.rm(tempRoot, { recursive: true, force: true });
  });

  it("Install Verify Manifest Test", async () => {
    const result = await executeCommand("otto.install.verify.manifest", {
      manifestPath
    }) as any;
    expect(result.ok).toBe(true);
    expect(result.failures).toHaveLength(0);
  });

  it("Package Acquire Repository Test", async () => {
    const dryRun = await executeCommand("otto.package.acquire.repository", {
      repository: {
        id: "local-source",
        url: sourceRepo,
        ref: "main",
        installSubPath: "repos/local-source"
      },
      installRoot,
      dryRun: true
    }) as any;
    expect(dryRun.ok).toBe(true);

    const acquired = await executeCommand("otto.package.acquire.repository", {
      repository: {
        id: "local-source",
        url: sourceRepo,
        ref: "main",
        installSubPath: "repos/local-source"
      },
      installRoot,
      dryRun: false
    }) as any;
    expect(acquired.ok).toBe(true);
    await fs.access(path.join(installRoot, "repos", "local-source", "contract.json"));
  });

  it("Contract Validate Manifest Test", async () => {
    await executeCommand("otto.package.acquire.repository", {
      repository: {
        id: "local-source",
        url: sourceRepo,
        ref: "main",
        installSubPath: "repos/local-source"
      },
      installRoot,
      dryRun: false
    });

    const result = await executeCommand("otto.contract.validate.manifest", {
      manifestPath,
      installRoot
    }) as any;
    expect(result.ok).toBe(true);
  });

  it("Recovery Policy Evaluate Test", async () => {
    const retry = await executeCommand("otto.recovery.policy.evaluate", {
      attemptCount: 1,
      maxAttempts: 3,
      rollbackAvailable: true,
      severity: "medium",
      failureClass: "acquisition"
    }) as any;
    expect(retry.action).toBe("retry");

    const rollback = await executeCommand("otto.recovery.policy.evaluate", {
      attemptCount: 3,
      maxAttempts: 3,
      rollbackAvailable: true,
      severity: "high",
      failureClass: "acquisition"
    }) as any;
    expect(rollback.action).toBe("rollback");
  });

  it("Recovery Repair Execute Test", async () => {
    const result = await executeCommand("otto.recovery.repair.execute", {
      manifestPath,
      installRoot,
      mode: "repair",
      dryRun: false,
      maxAttempts: 2,
      autoRollback: true
    }) as any;

    expect(result.ok).toBe(true);
    expect(result.contractValidation.ok).toBe(true);
  });

  it("Recovery Repair Rollback Trigger Test", async () => {
    await executeCommand("otto.backup.create.snapshot", {
      category: "repair",
      reason: "pre-failure snapshot",
      includePaths: [path.join(installRoot, "repos", "local-source", "does-not-exist.json")]
    });

    const result = await executeCommand("otto.recovery.repair.execute", {
      manifestPath: invalidManifestPath,
      installRoot,
      mode: "repair",
      dryRun: false,
      maxAttempts: 1,
      autoRollback: true
    }) as any;

    expect(result.ok).toBe(false);
    expect(result.contractValidation.ok).toBe(false);
    expect(result.rollback).toBeTruthy();
  });
});
