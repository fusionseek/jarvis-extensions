/**
 * 后台会话里的拦截器维护（jarvis-mac specs/20261129-232136-proxy-mitm-rewrite-scripts M-13）：每 30 秒看一次——
 * 拦截器没在跑或换了端口（Jarvis 那一侧重启过）就重新交一份、重新载入 sing-box；脚本到点重下。
 * 与前台各自一个进程（同真机：两个会话内存不相通）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { jmsSubscription } from "./support.mjs";
import { ALL, callsOf, createProxyHost, idle, lastConfig } from "./host.mjs";

const scene = await createProxyHost();
const { host, storage, timers, intercept } = scene;

const JMS = "https://sub.example.com/link/synthetic-token?mu=0";
const SCRIPT = "https://scripts.example.com/a.js";

const menu = async (event, options = {}) => {
  await host.menuBarEvent(event, { granted: scene.granted, preferences: scene.preferences, ...options });
  await idle(scene);
};

scene.granted = [...ALL];
scene.preferences = { updateInterval: "never" };
scene.subscriptions = [JMS];
scene.responses = { [JMS]: { status: 200, headers: {}, text: jmsSubscription } };

test("拦截器换了端口：30 秒内重新交一份、sing-box 指向新端口；没下载过的脚本补下", async () => {
  // 存储里直接放一份手动规则与开关（前台会话写的那几个键），后台只读存储。
  const line = `n = type=http-response,pattern=^https://api\\.example\\.com,script-path=${SCRIPT}`;
  await menu("start");
  await menu("select", { itemId: "update" });
  storage.map.set("mitm.enabled", "true");
  const { loadSource } = await import("./support.mjs");
  const { parseScript } = await loadSource();
  const parsed = parseScript(line, "manual", new Set());
  storage.map.set("rewrite.manual", JSON.stringify({ hosts: ["*.example.com"], chunks: 1 }));
  storage.map.set("rewrite.manual:0", JSON.stringify([parsed.entry]));
  await menu("select", { itemId: "toggle" });
  assert.equal(intercept.running, true);
  assert.equal(lastConfig(scene).outbounds.find((outbound) => outbound.tag === "intercept").server_port, 51234);
  assert.equal(intercept.config.rules.length, 0, "脚本没下载：那一条不交");

  // Jarvis 那一侧重启过拦截器：换了端口。脚本地址也贴进了设置。
  intercept.port = 52000;
  scene.ruleSetURLs = [SCRIPT];
  scene.responses[SCRIPT] = { status: 200, headers: {}, text: "$done({})" };
  const reloads = callsOf(scene, "daemon.reload").length;
  await timers.advance(30_000);
  await idle(scene);
  // 宿主替身在 `start` 时交回的仍是 `port`；维护看到 status 的端口与记下的不同，就重新 start 并重新载入。
  assert.equal(callsOf(scene, "daemon.reload").length, reloads + 1);
  assert.equal(lastConfig(scene).outbounds.find((outbound) => outbound.tag === "intercept").server_port, 52000);
  assert.equal(storage.get("control").interceptPort, 52000);
  assert.equal(scene.fetches.filter((fetch) => fetch.url === SCRIPT).length, 1);
  assert.equal(intercept.config.scripts.length, 1, "下载到了：交给拦截器");
});
