/**
 * 对着构建产物跑：宿主替身扮演 Jarvis，SDK 的 `fakeAndroid()` 扮演连着的手机（按宿主的规则答 `android.*` 与 `logStream.*`）。
 * 断言的是「手机是这个样子时，线缆上提交了什么树、问了宿主什么」。定时器是 node 的假时钟：轮询只在 `tick` 时走一步。
 */
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { extensionRoot, loadModule, proc } from "./support.mjs";

const { createTestHost, fakeAndroid } = await import(pathToFileURL(join(extensionRoot, "..", "..", "sdk", "dist", "testing.js")).href);
const model = await loadModule("model");

mock.timers.enable({ apis: ["setTimeout"] });

const ALL = ["android.apps.read", "android.logcat.read"];
const phone = fakeAndroid();
const preferenceWrites = [];
let grantReply = null;
const host = createTestHost({
  async: {
    ...phone.stubs,
    "preferences.observe": async () => null,
    "preferences.unsubscribe": async () => null,
    "preferences.set": async (params) => {
      preferenceWrites.push(params);
      return null;
    },
    "permissions.request": async ({ ids }) => grantReply ?? { granted: ids, denied: [] },
    "window.open": async () => null,
  },
});
await import(pathToFileURL(join(extensionRoot, "dist", "extension.js")).href);

const activate = async ({ surface = "window", granted = ALL, preferences = {} } = {}) => {
  host.dispatch({ type: "deactivate" });
  await host.settle();
  host.dispatch({ type: "activate", context: { entry: "toolbox", surface, granted, preferences, commands: [] } });
  await host.settle();
};
const tick = async (ms) => {
  mock.timers.tick(ms);
  await host.settle();
};
const byKey = (key) => host.find((node) => node.key === key);
const logView = () => host.find((node) => node.kind === "logView");
const androidCalls = (method) => phone.calls.filter((call) => call.method === method);
const fire = (key, event, payload) => host.fire(byKey(key), event, payload);
const pressAction = async (node, id) => {
  const action = (node.props.actions ?? [node.props.action]).find((candidate) => candidate?.id === id);
  assert.ok(action, `${node.key ?? node.kind} 上应有动作 ${id}`);
  host.dispatch({ type: "ui", handler: action.on.press, payload: {} });
  await host.settle();
};
const latestStream = () => phone.streams.at(-1);
const reset = (devices) => {
  phone.devices = devices;
  phone.calls.length = 0;
};

test("manifest 的行数选项与页面那一份逐项相同（设置页与页面是同一项偏好）", () => {
  const manifest = JSON.parse(readFileSync(join(extensionRoot, "extension.json"), "utf8"));
  const preference = manifest.contributes.settings.preferences.find((entry) => entry.key === "bufferLines");
  assert.deepEqual(preference.options, model.bufferLineChoices);
  assert.equal(preference.default, String(model.defaultBufferLines));
});

test("没授权：一屏「需要两项授权」，不碰 adb；点允许之后接着找设备、接上", async () => {
  reset([{ serial: "P8", name: "Pixel 8", processes: [proc(4321, "com.chat")] }]);
  await activate({ granted: [] });
  assert.equal(androidCalls("devices").length, 0);
  const gate = byKey("gate");
  assert.equal(gate.kind, "empty");
  assert.equal(gate.props.title, "需要两项授权");
  await pressAction(gate, "grant");
  assert.ok(logView(), "点了允许：接上之后画日志区");
  assert.equal(latestStream().serial, "P8");
});

test("只连着一台：自动选它，按偏好的行数开流；日志区拿到句柄、贴底跟随；页头说设备与速率", async () => {
  reset([{ serial: "P8", name: "Pixel 8", processes: [proc(1, "init", false), proc(4321, "com.chat")] }]);
  await activate({ preferences: { bufferLines: "20000" } });
  const opened = androidCalls("logcat").at(-1);
  assert.deepEqual(opened.params, { serial: "P8", lines: 20_000 });
  const view = logView();
  assert.equal(view.props.stream, latestStream().stream);
  assert.equal(view.props.follow, true);
  assert.equal(view.props.filter, undefined, "什么条件都没有：不给 filter");
  phone.streamStats(latestStream().stream, { received: 30_000, retained: 20_000, rate: 512 });
  await host.settle();
  const header = host.find((node) => node.kind === "header");
  assert.equal(header.props.subtitle, "Pixel 8 · 每秒 512 行");
  assert.equal(header.props.tint, "live");
  assert.deepEqual(header.children.map((child) => child.key), ["device", "clear"], "设备进了页头；查找归宿主（⌘F），没有查找框");
  const device = byKey("device");
  assert.equal(device.props.disabled, undefined, "只有一台也不置灰");
  assert.equal(device.props.action.symbol, "arrow.clockwise", "刷新长在设备下拉的尾部");
  assert.equal(byKey("search"), undefined);
  assert.equal(byKey("refresh"), undefined, "不再单独一颗");
  assert.deepEqual(host.latest.children.map((child) => child.key), ["header", "controls", "log"], "页头下第一行就是筛选");
  assert.deepEqual(byKey("controls").children.map((child) => child.key), ["row-filters", "lines"]);
  assert.equal(host.latest.kind, "stack", "根不是 scroll：logView 自己滚");
});

