/**
 * Logcat（`logcat`）—— 经 adb 实时看连着的安卓手机 / 模拟器的日志：选设备、选进程、按级别 / 标签 / 正文过滤、在显示出来的行里搜索。
 *
 * 入驻工具箱与窗口两个域，只要两项能力：`android.apps.read`（经宿主的 adb 列设备与进程）、`android.logcat.read`（开日志流）。
 * 它**不跑任何命令**（没有 `process.run`）、不联网、不读文件：adb 只在宿主里跑，跑的是宿主写死的那几条，扩展只给序列号与行数。
 *
 * **日志正文从不经过这个扩展**：宿主把 adb 的输出直接收进自己的缓冲，用日志查看器那块自绘的日志区（`layout.logView`）画出来；
 * 扩展手里只有一个句柄与几个统计数。一秒上千行时 JS 这边没有任何活——这就是「高性能」落在哪里。
 */
import { defineExtension, type PageDefinition } from "@fusionseek/jarvis-extension-sdk";
import { renderPage } from "./page.js";
import { Session } from "./session.js";

const session = new Session();

/** 工具箱与窗口画同一组东西（排法不同，见 `page.ts` 开头）：一份会话、一条流。 */
const page: PageDefinition = {
  activate: (context) => session.activate(context),
  deactivate: () => session.deactivate(),
  render: () => renderPage(session),
};

defineExtension({ toolbox: page, window: page });
