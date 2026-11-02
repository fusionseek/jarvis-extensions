/**
 * TinyPNG（`tinypng`）—— 一个没有界面的服务扩展，实现宿主开放的 `files.actions` 扩展点。
 *
 * 在 Jarvis「文件」里长按选中的 PNG / JPEG / WebP / AVIF，转盘上多一片「TinyPNG」：点了就把这几张图一张一张传给 TinyPNG 压缩，
 * 压好的叫「原名 + 后缀」，放回当前文件夹并选中，⌘Z 移到废纸篓；原图不动。
 *
 * 不跑任何外部进程：图片经 `net.fetch` 的 `bodyFile`（SDK 2.15）传上去，压好的经 `saveTo` 直接存进 Jarvis 给的暂存目录。
 * 只访问 `api.tinify.com`；要用户自己在 TinyPNG 开发者页申请的 API key（存钥匙串）。
 */
import { defineExtension } from "@fusionseek/jarvis-extension-sdk";
import { tinifyEngine } from "./service.js";

defineExtension({
  services: {
    tinify: tinifyEngine,
  },
});