test("刷新（设备下拉尾部那一段）：关掉旧流再开一条；清空只清 Jarvis 里那一份", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  const first = latestStream();
  await pressAction(byKey("device"), "refresh");
  assert.equal(first.open, false, "旧的那条关了");
  const second = latestStream();
  assert.notEqual(second.stream, first.stream);
  assert.equal(second.open, true);
  assert.equal(logView().props.stream, second.stream);
  await fire("clear", "press");
  assert.equal(second.clears, 1);
  assert.equal(phone.openStreams.length, 1, "同一时刻只占一条");
});

test("级别 chip → logView 的条件；至少留一档级别；查找不经过扩展（不给 search）", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  for (const level of ["V", "D", "I"]) await fire(`level-${level}`, "press");
  assert.deepEqual(logView().props.filter, { levels: ["W", "E", "F"] });
  assert.equal(logView().props.search, undefined, "查找归宿主的日志区（⌘F）");
  for (const level of ["W", "E", "F"]) await fire(`level-${level}`, "press");
  assert.equal(byKey("level-F").props.selected, true, "最后一档关不掉");
  // 复位：这个会话后面的测试还要用。
  for (const level of ["V", "D", "I", "W", "E"]) await fire(`level-${level}`, "press");
  assert.equal(logView().props.filter, undefined);
});

test("筛选一行：进程 chip 一直在、没有 ×；「添加筛选」列出四种，加一枚就少一项；级别排在同一行", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  const row = byKey("row-filters");
  assert.equal(row.props.wrap, true, "这一行折行");
  assert.deepEqual(row.children.map((child) => child.key), ["process", "add-filter", "level-V", "level-D", "level-I", "level-W", "level-E", "level-F"]);
  const chip = byKey("process");
  assert.equal(chip.kind, "filter");
  assert.equal(chip.props.mode, "single");
  assert.equal(chip.on.remove, undefined, "进程是固定的筛选器");
  assert.deepEqual(byKey("add-filter").props.options.map((option) => option.title), ["标签", "排除标签", "正文包含", "正则"]);
  await fire("add-filter", "add", "tags");
  assert.deepEqual(byKey("row-filters").children.map((child) => child.key), ["process", "add-filter", "filter-tags", "level-V", "level-D", "level-I", "level-W", "level-E", "level-F"], "加进来的排在级别前面");
  assert.deepEqual(byKey("add-filter").props.options.map((option) => option.value), ["excludeTags", "text", "lineRegex"]);
  assert.equal(logView().props.filter, undefined, "刚加进来、还没勾：不限任何东西");
  await fire("filter-tags", "remove");
  assert.equal(byKey("filter-tags"), undefined);
});

test("标签 chip：候选交给宿主从这条流里数，勾下的值进 logView.filter.tags；移除时条件一起去掉", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  await fire("add-filter", "add", "tags");
  const tags = byKey("filter-tags");
  assert.equal(tags.props.mode, "multiple");
  assert.deepEqual(tags.props.optionsFrom, { stream: latestStream().stream, field: "tag" });
  assert.equal(tags.props.allowsCustom, true);
  assert.equal(tags.props.options, undefined, "扩展手里没有候选");
  await fire("filter-tags", "change", ["OkHttp", "ActivityManager"]);
  assert.deepEqual(logView().props.filter, { tags: ["OkHttp", "ActivityManager"] });
  assert.deepEqual(byKey("filter-tags").props.value, ["OkHttp", "ActivityManager"]);
  await fire("add-filter", "add", "excludeTags");
  await fire("filter-excludeTags", "change", ["chatty"]);
  assert.deepEqual(logView().props.filter, { tags: ["OkHttp", "ActivityManager"], excludeTags: ["chatty"] });
  await fire("filter-tags", "remove");
  await fire("filter-excludeTags", "remove");
  assert.equal(logView().props.filter, undefined);
});

