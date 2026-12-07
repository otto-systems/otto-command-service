import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function resolveMaestroRoot() {
  if (process.env.OTTO_MAESTRO_ROOT) return process.env.OTTO_MAESTRO_ROOT;
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../Maestro");
}

export async function readJsonState(fileName, fallback) {
  const file = path.join(resolveMaestroRoot(), "runtime", fileName);
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return fallback;
    }
    throw error;
  }
}

export async function writeJsonState(fileName, value) {
  const file = path.join(resolveMaestroRoot(), "runtime", fileName);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(value, null, 2), "utf8");
  return value;
}

export async function removeJsonState(fileName) {
  await fs.rm(path.join(resolveMaestroRoot(), "runtime", fileName), { force: true });
}
