import { describe, expect, it } from "vitest";
import { executeCommand } from "../src/index.js";

describe("Otto service parity commands", () => {
  it("Service Dry-Run Linux Commands Test", async () => {
    const install = await executeCommand("service.install", {
      targetPlatform: "linux",
      dryRun: true,
      serviceName: "ottoupdate"
    }) as any;
    expect(install.ok).toBe(true);
    expect(install.message).toContain("systemctl enable ottoupdate");

    const status = await executeCommand("service.status", {
      targetPlatform: "linux",
      dryRun: true,
      serviceName: "ottoupdate"
    }) as any;
    expect(status.ok).toBe(true);
    expect(status.message).toContain("systemctl is-active ottoupdate");
  });

  it("Service Dry-Run macOS Commands Test", async () => {
    const start = await executeCommand("service.start", {
      targetPlatform: "darwin",
      dryRun: true,
      serviceLabel: "com.otto.ottoupdate"
    }) as any;
    expect(start.ok).toBe(true);
    expect(start.message).toContain("launchctl kickstart -k system/com.otto.ottoupdate");
  });

  it("Service Dry-Run Windows Commands Test", async () => {
    const uninstall = await executeCommand("service.uninstall", {
      targetPlatform: "win32",
      dryRun: true,
      serviceName: "OttoUpdate"
    }) as any;
    expect(uninstall.ok).toBe(true);
    expect(uninstall.message).toContain("sc delete OttoUpdate");
  });

  it("Service Cross-Platform Execution Guard Test", async () => {
    const targetPlatform = process.platform === "win32" ? "linux" : "win32";
    const result = await executeCommand("service.start", {
      targetPlatform,
      dryRun: false
    }) as any;

    expect(result.ok).toBe(false);
    expect(result.message).toContain("does not match host platform");
  });
});
