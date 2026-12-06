import { uninstall } from "./serviceShared.mjs";

export async function handle(params = {}) {
  return uninstall(params);
}
