import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";

describe("Otto deployment core commands", () => {
  let testRoot = "";
  let previousRoot: string | undefined;

  beforeEach(async () => {
    previousRoot = process.env.OTTO_MAESTRO_ROOT;
    testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "otto-deployment-core-"));
    process.env.OTTO_MAESTRO_ROOT = testRoot;

    await fs.mkdir(path.join(testRoot, "otto"), { recursive: true });
    await fs.mkdir(path.join(testRoot, "installer", "hooks"), { recursive: true });
    await fs.mkdir(path.join(testRoot, "runtime"), { recursive: true });

    await fs.writeFile(
      path.join(testRoot, "otto", "payload.json"),
      JSON.stringify({
        schemaVersion: "1.0.0",
        payloadId: "otto-core",
        payloadVersion: "0.2.0",
        embeddedCore: {
          ottoUpdateVersion: "0.2.0",
          commandServiceVersion: "0.2.0"
        }
      }, null, 2),
      "utf8"
    );

    await fs.writeFile(
      path.join(testRoot, "otto", "maestro-payload.json"),
      JSON.stringify({
        schemaVersion: "1.0.0",
        payloadId: "maestro-runtime",
        payloadVersion: "0.7.7",
        product: { id: "maestro" },
        commands: { manifest: "otto/maestro-commands.json" },
        lifecycleHooks: {
          preInstall: "installer/hooks/pre-install.sh",
          postInstall: "installer/hooks/post-install.sh"
        }
      }, null, 2),
      "utf8"
    );

    await fs.writeFile(path.join(testRoot, "installer", "hooks", "pre-install.sh"), "#!/usr/bin/env bash\necho pre\n", "utf8");
    await fs.writeFile(path.join(testRoot, "installer", "hooks", "post-install.sh"), "#!/usr/bin/env bash\necho post\n", "utf8");
    await fs.writeFile(path.join(testRoot, "installer", "hooks", "pre-update.sh"), "#!/usr/bin/env bash\necho pre-update\n", "utf8");
    await fs.writeFile(path.join(testRoot, "installer", "hooks", "post-update.sh"), "#!/usr/bin/env bash\necho post-update\n", "utf8");
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.OTTO_MAESTRO_ROOT;
    else process.env.OTTO_MAESTRO_ROOT = previousRoot;

    await fs.rm(testRoot, { recursive: true, force: true });
  });

  it("Environment Host Validation Test", async () => {
    const result = await executeCommand("otto.env.validate.host", {
      targetPlatform: "linux",
      targetArchitecture: "x64"
    }) as any;

    expect(result.ok).toBe(true);
    expect(result.platform).toBe("linux");
    expect(result.architecture).toBe("x64");
  });

  it("Environment Runtime Validation Failure Test", async () => {
    const result = await executeCommand("otto.env.validate.runtime", {
      requiredNodeVersion: "99.0.0",
      requirePython: false,
      requireNpm: false
    }) as any;

    expect(result.ok).toBe(false);
    expect(result.failures.some((entry: any) => entry.id === "runtime.node")).toBe(true);
  });

  it("Environment Paths Validation Test", async () => {
    const result = await executeCommand("otto.env.validate.paths", {
      requiredPaths: [path.join(testRoot, "otto")],
      writablePaths: [path.join(testRoot, "runtime")]
    }) as any;

    expect(result.ok).toBe(true);
    expect(result.failures).toHaveLength(0);
  });

  it("Package Manifest Verification Failure Test", async () => {
    const malformedPath = path.join(testRoot, "otto", "invalid-manifest.json");
    await fs.writeFile(malformedPath, JSON.stringify({ schemaVersion: "1.0.0" }), "utf8");

    const result = await executeCommand("otto.package.verify.manifest", {
      manifestPath: malformedPath,
      requiredFields: ["schemaVersion", "payloadId"]
    }) as any;

    expect(result.ok).toBe(false);
    expect(result.failures.some((entry: any) => entry.id === "manifest.field:payloadId")).toBe(true);
  });

  it("Artifact Checksum Verification Test", async () => {
    const artifactPath = path.join(testRoot, "artifact.bin");
    await fs.writeFile(artifactPath, "deployment-core", "utf8");
    const expectedDigest = createHash("sha256").update("deployment-core").digest("hex");

    const verified = await executeCommand("otto.artifact.verify.checksum", {
      artifactPath,
      expectedDigest
    }) as any;
    expect(verified.ok).toBe(true);

    const mismatch = await executeCommand("otto.artifact.verify.checksum", {
      artifactPath,
      expectedDigest: "sha256:0000"
    }) as any;
    expect(mismatch.ok).toBe(false);
  });

  it("Install Orchestration Validate Mode Test", async () => {
    const result = await executeCommand("otto.install.orchestrate", {
      mode: "validate",
      dryRun: true,
      requirePython: false,
      requireNpm: false
    }) as any;

    expect(result.ok).toBe(true);
    expect(result.mode).toBe("validate");
    expect(result.failures).toHaveLength(0);
  });

  it("Install Orchestration Missing Payload Test", async () => {
    await fs.rm(path.join(testRoot, "otto", "maestro-payload.json"), { force: true });

    const result = await executeCommand("otto.install.orchestrate", {
      mode: "install",
      dryRun: true,
      requirePython: false,
      requireNpm: false
    }) as any;

    expect(result.ok).toBe(false);
    expect(result.failures.length).toBeGreaterThan(0);
    expect(result.failures.some((entry: any) =>
      String(entry.detail).includes("maestro-payload") ||
      String(entry.detail).includes("maestro-payload.json")
    )).toBe(true);
  });
});
