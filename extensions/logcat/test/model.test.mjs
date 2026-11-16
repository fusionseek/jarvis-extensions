/**
 * 纯函数：挑哪台设备、进程下拉、选中的进程记住哪些 pid、条件怎么拼、状态行怎么说、行数偏好怎么读。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { loadModule, proc } from "./support.mjs";

const model = await loadModule("model");
const device = (serial, state = "device", name = serial) => ({ serial, name, state, ready: state === "device" });

test("挑设备：只连着一台能用的就选它；选着的能用就留着", () => {
  assert.equal(model.chooseSerial([device("A")], null), "A");
  assert.equal(model.chooseSerial([device("A"), device("B")], "B"), "B");
  assert.equal(model.chooseSerial([device("X", "unauthorized"), device("B")], null), "B", "先挑能用的");
  assert.equal(model.chooseSerial([], null), null);
});

test("挑设备：接上过的那台拔掉 / 掉线也留着（日志区不动）；没接上过的换成能用的", () => {
  assert.equal(model.chooseSerial([], "A", true), "A");
  assert.equal(model.chooseSerial([device("A", "offline"), device("B")], "A", true), "A");
  assert.equal(model.chooseSerial([device("A", "unauthorized"), device("B")], "A", false), "B");
  assert.equal(model.chooseSerial([device("A", "unauthorized")], "A", false), "A", "一台能用的都没有：留着它，好说清它怎么了");
  assert.equal(model.chooseSerial([device("Z", "offline")], null), "Z");
});

test("选中的进程：同名与它的子进程都算；崩溃重启的新 pid 接在后面，旧的不丢", () => {
  assert.equal(model.belongsTo("com.chat:push", "com.chat"), true);
  assert.equal(model.belongsTo("com.chatty", "com.chat"), false);
  const first = model.trackPids([], [proc(10, "com.chat"), proc(11, "com.chat:push"), proc(12, "com.other")], "com.chat");
  assert.deepEqual(first, [10, 11]);
  const restarted = model.trackPids(first, [proc(40, "com.chat"), proc(11, "com.chat:push")], "com.chat");
  assert.deepEqual(restarted, [10, 11, 40]);
  assert.deepEqual(model.trackPids(first, [], "com.chat"), [10, 11], "此刻没在跑：之前那几个 pid 还在");
});

test("记住的 pid 至多 64 个，丢最旧的", () => {
  let tracked = [];
  for (let pid = 1; pid <= 70; pid += 1) tracked = model.trackPids(tracked, [proc(pid, "com.chat")], "com.chat");
  assert.equal(tracked.length, 64);
  assert.equal(tracked[0], 7);
  assert.equal(tracked.at(-1), 70);
});

test("进程下拉：全部进程在最前，应用进程（按名字）在系统进程前；同名只列一项；没在跑的选中项也列出来", () => {
  const options = model.processOptions([proc(1, "init", false), proc(30, "com.zeta"), proc(20, "com.alpha"), proc(21, "com.alpha")], null);
  assert.deepEqual(options.map((option) => option.value), ["", "com.alpha", "com.zeta", "init"]);
  assert.equal(options[1].title, "com.alpha (20)");
  const missing = model.processOptions([proc(30, "com.zeta")], "com.gone");
  assert.deepEqual(missing.slice(0, 2).map((option) => option.title), ["全部进程", "com.gone（未运行）"]);
  assert.deepEqual(model.processOptions(null, null), [{ value: "", title: "全部进程" }]);
});

test("进程下拉至多 200 项", () => {
  const many = Array.from({ length: 300 }, (_, index) => proc(index + 1, `p${String(index).padStart(3, "0")}`, false));
  assert.equal(model.processOptions(many, null).length, 200);
});

const ALL_LEVELS = ["V", "D", "I", "W", "E", "F"];

test("条件：什么都不限时不给 filter；级别全开不写 levels；空着的筛选不限任何东西", () => {
  assert.deepEqual(model.buildFilter(ALL_LEVELS, [], null), { filter: undefined, problems: [] });
  const empty = [{ kind: "tags", values: [] }, { kind: "text", text: "" }, { kind: "lineRegex", text: "" }];
  assert.deepEqual(model.buildFilter(ALL_LEVELS, empty, null), { filter: undefined, problems: [] });
  assert.deepEqual(model.buildFilter(["W", "E", "F"], [], null).filter, { levels: ["W", "E", "F"] });
});

test("条件：选了进程就是它记住的 pid（可能为空：还没跑起来，一行都不显示）", () => {
  assert.deepEqual(model.buildFilter(ALL_LEVELS, [], [10, 11]).filter, { pids: [10, 11] });
  assert.deepEqual(model.buildFilter(ALL_LEVELS, [], []).filter, { pids: [] });
});

test("条件：标签、排除标签、正文、整行正则各进各的字段", () => {
  const filters = [
    { kind: "tags", values: ["OkHttp", "okhttp", " Net "] },
    { kind: "excludeTags", values: ["chatty"] },
    { kind: "text", text: "timeout" },
    { kind: "lineRegex", text: "\\s4120\\s" },
  ];
  assert.deepEqual(model.buildFilter(ALL_LEVELS, filters, null), {
    filter: { tags: ["OkHttp", "Net"], excludeTags: ["chatty"], text: "timeout", lineRegex: "\\s4120\\s" },
    problems: [],
  });
});

test("条件：标签超过 16 个只取前 16 个、正文超过 200 字只取前 200 字，并说一句", () => {
  const many = Array.from({ length: 20 }, (_, index) => `T${index}`);
  const built = model.buildFilter(ALL_LEVELS, [{ kind: "tags", values: many }, { kind: "text", text: "x".repeat(250) }], null);
  assert.equal(built.filter.tags.length, 16);
  assert.equal(built.filter.text.length, 200);
  assert.match(built.problems.join("；"), /标签只取前 16 个.*正文条件只取前 200 个字/);
});

test("添加筛选：每种至多一枚，加过的不再列；改值类型对不上不动；移除之后又能加", () => {
  assert.deepEqual(model.addableFilters([]).map((entry) => entry.value), ["tags", "excludeTags", "text", "lineRegex"]);
  let filters = model.addFilter([], "lineRegex");
  filters = model.addFilter(filters, "tags");
  filters = model.addFilter(filters, "tags");
  assert.deepEqual(filters, [{ kind: "lineRegex", text: "" }, { kind: "tags", values: [] }], "先后 = 加进来的先后");
  assert.deepEqual(model.addableFilters(filters).map((entry) => entry.value), ["excludeTags", "text"]);
  filters = model.updateFilter(filters, "tags", ["OkHttp", "", 3]);
  filters = model.updateFilter(filters, "lineRegex", ["not", "a", "string"]);
  filters = model.updateFilter(filters, "text", "没有这一枚");
  assert.deepEqual(filters, [{ kind: "lineRegex", text: "" }, { kind: "tags", values: ["OkHttp"] }]);
  assert.equal(model.isTagFilter(filters[1]), true);
  assert.equal(model.isTagFilter(filters[0]), false);
});

test("状态行：接着时绿点 + 每秒几行；断开、流断了是橙色；没选设备什么都不写", () => {
  const base = { deviceName: "Pixel 8", connected: true, streaming: true, ended: false, process: null, processRunning: false, rate: 1240.4 };
  assert.deepEqual(model.statusLine(base), { text: "Pixel 8 · 每秒 1,240 行", tint: "live" });
  assert.deepEqual(model.statusLine({ ...base, process: "com.chat", processRunning: true }).text, "Pixel 8 · com.chat · 每秒 1,240 行");
  assert.deepEqual(model.statusLine({ ...base, process: "com.chat" }).text, "Pixel 8 · com.chat（未运行） · 每秒 1,240 行");
  assert.deepEqual(model.statusLine({ ...base, connected: false }), { text: "Pixel 8 · 已断开", tint: "alert" });
  assert.deepEqual(model.statusLine({ ...base, ended: true }), { text: "Pixel 8 · 日志流断了", tint: "alert" });
  assert.deepEqual(model.statusLine({ ...base, streaming: false }), { text: "Pixel 8 · 正在接上", tint: "neutral" });
  assert.deepEqual(model.statusLine({ ...base, deviceName: null }), { text: null, tint: "neutral" });
});

test("行数偏好：select 的值是字符串；不认识的回到 1 万", () => {
  assert.equal(model.bufferLinesFrom("50000"), 50_000);
  assert.equal(model.bufferLinesFrom(5000), 5000);
  assert.equal(model.bufferLinesFrom("123"), 10_000);
  assert.equal(model.bufferLinesFrom(undefined), 10_000);
  assert.deepEqual(model.bufferLineChoices.map((choice) => choice.value), ["1000", "5000", "10000", "20000", "50000", "100000"]);
});

test("报错的话：detail 优先；认得出「未找到 adb」", () => {
  assert.deepEqual(model.describeError({ code: "host.failure", message: "x", detail: "y" }, "z"), { code: "host.failure", message: "y" });
  assert.equal(model.describeError(null, "z").message, "z");
  assert.equal(model.isADBMissing("未找到 adb：在 设置 · APK 工具 里配好 platform-tools"), true);
  assert.equal(model.isADBMissing("adb 命令超时"), false);
});
