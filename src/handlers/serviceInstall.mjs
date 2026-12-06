import { install } from "./serviceShared.mjs";

export async function handle(params = {}) {
  return install(params);
}
