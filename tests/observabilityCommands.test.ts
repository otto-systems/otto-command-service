import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";

describe("Otto observability commands", () => {
  let testRoot = "";
  let previousRoot: string | undefined;

  beforeEach(async () => {
    previousRoot = process.env.OTTO_MAESTRO_ROOT;
    testRoot = await fs.mkdtemp(path.join(os.tmpdir(), "otto-observability-"));
    process.env.OTTO_MAESTRO_ROOT = testRoot;
  });

  afterEach(async () => {
    if (previousRoot === undefined) delete process.env.OTTO_MAESTRO_ROOT;
    else process.env.OTTO_MAESTRO_ROOT = previousRoot;
    await fs.rm(testRoot, { recursive: true, force: true });
  });

  it("Diagnostic Package Inventory Test", async () => {
    const result = await executeCommand("otto.diagnostics.packages") as any;
    expect(result.ok).toBe(true);
    expect(result.packages).toHaveLength(7);
    expect(result.packages.map((item: any) => item.packageName)).toEqual(expect.arrayContaining([
      "Install Status",
      "AI Runtime Health",
      "Agent Reachability",
      "Memory Analyzer",
      "Storage Analyzer",
      "Network Analyzer",
      "Workflow Validator"
    ]));
  });

  it("Diagnostic Execution Test", async () => {
    const result = await executeCommand("otto.diagnostics.run", {
      packageIds: ["otto.diagnostics.memory-analyzer", "otto.diagnostics.network-analyzer"]
    }) as any;
    expect(result.ok).toBe(true);
    expect(result.results).toHaveLength(2);
    expect(result.results.every((item: any) => ["passed", "warning"].includes(item.status))).toBe(true);
    expect(result.results.every((item: any) => item.executionDuration >= 0)).toBe(true);
  });

  it("Install Status Repair Attempt Test", async () => {
    const result = await executeCommand("otto.diagnostics.repair", {
      packageId: "otto.diagnostics.install-status"
    }) as any;
    expect(result.ok).toBe(true);
    expect(result.packageId).toBe("otto.diagnostics.install-status");
    expect(["passed", "failed"]).toContain(result.repair.status);
    expect(Array.isArray(result.packages)).toBe(true);
  });

  it("Duplicate Diagnostic Package Test", async () => {
    await executeCommand("otto.diagnostics.packages");
    await expect(executeCommand("otto.diagnostics.install", {
      packageId: "otto.diagnostics.memory-analyzer"
    })).rejects.toThrow("already installed");
  });

  it("Diagnostic Package Lifecycle Test", async () => {
    await executeCommand("otto.diagnostics.remove", {
      packageId: "otto.diagnostics.memory-analyzer"
    });
    const installed = await executeCommand("otto.diagnostics.install", {
      packageId: "otto.diagnostics.memory-analyzer"
    }) as any;
    expect(installed.package.status).toBe("not-run");

    const updated = await executeCommand("otto.diagnostics.update", {
      packageId: "otto.diagnostics.memory-analyzer"
    }) as any;
    expect(updated.package.version).toBe("1.0.1");

    const removed = await executeCommand("otto.diagnostics.remove", {
      packageId: "otto.diagnostics.memory-analyzer"
    }) as any;
    expect(removed.packages.some((item: any) => item.packageId === "otto.diagnostics.memory-analyzer")).toBe(false);
  });

  it("Unknown Diagnostic Package Test", async () => {
    await expect(executeCommand("otto.diagnostics.install", {
      packageId: "otto.diagnostics.unknown"
    })).rejects.toThrow("not available");
  });

  it("Invalid Diagnostic State Test", async () => {
    await fs.mkdir(path.join(testRoot, "runtime"), { recursive: true });
    await fs.writeFile(path.join(testRoot, "runtime", "otto-diagnostic-packages.json"), '{"packages":"invalid"}');
    await expect(executeCommand("otto.diagnostics.packages")).rejects.toThrow("malformed");
  });

  it("Live Telemetry Snapshot Test", async () => {
    const snapshot = await executeCommand("otto.telemetry.snapshot") as any;
    expect(snapshot.ok).toBe(true);
    expect(snapshot.cpu.coreCount).toBeGreaterThan(0);
    expect(snapshot.memory.total).toBeGreaterThan(0);
    expect(snapshot.storage.total).toBeGreaterThanOrEqual(snapshot.storage.available);
    expect(snapshot.network).toHaveProperty("connected");
    expect(snapshot.gpu).toHaveProperty("name");
    expect(snapshot.runtime).toEqual({
      runningAgents: expect.any(Number),
      runningWorkflows: expect.any(Number),
      activeModels: expect.any(Number)
    });
  });

  it("Log Settings Persistence Test", async () => {
    const saved = await executeCommand("otto.logs.settings.save", {
      settings: {
        maxLogFileSizeMb: 25,
        maxLogEntries: 12000,
        retentionDays: 45,
        rotationPolicy: "weekly",
        compressionPolicy: "gzip"
      }
    }) as any;
    expect(saved.settings.maxLogEntries).toBe(12000);

    const loaded = await executeCommand("otto.logs.settings.get") as any;
    expect(loaded.settings).toEqual(saved.settings);
  });

  it("Invalid Log Settings Test", async () => {
    await expect(executeCommand("otto.logs.settings.save", {
      settings: {
        maxLogFileSizeMb: 0,
        maxLogEntries: 5,
        retentionDays: 0,
        rotationPolicy: "never",
        compressionPolicy: "zip"
      }
    })).rejects.toThrow("between 1 and 1024 MB");
  });

  it("Log Export Command Test", async () => {
    await executeCommand("otto.notification.emit", {
      level: "info",
      source: "parity-test",
      title: "Export parity",
      message: "Included export record"
    });
    const exported = await executeCommand("otto.logs.export", {
      format: "jsonl",
      source: "parity-test",
      limit: 500
    }) as any;
    expect(exported.ok).toBe(true);
    expect(exported.entryCount).toBeGreaterThanOrEqual(1);
    expect(exported.content).toContain("Export parity");
    expect(exported.mimeType).toBe("application/x-ndjson");
  });
});
