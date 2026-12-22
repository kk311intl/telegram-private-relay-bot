import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  buildTopicName,
  buildUserCard,
  clampInteger,
  escapeHtml,
  parseCommand,
  truncate,
  truncateWidth
} from "../src/index.js";
import { t } from "../src/i18n.js";

test("parseCommand 支援 bot 後綴並忽略參數", () => {
  assert.equal(parseCommand("/BLOCK@MyBot now"), "block");
  assert.equal(parseCommand("一般訊息"), null);
});

test("buildTopicName 限制名稱長度", () => {
  const name = buildTopicName({ id: 123, first_name: "測".repeat(140) });
  assert.equal(Array.from(name).length, 128);
  assert.ok(name.endsWith("…"));
});

test("buildTopicName 移除換行與雙向控制字元", () => {
  const name = buildTopicName({ id: 123, first_name: "管理\n者\u202e假名" });
  assert.equal(name, "管理 者 假名 · 123");
});

test("buildUserCard 會跳脫 Telegram HTML", () => {
  const card = buildUserCard({ id: 123, first_name: "<測試>", username: "a&b" });
  assert.match(card, /&lt;測試&gt;/);
  assert.match(card, /@a&amp;b/);
  assert.doesNotMatch(card, /<測試>/);
});

test("部署語言控制資料卡和預設名稱", () => {
  assert.match(buildUserCard({ id: 123 }, "ja"), /新しい個別チャット/);
  assert.match(buildUserCard({ id: 123 }, "en"), /New private chat/);
  assert.equal(buildTopicName({ id: 123 }, "en"), "User · 123");
});

test("三種部署語言的文字鍵一致，程式用到的都存在，且不提到已淘汰的指令", () => {
  const texts = readFileSync(new URL("../src/i18n.js", import.meta.url), "utf8");
  const code = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  const [zh, ja, en] = texts.split(/^  (?:zh|ja|en): \{$/m).slice(1)
    .map((part) => [...part.matchAll(/^    (\w+):/gm)].map((match) => match[1]).sort());
  assert.ok(zh.length > 100);
  assert.deepEqual(ja, zh);
  assert.deepEqual(en, zh);
  for (const [, key] of code.matchAll(/(?:\bt\([\w.]+, |\bsay\(|userText\(env, )"(\w+)"/g)) assert.ok(zh.includes(key), key);
  assert.deepEqual([...texts.matchAll(/(?<![\w<*])\/([a-z]+)/g)].map((match) => match[1]).filter((name) => !["start", "unblock"].includes(name)), []);
  assert.equal(t(undefined, "welcome"), t("zh", "welcome"));
});

test("三語資料卡使用對應標點並保留 HTML 跳脫", () => {
  for (const language of ["zh", "ja", "en"]) {
    const separator = language === "en" ? ": " : "：";
    const card = buildUserCard({ id: 123, first_name: "<Example>", username: "a&b" }, language);
    assert.equal(t(language, "fieldSeparator"), separator);
    assert.ok(card.includes(`User ID${separator}<code>123</code>`));
    assert.ok(card.includes(`${t(language, "name")}${separator}&lt;Example&gt;`));
    assert.ok(card.includes(`${t(language, "username")}${separator}@a&amp;b`));
    if (language === "en") assert.doesNotMatch(card, /：/);
  }
});

test("狀態標題與英文歡迎訊息用語", () => {
  for (const language of ["zh", "ja", "en"]) assert.doesNotMatch(t(language, "adminStatus"), /D1/);
  assert.doesNotMatch(t("en", "welcome"), /\bwe\b|we'll/i);
});

test("escapeHtml 跳脫特殊字元", () => {
  assert.equal(escapeHtml('<a href="x">&'), "&lt;a href=&quot;x&quot;&gt;&amp;");
});

test("truncate 不拆散 Unicode 字元", () => {
  assert.equal(truncate("甲乙丙丁", 3), "甲乙…");
});

test("truncateWidth 依顯示寬度截斷，中文與符號算兩格", () => {
  assert.equal(truncateWidth("Liam Club1", 10), "Liam Club1");
  assert.equal(truncateWidth("Vera Mitchell", 10), "Vera Mit…");
  assert.equal(truncateWidth("回收♻网du亏损", 10), "回收♻网…");
  assert.equal(truncateWidth("兴娜小郎君", 10), "兴娜小郎君");
  assert.equal(truncateWidth("", 10), "");
});

test("clampInteger 套用範圍與預設值", () => {
  assert.equal(clampInteger("99", 0, 60, 2), 60);
  assert.equal(clampInteger("bad", 0, 60, 2), 2);
});
