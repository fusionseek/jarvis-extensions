/**
 * 窗口「改写」页与拦截器的生命周期（jarvis-mac specs/20261129-232136-proxy-mitm-rewrite-scripts M-2、M-8、M-13、M-14、M-16），对着构建产物跑：
 * 开关、开代理时先起拦截器、证书没信任时不交 HTTPS、信任之后重新载入、手动加删停用、脚本要贴进设置才下载、宿主拒收一条时去掉再交、关代理时停。
 *
 * 宿主的拦截器由 SDK 的 `fakeIntercept()` 扮演（按 schema 与宿主上限查配置）；配置是合成的，主机都在 example.* 下。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { jmsSubscription } from "./support.mjs";
import { ALL, callsOf, createProxyHost, idle, lastConfig } from "./host.mjs";

const scene = await createProxyHost();
const { host, storage, intercept } = scene;

const JMS = "https://sub.example.com/link/synthetic-token?mu=0";
const SCRIPT = "https://scripts.example.com/price.js";

const byKey = (key) => host.find((node) => node.key === key);
const fire = async (node, event, payload) => {
  assert.ok(node, "节点应在树里");
  await host.fire(node, event, payload);
  await idle(scene);
};
const pressAction = async (node, id) => {
  assert.ok(node, `应有节点（动作 ${id}）`);
  const action = (node.props.actions ?? []).find((candidate) => candidate.id === id);
  assert.ok(action, `${node.key} 上应有动作 ${id}`);
  host.dispatch({ type: "ui", handler: action.on.press, payload: {} });
  await idle(scene);
};
const activate = async (surface = "window") => {
  host.dispatch({ type: "deactivate" });
  host.dispatch({ type: "activate", context: { entry: "toolbox", surface, granted: scene.granted, preferences: scene.preferences, commands: [] } });
  await idle(scene);
};
const show = async (view) => {
  await fire(host.latest, "change", view);
};
const interceptCalls = (method) => intercept.calls.filter((call) => call.method === method && !call.error);
const interceptRules = (config) => config.route.rules.filter((rule) => rule.outbound === "intercept");

const profile = `[General]
loglevel = notify
[Rule]
DOMAIN-SUFFIX,example.com,DIRECT
FINAL,DIRECT
[URL Rewrite]
^https?:\\/\\/ads\\.example\\.com\\/ - reject
^https?:\\/\\/(www.)?g\\.example\\.cn https://www.example.com 302
[Header Rewrite]
http-request ^https://api\\.example\\.com header-add DNT 1
[MITM]
hostname = *.example.com, api.example.org:8443
ca-passphrase = synthetic-passphrase
[Script]
price = type=http-response,pattern=^https://api\\.example\\.com/detail,requires-body=1,script-path=${SCRIPT}
`;

scene.granted = [...ALL];
scene.preferences = { updateInterval: "never" };
scene.subscriptions = [JMS];
scene.responses = { [JMS]: { status: 200, headers: {}, text: jmsSubscription } };

test("改写页：左边栏多一页；没导入、没开时说清楚；开关在页头", async () => {
  await activate();
  assert.ok(host.latest.props.items.some((item) => item.value === "rewrite" && item.title === "改写"));
  await show("rewrite");
  assert.equal(byKey("mitm-toggle").props.value, false);
  assert.match(byKey("rewrite-header").props.subtitle, /关着/);
  assert.ok(byKey("hosts-empty"));
  assert.equal(byKey("rewrite-table").props.rows.length, 0);
});

test("导入 Surge 配置：MITM 名单、改写、脚本进「改写」页；证书口令不进存储", async () => {
  await show("rules");
  scene.picked = { name: "synthetic.conf", text: profile };
  await pressAction(byKey("surge"), "import");
  assert.ok(!JSON.stringify([...storage.map.values()]).includes("synthetic-passphrase"));
  assert.match(byKey("surge-rewrite").props.value, /MITM 2 个域名 · URL 改写 2 · Header 改写 1 · 脚本 1 · 1 个脚本文件/);
  await show("rewrite");
  assert.deepEqual(byKey("hosts-list").children.map((row) => row.props.title), ["*.example.com", "api.example.org:8443"]);
  const rows = byKey("rewrite-table").props.rows;
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map((row) => row.cells[0]), ["URL 改写", "URL 改写", "Header 改写", "脚本"]);
  assert.match(rows[3].cells[5], /脚本还没下载/);
  assert.equal(byKey("scripts-copy").props.text, SCRIPT, "脚本地址来自文件：要用户贴进设置");
  assert.equal(scene.fetches.filter((fetch) => fetch.url === SCRIPT).length, 0, "没贴进设置的脚本不下载");
});

test("打开 MITM（代理关着）：只记下开关，不起拦截器；开代理时先起拦截器，证书没信任时不交 HTTPS、只交明文 HTTP", async () => {
  await fire(byKey("mitm-toggle"), "change", true);
  assert.equal(storage.get("mitm.enabled"), true);
  assert.equal(interceptCalls("start").length, 0, "代理没开：不起拦截器");
  await activate("toolbox");
  await fire(byKey("power"), "change", true);
  const started = interceptCalls("start");
  assert.equal(started.length, 1);
  assert.deepEqual(started[0].config.upstream, { host: "127.0.0.1", port: 19092 }, "回流端口 = 控制端口（缺省 19090）+ 2");
  assert.deepEqual(started[0].config.hosts, ["*.example.com", "api.example.org:8443"]);
  assert.equal(started[0].config.rules.length, 3, "脚本没下载：那一条不交");
  const config = lastConfig(scene);
  assert.ok(config.inbounds.some((inbound) => inbound.tag === "intercept-in" && inbound.listen_port === 19092));
  assert.ok(config.outbounds.some((outbound) => outbound.tag === "intercept" && outbound.server_port === 51234));
  assert.deepEqual(interceptRules(config).map((rule) => rule.protocol ?? "mitm"), ["http"], "证书没信任：只交明文 HTTP");
  assert.equal(storage.get("control").interceptPort, 51234);
});

test("信任证书：系统弹框（替身直接答应）→ 交 MITM 那几条、重新载入 sing-box；取消时说一声", async () => {
  await activate();
  await show("rewrite");
  assert.ok(byKey("rewrite-untrusted"), "开着却没信任：提示");
  const reloadsBefore = callsOf(scene, "daemon.reload").length;
  await fire(byKey("mitm-trust"), "press");
  assert.equal(intercept.caState, "trusted");
  assert.equal(callsOf(scene, "daemon.reload").length, reloadsBefore + 1, "路由变了：重新载入");
  const rules = interceptRules(lastConfig(scene));
  assert.deepEqual(rules.map((rule) => rule.port ?? rule.protocol), [[443], [8443], "http"]);
  assert.ok(lastConfig(scene).route.rules.some((rule) => rule.network === "udp" && rule.action === "reject" && rule.domain_suffix?.includes("example.com")), "QUIC 拦掉");
  assert.equal(byKey("mitm-trust"), undefined, "信任了：页头不再有按钮");
  intercept.cancelNextTrust();
  await pressAction(byKey("rewrite-ca"), "untrust");
  assert.equal(intercept.caState, "trusted");
  assert.match(byKey("rewrite-header").props.subtitle, /取消了/);
});

test("手动加一条：同一个解析器；只改规则内容时只交给拦截器、不重新载入 sing-box；写错了说清楚", async () => {
  const reloadsBefore = callsOf(scene, "daemon.reload").length;
  await fire(byKey("rewrite-kind"), "change", "url");
  await fire(byKey("rewrite-input"), "change", "^http://m\\.example\\.com\\/ad - reject-img");
  await pressAction(byKey("rewrite-add"), "add");
  assert.deepEqual(intercept.config.rules[0].action, { type: "reject", status: 200, body: "gif" }, "手动的排在前面");
  assert.equal(callsOf(scene, "daemon.reload").length, reloadsBefore, "路由没变：不碰 sing-box");
  assert.equal(byKey("rewrite-input").props.value, "", "加上了就清空");
  assert.equal(byKey("rewrite-table").props.rows[0].cells[3], "手动");
  await fire(byKey("rewrite-input"), "change", "^http://(broken - reject");
  await pressAction(byKey("rewrite-add"), "add");
  assert.match(byKey("rewrite-header").props.subtitle, /URL 改写：正则编不出来/);
  await fire(byKey("rewrite-kind"), "change", "host");
  await fire(byKey("rewrite-input"), "change", "https://manual.example.net/path");
  await pressAction(byKey("rewrite-add"), "add");
  assert.equal(intercept.config.hosts[0], "manual.example.net", "粘了整个网址也只取主机；手动的在前");
});

test("选一行看详情：停用 / 启用；手动的能删、导入的只能停用", async () => {
  const table = byKey("rewrite-table");
  const imported = table.props.rows.find((row) => row.cells[3] === "导入" && row.cells[0] === "Header 改写");
  await fire(table, "select", imported.id);
  assert.ok(byKey("rewrite-detail"));
  assert.ok(!(byKey("rewrite-detail").props.actions ?? []).some((action) => action.id === "delete"));
  await pressAction(byKey("rewrite-detail"), "disable");
  assert.ok(!intercept.config.rules.some((rule) => rule.id === imported.id));
  assert.equal(byKey("rewrite-table").props.rows.find((row) => row.id === imported.id).cells[5], "停用");
  await pressAction(byKey("rewrite-detail"), "enable");
  assert.ok(intercept.config.rules.some((rule) => rule.id === imported.id));
  const manual = byKey("rewrite-table").props.rows.find((row) => row.cells[3] === "手动");
  await fire(byKey("rewrite-table"), "select", manual.id);
  await pressAction(byKey("rewrite-detail"), "delete");
  assert.ok(!intercept.config.rules.some((rule) => rule.id === manual.id));
  assert.equal(byKey("rewrite-detail"), undefined, "删掉的不再选中");
});

test("脚本：贴进「规则集与脚本地址」之后下载、交给拦截器；源码不进页面", async () => {
  scene.responses[SCRIPT] = { status: 200, headers: {}, text: "var body = JSON.parse($response.body); $done({ body: JSON.stringify(body) });" };
  scene.ruleSetURLs = [SCRIPT];
  scene.changePreferences({ ruleSets: [SCRIPT] });
  await idle(scene);
  assert.equal(scene.fetches.filter((fetch) => fetch.url === SCRIPT).length, 1);
  assert.deepEqual(intercept.config.scripts.map((script) => script.name), ["price"]);
  assert.match(intercept.config.scripts[0].source, /\$done/);
  assert.ok(intercept.config.rules.some((rule) => rule.action.type === "script"));
  assert.equal(byKey("scripts-copy"), undefined, "都贴进去了：不再提示复制");
  assert.match(byKey("script:" + intercept.config.scripts[0].id).props.subtitle, /下载于/);
});

test("宿主拒收一条（invalid.argument + JSON Pointer）：记为拒收、去掉再交；其余照常", async () => {
  const before = intercept.config.rules.map((rule) => rule.id);
  intercept.failNextStart({ code: "invalid.argument", message: "拦截配置不合法", detail: "/rules/0/url: 正则编不出来：U_REGEX_RULE_SYNTAX" });
  await fire(byKey("rewrite-kind"), "change", "header");
  await fire(byKey("rewrite-input"), "change", "http-response ^https://api\\.example\\.com header-del Set-Cookie");
  await pressAction(byKey("rewrite-add"), "add");
  // 手动的排在最前：被拒收的第 0 条正是新加的这一条。
  const state = storage.get("rewrite.state");
  const brokenIDs = Object.keys(state.broken);
  assert.equal(brokenIDs.length, 1);
  assert.match(state.broken[brokenIDs[0]], /宿主拒收：正则编不出来/);
  const row = byKey("rewrite-table").props.rows.find((candidate) => candidate.id === brokenIDs[0]);
  assert.equal(row.cells[0], "Header 改写");
  assert.match(row.cells[5], /宿主拒收/);
  assert.deepEqual(intercept.config.rules.map((rule) => rule.id), before, "去掉它再交：其余原样");
  // 再启用就再试一次。
  await fire(byKey("rewrite-table"), "select", brokenIDs[0]);
  await pressAction(byKey("rewrite-detail"), "disable");
  await pressAction(byKey("rewrite-detail"), "enable");
  assert.equal(storage.get("rewrite.state").broken[brokenIDs[0]], undefined);
  assert.equal(intercept.config.rules[0].id, brokenIDs[0]);
});

test("拦截日志：订阅推来的一批画在日志面板里（最新的在上）", async () => {
  intercept.emitLog(host, {
    entries: [
      { at: Date.now(), level: "info", source: "script", scriptID: "price", message: "fetched price history" },
      { at: Date.now(), level: "warn", source: "tls", host: "pinned.example.com", message: "客户端不信任本机证书，本次改为透传" },
    ],
  });
  await idle(scene);
  const text = byKey("rewrite-log-lines").props.text.split("\n");
  assert.match(text[0], /pinned\.example\.com/);
  assert.match(text[1], /price fetched price history/);
  await pressAction(byKey("rewrite-log"), "clear-log");
  assert.ok(byKey("rewrite-log-empty"));
});

test("拦截器起不来（host.failure）：代理照常开着，页头写明原因、sing-box 里没有那几条", async () => {
  await activate("toolbox");
  await fire(byKey("power"), "change", false);
  assert.equal(intercept.running, false, "关代理时停拦截器");
  assert.ok(interceptCalls("stop").length > 0);
  intercept.failNextStart({ code: "host.failure", message: "钥匙串里存不进本机证书" });
  await fire(byKey("power"), "change", true);
  assert.equal(scene.daemons.status("sing-box").state, "running", "代理照常开");
  assert.equal(interceptRules(lastConfig(scene)).length, 0);
  assert.match(byKey("message").props.text, /拦截器没能起来：钥匙串里存不进本机证书；这一次没有 MITM 与改写/, "开启的结果里说一声");
  await activate();
  await show("rewrite");
  assert.match(byKey("rewrite-header").props.subtitle, /拦截器没能起来：钥匙串里存不进本机证书/);
});

test("关掉 MITM：停拦截器、从 sing-box 里拿掉那几条", async () => {
  // 先让它起来（上一条的失败只一次）：重新载入一次。
  await fire(byKey("mitm-toggle"), "change", false);
  await fire(byKey("mitm-toggle"), "change", true);
  assert.equal(intercept.running, true);
  assert.ok(interceptRules(lastConfig(scene)).length > 0);
  await fire(byKey("mitm-toggle"), "change", false);
  assert.equal(intercept.running, false);
  assert.equal(interceptRules(lastConfig(scene)).length, 0);
  assert.ok(!lastConfig(scene).inbounds.some((inbound) => inbound.tag === "intercept-in"));
  assert.equal(storage.get("control").interceptDigest, undefined);
});
