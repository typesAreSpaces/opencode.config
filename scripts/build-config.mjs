import { readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const directory = join(root, "config");
const config = Object.create(null);

for (const name of readdirSync(directory).filter(name => name.endsWith(".json")).sort()) {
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

const output = join(root, "opencode.json");
const temporary = `${output}.${process.pid}.tmp`;
writeFileSync(temporary, JSON.stringify(config, null, 2) + "\n", { flag: "wx" });
renameSync(temporary, output);
