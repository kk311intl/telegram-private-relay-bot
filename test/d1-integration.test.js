import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import worker, { commandOrder, configurationIssue, formatDateTime, isDeletedAccount, matchesKeyword, normalizeKeyword, processUpdate } from "../src/index.js";
import { t } from "../src/i18n.js";

class BoundStatement {
  constructor(database, sql) {
    this.database = database;
    this.sql = sql;
    this.values = [];
  }

  bind(...values) {
    this.values = values;
    return this;
  }

  runSync() {
    const result = this.database.prepare(this.sql).run(...this.values);
    return { success: true, meta: { changes: Number(result.changes) } };
  }

  async run() { return this.runSync(); }

  async first() {
    return this.database.prepare(this.sql).get(...this.values) || null;
  }

  async all() {
    return { success: true, results: this.database.prepare(this.sql).all(...this.values) };
  }
}

class TestD1 {
  constructor(migrationLimit = Infinity) {
    this.database = new DatabaseSync(":memory:");
    const migrationsUrl = new URL("../migrations/", import.meta.url);
    for (const migration of readdirSync(migrationsUrl).filter((name) => name.endsWith(".sql")).sort().slice(0, migrationLimit)) {
      this.database.exec(readFileSync(new URL(migration, migrationsUrl), "utf8"));
    }
  }

  prepare(sql) {
    return new BoundStatement(this.database, sql);
  }

  async batch(statements) {
    this.database.exec("BEGIN");
    try {
      const results = [];
      for (const statement of statements) results.push(statement.runSync());
      this.database.exec("COMMIT");
      return results;
    } catch (error) {
      this.database.exec("ROLLBACK");
      throw error;
    }
  }

  close() {
    this.database.close();
  }
}

function userMessage(messageId, extra = {}) {
  return {
    message_id: messageId,
    chat: { id: 2, type: "private" },
    from: { id: 2, is_bot: false, first_name: "測試者" },
    ...extra
  };
}

function adminMessage(messageId, text, extra = {}) {
  return { message_id: messageId, text, chat: { id: 1, type: "private" },
    from: { id: 1, is_bot: false }, ...extra };
}

function telegramResponse(result, status = 200, description = "mock failure") {
  return new Response(JSON.stringify(status === 200
    ? { ok: true, result }
    : { ok: false, error_code: status, description }), {
    status,
    headers: { "content-type": "application/json" }
  });
}

async function withDatabaseMock(run) {
  const db = activeDb = new TestD1();
  const originals = { fetch: globalThis.fetch, now: Date.now, timeout: globalThis.setTimeout };
  try { await run(db); }
  finally {
    globalThis.fetch = originals.fetch;
    Date.now = originals.now;
    globalThis.setTimeout = originals.timeout;
    db.close();
  }
}

function injectWriteFailure(db, matches, times = 1) {
  const prepare = db.prepare.bind(db);
  db.prepare = (sql) => {
    const statement = prepare(sql);
    const run = statement.runSync.bind(statement);
    statement.runSync = () => {
      if (times > 0 && matches(sql)) { times--; throw new Error("temporary D1 failure"); }
      return run();
    };
    return statement;
  };
}

function auditEnv(db, topic = true) {
  return { BOT_DB: db, BOT_TOKEN: "test-token", WEBHOOK_SECRET: "test-secret", ADMIN_USER_ID: "1",
    ...(topic ? { ADMIN_GROUP_ID: "-1001" } : {}) };
}

function auditRequest(id, message) {
  return new Request("https://example.com/webhook", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "test-secret" },
    body: JSON.stringify({ update_id: id, message })
  });
}

function callbackRequest(id, query) {
  return new Request("https://example.com/webhook", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "test-secret" },
    body: JSON.stringify({ update_id: id, callback_query: query })
  });
}

function seedAuditUser(db) {
  db.database.exec("INSERT INTO users(user_id,first_name,topic_id,topic_card_message_id,created_at,updated_at) VALUES ('2','Test',72,0,1,1)");
}

// Simulate historical erased records to check generation fencing.
async function eraseAuditUser(db, messageId, userId = "2", now = Math.floor(Date.now() / 1000)) {
  await db.batch([
    db.prepare(`
      INSERT OR IGNORE INTO users(user_id, created_at, updated_at, erased)
      VALUES (?, ?, ?, 1)
    `).bind(userId, now, now),
    db.prepare(`
      DELETE FROM media_group_messages WHERE (source_chat_id = ? OR EXISTS (
        SELECT 1 FROM media_groups AS groups
        WHERE groups.user_id = ?
          AND groups.source_chat_id = media_group_messages.source_chat_id
          AND groups.media_group_id = media_group_messages.media_group_id
      ))
        AND EXISTS (SELECT 1 FROM users WHERE user_id = ? AND forgotten_message_id < ?)
    `).bind(userId, userId, userId, messageId),
    ...["media_groups", "message_map", "rate_admissions"].map((table) => db.prepare(`
      DELETE FROM ${table} WHERE user_id = ?
        AND EXISTS (SELECT 1 FROM users WHERE user_id = ? AND forgotten_message_id < ?)
    `).bind(userId, userId, messageId)),
    db.prepare(`
      UPDATE users SET username = NULL, first_name = '', last_name = '', topic_id = NULL,
        topic_card_message_id = NULL, topic_lease_until = 0, topic_lease_token = NULL,
        last_rate_key = NULL, blocked_notice_at = 0, updated_at = ?,
        captcha_verified = 0, captcha_code = NULL, captcha_until = 0, captcha_attempts = 0,
        captcha_last_at = 0, captcha_message_id = 0, captcha_pending_group = NULL,
        language = NULL, language_message_id = MAX(language_message_id, ?),
        generation = generation + 1, erased = 1, forgotten_message_id = ?, forgotten_at = ?
      WHERE user_id = ? AND forgotten_message_id < ?
    `).bind(now, messageId, messageId, now, userId, messageId)
  ]);
}

// Settings buttons are ordered by the millisecond they are tapped.
const nextTick = () => new Promise((resolve) => setTimeout(resolve, 2));
const lastText = (calls) => calls.filter((call) => call.payload.text && call.method !== "answerCallbackQuery").at(-1).payload.text;

// The admin's reply to one of the bot's prompts.
// Records what the bot is waiting for, as tapping the button does, and returns the message with the value.
let activeDb;
function adminInput(id, action, text, { date = Math.floor(Date.now() / 1000) - 100, prompt = 4000, promptDate = Math.floor(Date.now() / 1000) - 110, ...extra } = {}) {
  const message = { message_id: id, date, text, chat: { id: 1, type: "private" }, from: { id: 1, is_bot: false }, ...extra };
  activeDb.database.prepare("UPDATE bot_settings SET input_prompts = ?")
    .run([message.chat.id, message.is_topic_message ? message.message_thread_id : 0, prompt, promptDate, action].join(":"));
  return message;
}

function languageCallback(messageId, data, extra = {}) {
  return { callback_query: { id: `callback-${messageId}`, from: { id: 2, is_bot: false }, data,
    message: { message_id: messageId, chat: { id: 2, type: "private" } }, ...extra } };
}

test("使用者選單只有 start；任何指令都顯示歡迎訊息，不清資料、不改語言，也不轉送", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  db.database.exec("UPDATE users SET language = 'en', captcha_verified = 1");
  const before = await db.prepare("SELECT * FROM users").first(), calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse(true);
  };
  const env = auditEnv(db);
  for (const text of ["/forget", "/forget confirm", "/language", "/language ja"]) {
    await processUpdate({ message: userMessage(100, { text }) }, env);
    assert.equal(calls.at(-1).payload.text, t("en", "welcome"));
  }
  assert.deepEqual(await db.prepare("SELECT * FROM users").first(), before);
  assert.equal(calls.some((call) => call.method.startsWith("copy")), false);
  await processUpdate({ message: userMessage(101, { text: "/start" }) }, env);
  assert.deepEqual(calls.find((call) => call.method === "setMyCommands").payload, {
    scope: { type: "chat", chat_id: 2 }, commands: [{ command: "start", description: t("en", "userCommand_start") }]
  });
  assert.equal(calls.at(-1).payload.reply_markup.inline_keyboard[0].length, 3);
}));

test("三語按鈕保存用戶偏好，歡迎與指令跟隨選擇，管理端維持部署語言", async () => {
  for (const language of ["zh", "en", "ja"]) await withDatabaseMock(async (db) => {
    const calls = [], env = { ...auditEnv(db), WELCOME_MESSAGE: "自訂歡迎" };
    globalThis.fetch = async (url, init) => {
      calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
      return telegramResponse({ message_id: 11 });
    };
    await processUpdate({ message: userMessage(10, { text: "/start" }) }, env);
    const welcome = calls.find((call) => call.method === "sendMessage").payload;
    assert.equal(welcome.text, "自訂歡迎");
    const buttons = welcome.reply_markup.inline_keyboard[0];
    assert.deepEqual(buttons.map((button) => button.text), ["中文", "English", "日本語"]);
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM users").first()).n, 0);
    const data = buttons.find((button) => button.callback_data.startsWith(`lang:${language}:`)).callback_data;
    await processUpdate(languageCallback(11, data), env);
    const user = await db.prepare("SELECT * FROM users WHERE user_id = '2'").first();
    assert.equal(user.language, language);
    assert.equal(user.captcha_verified, 0);
    assert.equal(user.first_name, "");
    const menu = calls.filter((call) => call.method === "setMyCommands").at(-1).payload;
    assert.deepEqual(menu.scope, { type: "chat", chat_id: 2 });
    assert.deepEqual(menu.commands.map((command) => command.command), ["start"]);
    assert.equal(menu.commands[0].description, t(language, "userCommand_start"));
    assert.ok(calls.some((call) => call.method === "answerCallbackQuery"));
    assert.deepEqual(calls.at(-1).payload.reply_markup, { inline_keyboard: [] });
    await processUpdate({ message: userMessage(13, { text: "/start", from: { id: 2, is_bot: false, language_code: "fr" } }) }, { ...env });
    assert.equal(calls.at(-1).payload.text, language === "zh" ? "自訂歡迎" : t(language, "welcome"));
    await processUpdate({ callback_query: adminTap("m:help") }, env);
    assert.equal(calls.filter((call) => call.method === "editMessageText").at(-1).payload.text, t("zh", "adminHelpTopic"));
    assert.equal((await db.prepare("SELECT COUNT(*) n FROM message_map").first()).n, 0);
  });
});

test("語言按鈕只影響點選者的私訊，無效語言、管理者、群組與跨用戶回調不觸碰資料", async () => {
  const env = { ...auditEnv({ prepare() { throw new Error("must not access data"); } }) };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.ok(String(url).endsWith("/answerCallbackQuery"));
    return telegramResponse(true);
  };
  try {
    for (const update of [
      languageCallback(11, "lang:fr:0:10"), languageCallback(11, "lang:en:0:10:extra"),
      languageCallback(11, "lang:en:0:0"), languageCallback(11, "lang:en:0:12"),
      languageCallback(11, "lang:en:99999999999999999999:10"),
      languageCallback(11, "lang:en:0:10", { from: { id: 3 } }),
      languageCallback(11, "lang:en:0:10", { from: { id: 2, is_bot: true } }),
      languageCallback(11, "lang:en:0:10", { message: undefined }),
      languageCallback(11, "lang:en:0:10", { message: { message_id: 11, chat: { id: 2, type: "group" } } }),
      languageCallback(11, "lang:en:0:10", { from: { id: 1 }, message: { message_id: 11, chat: { id: 1, type: "private" } } })
    ]) await processUpdate(update, env);
  } finally { globalThis.fetch = originalFetch; }
});

test("歷史清除控制紀錄仍阻止舊按鈕恢復偏好，新選擇可保存", () => withDatabaseMock(async (db) => {
  const calls = [], env = auditEnv(db);
  globalThis.fetch = async (url, init) => {
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse({ message_id: 11 });
  };
  await processUpdate(languageCallback(11, "lang:en:0:10"), env);
  await eraseAuditUser(db, 20);
  await processUpdate(languageCallback(11, "lang:en:0:10"), env);
  await processUpdate(languageCallback(30, "lang:ja:0:10"), env);
  await processUpdate(languageCallback(15, "lang:en:0:14"), env);
  let user = await db.prepare("SELECT * FROM users WHERE user_id = '2'").first();
  assert.equal(user.language, null);
  assert.equal(user.erased, 1);
  await processUpdate({ message: userMessage(31, { text: "/start" }) }, env);
  const data = calls.at(-1).payload.reply_markup.inline_keyboard[0].find((button) => button.text === "日本語").callback_data;
  await processUpdate(languageCallback(32, data), env);
  user = await db.prepare("SELECT * FROM users WHERE user_id = '2'").first();
  assert.equal(user.language, "ja");
  assert.equal(user.captcha_verified, 0);
  assert.equal(user.erased, 0);
}));

test("語言寫入和清除併發時，舊選擇不能重新建立資料", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), prepare = db.prepare.bind(db);
  globalThis.fetch = async () => telegramResponse(true);
  db.prepare = (sql) => {
    const statement = prepare(sql);
    if (sql.includes("INSERT INTO users(user_id, created_at, updated_at, language")) {
      const run = statement.run.bind(statement);
      statement.run = async () => {
        await eraseAuditUser(db, 20);
        return run();
      };
    }
    return statement;
  };
  await processUpdate(languageCallback(11, "lang:en:0:10"), env);
  const user = await prepare("SELECT * FROM users WHERE user_id = '2'").first();
  assert.equal(user.language, null);
  assert.equal(user.erased, 1);
  assert.equal(user.generation, 1);
}));

test("語言通知失敗後可重試，舊回調不能覆蓋較新選擇，同一鍵盤只選一次", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), menus = [];
  let fail = true;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
    if (method === "setMyCommands") menus.push(payload);
    if (method === "sendMessage" && fail) { fail = false; return telegramResponse(null, 503); }
    return telegramResponse(true);
  };
  const request = () => new Request("https://example.com/webhook", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "test-secret" },
    body: JSON.stringify({ update_id: 9400, ...languageCallback(11, "lang:en:0:10") })
  });
  assert.equal((await worker.fetch(request(), env)).status, 500);
  await processUpdate(languageCallback(11, "lang:ja:0:10"), env);
  assert.equal((await db.prepare("SELECT language FROM users WHERE user_id = '2'").first()).language, "en");
  await processUpdate(languageCallback(30, "lang:ja:0:29"), env);
  assert.equal((await worker.fetch(request(), env)).status, 200);
  assert.equal((await db.prepare("SELECT language FROM users WHERE user_id = '2'").first()).language, "ja");
  assert.equal(menus.length, 2);
  assert.equal(menus.at(-1).commands[0].description, t("ja", "userCommand_start"));
}));

test("用戶錯誤提示跟隨語言，自訂提示只覆蓋部署語言，封鎖不會被切語言解除", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  db.database.exec("UPDATE users SET language = 'en', captcha_verified = 1");
  const env = { ...auditEnv(db), BLOCKED_MESSAGE: "自訂封鎖", RATE_LIMIT_MESSAGE: "自訂限流", UNSUPPORTED_MESSAGE: "自訂類型", MESSAGE_INTERVAL_SECONDS: "60" }, calls = [];
  let failCopy = false;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    return failCopy && method === "copyMessage" ? telegramResponse(null, 400) : telegramResponse({ message_id: 700 });
  };
  await processUpdate({ message: userMessage(10, { text: "hello" }) }, env);
  await processUpdate({ message: userMessage(11, { text: "hello again" }) }, env);
  assert.equal(calls.at(-1).payload.text, t("en", "rateLimit"));
  db.database.exec("UPDATE users SET blocked = 1");
  await processUpdate({ message: userMessage(12, { text: "blocked" }) }, env);
  assert.equal(calls.at(-1).payload.text, t("en", "blockedNotice"));
  await processUpdate(languageCallback(13, "lang:ja:0:12"), env);
  assert.equal((await db.prepare("SELECT blocked FROM users").first()).blocked, 1);
  db.database.exec("UPDATE users SET blocked = 0, last_message_at = 0, language = 'en'");
  failCopy = true;
  await assert.rejects(processUpdate({ message: userMessage(14, { text: "unsupported" }) }, env));
  assert.equal(calls.at(-1).payload.text, t("en", "unsupportedMessage"));
  assert.equal(calls.find((call) => call.method === "copyMessage").payload.message_id, 10);
  assert.equal(calls.some((call) => call.payload.chat_id === "1"), false);
}));

test("管理者更新選單時補訂閱語言回調，保留 Webhook URL、更新類型及待處理訊息", () => withDatabaseMock(async (db) => {
  const calls = [], webhook = { url: "https://example.test/webhook", allowed_updates: ["message", "edited_message"], max_connections: 10 };
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    return telegramResponse(method === "getWebhookInfo" ? webhook : true);
  };
  const env = { ...auditEnv(db), BOT_TOKEN: "admin-callback-subscription-test" };
  await processUpdate({ message: adminMessage(10, "/start") }, env);
  assert.deepEqual(calls.find((call) => call.method === "setWebhook").payload, {
    url: webhook.url, secret_token: env.WEBHOOK_SECRET, allowed_updates: ["message", "edited_message", "callback_query"],
    max_connections: 10, drop_pending_updates: false
  });
  calls.length = 0;
  webhook.allowed_updates.push("callback_query");
  await processUpdate({ message: adminMessage(11, "/start") }, env);
  assert.equal(calls.some((call) => call.method === "setWebhook"), false);
}));

test("使用者可自行啟用按鈕回調，不依賴管理者先更新選單；先停止等待再保存偏好", () => withDatabaseMock(async (db) => {
  const calls = [], env = { ...auditEnv(db), BOT_TOKEN: "user-callback-subscription-test" };
  const webhook = { url: "https://example.test/webhook", allowed_updates: ["message", "edited_message"], max_connections: 10 };
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
    calls.push({ method, payload });
    return telegramResponse(method === "getWebhookInfo" ? webhook : { message_id: 11 });
  };
  await processUpdate({ message: userMessage(10, { text: "/start" }) }, env);
  assert.deepEqual(calls.map((call) => call.method), ["getWebhookInfo", "setWebhook", "setMyCommands", "sendMessage"]);
  const choice = calls.at(-1).payload.reply_markup.inline_keyboard[0][1].callback_data;
  calls.length = 0;
  await processUpdate(languageCallback(11, choice), env);
  assert.equal(calls[0].method, "answerCallbackQuery");
  assert.equal((await db.prepare("SELECT language FROM users").first()).language, "en");
  calls.length = 0;
  await processUpdate({ message: userMessage(12, { text: "/start" }) }, env);
  assert.deepEqual(calls.map((call) => call.method), ["setMyCommands", "sendMessage"]);
}));

test("初始化寫入暫時失敗後，相簿可由下一次重試完成", () => withDatabaseMock(async (db) => {
  let copies = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/copyMessages")) { copies++; return telegramResponse([{ message_id: 700 }]); }
    if (String(url).endsWith("/createForumTopic")) return telegramResponse({ message_thread_id: 72 });
    return telegramResponse({ message_id: 701 });
  };
  injectWriteFailure(db, (sql) => /UPDATE media_groups SET state = \?/.test(sql));
  const message = userMessage(10, { text: undefined, media_group_id: "recover-init", photo: [{}] });
  const env = auditEnv(db);
  assert.equal((await worker.fetch(auditRequest(7001, message), env)).status, 500);
  assert.equal((await worker.fetch(auditRequest(7001, message), env)).status, 200);
  assert.equal(copies, 1);
  assert.equal((await db.prepare("SELECT state FROM media_groups").first()).state, "done");
}));

test("第一則訊息為相簿時，Topic 和身分卡仍使用正確 User ID", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 72 });
    if (method === "copyMessages") return telegramResponse([{ message_id: 700 }]);
    return telegramResponse({ message_id: 701 });
  };
  await processUpdate({ message: userMessage(10, { text: undefined, media_group_id: "identity", photo: [{}] }) }, auditEnv(db));
  assert.match(calls.find((call) => call.method === "createForumTopic").payload.name, /· 2$/);
  assert.match(calls.find((call) => call.method === "sendMessage").payload.text, /<code>2<\/code>/);
}));