test("正文与正则 chip：一行输入；正则是整行（lineRegex），正文只看正文（text）", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  await fire("add-filter", "add", "lineRegex");
  await fire("add-filter", "add", "text");
  const regex = byKey("filter-lineRegex");
  assert.equal(regex.props.mode, "text");
  assert.equal(regex.props.syntax, "regex");
  assert.equal(byKey("filter-text").props.syntax, undefined);
  await fire("filter-lineRegex", "change", "time.*out");
  await fire("filter-text", "change", "Socket");
  assert.deepEqual(logView().props.filter, { lineRegex: "time.*out", text: "Socket" });
  assert.equal(byKey("filter-lineRegex").props.value, "time.*out");
  assert.deepEqual(byKey("add-filter").props.options.map((option) => option.value), ["tags", "excludeTags"]);
  await fire("filter-lineRegex", "remove");
  await fire("filter-text", "remove");
  assert.equal(logView().props.filter, undefined);
});

test("选进程：只看它与它的子进程；崩溃重启换了 pid，之前的 pid 仍在条件里；选回全部进程清掉", async () => {
  reset([{ serial: "P8", name: "Pixel 8", processes: [proc(1, "init", false), proc(4321, "com.chat"), proc(4400, "com.chat:push"), proc(5000, "com.other")] }]);
  await activate();
  const chip = byKey("process");
  assert.equal(chip.kind, "filter", "进程是一枚筛选 chip（单选、宿主给搜索框）");
  assert.deepEqual(chip.props.options.slice(0, 4).map((option) => option.value), ["", "com.chat", "com.chat:push", "com.other"]);
  await fire("process", "change", "com.chat");
  assert.deepEqual(logView().props.filter, { pids: [4321, 4400] });
  phone.devices[0].processes = [proc(1, "init", false), proc(6100, "com.chat"), proc(5000, "com.other")];
  await tick(5000);
  assert.deepEqual(logView().props.filter, { pids: [4321, 4400, 6100] });
  await fire("process", "change", "");
  assert.equal(logView().props.filter, undefined);
});

test("选着的进程还没跑：一行都不显示，空着那一句说要启动它；页头标「未运行」", async () => {
  reset([{ serial: "P8", name: "Pixel 8", processes: [proc(5000, "com.other")] }]);
  await activate();
  await fire("process", "change", "com.other");
  phone.devices[0].processes = [];
  await tick(5000);
  // 下拉里仍有它（带「未运行」），选它的那一刻没有 pid 可记
  await fire("process", "change", "");
  await fire("process", "change", "com.other");
  assert.deepEqual(logView().props.filter, { pids: [] });
  assert.match(logView().props.emptyText, /还没在跑/);
  assert.match(host.find((node) => node.kind === "header").props.subtitle, /com\.other（未运行）/);
  await fire("process", "change", "");
});

test("改行数：页面上的下拉写偏好并按新行数重接；设置页改了（onChange）也重接，不再写回", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  await fire("lines", "change", "50000");
  assert.deepEqual(preferenceWrites.at(-1), { key: "bufferLines", value: "50000" });
  assert.equal(latestStream().lines, 50_000);
  assert.equal(byKey("lines").props.value, "50000");
  const writes = preferenceWrites.length;
  const token = host.subscriptionToken("preferences");
  host.emit(token, { bufferLines: "5000" });
  await host.settle();
  assert.equal(latestStream().lines, 5000);
  assert.equal(preferenceWrites.length, writes, "回声不写回");
  assert.equal(phone.openStreams.length, 1);
});

test("拔掉：日志区留着、页头「已断开」；插回来自己重接", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  const before = latestStream();
  const saved = phone.devices;
  phone.devices = [];
  phone.endStream(before.stream, "adb 退出了：设备被拔掉了");
  await tick(3000);
  assert.equal(logView().props.stream, before.stream, "日志区还画着那一份");
  assert.equal(host.find((node) => node.kind === "header").props.subtitle, "Pixel 8 · 已断开");
  assert.equal(byKey("ended").props.title, "设备断开了");
  assert.match(byKey("device").props.options[0].title, /已断开/);
  phone.devices = saved;
  await tick(3000);
  const after = latestStream();
  assert.notEqual(after.stream, before.stream, "回来了：重接一条");
  assert.equal(logView().props.stream, after.stream);
  assert.equal(byKey("ended"), undefined);
});

