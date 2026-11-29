/**
 * MITM、改写与脚本（jarvis-mac specs/20261129-232136-proxy-mitm-rewrite-scripts M-3、M-4、M-8、M-15）：Surge 六段怎么读、
 * 编成宿主规则表时停用 / 拒收 / 没下载的怎么处理、MITM 名单怎么编成 sing-box 的超集过滤。
 *
 * 配置全是**合成**的，形状照仓库主人那份（141 个 MITM 域名、reject / 302 / 307 / header 四种 URL 改写、旧写法的脚本），
 * 主机都在 example.* 下：不得换成真实配置——真实配置里有 MITM 证书口令。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { fakeIntercept } from "../../../sdk/dist/testing.js";
import { loadSource } from "./support.mjs";

const {
  tokenize,
  regexProblem,
  parseURLRewrite,
  parseHeaderRewrite,
  parseBodyRewrite,
  parseMapLocal,
  parseScript,
  parseMitmSection,
  parseSurgeRewrite,
  splitSections,
  convertSurgeProfile,
  buildInterceptConfig,
  effectiveHosts,
  emptyRewriteState,
  rejectedTarget,
  mitmFilter,
  hostProblem,
  decodeBase64,
  scriptID,
} = await loadSource();

const fresh = () => new Set();
const ok = (parsed) => {
  assert.equal(parsed.ok, true, parsed.ok ? "" : `${parsed.kind}：${parsed.reason}`);
  return parsed.entry;
};

test("词法：空白切开，双引号里的空白与反斜杠转义的引号不切", () => {
  assert.deepEqual(tokenize(`"(?<=(carrier|account)_region=)CN" JP 307`), ["(?<=(carrier|account)_region=)CN", "JP", "307"]);
  assert.deepEqual(tokenize(`^http://a\\.example\\.com "say \\"hi\\"" header`), ["^http://a\\.example\\.com", 'say "hi"', "header"]);
  assert.deepEqual(tokenize(`  a   b  `), ["a", "b"]);
});

test("正则：编不出来的报原因；开头的 (?i) 按 i 标志试（ICU 认、JS 不认的那种）", () => {
  assert.equal(regexProblem("^https?://(www.)?g\\.cn"), null);
  assert.equal(regexProblem("(?<=_region=)CN"), null, "后顾");
  assert.equal(regexProblem("(?i)^https://Example\\.com"), null);
  assert.match(regexProblem("^https://(unclosed"), /编不出来/);
  assert.match(regexProblem(""), /空/);
});

test("URL Rewrite：reject 家族、302 / 307、header；替换写 `_` / `-` 或省掉", () => {
  const reject = ok(parseURLRewrite("^https?:\\/\\/ads\\.example\\.com\\/v\\d - reject", "surge", fresh()));
  assert.deepEqual(reject.rule, { id: reject.id, phase: "request", url: "^https?:\\/\\/ads\\.example\\.com\\/v\\d", action: { type: "reject", status: 404, body: "empty" } });
  assert.deepEqual(ok(parseURLRewrite("^http://a\\.example\\.com _ reject-200", "surge", fresh())).rule.action, { type: "reject", status: 200, body: "empty" });
  assert.deepEqual(ok(parseURLRewrite("^http://a\\.example\\.com reject-img", "surge", fresh())).rule.action, { type: "reject", status: 200, body: "gif" });
  assert.deepEqual(ok(parseURLRewrite("^http://a\\.example\\.com - reject-dict", "surge", fresh())).rule.action, { type: "reject", status: 200, body: "jsonObject" });
  assert.deepEqual(ok(parseURLRewrite("^http://a\\.example\\.com - reject-array", "surge", fresh())).rule.action, { type: "reject", status: 200, body: "jsonArray" });
  const redirect = ok(parseURLRewrite("^https?:\\/\\/(www.)?g\\.example\\.cn https://www.example.com 302", "surge", fresh()));
  assert.deepEqual(redirect.rule.action, { type: "redirect", status: 302, replacement: "https://www.example.com" });
  const lookbehind = ok(parseURLRewrite(`"(?<=(carrier|account|sys|sim)_region=)CN" JP 307`, "surge", fresh()));
  assert.equal(lookbehind.rule.url, "(?<=(carrier|account|sys|sim)_region=)CN");
  assert.deepEqual(lookbehind.rule.action, { type: "redirect", status: 307, replacement: "JP" });
  const header = ok(parseURLRewrite(`^https?:\\/\\/union\\.example\\.com\\/jda? "http://union.example.com/jda?adblock=" header`, "surge", fresh()));
  assert.deepEqual(header.rule.action, { type: "rewriteURL", replacement: "http://union.example.com/jda?adblock=" });
  assert.deepEqual(ok(parseURLRewrite("^http://a\\.example\\.com http://b.example.com", "surge", fresh())).rule.action, { type: "rewriteURL", replacement: "http://b.example.com" }, "类型缺省 header");
  const unknown = parseURLRewrite("^http://a\\.example\\.com x reject-drop", "surge", fresh());
  assert.equal(unknown.ok, false);
  assert.match(unknown.kind, /reject-drop/);
  assert.equal(parseURLRewrite("^http://(a b c", "surge", fresh()).ok, false);
});

test("Header Rewrite：前缀可省（= 请求）；四种动作；不许动成帧的两个头", () => {
  const legacy = ok(parseHeaderRewrite("^http://example\\.com header-add DNT 1", "surge", fresh()));
  assert.equal(legacy.rule.phase, "request");
  assert.deepEqual(legacy.rule.action, { type: "header", operation: "add", name: "DNT", value: "1" });
  const regex = ok(parseHeaderRewrite("http-request ^http://example\\.com header-replace-regex User-Agent Safari Chrome", "surge", fresh()));
  assert.deepEqual(regex.rule.action, { type: "header", operation: "replaceRegex", name: "User-Agent", pattern: "Safari", value: "Chrome" });
  const del = ok(parseHeaderRewrite("http-response ^https://api\\.example\\.com header-del Set-Cookie", "surge", fresh()));
  assert.equal(del.rule.phase, "response");
  assert.deepEqual(del.rule.action, { type: "header", operation: "delete", name: "Set-Cookie" });
  assert.deepEqual(ok(parseHeaderRewrite("^http://example\\.com header-replace Accept-Language zh-CN,zh;q=0.9", "surge", fresh())).rule.action, {
    type: "header",
    operation: "replace",
    name: "Accept-Language",
    value: "zh-CN,zh;q=0.9",
  });
  assert.equal(parseHeaderRewrite("^http://example\\.com header-replace Content-Length 1", "surge", fresh()).ok, false);
  assert.equal(parseHeaderRewrite("^http://example\\.com header-add", "surge", fresh()).ok, false);
  assert.equal(parseHeaderRewrite("^http://example\\.com header-shuffle X 1", "surge", fresh()).ok, false);
});

test("Body Rewrite：成对的查找 / 替换；jq 进报告；单数个不收", () => {
  const body = ok(parseBodyRewrite(`http-response ^https?://example\\.com/ "\\"ad\\":true" "\\"ad\\":false" foo bar`, "surge", fresh()));
  assert.equal(body.rule.phase, "response");
  assert.deepEqual(body.rule.action, { type: "body", replacements: [{ pattern: '"ad":true', replacement: '"ad":false' }, { pattern: "foo", replacement: "bar" }] });
  const jq = parseBodyRewrite(`http-response-jq ^http://example\\.com '.a'`, "surge", fresh());
  assert.equal(jq.ok, false);
  assert.match(jq.reason, /jq/);
  assert.equal(parseBodyRewrite("http-request ^http://example\\.com only-one", "surge", fresh()).ok, false);
});

test("Map Local：text / base64 / tiny-gif；header 两种写法；file 与远程地址进报告", () => {
  const text = ok(parseMapLocal(`^http://example\\.com/json data-type=text data="{}" status-code=500`, "surge", fresh()));
  assert.deepEqual(text.rule.action, { type: "mock", status: 500, headers: [{ name: "Content-Type", value: "text/plain; charset=utf-8" }], body: { encoding: "text", data: "{}" } });
  const gif = ok(parseMapLocal(`^http://example\\.com/gif data-type=tiny-gif status-code=200`, "surge", fresh()));
  assert.deepEqual(gif.rule.action.body, { encoding: "gif", data: "" });
  assert.equal(gif.rule.action.headers[0].value, "image/gif");
  const b64 = ok(parseMapLocal(`^http://example\\.com/b data="dGVzdA==" data-type=base64 header="X-A:1|Content-Type:application/json"`, "surge", fresh()));
  assert.deepEqual(b64.rule.action.headers, [{ name: "X-A", value: "1" }, { name: "Content-Type", value: "application/json" }], "header 里给了 Content-Type 就不补");
  // 不带 `:` 的那一段是「换行分开的头」的 base64：`X-B: 2\nX-C: 3`。
  const block = Buffer.from("X-B: 2\nX-C: 3").toString("base64");
  const blocked = ok(parseMapLocal(`^http://example\\.com/c data-type=text data="" header="${block}"`, "surge", fresh()));
  assert.deepEqual(blocked.rule.action.headers.slice(1), [{ name: "X-B", value: "2" }, { name: "X-C", value: "3" }]);
  assert.match(parseMapLocal(`^http://example\\.com/f data-type=file data="data/x.json"`, "surge", fresh()).kind, /file/);
  assert.equal(parseMapLocal(`^http://example\\.com/f data="x"`, "surge", fresh()).ok, false, "data-type 缺省 file");
  assert.equal(parseMapLocal(`^http://example\\.com/b data-type=base64 data="***"`, "surge", fresh()).ok, false);
  assert.deepEqual([...decodeBase64("dGVzdA==")], [116, 101, 115, 116], "与订阅共用同一个 base64 解码");
});

test("Script：新旧两种写法；pattern 里的逗号不切；缺省超时 5 秒、max-size 10 MiB；名字取地址最后一段", () => {
  const legacy = ok(parseScript("http-response ^https?://(sdk|wb)app\\.example\\.com/(interface/sdk/sdkad.php) requires-body=1,script-path=https://scripts.example.com/wb_launch.js", "surge", fresh()));
  assert.equal(legacy.rule.phase, "response");
  assert.equal(legacy.rule.url, "^https?://(sdk|wb)app\\.example\\.com/(interface/sdk/sdkad.php)");
  assert.deepEqual(legacy.rule.action, { type: "script", script: scriptID("https://scripts.example.com/wb_launch.js"), requiresBody: true, binaryBody: false, maxSize: 10 * 1024 * 1024, timeout: 5 });
  assert.equal(legacy.script.name, "wb_launch.js");
  const named = ok(parseScript("nf = type=http-request,pattern=^https?://ios\\.example\\.com/a{1,3}\\?x=1,script-path=https://scripts.example.com/nf.js,timeout=20,argument=key=abc,max-size=-1", "surge", fresh()));
  assert.equal(named.rule.url, "^https?://ios\\.example\\.com/a{1,3}\\?x=1", "pattern 里的逗号留着");
  assert.equal(named.rule.action.timeout, 20);
  assert.equal(named.rule.action.maxSize, -1);
  assert.equal(named.rule.action.argument, "key=abc");
  assert.equal(named.script.name, "nf");
  const off = ok(parseScript("x = type=http-request,pattern=^http://a\\.example\\.com,script-path=https://scripts.example.com/x.js,enable=false", "surge", fresh()));
  assert.equal(off.disabledByDefault, true);
  const cron = parseScript("c = type=cron,cronexp=0 9 * * *,script-path=https://scripts.example.com/c.js", "surge", fresh());
  assert.equal(cron.ok, false);
  assert.equal(cron.sample, false, "脚本行可能带 token：转不了也只数不抄");
  assert.equal(parseScript("l = type=http-request,pattern=^http://a,script-path=local.js", "surge", fresh()).ok, false);
  assert.equal(parseScript("h = type=http-request,pattern=^http://a,script-path=http://scripts.example.com/h.js", "surge", fresh()).ok, false);
});

test("id 稳定：同一行重新解析 id 不变，重复的行加序号", () => {
  const line = "^http://a\\.example\\.com - reject";
  const taken = fresh();
  const first = ok(parseURLRewrite(line, "surge", taken));
  const second = ok(parseURLRewrite(line, "surge", taken));
  assert.equal(ok(parseURLRewrite(line, "surge", fresh())).id, first.id);
  assert.equal(second.id, `${first.id}-2`);
  assert.match(first.id, /^url-[0-9a-f]{16}$/);
});

test("[MITM]：名单按原顺序、排除留着；口令只数不抄；h2 进报告", () => {
  const notes = [];
  const settings = parseMitmSection(
    ["skip-server-cert-verify = true", "hostname = -*.apple.example.com, *.example.com, api.example.org:8443, bad host", "hostname-disabled = old.example.com", "ca-passphrase = synthetic-passphrase", "ca-p12 = MIIsynthetic", "h2 = true", "auto-quic-block = false"],
    (kind, reason, sample) => notes.push({ kind, reason, sample }),
  );
  assert.deepEqual(settings, { hostnames: ["-*.apple.example.com", "*.example.com", "api.example.org:8443"], disabled: ["old.example.com"], skipCertVerify: true, quicBlock: false });
  const certificate = notes.filter((note) => note.kind === "[MITM] 证书");
  assert.equal(certificate.length, 2);
  assert.ok(certificate.every((note) => note.sample === undefined), "口令不进报告");
  assert.ok(notes.some((note) => note.kind === "[MITM] h2"));
  assert.ok(notes.some((note) => note.kind === "[MITM] 域名" && note.sample === "bad host"));
  assert.match(hostProblem("<ip-address>"), /记号/);
});

/** 一份照仓库主人那份的形状合成的配置。 */
function ownerShapedProfile() {
  const hosts = Array.from({ length: 141 }, (_, index) => (index % 3 === 0 ? `api${index}.example.com` : `*.svc${index}.example.net`));
  const rejects = Array.from({ length: 263 }, (_, index) => `^https?:\\/\\/ad${index}\\.example\\.com\\/v\\d\\/ip\\/check - reject`);
  const redirects = Array.from({ length: 56 }, (_, index) => `^https?:\\/\\/(www.)?shop${index}\\.example\\.cn\\/ https://www.shop${index}.example.cn/ 302`);
  return `[General]
loglevel = notify
[Rule]
DOMAIN-SUFFIX,example.com,DIRECT
FINAL,DIRECT
[URL Rewrite]
${rejects.join("\n")}
${redirects.join("\n")}
"(?<=(carrier|account|sys|sim)_region=)CN" JP 307
"(?<=(carrier|account)_country=)CN" JP 307
^https?:\\/\\/union\\.example\\.com\\/jda? "http://union.example.com/jda?adblock=" header
^https?:\\/\\/union\\.example\\.com\\/jdc? "http://union.example.com/jdc?adblock=" header
[MITM]
skip-server-cert-verify = true
hostname = ${hosts.join(", ")}
ca-passphrase = synthetic-passphrase
ca-p12 = MIIsynthetic
[Script]
wb_launch.js = requires-body=1,script-path=https://scripts.example.com/wb_launch.js,type=http-response,pattern=^https?://(sdk|wb)app\\.example\\.com/interface/sdk/sdkad.php
nf_rating.js = script-path=https://scripts.example.com/nf_rating.js,type=http-request,pattern=^https?://ios\\.example\\.com/iosui/user/.+path
nf_rating.js = requires-body=1,script-path=https://scripts.example.com/nf_rating.js,type=http-response,pattern=^https?://ios\\.example\\.com/iosui/user/.+path
http-response ^https?://api\\.example\\.com/client\\.action\\?functionId=(wareBusiness|serverConfig) requires-body=1,script-path=https://scripts.example.com/jd_price.js
`;
}

