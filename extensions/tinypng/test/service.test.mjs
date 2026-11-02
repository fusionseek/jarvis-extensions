/**
 * 对着构建产物跑：宿主替身经 `files.actions` 调 `describe / run`。
 * **从不联网**：`net.fetch` 全由 `fakeNet()` 回答——它照宿主的规矩拦白名单之外的主机、只认这一次调用颁的句柄、只把 2xx 存成产物。
 */
import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestHost, fakeNet } from "../../../sdk/dist/testing.js";

const here = dirname(fileURLToPath(import.meta.url));
const shrinkURL = "https://api.tinify.com/shrink";
const encode = (text) => Buffer.from(text, "utf8").toString("base64");

/** 这一次测试里存着的 API key（钥匙串里的 secret 偏好）；`undefined` = 没填。 */
let apiKey;
/** 原图名 → `/shrink` 怎么答；没写的照常压到一半大小。 */
let behaviour;
/** 下载地址 → 怎么答；没写的照常 200。 */
let downloads;
let monthly;

const net = fakeNet({
  hosts: ["api.tinify.com"],
  reply(request) {
    if (request.method === "POST" && request.url === shrinkURL) {
      const file = request.bodyFile.file;
      monthly += 1;
      const special = behaviour[file.name];
      if (special) return { headers: { "Compression-Count": String(monthly) }, ...special(file) };
      const id = request.bodyFile.handle.slice(-6);
      const output = { size: Math.floor(file.size / 2), type: "image/png", width: 100, height: 100, ratio: 0.5, url: `https://api.tinify.com/output/${id}` };
      return {
        status: 201,
        headers: { Location: output.url, "compression-count": String(monthly) },
        text: JSON.stringify({ input: { size: file.size, type: "image/png" }, output }),
      };
    }
    if (request.method === "GET" && request.url.startsWith("https://api.tinify.com/output/")) {
      const special = downloads[request.url];
      if (special) return special(request);
      return { status: 200, headers: { "Content-Type": "image/png" }, byteCount: 500 };
    }
    return { status: 404, text: '{"error":"Not found","message":"No such endpoint"}' };
  },
});

const host = createTestHost({
  async: {
    ...net.stubs,
    "preferences.get": ({ key }) => (key === "apiKey" ? apiKey ?? null : null),
  },
  sync: {
    "text.base64.encode": ({ text }) => encode(text),
  },
});
await import(join(here, "..", "dist", "extension.js"));

const directory = "dir-0123456789abcdef0123456789abcdef";
const handle = (index) => `file-${String(index).padStart(32, "0")}`;
const image = (index, name, size = 1000) => ({
  file: handle(index),
  name,
  extension: name.slice(name.lastIndexOf(".") + 1).toLowerCase(),
  category: "image",
  size,
  folder: false,
});
const run = (files, preferences = { suffix: "-tiny" }) =>
  host.callService({ point: "files.actions", service: "tinify", method: "run", granted: ["network.https"], preferences, request: { action: "compress", files, directory } });
const uploads = () => net.sent.filter((request) => request.method === "POST");
const fetched = () => net.sent.filter((request) => request.method === "GET");

beforeEach(() => {
  apiKey = "  test-key  ";
  behaviour = {};
  downloads = {};
  monthly = 10;
  net.calls.length = 0;
  net.sent.length = 0;
  net.saved.length = 0;
});

test("describe：没填 key 也报这个动作（用户在转盘上看得见它）；不要授权、不联网", async () => {
  apiKey = undefined;
  const outcome = await host.callService({ point: "files.actions", service: "tinify", method: "describe" });
  assert.equal(outcome.result.ok, true);
  assert.deepEqual(outcome.result.value.actions.map((action) => action.id), ["compress"]);
  assert.equal(net.calls.length, 0);
});

