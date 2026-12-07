import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

function resolveMaestroRoot() {
  if (process.env.OTTO_MAESTRO_ROOT) {
    return process.env.OTTO_MAESTRO_ROOT;
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../Maestro");
}

function logPath() {
  return path.join(resolveMaestroRoot(), "runtime", "otto-notifications.jsonl");
}

export async function emit(params = {}) {
  const allowedLevels = new Set(["info", "success", "warning", "error"]);
  if (!allowedLevels.has(params.level)) {
    throw new Error("Invalid notification level");
  }

  const entry = {
    id: randomUUID(),
    timestamp: new Date().toISOString(),
    level: params.level,
    source: params.source,
    title: params.title,
    message: params.message
  };

  const file = logPath();
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.appendFile(file, `${JSON.stringify(entry)}\n`, "utf8");
  return { ok: true, entryId: entry.id, entry };
}

export async function list(params = {}) {
  const file = logPath();
  let entries = [];
  try {
    const text = await fs.readFile(file, "utf8");
    entries = text
      .split(/\r?\n/)
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }

  const limit = Number.isInteger(params.limit) ? Math.max(1, Math.min(params.limit, 500)) : 100;
  return { ok: true, entries: entries.slice(-limit).reverse() };
}

export async function exportLogs(params = {}) {
  const format = params.format;
  if (format !== "csv" && format !== "jsonl") {
    throw new Error("Export format must be csv or jsonl");
  }

  const result = await list({ limit: params.limit });
  const severity = typeof params.severity === "string" ? params.severity : "";
  const source = typeof params.source === "string" ? params.source.trim().toLowerCase() : "";
  const search = typeof params.search === "string" ? params.search.trim().toLowerCase() : "";
  const entries = result.entries.filter((entry) =>
    (!severity || entry.level === severity) &&
    (!source || String(entry.source).toLowerCase().includes(source)) &&
    (!search || `${entry.title} ${entry.message}`.toLowerCase().includes(search))
  );
  const csvCell = (value) => `"${String(value ?? "").replaceAll('"', '""')}"`;
  const content = format === "csv"
    ? [
        "timestamp,level,source,title,message",
        ...entries.map((entry) =>
          [entry.timestamp, entry.level, entry.source, entry.title, entry.message]
            .map(csvCell)
            .join(",")
        )
      ].join("\n")
    : entries.map((entry) => JSON.stringify(entry)).join("\n");

  return {
    ok: true,
    format,
    fileName: `maestro-logs-${new Date().toISOString().replaceAll(":", "-")}.${format}`,
    mimeType: format === "csv" ? "text/csv" : "application/x-ndjson",
    entryCount: entries.length,
    content
  };
}