test("清除確認後，先前仍在轉送的訊息不能重建對照", () => withDatabaseMock(async (db) => {
  let releaseCopy, enteredCopy;
  const entered = new Promise((resolve) => { enteredCopy = resolve; });
  const deleted = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    if (method === "copyMessage") {
      enteredCopy();
      await new Promise((resolve) => { releaseCopy = resolve; });
      return telegramResponse({ message_id: 700 });
    }
    if (method === "deleteMessages") deleted.push(...JSON.parse(init.body).message_ids);
    return telegramResponse({ message_id: 701 });
  };
  const env = auditEnv(db, false);
  const inflight = processUpdate({ message: userMessage(10) }, env);
  await entered;
  await eraseAuditUser(db, 11);
  releaseCopy(); await inflight;
  assert.equal((await db.prepare("SELECT COUNT(*) AS total FROM message_map").first()).total, 0);
  assert.deepEqual(deleted, [700]);
  assert.equal((await db.prepare("SELECT erased FROM users").first()).erased, 1);
}));

test("清除前尚未開始處理的舊訊息不能重建個人資料", () => withDatabaseMock(async (db) => {
  globalThis.fetch = async () => telegramResponse({ message_id: 700 });
  const env = auditEnv(db, false);
  await eraseAuditUser(db, 30);
  await processUpdate({ message: userMessage(29) }, env);
  const user = await db.prepare("SELECT * FROM users").first();
  assert.equal(user.erased, 1);
  assert.equal(user.first_name, "");
  assert.equal((await db.prepare("SELECT COUNT(*) AS total FROM message_map").first()).total, 0);
}));

test("已接受的訊息重試不會被較新訊息的節流額度誤攔", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  let now = 1800000000000, fail = true;
  Date.now = () => now;
  const copies = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/copyMessage")) {
      copies.push(JSON.parse(init.body).message_id);
      if (fail) { fail = false; return telegramResponse(false, 503); }
    }
    return telegramResponse({ message_id: 700 + copies.length });
  };
  const env = auditEnv(db);
  assert.equal((await worker.fetch(auditRequest(7003, userMessage(40)), env)).status, 500);
  now += 2000;
  await worker.fetch(auditRequest(7004, userMessage(41)), env);
  assert.equal((await worker.fetch(auditRequest(7003, userMessage(40)), env)).status, 200);
  assert.deepEqual(copies, [40, 41, 40]);
  assert.ok(await db.prepare("SELECT 1 FROM message_map WHERE source_message_id=40").first());
}));

test("保存對照暫時失敗時只重試 D1，不重新轉送", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  let copies = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/copyMessage")) copies++;
    return telegramResponse({ message_id: 700 });
  };
  injectWriteFailure(db, (sql) => /INSERT OR REPLACE INTO message_map/.test(sql));
  assert.equal((await worker.fetch(auditRequest(7005, userMessage(50)), auditEnv(db))).status, 200);
  assert.equal(copies, 1);
  assert.ok(await db.prepare("SELECT 1 FROM message_map WHERE source_message_id=50").first());
}));

test("對照連續失敗會先撤回副本，下一次重試只留一則訊息", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  let copies = 0;
  const removed = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/copyMessage")) return telegramResponse({ message_id: 700 + ++copies });
    if (String(url).endsWith("/deleteMessages")) removed.push(...JSON.parse(init.body).message_ids);
    return telegramResponse(true);
  };
  injectWriteFailure(db, (sql) => /INSERT OR REPLACE INTO message_map/.test(sql), 3);
  const env = auditEnv(db), request = () => auditRequest(7006, userMessage(51));
  assert.equal((await worker.fetch(request(), env)).status, 500);
  assert.equal((await worker.fetch(request(), env)).status, 200);
  assert.equal(copies, 2);
  assert.deepEqual(removed, [701]);
  assert.equal((await db.prepare("SELECT target_message_id FROM message_map").first()).target_message_id, 702);
}));

test("相簿已保存對照後狀態寫入失敗，不會整組重送", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  let copies = 0;
  globalThis.fetch = async (url) => {
    if (String(url).endsWith("/copyMessages")) { copies++; return telegramResponse([{ message_id: 700 }]); }
    return telegramResponse({ message_id: 701 });
  };
  injectWriteFailure(db, (sql) => /UPDATE media_groups SET state = 'done'/.test(sql));
  const env = auditEnv(db), message = userMessage(60, { text: undefined, media_group_id: "recover-done", photo: [{}] });
  assert.equal((await worker.fetch(auditRequest(7007, message), env)).status, 500);
  assert.equal((await worker.fetch(auditRequest(7007, message), env)).status, 200);
  assert.equal(copies, 1);
}));

test("狀態摘要會顯示處理中及逾期租約", () => withDatabaseMock(async (db) => {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(`INSERT INTO processed_updates(update_id,processed_at,status,attempts,updated_at)
    VALUES (7008,?,'processing',1,?)`).bind(now - 120, now - 120).run();
  let text;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/getWebhookInfo")) return telegramResponse({ pending_update_count: 0 });
    text = JSON.parse(init.body).text || text; return telegramResponse(true);
  };
  await processUpdate({ callback_query: adminTap("m:status") }, auditEnv(db));
  assert.match(text, /處理中：1/);
  assert.match(text, /處理逾時（計入處理中）：1/);
}));

test("三語身分卡、管理資料、狀態及 ID 提示使用一致標點", async () => {
  for (const language of ["zh", "ja", "en"]) {
    await withDatabaseMock(async (db) => {
      const calls = [];
      globalThis.fetch = async (url, init) => {
        const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
        calls.push({ method, payload });
        if (method === "getWebhookInfo") return telegramResponse({ pending_update_count: 3 });
        return telegramResponse({ message_id: 1000 + calls.length });
      };
      const env = { ...auditEnv(db, false), BOT_LANGUAGE: language };
      const separator = t(language, "fieldSeparator");
      await processUpdate({ message: userMessage(200, { text: "test" }) }, env);
      const header = calls.find((call) => call.method === "sendMessage").payload;
      assert.ok(header.text.includes(`User ID${separator}<code>2</code>`));
      assert.equal(header.parse_mode, "HTML");
      const mapping = await db.prepare("SELECT target_message_id FROM message_map WHERE source_message_id = 200").first();
      const admin = (id, text, extra = {}) => ({ message_id: id, text,
        chat: { id: 1, type: "private" }, from: { id: 1, is_bot: false }, ...extra });
      await processUpdate({ message: admin(201, "/start", {
        reply_to_message: { message_id: mapping.target_message_id }
      }) }, env);
      const details = calls.at(-1).payload.text;
      assert.ok(details.includes(`User ID${separator}<code>2</code>`));
      assert.ok(details.includes(`${t(language, "status")}${separator}${t(language, "normalStatus")}`));
      await processUpdate({ callback_query: adminTap("m:status") }, env);
      const status = calls.filter((call) => call.method === "editMessageText").at(-1).payload.text;
      assert.ok(status.startsWith(t(language, "adminStatus") + "\n\n"));
      for (const key of ["statusDone", "statusProcessing", "statusStalled", "statusFailed", "statusDiscarded"]) {
        assert.ok(status.includes(`${t(language, key)}${separator}0`));
      }
      assert.ok(status.includes(`${t(language, "statusPending")}${separator}3`));
      await processUpdate({ message: admin(204, "/start", {
        chat: { id: -1001, type: "supergroup", is_forum: true }
      }) }, env);
      assert.equal(calls.at(-1).payload.text, `${t(language, "groupId")}${separator}<code>-1001</code>`);
      if (language === "en") {
        assert.doesNotMatch(header.text, /：/);
        assert.doesNotMatch(details, /：/);
        assert.doesNotMatch(status, /：/);
      }
    });
  }
});

test("發給其他 Bot 的指令不回應，給自己的後綴會顯示使用者卡片", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const cards = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/sendMessage")) cards.push(JSON.parse(init.body));
    return telegramResponse(String(url).endsWith("/getMe") ? { username: "ThisRelayBot" } : true);
  };
  const env = { ...auditEnv(db), BOT_TOKEN: "test-command-token" };
  const message = { message_id: 80, chat: { id: -1001, type: "supergroup", is_forum: true },
    from: { id: 1, is_bot: false }, message_thread_id: 72, text: "/start@AnotherBot" };
  await processUpdate({ message }, env);
  await processUpdate({ message: { ...message, text: "/start@AnotherBot!" } }, env);
  assert.equal(cards.length, 0);
  await processUpdate({ message: { ...message, text: "/start@ThisRelayBot" } }, env);
  assert.deepEqual(buttonData(cards[0]), ["u:ask:2", "u:close:2"]);
  assert.equal((await db.prepare("SELECT blocked FROM users").first()).blocked, 0);
}));

test("清空或移除媒體 caption 都會同步空字串", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  db.database.exec("INSERT INTO message_map VALUES ('2',90,'-1001',700,'2',1)");
  const captions = [];
  globalThis.fetch = async (url, init) => {
    assert.ok(String(url).endsWith("/editMessageCaption"));
    captions.push(JSON.parse(init.body).caption); return telegramResponse(true);
  };
  for (const caption of ["", undefined]) await processUpdate({ edited_message: userMessage(90,
    { text: undefined, caption, photo: [{}] }) }, auditEnv(db));
  assert.deepEqual(captions, ["", ""]);
}));

test("Telegram 逾時限制涵蓋 HTTP 回應本文", () => withDatabaseMock(async (db) => {
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (callback, delay, ...args) => realTimeout(callback, delay === 15000 ? 10 : delay, ...args);
  let signal;
  globalThis.fetch = async (_url, init) => {
    signal = init.signal;
    return { ok: true, status: 200, json: () => new Promise((_resolve, reject) => {
      signal.addEventListener("abort", () => reject(new Error("body aborted")), { once: true });
    }) };
  };
  await assert.rejects(processUpdate({ message: userMessage(100, { text: "/start" }) }, auditEnv(db)), /回應讀取失敗/);
  assert.equal(signal.aborted, true);
}));

test("第五次工作租約仍有效時，重複更新不得提前放棄", () => withDatabaseMock(async (db) => {
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(`INSERT INTO processed_updates(update_id,processed_at,status,attempts,updated_at,lease_token)
    VALUES (7009,?,'processing',5,?,'active')`).bind(now, now).run();
  assert.equal((await worker.fetch(auditRequest(7009, userMessage(110)), auditEnv(db))).status, 500);
  assert.equal((await db.prepare("SELECT status FROM processed_updates").first()).status, "processing");
}));

test("七天後清理非封鎖清除控制紀錄，保留封鎖紀錄與重新建立的資料", () => withDatabaseMock(async (db) => {
  const old = Math.floor(Date.now() / 1000) - 8 * 86400;
  await db.prepare(`INSERT INTO users(user_id,blocked,erased,forgotten_at,created_at,updated_at)
    VALUES ('2',0,1,?,?,?),('3',1,1,?,?,?),('4',0,0,?,?,?)`)
    .bind(old, old, old, old, old, old, old, old, old).run();
  await db.prepare("UPDATE users SET captcha_verified=1 WHERE user_id='4'").run();
  globalThis.fetch = async () => telegramResponse(true);
  const work = [];
  await worker.scheduled({}, auditEnv(db), { waitUntil(promise) { work.push(promise); } });
  await Promise.all(work);
  assert.equal(await db.prepare("SELECT * FROM users WHERE user_id='2'").first(), null);
  assert.ok(await db.prepare("SELECT * FROM users WHERE user_id='3'").first());
  assert.ok(await db.prepare("SELECT * FROM users WHERE user_id='4'").first());
}));

test("失去更新租約的舊工作會撤回自己的副本，不能覆寫新對照", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  let now = 1800000000000, copies = 0, releaseCopy, enteredCopy;
  Date.now = () => now;
  const entered = new Promise((resolve) => { enteredCopy = resolve; });
  const removed = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/copyMessage")) {
      const id = 700 + ++copies;
      if (copies === 1) { enteredCopy(); await new Promise((resolve) => { releaseCopy = resolve; }); }
      return telegramResponse({ message_id: id });
    }
    if (String(url).endsWith("/deleteMessages")) removed.push(...JSON.parse(init.body).message_ids);
    return telegramResponse(true);
  };
  const env = auditEnv(db), request = () => auditRequest(7010, userMessage(120));
  const old = worker.fetch(request(), env);
  await entered;
  now += 61000;
  assert.equal((await worker.fetch(request(), env)).status, 200);
  releaseCopy();
  assert.equal((await old).status, 200);
  assert.deepEqual(removed, [701]);
  assert.equal((await db.prepare("SELECT target_message_id FROM message_map").first()).target_message_id, 702);
  assert.equal((await db.prepare("SELECT status FROM processed_updates").first()).status, "done");
}));

test("失去相簿租約的舊工作不能覆寫接手者的對照或狀態", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const realNow = Date.now;
  let offset = 0, copies = 0, releaseCopy, enteredCopy;
  Date.now = () => realNow() + offset;
  const entered = new Promise((resolve) => { enteredCopy = resolve; });
  const removed = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/copyMessages")) {
      const messageIds = JSON.parse(init.body).message_ids;
      const first = ++copies === 1;
      if (first) { enteredCopy(); await new Promise((resolve) => { releaseCopy = resolve; }); }
      return telegramResponse(messageIds.map((_id, index) => ({ message_id: first ? 701 : 702 + index })));
    }
    if (String(url).endsWith("/deleteMessages")) removed.push(...JSON.parse(init.body).message_ids);
    return telegramResponse(true);
  };
  const env = auditEnv(db);
  const photo = (id) => userMessage(id, { text: undefined, media_group_id: "reclaimed-album", photo: [{}] });
  const old = worker.fetch(auditRequest(7012, photo(130)), env);
  await entered;
  offset += 61000;
  assert.equal((await worker.fetch(auditRequest(7013, photo(131)), env)).status, 200);
  releaseCopy(); await old;
  assert.deepEqual(removed, [701]);
  const mappings = (await db.prepare("SELECT target_message_id FROM message_map ORDER BY source_message_id").all()).results;
  assert.deepEqual(mappings.map((row) => row.target_message_id), [702, 703]);
  assert.equal((await db.prepare("SELECT state FROM media_groups").first()).state, "done");
}));

test("撤回失敗時告知發送者並停止同一更新自動重送", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  let copies = 0, notice;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/copyMessage")) { copies++; return telegramResponse({ message_id: 700 }); }
    if (String(url).endsWith("/deleteMessages")) return telegramResponse(false, 403);
    notice = JSON.parse(init.body).text; return telegramResponse(true);
  };
  injectWriteFailure(db, (sql) => /INSERT OR REPLACE INTO message_map/.test(sql), 3);
  const env = auditEnv(db), request = () => auditRequest(7011, userMessage(121));
  const result = await worker.fetch(request(), env);
  assert.equal((await result.json()).discarded, true);
  await worker.fetch(request(), env);
  assert.equal(copies, 1);
  assert.match(notice, /停止自動重送/);
}));

test("ready 拒絕缺少新 migration 的 D1，套用後恢復", async () => {
  const db = new TestD1(5);
  try {
    const request = () => new Request("https://example.com/ready");
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0006_verification_pending_message.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0007_user_language.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0008_keyword_blocklist.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0009_block_notice.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0010_group_fallback.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0011_keyword_exemption.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0012_spam_filters.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0013_ai_keywords.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0014_input_prompts.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0015_block_reply_switch.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0016_custom_settings.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0018_blocked_messages.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0019_menu_messages.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0020_message_deletions.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 503);
    db.database.exec(readFileSync(new URL("../migrations/0021_account_checks.sql", import.meta.url), "utf8"));
    assert.equal((await worker.fetch(request(), auditEnv(db))).status, 200);
  } finally { db.close(); }
});

test("管理者 /start 更新使用者選單，管理指令仍只對本人可見", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse(true);
  };
  await processUpdate({ message: {
    message_id: 1, chat: { id: 1, type: "private" },
    from: { id: 1, is_bot: false }, text: "/start"
  } }, { BOT_TOKEN: "test-token", ADMIN_USER_ID: "1", ADMIN_GROUP_ID: "-1001", BOT_DB: db });
  const menus = calls.filter((call) => call.method === "setMyCommands");
  assert.equal(menus.length, 3);
  assert.deepEqual(menus[0].payload.scope, { type: "chat", chat_id: "1" });
  assert.deepEqual(menus[0].payload.commands.map((item) => item.command), ["start"]);
  assert.deepEqual(menus[1].payload.scope, { type: "chat_member", chat_id: "-1001", user_id: 1 });
  assert.deepEqual(menus[1].payload.commands.map((item) => item.command),
    ["start"]);
  assert.deepEqual(menus[2].payload.scope, { type: "all_private_chats" });
  assert.deepEqual(menus[2].payload.commands.map((item) => item.command), ["start"]);
  calls.length = 0;
  await processUpdate({ message: {
    message_id: 2, chat: { id: 1, type: "private" },
    from: { id: 1, is_bot: false }, text: "/start"
  } }, { BOT_TOKEN: "test-token", ADMIN_USER_ID: "1", BOT_DB: db });
  assert.deepEqual(calls.find((call) => call.method === "setMyCommands").payload.commands
    .map((item) => item.command), ["start"]);
}));

test("管理者 /status 顯示近 24 小時更新與 Webhook 待處理數", () => withDatabaseMock(async (db) => {
  const calls = [];
  const now = Math.floor(Date.now() / 1000);
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    return telegramResponse(method === "getWebhookInfo" ? { pending_update_count: 3 } : true);
  };
  await db.prepare(`INSERT INTO processed_updates(update_id, processed_at, status, attempts, updated_at)
    VALUES (1, ?, 'done', 1, ?), (2, ?, 'failed', 2, ?), (3, ?, 'discarded', 5, ?),
      (4, ?, 'done', 1, ?)`)
    .bind(now, now, now, now, now, now, now - 2 * 86400, now - 2 * 86400).run();
  const env = { BOT_TOKEN: "test-token", ADMIN_USER_ID: "1", BOT_DB: db };
  await processUpdate({ callback_query: adminTap("m:status") }, env);
  const text = calls.find((call) => call.method === "editMessageText").payload.text;
  assert.match(text, /已完成：1/);
  assert.match(text, /等待重試：1/);
  assert.match(text, /停止重試：1/);
  assert.match(text, /待處理：3/);
  await processUpdate({ callback_query: groupTap("m:status", { from: { id: 99, is_bot: false } }) }, { ...env, ADMIN_GROUP_ID: "-1001" });
  assert.equal(calls.filter((call) => call.method === "getWebhookInfo").length, 1);
  await processUpdate({ callback_query: groupTap("m:status") }, { ...env, ADMIN_GROUP_ID: "-1001" });
  assert.equal(calls.filter((call) => call.method === "getWebhookInfo").length, 2);
}));

test("使用者歡迎訊息依部署語言，不依 Telegram 使用者語言", () => withDatabaseMock(async (db) => {
  const sent = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/sendMessage")) sent.push(JSON.parse(init.body).text);
    return telegramResponse({ message_id: sent.length });
  };
  for (const language of ["ja", "en"]) {
    await processUpdate({ message: userMessage(sent.length + 1, {
      text: "/start",
      from: { id: 2, is_bot: false, language_code: "zh" }
    }) }, { BOT_TOKEN: "test-token", ADMIN_USER_ID: "1", BOT_LANGUAGE: language, BOT_DB: db });
  }
  assert.equal(sent[0], t("ja", "welcome"));
  assert.equal(sent[1], t("en", "welcome"));
  await processUpdate({ message: userMessage(3, { text: "/start" }) }, {
    BOT_TOKEN: "test-token", ADMIN_USER_ID: "1", BOT_LANGUAGE: "en",
    WELCOME_MESSAGE: "Custom greeting", BOT_DB: db
  });
  assert.equal(sent[2], "Custom greeting");
}));

test("封鎖與無法轉送提示可由部署設定覆蓋", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 77 });
    if (method === "copyMessage") return telegramResponse(false, 400);
    return telegramResponse({ message_id: calls.length + 100 });
  };
  const env = {
    BOT_TOKEN: "test-token", ADMIN_USER_ID: "1", ADMIN_GROUP_ID: "-1001",
    BLOCKED_MESSAGE: "Contact support", UNSUPPORTED_MESSAGE: "Use plain text",
    BOT_DB: db
  };
  await db.prepare("INSERT INTO users(user_id, blocked, created_at, updated_at) VALUES ('2', 1, 0, 0)").run();
  await processUpdate({ message: userMessage(1, { text: "blocked" }) }, env);
  assert.ok(calls.some((call) => call.payload.text === "Contact support"));
  await db.prepare("UPDATE users SET blocked = 0 WHERE user_id = '2'").run();
  await assert.rejects(processUpdate({ message: userMessage(2, { text: "unsupported" }) }, env));
  assert.ok(calls.some((call) => call.payload.text === "Use plain text"));
}));