test("run：一张一张传上去、取回来；产物叫「原名 + 后缀」，进度每张 0.5 → 1，汇总带本月已用", async () => {
  const outcome = await run([image(1, "a.png", 1000), image(2, "IMG_2.JPG", 3000)]);
  assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result.value.outputs, ["a-tiny.png", "IMG_2-tiny.JPG"]);
  assert.equal(outcome.result.value.message, "2 张，省下 75%；本月已用 12 张");

  const [first, second] = uploads();
  assert.equal(first.headers.Authorization, `Basic ${encode("api:test-key")}`, "key 去掉首尾空白，HTTP Basic api:<key>");
  assert.equal(first.headers["Content-Type"], "image/png");
  assert.equal(second.headers["Content-Type"], "image/jpeg");
  assert.deepEqual(uploads().map((request) => request.bodyFile.handle), [handle(1), handle(2)], "请求体是宿主颁的那两个文件");
  assert.ok(uploads().every((request) => request.body === undefined));
  assert.deepEqual(fetched().map((request) => request.saveTo), [
    { directory, output: "a-tiny.png" },
    { directory, output: "IMG_2-tiny.JPG" },
  ]);
  assert.ok(fetched().every((request) => request.headers.Authorization === first.headers.Authorization), "下载也带认证");
  assert.deepEqual(net.sent.map((request) => request.method), ["POST", "GET", "POST", "GET"], "并发 1：传一张、取一张");

  const perFile = outcome.progress.flatMap((progress) => progress.files ?? []);
  assert.deepEqual(perFile.filter((entry) => entry.index === 0).map((entry) => entry.fraction), [0, 0.5, 1]);
  assert.deepEqual(perFile.filter((entry) => entry.index === 1).map((entry) => entry.fraction), [0, 0.5, 1]);
  assert.equal(outcome.progress.at(-1).fraction, 1);
  assert.match(outcome.progress.find((progress) => progress.files?.[0]?.index === 1).message, /^第 2 \/ 2 张：IMG_2\.JPG$/);
});

test("run：压完不比原图小的那张不取回来、不交产物；全都压不动时那一句交给 Jarvis 写给用户", async () => {
  behaviour["big.png"] = (file) => ({
    status: 201,
    text: JSON.stringify({ input: { size: file.size }, output: { size: file.size, url: "https://api.tinify.com/output/same" } }),
  });
  const mixed = await run([image(1, "big.png"), image(2, "ok.png")]);
  assert.deepEqual(mixed.result.value.outputs, ["ok-tiny.png"]);
  assert.match(mixed.result.value.message, /1 张已经压不动了/);
  assert.deepEqual(fetched().map((request) => request.saveTo.output), ["ok-tiny.png"], "压不动的那张没去取");

  const only = await run([image(1, "big.png")]);
  assert.equal(only.result.ok, true);
  assert.deepEqual(only.result.value.outputs, []);
  assert.match(only.result.value.message, /^这张已经压不动了/);
});

test("run：401 停下整批——后面每一张都会一样，不再传", async () => {
  behaviour["a.png"] = () => ({ status: 401, text: '{"error":"Unauthorized","message":"Credentials are invalid."}' });
  const outcome = await run([image(1, "a.png"), image(2, "b.png"), image(3, "c.png")]);
  assert.equal(outcome.result.ok, false);
  assert.equal(outcome.result.error.message, "API key 不对");
  assert.equal(uploads().length, 1);
});

test("run：429 在第二张——第一张照常交，剩下的不传，汇总写额度用完", async () => {
  behaviour["b.png"] = () => ({ status: 429, text: '{"error":"Too many requests","message":"Your monthly limit has been exceeded"}' });
  const outcome = await run([image(1, "a.png"), image(2, "b.png"), image(3, "c.png")]);
  assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result.value.outputs, ["a-tiny.png"]);
  assert.equal(outcome.result.value.message, "1 张，省下 50%；本月已用 12 张；这个 key 本月的额度用完了，剩下 2 张没压");
  assert.equal(uploads().length, 2);
});

test("run：415 与网络失败只算那一张，后面的照常压", async () => {
  behaviour["fake.png"] = () => ({ status: 415, text: '{"error":"Unsupported media type","message":"File type is not supported."}' });
  const outcome = await run([image(1, "fake.png"), image(2, "ok.webp")]);
  assert.deepEqual(outcome.result.value.outputs, ["ok-tiny.webp"]);
  assert.match(outcome.result.value.message, /1 张没压成（fake\.png：TinyPNG 不收这种文件）/);

  net.failNext({ code: "host.failure", message: "请求失败", detail: "The Internet connection appears to be offline." });
  const offline = await run([image(1, "a.png")]);
  assert.equal(offline.result.ok, false);
  assert.equal(offline.result.error.message, "a.png：请求失败：The Internet connection appears to be offline.");
});