test("仓库主人那种形状：141 个域名、323 条 URL 改写全转、4 条脚本落到 3 个文件；口令不进导入结果", () => {
  const imported = convertSurgeProfile(ownerShapedProfile(), "synthetic.conf", 1_700_000_000_000);
  assert.equal(imported.rewrite.mitm.hostnames.length, 141);
  assert.equal(imported.rewrite.mitm.skipCertVerify, true);
  assert.deepEqual(imported.report.rewrite.counts, { url: 323, header: 0, body: 0, mapLocal: 0, script: 4 });
  assert.equal(imported.report.rewrite.scripts, 3, "nf_rating.js 请求、响应各注册一次，是同一个文件");
  assert.ok(!imported.report.unsupported.some((kind) => kind.kind.startsWith("[URL Rewrite]")), "URL Rewrite 一条都没落下");
  assert.ok(!imported.report.unsupported.some((kind) => kind.kind.startsWith("[Script]")));
  assert.equal(imported.report.unsupported.find((kind) => kind.kind === "[MITM] 证书").count, 2);
  assert.ok(!JSON.stringify(imported).includes("synthetic-passphrase"));
  assert.ok(!JSON.stringify(imported).includes("MIIsynthetic"));
  assert.equal(new Set(imported.rewrite.entries.map((entry) => entry.id)).size, imported.rewrite.entries.length, "id 不重复");
});