test("相簿聚合後只呼叫一次 copyMessages 並保存每則映射", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 77 });
    if (method === "copyMessages") {
      return telegramResponse(payload.message_ids.map((id, index) => ({ message_id: 100 + index })));
    }
    return telegramResponse({ message_id: 50 });
  };

  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "2",
    BOT_DB: db
  };
  await Promise.all([
    processUpdate({ message: userMessage(10, { media_group_id: "album-1", photo: [{}] }) }, env),
    processUpdate({ message: userMessage(11, { media_group_id: "album-1", photo: [{}] }) }, env)
  ]);
  const albumCalls = calls.filter((call) => call.method === "copyMessages");
  assert.equal(albumCalls.length, 1);
  assert.deepEqual(albumCalls[0].payload.message_ids, [10, 11]);
  assert.equal(albumCalls[0].payload.message_thread_id, 77);
  assert.equal(calls.filter((call) => call.method === "createForumTopic").length, 1);
  const mapped = await db.prepare("SELECT COUNT(*) AS count FROM message_map").first();
  assert.equal(mapped.count, 2);
}));

test("逾期的相簿處理 lease 可由重試接手", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 77 });
    if (method === "copyMessages") {
      return telegramResponse(payload.message_ids.map(() => ({ message_id: 501 })));
    }
    return telegramResponse({ message_id: 50 });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    BOT_DB: db
  };
  const now = Math.floor(Date.now() / 1000);
  await db.prepare("INSERT INTO users(user_id, first_name, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .bind("2", "測試者", now, now).run();
  await db.prepare(`
    INSERT INTO media_groups(source_chat_id, media_group_id, user_id, direction, state,
      updated_at_ms, lease_until_ms, created_at)
    VALUES (?, ?, ?, 'user_to_admin', 'processing', ?, ?, ?)
  `).bind("2", "expired-album", "2", Date.now() - 10_000, Date.now() - 1_000, now).run();
  await db.prepare(`
    INSERT INTO media_group_messages(source_chat_id, media_group_id, message_id, created_at)
    VALUES (?, ?, ?, ?)
  `).bind("2", "expired-album", 120, now).run();

  await processUpdate({ message: userMessage(120, { media_group_id: "expired-album", photo: [{}] }) }, env);

  assert.equal(calls.filter((call) => call.method === "copyMessages").length, 1);
  assert.equal((await db.prepare("SELECT state FROM media_groups WHERE media_group_id = ?")
    .bind("expired-album").first()).state, "done");
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM message_map").first()).count, 1);
}));

test("同使用者併發訊息只建立一個 Topic", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    if (method === "createForumTopic") {
      await new Promise((resolve) => setTimeout(resolve, 40));
      return telegramResponse({ message_thread_id: 88 });
    }
    return telegramResponse({ message_id: calls.length + 100 });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "0",
    BOT_DB: db
  };
  await Promise.all([
    processUpdate({ message: userMessage(20, { text: "一" }) }, env),
    processUpdate({ message: userMessage(21, { text: "二" }) }, env)
  ]);
  assert.equal(calls.filter((call) => call.method === "createForumTopic").length, 1);
  assert.equal(calls.filter((call) => call.method === "copyMessage").length, 2);
  const user = await db.prepare("SELECT topic_id FROM users WHERE user_id = '2'").first();
  assert.equal(user.topic_id, 88);
}));

test("原子節流會拒絕同秒的第二則一般訊息", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 99 });
    return telegramResponse({ message_id: calls.length + 200 });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "2",
    RATE_LIMIT_MESSAGE: "Please wait",
    BOT_DB: db
  };
  await Promise.all([
    processUpdate({ message: userMessage(30, { text: "第一則" }) }, env),
    processUpdate({ message: userMessage(31, { text: "第二則" }) }, env)
  ]);
  assert.equal(calls.filter((call) => call.method === "copyMessage").length, 1);
  assert.equal(calls.filter((call) => call.payload.text === "Please wait").length, 1);
}));

test("永久 Telegram 錯誤會記錄 discarded 並停止重試", () => withDatabaseMock(async (db) => {
  globalThis.fetch = async () => telegramResponse(false, 400);
  const update = {
    update_id: 4001,
    message: {
      message_id: 1,
      chat: { id: 1, type: "private" },
      from: { id: 1, is_bot: false },
      text: "/start"
    }
  };
  const response = await worker.fetch(new Request("https://example.test/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": "valid-secret"
    },
    body: JSON.stringify(update)
  }), {
    BOT_TOKEN: "test-token",
    WEBHOOK_SECRET: "valid-secret",
    ADMIN_USER_ID: "1",
    BOT_DB: db
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, discarded: true });
  const stored = await db.prepare(
    "SELECT status, attempts FROM processed_updates WHERE update_id = 4001"
  ).first();
  assert.equal(stored.status, "discarded");
  assert.equal(stored.attempts, 1);
}));

test("暫時 Telegram 錯誤會記錄 failed 並允許後續重試", () => withDatabaseMock(async (db) => {
  let telegramStatus = 500;
  globalThis.fetch = async () => telegramResponse(
    telegramStatus === 200 ? { message_id: 1 } : false,
    telegramStatus
  );
  const update = {
    update_id: 5001,
    message: {
      message_id: 1,
      chat: { id: 1, type: "private" },
      from: { id: 1, is_bot: false },
      text: "/start"
    }
  };
  const env = {
    BOT_TOKEN: "test-token",
    WEBHOOK_SECRET: "valid-secret",
    ADMIN_USER_ID: "1",
    BOT_DB: db
  };
  const request = () => new Request("https://example.test/webhook", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "X-Telegram-Bot-Api-Secret-Token": "valid-secret"
    },
    body: JSON.stringify(update)
  });
  const failedResponse = await worker.fetch(request(), env);
  assert.equal(failedResponse.status, 500);
  assert.equal((await db.prepare(
    "SELECT status FROM processed_updates WHERE update_id = 5001"
  ).first()).status, "failed");

  telegramStatus = 200;
  const retryResponse = await worker.fetch(request(), env);
  assert.equal(retryResponse.status, 200);
  const stored = await db.prepare(
    "SELECT status, attempts FROM processed_updates WHERE update_id = 5001"
  ).first();
  assert.equal(stored.status, "done");
  assert.equal(stored.attempts, 2);
}));

test("Telegram 429 會回傳有上限的 Retry-After", () => withDatabaseMock(async (db) => {
  globalThis.fetch = async () => new Response(JSON.stringify({
    ok: false,
    error_code: 429,
    description: "Too Many Requests",
    parameters: { retry_after: 7200 }
  }), {
    status: 429,
    headers: { "content-type": "application/json" }
  });
  const update = {
    update_id: 5002,
    message: userMessage(2, { text: "/start" })
  };
  const response = await worker.fetch(new Request("https://example.test/webhook", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": "valid-secret" },
    body: JSON.stringify(update)
  }), {
    BOT_TOKEN: "test-token",
    WEBHOOK_SECRET: "valid-secret",
    ADMIN_USER_ID: "1",
    BOT_DB: db
  });
  assert.equal(response.status, 500);
  assert.equal(response.headers.get("retry-after"), "3600");
}));

test("話題內任何指令只顯示使用者卡片，不會誤傳給使用者", () => withDatabaseMock(async (db) => {
  await db.prepare(`
    INSERT INTO users(user_id, first_name, topic_id, created_at, updated_at)
    VALUES ('2', '測試者', 77, 1, 1)
  `).run();
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse({ message_id: 1 });
  };
  await processUpdate({
    message: {
      message_id: 70,
      message_thread_id: 77,
      is_topic_message: true,
      chat: { id: -1001, type: "supergroup", is_forum: true },
      from: { id: 1, is_bot: false },
      text: "/blok"
    }
  }, { BOT_TOKEN: "test-token", ADMIN_USER_ID: "1", ADMIN_GROUP_ID: "-1001", BOT_DB: db });
  assert.equal(calls.some((call) => call.method === "copyMessage"), false);
  assert.deepEqual(buttonData(calls.at(-1).payload), ["u:ask:2", "u:close:2"]);
}));

test("管理者私訊模式會沿用最近對話，不重複產生身分標頭", () => withDatabaseMock(async (db) => {
  const calls = [];
  let nextMessageId = 100;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    const result = { message_id: nextMessageId++ };
    calls.push({ method, payload, result });
    return telegramResponse(result);
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    MESSAGE_INTERVAL_SECONDS: "0",
    BOT_DB: db
  };
  await processUpdate({ message: userMessage(80, { text: "第一則" }) }, env);
  await processUpdate({ message: userMessage(81, { text: "第二則" }) }, env);
  const headerCalls = calls.filter((call) => call.method === "sendMessage");
  const copyCalls = calls.filter((call) => call.method === "copyMessage");
  assert.equal(headerCalls.length, 1);
  assert.equal(copyCalls.length, 2);
  assert.equal(copyCalls[1].payload.reply_parameters.message_id, copyCalls[0].result.message_id);
}));

test("相簿處理期間晚到的項目會改為單則補送", () => withDatabaseMock(async (db) => {
  const calls = [];
  let releaseAlbum;
  let markAlbumStarted;
  const albumStarted = new Promise((resolve) => { markAlbumStarted = resolve; });
  const albumRelease = new Promise((resolve) => { releaseAlbum = resolve; });
  let nextMessageId = 500;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 77 });
    if (method === "copyMessages") {
      markAlbumStarted();
      await albumRelease;
      return telegramResponse(payload.message_ids.map(() => ({ message_id: nextMessageId++ })));
    }
    return telegramResponse({ message_id: nextMessageId++ });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "0",
    BOT_DB: db
  };
  const firstBatch = Promise.all([
    processUpdate({ message: userMessage(90, { media_group_id: "late-album", photo: [{}] }) }, env),
    processUpdate({ message: userMessage(91, { media_group_id: "late-album", photo: [{}] }) }, env)
  ]);
  await albumStarted;
  const lateMessage = processUpdate({
    message: userMessage(92, { media_group_id: "late-album", photo: [{}] })
  }, env);
  releaseAlbum();
  await Promise.all([firstBatch, lateMessage]);
  assert.equal(calls.filter((call) => call.method === "copyMessages").length, 1);
  assert.equal(calls.filter((call) => call.method === "copyMessage").length, 1);
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM message_map").first()).count, 3);
}));

test("相簿部分複製時會刪除已送出的孤立訊息", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 77 });
    if (method === "copyMessages") return telegramResponse([{ message_id: 700 }]);
    return telegramResponse(method === "deleteMessages" ? true : { message_id: 50 });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "0",
    BOT_DB: db
  };
  await assert.rejects(Promise.all([
    processUpdate({ message: userMessage(100, { media_group_id: "partial-album", photo: [{}] }) }, env),
    processUpdate({ message: userMessage(101, { media_group_id: "partial-album", photo: [{}] }) }, env)
  ]), /Telegram 未完整複製相簿/);
  const rollback = calls.find((call) => call.method === "deleteMessages");
  assert.deepEqual(rollback.payload.message_ids, [700]);
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM message_map").first()).count, 0);
}));

test("使用者指令不會消耗一般訊息節流額度", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 81 });
    return telegramResponse({ message_id: calls.length + 800 });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "60",
    BOT_DB: db
  };
  await processUpdate({ message: userMessage(110, { text: "/start" }) }, env);
  await processUpdate({ message: userMessage(111, { text: "緊接著的訊息" }) }, env);
  assert.equal(calls.filter((call) => call.method === "copyMessage").length, 1);
  assert.equal(calls.some((call) => call.payload.text === "訊息傳送過快，請稍後再試。"), false);
}));

test("可重試錯誤超過上限後會轉為 discarded", () => withDatabaseMock(async (db) => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return telegramResponse(false, 500);
  };
  const update = {
    update_id: 6001,
    message: userMessage(120, { text: "/start" })
  };
  const env = {
    BOT_TOKEN: "test-token",
    WEBHOOK_SECRET: "valid-secret",
    ADMIN_USER_ID: "1",
    BOT_DB: db
  };
  const request = () => new Request("https://example.test/webhook", {
    method: "POST",
    headers: { "X-Telegram-Bot-Api-Secret-Token": "valid-secret" },
    body: JSON.stringify(update)
  });
  for (let attempt = 0; attempt < 4; attempt += 1) {
    assert.equal((await worker.fetch(request(), env)).status, 500);
  }
  const exhausted = await worker.fetch(request(), env);
  assert.equal(exhausted.status, 200);
  assert.deepEqual(await exhausted.json(), { ok: true, discarded: true });
  assert.equal(calls, 6); // Five processing attempts, then one best-effort stop notice.
  assert.equal((await worker.fetch(request(), env)).status, 200);
  assert.equal(calls, 6);
  assert.equal((await db.prepare(
    "SELECT status FROM processed_updates WHERE update_id = 6001"
  ).first()).status, "discarded");
}));

test("編輯事件早於原訊息時會要求重試並在映射建立後同步", () => withDatabaseMock(async (db) => {
  const calls = [];
  let nextMessageId = 900;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 91 });
    return telegramResponse(method.startsWith("edit") ? true : { message_id: nextMessageId++ });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "0",
    BOT_DB: db
  };
  const edited = {
    edited_message: userMessage(130, { text: "編輯後", entities: [] })
  };
  // Before relay there is nothing to sync; the later copy already carries the edited content.
  await processUpdate(edited, env);
  assert.equal(calls.length, 0);
  await processUpdate({ message: userMessage(130, { text: "原訊息" }) }, env);
  await processUpdate(edited, env);
  const editCall = calls.find((call) => call.method === "editMessageText");
  assert.equal(editCall.payload.chat_id, "-1001");
  assert.equal(editCall.payload.text, "編輯後");
}));

test("Topic 資料卡暫時失敗後會沿用原 Topic 補送", () => withDatabaseMock(async (db) => {
  const calls = [];
  let cardAttempts = 0;
  let nextMessageId = 950;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    const payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (method === "createForumTopic") return telegramResponse({ message_thread_id: 92 });
    if (method === "sendMessage" && payload.message_thread_id === 92) {
      cardAttempts += 1;
      if (cardAttempts === 1) return telegramResponse(false, 500);
    }
    return telegramResponse({ message_id: nextMessageId++ });
  };
  const env = {
    BOT_TOKEN: "test-token",
    ADMIN_USER_ID: "1",
    ADMIN_GROUP_ID: "-1001",
    MESSAGE_INTERVAL_SECONDS: "0",
    BOT_DB: db
  };
  const update = { message: userMessage(140, { text: "需要補卡" }) };
  await assert.rejects(processUpdate(update, env), /mock failure/);
  await processUpdate(update, env);
  assert.equal(calls.filter((call) => call.method === "createForumTopic").length, 1);
  assert.equal(cardAttempts, 2);
  const user = await db.prepare(
    "SELECT topic_id, topic_card_message_id FROM users WHERE user_id = '2'"
  ).first();
  assert.equal(user.topic_id, 92);
  assert.ok(user.topic_card_message_id > 0);
}));

test("預設使用者選單按部署語言註冊，語言選項標示三語且管理指令不外洩", async () => {
  for (const language of ["zh", "ja", "en"]) {
    await withDatabaseMock(async (db) => {
      const calls = [];
      globalThis.fetch = async (url, init) => {
        calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
        return telegramResponse(true);
      };
      await processUpdate({ message: adminMessage(2010, "/start") },
        { ...auditEnv(db), BOT_LANGUAGE: language });
      const menus = calls.filter((call) => call.method === "setMyCommands");
      const userMenu = menus.find((call) => call.payload.scope.type === "all_private_chats");
      assert.deepEqual(userMenu.payload.commands, ["start"].map((command) => ({
        command, description: t(language, `userCommand_${command}`)
      })));
    });
  }
});

test("管理者未指定回覆或回覆過期對照時，明確提示未送出且不猜測使用者", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse(true);
  };
  const cases = [
    [false, adminMessage(2020, "未選擇回覆"), "replyRequired"],
    [false, adminMessage(2021, "過期對照", { reply_to_message: { message_id: 999 } }), "replyUnavailable"],
    [true, adminMessage(2023, "錯誤位置"), "topicRequired"],
    [true, adminMessage(2024, "群組一般訊息", {
      chat: { id: -1001, type: "supergroup", is_forum: true }
    }), "topicRequired"]
  ];
  for (const [topic, message, key] of cases) {
    calls.length = 0;
    await processUpdate({ message }, auditEnv(db, topic));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].method, "sendMessage");
    assert.equal(calls[0].payload.chat_id, message.chat.id);
    assert.equal(calls[0].payload.text, t("zh", key));
    assert.equal(calls[0].payload.reply_parameters.message_id, message.message_id);
  }
  assert.equal((await db.prepare("SELECT COUNT(*) AS total FROM message_map").first()).total, 0);
}));

test("清除後的舊話題回覆會提示失效，不重建個人資料或路由", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse(true);
  };
  await eraseAuditUser(db, 2030);
  calls.length = 0;
  await processUpdate({ message: adminMessage(2031, "舊話題回覆", {
    chat: { id: -1001, type: "supergroup", is_forum: true }, message_thread_id: 72
  }) }, auditEnv(db));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.text, t("zh", "replyUnavailable"));
  assert.equal(calls[0].payload.message_thread_id, 72);
  const user = await db.prepare("SELECT erased,topic_id,first_name FROM users WHERE user_id='2'").first();
  assert.deepEqual({ ...user }, { erased: 1, topic_id: null, first_name: "" });
}));

test("轉送重試耗盡只提示原發送者一次，不把不確定送達說成未送達", async () => {
  for (const topicReply of [false, true]) {
    await withDatabaseMock(async (db) => {
      seedAuditUser(db);
      const calls = [];
      globalThis.fetch = async (url, init) => {
        const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
        calls.push({ method, payload });
        return method === "copyMessage" ? telegramResponse(false, 503) : telegramResponse(true);
      };
      const message = topicReply ? adminMessage(2040, "回覆", {
        chat: { id: -1001, type: "supergroup", is_forum: true }, message_thread_id: 72
      }) : userMessage(2040, { text: "傳送" });
      const env = auditEnv(db);
      for (let attempt = 0; attempt < 5; attempt++) {
        const response = await worker.fetch(auditRequest(8001, message), env);
        assert.equal(response.status, attempt < 4 ? 500 : 200);
      }
      await worker.fetch(auditRequest(8001, message), env);
      assert.equal(calls.filter((call) => call.method === "copyMessage").length, 5);
      const notices = calls.filter((call) => call.method === "sendMessage");
      assert.equal(notices.length, 1);
      assert.equal(notices[0].payload.chat_id, message.chat.id);
      assert.equal(notices[0].payload.message_thread_id, message.message_thread_id);
      assert.equal(notices[0].payload.text, t("zh", "retryStopped"));
      assert.match(notices[0].payload.text, /先確認/);
      assert.doesNotMatch(notices[0].payload.text, /未送達/);
      assert.match((await db.prepare("SELECT last_error FROM processed_updates WHERE update_id=8001").first()).last_error, /^503 /);
    });
  }
});

test("失效的最後一次更新租約只發一次停止提示，忽略非管理者群組來源", () => withDatabaseMock(async (db) => {
  const now = Math.floor(Date.now() / 1000);
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse(true);
  };
  for (const [id, message] of [[8002, userMessage(2050, { text: "舊工作" })], [8003, {
    ...userMessage(2051, { text: "群組訊息" }), chat: { id: -1001, type: "supergroup", is_forum: true }
  }]]) {
    await db.prepare(`INSERT INTO processed_updates(update_id,processed_at,status,attempts,updated_at,lease_token)
      VALUES (?,?,'processing',5,?,'expired')`).bind(id, now - 120, now - 120).run();
    assert.equal((await worker.fetch(auditRequest(id, message), auditEnv(db))).status, 200);
    assert.equal((await worker.fetch(auditRequest(id, message), auditEnv(db))).status, 200);
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].payload.chat_id, 2);
}));

