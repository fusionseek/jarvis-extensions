import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { createTestHost, fakeNet } from "../dist/testing.js";

// net.fetch 的 bodyFile / saveTo（SDK 2.15，jarvis-mac specs/20261102-153251-files-image-resize-tinypng H-1…H-3）：
// 上线缆的样子，以及 fakeNet() 照宿主演的那几道闸——白名单与 HTTPS、句柄只认这一次调用颁的、只存 2xx、同一个暂存目录不许重名。
const net = fakeNet({ hosts: ["api.example.com"] });
const host = createTestHost({ async: { ...net.stubs } });
const { defineExtension, jarvis, sdkVersion } = await import("../dist/index.js");

const handle = (index) => `file-${String(index).padStart(32, "0")}`;
const directory = "dir-0123456789abcdef0123456789abcdef";
const workingDirectory = "dir-fedcba9876543210fedcba9876543210";
const image = { file: handle(1), name: "a.png", extension: "png", category: "image", size: 2048, folder: false };
const folder = { file: handle(2), name: "相册", extension: "", category: "folder", folder: true };

/** run / inspect / format 里要做的事：测试每次换一段。返回的是那一段 fetch 的结果或错误。 */
let script = async () => [];
let results = [];
const attempt = async (url, init) => {
  try {
    return { ok: true, value: await jarvis.net.fetch(url, init) };
  } catch (error) {
    return { ok: false, code: error.code, message: error.message };
  }
};

defineExtension({
  services: {
    upload: {
      describe: () => ({ actions: [{ id: "send", title: "上传", symbol: "icloud.and.arrow.up" }] }),
      async run(request) {
        results = await script(request);
        return { outputs: results.flatMap((result) => (result.ok && result.value.saved ? [result.value.saved.output] : [])) };
      },
    },
    peek: {
      describe: () => ({ categories: ["image"] }),
      async inspect(request) {
        results = await script(request);
        return { sections: [] };
      },
    },
    fmt: {
      describe: () => ({ languages: [] }),
      async format(request) {
        results = await script(request);
        return { text: "" };
      },
    },
  },
});

const run = (files = [image]) =>
  host.callService({ point: "files.actions", service: "upload", method: "run", granted: ["network.https"], request: { action: "send", files, directory } });

beforeEach(() => {
  net.calls.length = 0;
  net.sent.length = 0;
  net.saved.length = 0;
  net.reply = () => ({ status: 200, text: "{}" });
  results = [];
});

test("SDK 是 2.16.0", () => {
  assert.equal(sdkVersion, "2.16.0");
});

test("bodyFile / saveTo 原样上线缆（摊平成 { url, ...init }）", async () => {
  script = async (request) => [
    await attempt("https://api.example.com/upload", { method: "POST", headers: { "Content-Type": "image/png" }, bodyFile: request.files[0].file }),
    await attempt("https://api.example.com/result", { saveTo: { directory: request.directory, output: "a-small.png" } }),
  ];
  await run();
  const wire = host.invocations.filter((entry) => entry.namespace === "net" && entry.method === "fetch").slice(-2).map((entry) => entry.params);
  assert.deepEqual(wire, [
    { url: "https://api.example.com/upload", method: "POST", headers: { "Content-Type": "image/png" }, bodyFile: handle(1) },
    { url: "https://api.example.com/result", saveTo: { directory, output: "a-small.png" } },
  ]);
});

test("bodyFile：请求体是这一次 run 颁的那个文件；saveTo + 2xx：存成产物，text 为空串", async () => {
  net.reply = (request) => (request.saveTo ? { status: 200, headers: { "Content-Type": "image/png" }, byteCount: 1234 } : { status: 201, text: '{"ok":true}' });
  script = async (request) => [
    await attempt("https://API.example.com/upload", { method: "POST", bodyFile: request.files[0].file }),
    await attempt("https://api.example.com/result", { saveTo: { directory: request.directory, output: "a-small.png" } }),
  ];
  const outcome = await run();
  assert.deepEqual(outcome.result, { ok: true, value: { outputs: ["a-small.png"] } });
  assert.deepEqual(results[0], { ok: true, value: { status: 201, headers: {}, text: '{"ok":true}' } });
  assert.deepEqual(results[1], { ok: true, value: { status: 200, headers: { "Content-Type": "image/png" }, text: "", saved: { output: "a-small.png", byteCount: 1234 } } });
  assert.equal(net.sent[0].bodyFile.file.name, "a.png", "reply 拿得到句柄指的那一项");
  assert.deepEqual(net.saved.map(({ directory: savedIn, output, byteCount }) => ({ savedIn, output, byteCount })), [{ savedIn: directory, output: "a-small.png", byteCount: 1234 }]);
});

