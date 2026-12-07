import { readJsonState, writeJsonState } from "./ottoStorage.mjs";

const STATE_FILE = "otto-log-settings.json";
const DEFAULT_SETTINGS = Object.freeze({
  maxLogFileSizeMb: 10,
  maxLogEntries: 5000,
  retentionDays: 30,
  rotationPolicy: "size",
  compressionPolicy: "gzip"
});

export async function get() {
  return {
    ok: true,
    settings: await readJsonState(STATE_FILE, { ...DEFAULT_SETTINGS })
  };
}

export async function save(params = {}) {
  const current = await readJsonState(STATE_FILE, { ...DEFAULT_SETTINGS });
  const settings = { ...current, ...params.settings };
  validate(settings);
  await writeJsonState(STATE_FILE, settings);
  return { ok: true, settings };
}

function validate(settings) {
  if (!Number.isFinite(settings.maxLogFileSizeMb) || settings.maxLogFileSizeMb < 1 || settings.maxLogFileSizeMb > 1024) {
    throw new Error("Max log file size must be between 1 and 1024 MB.");
  }
  if (!Number.isInteger(settings.maxLogEntries) || settings.maxLogEntries < 100 || settings.maxLogEntries > 1000000) {
    throw new Error("Max log entries must be between 100 and 1000000.");
  }
  if (!Number.isInteger(settings.retentionDays) || settings.retentionDays < 1 || settings.retentionDays > 3650) {
    throw new Error("Retention duration must be between 1 and 3650 days.");
  }
  if (!["size", "daily", "weekly"].includes(settings.rotationPolicy)) {
    throw new Error("Invalid rotation policy.");
  }
  if (!["none", "gzip"].includes(settings.compressionPolicy)) {
    throw new Error("Invalid compression policy.");
  }
}