test("失去租約的舊工作不能重複發送新工作已處理的終止提示", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(`INSERT INTO processed_updates(update_id,processed_at,status,attempts,updated_at,lease_token)
    VALUES (8004,?,'failed',4,?,'old')`).bind(now, now).run();
  const calls = [];
  globalThis.fetch = async (url) => {
    const method = String(url).split("/").pop(); calls.push(method);
    await db.prepare("UPDATE processed_updates SET status='discarded',lease_token='new-worker' WHERE update_id=8004").run();
    return telegramResponse(false, 503);
  };
  assert.equal((await worker.fetch(auditRequest(8004, userMessage(2060, { text: "test" })), auditEnv(db))).status, 200);
  assert.deepEqual(calls, ["copyMessage"]);
}));

test("文字與相簿遇到關閉話題時沿用原話題，只有被刪除才另建", async () => {
  for (const album of [false, true]) {
    for (const deleted of [false, true]) {
      await withDatabaseMock(async (db) => {
        seedAuditUser(db);
        const calls = [];
        let copies = 0;
        globalThis.fetch = async (url, init) => {
          const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
          calls.push({ method, payload });
          if (method === "createForumTopic") return telegramResponse({ message_thread_id: 73 });
          if (method === "copyMessage" || method === "copyMessages") {
            if (++copies === 1) return telegramResponse(false, 400, deleted ? "message thread not found" : "TOPIC_CLOSED");
            return telegramResponse(album ? [{ message_id: 900 }] : { message_id: 900 });
          }
          return telegramResponse({ message_id: 901 });
        };
        const message = userMessage(2070, album
          ? { text: undefined, media_group_id: "recover-topic", photo: [{}] } : { text: "test" });
        await processUpdate({ message }, auditEnv(db));
        assert.equal(copies, 2);
        assert.equal(calls.filter((call) => call.method === "reopenForumTopic").length, deleted ? 0 : 1);
        assert.equal(calls.filter((call) => call.method === "createForumTopic").length, deleted ? 1 : 0);
        assert.equal((await db.prepare("SELECT topic_id FROM users WHERE user_id='2'").first()).topic_id, deleted ? 73 : 72);
        assert.equal((await db.prepare("SELECT COUNT(*) AS total FROM message_map").first()).total, 1);
      });
    }
  }
});

test("補送身分卡遇到關閉話題且被其他工作重開時，仍沿用原話題", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  await db.prepare("UPDATE users SET topic_card_message_id=NULL WHERE user_id='2'").run();
  const calls = [];
  let cards = 0;
  globalThis.fetch = async (url) => {
    const method = String(url).split("/").pop(); calls.push(method);
    if (method === "sendMessage" && ++cards === 1) return telegramResponse(false, 400, "TOPIC_CLOSED");
    if (method === "reopenForumTopic") return telegramResponse(false, 400, "TOPIC_NOT_MODIFIED");
    return telegramResponse({ message_id: 902 });
  };
  await processUpdate({ message: userMessage(2080, { text: "test" }) }, auditEnv(db));
  assert.equal(cards, 2);
  assert.equal(calls.filter((method) => method === "createForumTopic").length, 0);
  assert.equal((await db.prepare("SELECT topic_id FROM users WHERE user_id='2'").first()).topic_id, 72);
}));

test("話題重開前重新檢查清除與封鎖狀態，不為舊工作恢復路由", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const calls = [];
  globalThis.fetch = async (url) => {
    const method = String(url).split("/").pop(); calls.push(method);
    await db.prepare("UPDATE users SET blocked=1 WHERE user_id='2'").run();
    return telegramResponse(false, 400, "TOPIC_CLOSED");
  };
  await processUpdate({ message: userMessage(2090, { text: "test" }) }, auditEnv(db));
  assert.deepEqual(calls, ["copyMessage"]);
  assert.equal((await db.prepare("SELECT COUNT(*) AS total FROM message_map").first()).total, 0);
}));

test("處理狀態排除自身，從既有索引取得最近轉送及簡短失敗原因", async () => {
  for (const language of ["zh", "ja", "en"]) {
    await withDatabaseMock(async (db) => {
      seedAuditUser(db);
      const now = Math.floor(Date.now() / 1000), calls = [];
      await db.prepare("INSERT INTO message_map VALUES ('2',3000,'-1001',900,'2',?)").bind(now - 300).run();
      await db.prepare(`INSERT INTO processed_updates(update_id,processed_at,status,attempts,updated_at,last_error)
        VALUES (8100,?,'failed',1,?,'503 Telegram copyMessage error'),
          (8101,?,'discarded',5,?,'403 private detail bot123456:DO_NOT_DISPLAY'),
          (8102,?,'discarded',5,?,'old failure')`)
        .bind(now - 120, now - 120, now - 60, now - 60, now - 172800, now - 172800).run();
      globalThis.fetch = async (url, init) => {
        const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
        calls.push({ method, payload });
        return telegramResponse(method === "getWebhookInfo" ? { pending_update_count: 0 } : true);
      };
      const sql = [], prepare = db.prepare.bind(db);
      db.prepare = (query) => { sql.push(query); return prepare(query); };
      const response = await worker.fetch(callbackRequest(8103, adminTap("m:status")),
        { ...auditEnv(db), BOT_LANGUAGE: language });
      assert.equal(response.status, 200);
      const text = lastText(calls), separator = t(language, "fieldSeparator");
      assert.ok(text.includes(`${t(language, "statusProcessing")}${separator}0`));
      assert.ok(text.includes(`${t(language, "statusFailed")}${separator}1`));
      assert.ok(text.includes(`${t(language, "statusDiscarded")}${separator}1`));
      assert.ok(text.includes(t(language, "statusLastRelay")));
      assert.ok(text.includes(t(language, "failurePermission")));
      assert.doesNotMatch(text, /DO_NOT_DISPLAY|private detail|old failure/);
      const statusSql = sql.find((query) => /GROUP BY status/.test(query));
      const plan = await prepare("EXPLAIN QUERY PLAN " + statusSql)
        .bind(now - 60, now - 86400, 8103).all();
      assert.ok(plan.results.some((row) => /idx_processed_updates_status/.test(row.detail)));
      const relayPlan = await prepare("EXPLAIN QUERY PLAN SELECT MAX(created_at) AS latest_at FROM message_map").all();
      assert.ok(relayPlan.results.some((row) => /idx_message_map_created/.test(row.detail)));
    });
  }
});

test("無異常時處理狀態只做兩次唯讀查詢、一次取消等待輸入和一次選單計時，無轉送記錄時不誤報時間", () => withDatabaseMock(async (db) => {
  const sql = [], prepare = db.prepare.bind(db);
  db.prepare = (query) => { sql.push(query); return prepare(query); };
  let text;
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/getWebhookInfo")) return telegramResponse({ pending_update_count: 0 });
    text = JSON.parse(init.body).text || text; return telegramResponse(true);
  };
  await processUpdate({ callback_query: adminTap("m:status") }, auditEnv(db));
  assert.equal(sql.length, 4);
  assert.equal(sql.filter((query) => /^\s*SELECT/.test(query)).length, 2);
  assert.ok(text.includes(t("zh", "statusNoRelay")));
  assert.ok(text.includes(`${t("zh", "statusLastError")}：${t("zh", "statusNoError")}`));
}));

test("舊話題已關閉時，未送出提示改私訊管理者，不重新開啟失效話題", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
    calls.push({ method, payload });
    return String(payload.chat_id) === "-1001"
      ? telegramResponse(false, 400, "TOPIC_CLOSED") : telegramResponse(true);
  };
  await processUpdate({ message: adminMessage(2120, "舊話題回覆", {
    chat: { id: -1001, type: "supergroup", is_forum: true }, message_thread_id: 999
  }) }, auditEnv(db));
  assert.deepEqual(calls.map((call) => call.method), ["sendMessage", "sendMessage"]);
  assert.equal(calls[1].payload.chat_id, "1");
  assert.equal(calls[1].payload.text, t("zh", "replyUnavailable"));
  assert.equal(calls[1].payload.reply_parameters, undefined);
  assert.equal(calls[1].payload.message_thread_id, undefined);
}));

function recordCalls(calls) {
  let topicId = 80;
  return async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, payload: JSON.parse(init.body) });
    return telegramResponse(method === "createForumTopic" ? { message_thread_id: ++topicId }
      : method === "copyMessages" ? [{ message_id: 700 }] : { message_id: 700 });
  };
}

async function storedKeywords(db) {
  return JSON.parse((await db.prepare("SELECT blocked_keywords FROM bot_settings").first()).blocked_keywords);
}

test("管理者可一次輸入多個關鍵字，去重並可移除，設定跨請求保留", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ callback_query: adminTap("m:keywords") }, env);
  assert.equal(lastText(calls), t("zh", "keywordsEmpty") + "\n\n" + t("zh", "keywordsControls"));
  await processUpdate({ message: adminInput(11, "keywords_add", "加群, ＶＩＰ 福利 ,代 理,,") }, env);
  assert.deepEqual(await storedKeywords(db), ["加群", "VIP 福利", "代 理"]);
  assert.equal(lastText(calls), t("zh", "keywordsList").replace("{count}", 3)
    + "\n加群, VIP 福利, 代 理\n\n" + t("zh", "keywordsControls"));
  await processUpdate({ message: adminInput(12, "keywords_add", "vip  福利，新詞") }, env);
  assert.deepEqual(await storedKeywords(db), ["加群", "VIP 福利", "代 理", "新詞"]);
  await processUpdate({ message: adminInput(13, "keywords_del", "代 理, 不存在") }, env);
  assert.deepEqual(await storedKeywords(db), ["加群", "VIP 福利", "新詞"]);
  await processUpdate({ message: adminInput(14, "keywords_add", "長".repeat(31)) }, env);
  assert.ok(lastText(calls).startsWith("⚠️ " + t("zh", "keywordsLimit").replace("{max}", 500).replace("{length}", 30)));
  await processUpdate({ message: adminInput(15, "keywords_add", Array.from({ length: 498 }, (_, i) => `w${i}`).join(",")) }, env);
  assert.equal((await storedKeywords(db)).length, 3);
  assert.equal((await db.prepare("SELECT keywords_message_id FROM bot_settings").first()).keywords_message_id % 1000, 13);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM users").first()).n, 0);
}));

test("命中關鍵字不轉送、不回覆並自動封鎖；未命中照常轉送且無驗證", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "keywords_add", "加群,vip福利,ad") }, env);
  calls.length = 0;
  await processUpdate({ message: userMessage(20, { chat: { id: 3, type: "private" },
    from: { id: 3, is_bot: false, first_name: "正常" }, text: "你好，想詢問合作，my address 在這" }) }, env);
  assert.ok(calls.some((call) => call.method === "copyMessage"));
  calls.length = 0;
  for (const [id, extra] of [[30, { text: "限時ＶＩＰ福利點這裡" }], [31, { text: "還在嗎" }],
    [32, { photo: [{}], caption: "掃碼加​群" }]]) {
    await processUpdate({ message: userMessage(id, extra) }, env);
  }
  assert.deepEqual(calls.map((call) => [call.method, call.payload.chat_id, call.payload.message_thread_id]),
    [["sendMessage", "-1001", undefined]]);
  assert.ok(calls[0].payload.text.includes("<code>vip福利</code>"));
  calls.length = 0;
  const user = await db.prepare("SELECT * FROM users WHERE user_id = '2'").first();
  assert.equal(user.blocked, 1);
  assert.equal(user.topic_id, null);
  assert.equal(user.first_name, "測試者");
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM message_map WHERE user_id = '2'").first()).n, 0);
  Date.now = () => (user.blocked_notice_at + 3601) * 1000;
  await processUpdate({ message: userMessage(33, { text: "一小時後" }) }, env);
  assert.deepEqual(calls.map((call) => call.payload.text), [t("zh", "blockedNotice")]);
  await processUpdate({ message: adminMessage(60, "/unblock 2") }, env);
  await processUpdate({ message: userMessage(41, { text: "誤判後再聯絡" }) }, env);
  assert.equal(calls.at(-1).method, "copyMessage");
}));

test("已轉送訊息編輯成關鍵字時不同步並封鎖，通知只發一次", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "keywords_add", "加群") }, env);
  await processUpdate({ message: userMessage(20, { text: "正常內容" }) }, env);
  calls.length = 0;
  await processUpdate({ edited_message: userMessage(20, { text: "改成加群連結" }) }, env);
  await processUpdate({ edited_message: userMessage(20, { text: "再改一次加群" }) }, env);
  assert.deepEqual(calls.map((call) => [call.method, call.payload.chat_id, call.payload.message_thread_id]),
    [["deleteForumTopic", "-1001", 72], ["sendMessage", "-1001", undefined]]);
  assert.ok(calls[1].payload.text.includes(t("zh", "topicRemoved")));
  const user = await db.prepare("SELECT blocked, topic_id FROM users WHERE user_id = '2'").first();
  assert.deepEqual({ ...user }, { blocked: 1, topic_id: null });
}));

test("關鍵字名單每個暖 Worker 每分鐘最多讀一次，管理者修改立即生效", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  let now = 2_000_000_000_000;
  Date.now = () => now;
  const reads = [], prepare = db.prepare.bind(db);
  db.prepare = (sql) => { if (sql.includes("FROM bot_settings")) reads.push(sql); return prepare(sql); };
  for (const id of [10, 11, 12]) {
    now += 3000;
    await processUpdate({ message: userMessage(id, { text: `正常聯絡 ${id}` }) }, env);
  }
  assert.equal(reads.length, 1);
  await processUpdate({ message: adminInput(13, "keywords_add", "廣告詞") }, env);
  reads.length = 0;
  now += 3000;
  await processUpdate({ message: userMessage(14, { text: "這是廣告詞" }) }, env);
  assert.equal(reads.length, 0);
  assert.equal((await db.prepare("SELECT blocked FROM users WHERE user_id = '2'").first()).blocked, 1);
  now += 61_000;
  await processUpdate({ message: userMessage(15, { chat: { id: 3, type: "private" },
    from: { id: 3, is_bot: false }, text: "一分鐘後" }) }, env);
  assert.equal(reads.length, 1);
}));

test("舊輸入重試不覆蓋較新設定；General 與話題也能輸入，其他人、編輯、過期或轉送內容不算輸入", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db);
  let fail = true;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    if (fail) { fail = false; return telegramResponse(false, 500); }
    calls.push({ method: String(url).split("/").pop(), payload: JSON.parse(init.body) });
    return telegramResponse({ message_id: 700 });
  };
  const now = Math.floor(Date.now() / 1000);
  const send = (id, message) => worker.fetch(auditRequest(id, message), env);
  const group = { chat: { id: -1001, type: "supergroup", is_forum: true } };
  const old = () => send(9200, adminInput(10, "keywords_add", "舊詞"));
  assert.equal((await old()).status, 500);
  assert.equal((await send(9201, adminInput(11, "keywords_del", "舊詞"))).status, 200);
  assert.equal((await old()).status, 200);
  assert.deepEqual(await storedKeywords(db), []);
  await send(9202, { ...adminInput(20, "keywords_add", "用戶詞"), from: { id: 2, is_bot: false }, chat: { id: 2, type: "private" } });
  await send(9203, { ...adminInput(21, "keywords_add", "他人詞"), ...group, from: { id: 5, is_bot: false } });
  await processUpdate({ edited_message: adminInput(22, "keywords_add", "編輯詞") }, env);
  await processUpdate({ edited_message: adminInput(22, "keywords_add", "編輯詞") }, auditEnv(db, false));
  await send(9204, adminInput(23, "keywords_add", "過期詞", { date: now + 7200 }));
  assert.ok(lastText(calls).startsWith("⚠️ " + t("zh", "inputExpired")));
  // A reply to a relayed message goes to that user even while the bot waits for input.
  db.database.exec("INSERT INTO message_map VALUES ('2',90,'1',4999,'2',1)");
  await processUpdate({ message: adminInput(24, "keywords_add", "轉送詞", { reply_to_message: { message_id: 4999 } }) }, auditEnv(db, false));
  assert.deepEqual(await storedKeywords(db), []);
  await send(9205, adminInput(25, "keywords_add", undefined, { sticker: {} }));
  assert.ok(lastText(calls).startsWith("⚠️ " + t("zh", "inputTextOnly")));
  await send(9206, adminInput(26, "keywords_add", "/start"));
  assert.equal(lastText(calls), t("zh", "adminReadyTopic"));
  calls.length = 0;
  await send(9207, adminInput(3, "keywords_add", "群組詞", group));
  await send(9208, adminInput(4, "keywords_add", "話題詞", { ...group, message_thread_id: 77, is_topic_message: true }));
  assert.deepEqual(await storedKeywords(db), ["群組詞", "話題詞"]);
  assert.deepEqual(calls.filter((call) => call.method === "sendMessage").map((call) => [call.payload.chat_id, call.payload.message_thread_id]),
    [[-1001, undefined], [-1001, 77]]);
}));

test("三語管理選單只留 /start 入口，所有設定面板都能從按鈕到達並返回", async () => {
  for (const language of ["zh", "ja", "en"]) await withDatabaseMock(async (db) => {
    const env = { ...auditEnv(db), BOT_LANGUAGE: language }, calls = [];
    globalThis.fetch = recordCalls(calls);
    await processUpdate({ message: adminMessage(10, "/start") }, env);
    const menus = calls.filter((call) => call.method === "setMyCommands");
    assert.deepEqual(menus.slice(0, 2).map((call) => call.payload.scope), [{ type: "chat", chat_id: "1" }, { type: "chat_member", chat_id: "-1001", user_id: 1 }]);
    for (const call of menus) for (const item of call.payload.commands) {
      assert.ok(item.command === "start" && item.description && !item.description.startsWith("menu_"));
    }
    db.database.prepare("UPDATE bot_settings SET ai_keywords = ?").run(JSON.stringify([{ word: "收黑分", user: "9" }]));
    await processUpdate({ message: adminInput(11, "keywords_add", "詞") }, env);
    await processUpdate({ message: adminInput(12, "patterns_add", "x+") }, env);
    await processUpdate({ message: adminInput(13, "reply", "再見") }, env);
    // Walk every panel from the main one: each has to render, fit Telegram's limits and lead back.
    const pending = ["m:main"], seen = new Set();
    while (pending.length) {
      const data = pending.pop();
      if (seen.has(data)) continue;
      seen.add(data);
      await processUpdate({ callback_query: adminTap(data) }, env);
      const panel = calls.filter((call) => call.method === "editMessageText").at(-1).payload;
      assert.ok(panel.text && panel.text.length <= 4096, data);
      assert.doesNotMatch(panel.text, /[{}]|undefined/, data);
      const buttons = panel.reply_markup.inline_keyboard.flat();
      for (const item of buttons) {
        assert.ok(Buffer.byteLength(item.callback_data) <= 64 && !/[{}]|undefined/.test(item.text), item.text);
        if (item.callback_data.startsWith("m:")) pending.push(item.callback_data);
        if (item.callback_data.startsWith("i:")) {
          await processUpdate({ callback_query: adminTap(item.callback_data) }, env);
          const prompt = calls.filter((call) => call.method === "editMessageText").at(-1).payload;
          assert.equal(prompt.text, t(language, `ask_${item.callback_data.slice(2)}`));
          assert.equal(prompt.reply_markup.inline_keyboard[0][0].callback_data, data);
        }
      }
      if (data !== "m:main") assert.ok(panel.reply_markup.inline_keyboard.at(-1)[0].text.startsWith("↩️ "), data);
    }
    assert.deepEqual([...seen].sort(), ["ai", "blocked", "filters", "help", "interval", "keywords", "keywords_clear", "learned", "learned_clear", "main", "patterns_clear",
      "regex", "reply", "status", "types"].map((name) => `m:${name}`));
  });
});

test("設定列遺失時 ready 與文字轉送都暫停，不建立使用者資料", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db);
  let sends = 0;
  globalThis.fetch = async () => { sends++; return telegramResponse({ message_id: 700 }); };
  await db.prepare("DELETE FROM bot_settings").run();
  assert.equal((await worker.fetch(new Request("https://example.test/ready"), env)).status, 503);
  assert.equal((await worker.fetch(auditRequest(9202, userMessage(20, { text: "不應轉送" })), env)).status, 500);
  assert.equal(sends, 0);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM users").first()).n, 0);
}));

test("每日原有清理移除七天未曾轉送的資料，保留近期、曾轉送與封鎖者", () => withDatabaseMock(async (db) => {
  const now = Math.floor(Date.now() / 1000), old = now - 8 * 86400;
  db.database.exec(`INSERT INTO users(user_id,captcha_verified,blocked,created_at,updated_at) VALUES
    ('2',0,0,${old},${old}),('3',0,0,${now},${now}),('4',1,0,${old},${old}),('5',0,1,${old},${old})`);
  globalThis.fetch = async () => telegramResponse(true);
  const work = [];
  await worker.scheduled({}, auditEnv(db), { waitUntil(promise) { work.push(promise); } });
  await Promise.all(work);
  assert.deepEqual((await db.prepare("SELECT user_id FROM users ORDER BY user_id").all()).results
    .map((row) => row.user_id), ["3", "4", "5"]);
}));

