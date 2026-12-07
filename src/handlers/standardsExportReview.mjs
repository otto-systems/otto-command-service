import { exportReview } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return exportReview(params);
}
