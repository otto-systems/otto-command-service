import { exportFacts } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return exportFacts(params);
}
