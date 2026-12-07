import { readJsonState, removeJsonState, writeJsonState } from "./ottoStorage.mjs";

export async function get() {
  return { ok: true, layout: await readJsonState("otto-layout.json", {}) };
}

export async function save(params = {}) {
  return { ok: true, layout: await writeJsonState("otto-layout.json", params.layout) };
}

export async function reset() {
  await removeJsonState("otto-layout.json");
  return { ok: true, layout: {} };
}
