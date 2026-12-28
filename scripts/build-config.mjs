import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = join(root, "config");
const config = Object.create(null);

for (const name of readdirSync(directory).filter(name => name.endsWith(".json")).sort()) {
  if (name === "engines.json") continue;
  const fragment = JSON.parse(readFileSync(join(directory, name), "utf8"));
  if (!fragment || typeof fragment !== "object" || Array.isArray(fragment)) {
    throw new Error(`config/${name} must contain a JSON object`);
  }
  for (const [key, value] of Object.entries(fragment)) {
    if (Object.hasOwn(config, key)) {
      throw new Error(`Duplicate top-level key "${key}" in config/${name}`);
    }
    config[key] = value;
  }
}

const routing = JSON.parse(readFileSync(join(directory, "engines.json"), "utf8"));
const [flag, selected, port] = process.argv.slice(2);
const session = flag === "--session";
if (flag && (!session || !selected || !port || process.argv.length !== 5)) {
  throw new Error("Usage: build-config.mjs [--session ENGINE LOCAL_PORT]");
}
const engine = routing.engines[selected ?? routing.default];
if (!engine) throw new Error(`Unknown engine: ${selected}`);
const overrides = { ...engine.overrides, ...(session ? {} : routing.plain_overrides) };
for (const name of Object.keys(overrides)) {
  if (!Object.hasOwn(config.agent, name)) throw new Error(`Unknown agent in engine overrides: ${name}`);
}
function modelSettings(model) {
  const [provider, id] = model.split("/");
  const settings = config.provider[provider]?.models[id];
  if (!settings) throw new Error(`Unknown model: ${model}`);
  return settings;
}

config.model = engine.model;
config.small_model = engine.small_model ?? engine.model;
modelSettings(config.model);
modelSettings(config.small_model);
const agents = {};
for (const [name, agent] of Object.entries(config.agent)) {
  if (agent.disable) continue;
  const model = overrides[name] ?? engine.agent_model ?? engine.model;
  if (session && model.split("/")[0] !== engine.model.split("/")[0]) {
    throw new Error(`Agent ${name} selects a different provider from engine ${selected}`);
  }
  const settings = modelSettings(model);
  if (!Object.hasOwn(settings.variants ?? {}, agent.variant)) delete agent.variant;
  agent.model = model;
  agents[name] = { model: agent.variant ? `${model}#${agent.variant}` : model };
}

if (session) {
  // zsh reads three newline-delimited records without evaluating shell code.
  const [provider] = engine.model.split("/");
  const baseURL = new URL(config.provider[provider].options.baseURL);
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error(`Invalid local port: ${port}`);
  }
  baseURL.port = port;
  const url = baseURL.href.replace(/\/$/, "");
  const overlay = {
    model: config.model,
    small_model: config.small_model,
    agents,
    provider: { [provider]: { options: { baseURL: url } } },
  };
  console.log(url);
  console.log(config.agent.grammar.model.split("/")[1]);
  console.log(JSON.stringify(overlay));
} else {
  const output = join(root, "opencode.json");
  const temporary = `${output}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify(config, null, 2) + "\n", { flag: "wx" });
  renameSync(temporary, output);
}
