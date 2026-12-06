import { start } from "./serviceShared.mjs";

export async function handle(params = {}) {
  return start(params);
}
