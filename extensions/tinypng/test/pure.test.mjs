/**
 * 纯函数：产物名、TinyPNG 的回复与错误、汇总那一句。对着 `src/` 现编的 ESM 跑，不经宿主替身。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { extensionRoot, loadSource } from "./support.mjs";

const source = await loadSource();
const manifest = JSON.parse(readFileSync(join(extensionRoot, "extension.json"), "utf8"));

// ── 产物名 ────────────────────────────────────────────────────────────

test("产物名：原名 + 后缀 + 原扩展名，扩展名的大小写照原样", () => {
  const taken = new Set();
  assert.equal(source.productName("photo.png", "-tiny", taken), "photo-tiny.png");
  assert.equal(source.productName("IMG_0001.JPG", "-tiny", taken), "IMG_0001-tiny.JPG");
  assert.equal(source.productName("a.b.webp", "-tiny", taken), "a.b-tiny.webp");
});

test("产物名：后缀为空 = 与原图同名（宿主放进文件夹时按「名字 2」避开）", () => {
  assert.equal(source.productName("photo.png", "", new Set()), "photo.png");
});

test("产物名：同一次里撞名（不分大小写）加「 2」「 3」", () => {
  const taken = new Set(["photo-tiny.png", "photo-tiny 2.png"]);
  assert.equal(source.productName("photo.png", "-tiny", taken), "photo-tiny 3.png");
  assert.equal(source.productName("PHOTO.PNG", "-tiny", new Set(["photo-tiny.png"])), "PHOTO-tiny 2.PNG");
  assert.equal(source.productName("photo.png", "", new Set(["photo.png"])), "photo 2.png");
});

test("产物名：宿主不收的字符洗掉；开头的点去掉；太长时截名称、后缀与扩展名完整", () => {
  assert.equal(source.cleanSuffix("-a/b:c\n"), "-abc");
  assert.equal(source.cleanSuffix(undefined), source.defaultSuffix);
  assert.equal(source.cleanSuffix(""), "");
  assert.equal(source.productName("a:b.png", "-tiny", new Set()), "a-b-tiny.png");
  assert.equal(source.productName("..hidden.png", "-tiny", new Set()), "hidden-tiny.png");
  const long = `${"图".repeat(120)}.png`;
  const name = source.productName(long, "-tiny", new Set());
  assert.ok(source.utf8ByteLength(name) <= 255, `${source.utf8ByteLength(name)} 字节`);
  assert.ok(name.endsWith("-tiny.png"));
  assert.match(name, /^[^./][^/:]*$/);
});

test("manifest 里后缀偏好的默认值与代码一致", () => {
  const suffix = manifest.contributes.services[0].preferences.find((preference) => preference.key === "suffix");
  assert.equal(suffix.default, source.defaultSuffix);
});

// ── TinyPNG 的回复 ────────────────────────────────────────────────────

const shrinkReply = JSON.stringify({
  input: { size: 207565, type: "image/png" },
  output: { size: 63052, type: "image/png", width: 1000, height: 667, ratio: 0.3038, url: "https://api.tinify.com/output/abc123" },
});

test("读 /shrink 的回复：两个大小与下载地址；url 缺了用 Location", () => {
  assert.deepEqual(source.parseShrink(shrinkReply), { inputSize: 207565, outputSize: 63052, url: "https://api.tinify.com/output/abc123" });
  const withoutURL = JSON.stringify({ input: { size: 10 }, output: { size: 5 } });
  assert.deepEqual(source.parseShrink(withoutURL, "https://api.tinify.com/output/x"), { inputSize: 10, outputSize: 5, url: "https://api.tinify.com/output/x" });
  assert.equal(source.parseShrink(withoutURL), undefined);
  assert.equal(source.parseShrink("<html>"), undefined);
  assert.equal(source.parseShrink(JSON.stringify({ input: {}, output: { url: "https://api.tinify.com/output/x" } })), undefined);
});

test("响应头不分大小写；Compression-Count 只认非负整数", () => {
  assert.equal(source.compressionCount({ "compression-count": "15" }), 15);
  assert.equal(source.compressionCount({ "Compression-Count": " 7 " }), 7);
  assert.equal(source.compressionCount({ "Compression-Count": "many" }), undefined);
  assert.equal(source.compressionCount({}), undefined);
  assert.equal(source.headerValue({ LOCATION: "x" }, "Location"), "x");
});

test("下载地址只认 https://api.tinify.com/…", () => {
  assert.equal(source.isTinifyURL("https://api.tinify.com/output/abc"), true);
  assert.equal(source.isTinifyURL("https://API.TINIFY.COM:443/output/abc"), true);
  assert.equal(source.isTinifyURL("http://api.tinify.com/output/abc"), false);
  assert.equal(source.isTinifyURL("https://api.tinify.com.evil.tld/output"), false);
  assert.equal(source.isTinifyURL("https://api.tinify.com@evil.tld/output"), false);
  assert.equal(source.isTinifyURL("https://evil.tld/https://api.tinify.com/"), false);
});

test("认证头：Basic base64(api:key)", () => {
  const encode = (text) => Buffer.from(text, "utf8").toString("base64");
  assert.equal(source.authorizationHeader("abc123", encode), `Basic ${encode("api:abc123")}`);
});

test("上传的 Content-Type 按扩展名；动作认的就是这四种格式", () => {
  assert.equal(source.contentTypeOf("png"), "image/png");
  assert.equal(source.contentTypeOf("JPG"), "image/jpeg");
  assert.equal(source.contentTypeOf("avif"), "image/avif");
  assert.equal(source.contentTypeOf("heic"), undefined);
  assert.deepEqual([...source.supportedExtensions].sort(), ["avif", "jpeg", "jpg", "png", "webp"]);
});

test("错误响应：401 / 429 停下整批，415 与其余的写服务给的那一句", () => {
  assert.deepEqual(source.failureOf(401, '{"error":"Unauthorized","message":"Credentials are invalid."}'), { reason: "API key 不对", fatal: true });
  assert.deepEqual(source.failureOf(429, ""), { reason: "这个 key 本月的额度用完了", fatal: true });
  assert.deepEqual(source.failureOf(415, '{"error":"Unsupported media type"}'), { reason: "TinyPNG 不收这种文件", fatal: false });
  assert.deepEqual(source.failureOf(400, '{"error":"Bad request","message":"Input file is empty."}'), { reason: "Input file is empty.", fatal: false });
  assert.deepEqual(source.failureOf(503, "<html>oops</html>"), { reason: "HTTP 503", fatal: false });
});

// ── 汇总 ──────────────────────────────────────────────────────────────

test("汇总：张数、按字节总数算的省下百分比、本月已用", () => {
  const tally = { produced: [{ inputSize: 1000, outputSize: 400 }, { inputSize: 3000, outputSize: 1120 }], skipped: [], failed: [], compressionCount: 15 };
  assert.equal(source.summarize(tally), "2 张，省下 62%；本月已用 15 张");
});

test("汇总：压不动的、没压成的、停在哪里都写上，≤ 200 字", () => {
  const tally = {
    produced: [{ inputSize: 100, outputSize: 50 }],
    skipped: ["b.png"],
    failed: [{ name: "c.png", reason: "TinyPNG 不收这种文件" }],
    stopped: { reason: "这个 key 本月的额度用完了", remaining: 2 },
    compressionCount: 500,
  };
  assert.equal(
    source.summarize(tally),
    "1 张，省下 50%；本月已用 500 张；1 张已经压不动了；1 张没压成（c.png：TinyPNG 不收这种文件）；这个 key 本月的额度用完了，剩下 2 张没压",
  );
  const long = { produced: [{ inputSize: 1, outputSize: 0 }], skipped: [], failed: [{ name: `${"长".repeat(300)}.png`, reason: "HTTP 500" }] };
  const message = source.summarize(long);
  assert.equal(Array.from(message).length, 200);
  assert.ok(message.endsWith("…"));
});

test("汇总：一个产物都没有、全都压不动时也是一句话（Jarvis 把它写给用户）", () => {
  assert.equal(source.summarize({ produced: [], skipped: ["a.png"], failed: [] }), "这张已经压不动了（TinyPNG 压完不比原图小）");
  assert.equal(source.summarize({ produced: [], skipped: ["a.png", "b.png"], failed: [], compressionCount: 3 }), "这 2 张已经压不动了（TinyPNG 压完不比原图小）；本月已用 3 张");
});

test("抛错的那一句：停下的原因在前，每张一行至多三行", () => {
  assert.equal(source.failureMessage({ produced: [], skipped: [], failed: [], stopped: { reason: "API key 不对", remaining: 3 } }), "API key 不对");
  assert.equal(
    source.failureMessage({
      produced: [],
      skipped: ["d.png"],
      failed: [
        { name: "a.png", reason: "HTTP 500" },
        { name: "b.png", reason: "HTTP 500" },
        { name: "c.png", reason: "HTTP 500" },
        { name: "e.png", reason: "HTTP 500" },
      ],
      stopped: { reason: "这个 key 本月的额度用完了", remaining: 1 },
    }),
    ["这个 key 本月的额度用完了，剩下 1 张没压", "a.png：HTTP 500", "b.png：HTTP 500", "c.png：HTTP 500", "另有 1 张没压成", "另有 1 张已经压不动了"].join("\n"),
  );
});

test("describe：一个动作、四种格式、只认文件、1–200 张、没有 produces", () => {
  const { actions } = source.describeActions();
  assert.equal(actions.length, 1);
  const [action] = actions;
  assert.deepEqual(
    { ...action, extensions: [...action.extensions].sort() },
    { id: "compress", title: "TinyPNG", symbol: "leaf", extensions: ["avif", "jpeg", "jpg", "png", "webp"], files: true, folders: false, minimum: 1, maximum: 200 },
  );
  assert.equal("produces" in action, false);
});

test("manifest：只要 network.https、只访问 api.tinify.com", () => {
  assert.deepEqual(manifest.capabilities.map((capability) => capability.id), ["network.https"]);
  assert.deepEqual(manifest.network.hosts, ["api.tinify.com"]);
});
