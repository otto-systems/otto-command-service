import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

function resolveMaestroRoot() {
  if (process.env.OTTO_MAESTRO_ROOT) {
    return process.env.OTTO_MAESTRO_ROOT;
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../Maestro");
}

function inventoryPath(maestroRoot) {
  return path.join(maestroRoot, "runtime", "discovery-inventory.json");
}

async function loadDiscoveryService() {
  const maestroRoot = resolveMaestroRoot();
  const modulePath = path.join(maestroRoot, "features", "local-ai-discovery", "index.ts");
  return {
    maestroRoot,
    mod: await import(pathToFileURL(modulePath).href)
  };
}

export async function scan(params = {}) {
  const { maestroRoot, mod } = await loadDiscoveryService();
  const service = new mod.LocalAiDiscoveryService();
  const rootPath = typeof params.rootPath === "string" ? params.rootPath : maestroRoot;
  const result = await service.scanAll({
    rootPath,
    environment: {
      ...process.env,
      OLLAMA_HOST: process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434"
    }
  });
  const registry = service.registry.list();

  const inventory = {
    ok: true,
    scannedAt: result.scannedAt.toISOString(),
    resourceCount: result.resources.length,
    resources: result.resources.map((resource) => ({
      id: resource.id,
      name: resource.name,
      type: resource.type,
      status: resource.status,
      path: resource.path,
      discoveredBy: resource.discoveredBy,
      lastSeen: resource.lastSeen,
      metadata: resource.metadata
    })),
    registryCount: registry.length,
    graphNodeCount: result.graph.nodes.length,
    graphEdgeCount: result.graph.edges.length,
    nodes: registry.map((node) => ({
      id: node.id,
      name: node.name,
      type: node.type,
      status: node.status,
      tags: node.tags,
      path: node.path,
      metadata: node.metadata,
      relationships: node.relationships,
      discoveredBy: node.discoveredBy,
      createdAt: node.createdAt,
      lastSeen: node.lastSeen
    })),
    resourceTypes: registry.reduce((counts, node) => {
      counts[node.type] = (counts[node.type] ?? 0) + 1;
      return counts;
    }, {})
  };

  await fs.mkdir(path.dirname(inventoryPath(maestroRoot)), { recursive: true });
  await fs.writeFile(inventoryPath(maestroRoot), JSON.stringify(inventory, null, 2), "utf8");
  return inventory;
}

export async function inventory() {
  const maestroRoot = resolveMaestroRoot();
  const file = inventoryPath(maestroRoot);
  try {
    return JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return {
        ok: true,
        scannedAt: null,
        resourceCount: 0,
        registryCount: 0,
        graphNodeCount: 0,
        graphEdgeCount: 0,
        resources: [],
        nodes: [],
        resourceTypes: {}
      };
    }
    throw error;
  }
}
