import test from "node:test";
import assert from "node:assert/strict";
import { createTestHost } from "../dist/testing.js";

// SDK 2.16（jarvis-mac specs/20261106-092550-menubar-arrange-from-toolbox）：挪动菜单栏上的项、分道拖排节点。
const host = createTestHost({
  async: {
    "menuBarExtras.move": async (params) => {
      if (params.id === "busy") throw { code: "rate.limited", message: "正在挪另一颗", detail: "busy" };
      return { moved: true, frame: { x: 1200, y: 0, width: 32, height: 33 } };
    },
  },
});
const { jarvis, layout, sdkVersion, JarvisError } = await import("../dist/index.js");

test("SDK 是 2.17.0", () => {
  assert.equal(sdkVersion, "2.17.0");
});

test("move：before / after 原样上线缆，只带给了的那一个", async () => {
  const result = await jarvis.menuBarExtras.move("wifi", { before: "clock" });
  assert.deepEqual(result, { moved: true, frame: { x: 1200, y: 0, width: 32, height: 33 } });
  assert.deepEqual(host.invocations.findLast((entry) => entry.method === "move").params, { id: "wifi", before: "clock" });
  await jarvis.menuBarExtras.move("wifi", { after: "surge" });
  assert.deepEqual(host.invocations.findLast((entry) => entry.method === "move").params, { id: "wifi", after: "surge" });
});

test("move 被护栏拦下：错误码与 detail 原样交给扩展", async () => {
  await assert.rejects(
    () => jarvis.menuBarExtras.move("busy", { after: "x" }),
    (error) => error instanceof JarvisError && error.code === "rate.limited" && error.detail === "busy",
  );
});

test("layout.lanes：只是给对象字面量加 kind，onMove 照常换成句柄", () => {
  const onMove = () => {};
  const node = layout.lanes({
    key: "bar",
    lanes: [{ key: "shown", title: "显示" }, { key: "hidden", title: "隐藏", empty: "拖到这里收起来" }],
    onMove,
    children: [],
  });
  assert.equal(node.kind, "lanes");
  assert.equal(node.onMove, onMove);
  assert.equal(node.lanes[1].empty, "拖到这里收起来");
});