test("run：取回来那一步出错（非 2xx 不存成产物）写服务给的那一句", async () => {
  downloads[`https://api.tinify.com/output/${handle(1).slice(-6)}`] = () => ({ status: 404, text: '{"error":"Not found","message":"Output has expired."}' });
  const outcome = await run([image(1, "a.png")]);
  assert.equal(outcome.result.ok, false);
  assert.equal(outcome.result.error.message, "a.png：Output has expired.");
  assert.equal(net.saved.length, 0);
});

test("run：TinyPNG 给的下载地址不在 api.tinify.com 上就不去取", async () => {
  behaviour["a.png"] = () => ({ status: 201, text: JSON.stringify({ input: { size: 1000 }, output: { size: 10, url: "https://api.tinify.com.evil.tld/x" } }) });
  const outcome = await run([image(1, "a.png")]);
  assert.equal(outcome.result.ok, false);
  assert.match(outcome.result.error.message, /不在 api\.tinify\.com 上/);
  assert.equal(fetched().length, 0);
});

test("run：没填 key 时报去哪儿填，一个请求都不发", async () => {
  apiKey = undefined;
  const missing = await run([image(1, "a.png")]);
  assert.equal(missing.result.ok, false);
  assert.equal(missing.result.error.message, "先在 设置 · 文件 · TinyPNG 里填 API key");
  apiKey = "   ";
  const blank = await run([image(1, "a.png")]);
  assert.equal(blank.result.error.message, "先在 设置 · 文件 · TinyPNG 里填 API key");
  assert.equal(net.calls.length, 0);
});

test("run：取消停在下一步之前——传上去的那张不再取，后面的不再传", async () => {
  const callId = host.nextCallId;
  behaviour["a.png"] = (file) => {
    host.cancelService(callId);
    return { status: 201, text: JSON.stringify({ input: { size: file.size }, output: { size: 10, url: "https://api.tinify.com/output/a" } }) };
  };
  const outcome = await run([image(1, "a.png"), image(2, "b.png")]);
  assert.equal(outcome.result.ok, false);
  assert.equal(outcome.result.error.code, "cancelled");
  assert.deepEqual(net.sent.map((request) => request.method), ["POST"]);
});

test("run：两张同名的图（搜索结果里来自两个文件夹）产物不撞名", async () => {
  const outcome = await run([image(1, "photo.png"), image(2, "photo.png"), image(3, "PHOTO.png")]);
  assert.equal(outcome.result.ok, true, JSON.stringify(outcome.result));
  assert.deepEqual(outcome.result.value.outputs, ["photo-tiny.png", "photo-tiny 2.png", "PHOTO-tiny 3.png"]);
  assert.deepEqual(net.saved.map((entry) => entry.output), outcome.result.value.outputs, "替身收下了每一个（同名会被宿主以 invalid.argument 拒绝）");
});

test("run：后缀为空时产物与原图同名（Jarvis 放进文件夹时改成「名字 2」）；后缀里的 / 洗掉", async () => {
  const empty = await run([image(1, "photo.png")], { suffix: "" });
  assert.deepEqual(empty.result.value.outputs, ["photo.png"]);
  const slashed = await run([image(1, "photo.png")], { suffix: "/min" });
  assert.deepEqual(slashed.result.value.outputs, ["photomin.png"]);
  const absent = await run([image(1, "photo.png")], {});
  assert.deepEqual(absent.result.value.outputs, ["photo-tiny.png"], "偏好还没读到时用默认后缀");
});

test("run：不认识的动作 → invalid.argument", async () => {
  const outcome = await host.callService({
    point: "files.actions",
    service: "tinify",
    method: "run",
    request: { action: "resize", files: [image(1, "a.png")], directory },
  });
  assert.equal(outcome.result.ok, false);
  assert.equal(outcome.result.error.code, "invalid.argument");
});
