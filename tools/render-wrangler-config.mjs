#!/usr/bin/env node
// Builds the Wrangler config used by the GitHub Actions deploy job from
// environment values, so no private deployment details live in the repository.
//
//   D1_DATABASE_ID     required, UUID of the D1 database
//   D1_DATABASE_NAME   optional, defaults to the public example
//   WORKER_NAME        optional, defaults to the public example
//   WORKER_VARS        optional JSON object of plain-text vars, e.g. {"TIME_ZONE":"Asia/Tokyo"}
//                      Vars left out stay as they are on Cloudflare (keep_vars).
//
// Usage: node tools/render-wrangler-config.mjs [output path]   (default: wrangler.ci.jsonc)
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WORKER = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const VAR_NAME = /^[A-Z][A-Z0-9_]*$/;
// Secrets must never be written as plain-text vars.
const SECRET_NAMES = new Set(["BOT_TOKEN", "WEBHOOK_SECRET"]);

export function renderWranglerConfig(env, example) {
  const databaseId = (env.D1_DATABASE_ID ?? "").trim();
  if (!UUID.test(databaseId) || /^0{8}-/.test(databaseId)) throw new Error("D1_DATABASE_ID must be the real D1 database UUID");

  const name = (env.WORKER_NAME ?? "").trim() || example.name;
  if (!WORKER.test(name)) throw new Error("WORKER_NAME is not a valid Worker name");

  const [exampleDb] = example.d1_databases;
  const databaseName = (env.D1_DATABASE_NAME ?? "").trim() || exampleDb.database_name;

  let vars = {};
  const rawVars = (env.WORKER_VARS ?? "").trim();
  if (rawVars) {
    try { vars = JSON.parse(rawVars); } catch { throw new Error("WORKER_VARS must be a JSON object"); }
    if (!vars || typeof vars !== "object" || Array.isArray(vars)) throw new Error("WORKER_VARS must be a JSON object");
    for (const [key, value] of Object.entries(vars)) {
      if (!VAR_NAME.test(key)) throw new Error(`WORKER_VARS has an invalid name: ${key}`);
      if (SECRET_NAMES.has(key)) throw new Error(`${key} is a secret and must not be set in WORKER_VARS`);
      if (typeof value !== "string") throw new Error(`WORKER_VARS.${key} must be a string`);
    }
  }

  const { $schema, ...base } = example;
  return {
    ...base,
    name,
    keep_vars: true,
    vars,
    d1_databases: [{ ...exampleDb, database_name: databaseName, database_id: databaseId }]
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const example = JSON.parse(readFileSync(join(root, "wrangler.jsonc.example"), "utf8"));
    const output = resolve(process.argv[2] ?? join(root, "wrangler.ci.jsonc"));
    const config = renderWranglerConfig(process.env, example);
    writeFileSync(output, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
    console.log(`Wrote Wrangler config for Worker "${config.name}" with ${Object.keys(config.vars).length} var(s).`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
