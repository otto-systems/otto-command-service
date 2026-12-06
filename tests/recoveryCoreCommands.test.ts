import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";

describe("Otto recovery core commands", () => {
  let testRoot = "";
  let previousRoot: string | undefined;

  beforeEach(async () => {
    previousRoot = process.env.OTTO_MAESTRO_ROOT;
    testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "otto-recovery-core-"));
    process.env.OTTO_MAESTRO_ROOT = testRoot;

    await fs.mkdir(path.join(testRoot, "otto"), { recursive: true });
    await fs.mkdir(path.join(testRoot, "runtime"), { recursive: true });
    await fs.mkdir(path.join(testRoot, "installer", "hooks"), { recursive: true });
    await fs.mkdir(path.join(testRoot, "ui", "maestro-shell"), { recursive: true });

    await fs.writeFile(path.join(testRoot, "package.json"), JSON.stringify({ name: "maestro-test" }), "utf8");
    await fs.writeFile(path.join(testRoot, "ui", "maestro-shell", "index.html"), "<html></html>", "utf8");
    await fs.writeFile(path.join(testRoot, "installer", "hooks", "pre-install.sh"), "#!/usr/bin/env bash\necho pre\n", "utf8");
    await fs.writeFile(path.join(testRoot, "installer", "hooks", "post-install.sh"), "#!/usr/bin/env bash\necho post\n", "utf8");
    await fs.writeFile(path.join(testRoot, "installer", "hooks", "pre-update.sh"), "#!/usr/bin/env bash\necho pre-update\n", "utf8");
    await fs.writeFile(path.join(testRoot, "installer", "hooks", "post-update.sh"), "#!/usr/bin/env bash\necho post-update\n", "utf8");
    await fs.writeFile(path.join(testRoot, "otto", "maestro-payload.json"), JSON.stringify({ payloadId: "maestro", schemaVersion: "1.0.0" }), "utf8");
    await fs.writeFile(path.join(testRoot, "otto", "payload.json"), JSON.stringify({ payloadId: "otto", schemaVersion: "1.0.0", embeddedCore: { ottoUpdateVersion: "0.2.0", commandServiceVersion: "0.2.0" } }), "utf8");
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.OTTO_MAESTRO_ROOT;
    else process.env.OTTO_MAESTRO_ROOT = previousRoot;
    await fs.rm(testRoot, { recursive: true, force: true });
  });

  it("Backup Create and List Test", async () => {
    const created = await executeCommand("otto.backup.create.snapshot", {
      category: "install",
      reason: "pre-install snapshot"
    }) as any;

    expect(created.ok).toBe(true);
    expect(created.snapshotId).toBeTruthy();

    const listed = await executeCommand("otto.backup.list.snapshots", {
      limit: 10
    }) as any;
    expect(listed.ok).toBe(true);
    expect(listed.snapshots.some((entry: any) => entry.snapshotId === created.snapshotId)).toBe(true);
  });

  it("Restore Execute Snapshot Test", async () => {
    const targetFile = path.join(testRoot, "runtime", "restore-target.txt");
    await fs.writeFile(targetFile, "before", "utf8");
    const backup = await executeCommand("otto.backup.create.snapshot", {
      includePaths: [targetFile],
      category: "manual",
      reason: "restore test"
    }) as any;

    await fs.writeFile(targetFile, "mutated", "utf8");
    const restored = await executeCommand("otto.restore.execute.snapshot", {
      snapshotId: backup.snapshotId
    }) as any;

    expect(restored.ok).toBe(true);
    expect(await fs.readFile(targetFile, "utf8")).toBe("before");
  });

  it("Rollback Validate and Execute Test", async () => {
    const targetFile = path.join(testRoot, "runtime", "rollback-target.txt");
    await fs.writeFile(targetFile, "good", "utf8");
    const backup = await executeCommand("otto.backup.create.snapshot", {
      includePaths: [targetFile],
      category: "update",
      reason: "rollback test"
    }) as any;

    await fs.writeFile(targetFile, "bad", "utf8");

    const validation = await executeCommand("otto.rollback.validate.state", {
      snapshotId: backup.snapshotId
    }) as any;
    expect(validation.ok).toBe(true);

    const rollback = await executeCommand("otto.rollback.execute.state", {
      snapshotId: backup.snapshotId,
      trigger: "test",
      reason: "rollback execute test"
    }) as any;

    expect(rollback.ok).toBe(true);
    expect(await fs.readFile(targetFile, "utf8")).toBe("good");
  });

  it("Install Orchestration Recovery Flow Test", async () => {
    await fs.rm(path.join(testRoot, "installer", "hooks", "post-install.sh"), { force: true });

    const result = await executeCommand("otto.install.orchestrate", {
      mode: "install",
      dryRun: false,
      requireNpm: false,
      requirePython: false
    }) as any;

    expect(result.ok).toBe(false);
    expect(result.recoveryFlow?.backupSnapshot?.snapshotId).toBeTruthy();
    expect(result.recoveryFlow?.rollback?.ok).toBe(true);
  });

  it("Diagnostics Repair Auto Rollback Test", async () => {
    await fs.rm(path.join(testRoot, "package.json"), { force: true });

    const repaired = await executeCommand("otto.diagnostics.repair", {
      packageId: "otto.diagnostics.install-status",
      autoRollback: true,
      dryRun: false
    }) as any;

    expect(repaired.ok).toBe(true);
    expect(repaired.repair.rollbackId).toBeTruthy();
    expect(repaired.repair.postValidationOk).toBe(false);
  });
});
