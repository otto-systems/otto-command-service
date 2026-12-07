import { crosswalkRefresh } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return crosswalkRefresh(params);
}
