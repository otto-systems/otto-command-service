import { status } from "./serviceShared.mjs";

export async function handle(params = {}) {
  return status(params);
}