test("英文與數字整詞相符才命中，中日文出現即命中，大小寫與全半形不區分", () => {
  const hit = (text, keyword) => matchesKeyword(normalizeKeyword(text), normalizeKeyword(keyword));
  assert.equal(hit("free AD here", "ad"), true);
  assert.equal(hit("my address", "ad"), false);
  assert.equal(hit("ads", "ad"), false);
  assert.equal(hit("加ＡＤ群", "ad"), true);
  assert.equal(hit("call 12345", "123"), false);
  assert.equal(hit("招代理", "代理"), true);
  assert.equal(hit("代理商合作", "代理"), true);
  assert.equal(hit("領取 VIP  福利", "vip 福利"), true);
  assert.equal(hit("領取vip 福利", "vip福利"), false);
  assert.equal(hit("a​d here", "ad"), true);
  assert.equal(hit("see ad.", "ad"), true);
});

test("自動封鎖通知含關鍵字、時間、名稱、使用者名稱與 ID；私訊模式發給管理者，併發只通知一次", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db, false), TIME_ZONE: "Asia/Tokyo" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  Date.now = () => Date.UTC(2026, 10, 15, 10, 2, 3);
  await processUpdate({ message: adminInput(10, "keywords_add", "加群") }, env);
  calls.length = 0;
  const spam = (id) => userMessage(id, { text: "快來加群", from: { id: 2, is_bot: false,
    first_name: "<廣告>", last_name: "帳號", username: "spam_user" } });
  await Promise.all([20, 21, 22].map((id) => processUpdate({ message: spam(id) }, env)));
  assert.equal(calls.length, 1);
  const notice = calls[0].payload;
  assert.equal(notice.chat_id, "1");
  assert.equal(notice.parse_mode, "HTML");
  assert.equal(notice.text, [
    `<b>${t("zh", "autoBlocked")}</b>`,
    `${t("zh", "matchedKeyword")}：<code>加群</code>`,
    `${t("zh", "blockedAt")}：2026-11-15 19:02:03 (Asia/Tokyo)`,
    `${t("zh", "name")}：&lt;廣告&gt; 帳號`,
    `${t("zh", "username")}：@spam_user`,
    "User ID：<code>2</code>"
  ].join("\n"));
  assert.equal(formatDateTime(0, {}), "1970-01-01 00:00:00 (UTC)");
}));

test("通知可用按鈕關閉並保留；關閉後仍封鎖；通知失敗不影響封鎖或重試", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(12, "keywords_add", "加群") }, env);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:notice:0") }, env);
  calls.length = 0;
  await processUpdate({ message: userMessage(20, { text: "加群" }) }, env);
  assert.deepEqual(calls, []);
  assert.equal(await isBlocked(db), 1);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:notice:1") }, env);
  assert.equal((await db.prepare("SELECT block_notice FROM bot_settings").first()).block_notice, 1);
  globalThis.fetch = async () => telegramResponse(false, 403, "Forbidden: bot is not a member");
  const response = await worker.fetch(auditRequest(9300, userMessage(30, {
    chat: { id: 3, type: "private" }, from: { id: 3, is_bot: false }, text: "加群" })), env);
  assert.equal(response.status, 200);
  assert.equal(await isBlocked(db, "3"), 1);
}));

test("隱藏連結、按鈕、顯示名稱與轉貼來源含關鍵字也會封鎖", async () => {
  const cases = [
    { text: "點此", entities: [{ type: "text_link", offset: 0, length: 2, url: "https://spam.example/vip" }] },
    { text: "看看", reply_markup: { inline_keyboard: [[{ text: "領取", url: "https://spam.example/vip" }]] } },
    { sticker: {}, from: { id: 2, is_bot: false, first_name: "VIP 客服" } },
    { text: "轉貼", forward_origin: { type: "channel", chat: { id: -100, type: "channel", title: "VIP 頻道" } } },
    { photo: [{}], caption: "hi", caption_entities: [{ type: "text_link", offset: 0, length: 2, url: "t.me/VIP" }] }
  ];
  for (const extra of cases) await withDatabaseMock(async (db) => {
    const env = auditEnv(db), calls = [];
    globalThis.fetch = recordCalls(calls);
    await processUpdate({ message: adminInput(10, "keywords_add", "vip") }, env);
    await processUpdate({ message: userMessage(20, extra) }, env);
    assert.equal((await db.prepare("SELECT blocked FROM users WHERE user_id = '2'").first())?.blocked, 1, JSON.stringify(extra));
    assert.equal(calls.some((call) => call.method.startsWith("copy")), false);
  });
});

test("清空名單；封鎖清單依時間列出封鎖者並可解除", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), TIME_ZONE: "UTC" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ callback_query: adminTap("m:blocked") }, env);
  assert.equal(lastText(calls), t("zh", "blockedListEmpty"));
  await processUpdate({ message: adminInput(11, "keywords_add", "甲,乙") }, env);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:keywords_clear:1") }, env);
  assert.deepEqual(await storedKeywords(db), []);
  assert.ok(lastText(calls).startsWith(t("zh", "keywordsEmpty")));
  db.database.exec(`INSERT INTO users(user_id,username,first_name,blocked,created_at,updated_at) VALUES
    ('5','old_one','舊<封鎖>',1,1,1700000000),('6',NULL,'',1,1,1800000000),('7','ok','正常',0,1,1900000000)`);
  await processUpdate({ callback_query: adminTap("m:blocked") }, env);
  const list = calls.filter((call) => call.method === "editMessageText").at(-1).payload;
  assert.equal(list.parse_mode, "HTML");
  assert.deepEqual(list.text.split("\n"), [
    `${t("zh", "blockedList")}：2`, t("zh", "blockedListColumns"),
    "<code>6</code>｜01-15 08:00｜—｜—",
    '<code>5</code>｜11-14 22:13｜—｜<a href="https://t.me/old_one">舊&lt;封鎖&gt;</a>', "",
    t("zh", "blockedListHint")
  ]);
}));

test("TIME_ZONE 必須是有效時區", () => {
  const base = { BOT_DB: { prepare() {} }, BOT_TOKEN: "x", WEBHOOK_SECRET: "s", ADMIN_USER_ID: "1" };
  assert.equal(configurationIssue({ ...base, TIME_ZONE: "Asia/Tokyo" }), null);
  assert.equal(configurationIssue({ ...base, TIME_ZONE: "" }), null);
  assert.equal(configurationIssue({ ...base, TIME_ZONE: "Mars/Base" }), "TIME_ZONE");
});

function groupDownFetch(calls, description = "Forbidden: bot was kicked from the supergroup chat", status = 403) {
  let messageId = 900;
  return async (url, init) => {
    const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
    calls.push({ method, payload });
    if (String(payload.chat_id) === "-1001") return telegramResponse(false, status, description);
    return telegramResponse(method === "copyMessages" ? payload.message_ids.map(() => ({ message_id: ++messageId }))
      : { message_id: ++messageId });
  };
}

test("群組失效時新使用者訊息改轉管理者私訊，不提示使用者錯誤，警報每小時最多一則", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = groupDownFetch(calls);
  let now = 2_000_000_000_000;
  Date.now = () => now;
  await processUpdate({ message: userMessage(10, { text: "第一則" }) }, env);
  const toAdmin = calls.filter((call) => call.payload.chat_id === "1");
  assert.deepEqual(toAdmin.map((call) => call.method), ["sendMessage", "sendMessage", "copyMessage"]);
  assert.ok(toAdmin[0].payload.text.startsWith(t("zh", "groupUnavailable")));
  assert.ok(toAdmin[0].payload.text.endsWith("Forbidden: bot was kicked from the supergroup chat"));
  assert.ok(toAdmin[1].payload.text.startsWith(`<b>${t("zh", "receivedChat")}</b>`));
  assert.equal(calls.some((call) => String(call.payload.chat_id) === "2"), false);
  assert.equal((await db.prepare("SELECT target_chat_id FROM message_map WHERE source_message_id = 10").first()).target_chat_id, "1");
  calls.length = 0;
  now += 60_000;
  await processUpdate({ message: userMessage(11, { text: "第二則" }) }, env);
  assert.deepEqual(calls.filter((call) => call.payload.chat_id === "1").map((call) => call.method), ["copyMessage"]);
  calls.length = 0;
  now += 3_600_000;
  await processUpdate({ message: userMessage(12, { text: "一小時後" }) }, env);
  assert.ok(calls.find((call) => call.payload.chat_id === "1").payload.text.startsWith(t("zh", "groupUnavailable")));
}));

test("已有話題但群組權限被收回時，也改轉私訊而非誤報訊息格式不支援", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = auditEnv(db), calls = [];
  globalThis.fetch = groupDownFetch(calls, "Bad Request: not enough rights to send text messages to the chat", 400);
  await processUpdate({ message: userMessage(10, { text: "你好" }) }, env);
  assert.equal(calls.at(-1).method, "copyMessage");
  assert.equal(calls.at(-1).payload.chat_id, "1");
  assert.equal(calls.some((call) => call.payload.text === t("zh", "unsupportedMessage")), false);
}));

test("群組失效期間管理者在私訊回覆與編輯會送回使用者；非回覆仍提示到話題", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = groupDownFetch(calls);
  await processUpdate({ message: userMessage(10, { text: "求助" }) }, env);
  const relayed = await db.prepare("SELECT target_message_id FROM message_map WHERE source_message_id = 10").first();
  calls.length = 0;
  await processUpdate({ message: adminMessage(50, "收到", { reply_to_message: { message_id: relayed.target_message_id } }) }, env);
  assert.deepEqual([calls.at(-1).method, calls.at(-1).payload.chat_id], ["copyMessage", "2"]);
  await processUpdate({ edited_message: adminMessage(50, "收到了", { reply_to_message: { message_id: relayed.target_message_id } }) }, env);
  assert.deepEqual([calls.at(-1).method, calls.at(-1).payload.chat_id, calls.at(-1).payload.text], ["editMessageText", "2", "收到了"]);
  await processUpdate({ message: adminMessage(51, "/start", { reply_to_message: { message_id: relayed.target_message_id } }) }, env);
  assert.ok(lastText(calls).includes("<code>2</code>"));
  await processUpdate({ message: adminMessage(52, "沒有回覆") }, env);
  assert.equal(calls.at(-1).payload.text, t("zh", "topicRequired"));
  await processUpdate({ message: adminMessage(53, "回覆提示", { reply_to_message: { message_id: 1 } }) }, env);
  assert.equal(calls.at(-1).payload.text, t("zh", "topicRequired"));
  const before = calls.length;
  await processUpdate({ edited_message: adminMessage(52, "改沒有回覆的訊息") }, env);
  assert.equal(calls.length, before);
}));

test("群組失效時相簿整組改轉私訊並保存每則對照", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = groupDownFetch(calls, "Bad Request: the chat is not a forum", 400);
  await Promise.all([20, 21].map((id) =>
    processUpdate({ message: userMessage(id, { photo: [{}], media_group_id: "fallback-album" }) }, env)));
  const copy = calls.find((call) => call.method === "copyMessages" && call.payload.chat_id === "1");
  assert.ok(copy);
  assert.equal((await db.prepare("SELECT COUNT(*) n FROM message_map WHERE target_chat_id = '1'").first()).n, copy.payload.message_ids.length);
  assert.equal((await db.prepare("SELECT state FROM media_groups").first()).state, "done");
}));

test("General 無法發送時封鎖通知改發管理者私訊；暫時錯誤與話題刪除不觸發備援", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "keywords_add", "加群") }, env);
  calls.length = 0;
  globalThis.fetch = groupDownFetch(calls, "Bad Request: TOPIC_CLOSED", 400);
  await processUpdate({ message: userMessage(20, { text: "加群" }) }, env);
  assert.deepEqual(calls.map((call) => call.payload.chat_id), ["-1001", "1"]);
  assert.ok(calls[1].payload.text.includes("<code>加群</code>"));
  assert.equal(calls.some((call) => call.payload.text?.startsWith(t("zh", "groupUnavailable"))), false);
}));

test("Telegram 暫時錯誤不改走私訊備援，仍交由重試處理", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = auditEnv(db), calls = [];
  globalThis.fetch = groupDownFetch(calls, "Internal Server Error", 500);
  assert.equal((await worker.fetch(auditRequest(9400, userMessage(10, { text: "稍後重試" })), env)).status, 500);
  assert.equal(calls.some((call) => call.payload.chat_id === "1"), false);
}));

test("編輯被限速擋下或已過期的訊息不重試、不通知；已放行但對照未存好仍重試", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "60" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: userMessage(10, { text: "第一則" }) }, env);
  await processUpdate({ message: userMessage(11, { text: "太快了" }) }, env);
  assert.equal(calls.at(-1).payload.text, t("zh", "rateLimit"));
  calls.length = 0;
  await processUpdate({ edited_message: userMessage(11, { text: "改了被擋的訊息" }) }, env);
  await processUpdate({ edited_message: userMessage(5, { text: "改了很久以前的訊息" }) }, env);
  assert.equal(calls.length, 0);
  db.database.exec("INSERT INTO rate_admissions(user_id, generation, rate_key, created_at) VALUES ('2', 0, 'message:12', 1)");
  await assert.rejects(processUpdate({ edited_message: userMessage(12, { text: "對照還沒存好" }) }, env), /尚未建立轉送映射/);
}));

function adminTopicMessage(messageId, text, topicId) {
  return { message_id: messageId, text, message_thread_id: topicId, is_topic_message: true,
    chat: { id: -1001, type: "supergroup", is_forum: true }, from: { id: 1, is_bot: false } };
}

test("管理者回覆過或手動解封後，該使用者不再比對關鍵字", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "keywords_add", "加群") }, env);
  await processUpdate({ message: userMessage(20, { text: "你好" }) }, env);
  const { topic_id: topicId } = await db.prepare("SELECT topic_id FROM users WHERE user_id = '2'").first();
  assert.equal((await db.prepare("SELECT keyword_exempt FROM users WHERE user_id = '2'").first()).keyword_exempt, 0);
  await processUpdate({ message: adminTopicMessage(30, "你好，請說", topicId) }, env);
  assert.equal((await db.prepare("SELECT keyword_exempt FROM users WHERE user_id = '2'").first()).keyword_exempt, 1);
  calls.length = 0;
  await processUpdate({ message: userMessage(21, { text: "可以拉我加群嗎" }) }, env);
  assert.equal(calls.at(-1).method, "copyMessage");
  assert.equal((await db.prepare("SELECT blocked FROM users WHERE user_id = '2'").first()).blocked, 0);

  // A keyword block followed by an unblock also trusts the user.
  const other = (id, text) => userMessage(id, { chat: { id: 3, type: "private" }, from: { id: 3, is_bot: false }, text });
  await processUpdate({ message: other(40, "加群") }, env);
  assert.equal((await db.prepare("SELECT blocked FROM users WHERE user_id = '3'").first()).blocked, 1);
  await processUpdate({ message: adminMessage(60, "/unblock 3") }, env);
  calls.length = 0;
  await processUpdate({ message: other(41, "我說的加群是公司群") }, env);
  assert.ok(calls.some((call) => call.method === "copyMessage"));
  const row = await db.prepare("SELECT blocked, keyword_exempt FROM users WHERE user_id = '3'").first();
  assert.deepEqual({ ...row }, { blocked: 0, keyword_exempt: 1 });
}));

test("自訂封鎖當下的回覆，最後一行固定且不重複，關閉時保留內容，可再開啟", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [], fixed = "基於系統自動判定 你已被封鎖";
  assert.equal(t("zh", "blockReplyLastLine"), fixed);
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "keywords_add", "加群") }, env);
  await processUpdate({ callback_query: adminTap("m:reply") }, env);
  assert.equal(lastText(calls), t("zh", "blockReplyEmpty"));
  await processUpdate({ message: adminInput(12, "reply", "廣告就免了\n慢走不送") }, env);
  assert.equal(lastText(calls), `${t("zh", "blockReplyCurrent")}\n廣告就免了\n慢走不送\n${fixed}`);
  await processUpdate({ message: adminInput(13, "reply", "長".repeat(1001)) }, env);
  assert.ok(lastText(calls).startsWith("⚠️ " + t("zh", "blockReplyLimit").replace("{max}", 1000)));
  calls.length = 0;
  await processUpdate({ message: userMessage(20, { text: "加群送福利" }) }, env);
  await processUpdate({ message: userMessage(21, { text: "加群加群" }) }, env);
  const toUser = calls.filter((call) => call.payload.chat_id === 2);
  assert.deepEqual(toUser.map((call) => call.payload.text), [`廣告就免了\n慢走不送\n${fixed}`]);

  await nextTick(); await processUpdate({ callback_query: adminTap("s:reply:0") }, env);
  assert.equal(lastText(calls), `${t("zh", "blockReplyPaused")}\n廣告就免了\n慢走不送\n${fixed}`);
  assert.ok(calls.at(-2).payload.reply_markup.inline_keyboard.flat().some((item) => item.callback_data === "s:reply:1"));
  calls.length = 0;
  await processUpdate({ message: userMessage(30, { chat: { id: 3, type: "private" }, from: { id: 3, is_bot: false }, text: "加群" }) }, env);
  assert.equal(calls.some((call) => call.payload.chat_id === 3), false);
  // An older, retried command cannot overwrite the newer setting.
  await processUpdate({ message: adminInput(12, "reply", "舊設定") }, env);
  const reply = async () => ({ ...await db.prepare("SELECT keyword_reply AS text, keyword_reply_on AS active FROM bot_settings").first() });
  assert.deepEqual(await reply(), { text: "廣告就免了\n慢走不送", active: 0 });
  await nextTick(); await processUpdate({ callback_query: adminTap("s:reply:1") }, env);
  assert.deepEqual(await reply(), { text: "廣告就免了\n慢走不送", active: 1 });
  await nextTick(); await processUpdate({ callback_query: adminTap("s:reply:0") }, env);
  await processUpdate({ message: adminInput(14, "reply", "新內容", { date: Math.floor(Date.now() / 1000) + 5 }) }, env);
  assert.deepEqual(await reply(), { text: "新內容", active: 1 });
  // A text that already ends with the fixed line is sent as it is.
  await processUpdate({ message: adminInput(15, "reply", `再見\n${fixed}`, { date: Math.floor(Date.now() / 1000) + 6 }) }, env);
  calls.length = 0;
  await processUpdate({ message: userMessage(40, { chat: { id: 4, type: "private" }, from: { id: 4, is_bot: false }, text: "加群" }) }, env);
  assert.deepEqual(calls.filter((call) => call.payload.chat_id === 4).map((call) => call.payload.text), [`再見\n${fixed}`]);
  // Like the other notice texts, only a Worker variable changes the line.
  env.BLOCK_REPLY_LAST_LINE = "變數";
  await processUpdate({ message: adminInput(16, "reply", "走好", { date: Math.floor(Date.now() / 1000) + 7 }) }, env);
  assert.equal(lastText(calls), `${t("zh", "blockReplyCurrent")}\n走好\n變數`);
  assert.equal(configurationIssue({ ...auditEnv(db), BLOCK_REPLY_LAST_LINE: "長".repeat(1001) }), "BLOCK_REPLY_LAST_LINE");
}));

test("migration 0011 讓已被管理者回覆過的既有使用者免比對", () => {
  const db = new TestD1(10);
  try {
    db.database.exec(`INSERT INTO users(user_id, created_at, updated_at) VALUES ('2', 1, 1), ('3', 1, 1);
      INSERT INTO message_map(source_chat_id, source_message_id, target_chat_id, target_message_id, user_id, created_at)
      VALUES ('-1001', 5, '2', 9, '2', 1), ('3', 6, '-1001', 10, '3', 1);`);
    db.database.exec(readFileSync(new URL("../migrations/0011_keyword_exemption.sql", import.meta.url), "utf8"));
    assert.deepEqual(db.database.prepare("SELECT user_id, keyword_exempt FROM users ORDER BY user_id").all()
      .map((row) => [row.user_id, row.keyword_exempt]), [["2", 1], ["3", 0]]);
  } finally { db.close(); }
});

