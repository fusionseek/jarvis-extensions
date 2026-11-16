/**
 * 测试的小工具：
 *
 * 1. `loadModule(name)`：把 `src/<name>.ts` 现编成 ESM 直接 import（产物是 IIFE，纯函数从外面看不到）。
 * 2. `proc()`：造一个进程。
 *
 * **从不碰真的 adb**：设备一侧是 SDK 的 `fakeAndroid()`，它也不演任何一行日志——行本来就不进扩展。
 */
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const extensionRoot = join(here, "..");
const repositoryRoot = join(extensionRoot, "..", "..");

/**
 * 现编 `src/<name>.ts`。
 * @param name 模块名（`model` / `query`）。
 * @returns 模块命名空间。
 */
export async function loadModule(name) {
  const result = await build({
    entryPoints: [join(extensionRoot, "src", `${name}.ts`)],
    bundle: true,
    format: "esm",
    platform: "neutral",
    target: ["es2020"],
    write: false,
    logLevel: "silent",
    alias: { "@fusionseek/jarvis-extension-sdk": join(repositoryRoot, "sdk", "src", "index.ts") },
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`);
}

/**
 * 一个进程。
 * @param pid 进程号。
 * @param name 进程名。
 * @param app 是不是应用进程（`u0_a…` 用户）。
 * @returns `AndroidProcess`。
 */
export function proc(pid, name, app = true) {
  return { pid, user: app ? "u0_a120" : "root", name, app };
}