test("编规则表：停用的、宿主拒收过的不交；脚本没下载的不交；交出去的那一份宿主收得下", async () => {
  const imported = convertSurgeProfile(ownerShapedProfile(), "synthetic.conf", 1_700_000_000_000);
  const entries = imported.rewrite.entries;
  const disabled = entries[0].id;
  const broken = entries[1].id;
  const nf = entries.find((entry) => entry.script?.name === "nf_rating.js").script.id;
  const { config, omitted } = buildInterceptConfig({
    upstreamPort: 19092,
    mitm: imported.rewrite.mitm,
    manualHosts: ["manual.example.com"],
    entries,
    state: { ...emptyRewriteState, disabled: [disabled], broken: { [broken]: "宿主拒收：正则编不出来" } },
    scriptSources: { [nf]: "$done({})" },
  });
  assert.equal(config.verifyUpstream, false, "skip-server-cert-verify = true");
  assert.equal(config.hosts[0], "manual.example.com", "手动的在前");
  assert.equal(config.hosts.length, 142);
  assert.ok(!config.rules.some((rule) => rule.id === disabled || rule.id === broken));
  assert.equal(config.rules.filter((rule) => rule.action.type === "script").length, 2, "只交下载到了的 nf_rating.js 那两条");
  assert.deepEqual(config.scripts.map((script) => script.name), ["nf_rating.js"]);
  assert.ok(omitted.some((item) => item.id === broken && /拒收/.test(item.reason)));
  assert.equal(omitted.filter((item) => item.reason === "脚本还没下载").length, 2);
  // 用 SDK 的替身（照 schema 与宿主上限查）收一次。
  const fake = fakeIntercept();
  const status = await fake.stubs["intercept.start"](config);
  assert.equal(status.running, true);
});

