import { catalogImport } from "./standardsCore.mjs";

export async function handle(params = {}) {
  return catalogImport(params);
}