const groupMessage = (id, text, extra = {}) => adminMessage(id, text, {
  chat: { id: -1001, type: "supergroup", is_forum: true }, ...extra });
const adminTap = (data, extra = {}) => ({ id: "tap", from: { id: 1, is_bot: false }, data,
  message: { message_id: 500, chat: { id: 1, type: "private" } }, ...extra });
const groupTap = (data, extra = {}) => adminTap(data, {
  message: { message_id: 501, chat: { id: -1001, type: "supergroup", is_forum: true } }, ...extra });
const isBlocked = async (db, id = "2") => (await db.prepare("SELECT blocked FROM users WHERE user_id = ?").bind(id).first())?.blocked;

test("投票、待辦清單、帶按鈕的訊息與聯絡人名片預設直接封鎖，可用按鈕改為放行；回覆過的人不受影響", async () => {
  const cases = [
    ["poll", { poll: { question: "q", options: [] } }],
    ["checklist", { checklist: { title: "t", tasks: [] } }],
    ["buttons", { text: "看看", reply_markup: { inline_keyboard: [[{ text: "go", url: "https://example.test" }]] } }],
    ["contact", { contact: { phone_number: "1", first_name: "x" } }]
  ];
  for (const [type, extra] of cases) await withDatabaseMock(async (db) => {
    const env = auditEnv(db), calls = [];
    globalThis.fetch = recordCalls(calls);
    await processUpdate({ message: userMessage(20, extra) }, env);
    assert.equal(await isBlocked(db), 1, type);
    assert.ok(lastText(calls).includes(`${t("zh", "matchedType")}：${t("zh", `type_${type}`)}`));
    assert.equal(calls.some((call) => call.method.startsWith("copy")), false);
  });
  await withDatabaseMock(async (db) => {
    const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
    globalThis.fetch = recordCalls(calls);
    for (const type of ["contact", "poll"]) {
      await nextTick(); await processUpdate({ callback_query: adminTap(`s:type_${type}:0`) }, env);
    }
    assert.deepEqual(calls.filter((call) => call.method === "editMessageText").at(-1).payload.reply_markup.inline_keyboard.flat().slice(0, 4).map((item) => item.text.split("：").pop()),
      ["放行", "封鎖", "封鎖", "放行"]);
    await processUpdate({ message: userMessage(20, cases[3][1]) }, env);
    assert.notEqual(await isBlocked(db), 1);
    for (const type of ["contact", "poll"]) {
      await nextTick(); await processUpdate({ callback_query: adminTap(`s:type_${type}:1`) }, env);
    }
    assert.deepEqual(JSON.parse((await db.prepare("SELECT blocked_types FROM bot_settings").first()).blocked_types),
      ["poll", "checklist", "buttons", "contact"]);
    db.database.exec("UPDATE users SET keyword_exempt = 1 WHERE user_id = '2'");
    calls.length = 0;
    await processUpdate({ message: userMessage(21, cases[0][1]) }, env);
    assert.notEqual(await isBlocked(db), 1);
    assert.ok(calls.some((call) => call.method === "copyMessage"));
  });
});

test("正則驗證語法與上限，命中變形字也會封鎖，可依編號移除與清空", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  const stored = async () => JSON.parse((await db.prepare("SELECT spam_patterns FROM bot_settings").first()).spam_patterns);
  await processUpdate({ message: adminInput(10, "patterns_add", "加\\s*[v微薇]") }, env);
  await processUpdate({ message: adminInput(11, "patterns_add", "(unclosed") }, env);
  assert.ok(lastText(calls).startsWith("⚠️ " + t("zh", "patternInvalid").replace("{length}", 200)));
  await processUpdate({ message: adminInput(12, "patterns_add", "u\\s*s\\s*d\\s*t") }, env);
  assert.deepEqual(await stored(), ["加\\s*[v微薇]", "u\\s*s\\s*d\\s*t"]);
  assert.ok(lastText(calls).includes("2. u\\s*s\\s*d\\s*t"));
  await processUpdate({ message: userMessage(20, { text: "有需要請加 Ｖ 聊" }) }, env);
  assert.equal(await isBlocked(db), 1);
  assert.ok(lastText(calls).includes(`${t("zh", "matchedPattern")}：<code>加\\s*[v微薇]</code>`));
  await processUpdate({ message: adminInput(13, "patterns_del", "1") }, env);
  assert.deepEqual(await stored(), ["u\\s*s\\s*d\\s*t"]);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:patterns_clear:1") }, env);
  assert.deepEqual(await stored(), []);
  for (let i = 0; i < 31; i++) await processUpdate({ message: adminInput(20 + i, "patterns_add", `w${i}`, { date: Math.floor(Date.now() / 1000) + 5 }) }, env);
  assert.equal((await stored()).length, 30);
  assert.ok(lastText(calls).startsWith("⚠️ " + t("zh", "patternLimit").replace("{max}", 30)));
}));

function aiEnv(db, verdict) {
  const runs = [];
  return { runs, env: { ...auditEnv(db), AI: { run: async (model, input) => {
    runs.push({ model, input });
    if (verdict instanceof Error) throw verdict;
    return { response: verdict };
  } } } };
}

test("AI 判定達門檻才封鎖；低於門檻、失敗、關閉、回覆過的人或未綁定都照常轉送", async () => {
  await withDatabaseMock(async (db) => {
    const { env, runs } = aiEnv(db, '好的 {"is_spam": true, "confidence": 0.9}'), calls = [];
    globalThis.fetch = recordCalls(calls);
    await processUpdate({ message: userMessage(20, { text: "穩定收益，私聊了解" }) }, env);
    assert.equal(await isBlocked(db), 1);
    assert.equal(runs[0].model, "@cf/meta/llama-3.1-8b-instruct-fast");
    assert.match(runs[0].input.messages[1].content, /穩定收益/);
    assert.ok(lastText(calls).includes(`${t("zh", "matchedAi")}：90%`));
  });
  for (const verdict of ['{"is_spam": true, "confidence": 0.5}', '{"is_spam": false}', "不是 JSON", new Error("quota")]) {
    await withDatabaseMock(async (db) => {
      const { env } = aiEnv(db, verdict), calls = [];
      globalThis.fetch = recordCalls(calls);
      await processUpdate({ message: userMessage(20, { text: "你好" }) }, env);
      assert.notEqual(await isBlocked(db), 1, String(verdict));
      assert.ok(calls.some((call) => call.method === "copyMessage"));
    });
  }
  await withDatabaseMock(async (db) => {
    const { env, runs } = aiEnv(db, '{"is_spam": true, "confidence": 0.8}'), calls = [];
    globalThis.fetch = recordCalls(calls);
    await nextTick(); await processUpdate({ callback_query: adminTap("s:threshold:90") }, env);
    assert.ok(lastText(calls).includes(t("zh", "aiOn").replace("{threshold}", 90)));
    await processUpdate({ message: userMessage(20, { text: "你好" }) }, env);
    assert.notEqual(await isBlocked(db), 1);
    await nextTick(); await processUpdate({ callback_query: adminTap("s:ai:0") }, env);
    runs.length = 0;
    await processUpdate({ message: userMessage(21, { text: "還在嗎" }) }, env);
    await nextTick(); await processUpdate({ callback_query: adminTap("s:ai:1") }, env);
    db.database.exec("UPDATE users SET keyword_exempt = 1 WHERE user_id = '2'");
    await processUpdate({ message: userMessage(22, { text: "回覆後的訊息" }) }, env);
    await processUpdate({ message: userMessage(23, { sticker: {} }) }, env);
    assert.equal(runs.length, 0);
  });
  await withDatabaseMock(async (db) => {
    const calls = [];
    globalThis.fetch = recordCalls(calls);
    await processUpdate({ callback_query: adminTap("m:ai") }, auditEnv(db));
    assert.ok(lastText(calls).includes(t("zh", "aiUnbound")));
  });
});

function learnEnv(db, words, confidence = 0.9) {
  const runs = [];
  return { runs, env: { ...auditEnv(db), AI: { run: async (model, input) => {
    const learning = /keywords/.test(input.messages[0].content);
    runs.push(learning ? "learn" : "judge");
    if (learning && words instanceof Error) throw words;
    return { response: learning ? JSON.stringify({ keywords: words }) : `{"is_spam": true, "confidence": ${confidence}}` };
  } } } };
}

const aiEntries = async (db) => JSON.parse((await db.prepare("SELECT ai_keywords FROM bot_settings").first()).ai_keywords);
const spamFrom = (id, messageId, text) => {
  const message = userMessage(messageId, { text });
  return { ...message, chat: { ...message.chat, id }, from: { ...message.from, id } };
};

test("AI 封鎖後把原文中的詞寫入 AI 黑名單，之後的人不必再問 AI；管理者可刪且 AI 不再加回", () => withDatabaseMock(async (db) => {
  const { env, runs } = learnEnv(db, ["收黑分", "不在原文的詞", "你好朋友"]), calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: spamFrom(2, 20, "你好朋友 老王收黑分負號") }, env);
  assert.deepEqual(await aiEntries(db), [{ word: "收黑分", user: "2" }]);
  assert.ok(lastText(calls).includes(`${t("zh", "learnedAdded")}：<code>收黑分</code>`));
  assert.deepEqual(await storedKeywords(db), []);

  runs.length = 0;
  await processUpdate({ message: spamFrom(3, 21, "長期收黑分") }, env);
  assert.equal(await isBlocked(db, "3"), 1);
  assert.deepEqual(runs, []);
  assert.ok(lastText(calls).includes(`${t("zh", "matchedLearned")}：<code>收黑分</code>`));

  await processUpdate({ callback_query: adminTap("m:learned") }, env);
  const panel = calls.filter((call) => call.method === "editMessageText").at(-1).payload;
  assert.deepEqual(buttonData(panel), ["s:learn:0", "i:learned_del", "m:learned_clear", "m:filters"]);
  assert.ok(panel.text.includes("收黑分"));
  // The AI writes at any moment; a removal typed earlier in the same second must still count.
  await processUpdate({ message: adminInput(40, "learned_del", "收黑分") }, env);
  assert.deepEqual(await aiEntries(db), [{ word: "收黑分", off: 1 }]);
  await processUpdate({ message: spamFrom(4, 22, "還在收黑分") }, env);
  assert.deepEqual(await aiEntries(db), [{ word: "收黑分", off: 1 }]);
}));

test("AI 黑名單可關閉寫入、清空；低信心度或 AI 出錯不加詞；解封會移除從該使用者學到的詞", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: spamFrom(2, 20, "收黑分一") }, learnEnv(db, ["收黑分"], 0.7).env);
  await processUpdate({ message: spamFrom(3, 21, "收黑分二") }, learnEnv(db, new Error("quota")).env);
  assert.deepEqual([await isBlocked(db, "2"), await isBlocked(db, "3"), await aiEntries(db)], [1, 1, []]);

  const { env, runs } = learnEnv(db, ["收黑分"]);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:learn:0") }, env);
  await processUpdate({ message: spamFrom(4, 22, "收黑分三") }, env);
  assert.deepEqual([runs, await aiEntries(db)], [["judge"], []]);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:learn:1") }, env);
  await processUpdate({ message: spamFrom(5, 23, "收黑分四") }, env);
  assert.deepEqual(await aiEntries(db), [{ word: "收黑分", user: "5" }]);
  await processUpdate({ message: adminMessage(41, "/unblock 5") }, env);
  assert.deepEqual(await aiEntries(db), [{ word: "收黑分", off: 1 }]);

  await processUpdate({ message: spamFrom(6, 24, "代辦假證件") }, learnEnv(db, ["辦假證"]).env);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:learned_clear:1") }, env);
  assert.deepEqual((await aiEntries(db)).map((item) => [item.word, item.off]), [["收黑分", 1], ["辦假證", 1]]);
  assert.ok(lastText(calls).startsWith(t("zh", "learnedEmpty")));
}));

test("AI 選詞過濾：太短、日常用語、單一英文字與過長的詞都不收", async () => {
  const { isLearnableWord, parseLearnedWords } = await import("../src/index.js");
  for (const word of ["收黑分", "老王收黑", "@spam_bot1", "quick loan", "收黑分负号", "手机赚钱项目", "usdt承兑"]) assert.equal(isLearnableWord(word), true, word);
  for (const word of ["推广", "你好啊", "交易所", "hello world", "crypto", "12345", "a,b_cd", "词".repeat(21), "分 1", "项目合作", "长期合作", "汇率高", "价格好", "认识你", "稼げる"]) {
    assert.equal(isLearnableWord(word), false, word);
  }
  assert.deepEqual(parseLearnedWords({ response: '好 {"keywords": ["收黑分", 3, " "]}' }), ["收黑分"]);
  assert.deepEqual(parseLearnedWords({ response: { keywords: ["收黑分"] } }), ["收黑分"]);
  // The model may leave out closing brackets or stop in the middle of a word.
  assert.deepEqual(parseLearnedWords({ response: '{"keywords": ["粉丝群发","一手数据"]' }), ["粉丝群发", "一手数据"]);
  assert.deepEqual(parseLearnedWords({ response: '{"keywords": ["粉丝群发","一手' }), ["粉丝群发"]);
  assert.deepEqual([parseLearnedWords(null), parseLearnedWords({ response: "{壞" })], [[], []]);
});

test("AI 判斷結果解析容錯", async () => {
  const { parseAiVerdict } = await import("../src/index.js");
  assert.equal(parseAiVerdict({ response: '{"is_spam": true, "confidence": 0.8}' }), 0.8);
  assert.equal(parseAiVerdict({ response: { is_spam: true } }), 0.75);
  assert.equal(parseAiVerdict({ response: '{"is_spam": false, "confidence": 0.99}' }), 0);
  assert.equal(parseAiVerdict({ response: '{"is_spam": "yes"}' }), null);
  assert.equal(parseAiVerdict({ response: "" }), null);
  assert.equal(parseAiVerdict(null), null);
});

test("已有話題的使用者之後被自動封鎖時刪除話題；手動封鎖刪除話題、在 General 確認，不回覆對方", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "keywords_add", "博彩") }, env);
  await processUpdate({ message: userMessage(20, { text: "第一則正常" }) }, env);
  calls.length = 0;
  await processUpdate({ message: userMessage(21, { text: "第二則推博彩" }) }, env);
  assert.deepEqual(calls.map((call) => call.method), ["deleteForumTopic", "sendMessage"]);
  assert.equal((await db.prepare("SELECT topic_id FROM users WHERE user_id = '2'").first()).topic_id, null);

  db.database.exec("INSERT INTO users(user_id,first_name,username,topic_id,topic_card_message_id,created_at,updated_at) VALUES ('3','手動','manual_user',90,0,1,1)");
  await processUpdate({ message: adminInput(30, "reply", "滾") }, env);
  db.database.exec("UPDATE bot_settings SET manual_block_reply = '舊內容', manual_block_reply_on = 1");
  calls.length = 0;
  await processUpdate({ callback_query: groupTap("u:block:3") }, env);
  assert.equal(calls.pop().method, "answerCallbackQuery");
  assert.deepEqual(calls.map((call) => [call.method, call.payload.chat_id, call.payload.message_thread_id]),
    [["deleteForumTopic", "-1001", 90], ["sendMessage", "-1001", undefined]]);
  assert.ok(calls[1].payload.text.startsWith(t("zh", "blockedTopicRemoved")));
  assert.ok(calls[1].payload.text.includes("@manual_user"));
  assert.equal(await isBlocked(db, "3"), 1);
}));

test("封鎖原因存入 D1 並列在封鎖清單；解封後清除，舊封鎖沒有原因也能列出", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0",
    AI: { run: async () => ({ response: '{"is_spam": true, "confidence": 0.9}' }) } }, calls = [];
  globalThis.fetch = recordCalls(calls);
  const listed = async (id) => {
    await processUpdate({ callback_query: adminTap("m:blocked") }, env);
    return lastText(calls);
  };
  await processUpdate({ message: adminInput(10, "keywords_add", "博彩<b>") }, env);
  await processUpdate({ message: userMessage(20, { text: "推博彩<b>" }) }, env);
  assert.ok((await listed(11)).includes("｜博彩&lt;b&gt;｜"));
  await processUpdate({ message: adminMessage(60, "/unblock 2") }, env);
  assert.equal((await db.prepare("SELECT blocked_keyword FROM users WHERE user_id = '2'").first()).blocked_keyword, null);

  await processUpdate({ message: userMessage(30, { chat: { id: 5, type: "private" }, from: { id: 5, is_bot: false, first_name: "AI" }, text: "你好" }) }, env);
  assert.ok((await listed(13)).includes("｜AI 90%｜"));

  db.database.exec("INSERT INTO users(user_id,first_name,topic_id,topic_card_message_id,created_at,updated_at) VALUES ('6','手動',96,0,1,1)");
  await processUpdate({ callback_query: groupTap("u:block:6") }, env);
  db.database.exec("INSERT INTO users(user_id,first_name,blocked,created_at,updated_at) VALUES ('7','舊封鎖',1,1,1)");
  const text = await listed(14);
  assert.ok(text.split("\n").find((line) => line.includes("<code>6</code>")).includes(`｜${t("zh", "blockedManuallyShort")}｜`));
  assert.ok(text.split("\n").some((line) => line.includes("<code>7</code>") && line.includes("舊封鎖")));
}));

test("輸入依送出時間排序：update_id 變小仍生效，較舊的重送不覆蓋", () => withDatabaseMock(async (db) => {
  globalThis.fetch = recordCalls([]);
  const env = auditEnv(db), send = (updateId, date, text) =>
    worker.fetch(auditRequest(updateId, adminInput(updateId, "reply", text, { date, promptDate: date })), env);
  await send(918184289, 1_797_900_000, "一");
  await send(1234, 1_798_600_000, "二");
  await send(918184290, 1_797_900_001, "三");
  assert.equal((await db.prepare("SELECT keyword_reply FROM bot_settings").first()).keyword_reply, "二");
  // Values stored by v1.7.0 were bare update_ids and must stay older than any new change.
  assert.ok(commandOrder({ date: 1_797_900_000 }, {_updateLease: { id: 1 } }) > 999_999_999_999);
}));

test("自動封鎖時留存觸發的原文，不在 Bot 顯示；重送不重複，寫入失敗不影響封鎖，180 天後清除", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  const kept = async () => (await db.prepare("SELECT user_id, reason, message FROM blocked_messages ORDER BY id").all()).results;
  const from = (id) => ({ chat: { id, type: "private" }, from: { id, is_bot: false, first_name: "甲" } });
  await processUpdate({ message: adminInput(10, "keywords_add", "加群") }, env);
  await processUpdate({ message: userMessage(20, { text: "你好" }) }, env);
  assert.deepEqual(await kept(), []);
  const spam = { ...from(3), text: "加群\n看連結", entities: [{ type: "text_link", offset: 3, length: 3, url: "https://spam.example/" }],
    reply_to_message: { message_id: 1, text: "先前的訊息" } };
  await processUpdate({ message: userMessage(21, spam) }, env);
  await processUpdate({ message: userMessage(21, spam) }, env);
  await processUpdate({ message: userMessage(22, { ...from(3), text: "加群第二則" }) }, env);
  const [row, ...others] = await kept();
  assert.equal(others.length, 0);
  assert.deepEqual([row.user_id, JSON.parse(row.reason)], ["3", { kind: "keyword", detail: "加群" }]);
  const saved = JSON.parse(row.message);
  assert.deepEqual([saved.text, saved.entities[0].url, saved.from.first_name, saved.reply_to_message],
    ["加群\n看連結", "https://spam.example/", "甲", undefined]);
  assert.equal(calls.some((call) => call.payload.text?.includes("看連結")), false);

  const clean = async () => {
    const work = [];
    await worker.scheduled({}, env, { waitUntil(promise) { work.push(promise); } });
    await Promise.all(work);
    return (await kept()).length;
  };
  const now = Math.floor(Date.now() / 1000);
  db.database.prepare("UPDATE blocked_messages SET created_at = ?").run(now - 179 * 86400);
  assert.equal(await clean(), 1);
  db.database.prepare("UPDATE blocked_messages SET created_at = ?").run(now - 181 * 86400);
  assert.equal(await clean(), 0);
  db.database.exec("DROP TABLE blocked_messages");
  await processUpdate({ message: userMessage(30, { ...from(4), text: "加群" }) }, env);
  assert.equal(await isBlocked(db, "4"), 1);
}));