test("名单：hostname-disabled 与用户删掉的减掉，去重不分大小写", () => {
  const mitm = { hostnames: ["A.example.com", "a.example.com", "b.example.com", "c.example.com"], disabled: ["b.example.com"], skipCertVerify: false, quicBlock: true };
  assert.deepEqual(effectiveHosts(mitm, ["c.example.com"], { ...emptyRewriteState, removedHosts: ["A.EXAMPLE.COM"] }), ["c.example.com"]);
});

test("宿主拒收时 detail 里的 JSON Pointer 指回那一项", () => {
  const config = { upstream: { host: "127.0.0.1", port: 1 }, hosts: ["x.example.com"], rules: [{ id: "url-1" }, { id: "url-2" }], scripts: [{ id: "js-1" }] };
  assert.deepEqual(rejectedTarget("/rules/1/url: 正则编不出来：U_REGEX_MISSING_CLOSE_BRACKET", config), { key: "url-2", reason: "宿主拒收：正则编不出来：U_REGEX_MISSING_CLOSE_BRACKET" });
  assert.equal(rejectedTarget("/scripts/0/source: 超过 512 KiB", config).key, "js-1");
  assert.equal(rejectedTarget("/hosts/0: 写法认不出", config).key, "host:x.example.com");
  assert.equal(rejectedTarget("/rules/9/url: x", config), null);
  assert.equal(rejectedTarget("upstream 不是回环", config), null);
});

test("sing-box 超集过滤：按端口分组；*.x → 后缀；其余通配 → 正则；IP 字面量 → CIDR；排除项不进；* 匹配全部", () => {
  assert.deepEqual(mitmFilter(["-*.apple.example.com", "*.example.com", "api.example.org", "api.example.org:8443", "cdn?.example.net", "*abc*.example.io", "203.0.113.7", "all.example.com:0"]), [
    { ports: [443], match: { domain_suffix: ["example.com"], domain: ["api.example.org"], domain_regex: ["^cdn.\\.example\\.net$", "^.*abc.*\\.example\\.io$"], ip_cidr: ["203.0.113.7/32"] } },
    { ports: [8443], match: { domain: ["api.example.org"] } },
    { ports: null, match: { domain: ["all.example.com"] } },
  ]);
  assert.deepEqual(mitmFilter(["-*.apple.example.com", "*"]), [{ ports: [443], match: {} }]);
  assert.deepEqual(mitmFilter(["-only.example.com"]), []);
});

test("splitSections + parseSurgeRewrite：没有这几段为 null", () => {
  assert.equal(parseSurgeRewrite(splitSections("[Rule]\nFINAL,DIRECT\n"), () => {}), null);
});
