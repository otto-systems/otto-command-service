import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeCommand, loadCommandSchemas } from "../src/index.js";

const domainCommands = [
  "maestro.registry.register",
  "maestro.registry.discover",
  "maestro.registry.list",
  "maestro.registry.get",
  "maestro.registry.health",
  "maestro.registry.activate",
  "maestro.registry.deprecate",
  "maestro.registry.retire",
  "maestro.prompt.create",
  "maestro.prompt.update",
  "maestro.prompt.list",
  "maestro.prompt.get",
  "maestro.prompt.render",
  "maestro.prompt.share",
  "maestro.prompt.deprecate",
  "maestro.prompt.archive",
  "maestro.context.create",
  "maestro.context.update",
  "maestro.context.list",
  "maestro.context.get",
  "maestro.context.serialize",
  "maestro.context.preview-with-prompt",
  "maestro.context.share",
  "maestro.context.deprecate",
  "maestro.context.archive",
  "maestro.workbench.create",
  "maestro.workbench.update",
  "maestro.workbench.list",
  "maestro.workbench.get",
  "maestro.workbench.compose",
  "maestro.workbench.archive",
  "maestro.profile.create",
  "maestro.profile.update",
  "maestro.profile.list",
  "maestro.profile.get",
  "maestro.profile.sandbox"
];

