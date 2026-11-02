/**
 * 测试共用（不是测试文件）：把 `src/` 现编成一份 ESM 直接 import（产物 `dist/extension.js` 是 IIFE，纯函数从服务那一面看不到）。
 * 只在测试时编译，不落盘、不随扩展发布。**从不联网**：服务那一面的测试里 `net.fetch` 全由宿主替身 `fakeNet()` 回答。
 */
import { build } from "esbuild";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const extensionRoot = join(here, "..");
const repositoryRoot = join(extensionRoot, "..", "..");

/** 现编 `src/` 里的纯函数模块（产物名、TinyPNG 的回复与错误、汇总那一句）。 */
export async function loadSource() {
  const result = await build({
    stdin: {
      contents: [
        'export * from "./src/naming.ts";',
        'export * from "./src/tinify.ts";',
        'export * from "./src/summary.ts";',
        'export { describeActions, actionId, missingKeyMessage } from "./src/service.ts";',
      ].join("\n"),
      resolveDir: extensionRoot,
      loader: "ts",
      sourcefile: "test-entry.ts",
    },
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
