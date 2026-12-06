import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";

let servicesPromise;

function resolveMaestroRoot() {
  if (process.env.OTTO_MAESTRO_ROOT) {
    return process.env.OTTO_MAESTRO_ROOT;
  }

  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, "../../../Maestro");
}

async function loadServices() {
  if (servicesPromise) return servicesPromise;

  servicesPromise = (async () => {
    const maestroRoot = resolveMaestroRoot();
    const load = async (relativePath) => {
      const modulePath = path.join(maestroRoot, relativePath);
      return import(pathToFileURL(modulePath).href);
    };
    const runtimeRoot = process.env.OTTO_MAESTRO_RUNTIME_ROOT
      ? process.env.OTTO_MAESTRO_RUNTIME_ROOT
      : path.join(maestroRoot, "runtime");
    const registryModule = await load("features/canonical-registry/index.ts");
    const promptModule = await load("features/prompt-engine/index.ts");
    const contextModule = await load("features/context-engine/index.ts");
    const workbenchModule = await load("features/workbench/index.ts");
    const profileModule = await load("features/agent-profile/index.ts");

    const registryStore = new registryModule.CanonicalRegistryStore(
      path.join(runtimeRoot, "canonical-registry.db")
    );
    const promptStore = new promptModule.PromptLibraryStore(
      path.join(runtimeRoot, "prompt-library.db")
    );
    const contextStore = new contextModule.ContextLibraryStore(
      path.join(runtimeRoot, "context-library.db")
    );
    const workbenchStore = new workbenchModule.WorkbenchStore(
      path.join(runtimeRoot, "workbench.db")
    );
    const profileStore = new profileModule.AgentProfileRepository(
      path.join(runtimeRoot, "agent-profile.db")
    );

    return {
      registry: new registryModule.CanonicalRegistryService(registryStore),
      prompt: new promptModule.PromptLibraryService(promptStore),
      context: new contextModule.ContextLibraryService(contextStore),
      workbench: new workbenchModule.WorkbenchService(
        workbenchStore,
        promptStore,
        contextStore
      ),
      profile: new profileModule.AgentProfileService(
        profileStore,
        promptStore,
        contextStore
      )
    };
  })();

  return servicesPromise;
}

function actorId(params = {}) {
  const actor = typeof params.actorId === "string" && params.actorId.trim()
    ? params.actorId
    : "otto-command-service";
  return actor;
}

export async function registryRegister(params = {}) {
  const { registry } = await loadServices();
  return registry.register(params.resource, actorId(params));
}

export async function registryDiscover(params = {}) {
  const { registry } = await loadServices();
  return registry.discover(params.resource, actorId(params));
}

export async function registryList(params = {}) {
  const { registry } = await loadServices();
  return registry.list(params.filter || {});
}

export async function registryGet(params = {}) {
  const { registry } = await loadServices();
  return registry.get(params.resourceId, params.version);
}

export async function registryHealth() {
  const { registry } = await loadServices();
  return registry.getHealth();
}

export async function registryActivate(params = {}) {
  const { registry } = await loadServices();
  return registry.activate(
    params.resourceId,
    params.version,
    actorId(params),
    params.reason || "Activated by Otto command service"
  );
}

export async function registryDeprecate(params = {}) {
  const { registry } = await loadServices();
  return registry.deprecate(
    params.resourceId,
    params.version,
    actorId(params),
    params.reason || "Deprecated by Otto command service"
  );
}

export async function registryRetire(params = {}) {
  const { registry } = await loadServices();
  return registry.retire(
    params.resourceId,
    params.version,
    actorId(params),
    params.reason || "Retired by Otto command service"
  );
}

export async function promptCreate(params = {}) {
  const { prompt } = await loadServices();
  return prompt.createDraft(params.prompt, actorId(params));
}

export async function promptUpdate(params = {}) {
  const { prompt } = await loadServices();
  return prompt.updateDraft(params.prompt, actorId(params));
}

export async function promptList(params = {}) {
  const { prompt } = await loadServices();
  return prompt.list(params.filter || {});
}

