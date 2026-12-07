import { reviewWriteback } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return reviewWriteback(params);
}