test("選單與叫出選單的指令滿 10 分鐘後刪除，不立即回收；操作選單重新計時；其他訊息不刪", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db);
  let calls = [], next = 1000, fail = () => null;
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop(), payload = JSON.parse(init.body);
    calls.push({ method, payload });
    const failure = fail(method, payload);
    return failure ? telegramResponse(null, ...failure) : telegramResponse(method === "createForumTopic" ? { message_thread_id: 91 }
      : { message_id: method === "sendMessage" ? ++next : payload.message_id || 1 });
  };
  const rows = () => db.database.prepare("SELECT chat_id, message_id FROM message_deletions ORDER BY chat_id, message_id").all()
    .map((row) => [row.chat_id, row.message_id]);
  const age = (seconds) => db.database.prepare("UPDATE message_deletions SET delete_at = delete_at - ?").run(seconds);
  const tick = async (event = { cron: "* * * * *", scheduledTime: Date.parse("2026-12-26T05:00:00Z") }) => {
    calls = [];
    const work = [];
    await worker.scheduled(event, env, { waitUntil(promise) { work.push(promise); } });
    await Promise.all(work);
    calls = calls.filter((call) => call.method !== "getChat"); // The account check has its own test.
    return calls.map((call) => [call.method, call.payload.chat_id, call.payload.message_ids]);
  };
  const at = (id, chat) => ({ message: { message_id: id, chat } });
  const me = { id: 1, type: "private" };

  await processUpdate({ message: adminMessage(10, "/start") }, env); // 1001
  await processUpdate({ message: groupMessage(11, "/start") }, env); // 1002
  await processUpdate({ message: adminMessage(12, "/unblock") }, env); // 1003
  assert.equal(calls.some((call) => call.method.startsWith("deleteMessage")), false);
  assert.deepEqual(rows(), [["-1001", 11], ["-1001", 1002], ["1", 10], ["1", 12], ["1", 1001], ["1", 1003]]);

  // Command results, user cards, relayed messages, replies and notices are never scheduled.
  db.database.exec("INSERT INTO users(user_id,first_name,topic_id,topic_card_message_id,created_at,updated_at) VALUES ('3','甲',90,0,1,1)");
  const before = rows();
  await processUpdate({ message: adminMessage(13, "/unblock 99") }, env);
  await processUpdate({ message: groupMessage(14, "/start", { message_thread_id: 90, is_topic_message: true }) }, env);
  await processUpdate({ message: groupMessage(15, "回覆", { message_thread_id: 90, is_topic_message: true }) }, env);
  await processUpdate({ message: userMessage(16, { text: "/start" }) }, env);
  await processUpdate({ message: userMessage(17, { text: "你好" }) }, env);
  await processUpdate({ callback_query: groupTap("u:ask:3") }, env);
  await processUpdate({ callback_query: groupTap("u:block:3") }, env);
  assert.deepEqual(rows(), before);

  assert.deepEqual(await tick(), []);
  age(590);
  await processUpdate({ callback_query: adminTap("m:filters", at(1001, me)) }, env);
  age(20);
  assert.deepEqual((await tick()).sort(), [["deleteMessages", "-1001", [11, 1002]], ["deleteMessages", "1", [10, 12, 1003]]]);
  assert.deepEqual(rows(), [["1", 1001]]);
  assert.deepEqual(await tick(), []);

  // The answered prompt goes at once, the value the admin typed stays, and the new menu is scheduled.
  calls = [];
  await processUpdate({ message: adminInput(20, "reply", "走好", { prompt: 1001 }) }, env);
  assert.deepEqual(calls.filter((call) => call.method === "deleteMessage").map((call) => call.payload.message_id), [1001]);
  assert.equal(rows().some(([, id]) => id === 20), false);
  assert.ok(rows().some(([chat, id]) => chat === "1" && id === next));

  // Temporary failures are retried; a message Telegram refuses does not keep the others.
  age(601);
  fail = () => [500];
  const waiting = rows();
  assert.ok(waiting.length > 1);
  assert.equal((await tick()).length, 1);
  assert.deepEqual(rows(), waiting);
  fail = (method, payload) => payload.message_ids?.includes(1001) ? [400, "Bad Request: message can't be deleted"] : null;
  assert.equal((await tick()).length, 1 + waiting.length);
  assert.deepEqual(rows(), []);
  fail = () => null;

  // A failed record does not affect the menu.
  db.database.exec("ALTER TABLE message_deletions RENAME TO away");
  calls = [];
  await processUpdate({ message: adminMessage(30, "/start") }, env);
  assert.ok(calls.some((call) => call.method === "sendMessage"));
  db.database.exec("ALTER TABLE away RENAME TO message_deletions");

  // The daily cleanup runs once a day on the every-minute schedule, and on each run of any other schedule.
  const cleaned = async (event) => {
    db.database.exec("DELETE FROM blocked_messages; INSERT INTO blocked_messages(user_id, reason, message, created_at) VALUES ('9', '{}', '{}', 1)");
    await tick(event);
    return db.database.prepare("SELECT COUNT(*) AS n FROM blocked_messages").get().n === 0;
  };
  const minute = (time) => ({ cron: "* * * * *", scheduledTime: Date.parse(`2026-12-26T${time}Z`) });
  assert.deepEqual([await cleaned(minute("03:16:59")), await cleaned(minute("03:17:00")), await cleaned(minute("03:18:00")),
    await cleaned({ cron: "17 3 * * *", scheduledTime: Date.parse("2026-12-26T03:17:00Z") })], [false, true, false, true]);
}));

test("migration 0020 接手 0019 記錄的選單", () => {
  const db = new TestD1(19);
  try {
    db.database.exec(`UPDATE bot_settings SET menu_messages = '{"-1001:0":335,"1:0":40}'`);
    db.database.exec(readFileSync(new URL("../migrations/0020_message_deletions.sql", import.meta.url), "utf8"));
    assert.deepEqual(db.database.prepare("SELECT chat_id, message_id FROM message_deletions ORDER BY chat_id").all()
      .map((row) => [row.chat_id, row.message_id]), [["-1001", 335], ["1", 40]]);
  } finally { db.close(); }
});

test("已封鎖者殘留的話題可再按封鎖刪除，且不回覆對方", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "reply", "滾") }, env);
  db.database.exec("INSERT INTO users(user_id,first_name,topic_id,topic_card_message_id,blocked,created_at,updated_at) VALUES ('3','舊',90,0,1,1,1)");
  calls.length = 0;
  await processUpdate({ callback_query: groupTap("u:block:3") }, env);
  assert.deepEqual(calls.map((call) => [call.method, call.payload.chat_id]),
    [["deleteForumTopic", "-1001"], ["sendMessage", "-1001"], ["answerCallbackQuery", undefined]]);
  assert.equal((await db.prepare("SELECT topic_id FROM users WHERE user_id = '3'").first()).topic_id, null);
}));

test("正則不跨欄位比對", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: adminInput(10, "patterns_add", "加\\s*[v微薇]") }, env);
  await processUpdate({ message: adminInput(11, "keywords_add", "free money") }, env);
  await processUpdate({ message: userMessage(20, { from: { id: 2, is_bot: false, first_name: "Vivian" }, text: "不用再加" }) }, env);
  assert.notEqual(await isBlocked(db), 1);
  await processUpdate({ message: userMessage(21, { from: { id: 2, is_bot: false, first_name: "Free", last_name: "Money" }, text: "hi" }) }, env);
  assert.equal(await isBlocked(db), 1);
}));

const buttonData = (payload) => payload.reply_markup.inline_keyboard.flat().map((item) => item.callback_data);

test("/start 依位置顯示：私訊與 General 是管理選單，話題內是該使用者的按鈕", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  for (const [message, chat] of [[adminMessage(10, "/start"), 1], [groupMessage(11, "/start"), -1001]]) {
    await processUpdate({ message }, env);
    const menu = calls.filter((call) => call.method === "sendMessage").at(-1).payload;
    assert.equal(menu.chat_id, chat);
    assert.equal(menu.message_thread_id, undefined);
    assert.equal(menu.text, t("zh", "adminReadyTopic"));
    assert.deepEqual(buttonData(menu), ["m:filters", "m:reply", "m:blocked", "m:status", "m:help"]);
  }
  await processUpdate({ message: adminTopicMessage(12, "/start", 72) }, env);
  assert.equal(calls.at(-1).payload.message_thread_id, 72);
  assert.deepEqual(buttonData(calls.at(-1).payload), ["u:ask:2", "u:close:2"]);
}));

test("新話題的資料卡附按鈕；封鎖要確認，取消會還原，確認後刪除話題並可在 General 解封", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: userMessage(20, { text: "你好" }) }, env);
  const card = calls.find((call) => call.method === "sendMessage" && call.payload.message_thread_id).payload;
  assert.deepEqual(buttonData(card), ["u:ask:2", "u:close:2"]);

  await processUpdate({ callback_query: groupTap("u:ask:2") }, env);
  let edit = calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1).payload;
  assert.deepEqual(buttonData(edit), ["u:block:2", "u:cancel:2"]);
  assert.equal(await isBlocked(db), 0);
  await processUpdate({ callback_query: groupTap("u:cancel:2") }, env);
  edit = calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1).payload;
  assert.deepEqual(buttonData(edit), ["u:ask:2", "u:close:2"]);

  await processUpdate({ callback_query: groupTap("u:close:2") }, env);
  assert.ok(calls.some((call) => call.method === "closeForumTopic"));
  assert.equal(calls.at(-1).payload.text, t("zh", "topicClosed"));

  calls.length = 0;
  await processUpdate({ callback_query: groupTap("u:block:2") }, env);
  assert.deepEqual(calls.map((call) => call.method), ["deleteForumTopic", "sendMessage", "answerCallbackQuery"]);
  assert.deepEqual(buttonData(calls[1].payload), ["u:lift:2"]);
  assert.equal(await isBlocked(db), 1);
  await processUpdate({ callback_query: groupTap("u:lift:2") }, env);
  assert.equal(await isBlocked(db), 0);
  assert.equal((await db.prepare("SELECT keyword_exempt FROM users WHERE user_id = '2'").first()).keyword_exempt, 1);
  assert.deepEqual(buttonData(calls.filter((call) => call.method === "editMessageReplyMarkup").at(-1).payload), ["noop"]);
  calls.length = 0;
  await processUpdate({ callback_query: groupTap("noop") }, env);
  assert.deepEqual(calls.map((call) => call.method), ["answerCallbackQuery"]);
}));

test("私訊模式的使用者標頭附按鈕，封鎖後卡片改為可解封", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db, false), MESSAGE_INTERVAL_SECONDS: "0" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ message: userMessage(20, { text: "你好" }) }, env);
  assert.deepEqual(buttonData(calls.find((call) => call.method === "sendMessage").payload), ["u:ask:2"]);
  await processUpdate({ callback_query: adminTap("u:block:2") }, env);
  const edit = calls.filter((call) => call.method === "editMessageText").at(-1).payload;
  assert.ok(edit.text.includes(t("zh", "blockedStatus")));
  assert.deepEqual(buttonData(edit), ["u:free:2"]);
  await processUpdate({ callback_query: adminTap("u:free:2") }, env);
  assert.equal(await isBlocked(db), 0);
}));

test("設定按鈕寫入目標狀態，重複點擊結果相同，可再切換回來", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), AI: { run: async () => ({ response: "" }) } }, calls = [];
  globalThis.fetch = recordCalls(calls);
  const setting = () => db.prepare("SELECT block_notice, ai_filter, ai_threshold, blocked_types FROM bot_settings").first();
  for (let tap = 0; tap < 2; tap += 1) { await nextTick(); await processUpdate({ callback_query: groupTap("s:notice:0") }, env); }
  await nextTick(); await processUpdate({ callback_query: groupTap("s:threshold:80") }, env);
  assert.ok(calls.filter((call) => call.method === "editMessageText").at(-1).payload
    .reply_markup.inline_keyboard.flat().some((item) => item.text === "✅ 80%"));
  await nextTick(); await processUpdate({ callback_query: groupTap("s:type_contact:0") }, env);
  await nextTick(); await processUpdate({ callback_query: groupTap("s:threshold:12") }, env);
  let row = await setting();
  assert.deepEqual([row.block_notice, row.ai_threshold, JSON.parse(row.blocked_types)], [0, 80, ["poll", "checklist", "buttons"]]);
  await nextTick(); await processUpdate({ callback_query: groupTap("s:notice:1") }, env);
  assert.equal((await setting()).block_notice, 1);
}));

test("按鈕只認管理者與管理位置；內容未變不算失敗，其他失敗會提示", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  await processUpdate({ callback_query: groupTap("u:block:2", { from: { id: 9, is_bot: false } }) }, env);
  assert.deepEqual(calls.map((call) => [call.method, call.payload.text]), [["answerCallbackQuery", t("zh", "adminOnly")]]);
  await processUpdate({ callback_query: adminTap("u:block:2", { message: { message_id: 1, chat: { id: -1009, type: "supergroup" } } }) }, env);
  assert.equal(await isBlocked(db), 0);

  let description = "Bad Request: message is not modified";
  const answers = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/answerCallbackQuery")) { answers.push(JSON.parse(init.body).text); return telegramResponse(true); }
    return telegramResponse(null, 400, description);
  };
  await processUpdate({ callback_query: adminTap("m:filters") }, env);
  assert.deepEqual(answers, [undefined]);
  description = "Bad Request: message can't be edited";
  await assert.rejects(processUpdate({ callback_query: adminTap("m:filters") }, env));
  assert.equal(answers.at(-1), t("zh", "actionFailed"));
}));

test("封鎖按鈕重試時話題與卡片已刪除，仍視為成功", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  db.database.exec("UPDATE users SET blocked = 1, topic_id = NULL WHERE user_id = '2'");
  const answers = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).endsWith("/answerCallbackQuery")) { answers.push(JSON.parse(init.body).text); return telegramResponse(true); }
    return telegramResponse(null, 400, "Bad Request: message to edit not found");
  };
  await processUpdate({ callback_query: groupTap("u:block:2") }, auditEnv(db));
  assert.deepEqual(answers, [t("zh", "blocked")]);
}));

test("清單面板在資料達到上限時仍不超過 Telegram 單則長度", () => withDatabaseMock(async (db) => {
  const calls = [];
  globalThis.fetch = recordCalls(calls);
  const insert = db.database.prepare(`INSERT INTO users(user_id,first_name,last_name,username,blocked,blocked_keyword,created_at,updated_at)
    VALUES (?,?,?,?,1,?,1,1)`);
  for (let i = 0; i < 40; i += 1) insert.run(String(7000000000 + i), "名".repeat(64), "姓".repeat(64), "u".repeat(32),
    JSON.stringify({ kind: "pattern", detail: "規".repeat(200) }));
  db.database.prepare("UPDATE bot_settings SET ai_keywords = ?, spam_patterns = ?, blocked_keywords = ?").run(
    JSON.stringify(Array.from({ length: 100 }, (_, i) => ({ word: `${i}${"詞".repeat(17)}`, user: "1" }))),
    JSON.stringify(Array.from({ length: 30 }, (_, i) => `${i}${"a".repeat(190)}`)),
    JSON.stringify(Array.from({ length: 500 }, (_, i) => `${i}${(i < 200 ? "😀" : "詞").repeat(27)}`)));
  for (const language of ["zh", "ja", "en"]) for (const panel of ["m:blocked", "m:regex", "m:learned",
    ...Array.from({ length: 8 }, (_, page) => `m:keywords:${page}`)]) {
    await processUpdate({ callback_query: adminTap(panel) }, { ...auditEnv(db), BOT_LANGUAGE: language });
    const { text } = calls.filter((call) => call.method === "editMessageText").at(-1).payload;
    assert.ok(text.replace(/<[^>]+>/g, "").length <= 4096, `${language} ${panel} ${text.length}`);
  }
}));

test("關鍵字上限 500 個，清單每頁 100 個；加詞後顯示最後一頁，每個詞都查得到也都生效", () => withDatabaseMock(async (db) => {
  const calls = [], env = auditEnv(db);
  globalThis.fetch = recordCalls(calls);
  const words = Array.from({ length: 499 }, (_, i) => `詞${i}號`);
  db.database.prepare("UPDATE bot_settings SET blocked_keywords = ?").run(JSON.stringify(words));
  const listed = (payload) => payload.text.split("\n")[1].split(", ");
  const open = async (data) => {
    await processUpdate({ callback_query: adminTap(data) }, env);
    return calls.filter((call) => call.method === "editMessageText").at(-1).payload;
  };
  await processUpdate({ message: adminInput(11, "keywords_add", "最後一詞") }, env);
  assert.equal((await storedKeywords(db)).length, 500);
  const sent = calls.filter((call) => call.method === "sendMessage").at(-1).payload;
  assert.equal(listed(sent).at(-1), "最後一詞");
  assert.deepEqual(buttonData(sent).slice(0, 2), ["m:keywords:3", "noop"]);

  const seen = [];
  for (let page = 0; page < 5; page += 1) seen.push(...listed(await open(`m:keywords:${page}`)));
  assert.deepEqual(seen, [...words, "最後一詞"]);
  assert.deepEqual(buttonData(await open("m:keywords")).slice(0, 3), ["noop", "m:keywords:1", "i:keywords_add"]);
  assert.equal(listed(await open("m:keywords:99")).at(-1), "最後一詞");

  await processUpdate({ message: adminInput(12, "keywords_add", "超過了") }, env);
  assert.ok(lastText(calls).startsWith("⚠️ "));
  assert.equal((await storedKeywords(db)).length, 500);
  await processUpdate({ message: userMessage(20, { text: "看看最後一詞吧" }) }, env);
  assert.equal(await isBlocked(db), 1);
}));

test("管理選單會替還開著的舊話題補上資訊卡按鈕，失敗不影響選單", () => withDatabaseMock(async (db) => {
  db.database.exec(`INSERT INTO users(user_id,topic_id,topic_card_message_id,blocked,created_at,updated_at) VALUES
    ('2',72,301,0,1,3),('3',73,302,0,1,2),('4',74,303,1,1,1),('5',75,0,0,1,1),('6',NULL,NULL,0,1,1)`);
  const calls = [], record = recordCalls(calls);
  globalThis.fetch = async (url, init) => {
    const response = await record(url, init);
    return calls.at(-1).payload.message_id === 302 ? telegramResponse(null, 400, "Bad Request: MESSAGE_ID_INVALID") : response;
  };
  await processUpdate({ message: groupMessage(10, "/start") }, auditEnv(db));
  const edits = calls.filter((call) => call.method === "editMessageReplyMarkup").map((call) => call.payload);
  assert.deepEqual(edits.map((payload) => [payload.chat_id, payload.message_id]), [["-1001", 301], ["-1001", 302]]);
  assert.deepEqual(buttonData(edits[0]), ["u:ask:2", "u:close:2"]);
}));

test("封鎖清單每頁 20 人，/unblock 只在說明出現一次；私訊、General 與話題都能解除，其他人不行，且不列入選單", () => withDatabaseMock(async (db) => {
  const calls = [], env = auditEnv(db);
  globalThis.fetch = recordCalls(calls);
  const insert = db.database.prepare("INSERT INTO users(user_id,first_name,blocked,created_at,updated_at) VALUES (?,?,1,1,?)");
  for (let id = 5; id < 26; id += 1) insert.run(String(id), `人${id}`, 100 - id);
  const panel = () => calls.filter((call) => call.method === "editMessageText").at(-1).payload;
  await processUpdate({ callback_query: groupTap("m:blocked") }, env);
  assert.deepEqual(buttonData(panel()), ["noop", "m:blocked:1", "m:main"]);
  assert.equal(panel().text.match(/<code>/g).length, 20);
  assert.equal(panel().text.match(/\/unblock/g).length, 1);
  await processUpdate({ callback_query: groupTap("m:blocked:1") }, env);
  assert.ok(panel().text.includes("<code>25</code>｜"));
  assert.deepEqual(buttonData(panel()), ["m:blocked:0", "noop", "m:main"]);

  await processUpdate({ message: groupMessage(30, "/unblock 25", { from: { id: 9, is_bot: false } }) }, env);
  assert.equal(await isBlocked(db, "25"), 1);
  for (const [message, id] of [[adminMessage(31, "/unblock 25"), "25"], [groupMessage(32, "/unblock 24"), "24"], [adminTopicMessage(33, "/unblock 23", 72), "23"]]) {
    await processUpdate({ message }, env);
    assert.equal(await isBlocked(db, id), 0);
    assert.deepEqual([calls.at(-1).payload.chat_id, calls.at(-1).payload.message_thread_id, calls.at(-1).payload.text],
      [message.chat.id, message.message_thread_id, t("zh", "unblocked")]);
  }
  await processUpdate({ message: adminMessage(34, "/unblock 25") }, env);
  assert.equal(calls.at(-1).payload.text, t("zh", "notBlocked"));
  await processUpdate({ message: adminMessage(35, "/unblock") }, env);
  assert.ok(calls.at(-1).payload.text.startsWith(t("zh", "blockedList")));
  await processUpdate({ message: adminMessage(36, "/start") }, env);
  assert.ok(calls.filter((call) => call.method === "setMyCommands").every((call) => call.payload.commands.every((item) => item.command === "start")));
}));
test("對方編輯訊息但轉送副本已不存在時仍回報錯誤，不當成按鈕重試略過", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  db.database.exec("INSERT INTO message_map VALUES ('2',90,'-1001',700,'2',1); UPDATE users SET keyword_exempt = 1");
  globalThis.fetch = async () => telegramResponse(null, 400, "Bad Request: message to edit not found");
  await assert.rejects(processUpdate({ edited_message: userMessage(90, { text: "改" }) }, auditEnv(db)), /message to edit not found/);
}));