test("saveTo 遇到非 2xx：不存，照旧以文本返回服务的错误说明", async () => {
  net.reply = () => ({ status: 401, text: '{"error":"Unauthorized"}' });
  script = async (request) => [await attempt("https://api.example.com/result", { saveTo: { directory: request.directory, output: "a.png" } })];
  await run();
  assert.deepEqual(results[0], { ok: true, value: { status: 401, headers: {}, text: '{"error":"Unauthorized"}' } });
  assert.equal(net.saved.length, 0);
});

test("白名单与 HTTPS 在发出去之前拦：reply 看不到", async () => {
  script = async () => [
    await attempt("https://evil.example.net/x"),
    await attempt("https://api.example.com.attacker.tld/x"),
    await attempt("https://api.example.com@evil.example.net/x"),
    await attempt("http://api.example.com/x"),
  ];
  await run();
  assert.deepEqual(results.map((result) => result.code), ["permission.denied", "permission.denied", "permission.denied", "permission.denied"]);
  assert.equal(net.sent.length, 0);
});

test("bodyFile 只认这一次调用颁的文件句柄；文件夹不行；不能与 body 同时给", async () => {
  script = async (request) => [
    await attempt("https://api.example.com/upload", { method: "POST", bodyFile: handle(9) }),
    await attempt("https://api.example.com/upload", { method: "POST", bodyFile: request.files[1].file }),
    await attempt("https://api.example.com/upload", { method: "POST", body: "x", bodyFile: request.files[0].file }),
  ];
  await run([image, folder]);
  assert.deepEqual(results.map((result) => result.code), ["capability.undeclared", "invalid.argument", "invalid.argument"]);
  assert.equal(net.sent.length, 0);
  // 调用交回之后句柄就收回了：同一个句柄在调用之外也不认。
  const after = await attempt("https://api.example.com/upload", { method: "POST", bodyFile: handle(1) });
  assert.equal(after.code, "capability.undeclared");
});

test("files.details · inspect 颁的句柄也能当请求体；它没有暂存目录可写", async () => {
  script = async (request) => [
    await attempt("https://api.example.com/upload", { method: "POST", bodyFile: request.files[0].file }),
    await attempt("https://api.example.com/result", { saveTo: { directory, output: "a.png" } }),
  ];
  await host.callService({ point: "files.details", service: "peek", method: "inspect", granted: ["network.https"], request: { files: [image] } });
  assert.equal(results[0].ok, true, JSON.stringify(results[0]));
  assert.equal(results[1].code, "capability.undeclared");
});

test("saveTo 的目录只认 files.actions · run 的暂存目录：code.format 的工作目录是用户的文件夹", async () => {
  script = async (request) => [await attempt("https://api.example.com/result", { saveTo: { directory: request.directory, output: "a.swift" } })];
  await host.callService({
    point: "code.format",
    service: "fmt",
    method: "format",
    granted: ["network.https"],
    request: { language: "swift", fileName: "a.swift", text: "", directory: workingDirectory },
  });
  assert.equal(results[0].code, "capability.undeclared");
});

test("saveTo 的产物名照宿主 {output} 的规矩；同一次调用里不许重名（不分大小写），下一次调用重新算", async () => {
  net.reply = () => ({ status: 200, byteCount: 10 });
  script = async (request) => [
    await attempt("https://api.example.com/r", { saveTo: { directory: request.directory, output: ".hidden" } }),
    await attempt("https://api.example.com/r", { saveTo: { directory: request.directory, output: "sub/a.png" } }),
    await attempt("https://api.example.com/r", { saveTo: { directory: request.directory, output: "a:b.png" } }),
    await attempt("https://api.example.com/r", { saveTo: { directory: request.directory, output: `${"图".repeat(86)}.png` } }),
    await attempt("https://api.example.com/r", { saveTo: { directory: request.directory, output: "a.png" } }),
    await attempt("https://api.example.com/r", { saveTo: { directory: request.directory, output: "A.PNG" } }),
  ];
  await run();
  assert.deepEqual(results.map((result) => result.ok || result.code), [
    "invalid.argument",
    "invalid.argument",
    "invalid.argument",
    "invalid.argument",
    true,
    "invalid.argument",
  ], "点开头、带 / 或 :、超过 255 个 UTF-8 字节、同名");
  script = async (request) => [await attempt("https://api.example.com/r", { saveTo: { directory: request.directory, output: "a.png" } })];
  await run();
  assert.equal(results[0].ok, true, "新的一次 run 颁的是一个新的空暂存目录");
});

test("failNext：过了闸的下一次请求以给的错误拒绝（演网络断了）", async () => {
  net.failNext({ code: "host.failure", message: "请求失败", detail: "The Internet connection appears to be offline." });
  script = async () => [await attempt("https://api.example.com/x"), await attempt("https://api.example.com/x")];
  await run();
  assert.deepEqual(results.map((result) => result.ok || result.code), ["host.failure", true]);
  assert.equal(net.sent.length, 2, "失败的那一次也算发出去了");
  assert.equal(net.calls[0].error.code, "host.failure");
});
