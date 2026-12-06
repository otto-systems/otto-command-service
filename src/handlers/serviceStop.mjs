import { stop } from "./serviceShared.mjs";

export async function handle(params = {}) {
  return stop(params);
}
