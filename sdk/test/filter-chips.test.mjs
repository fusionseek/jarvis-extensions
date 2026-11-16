import test from "node:test";
import assert from "node:assert/strict";
import { createTestHost } from "../dist/testing.js";

// SDK 2.18（jarvis-mac specs/20261116-175127-logcat-filter-chips）：筛选 chip、「添加筛选」、横排折行、整行正则。
createTestHost({});
const { layout, ui, sdkVersion } = await import("../dist/index.js");

test("SDK 是 2.18.0", () => {
  assert.equal(sdkVersion, "2.18.0");
});

test("layout.filter：三种 mode 只是给对象字面量加 kind，onChange / onRemove 原样挂着", () => {
  const onChange = () => {};
  const onRemove = () => {};
  const single = layout.filter({ key: "process", title: "进程", mode: "single", value: "", options: [{ value: "", title: "全部进程" }], onChange });
  assert.equal(single.kind, "filter");
  assert.equal(single.onChange, onChange);
  assert.equal("onRemove" in single, false, "没挂 onRemove：固定的筛选器");
  const multiple = layout.filter({
    key: "tags",
    title: "标签",
    mode: "multiple",
    value: ["OkHttp"],
    optionsFrom: { stream: "logstream-0123456789abcdef0123456789abcdef", field: "tag" },
    allowsCustom: true,
    onChange,
    onRemove,
  });
  assert.deepEqual(multiple.optionsFrom, { stream: "logstream-0123456789abcdef0123456789abcdef", field: "tag" });
  assert.equal(multiple.onRemove, onRemove);
  const text = layout.filter({ key: "regex", title: "正则", mode: "text", value: "time.*out", syntax: "regex", onChange, onRemove });
  assert.equal(text.syntax, "regex");
});

test("layout.filterAdd 与 stack.wrap：线缆上就是给了的那些字段", () => {
  const onAdd = () => {};
  const add = layout.filterAdd({ key: "add", options: [{ value: "tags", title: "标签" }], onAdd });
  assert.deepEqual({ kind: add.kind, options: add.options }, { kind: "filterAdd", options: [{ value: "tags", title: "标签" }] });
  assert.equal(add.onAdd, onAdd);
  const row = ui.stack({ axis: "horizontal", wrap: true, children: [add] });
  assert.equal(row.wrap, true);
});
