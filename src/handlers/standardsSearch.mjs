import { standardsSearch } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return standardsSearch(params);
}
