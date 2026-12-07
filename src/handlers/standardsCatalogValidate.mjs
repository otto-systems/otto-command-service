import { catalogValidate } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return catalogValidate(params);
}