describe("Maestro domain command registration", () => {
  let runtimeRoot: string;

  beforeAll(async () => {
    runtimeRoot = await fs.mkdtemp(path.join(os.tmpdir(), "otto-maestro-domains-"));
    process.env.OTTO_MAESTRO_ROOT = path.resolve(
      path.dirname(fileURLToPath(import.meta.url)),
      "..",
      "..",
      "Maestro"
    );
    process.env.OTTO_MAESTRO_RUNTIME_ROOT = runtimeRoot;
  });

  afterAll(() => {
    delete process.env.OTTO_MAESTRO_RUNTIME_ROOT;
    delete process.env.OTTO_MAESTRO_ROOT;
  });

  it("has a schema and handler for every Maestro domain command", async () => {
    const schemas = await loadCommandSchemas();
    for (const commandName of domainCommands) {
      const schema = schemas.find((candidate) => candidate.name === commandName);
      expect(schema, commandName).toBeDefined();
      expect(schema?.routing.handlerModule).toBe("maestroDomains.mjs");
      expect(schema?.routing.handlerExport).toBeTruthy();
      expect(schema?.routing.exposedAs).toEqual(expect.arrayContaining(["cli", "api"]));
    }
  });

  it("executes every Maestro domain command through the command-service path", async () => {
    const discovered = await executeCommand("maestro.registry.discover", {
      actorId: "parity-test",
      resource: {
        resourceName: "Discovered Provider",
        kind: "provider",
        version: "1.0.0",
        ownerId: "parity-test",
        ownerLayer: "maestro",
        provenance: "command parity discovery",
        metadata: {}
      }
    }) as Record<string, unknown>;
    expect(discovered.lifecycle).toBe("discovered");

    const provider = await executeCommand("maestro.registry.register", {
      actorId: "parity-test",
      resource: {
        resourceName: "Parity Provider",
        kind: "provider",
        version: "1.0.0",
        ownerId: "parity-test",
        ownerLayer: "maestro",
        provenance: "command parity test",
        health: "healthy",
        metadata: {}
      }
    }) as Record<string, unknown>;
    await executeCommand("maestro.registry.list", {});
    const providerRead = await executeCommand("maestro.registry.get", {
      resourceId: String(provider.resourceId),
      version: String(provider.version)
    }) as Record<string, unknown>;
    expect(providerRead.resourceId).toBe(provider.resourceId);
    await executeCommand("maestro.registry.health", {});
    await executeCommand("maestro.registry.activate", {
      actorId: "parity-test",
      resourceId: String(provider.resourceId),
      version: String(provider.version),
      reason: "Parity activation"
    });
    await executeCommand("maestro.registry.deprecate", {
      actorId: "parity-test",
      resourceId: String(provider.resourceId),
      version: String(provider.version),
      reason: "Parity deprecation"
    });
    await executeCommand("maestro.registry.retire", {
      actorId: "parity-test",
      resourceId: String(provider.resourceId),
      version: String(provider.version),
      reason: "Parity retirement"
    });

    const prompt = await executeCommand("maestro.prompt.create", {
      actorId: "parity-test",
      prompt: {
        promptName: "Parity Prompt",
        ownerId: "parity-test",
        title: "Parity Prompt",
        template: "Summarize {{document}}",
        variables: ["document"],
        intendedUse: "Command parity test"
      }
    }) as Record<string, unknown>;
    await executeCommand("maestro.prompt.list", {});
    await executeCommand("maestro.prompt.get", {
      promptId: String(prompt.promptId),
      version: String(prompt.promptVersion)
    });
    const promptUpdated = await executeCommand("maestro.prompt.update", {
      actorId: "parity-test",
      prompt: {
        promptId: String(prompt.promptId),
        title: "Parity Prompt Updated"
      }
    }) as Record<string, unknown>;
    const renderedPrompt = await executeCommand("maestro.prompt.render", {
      promptId: String(promptUpdated.promptId),
      version: String(promptUpdated.promptVersion),
      values: { document: "Quarterly report" }
    }) as Record<string, unknown>;
    expect(renderedPrompt.prompt).toBe("Summarize Quarterly report");

    const context = await executeCommand("maestro.context.create", {
      actorId: "parity-test",
      context: {
        contextName: "Parity Context",
        ownerId: "parity-test",
        sourceId: "parity-source",
        classification: "internal",
        freshnessTimestamp: "2099-12-31T00:00:00.000Z",
        document: {
          documentId: "parity-document",
          text: "Quarterly report"
        }
      }
    }) as Record<string, unknown>;
    await executeCommand("maestro.context.list", {});
    await executeCommand("maestro.context.get", {
      contextId: String(context.contextId),
      version: String(context.contextVersion)
    });
    const contextUpdated = await executeCommand("maestro.context.update", {
      actorId: "parity-test",
      context: {
        contextId: String(context.contextId),
        document: {
          documentId: "parity-document",
          text: "Quarterly report updated"
        }
      }
    }) as Record<string, unknown>;
    await executeCommand("maestro.context.serialize", {
      contextId: String(contextUpdated.contextId),
      version: String(contextUpdated.contextVersion)
    });
    const composed = await executeCommand("maestro.context.preview-with-prompt", {
      promptId: String(promptUpdated.promptId),
      promptVersion: String(promptUpdated.promptVersion),
      contextId: String(contextUpdated.contextId),
      version: String(contextUpdated.contextVersion),
      values: { document: "Quarterly report" }
    }) as Record<string, unknown>;
    expect(composed.prompt).toBe("Summarize Quarterly report");

    const session = await executeCommand("maestro.workbench.create", {
      actorId: "parity-test",
      session: {
        sessionName: "Parity Session",
        ownerId: "parity-test",
        promptId: String(promptUpdated.promptId),
        promptVersion: String(promptUpdated.promptVersion),
        contextId: String(contextUpdated.contextId),
        contextVersion: String(contextUpdated.contextVersion),
        previewValues: { document: "Quarterly report" }
      }
    }) as Record<string, unknown>;
    await executeCommand("maestro.workbench.list", {});
    await executeCommand("maestro.workbench.get", {
      sessionId: String(session.sessionId),
      version: String(session.sessionVersion)
    });
    const updatedSession = await executeCommand("maestro.workbench.update", {
      actorId: "parity-test",
      session: {
        sessionId: String(session.sessionId),
        sessionName: "Parity Session Updated"
      }
    }) as Record<string, unknown>;

    const preview = await executeCommand("maestro.workbench.compose", {
      sessionId: String(updatedSession.sessionId),
      version: String(updatedSession.sessionVersion)
    }) as Record<string, unknown>;

    expect(provider.kind).toBe("provider");
    expect(preview.validationState).toBe("valid");
    expect(preview.prompt).toBe("Summarize Quarterly report");

    await executeCommand("maestro.prompt.share", {
      actorId: "parity-test",
      promptId: String(prompt.promptId),
      reason: "Parity share"
    });
    await executeCommand("maestro.prompt.deprecate", {
      actorId: "parity-test",
      promptId: String(prompt.promptId),
      reason: "Parity deprecate"
    });
    await executeCommand("maestro.prompt.archive", {
      actorId: "parity-test",
      promptId: String(prompt.promptId),
      reason: "Parity archive"
    });
    await executeCommand("maestro.context.share", {
      actorId: "parity-test",
      contextId: String(context.contextId),
      reason: "Parity share"
    });
    await executeCommand("maestro.context.deprecate", {
      actorId: "parity-test",
      contextId: String(context.contextId),
      reason: "Parity deprecate"
    });
    await executeCommand("maestro.context.archive", {
      actorId: "parity-test",
      contextId: String(context.contextId),
      reason: "Parity archive"
    });
    await executeCommand("maestro.workbench.archive", {
      actorId: "parity-test",
      sessionId: String(updatedSession.sessionId),
      reason: "Parity archive"
    });

    const profile = await executeCommand("maestro.profile.create", {
      actorId: "parity-test",
      profile: {
        profileName: "Parity Agent Profile",
        ownerId: "parity-test",
        intendedUse: "Parity profile creation",
        modelBinding: {
          providerId: String(provider.resourceId),
          modelId: "parity-model",
          modelVersion: "1.0.0",
          fallbackPolicy: "none",
          parametersHash: "abc123"
        },
        promptReferences: [
          {
            promptId: String(promptUpdated.promptId),
            promptVersion: String(promptUpdated.promptVersion)
          }
        ],
        contextReferences: [
          {
            contextId: String(contextUpdated.contextId),
            contextVersion: String(contextUpdated.contextVersion),
            classification: "internal",
            freshnessTimestamp: "2099-12-31T00:00:00.000Z"
          }
        ]
      }
    }) as Record<string, unknown>;

    await executeCommand("maestro.profile.list", {});
    await executeCommand("maestro.profile.get", {
      profileId: String(profile.profileId),
      version: String(profile.profileVersion)
    });
    const updatedProfile = await executeCommand("maestro.profile.update", {
      actorId: "parity-test",
      profile: {
        profileId: String(profile.profileId),
        profileName: "Parity Agent Profile Updated"
      }
    }) as Record<string, unknown>;
    const sandboxed = await executeCommand("maestro.profile.sandbox", {
      actorId: "parity-test",
      profileId: String(updatedProfile.profileId),
      reason: "Parity sandbox transition"
    }) as Record<string, unknown>;
    expect(sandboxed.lifecycleState).toBe("Sandboxed Testing");
  });
});