test("流断了而设备还在：说一句、给「重新连接」，不自己重接", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  const before = latestStream();
  phone.endStream(before.stream, "logcat 退出了（exit 255）");
  await host.settle();
  await tick(3000);
  assert.equal(latestStream().stream, before.stream, "没有自己重接");
  const note = byKey("ended");
  assert.equal(note.props.title, "日志流断了");
  assert.equal(note.props.body, "logcat 退出了（exit 255）");
  await pressAction(note, "reconnect");
  assert.notEqual(latestStream().stream, before.stream);
  assert.equal(byKey("ended"), undefined);
});

test("两台设备：选第一台能用的；下拉换一台就关旧开新、清掉进程选择", async () => {
  reset([
    { serial: "EMU", name: "Pixel 9a", state: "unauthorized" },
    { serial: "P8", name: "Pixel 8", processes: [proc(4321, "com.chat")] },
    { serial: "TAB", name: "Tab S9", processes: [proc(7000, "com.tab")] },
  ]);
  await activate();
  assert.equal(latestStream().serial, "P8");
  assert.equal(byKey("device").props.disabled, undefined);
  await fire("process", "change", "com.chat");
  const before = latestStream();
  await fire("device", "change", "TAB");
  assert.equal(before.open, false);
  assert.equal(latestStream().serial, "TAB");
  assert.equal(byKey("process").props.value, "", "换了手机：进程回到全部");
});

test("空态：未找到 adb / 没有设备 / 未授权调试 / 离线，各说各的话", async () => {
  reset([]);
  phone.failNext("devices", { code: "host.failure", message: "未找到 adb：在 设置 · APK 工具 里配好 platform-tools" });
  await activate();
  assert.equal(byKey("gate").props.title, "未找到 adb");
  await tick(3000);
  assert.equal(byKey("gate").props.title, "没有连着的设备");
  phone.devices = [{ serial: "EMU", name: "Pixel 9a", state: "unauthorized" }];
  await tick(3000);
  const unauthorized = host.find((node) => node.kind === "empty");
  assert.match(unauthorized.props.title, /还没允许这台电脑调试/);
  assert.equal(androidCalls("logcat").length, 0, "读不了的设备不开流");
  phone.devices = [{ serial: "EMU", name: "Pixel 9a", state: "offline" }];
  await tick(3000);
  assert.match(host.find((node) => node.kind === "empty").props.title, /离线/);
  phone.devices = [{ serial: "EMU", name: "Pixel 9a" }];
  await tick(3000);
  assert.equal(latestStream().serial, "EMU", "允许了调试之后自己接上");
});

test("工具箱面板：同一组控件排成两行（筛选 + 级别 + 行数一行、折行）、日志区在最后；多一颗「在窗口中打开」，没有页头", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate({ surface: "toolbox" });
  assert.equal(host.find((node) => node.kind === "header"), undefined);
  assert.deepEqual(host.latest.children.map((child) => child.key), ["row-target", "row-filters", "log"]);
  assert.deepEqual(byKey("row-target").children.map((child) => child.key ?? child.kind), ["device", "spacer", "clear", "window"]);
  assert.deepEqual(byKey("row-filters").children.map((child) => child.key), ["process", "add-filter", "level-V", "level-D", "level-I", "level-W", "level-E", "level-F", "lines"]);
  assert.equal(byKey("device").props.action.id, "refresh");
  assert.equal(byKey("search"), undefined, "查找归宿主（⌘F）");
  assert.equal(byKey("filter"), undefined, "过滤框退役了：它能写的每一样都有了 chip");
  await fire("window", "press");
  assert.ok(host.invocations.some((request) => request.namespace === "window" && request.method === "open"));
});

test("离开页面：关掉流、退订；轮询停下", async () => {
  reset([{ serial: "P8", name: "Pixel 8" }]);
  await activate();
  const stream = latestStream();
  host.dispatch({ type: "deactivate" });
  await host.settle();
  assert.equal(stream.open, false);
  assert.ok(phone.calls.some((call) => call.method === "logStream.unsubscribe"));
  const polls = androidCalls("devices").length;
  await tick(30_000);
  assert.equal(androidCalls("devices").length, polls, "页面离开之后不再问设备");
});
