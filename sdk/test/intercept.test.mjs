import test from "node:test";
import assert from "node:assert/strict";
import { createTestHost, fakeIntercept } from "../dist/testing.js";

// SDK 2.19（jarvis-mac specs/20261129-232136-proxy-mitm-rewrite-scripts M-11）：拦截代理——线缆上的 namespace / method / 参数，
// 以及 fakeIntercept() 按 schema 与宿主上限（M-12）查配置、演信任框与日志订阅。
const intercept = fakeIntercept();
const host = createTestHost({ async: { ...intercept.stubs } });
const { defineExtension, jarvis, capabilityTiers, sdkVersion, JarvisError } = await import("../dist/index.js");
defineExtension({});

const rejection = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail("应该被拒绝");
};
const settle = async () => {
  await host.settle();
  for (let round = 0; round < 4; round += 1) await new Promise((resolve) => setImmediate(resolve));
};
const config = (extra = {}) => ({
  upstream: { host: "127.0.0.1", port: 19092 },
  hosts: ["-*.apple.example.com", "*.example.com", "api.example.org:8443"],
  rules: [
    { id: "url-1", phase: "request", url: "^https?://ads\\.example\\.com/", action: { type: "reject", status: 404, body: "empty" } },
    { id: "js-rule", phase: "response", url: "^https://api\\.example\\.com/detail", action: { type: "script", script: "js-1", requiresBody: true, timeout: 5 } },
  ],
  scripts: [{ id: "js-1", name: "price.js", source: "$done({})" }],
  ...extra,
});

test("SDK 是 2.19.0；network.intercept 是高档", () => {
  assert.equal(sdkVersion, "2.19.0");
  assert.equal(capabilityTiers["network.intercept"], "high");
});

test("start：线缆上是 intercept.start，配置原样；CA 第一次用时生成（missing → untrusted）；已在跑等同 update", async () => {
  assert.equal(intercept.caState, "missing");
  const status = await jarvis.intercept.start(config());
  const call = host.invocations.at(-1);
  assert.equal(call.namespace, "intercept");
  assert.equal(call.method, "start");
  assert.deepEqual(call.params, config());
  assert.equal(status.running, true);
  assert.equal(status.port, 51234);
  assert.equal(status.ca.state, "untrusted");
  assert.deepEqual(intercept.config, config());
  const again = await jarvis.intercept.update(config({ hosts: [] }));
  assert.equal(again.running, true);
  assert.deepEqual(intercept.config.hosts, []);
});

test("不合法的配置：invalid.argument，detail 是 JSON Pointer", async () => {
  const cases = [
    [config({ upstream: { host: "192.168.1.2", port: 8888 } }), /^\/upstream\/host: /],
    [config({ rules: [{ id: "r", phase: "response", url: "^x", action: { type: "redirect", status: 302, replacement: "y" } }] }), /^\/rules\/0\/action\/type: redirect 只在请求阶段/],
    [config({ rules: [{ id: "r", phase: "request", url: "^(x", action: { type: "reject", status: 404, body: "empty" } }] }), /^\/rules\/0\/url: 正则编不出来/],
    [config({ rules: [{ id: "r", phase: "request", url: "^x", action: { type: "script", script: "nope" } }], scripts: [] }), /^\/rules\/0\/action\/script: /],
    [config({ rules: [{ id: "r", phase: "request", url: "^x", action: { type: "header", operation: "add", name: "Content-Length", value: "1" } }] }), /Content-Length/],
    [config({ hosts: ["has space.example.com"] }), /^\/hosts\/0: /],
    [config({ rules: [config().rules[0], config().rules[0]] }), /^\/rules\/1\/id: id 重复/],
  ];
  for (const [bad, pointer] of cases) {
    const error = await rejection(jarvis.intercept.start(bad));
    assert.ok(error instanceof JarvisError);
    assert.equal(error.code, "invalid.argument");
    assert.match(error.detail, pointer);
  }
});

test("trust / untrust：改 CA 状态；取消 → cancelled", async () => {
  const trusted = await jarvis.intercept.trust();
  assert.equal(trusted.ca.state, "trusted");
  assert.match(trusted.ca.sha256, /^[0-9a-f]{64}$/);
  intercept.cancelNextTrust();
  const cancelled = await rejection(jarvis.intercept.untrust());
  assert.equal(cancelled.code, "cancelled");
  assert.equal(intercept.caState, "trusted");
  const untrusted = await jarvis.intercept.untrust();
  assert.equal(untrusted.ca.state, "untrusted");
});

test("status 带上测试里设的命中与拒证书的主机；stop 之后 update 被拒、stop 再调是空操作", async () => {
  intercept.rules = [{ id: "url-1", hits: 3, failures: 0 }];
  intercept.rejectedHosts = ["pinned.example.com"];
  const status = await jarvis.intercept.status();
  assert.deepEqual(status.rules, [{ id: "url-1", hits: 3, failures: 0 }]);
  assert.deepEqual(status.rejectedHosts, ["pinned.example.com"]);
  const stopped = await jarvis.intercept.stop();
  assert.equal(stopped.running, false);
  assert.equal(stopped.port, undefined);
  assert.equal((await rejection(jarvis.intercept.update(config()))).code, "host.failure");
  assert.equal((await jarvis.intercept.stop()).running, false);
});

test("watch：订阅线缆上带 token；推来的一批交给回调；退订走 intercept.unsubscribe", async () => {
  const seen = [];
  const unsubscribe = jarvis.intercept.watch((event) => seen.push(event));
  await settle();
  const token = host.subscriptionToken("intercept", "watch");
  assert.ok(token);
  intercept.emitLog(host, { entries: [{ at: 1, level: "info", source: "script", scriptID: "js-1", message: "hi" }], dropped: 2 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].entries[0].message, "hi");
  assert.equal(seen[0].dropped, 2);
  unsubscribe();
  await settle();
  const last = host.invocations.at(-1);
  assert.deepEqual([last.namespace, last.method, last.params], ["intercept", "unsubscribe", { token }]);
});

test("failNextStart：下一次 start 以给的错误拒绝（只一次）", async () => {
  intercept.failNextStart({ code: "host.failure", message: "钥匙串里存不进本机证书" });
  const error = await rejection(jarvis.intercept.start(config()));
  assert.equal(error.code, "host.failure");
  assert.equal((await jarvis.intercept.start(config())).running, true);
});