export async function promptGet(params = {}) {
  const { prompt } = await loadServices();
  return prompt.get(params.promptId, params.version);
}

export async function promptRender(params = {}) {
  const { prompt } = await loadServices();
  return {
    prompt: prompt.render(params.promptId, params.version, params.values || {})
  };
}

export async function promptShare(params = {}) {
  const { prompt } = await loadServices();
  return prompt.share(
    params.promptId,
    actorId(params),
    params.reason || "Shared by Otto command service"
  );
}

export async function promptDeprecate(params = {}) {
  const { prompt } = await loadServices();
  return prompt.deprecate(
    params.promptId,
    actorId(params),
    params.reason || "Deprecated by Otto command service"
  );
}

export async function promptArchive(params = {}) {
  const { prompt } = await loadServices();
  return prompt.archive(
    params.promptId,
    actorId(params),
    params.reason || "Archived by Otto command service"
  );
}

export async function contextCreate(params = {}) {
  const { context } = await loadServices();
  return context.createDraft(params.context, actorId(params));
}

export async function contextUpdate(params = {}) {
  const { context } = await loadServices();
  return context.updateDraft(params.context, actorId(params));
}

export async function contextList(params = {}) {
  const { context } = await loadServices();
  return context.list(params.filter || {});
}

export async function contextGet(params = {}) {
  const { context } = await loadServices();
  return context.get(params.contextId, params.version);
}

export async function contextSerialize(params = {}) {
  const { context } = await loadServices();
  return context.serialize(params.contextId, params.version);
}

export async function contextPreviewWithPrompt(params = {}) {
  const { context, prompt } = await loadServices();
  return context.previewWithPrompt(
    params.contextId,
    params.version,
    prompt,
    params.promptId,
    params.promptVersion,
    params.values || {}
  );
}

export async function contextShare(params = {}) {
  const { context } = await loadServices();
  return context.share(
    params.contextId,
    actorId(params),
    params.reason || "Shared by Otto command service"
  );
}

export async function contextDeprecate(params = {}) {
  const { context } = await loadServices();
  return context.deprecate(
    params.contextId,
    actorId(params),
    params.reason || "Deprecated by Otto command service"
  );
}

export async function contextArchive(params = {}) {
  const { context } = await loadServices();
  return context.archive(
    params.contextId,
    actorId(params),
    params.reason || "Archived by Otto command service"
  );
}

export async function workbenchCreate(params = {}) {
  const { workbench } = await loadServices();
  return workbench.createSession(params.session, actorId(params));
}

export async function workbenchUpdate(params = {}) {
  const { workbench } = await loadServices();
  return workbench.updateSession(params.session, actorId(params));
}

export async function workbenchList() {
  const { workbench } = await loadServices();
  return workbench.list();
}

export async function workbenchGet(params = {}) {
  const { workbench } = await loadServices();
  return workbench.get(params.sessionId, params.version, actorId(params));
}

export async function workbenchCompose(params = {}) {
  const { workbench } = await loadServices();
  return workbench.compose(params.sessionId, params.version, actorId(params));
}

export async function workbenchArchive(params = {}) {
  const { workbench } = await loadServices();
  return workbench.archive(
    params.sessionId,
    actorId(params),
    params.reason || "Archived by Otto command service"
  );
}

export async function profileCreate(params = {}) {
  const { profile } = await loadServices();
  return profile.createDraft(params.profile, actorId(params));
}

export async function profileUpdate(params = {}) {
  const { profile } = await loadServices();
  return profile.updateDraft(params.profile, actorId(params));
}

export async function profileList(params = {}) {
  const { profile } = await loadServices();
  return profile.list(params.filter || {});
}

export async function profileGet(params = {}) {
  const { profile } = await loadServices();
  return profile.get(params.profileId, params.version);
}

export async function profileSandbox(params = {}) {
  const { profile } = await loadServices();
  return profile.sandbox(
    params.profileId,
    actorId(params),
    params.reason || "Moved to Sandboxed Testing by Otto command service"
  );
}
