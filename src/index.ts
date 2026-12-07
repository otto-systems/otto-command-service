import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export type CommandSchema = {
	name: string;
	description: string;
	parameters: Record<string, unknown>;
	returnType: Record<string, unknown>;
	errorTypes: string[];
	permissions: string[];
	routing: {
		handlerModule: string;
		handlerExport: string;
		exposedAs: string[];
		http: { method: string; path: string };
	};
};

function srcRoot(): string {
	return path.dirname(fileURLToPath(import.meta.url));
}

export function commandSchemasPath(): string {
	return path.join(srcRoot(), "schemas");
}

export function commandHandlersPath(): string {
	return path.join(srcRoot(), "handlers");
}

export async function loadCommandSchemas(): Promise<CommandSchema[]> {
	const schemasDir = commandSchemasPath();
	const files = (await fs.readdir(schemasDir)).filter((entry) => entry.endsWith(".json")).sort();
	const schemas: CommandSchema[] = [];

	for (const file of files) {
		const raw = await fs.readFile(path.join(schemasDir, file), "utf8");
		schemas.push(JSON.parse(raw) as CommandSchema);
	}

	return schemas;
}

export async function executeCommand(commandName: string, params: Record<string, unknown> = {}): Promise<unknown> {
	const schemas = await loadCommandSchemas();
	const schema = schemas.find((entry) => entry.name === commandName);
	if (!schema) {
		throw new Error(`Unknown command: ${commandName}`);
	}

	validateCommandParameters(schema, params);

	const modulePath = path.join(commandHandlersPath(), schema.routing.handlerModule);
	const mod = await import(pathToFileURL(modulePath).href);
	const fn = mod[schema.routing.handlerExport];

	if (typeof fn !== "function") {
		throw new Error(`Handler export not found for command ${commandName}: ${schema.routing.handlerExport}`);
	}

	return fn(params);
}

function validateCommandParameters(schema: CommandSchema, params: Record<string, unknown>): void {
	const parameterSchema = schema.parameters;
	const required = Array.isArray(parameterSchema.required)
		? parameterSchema.required as string[]
		: [];
	for (const name of required) {
		if (!(name in params)) {
			throw new Error(`Missing required parameter '${name}' for command ${schema.name}`);
		}
	}

	if (parameterSchema.additionalProperties === false) {
		const allowed = parameterSchema.properties && typeof parameterSchema.properties === "object"
			? Object.keys(parameterSchema.properties as Record<string, unknown>)
			: [];
		const allowedSet = new Set(allowed);
		for (const name of Object.keys(params)) {
			if (!allowedSet.has(name)) {
				throw new Error(`Unexpected parameter '${name}' for command ${schema.name}`);
			}
		}
	}

	const properties = parameterSchema.properties && typeof parameterSchema.properties === "object"
		? parameterSchema.properties as Record<string, { type?: string }>
		: {};
	for (const [name, value] of Object.entries(params)) {
		const property = properties[name];
		if (!property?.type) {
			continue;
		}
		const valid =
			property.type === "string" ? typeof value === "string"
			: property.type === "integer" ? Number.isInteger(value)
			: property.type === "number" ? typeof value === "number"
			: property.type === "boolean" ? typeof value === "boolean"
			: property.type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value)
			: property.type === "array" ? Array.isArray(value)
			: true;
		if (!valid) {
			throw new Error(`Invalid parameter '${name}' for command ${schema.name}: expected ${property.type}`);
		}
	}
}
