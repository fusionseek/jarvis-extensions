/**
 * 1.2 纯逻辑：落到第几个 = 挪到谁旁边、挪之前露哪几段、此刻挪不挪得了（jarvis-mac specs/20261106-092550-menubar-arrange-from-toolbox A-4）。
 */
import test from "node:test";
import assert from "node:assert/strict";
import { extra, loadModel, notchScreen } from "./support.mjs";

const model = await loadModel();
const screens = [notchScreen];

// 露着的菜单栏，从左到右：永远隐藏 a1 a2 | 竖线 | 隐藏 h1 h2 | 竖线 | 显示 s1 s2 时钟 | ‹
const expanded = () => [
  extra("a1", 1000),
  extra("a2", 1032),
  extra("jarvis:menubar.always", 1064, { width: 10, mine: "always" }),
  extra("h1", 1074),
  extra("h2", 1106),
  extra("jarvis:menubar.hidden", 1138, { width: 10, mine: "hidden" }),
  extra("s1", 1148),
  extra("s2", 1180),
  { ...extra("clock", 1580, { width: 150 }), movable: false },
  extra("jarvis:menubar.toggle", 1730, { width: 18, mine: "toggle" }),
];

test("落在一条道里第 i 颗之前 = 挪到那一颗的左边", () => {
  assert.deepEqual(model.arrangement(expanded(), screens, { key: "s2", lane: "hidden", index: 0 }), { id: "s2", target: { before: "h1" } });
  assert.deepEqual(model.arrangement(expanded(), screens, { key: "h1", lane: "shown", index: 1 }), { id: "h1", target: { before: "s2" } });
  assert.deepEqual(model.arrangement(expanded(), screens, { key: "s1", lane: "always", index: 1 }), { id: "s1", target: { before: "a2" } });
});

test("落在道的末尾：隐藏 / 永远隐藏 = 那条竖线的左边；显示 = 第一颗钉死的左边", () => {
  assert.deepEqual(model.arrangement(expanded(), screens, { key: "s1", lane: "hidden", index: 9 }), { id: "s1", target: { before: "jarvis:menubar.hidden" } });
  assert.deepEqual(model.arrangement(expanded(), screens, { key: "h1", lane: "always", index: 2 }), { id: "h1", target: { before: "jarvis:menubar.always" } });
  assert.deepEqual(model.arrangement(expanded(), screens, { key: "h1", lane: "shown", index: 3 }), { id: "h1", target: { before: "clock" } }, "时钟右边放不了别的");
});

test("显示道没有钉死的项：末尾 = 最后一颗的右边；整条道空着 = 隐藏竖线的右边", () => {
  const noClock = expanded().filter((item) => item.id !== "clock");
  assert.deepEqual(model.arrangement(noClock, screens, { key: "h1", lane: "shown", index: 2 }), { id: "h1", target: { after: "s2" } });
  const emptyShown = noClock.filter((item) => item.id !== "s1" && item.id !== "s2");
  assert.deepEqual(model.arrangement(emptyShown, screens, { key: "h1", lane: "shown", index: 0 }), { id: "h1", target: { after: "jarvis:menubar.hidden" } });
});

test("没挪动、钉死的、自己的竖线、不认识的道：不挪", () => {
  assert.equal(model.arrangement(expanded(), screens, { key: "h1", lane: "hidden", index: 0 }), null, "还在原处");
  assert.equal(model.arrangement(expanded(), screens, { key: "h2", lane: "hidden", index: 1 }), null, "末尾就是它此刻的位置");
  assert.equal(model.arrangement(expanded(), screens, { key: "clock", lane: "hidden", index: 0 }), null);
  assert.equal(model.arrangement(expanded(), screens, { key: "jarvis:menubar.hidden", lane: "shown", index: 0 }), null);
  assert.equal(model.arrangement(expanded(), screens, { key: "s1", lane: "elsewhere", index: 0 }), null);
  assert.equal(model.arrangement(expanded(), screens, { key: "gone", lane: "shown", index: 0 }), null);
});

test("挪之前露哪几段：只在显示段里不露；碰到隐藏段露隐藏；碰到永远隐藏两段都露", () => {
  const items = expanded();
  assert.equal(model.revealFor(items, screens, { id: "s2", target: { before: "s1" } }), null);
  assert.equal(model.revealFor(items, screens, { id: "s2", target: { before: "h1" } }), "hidden");
  assert.equal(model.revealFor(items, screens, { id: "s2", target: { before: "jarvis:menubar.hidden" } }), "hidden", "锚在竖线上：竖线收着时是一大块屏外的空白");
  assert.equal(model.revealFor(items, screens, { id: "h1", target: { before: "a2" } }), "all");
  assert.equal(model.revealFor(items, screens, { id: "s1", target: { before: "jarvis:menubar.always" } }), "all");
});

test("此刻挪不挪得了：在屏上、在屏里、不在刘海下面", () => {
  assert.equal(model.isReachable(extra("ok", 1200), screens), true);
  assert.equal(model.isReachable(extra("far", -4000, { onScreen: false, screen: null }), screens), false);
  assert.equal(model.isReachable(extra("notch", 880, { onScreen: false }), screens), false);
});

test("挪不成的人话：每种护栏一句", () => {
  assert.match(model.arrangeProblem({ code: "cancelled", detail: "userInput" }), /鼠标动了/);
  assert.match(model.arrangeProblem({ code: "rate.limited", detail: "busy" }), /另一颗/);
  assert.match(model.arrangeProblem({ code: "target.unavailable", detail: "notch" }), /刘海/);
  assert.match(model.arrangeProblem("unverified"), /没落到那儿/);
});
