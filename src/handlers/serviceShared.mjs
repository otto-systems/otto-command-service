import { spawnSync } from "node:child_process";

const SERVICE_NAME = "OttoUpdate";
const LINUX_SERVICE_NAME = "ottoupdate";
const MACOS_SERVICE_LABEL = "com.otto.ottoupdate";
const WINDOWS_BINARY_PATH = "C:\\Program Files\\OttoUpdate\\ottoupdate-server.exe";
const MACOS_PLIST_PATH = "/Library/LaunchDaemons/com.otto.ottoupdate.plist";

function resolvePlatform(params = {}) {
  if (typeof params.targetPlatform === "string" && params.targetPlatform.trim()) {
    return params.targetPlatform.trim();
  }
  return process.platform;
}

function runCommand(executable, args, action, platform, dryRun) {
  const commandPreview = `${executable} ${args.join(" ")}`;
  if (dryRun) {
    return {
      ok: true,
      message: `service.${action} dry-run (${platform}): ${commandPreview}`
    };
  }

  const result = spawnSync(executable, args, { stdio: "pipe", encoding: "utf8" });
  if (result.status === 0) {
    return {
      ok: true,
      message: (result.stdout || `${action} succeeded`).trim() || `service.${action} succeeded`
    };
  }

  const detail = (result.stderr || result.stdout || "unknown service failure").trim();
  return {
    ok: false,
    message: `service.${action} failed on ${platform}: ${detail}`
  };
}

function invokeWindows(action, params = {}) {
  const serviceName = typeof params.serviceName === "string" && params.serviceName.trim()
    ? params.serviceName.trim()
    : SERVICE_NAME;
  const binaryPath = typeof params.binaryPath === "string" && params.binaryPath.trim()
    ? params.binaryPath.trim()
    : WINDOWS_BINARY_PATH;
  const dryRun = params.dryRun === true;

  const commands = {
    install: ["create", serviceName, "binPath=", `"${binaryPath}"`],
    start: ["start", serviceName],
    stop: ["stop", serviceName],
    status: ["query", serviceName],
    uninstall: ["delete", serviceName]
  };

  return runCommand("sc", commands[action], action, "win32", dryRun);
}

function invokeLinux(action, params = {}) {
  const serviceName = typeof params.serviceName === "string" && params.serviceName.trim()
    ? params.serviceName.trim()
    : LINUX_SERVICE_NAME;
  const dryRun = params.dryRun === true;

  const commands = {
    install: ["enable", serviceName],
    start: ["start", serviceName],
    stop: ["stop", serviceName],
    status: ["is-active", serviceName],
    uninstall: ["disable", "--now", serviceName]
  };

  return runCommand("systemctl", commands[action], action, "linux", dryRun);
}

function invokeMacOS(action, params = {}) {
  const serviceLabel = typeof params.serviceLabel === "string" && params.serviceLabel.trim()
    ? params.serviceLabel.trim()
    : MACOS_SERVICE_LABEL;
  const plistPath = typeof params.plistPath === "string" && params.plistPath.trim()
    ? params.plistPath.trim()
    : MACOS_PLIST_PATH;
  const dryRun = params.dryRun === true;

  const scopeLabel = `system/${serviceLabel}`;
  const commands = {
    install: ["bootstrap", "system", plistPath],
    start: ["kickstart", "-k", scopeLabel],
    stop: ["bootout", scopeLabel],
    status: ["print", scopeLabel],
    uninstall: ["bootout", scopeLabel]
  };

  return runCommand("launchctl", commands[action], action, "darwin", dryRun);
}

function invokeByPlatform(action, params = {}) {
  const platform = resolvePlatform(params);
  const dryRun = params.dryRun === true;

  if (!dryRun && platform !== process.platform) {
    return {
      ok: false,
      message: `service.${action} target platform ${platform} does not match host platform ${process.platform}`
    };
  }

  if (platform === "win32") return invokeWindows(action, params);
  if (platform === "linux") return invokeLinux(action, params);
  if (platform === "darwin") return invokeMacOS(action, params);

  return {
    ok: false,
    message: `service.${action} is unsupported on platform ${platform}`
  };
}

export function install(params = {}) {
  return invokeByPlatform("install", params);
}

export function start(params = {}) {
  return invokeByPlatform("start", params);
}

export function stop(params = {}) {
  return invokeByPlatform("stop", params);
}

export function status(params = {}) {
  return invokeByPlatform("status", params);
}

export function uninstall(params = {}) {
  return invokeByPlatform("uninstall", params);
}