test("點編輯後原選單變成提示，下一則訊息直接當作輸入；返回、其他按鈕或指令會取消", () => withDatabaseMock(async (db) => {
  const env = auditEnv(db), calls = [];
  globalThis.fetch = recordCalls(calls);
  const waiting = async () => (await db.prepare("SELECT input_prompts FROM bot_settings").first()).input_prompts;
  const say = (id, text, extra = {}) => processUpdate({ message: adminMessage(id, text, { date: Math.floor(Date.now() / 1000), ...extra }) }, env);
  const general = { chat: { id: -1001, type: "supergroup", is_forum: true } };
  const savedReply = async () => (await db.prepare("SELECT keyword_reply FROM bot_settings").first()).keyword_reply;

  await processUpdate({ callback_query: adminTap("i:reply") }, env);
  assert.deepEqual(calls.map((call) => call.method), ["editMessageText", "answerCallbackQuery"]);
  assert.equal(JSON.stringify(calls).includes("force_reply"), false);
  await say(20, "群組裡的話", general);
  assert.equal(await savedReply(), null);
  calls.length = 0;
  await say(21, "再見");
  assert.equal(await savedReply(), "再見");
  assert.deepEqual(calls.map((call) => call.method), ["sendMessage", "deleteMessage"]);
  assert.deepEqual([calls[1].payload.message_id, await waiting()], [500, ""]);
  await say(22, "不是輸入");
  assert.equal(await savedReply(), "再見");

  for (const cancel of [() => processUpdate({ callback_query: adminTap("m:reply") }, env), () => say(23, "/start"), () => say(24, "/unblock")]) {
    await processUpdate({ callback_query: adminTap("i:reply") }, env);
    assert.ok(await waiting());
    await cancel();
    assert.equal(await waiting(), "");
  }

  // Messages in a user's topic still go to that user while General is waiting for input.
  seedAuditUser(db);
  await processUpdate({ callback_query: groupTap("i:reply") }, env);
  calls.length = 0;
  await say(25, "給使用者", { ...general, message_thread_id: 72, is_topic_message: true });
  assert.ok(calls.some((call) => call.method === "copyMessage"));
  assert.ok(await waiting());
  await say(26, "新回覆", { ...general, reply_to_message: { message_id: 501 } });
  assert.equal(await savedReply(), "新回覆");
  // Editing the typed value afterwards neither changes the setting nor fails.
  await processUpdate({ edited_message: adminMessage(26, "改字", general) }, env);
  assert.equal(await savedReply(), "新回覆");
}));

test("提示文字只由變數設定，只用於部署語言；選單不能修改；傳訊間隔可用按鈕調整", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), WELCOME_MESSAGE: "變數歡迎", BLOCKED_MESSAGE: "變數封鎖", RATE_LIMIT_MESSAGE: "變數過快", MESSAGE_INTERVAL_SECONDS: "7" }, calls = [];
  globalThis.fetch = recordCalls(calls);
  const welcome = async (id) => {
    calls.length = 0;
    await processUpdate({ message: userMessage(id, { text: "/start" }) }, env);
    return lastText(calls);
  };
  // Texts saved from the menu of v1.9.0 no longer apply, and its buttons lead to the main menu.
  db.database.exec("UPDATE bot_settings SET welcome_text = '舊設定'");
  assert.equal(await welcome(10), "變數歡迎");
  db.database.exec("INSERT INTO users(user_id,language,created_at,updated_at) VALUES ('2','en',1,1)");
  assert.equal(await welcome(14), t("en", "welcome"));
  db.database.exec("DELETE FROM users");
  for (const old of ["m:custom", "m:txt_welcome", "m:manual_reply", "s:manual_reply:0"]) {
    calls.length = 0;
    await processUpdate({ callback_query: adminTap(old) }, env);
    assert.deepEqual(buttonData(calls[0].payload), ["m:filters", "m:reply", "m:blocked", "m:status", "m:help"], old);
  }
  calls.length = 0;
  await processUpdate({ callback_query: adminTap("i:txt_welcome") }, env);
  await processUpdate({ callback_query: adminTap("i:manual_reply") }, env);
  assert.deepEqual(calls.map((call) => call.method), ["answerCallbackQuery", "answerCallbackQuery"]);
  db.database.exec("INSERT INTO users(user_id,blocked,created_at,updated_at) VALUES ('2',1,1,1)");
  calls.length = 0;
  await processUpdate({ message: userMessage(21, { text: "在嗎" }) }, env);
  assert.equal(lastText(calls), "變數封鎖");

  await processUpdate({ callback_query: adminTap("m:interval") }, env);
  assert.ok(lastText(calls).includes("7 秒"));
  await processUpdate({ callback_query: adminTap("s:interval:30") }, env);
  await nextTick(); await processUpdate({ callback_query: adminTap("s:interval:99") }, env);
  assert.equal((await db.prepare("SELECT message_interval FROM bot_settings").first()).message_interval, 30);
  const other = (id) => userMessage(id, { chat: { id: 3, type: "private" }, from: { id: 3, is_bot: false, first_name: "乙" }, text: "你好" });
  await processUpdate({ message: other(30) }, env);
  calls.length = 0;
  await processUpdate({ message: other(31) }, env);
  assert.deepEqual(calls.map((call) => call.payload.text), ["變數過快"]);
}));

test("答題驗證預設關閉，舊的 captcha_enabled 不會打開它；開啟後答對才轉送、答錯封鎖，既有聯絡人不受影響", () => withDatabaseMock(async (db) => {
  seedAuditUser(db);
  db.database.exec("UPDATE users SET captcha_verified = 1; UPDATE bot_settings SET captcha_enabled = 1");
  const calls = [], ai = { asked: 0 };
  const env = { ...auditEnv(db), MESSAGE_INTERVAL_SECONDS: "0", AI: { run: async () => { ai.asked++; return { response: "{\"is_spam\": false, \"confidence\": 0}" }; } } };
  globalThis.fetch = recordCalls(calls);
  const from = (user, id, extra) => processUpdate({ message: userMessage(id, { chat: { id: user, type: "private" }, from: { id: user, is_bot: false, first_name: "丙" }, ...extra }) }, env);
  const relayed = () => calls.splice(0).filter((call) => call.method === "copyMessage").length;
  const row = (user) => db.prepare("SELECT * FROM users WHERE user_id = ?").bind(String(user)).first();
  const question = (code) => `${Math.floor(code / 100)} + ${code % 100} = ?`;
  const answer = (code) => String(Math.floor(code / 100) + code % 100);
  await from(3, 10, { text: "你好" });
  assert.equal(relayed(), 1);

  await processUpdate({ callback_query: adminTap("s:quiz:1") }, env);
  calls.length = 0; ai.asked = 0;
  await from(2, 11, { text: "舊聯絡人" });
  await from(3, 12, { text: "剛才轉送過" });
  assert.equal(relayed(), 2);

  ai.asked = 0;
  await from(4, 20, { text: "想請教" });
  const code = (await row(4)).captcha_code;
  assert.equal(lastText(calls), t("zh", "quizAsk").replace("{question}", question(code)));
  // A retried update repeats the same question; media while waiting is ignored and costs no attempt.
  await from(4, 20, { text: "想請教" });
  assert.ok(lastText(calls).includes(question(code)));
  calls.length = 0;
  await from(4, 21, { photo: [{}] });
  assert.deepEqual([calls.length, await isBlocked(db, "4")], [0, 0]);
  // Text sent before the question could be read is not judged.
  await from(4, 22, { text: "在嗎" });
  assert.deepEqual([calls.length, (await row(4)).captcha_code, await isBlocked(db, "4")], [0, code, 0]);
  await from(4, 23, { text: ` ${answer(code).replace(/\d/g, (digit) => String.fromCharCode(0xff10 + Number(digit)))} ` });
  assert.equal(lastText(calls), t("zh", "quizPassed"));
  await from(4, 23, { text: answer(code) });
  assert.equal(relayed(), 0);
  assert.equal(ai.asked, 0);
  await from(4, 24, { text: "正式內容" });
  assert.deepEqual([relayed(), ai.asked], [1, 1]);

  // A wrong answer blocks once, with the reason in the notice and the blocked list; an expired question is replaced.
  await from(5, 30, { text: "嗨" });
  db.database.exec("UPDATE users SET captcha_until = 1 WHERE user_id = '5'");
  await from(5, 31, { text: "再來" });
  assert.deepEqual([lastText(calls).includes(question((await row(5)).captcha_code)), await isBlocked(db, "5")], [true, 0]);
  db.database.exec("UPDATE users SET captcha_until = captcha_until - 10, captcha_last_at = captcha_last_at - 10 WHERE user_id = '5'");
  // The question never arrived: ask again instead of blocking.
  db.database.exec("UPDATE users SET captcha_last_at = 0 WHERE user_id = '5'");
  calls.length = 0;
  await from(5, 33, { text: "錯" });
  assert.deepEqual([calls.length, await isBlocked(db, "5")], [1, 0]);
  db.database.exec("UPDATE users SET captcha_until = captcha_until - 10, captcha_last_at = captcha_last_at - 10 WHERE user_id = '5'");
  calls.length = 0;
  await from(5, 34, { text: "錯" });
  await from(5, 34, { text: "錯" });
  assert.equal(await isBlocked(db, "5"), 1);
  assert.equal(calls.length, 1);
  assert.ok(lastText(calls).includes(t("zh", "blockedByQuiz")));
  await processUpdate({ callback_query: adminTap("m:blocked") }, env);
  assert.ok(lastText(calls).includes(t("zh", "blockedByQuizShort")));
  await processUpdate({ message: adminMessage(35, "/unblock 5") }, env);
  calls.length = 0;
  await from(5, 36, { text: "解封後" });
  assert.equal(relayed(), 1);

  // Text rules still block, and an unblocked user is not asked.
  await processUpdate({ message: adminInput(40, "keywords_add", "加群") }, env);
  await from(6, 41, { text: "加群" });
  assert.equal(await isBlocked(db, "6"), 1);
  await processUpdate({ message: adminMessage(42, "/unblock 6") }, env);
  calls.length = 0;
  await from(6, 43, { text: "正常" });
  assert.equal(relayed(), 1);

  // Both addends have two digits. Switched off by another Worker, a pending question no longer blocks anyone.
  for (let id = 0; id < 20; id += 1) {
    await from(100 + id, 200 + id, { text: "嗨" });
    const packed = (await row(100 + id)).captcha_code;
    assert.ok(packed >= 1010 && packed <= 9999 && packed % 100 >= 10, String(packed));
  }
  db.database.exec("UPDATE bot_settings SET quiz_enabled = 0; UPDATE users SET captcha_until = captcha_until - 10, captcha_last_at = captcha_last_at - 10 WHERE user_id = '100'");
  calls.length = 0;
  await from(100, 230, { text: "不是答案" });
  assert.deepEqual([relayed(), await isBlocked(db, "100")], [1, 0]);

  // The menu only switches the check on and off, in place.
  await nextTick(); await processUpdate({ callback_query: adminTap("s:quiz:1") }, env);
  const panel = calls.findLast((call) => call.payload.reply_markup?.inline_keyboard);
  assert.ok(panel.payload.text.includes(t("zh", "quizControls")));
  assert.ok(buttonData(panel.payload).includes("s:quiz:0"));
  await nextTick(); await processUpdate({ callback_query: adminTap("s:quiz:0") }, env);
  calls.length = 0;
  await from(8, 60, { text: "直接聯絡" });
  assert.equal(relayed(), 1);
}));

test("AI 門檻升級：新安裝預設 70，舊值進位到新的選項", () => withDatabaseMock(async (db) => {
  const read = async () => (await db.prepare("SELECT ai_threshold FROM bot_settings").first()).ai_threshold;
  assert.equal(await read(), 70);
  const { readFileSync } = await import("node:fs");
  const sql = readFileSync(new URL("../migrations/0017_ai_threshold_steps.sql", import.meta.url), "utf8");
  for (const [before, after] of [[50, 60], [60, 60], [65, 70], [75, 80], [80, 80], [85, 90], [95, 90], [99, 90]]) {
    db.database.prepare("UPDATE bot_settings SET ai_threshold = ?").run(before);
    db.database.exec(sql);
    assert.equal(await read(), after, String(before));
  }
}));

test("開關寫明開啟或關閉（訊息類型為封鎖或放行）、原地切換並留在同一頁；主選單與過濾設定只有兩個直接切換的按鈕", () => withDatabaseMock(async (db) => {
  const env = { ...auditEnv(db), AI: { run: async () => ({ response: "" }) } }, calls = [];
  globalThis.fetch = recordCalls(calls);
  db.database.prepare("UPDATE bot_settings SET keyword_reply = '甲'").run();
  const tap = async (data) => {
    calls.length = 0;
    await nextTick(); await processUpdate({ callback_query: adminTap(data) }, env);
    return calls.find((call) => call.method === "editMessageText").payload;
  };
  const buttons = (panel) => panel.reply_markup.inline_keyboard.flat();
  for (const name of ["filters", "learned", "ai", "types", "reply"]) {
    const switches = buttons(await tap(`m:${name}`)).filter((item) => /^s:(?!threshold)/.test(item.callback_data));
    assert.ok(switches.length, name);
    for (const { text, callback_data } of switches) {
      const target = callback_data.at(-1);
      const next = buttons(await tap(callback_data)).find((item) => item.callback_data === `${callback_data.slice(0, -1)}${1 - target}`);
      const [on, off] = name === "types" ? ["typeBlock", "typeAllow"] : ["filterOn", "filterOff"];
      const [state, flipped] = target === "1" ? [off, on] : [on, off];
      assert.ok(text.endsWith(`：${t("zh", state)}`), text);
      assert.equal(next?.text.replace("🔕", "🔔"), text.replace("🔕", "🔔").replace(t("zh", state), t("zh", flipped)), callback_data);
    }
  }
  assert.deepEqual(buttons(await tap("m:reply")).map((item) => item.text), ["✏️ 回覆內容", "💬 回覆開關：關閉", "↩️ 返回"]);
  const direct = async (name) => buttons(await tap(`m:${name}`)).map((item) => item.callback_data).filter((data) => data.startsWith("s:"));
  assert.deepEqual([await direct("main"), (await direct("filters")).map((data) => data.split(":")[1])], [[], ["quiz", "notice"]]);
}));

test("處理狀態的 Webhook 待處理數不含這次查詢本身", async () => {
  for (const [reported, shown] of [[0, 0], [1, 0], [3, 2]]) await withDatabaseMock(async (db) => {
    let text;
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/getWebhookInfo")) return telegramResponse({ pending_update_count: reported });
      text = JSON.parse(init.body).text || text; return telegramResponse(true);
    };
    assert.equal((await worker.fetch(callbackRequest(8200, adminTap("m:status")), auditEnv(db))).status, 200);
    assert.ok(text.includes(`${t("zh", "statusPending")}：${shown}\n`), text);
  });
});

test("每 24 小時用 getChat 檢查帳號：只刪確認註銷者的資料，查不到或暫時失敗都保留；升級後立即分批跑完", () => withDatabaseMock(async (db) => {
  const start = Date.parse("2026-12-28T06:00:00Z");
  let clock = start, calls = [];
  Date.now = () => clock;
  const person = (id, extra = {}) => ({ id: Number(id), type: "private", first_name: "甲", can_send_gift: true, ...extra });
  const gone = (id) => ({ id: Number(id), type: "private", first_name: "", accepted_gift_types: {} });
  const answers = { 3: () => telegramResponse(gone(3)), 4: () => telegramResponse(null, 400, "Bad Request: chat not found"),
    5: () => telegramResponse(person(5, { first_name: "" })) };
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop(), { chat_id: id } = JSON.parse(init.body);
    assert.equal(method, "getChat");
    calls.push(id);
    return answers[id]?.() ?? telegramResponse(person(id));
  };
  const tick = async (minutes = 1) => {
    clock += minutes * 60000; calls = [];
    const work = [];
    await worker.scheduled({ cron: "* * * * *", scheduledTime: clock }, auditEnv(db), { waitUntil(promise) { work.push(promise); } });
    await Promise.all(work);
    return calls.length;
  };
  const users = () => db.database.prepare("SELECT user_id FROM users").all().map((row) => row.user_id);
  const now = Math.floor(start / 1000);
  for (let id = 2; id < 27; id += 1) {
    db.database.prepare("INSERT INTO users(user_id, blocked, captcha_verified, created_at, updated_at) VALUES (?, ?, 1, ?, ?)")
      .run(String(id), id === 3 ? 1 : 0, now, now);
  }
  for (const id of ["2", "3"]) {
    db.database.prepare("INSERT INTO message_map VALUES (?, 1, '-1001', ?, ?, ?)").run(id, Number(id), id, now);
    db.database.prepare("INSERT INTO rate_admissions VALUES (?, 0, 'k', ?)").run(id, now);
    db.database.prepare(`INSERT INTO media_groups(source_chat_id, media_group_id, user_id, direction, state, updated_at_ms, created_at)
      VALUES (?, 'g', ?, 'user_to_admin', 'done', 1, ?)`).run(id, id, now);
    db.database.prepare("INSERT INTO media_group_messages VALUES (?, 'g', 1, ?)").run(id, now);
    db.database.prepare("INSERT INTO blocked_messages(user_id, reason, message, created_at) VALUES (?, '{}', '{}', ?)").run(id, now);
  }

  assert.deepEqual([await tick(), await tick(), await tick()], [20, 5, 0]);
  assert.equal(users().length, 24);
  assert.equal(users().includes("3"), false);
  for (const table of ["message_map", "rate_admissions", "media_groups"]) {
    assert.deepEqual(db.database.prepare(`SELECT user_id FROM ${table}`).all().map((row) => row.user_id), ["2"], table);
  }
  assert.equal(db.database.prepare("SELECT COUNT(*) AS n FROM media_group_messages").get().n, 1);
  assert.equal(db.database.prepare("SELECT COUNT(*) AS n FROM blocked_messages").get().n, 2);

  // Not again within 24 hours; then a busy Telegram stops the batch, and the others go first afterwards.
  assert.equal(await tick(23 * 60), 0);
  answers[2] = () => telegramResponse(null, 429, "Too Many Requests");
  assert.equal(await tick(60), 1);
  assert.equal(await tick(), 20);
  assert.equal(calls.includes("2"), false);
  assert.equal(await tick(), 3);
  answers[2] = () => telegramResponse(gone(2));
  assert.equal(await tick(10), 1);
  assert.equal(users().includes("2"), false);
  assert.equal(users().length, 23);
}));

test("帳號註銷判定：任何名稱、使用者名稱、可送禮標記或非預期回應都不算註銷", () => {
  const gone = { id: 7, type: "private", first_name: "" };
  assert.equal(isDeletedAccount(gone, "7"), true);
  for (const chat of [null, true, {}, { ...gone, id: 8 }, { ...gone, type: "group" }, { id: 7, type: "private" },
    { ...gone, first_name: "甲" }, { ...gone, last_name: "甲" }, { ...gone, username: "abcde" }, { ...gone, can_send_gift: true }]) {
    assert.equal(isDeletedAccount(chat, "7"), false, JSON.stringify(chat));
  }
});
