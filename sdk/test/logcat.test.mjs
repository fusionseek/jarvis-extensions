import test from "node:test";
import assert from "node:assert/strict";
import { createTestHost, fakeAndroid } from "../dist/testing.js";

// SDK 2.17（jarvis-mac specs/20261115-235803-logcat-extension-log-stream）：列进程、开日志流、句柄上的三个动作、logView 节点。
const phone = fakeAndroid({
  devices: [
    {
      serial: "R5CX",
      name: "Pixel 8",
      processes: [
        { pid: 1, user: "root", name: "init", app: false },
        { pid: 4321, user: "u0_a120", name: "com.example.chat", app: true },
        { pid: 4400, user: "u0_a120", name: "com.example.chat:push", app: true },
      ],
    },
    { serial: "EMU1", state: "unauthorized" },
  ],
});
const host = createTestHost({ async: { ...phone.stubs } });
const { jarvis, layout, capabilityTiers, sdkVersion, minimumLogcatLines, maximumLogcatLines, defineExtension } = await import("../dist/index.js");

defineExtension({ toolbox: { render: () => layout.logView({ stream: "logstream-x", label: "日志" }) } });

const rejection = async (promise) => {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail("应该被拒绝");
};

test("SDK 是 2.19.0；开日志流是中档；行数 1000…200000", () => {
  assert.equal(sdkVersion, "2.19.0");
  assert.equal(capabilityTiers["android.logcat.read"], "medium");
  assert.equal(minimumLogcatLines, 1000);
  assert.equal(maximumLogcatLines, 200_000);
});

test("android.processes / android.logcat 按 namespace = android 原样上线缆", async () => {
  const processes = await jarvis.android.processes({ serial: "R5CX" });
  assert.deepEqual(processes.map((process) => process.name), ["init", "com.example.chat", "com.example.chat:push"]);
  const opened = await jarvis.android.logcat({ serial: "R5CX", lines: 10_000 });
  assert.match(opened.stream, /^logstream-[0-9a-f]{32}$/);
  assert.equal(opened.format, "logcat-threadtime");
  const wire = host.invocations.filter((request) => request.namespace === "android").map((request) => [request.method, request.params]);
  assert.deepEqual(wire, [
    ["processes", { serial: "R5CX" }],
    ["logcat", { serial: "R5CX", lines: 10_000 }],
  ]);
  await jarvis.logStream.close(opened.stream);
});

test("假手机守宿主的规则：行数是整数且在边界内、设备要 ready、至多同时 4 条", async () => {
  assert.equal((await rejection(jarvis.android.logcat({ serial: "R5CX", lines: 999 }))).code, "invalid.argument");
  assert.equal((await rejection(jarvis.android.logcat({ serial: "R5CX", lines: 200_001 }))).code, "invalid.argument");
  assert.equal((await rejection(jarvis.android.logcat({ serial: "R5CX", lines: 1500.5 }))).code, "invalid.argument");
  assert.equal((await rejection(jarvis.android.logcat({ serial: "EMU1", lines: 1000 }))).code, "host.failure");
  assert.equal((await rejection(jarvis.android.processes({ serial: "" }))).code, "invalid.argument");
  const four = [];
  for (let index = 0; index < 4; index += 1) four.push((await jarvis.android.logcat({ serial: "R5CX", lines: 1000 })).stream);
  assert.equal((await rejection(jarvis.android.logcat({ serial: "R5CX", lines: 1000 }))).code, "rate.limited");
  for (const stream of four) await jarvis.logStream.close(stream);
  assert.equal(phone.openStreams.length, 0);
});

test("logStream：clear / close 带 { stream }；关过再关照常兑现；不认识的句柄被拒", async () => {
  const { stream } = await jarvis.android.logcat({ serial: "R5CX", lines: 5000 });
  await jarvis.logStream.clear(stream);
  await jarvis.logStream.close(stream);
  await jarvis.logStream.close(stream);
  const found = phone.streams.find((candidate) => candidate.stream === stream);
  assert.equal(found.clears, 1);
  assert.equal(found.open, false);
  const calls = host.invocations.filter((request) => request.namespace === "logStream").map((request) => [request.method, request.params]);
  assert.deepEqual(calls.slice(-3), [
    ["clear", { stream }],
    ["close", { stream }],
    ["close", { stream }],
  ]);
  assert.equal((await rejection(jarvis.logStream.clear("logstream-nope"))).code, "invalid.argument");
});

test("logStream.observe：订阅带 { stream, token }、退订只带 { token }；stats 与 ended 推给监听者", async () => {
  const { stream } = await jarvis.android.logcat({ serial: "R5CX", lines: 1000 });
  const events = [];
  const stop = jarvis.logStream.observe(stream, (event) => events.push(event));
  await host.settle();
  const subscribe = host.invocations.findLast((request) => request.namespace === "logStream" && request.method === "observe");
  assert.equal(subscribe.params.stream, stream);
  assert.equal(typeof subscribe.params.token, "string");
  phone.streamStats(stream, { received: 1200, retained: 1000, rate: 340 });
  phone.endStream(stream, "adb 退出了：设备被拔掉了");
  await host.settle();
  assert.deepEqual(events, [
    { kind: "stats", received: 1200, retained: 1000, rate: 340 },
    { kind: "ended", message: "adb 退出了：设备被拔掉了" },
  ]);
  stop();
  stop();
  await host.settle();
  const unsubscribes = host.invocations.filter((request) => request.namespace === "logStream" && request.method === "unsubscribe");
  assert.equal(unsubscribes.length, 1, "退订只发一次");
  assert.deepEqual(unsubscribes[0].params, { token: subscribe.params.token });
  phone.streamStats(stream, { received: 1, retained: 1, rate: 1 });
  await host.settle();
  assert.equal(events.length, 2, "退订之后不再收");
});

test("layout.logView：只是给对象字面量加 kind；条件对象原样进 props，不挂事件", async () => {
  const node = layout.logView({
    key: "log",
    stream: "logstream-x",
    filter: { levels: ["W", "E", "F"], pids: [], tags: ["Chat"], excludeTags: ["chatty"], text: "time.*out", regex: true },
    search: { query: "Socket", caseSensitive: true },
    follow: false,
  });
  assert.equal(node.kind, "logView");
  assert.deepEqual(node.filter.pids, [], "空数组 = 一行都不显示，不被当成「全部」丢掉");
  host.dispatch({ type: "activate", context: { entry: "toolbox", surface: "toolbox", granted: [], preferences: {}, commands: [] } });
  await host.settle();
  assert.equal(host.latest.kind, "logView");
  assert.deepEqual(host.latest.props, { stream: "logstream-x", label: "日志" });
  assert.equal(host.latest.on, undefined);
});
