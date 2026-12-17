import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderWranglerConfig } from "../tools/render-wrangler-config.mjs";

const example = JSON.parse(readFileSync(new URL("../wrangler.jsonc.example", import.meta.url), "utf8"));
const databaseId = "12345678-9abc-4def-8123-456789abcdef";

test("部署設定由環境值產生，未指定的變數不寫入以保留線上設定", () => {
  const config = renderWranglerConfig({ D1_DATABASE_ID: databaseId }, example);
  assert.equal(config.name, example.name);
  assert.equal(config.main, "src/index.js");
  assert.equal(config.keep_vars, true);
  assert.deepEqual(config.vars, {});
  assert.equal(config.$schema, undefined);
  assert.deepEqual(config.triggers, example.triggers);
  assert.deepEqual(config.d1_databases, [{
    binding: "BOT_DB",
    database_name: example.d1_databases[0].database_name,
    database_id: databaseId,
    migrations_dir: "migrations"
  }]);
});

test("部署設定可覆寫 Worker 名稱、資料庫名稱與一般變數", () => {
  const config = renderWranglerConfig({
    D1_DATABASE_ID: databaseId,
    WORKER_NAME: "my-relay",
    D1_DATABASE_NAME: "my-db",
    WORKER_VARS: '{"TIME_ZONE":"Asia/Tokyo"}'
  }, example);
  assert.equal(config.name, "my-relay");
  assert.equal(config.d1_databases[0].database_name, "my-db");
  assert.deepEqual(config.vars, { TIME_ZONE: "Asia/Tokyo" });
});

test("部署設定拒絕範例資料庫 ID、無效值與把 Secret 寫成一般變數", () => {
  const cases = [
    [{}, /D1_DATABASE_ID/],
    [{ D1_DATABASE_ID: example.d1_databases[0].database_id }, /D1_DATABASE_ID/],
    [{ D1_DATABASE_ID: databaseId, WORKER_NAME: "Bad_Name" }, /WORKER_NAME/],
    [{ D1_DATABASE_ID: databaseId, WORKER_VARS: "[]" }, /JSON object/],
    [{ D1_DATABASE_ID: databaseId, WORKER_VARS: "{oops" }, /JSON object/],
    [{ D1_DATABASE_ID: databaseId, WORKER_VARS: '{"time_zone":"x"}' }, /invalid name/],
    [{ D1_DATABASE_ID: databaseId, WORKER_VARS: '{"ADMIN_ID":1}' }, /must be a string/],
    [{ D1_DATABASE_ID: databaseId, WORKER_VARS: '{"BOT_TOKEN":"x"}' }, /secret/]
  ];
  for (const [env, message] of cases) assert.throws(() => renderWranglerConfig(env, example), message);
});
