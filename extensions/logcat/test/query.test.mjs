/**
 * 过滤框的写法：tag: / -tag: / level: / pid: / /正则/ 与正文；写错的地方说出来、其余照常生效。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule } from "./support.mjs";

const query = await loadModule("query");

test("空串什么都不限", () => {
  assert.deepEqual(query.parseQuery("   "), { tags: [], excludeTags: [], minimumLevel: null, pids: [], text: "", regex: false, problems: [] });
});

test("tag: / -tag: / level: / pid: 各归各位，其余的字按空格拼成正文", () => {
  const parsed = query.parseQuery("tag:OkHttp  -tag:chatty level:W pid:1234 socket  timeout");
  assert.deepEqual(parsed.tags, ["OkHttp"]);
  assert.deepEqual(parsed.excludeTags, ["chatty"]);
  assert.equal(parsed.minimumLevel, "W");
  assert.deepEqual(parsed.pids, [1234]);
  assert.equal(parsed.text, "socket timeout");
  assert.equal(parsed.regex, false);
  assert.deepEqual(parsed.problems, []);
});

test("前缀不分大小写、值原样；同一个标签不分大小写去重；级别认单词", () => {
  const parsed = query.parseQuery("TAG:Chat tag:chat Level:error");
  assert.deepEqual(parsed.tags, ["Chat"]);
  assert.equal(parsed.minimumLevel, "E");
  assert.equal(query.parseQuery("level:assert").minimumLevel, "F");
  assert.equal(query.parseQuery("level:warning").minimumLevel, "W");
});

test("/正则/：斜杠里可以有空格；有正则时其余的字不再当正文，并说一句", () => {
  const parsed = query.parseQuery("tag:Net /time .*out/");
  assert.equal(parsed.text, "time .*out");
  assert.equal(parsed.regex, true);
  assert.deepEqual(parsed.tags, ["Net"]);
  const extra = query.parseQuery("/a+/ leftover");
  assert.equal(extra.text, "a+");
  assert.match(extra.problems.join(), /其余的字/);
});

test("没收尾的斜杠、只有一根斜杠：当普通正文", () => {
  const path = query.parseQuery("/sdcard/Download");
  assert.equal(path.text, "/sdcard/Download");
  assert.equal(path.regex, false);
  assert.equal(query.parseQuery("a / b").text, "a / b");
  assert.equal(query.parseQuery("/open").regex, false);
});

test("写错的正则：照样交出去（宿主那条不生效），页面上说一句", () => {
  const parsed = query.parseQuery("/([/");
  assert.equal(parsed.regex, true);
  assert.match(parsed.problems.join(), /正则写得不对/);
});

test("不认识的级别、不是数字的 pid：说出来，不吞掉别的条件", () => {
  const parsed = query.parseQuery("level:loud pid:abc pid:0 tag:Ok");
  assert.equal(parsed.minimumLevel, null);
  assert.deepEqual(parsed.pids, []);
  assert.deepEqual(parsed.tags, ["Ok"]);
  assert.equal(parsed.problems.length, 3);
});

test("带冒号的普通文字（网址）照常当正文；只写前缀不算条件", () => {
  assert.equal(query.parseQuery("https://example.com/a").text, "https://example.com/a");
  assert.equal(query.parseQuery("tag:").text, "tag:");
});

test("上限：标签各 16 个、正文 200 字、pid 256 个", () => {
  const many = Array.from({ length: 20 }, (_, index) => `tag:T${index}`).join(" ");
  assert.equal(query.parseQuery(many).tags.length, 16);
  const long = query.parseQuery("x".repeat(250));
  assert.equal(long.text.length, 200);
  assert.match(long.problems.join(), /200/);
});

test("level:W = W E F", () => {
  assert.deepEqual(query.levelsFrom("W"), ["W", "E", "F"]);
  assert.deepEqual(query.levelsFrom("V"), ["V", "D", "I", "W", "E", "F"]);
});
