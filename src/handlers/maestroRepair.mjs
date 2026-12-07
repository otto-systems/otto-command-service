import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runPostInstall, runPreInstall } from "./maestroShared.mjs";

function resolveMaestroRoot() {
  return process.env.OTTO_MAESTRO_ROOT
    ? process.env.OTTO_MAESTRO_ROOT
    : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../Maestro");
}

function verifyInstall(maestroRoot) {
  const required = [
    ["package.json", "package manifest"],
    ["otto/maestro-payload.json", "Maestro payload"],
    ["otto/manifests/maestro-feature-catalog.json", "feature catalog"],
    ["otto/manifests/maestro-ui-contract.json", "UI contract"],
    ["ui/maestro-shell/index.html", "Maestro UI shell"],
    ["installer/hooks/pre-install.sh", "pre-install lifecycle hook"],
    ["installer/hooks/post-install.sh", "post-install lifecycle hook"]
  ];

  const checks = required.map(([relativePath, label]) => ({
    label,
    path: relativePath,
    present: fs.existsSync(path.join(maestroRoot, relativePath))
  }));

  return {
    ok: checks.every((check) => check.present),
    missing: checks.filter((check) => !check.present).map((check) => check.path),
    checks
  };
}

export async function handle(params = {}) {
  const maestroRoot = resolveMaestroRoot();
  const verification = verifyInstall(maestroRoot);

  if (params.verifyOnly === true) {
    return {
      ...verification,
      mode: "verify"
    };
  }

  if (verification.ok) {
    return {
      ...verification,
      mode: "verify",
      repaired: false
    };
  }

  const pre = runPreInstall(params);
  if (!pre.ok) {
    return {
      ...verification,
      mode: "repair",
      repaired: false,
      error: pre.error
    };
  }

  const post = runPostInstall(params);
  const recheck = verifyInstall(maestroRoot);
  return {
    ...recheck,
    mode: "repair",
    repaired: recheck.ok,
    preInstall: pre,
    postInstall: post
  };
}
