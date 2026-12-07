import { crosswalkQuery } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return crosswalkQuery(params);
}
